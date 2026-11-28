import { describe, expect, mock, test } from 'bun:test';

import { ClientProt } from '#/io/ClientProt.js';
import { ServerProt } from '#/io/ServerProt.js';

mock.module('#3rdparty/tinymidipcm.js', () => ({
    stopMidi() {},
    setMidiVolume() {},
    playMidi() {}
}));
mock.module('#/client/MobileKeyboard.js', () => ({
    default: {
        draw() {},
        show() {},
        hide() {},
        isDisplayed: () => false,
        isWithinCanvasKeyboard: () => false,
        captureMouseDown() {},
        captureMouseUp() {},
        notifyTouchMove() {}
    }
}));

(globalThis as any).window = {
    addEventListener() {},
    audioContext: {
        currentTime: 0,
        destination: {},
        createGain() {
            return {
                gain: { setValueAtTime() {}, linearRampToValueAtTime() {} },
                connect() {}
            };
        },
        createBuffer() {
            return { copyToChannel() {} };
        },
        createBufferSource() {
            return { connect() {}, start() {}, stop() {} };
        }
    }
};
(globalThis as any).navigator = { userAgent: 'bun-test' };
(globalThis as any).fetch = async () => ({
    arrayBuffer: async () => new ArrayBuffer(0)
});
(globalThis as any).document = {
    hidden: false,
    body: { appendChild() {}, removeChild() {} },
    addEventListener() {},
    removeEventListener() {},
    getElementById() { return null; },
    createElement(tag: string) {
        const element = {
            style: {},
            setAttribute() {},
            addEventListener() {},
            removeEventListener() {},
            dispatchEvent() {},
            focus() {},
            blur() {}
        };
        if (tag === 'canvas') {
            return {
                ...element,
                getContext: () => ({
                    clearRect() {},
                    drawImage() {},
                    getImageData() { return {}; }
                })
            };
        }
        return element;
    }
};

const { Client } = await import('../client/Client.js');
const { interactPlayer: liteInteractPlayer, spellOnLoc: liteSpellOnLoc } = await import('../lite/actions.js');
const { default: LocType } = await import('#/config/LocType.js');
const { default: ObjType } = await import('#/config/ObjType.js');
const { default: IfType } = await import('#/config/IfType.js');
const { default: Packet } = await import('#/io/Packet.js');
const { default: ClientPlayer, PlayerUpdate } = await import('#/dash3d/ClientPlayer.js');
const { default: ClientNpc, NpcUpdate } = await import('#/dash3d/ClientNpc.js');
const { default: LinkList } = await import('#/datastruct/LinkList.js');
const { ActionExecutor } = await import('./ActionExecutor.js');
const { BotStateCollector } = await import('./StateCollector.js');
const { BotOverlay } = await import('./BotOverlay.js');
const { GameplayEvents } = await import('./GameplayEvents.js');
const { LiteClient } = await import('../lite/LiteClient.js');
const { dispatch } = await import('../lite/protocol/incoming.js');
const { captureBaseInterfaces, resetBaseInterfaces } = await import('../lite/interfaces.js');
const { BotSDK } = await import('../../../../sdk/index.js');

const BUTTON_OK = 1;
const BUTTON_CLOSE = 3;

/** Install a component in the shared IfType registry the client reads from. */
function defineComponent(id: number, com: Record<string, unknown>): void {
    IfType.list[id] = { id, ...com } as never;
}

