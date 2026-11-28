import type ClientEntity from '#/dash3d/ClientEntity.js';
import type ClientNpc from '#/dash3d/ClientNpc.js';
import type {
    GameplayEvent, GameplayEventObserver, GameplayInterfaceChange, GameplayLootItem, GameplayTile
} from '../../../../sdk/gameplay-events.js';

export interface GameplayEventState {
    player: ClientEntity | null;
    hp?: number;
    interfaces?: GameplayInterfaces;
}

type InterfaceWindow = Omit<GameplayInterfaceChange, 'surface' | 'change'> & { page?: string };
export type GameplayInterfaces = Partial<Record<GameplayInterfaceChange['surface'], InterfaceWindow>>;

type TargetDeath = Omit<Extract<GameplayEvent, { type: 'npc.target_died' }>, 'tick' | 'sequence' | 'type'>;
interface LootWindow {
    tile: GameplayTile;
    closesAt: number;
    deathSequence?: number;
    items: Map<number, number>;
}

// The death animation and removal can take several game ticks.
const lootTicks = 4;
const combatTicks = 6;
const maxLootItems = 16;
const tileKey = ({ x, z, level }: GameplayTile) => `${level}:${x}:${z}`;
const zoneKey = (x: number, z: number, level: number) => `${level}:${x >> 3}:${z >> 3}`;

