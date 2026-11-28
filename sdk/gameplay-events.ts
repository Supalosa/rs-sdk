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

/** A gameplay observation from one game client. Ticks belong to that client session. */
export type GameplayEvent = {
    tick: number;
    sequence: number;
} & (
    | { type: 'player.died' }
    | { type: 'player.damage_taken'; damage: number }
    | ({ type: 'npc.target_died'; npcId: number; npcIndex: number; npcName?: string } & GameplayTile)
    | ({ type: 'loot.appeared'; deathSequence: number; items: GameplayLootItem[] } & GameplayTile)
);

export interface GameplayEventBatch {
    /** Changes when the client starts a new observation stream. */
    sessionId: string;
    /** Includes any observations lost to the bounded client buffer. */
    through: number;
    events: GameplayEvent[];
}

export type GameplayEventObserver = (batch: GameplayEventBatch) => void | Promise<void>;