// Drive real incoming decoders, state collection, SDK selection and outgoing
// packet writers without a game connection or downloaded interface archive.
for (const kind of ['browser', 'lite'] as const) {
    describe(`${kind} guarded dialogue clicks`, () => {
        function fixture(setup?: () => void) {
            defineComponent(9200, { children: [9201, 9202], text: 'First question' });
            defineComponent(9201, { buttonType: BUTTON_OK, buttonText: 'Select', text: 'Yes' });
            defineComponent(9202, { buttonType: BUTTON_OK, buttonText: 'Select', text: 'No' });
            defineComponent(9210, { children: [9211], text: 'Second question' });
            defineComponent(9211, { buttonType: BUTTON_OK, buttonText: 'Select', text: 'Destroy item' });
            defineComponent(9220, { text: 'Unrelated sidebar text', layerId: -1 });
            setup?.();
            const out = new Packet(new Uint8Array(64));
            let client: any;
            if (kind === 'lite') {
                resetBaseInterfaces();
                captureBaseInterfaces();
                client = new LiteClient({
                    connection: { out, isClosed: false } as never,
                    locIndex: {} as never, username: 'dialog-test', password: 'x'
                });
            } else {
                client = Object.assign(Object.create(Client.prototype), {
                    out, ingame: true, chatModalId: -1, sideModalId: -1,
                    mainModalId: -1, resumedPauseButton: false,
                    sideIcon: [], activeIcon: 0, randomIn: null,
                    captureDialogToHistory() {}
                });
            }
            const executor = new ActionExecutor(client);
            const collector = new BotStateCollector(client);
            const snapshot = () => {
                if (kind === 'lite') client.activate();
                return (collector as any).collectDialogState();
            };
            const receive = async (opcode: number, id?: number, text?: string | boolean | number) => {
                const body = new Packet(new Uint8Array(128));
                if (id !== undefined) body.p2(id);
                if (typeof text === 'string') body.pjstr(text);
                else if (typeof text === 'boolean') body.p1(text ? 1 : 0);
                else if (typeof text === 'number') body.p2(text);
                const size = body.pos;
                body.pos = 0;
                if (kind === 'lite') {
                    dispatch(client, opcode, body, size);
                } else {
                    client.ptype = opcode;
                    client.psize = size;
                    client.in = new Packet(new Uint8Array(128));
                    client.stream = {
                        available: Math.max(1, size),
                        async readBytes(dst: Uint8Array, offset: number, length: number) {
                            dst.set(body.data.subarray(0, length), offset);
                        }
                    };
                    expect(await client.tcpIn()).toBe(true);
                }
            };
            const choose = async (inFlight?: () => Promise<void>) => {
                const sdk = new BotSDK({ botUsername: 'dialog-test' });
                (sdk as any).state = { dialog: snapshot() };
                (sdk as any).sendAction = async (action: any) => {
                    await inFlight?.();
                    return executor.execute(action);
                };
                return sdk.clickDialogByText(/^Yes$/);
            };
            return { client, out, receive, snapshot, choose, executor };
        }

        test('publishes dialog pages and modal transitions without text or duplicate ticks', async () => {
            const f = fixture(() => {
                defineComponent(4882, { children: [4883], text: 'NPC dialogue' });
                defineComponent(4883, { text: 'First page' });
                defineComponent(6247, { children: [6248] });
                defineComponent(6248, { text: 'Congratulations' });
                defineComponent(3901, { text: 'First shop' });
            });
            f.client.ingame = true;
            f.client.localPlayer = new ClientPlayer();
            f.client.statBaseLevel ??= new Int32Array(24);
            f.client.statEffectiveLevel ??= new Int32Array(24);
            const events: import('../../../../sdk/gameplay-events.js').GameplayEvent[] = [];
            const state = () => f.client.getGameplayEventState();
            const gameplay = new GameplayEvents(batch => { events.push(...batch.events); }, state());
            await f.receive(ServerProt.IF_OPENCHAT, 4882);
            gameplay.observe(1, state());
            gameplay.observe(2, state());
            await f.receive(ServerProt.IF_SETTEXT, 9220, 'Unrelated update');
            gameplay.observe(3, state());
            await f.receive(ServerProt.IF_SETTEXT, 4883, 'Second NPC page');
            gameplay.observe(4, state());
            await f.receive(ServerProt.IF_OPENCHAT, 6247);
            gameplay.observe(5, state());
            await f.receive(ServerProt.IF_OPENMAIN_SIDE, 3824, 3822);
            gameplay.observe(6, state());
            await f.receive(ServerProt.IF_SETTEXT, 3901, 'Second shop');
            gameplay.observe(7, state());
            await f.receive(ServerProt.P_COUNTDIALOG);
            gameplay.observe(8, state());
            await f.receive(ServerProt.IF_CLOSE);
            gameplay.observe(9, state());
            expect(events).toEqual([
                { type: 'interface.changed', tick: 1, sequence: 1, surface: 'dialog', change: 'opened', kind: 'npc_dialog', interfaceId: 4882 },
                { type: 'interface.changed', tick: 4, sequence: 2, surface: 'dialog', change: 'updated', kind: 'npc_dialog', interfaceId: 4882 },
                { type: 'interface.changed', tick: 5, sequence: 3, surface: 'dialog', change: 'updated', kind: 'level_up', interfaceId: 6247 },
                { type: 'interface.changed', tick: 6, sequence: 4, surface: 'dialog', change: 'closed', kind: 'level_up', interfaceId: 6247 },
                { type: 'interface.changed', tick: 6, sequence: 5, surface: 'modal', change: 'opened', kind: 'shop', interfaceId: 3824, sideInterfaceId: 3822 },
                { type: 'interface.changed', tick: 7, sequence: 6, surface: 'modal', change: 'updated', kind: 'shop', interfaceId: 3824, sideInterfaceId: 3822 },
                { type: 'interface.changed', tick: 8, sequence: 7, surface: 'dialog', change: 'opened', kind: 'number_input', interfaceId: null, numberInput: true },
                { type: 'interface.changed', tick: 9, sequence: 8, surface: 'dialog', change: 'closed', kind: 'number_input', interfaceId: null, numberInput: true },
                { type: 'interface.changed', tick: 9, sequence: 9, surface: 'modal', change: 'closed', kind: 'shop', interfaceId: 3824, sideInterfaceId: 3822 }
            ]);
            gameplay.close();
        });

        test('unchanged page sends the selected IF_BUTTON component', async () => {
            const f = fixture();
            await f.receive(ServerProt.IF_OPENCHAT, 9200);
            const first = f.snapshot();
            expect(first.pageId).toBeDefined();
            expect(f.snapshot().pageId).toBe(first.pageId);
            expect(first.options[0].componentId).toBe(9201);
            expect((await f.choose()).success).toBe(true);
            expect(Array.from(f.out.data.subarray(0, f.out.pos))).toEqual([ClientProt.IF_BUTTON, 9201 >> 8, 9201 & 255]);
        });

        for (const change of ['different interface', 'reopened identical page', 'same buttons, new question', 'unsampled text round trip'] as const) {
            test(`rejects ${change} without writing any game packet`, async () => {
                const f = fixture();
                await f.receive(ServerProt.IF_OPENCHAT, 9200);
                const result = await f.choose(async () => {
                    if (change === 'different interface') await f.receive(ServerProt.IF_OPENCHAT, 9210);
                    else if (change === 'reopened identical page') await f.receive(ServerProt.IF_OPENCHAT, 9200);
                    else {
                        await f.receive(ServerProt.IF_SETTEXT, 9200, 'Second question');
                        if (change === 'unsampled text round trip') await f.receive(ServerProt.IF_SETTEXT, 9200, 'First question');
                    }
                });
                expect(result).toMatchObject({ success: false, phase: 'validation', reason: 'stale_dialog' });
                expect(f.out.pos).toBe(0);
            });
        }

        for (const id of [9200, 9220]) {
            test(`does not reject unchanged dialogue after text packet for ${id}`, async () => {
                const f = fixture();
                await f.receive(ServerProt.IF_OPENCHAT, 9200);
                const result = await f.choose(() => f.receive(ServerProt.IF_SETTEXT, id,
                    id === 9200 ? 'First question' : 'Updated sidebar'));
                expect(result.success).toBe(true);
                expect(f.out.pos).toBe(3);
            });
        }

        test('rejects a component ID that does not match the selected option', async () => {
            const f = fixture();
            await f.receive(ServerProt.IF_OPENCHAT, 9200);
            expect(f.executor.execute({
                type: 'clickDialogOption', optionIndex: 1, reason: 'test',
                guard: { pageId: f.snapshot().pageId, componentId: 9202 }
            })).toMatchObject({ success: false, reason: 'stale_dialog' });
            expect(f.out.pos).toBe(0);
        });

        test('rejects an unsampled hide/unhide round trip', async () => {
            const f = fixture();
            await f.receive(ServerProt.IF_OPENCHAT, 9200);
            // Establish the original boolean value rather than undefined.
            await f.receive(ServerProt.IF_SETHIDE, 9201, false);
            expect(await f.choose(async () => {
                await f.receive(ServerProt.IF_SETHIDE, 9201, true);
                await f.receive(ServerProt.IF_SETHIDE, 9201, false);
            })).toMatchObject({ success: false, reason: 'stale_dialog' });
            expect(f.out.pos).toBe(0);
        });

        test('guarded Continue sends RESUME once and rejects its waiting snapshot', async () => {
            const f = fixture();
            defineComponent(9230, { children: [9231] });
            defineComponent(9231, { buttonType: 6, buttonText: 'Continue', text: '' });
            if (kind === 'lite') {
                f.client.interfaces.list[9230] = IfType.list[9230];
                f.client.interfaces.list[9231] = IfType.list[9231];
            }
            await f.receive(ServerProt.IF_OPENCHAT, 9230);
            const action = {
                type: 'clickDialogOption' as const, optionIndex: 1, reason: 'test',
                guard: { pageId: f.snapshot().pageId, componentId: 9231 }
            };
            expect(f.executor.execute(action)).toMatchObject({ success: true });
            expect(Array.from(f.out.data.subarray(0, f.out.pos))).toEqual([ClientProt.RESUME_PAUSEBUTTON, 9231 >> 8, 9231 & 255]);
            expect(f.executor.execute(action)).toMatchObject({ success: false, reason: 'stale_dialog' });
            expect(f.out.pos).toBe(3);
        });

        if (kind === 'lite') {
            test('a token from a different client cannot select an identical page', async () => {
                const a = fixture();
                await a.receive(ServerProt.IF_OPENCHAT, 9200);
                const pageId = a.snapshot().pageId;
                const b = fixture();
                await b.receive(ServerProt.IF_OPENCHAT, 9200);
                expect(b.client.executeBotAction({
                    type: 'clickDialogOption', optionIndex: 1, reason: 'test',
                    guard: { pageId, componentId: 9201 }
                })).toMatchObject({ success: false, reason: 'stale_dialog' });
                expect(b.out.pos).toBe(0);
                // This also reactivates a's component table after b's packet.
                expect(a.client.executeBotAction({
                    type: 'clickDialogOption', optionIndex: 1, reason: 'test',
                    guard: { pageId, componentId: 9201 }
                })).toMatchObject({ success: true });
                expect(a.out.pos).toBe(3);
            });
        }

        test('preserves explicitly unguarded low-level index clicks', async () => {
            const f = fixture();
            await f.receive(ServerProt.IF_OPENCHAT, 9200);
            expect(f.executor.execute({ type: 'clickDialogOption', optionIndex: 2, reason: 'test' })).toMatchObject({ success: true });
            expect(Array.from(f.out.data.subarray(0, f.out.pos))).toEqual([ClientProt.IF_BUTTON, 9202 >> 8, 9202 & 255]);
        });
    });
}