/** Shared by the managed browser and lite client, independent of the SDK gateway. */
export class GameplayEvents {
    private readonly sessionId = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte =>
        byte.toString(16).padStart(2, '0')
    ).join('');
    private player: ClientEntity | null = null;
    private hp?: number;
    private interfaces?: GameplayInterfaces;
    private sequence = 0;
    private published = 0;
    private tick = 0;
    private readonly combat = new WeakMap<ClientNpc, number>();
    private readonly dead = new WeakSet<ClientNpc>();
    private npcDeaths: { tile: GameplayTile; target?: TargetDeath }[] = [];
    private groundItems: { tile: GameplayTile; itemId: number; quantity: number }[] = [];
    private readonly resetZones = new Set<string>();
    private readonly loot = new Map<string, LootWindow>();
    private hits: { sequence: number; damage: number }[] = [];
    private readonly onHit = (damage: number) => {
        if (damage <= 0) return;
        const sequence = ++this.sequence;
        // Leave room for a death in the same batch. The high-water mark exposes gaps.
        if (this.hits.length < 63) this.hits.push({ sequence, damage });
    };

    constructor(
        private readonly publish: GameplayEventObserver,
        { player, hp, interfaces }: GameplayEventState,
        private readonly itemName?: (id: number) => string | null | undefined
    ) {
        this.watch(player);
        this.hp = player ? hp : undefined;
        this.interfaces = player ? interfaces : undefined;
    }

    private watch(player: ClientEntity | null): void {
        if (this.player === player) return;
        if (this.player) this.player.onHitmark = undefined;
        this.player = player;
        this.hp = undefined;
        this.interfaces = undefined;
        if (player) player.onHitmark = this.onHit;
    }

    observeNpc(
        npc: ClientNpc, index: number, hasHealth: boolean, previousFace: number,
        player: ClientEntity | null, selfSlot: number, baseX: number, baseZ: number, level: number
    ): void {
        const hasValidHealth = hasHealth && npc.totalHealth > 0;
        if (hasValidHealth && npc.health > 0) {
            this.dead.delete(npc);
        }
        if (this.dead.has(npc)) return;
        const playerFace = 32768 + selfSlot;
        if (hasValidHealth && player && selfSlot >= 0 && player.faceEntity === index &&
            (npc.faceEntity === playerFace || previousFace === playerFace)) {
            this.combat.set(npc, this.tick);
        }
        if (!hasValidHealth || npc.health !== 0 || !npc.type) return;
        this.dead.add(npc);

        const tile = { x: baseX + npc.routeX[0], z: baseZ + npc.routeZ[0], level };
        const combatTick = this.combat.get(npc);
        const wasFighting = combatTick !== undefined && this.tick - combatTick <= combatTicks;
        if (wasFighting) {
            this.combat.delete(npc);
            const npcName = npc.type.name?.slice(0, 80) || undefined;
            this.npcDeaths.push({ tile, target: { ...tile, npcId: npc.type.id, npcIndex: index, npcName } });
        } else {
            // A nearby death can make the tile ambiguous even if it wasn't our target.
            this.npcDeaths.push({ tile });
        }
    }

    observeGroundItem(x: number, z: number, level: number, itemId: number, quantity: number): void {
        if (quantity > 0 && this.groundItems.length < 256) {
            this.groundItems.push({ tile: { x, z, level }, itemId, quantity });
        }
    }

    resetGroundZone(x: number, z: number, level: number): void {
        this.resetZones.add(zoneKey(x, z, level));
    }

    private collectCombatEvents(tick: number, events: GameplayEvent[]): void {
        for (const { tile, target } of this.npcDeaths) {
            let deathSequence: number | undefined;
            if (target) {
                deathSequence = ++this.sequence;
                events.push({ type: 'npc.target_died', tick, sequence: deathSequence, ...target });
            }
            const key = tileKey(tile);
            // Include deaths arriving on the closing tick when checking for overlaps.
            if (this.loot.has(key)) deathSequence = undefined;
            this.loot.set(key, { tile, closesAt: tick + lootTicks, deathSequence, items: new Map() });
        }
        this.npcDeaths = [];

        for (const { tile, itemId, quantity } of this.groundItems) {
            if (this.resetZones.has(zoneKey(tile.x, tile.z, tile.level))) continue;
            const window = this.loot.get(tileKey(tile));
            if (window?.deathSequence === undefined) continue;
            const previous = window.items.get(itemId);
            if (previous !== undefined || window.items.size < maxLootItems) {
                window.items.set(itemId, (previous ?? 0) + quantity);
            }
        }
        this.groundItems = [];
        this.resetZones.clear();

        for (const [key, window] of this.loot) {
            if (tick < window.closesAt) continue;
            this.loot.delete(key);
            if (window.deathSequence === undefined || !window.items.size) continue;
            const items: GameplayLootItem[] = [...window.items].map(([itemId, quantity]) => {
                const name = this.itemName?.(itemId)?.slice(0, 80) || undefined;
                return { itemId, quantity, name };
            });
            events.push({ type: 'loot.appeared', tick, sequence: ++this.sequence, deathSequence: window.deathSequence, ...window.tile, items });
        }
    }

    private collectInterfaceEvents(tick: number, current: GameplayInterfaces | undefined, events: GameplayEvent[]): void {
        const previous = this.interfaces;
        this.interfaces = current;
        if (!previous || !current || previous === current) return;
        for (const surface of ['dialog', 'modal'] as const) {
            const before = previous[surface];
            const after = current[surface];
            if (before?.interfaceId === after?.interfaceId && before?.sideInterfaceId === after?.sideInterfaceId &&
                before?.page === after?.page && before?.numberInput === after?.numberInput && before?.kind === after?.kind) {
                continue;
            }
            const state = after ?? before;
            if (!state) continue;
            const { page: _page, ...window } = state;
            const change = !before ? 'opened' : !after ? 'closed' : 'updated';
            events.push({ type: 'interface.changed', tick, sequence: ++this.sequence, surface, change, ...window });
        }
    }

    observe(tick: number, { player, hp, interfaces }: GameplayEventState): void {
        this.tick = tick;
        this.watch(player);
        const died = player && hp === 0 && this.hp !== undefined && this.hp > 0;
        if (player && hp !== undefined) this.hp = hp;

        const events: GameplayEvent[] = this.hits.map(hit => ({ ...hit, type: 'player.damage_taken', tick }));
        this.hits = [];
        if (died) events.push({ type: 'player.died', tick, sequence: ++this.sequence });
        this.collectCombatEvents(tick, events);
        this.collectInterfaceEvents(tick, player ? interfaces : undefined, events);
        if (this.sequence === this.published) return;
        let start = 0;
        for (; start + 64 < events.length; start += 64) {
            this.publishBatch(events[start + 63].sequence, events.slice(start, start + 64));
        }
        this.publishBatch(this.sequence, events.slice(start));
    }

    private publishBatch(through: number, events: GameplayEvent[]): void {
        this.published = through;
        try {
            void Promise.resolve(this.publish({ sessionId: this.sessionId, through, events })).catch(() => {});
        } catch {
            // An observation sink can disappear independently of the game connection.
        }
    }

    close(): void {
        this.watch(null);
    }
}
