export interface GameplayTile {
    x: number;
    z: number;
    level: number;
}

export interface GameplayLootItem {
    itemId: number;
    quantity: number;
    name?: string;
}

export const gameplayInterfaceKinds = [
    'npc_dialog', 'player_dialog', 'options', 'level_up', 'number_input', 'shop', 'bank', 'trade', 'other'
] as const;
export type GameplayInterfaceKind = typeof gameplayInterfaceKinds[number];

export interface GameplayInterfaceChange {
    surface: 'dialog' | 'modal';
    change: 'opened' | 'updated' | 'closed';
    kind: GameplayInterfaceKind;
    interfaceId: number | null;
    sideInterfaceId?: number;
    numberInput?: true;
}

/** A gameplay observation from one game client. Ticks belong to that client session. */
export type GameplayEvent = {
    tick: number;
    sequence: number;
} & (
    | { type: 'player.died' }
    | { type: 'player.damage_taken'; damage: number }
    | ({ type: 'npc.target_died'; npcId: number; npcIndex: number; npcName?: string } & GameplayTile)
    | ({ type: 'loot.appeared'; deathSequence: number; items: GameplayLootItem[] } & GameplayTile)
    | ({ type: 'interface.changed' } & GameplayInterfaceChange)
);

export interface GameplayEventBatch {
    /** Changes when the client starts a new observation stream. */
    sessionId: string;
    /** Includes any observations lost to the bounded client buffer. */
    through: number;
    events: GameplayEvent[];
}

export type GameplayEventObserver = (batch: GameplayEventBatch) => void | Promise<void>;