for (const kind of ['browser', 'lite'] as const) {
    test(`${kind} correlates a combat target's zero health with new zone items`, () => {
        const player = new ClientPlayer();
        const npc = new ClientNpc();
        npc.type = { id: 179, name: 'Black knight', op: kind === 'lite' ? ['Talk-to'] : ['Attack'] } as never;
        npc.routeX[0] = 50;
        npc.routeZ[0] = 51;
        npc.faceEntity = 32768 + 9;
        player.faceEntity = 25;
        const events: import('../../../../sdk/gameplay-events.js').GameplayEvent[] = [];
        const gameplay = new GameplayEvents(batch => { events.push(...batch.events); }, { player, hp: 42 },
            id => id === 618 ? 'Coins' : null);
        const client = Object.assign(kind === 'browser' ? Object.create(Client.prototype) : {}, {
            gameplayEvents: gameplay, npc: [], localPlayer: player, selfSlot: 9,
            npcCount: 1, npcIds: [25], entityUpdateIds: [], entityRemovalIds: [], cycle: { value: 1 },
            mapBuildBaseX: 3200, mapBuildBaseZ: 3200, zoneUpdateX: 48, zoneUpdateZ: 48, minusedlevel: 0,
            groundObj: Array.from({ length: 2 }, () => Array.from({ length: 104 }, () => [])),
            locChanges: new LinkList(), world: { clearZoneOverlay() {} }, showObject() {}, activate() {}
        });
        client.npc[25] = npc;
        const receive = (opcode: number, bytes: number[]) => {
            const packet = new Packet(Uint8Array.from(bytes));
            if (kind === 'lite') dispatch(client, opcode, packet, bytes.length);
            else if (opcode === ServerProt.NPC_INFO) client.getNpcPos(packet, bytes.length);
            else client.zonePacket(packet, opcode);
        };
        const tick = (value: number) => gameplay.observe(value, { player, hp: 42 });
        // Visible count 1, mask-only update, then the 14-bit NPC terminator.
        const health = (value: number) => [1, 0x9f, 0xff, 0x80, NpcUpdate.HITMARK, 8, 1, value, 42];
        receive(ServerProt.NPC_INFO, health(8));
        tick(1);
        expect(events).toHaveLength(0);

        // The player can stop facing the NPC before the lethal update is decoded.
        player.faceEntity = -1;
        receive(ServerProt.OBJ_ADD, [0x23, 0x02, 0x6a, 0, 1]);
        receive(ServerProt.NPC_INFO, health(0));
        tick(2);
        receive(ServerProt.NPC_INFO, health(0));
        receive(ServerProt.OBJ_COUNT, [0x23, 0x02, 0x6a, 0, 1, 0, 3]);
        receive(ServerProt.OBJ_REVEAL, [0x23, 0, 20, 0, 1, 0, 10]);
        receive(ServerProt.OBJ_ADD, [0x24, 0, 30, 0, 1]);
        client.minusedlevel = 1;
        receive(ServerProt.OBJ_ADD, [0x23, 0, 40, 0, 1]);
        tick(3);
        client.minusedlevel = 0;
        gameplay.resetGroundZone(3248, 3248, 0);
        receive(ServerProt.OBJ_ADD, [0x23, 0, 50, 0, 1]);
        tick(4);
        tick(5);
        tick(6);
        expect(events).toMatchObject([
            { type: 'npc.target_died', tick: 2, sequence: 1, npcId: 179, npcIndex: 25, npcName: 'Black knight', x: 3250, z: 3251, level: 0 },
            { type: 'loot.appeared', tick: 6, sequence: 2, deathSequence: 1, x: 3250, z: 3251, level: 0,
                items: [{ itemId: 618, quantity: 3, name: 'Coins' }] }
        ]);
        expect(events).toHaveLength(2);
    });
}

test('uses fresh zero health and skips loot when a second observed death shares the tile', () => {
    const player = new ClientPlayer();
    const first = new ClientNpc();
    const other = new ClientNpc();
    for (const npc of [first, other]) {
        npc.type = { id: 179, name: 'Black knight', op: ['Attack'] } as never;
        npc.totalHealth = 42;
        npc.faceEntity = 32768 + 9;
    }
    player.faceEntity = 25;
    const events: import('../../../../sdk/gameplay-events.js').GameplayEvent[] = [];
    const gameplay = new GameplayEvents(batch => { events.push(...batch.events); }, { player, hp: 42 });
    gameplay.observeNpc(first, 25, false, first.faceEntity, player, 9, 3200, 3200, 0);
    gameplay.observe(1, { player, hp: 42 });
    expect(events).toHaveLength(0);
    gameplay.observeNpc(first, 25, true, first.faceEntity, player, 9, 3200, 3200, 0);
    gameplay.observeGroundItem(3200, 3200, 0, 618, 1);
    gameplay.observe(2, { player, hp: 42 });
    gameplay.observeNpc(other, 26, true, other.faceEntity, player, 9, 3200, 3200, 0);
    for (let tick = 3; tick <= 8; tick++) gameplay.observe(tick, { player, hp: 42 });
    expect(events.map(event => event.type)).toEqual(['npc.target_died']);
});

describe('browser game tick publication', () => {
    test('local gameplay events keep all decoded hits and publish independently of the gateway', () => {
        const player = new ClientPlayer();
        const batches: import('../../../../sdk/gameplay-events.js').GameplayEventBatch[] = [];
        const gameplayEvents = new GameplayEvents(batch => { batches.push(batch); }, { player, hp: 42 });
        const overlay = Object.assign(Object.create(BotOverlay.prototype), {
            gameplayEvents,
            gateway: { isConnected: () => false },
            client: { getGameplayEventState: () => ({ player, hp: 0 }) },
            serverTick: 10
        }) as InstanceType<typeof BotOverlay>;
        for (let i = 0; i < 6; i++) player.addHitmark(55, 1, 7);
        expect(player.damageValues.filter(value => value > 0)).toHaveLength(4);
        overlay['onGameTick']();
        overlay['onGameTick']();
        expect(batches).toHaveLength(1);
        expect(batches[0]!.through).toBe(7);
        expect(batches[0]!.events).toEqual([
            ...Array.from({ length: 6 }, (_, i) => ({ type: 'player.damage_taken', tick: 11, damage: 7, sequence: i + 1 })),
            { type: 'player.died', tick: 11, sequence: 7 }
        ]);
        gameplayEvents.close();
    });

    test('a managed observer receives the same state as the gateway', () => {
        const state = { tick: 8, inGame: true };
        const observed: unknown[] = [];
        const sent: unknown[] = [];
        const overlay = Object.assign(Object.create(BotOverlay.prototype), {
            gateway: { isConnected: () => true, sendState: (value: unknown) => sent.push(value) },
            options: {
                onState: (value: unknown) => {
                    observed.push(value);
                }
            },
            collectWorldState: () => state
        }) as InstanceType<typeof BotOverlay>;
        overlay['sendState']();
        expect(observed).toEqual([state]);
        expect(sent).toEqual([state]);
    });

    test('publishes decoded player state after PLAYER_INFO completes', async () => {
        // Teleport the local player to plane 1, tile (55, 56), with a hitmark.
        // No old/new visible players; 2047 terminates the new-player bit list.
        const bits = '1' + '11' + '01' + '0110111' + '0111000' + '1' + '1'
            + '00000000' + '11111111111';
        const payload = Uint8Array.from([
            ...bits.match(/.{8}/g)!.map(byte => parseInt(byte, 2)),
            PlayerUpdate.HITMARK, 7, 1, 23, 30
        ]);
        const wire = Uint8Array.from([ServerProt.PLAYER_INFO, 0, payload.length, ...payload]);
        let readPos = 0;
        const player = new ClientPlayer();
        player.teleport(true, 50, 50);
        player.health = 30;
        player.totalHealth = 30;

        // Retain the real packet framing and player decoders; only the socket
        // is replaced so this regression needs no game server or browser.
        const client = Object.assign(Object.create(Client.prototype), {
            stream: {
                get available() { return wire.length - readPos; },
                async readBytes(dst: Uint8Array, offset: number, length: number) {
                    dst.set(wire.subarray(readPos, readPos + length), offset);
                    readPos += length;
                }
            },
            in: new Packet(new Uint8Array(64)),
            ptype: -1,
            ptype0: -1,
            ptype1: -1,
            ptype2: -1,
            randomIn: null,
            localPlayer: player,
            players: { 2047: player },
            playerCount: 0,
            playerIds: new Int32Array(2048),
            entityRemovalIds: new Int32Array(2048),
            entityUpdateIds: new Int32Array(2048),
            minusedlevel: 0,
            awaitingPlayerInfo: true,
            lastTickTime: 0
        });
        const published: unknown[] = [];
        client.setOnGameTickCallback(() => published.push({
            health: player.health,
            x: player.routeX[0],
            z: player.routeZ[0],
            level: client.minusedlevel,
            awaitingPlayerInfo: client.awaitingPlayerInfo,
            packetPosition: client.in.pos
        }));

        expect(await client.tcpIn()).toBe(true);
        expect(published).toEqual([{
            health: 23, x: 55, z: 56, level: 1,
            awaitingPlayerInfo: false, packetPosition: payload.length
        }]);
        expect(readPos).toBe(wire.length);
        expect(client.ptype).toBe(-1);
        expect(await client.tcpIn()).toBe(false);
        expect(published).toHaveLength(1);
    });
});

describe('ranged spell dispatch', () => {
    test('dispatches a combat spell when adjacency routing fails', () => {
        const opcodes: number[] = [];
        const payload: number[] = [];
        const client = {
            ingame: true,
            out: { p2: (value: number) => payload.push(value) },
            localPlayer: { routeX: [1], routeZ: [1] },
            npc: { 42: { routeX: [5], routeZ: [6] } },
            tryMove: () => false,
            writePacketOpcode: (opcode: number) => opcodes.push(opcode)
        };

        const result = Client.prototype.spellOnNpc.call(client, 42, 1152);

        expect(result).toEqual({ success: true, routed: false });
        expect(opcodes).toEqual([ClientProt.OPNPCT]);
        expect(payload).toEqual([42, 1152]);
    });

    test('dispatches a combat spell at another player (OPPLAYERT)', () => {
        // Without this the only PvP magic was autocast, which needs a staff.
        const opcodes: number[] = [];
        const payload: number[] = [];
        const client = {
            ingame: true,
            out: { p2: (value: number) => payload.push(value) },
            localPlayer: { routeX: [1], routeZ: [1] },
            players: { 3: { routeX: [4], routeZ: [4] } },
            tryMove: () => true,
            writePacketOpcode: (opcode: number) => opcodes.push(opcode)
        };

        const result = Client.prototype.spellOnPlayer.call(client, 3, 1152);

        expect(result).toEqual({ success: true, routed: true });
        expect(opcodes).toEqual([ClientProt.OPPLAYERT]);
        expect(payload).toEqual([3, 1152]);
    });

    test('refuses to cast at a player the client cannot see', () => {
        const client = {
            ingame: true,
            out: { p2: () => { throw new Error('should not send'); } },
            localPlayer: { routeX: [1], routeZ: [1] },
            players: {},
            tryMove: () => true,
            writePacketOpcode: () => { throw new Error('should not send'); }
        };

        expect(Client.prototype.spellOnPlayer.call(client, 9, 1152))
            .toEqual({ success: false, reason: 'target_not_found' });
    });

    test('dispatches Telekinetic Grab even when adjacency routing fails', () => {
        const opcodes: number[] = [];
        const payload: number[] = [];
        const client = {
            ingame: true,
            out: { p2: (value: number) => payload.push(value) },
            localPlayer: { routeX: [1], routeZ: [1] },
            mapBuildBaseX: 3200,
            mapBuildBaseZ: 3200,
            tryMove: () => false,
            writePacketOpcode: (opcode: number) => opcodes.push(opcode)
        };

        const result = Client.prototype.spellOnGroundItem.call(
            client,
            3205,
            3206,
            995,
            1151
        );

        expect(result).toEqual({ success: true, routed: false });
        expect(opcodes).toEqual([ClientProt.OPOBJT]);
        expect(payload).toEqual([3205, 3206, 995, 1151]);
    });
});

describe('interactPlayer', () => {
    function playerClient(opcodes: number[], payload: number[]) {
        return {
            ingame: true,
            out: { p2: (value: number) => payload.push(value) },
            localPlayer: { routeX: [1], routeZ: [1] },
            players: { 5: { routeX: [2], routeZ: [2] } },
            tryMove: () => true,
            writePacketOpcode: (opcode: number) => opcodes.push(opcode)
        };
    }

    test('sends OPPLAYER2 for the attack option', () => {
        const opcodes: number[] = [];
        const payload: number[] = [];

        expect(Client.prototype.interactPlayer.call(playerClient(opcodes, payload), 5, 2))
            .toEqual({ success: true, routed: true });
        expect(opcodes).toEqual([ClientProt.OPPLAYER2]);
        expect(payload).toEqual([5]);
    });

    test('stationary attacks emit OPPLAYER2 without installing a melee route', () => {
        const opcodes: number[] = [], payload: number[] = [];
        const client = playerClient(opcodes, payload);
        client.tryMove = () => { throw new Error('stationary attack attempted a route'); };
        expect(Client.prototype.interactPlayer.call(client, 5, 2, false))
            .toEqual({ success: true, routed: false });
        expect(opcodes).toEqual([ClientProt.OPPLAYER2]);
        expect(payload).toEqual([5]);
    });

    test('sends OPPLAYER5, which the engine binds but the client used to reject', () => {
        const opcodes: number[] = [];
        const payload: number[] = [];

        expect(Client.prototype.interactPlayer.call(playerClient(opcodes, payload), 5, 5))
            .toEqual({ success: true, routed: true });
        expect(opcodes).toEqual([ClientProt.OPPLAYER5]);
    });
});

describe('npc ap-range dispatch', () => {
    function npcClient(opcodes: number[], payload: number[], routable: boolean) {
        return {
            ingame: true,
            out: { p2: (value: number) => payload.push(value) },
            localPlayer: { routeX: [1], routeZ: [1] },
            npc: { 42: { routeX: [5], routeZ: [6], type: { size: 1 } } },
            tryMove: () => routable,
            writePacketOpcode: (opcode: number) => opcodes.push(opcode)
        };
    }

    test('interactNpc dispatches OPNPC even when routing fails', () => {
        // Wormbrain behind the Port Sarim jail bars: apnpc1 + p_aprange(3) is
        // the intended talk-through-the-bars mechanic, but the tile is never
        // routable. Aborting on the failed route made the interaction
        // impossible from the SDK while a human click worked.
        const opcodes: number[] = [];
        const payload: number[] = [];

        expect(Client.prototype.interactNpc.call(npcClient(opcodes, payload, false), 42, 1))
            .toEqual({ success: true, routed: false });
        expect(opcodes).toEqual([ClientProt.OPNPC1]);
        expect(payload).toEqual([42]);
    });

    test('talkToNpc dispatches OPNPC1 even when routing fails', () => {
        const opcodes: number[] = [];
        const payload: number[] = [];

        expect(Client.prototype.talkToNpc.call(npcClient(opcodes, payload, false), 42))
            .toEqual({ success: true, routed: false });
        expect(opcodes).toEqual([ClientProt.OPNPC1]);
    });

    test('routed stays true when the route succeeds', () => {
        const opcodes: number[] = [];
        const payload: number[] = [];

        expect(Client.prototype.interactNpc.call(npcClient(opcodes, payload, true), 42, 2))
            .toEqual({ success: true, routed: true });
        expect(opcodes).toEqual([ClientProt.OPNPC2]);
    });
});

describe('clickComponent', () => {
    test('closes the modal for a close-type button instead of sending IF_BUTTON', () => {
        // shop_template:com_77 ("Close Window"). The server has no if_button
        // trigger for it and answers "No trigger for [if_button,...]", leaving
        // the modal open and silently swallowing every following action.
        defineComponent(3902, { buttonType: BUTTON_CLOSE, text: 'Close Window' });

        const opcodes: number[] = [];
        let closed = 0;
        const client = {
            ingame: true,
            out: { p2: () => {} },
            writePacketOpcode: (opcode: number) => opcodes.push(opcode),
            closeModal: () => { closed++; }
        };

        expect(Client.prototype.clickComponent.call(client, 3902)).toBe(true);
        expect(closed).toBe(1);
        expect(opcodes).toEqual([]);
    });

    test('still sends IF_BUTTON for ordinary buttons', () => {
        defineComponent(3903, { buttonType: BUTTON_OK, buttonText: 'Buy 10' });

        const opcodes: number[] = [];
        const payload: number[] = [];
        const client = {
            ingame: true,
            out: { p2: (value: number) => payload.push(value) },
            writePacketOpcode: (opcode: number) => opcodes.push(opcode),
            closeModal: () => { throw new Error('should not close the modal'); }
        };

        expect(Client.prototype.clickComponent.call(client, 3903)).toBe(true);
        expect(opcodes).toEqual([ClientProt.IF_BUTTON]);
        expect(payload).toEqual([3903]);
    });
});

describe('setSpecialAttack', () => {
    test('sends IF_BUTTON for the bar on the current combat tab', () => {
        defineComponent(7560, { children: [7561] });
        defineComponent(7561, { hide: false, children: [7562] });
        defineComponent(7562, { buttonType: BUTTON_OK, buttonText: 'Use @gre@Special Attack' });

        const opcodes: number[] = [];
        const payload: number[] = [];
        const client: any = {
            ingame: true,
            out: { p2: (value: number) => payload.push(value) },
            writePacketOpcode: (opcode: number) => opcodes.push(opcode),
            clickComponent: Client.prototype.clickComponent,
            sideIcon: [7560],
            var: []
        };
        client.var[300] = 1000;

        expect(Client.prototype.setSpecialAttack.call(client, true).success).toBe(true);
        expect(opcodes).toEqual([ClientProt.IF_BUTTON]);
        expect(payload).toEqual([7562]);
    });
});

describe('getDialogOptions', () => {
    test('flattens the layout newlines skill dialogs pad product labels with', () => {
        // skill_multi3, as fletching opens it: Make X / Make 10 / Make 5 /
        // <product>, and only the make-1 button carries a name.
        defineComponent(9000, { children: [9001, 9002, 9003, 9004] });
        defineComponent(9001, { buttonType: BUTTON_OK, buttonText: 'Make X', text: '' });
        defineComponent(9002, { buttonType: BUTTON_OK, buttonText: 'Make 10', text: '' });
        defineComponent(9003, { buttonType: BUTTON_OK, buttonText: 'Make 5', text: '' });
        defineComponent(9004, { buttonType: BUTTON_OK, buttonText: 'Make 1', text: '\n\n\n\n15 Arrow Shafts' });

        const options = Client.prototype.getDialogOptions.call({ chatModalId: 9000 });

        expect(options.map(o => o.text)).toEqual(['Make X', 'Make 10', 'Make 5', '15 Arrow Shafts']);
        expect(options[3].index).toBe(4);
    });

    test('falls back to the button text when the label is only padding', () => {
        defineComponent(9100, { children: [9101] });
        defineComponent(9101, { buttonType: BUTTON_OK, buttonText: 'Make 5', text: '\n\n\n\n' });

        const options = Client.prototype.getDialogOptions.call({ chatModalId: 9100 });

        expect(options.map(o => o.text)).toEqual(['Make 5']);
    });
});

describe('loc routing', () => {
    type MoveArgs = {
        destX: number; destZ: number;
        locWidth: number; locLength: number;
        locAngle: number; locShape: number;
        forceapproach: number;
    };

    /** Back a stub with the real prototype so routeToLoc's private helpers resolve. */
    function asClient(stub: Record<string, unknown>): { routeToLoc(x: number, z: number, locId: number): boolean } {
        return Object.assign(Object.create(Client.prototype), stub);
    }

    /** Register a loc definition LocType.list() will hand back untouched. */
    function defineLoc(id: number, props: Partial<{ width: number; length: number; forceapproach: number }>): void {
        const loc = Object.assign(Object.create(LocType.prototype), {
            id, width: 1, length: 1, forceapproach: 0, ...props
        });
        LocType.recent = [loc];
        LocType.idx = new Int32Array(1) as never;
        LocType.dat = {} as never;
    }

    /**
     * Route to a loc sitting on one tile, reporting the args tryMove received.
     * `typecode2` packs shape in the low 5 bits and angle at bit 6, as the scene does.
     */
    function route(locId: number, shape: number, angle: number): MoveArgs {
        let args: MoveArgs | null = null;
        const client = asClient({
            localPlayer: { routeX: [10], routeZ: [10] },
            minusedlevel: 0,
            world: {
                wallType: () => (shape <= 3 || shape === 9 ? (locId << 14) : 0),
                decorType: () => (shape >= 4 && shape <= 8 ? (locId << 14) : 0),
                sceneType: () => (shape >= 10 && shape <= 21 ? (locId << 14) : 0),
                gdType: () => (shape === 22 ? (locId << 14) : 0),
                typeCode2: () => shape | (angle << 6)
            },
            tryMove: (
                _srcX: number, _srcZ: number, destX: number, destZ: number, _tryNearest: boolean,
                locWidth: number, locLength: number, locAngle: number, locShape: number,
                forceapproach: number
            ) => {
                args = { destX, destZ, locWidth, locLength, locAngle, locShape, forceapproach };
                return true;
            }
        });

        client.routeToLoc(20, 30, locId);
        expect(args).not.toBeNull();
        return args!;
    }

    test('routes to a gate with the wall reach rule, not the rectangle one', () => {
        // Lumbridge chicken coop gate: shape 0 (WALL_STRAIGHT), angle 2 (EAST).
        // The rectangle rule accepts the tile west of the gate, which the server
        // rejects with "I can't reach that!" — the wall rule does not.
        defineLoc(1553, { width: 1, length: 1 });

        expect(route(1553, 0, 2)).toEqual({
            destX: 20, destZ: 30,
            locWidth: 0, locLength: 0,
            locAngle: 2, locShape: 1, // shape + 1, as tryMove expects
            forceapproach: 0
        });
    });

    test('routes to a wall decoration with the decor reach rule', () => {
        defineLoc(1234, { width: 1, length: 1 });

        expect(route(1234, 6, 3)).toMatchObject({ locWidth: 0, locLength: 0, locAngle: 3, locShape: 7 });
    });

    test('keeps the rotated rectangle footprint for centrepieces', () => {
        // A 3x1 loc rotated north swaps its footprint, and forceapproach rotates with it.
        defineLoc(4321, { width: 3, length: 1, forceapproach: 1 });

        expect(route(4321, 10, 1)).toEqual({
            destX: 20, destZ: 30,
            locWidth: 1, locLength: 3,
            locAngle: 0, locShape: 0,
            forceapproach: 2
        });
    });

    test('falls back to the rectangle footprint when the tile holds no such loc', () => {
        defineLoc(999, { width: 2, length: 2 });

        let args: MoveArgs | null = null;
        const client = asClient({
            localPlayer: { routeX: [1], routeZ: [1] },
            minusedlevel: 0,
            world: {
                wallType: () => 0, decorType: () => 0, sceneType: () => 0, gdType: () => 0,
                typeCode2: () => -1
            },
            tryMove: (
                _sx: number, _sz: number, destX: number, destZ: number, _tn: boolean,
                locWidth: number, locLength: number, locAngle: number, locShape: number, forceapproach: number
            ) => {
                args = { destX, destZ, locWidth, locLength, locAngle, locShape, forceapproach };
                return true;
            }
        });

        client.routeToLoc(5, 6, 999);

        expect(args).toMatchObject({ locWidth: 2, locLength: 2, locAngle: 0, locShape: 0 });
    });

    /** Register an item definition ObjType.list() will hand back untouched. */
    function defineObj(id: number, name: string): void {
        const obj = Object.assign(Object.create(ObjType.prototype), { id, name });
        ObjType.recent = [obj];
        ObjType.idx = new Int32Array(1) as never;
        ObjType.dat = {} as never;
    }

    test('interactLoc dispatches OPLOC even when routing fails', () => {
        // Waterfall's "Swim to" rock is an aploc op: the trigger tile is never
        // routable, so aborting on a failed route strands the bot with no packet
        // sent and no game message. The server owns the reach check.
        defineLoc(1996, {});
        const opcodes: number[] = [];
        const payload: number[] = [];
        const client = {
            ingame: true,
            out: { p2: (value: number) => payload.push(value) },
            localPlayer: { routeX: [12], routeZ: [8] },
            mapBuildBaseX: 2500,
            mapBuildBaseZ: 3400,
            routeToLoc: () => false,
            writePacketOpcode: (opcode: number) => opcodes.push(opcode)
        };

        const result = Client.prototype.interactLoc.call(client as never, 2512, 3468, 1996, 1);

        expect(result).toEqual({ success: true, routed: false });
        expect(opcodes).toEqual([ClientProt.OPLOC1]);
        expect(payload).toEqual([2512, 3468, 1996]);
    });

    test('useItemOnLoc dispatches OPLOCU even when routing fails', () => {
        // Rope-on-rock, same aplocu shape as above.
        defineLoc(1996, {});
        defineObj(954, 'Rope');
        defineComponent(3214, { linkObjType: [955] });
        const opcodes: number[] = [];
        const payload: number[] = [];
        const client = {
            ingame: true,
            out: { p2: (value: number) => payload.push(value) },
            localPlayer: { routeX: [12], routeZ: [8] },
            mapBuildBaseX: 2500,
            mapBuildBaseZ: 3400,
            routeToLoc: () => false,
            writePacketOpcode: (opcode: number) => opcodes.push(opcode)
        };

        const result = Client.prototype.useItemOnLoc.call(client as never, 0, 2512, 3468, 1996, 3214);

        expect(result).toEqual({ success: true, routed: false });
        expect(opcodes).toEqual([ClientProt.OPLOCU]);
        expect(payload).toEqual([2512, 3468, 1996, 954, 0, 3214]);
    });

    function spellOnLocClient(opcodes: number[], payload: number[]) {
        return {
            ingame: true,
            out: { p2: (value: number) => payload.push(value) },
            localPlayer: { routeX: [12], routeZ: [8] },
            mapBuildBaseX: 2720,
            mapBuildBaseZ: 9280,
            routeToLoc: () => false,
            writePacketOpcode: (opcode: number) => opcodes.push(opcode)
        };
    }

    test('spellOnLoc dispatches OPLOCT (x, z, loc, spellCom) even when routing fails', () => {
        // Legends' Quest: Charge Water Orb (magic:water_orb) on the Ancient Gate (lgmagictrialgateclosed).
        defineLoc(2930, {});
        LocType.numDefinitions = 5000;
        const opcodes: number[] = [];
        const payload: number[] = [];

        const result = Client.prototype.spellOnLoc.call(spellOnLocClient(opcodes, payload) as never, 2762, 9313, 2930, 1179);

        expect(result).toEqual({ success: true, routed: false });
        expect(opcodes).toEqual([ClientProt.OPLOCT]);
        expect(payload).toEqual([2762, 9313, 2930, 1179]);
    });

    test('spellOnLoc refuses unknown loc ids and out-of-scene tiles without sending', () => {
        defineLoc(2930, {});
        LocType.numDefinitions = 5000;
        const opcodes: number[] = [];
        const payload: number[] = [];
        const client = spellOnLocClient(opcodes, payload) as never;

        expect(Client.prototype.spellOnLoc.call(client, 2762, 9313, 5000, 1179)).toEqual({ success: false, reason: 'invalid_target' });
        expect(Client.prototype.spellOnLoc.call(client, 2762, 9313, -1, 1179)).toEqual({ success: false, reason: 'invalid_target' });
        expect(Client.prototype.spellOnLoc.call(client, 2762, 9313, 1.5, 1179)).toEqual({ success: false, reason: 'invalid_target' });
        expect(Client.prototype.spellOnLoc.call(client, 3200, 3200, 2930, 1179)).toEqual({ success: false, reason: 'out_of_scene' });
        expect(opcodes).toEqual([]);
        expect(payload).toEqual([]);
    });
});

test('action bridge dispatches spellOnLoc through the lite client', () => {
    const opcodes: number[] = [], payload: number[] = [];
    LocType.numDefinitions = 5000;
    const client: any = {
        isInGame: () => true,
        localPlayer: { routeX: [12], routeZ: [8] },
        toSceneTile: (x: number, z: number) => ({ x: x - 2720, z: z - 9280 }),
        routeToLoc: () => true,
        writeOpcode: (op: number) => opcodes.push(op),
        out: { p2: (v: number) => payload.push(v) }
    };
    client.spellOnLoc = (x: number, z: number, loc: number, spell: number) => liteSpellOnLoc(client, x, z, loc, spell);
    client.projectTileToScreen = () => null;
    const result = new ActionExecutor(client).execute({ type: 'spellOnLoc', x: 2762, z: 9313, locId: 2930, spellComponent: 1179, reason: 'test' });
    expect(result).toMatchObject({ success: true, phase: 'dispatch' });
    expect(opcodes).toEqual([ClientProt.OPLOCT]);
    expect(payload).toEqual([2762, 9313, 2930, 1179]);
});

test('Lite stationary ranged attack does not invoke movement or collision rebuilding',()=>{
 const opcodes:number[]=[],payload:number[]=[];
 const client:any={isInGame:()=>true,localPlayer:{routeX:[1],routeZ:[1]},players:{5:{routeX:[8],routeZ:[1]}},writeOpcode:(op:number)=>opcodes.push(op),out:{p2:(v:number)=>payload.push(v)},ensureCollision:()=>{throw Error('unexpected route');}};
 expect(liteInteractPlayer(client,5,2,false)).toEqual({success:true,routed:false});
 expect(opcodes).toEqual([ClientProt.OPPLAYER2]);expect(payload).toEqual([5]);
});

test('action bridge preserves stationary attack routing and reports that no route was sent',()=>{
 const opcodes:number[]=[],payload:number[]=[];
 const client:any={isInGame:()=>true,localPlayer:{routeX:[1],routeZ:[1]},players:{5:{routeX:[8],routeZ:[1]}},writeOpcode:(op:number)=>opcodes.push(op),out:{p2:(v:number)=>payload.push(v)},ensureCollision:()=>{throw Error('unexpected approach route');},projectPlayerToScreen:()=>null};
 client.interactPlayer=(i:number,o:number,approach:boolean)=>liteInteractPlayer(client,i,o,approach);
 const result=new ActionExecutor(client).execute({type:'interactPlayer',playerIndex:5,optionIndex:2,approach:false,reason:'stationary ranged attack'});
 expect(result).toMatchObject({success:true,phase:'dispatch',data:{routed:false}});
 expect(opcodes).toEqual([ClientProt.OPPLAYER2]);expect(payload).toEqual([5]);
});


describe('NPC interaction routing policy', () => {
    for (const route of [undefined, false]) {
        test(`route=${route} preserves the ordinary OPNPC packet`, () => {
            const opcodes: number[] = [];
            const payload: number[] = [];
            let moves = 0;
            const client = {
                ingame: true,
                out: { p2: (value: number) => payload.push(value) },
                localPlayer: { routeX: [12], routeZ: [8] },
                npc: { 42: { routeX: [14], routeZ: [10], type: { size: 3 } } },
                tryMove: () => { moves++; return true; },
                writePacketOpcode: (opcode: number) => opcodes.push(opcode)
            };
            const result = Client.prototype.interactNpc.call(client as never, 42, 2, route);
            expect(result).toEqual({ success: true, routed: route !== false });
            expect(moves).toBe(route === false ? 0 : 1);
            expect(opcodes).toEqual([ClientProt.OPNPC2]);
            expect(payload).toEqual([42]);
        });
    }
});
