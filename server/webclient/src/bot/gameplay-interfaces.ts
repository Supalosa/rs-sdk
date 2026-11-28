import IfType from '#/config/IfType.js';
import type { GameplayInterfaceKind } from '../../../../sdk/gameplay-events.js';
import { getDialogPageId } from './dialog-page.js';
import type { GameplayInterfaces } from './GameplayEvents.js';
import { BANK_MAIN_ID, SHOP_TEMPLATE_ID, TRADE_CONFIRM_ID, TRADE_MAIN_ID } from './types.js';

// Root component IDs from the protocol's interface.pack.
const npcChat = new Set([4882, 4887, 4893, 4900]);
const playerChat = new Set([968, 973, 979, 986]);
const choices = new Set([2459, 2469, 2480, 2492, 8207, 8219]);
const levelUp = new Set([
    4261, 4267, 4272, 4277, 4282, 4416, 4443, 6206, 6211, 6216, 6221,
    6226, 6231, 6237, 6242, 6247, 6253, 6258, 6263
]);
const shopTitleComponent = 3901;
const noInterfaces: GameplayInterfaces = {};

function dialogKind(id: number): GameplayInterfaceKind {
    if (npcChat.has(id)) return 'npc_dialog';
    if (playerChat.has(id)) return 'player_dialog';
    if (choices.has(id)) return 'options';
    if (levelUp.has(id)) return 'level_up';
    return 'other';
}

function modalKind(id: number): GameplayInterfaceKind {
    if (id === SHOP_TEMPLATE_ID) return 'shop';
    if (id === BANK_MAIN_ID) return 'bank';
    if (id === TRADE_MAIN_ID || id === TRADE_CONFIRM_ID) return 'trade';
    return 'other';
}

export function gameplayInterfaces(
    client: object, dialogId: number, mainId: number, sideId: number, numberInput: boolean
): GameplayInterfaces {
    if (dialogId < 0 && mainId < 0 && sideId < 0 && !numberInput) return noInterfaces;
    const interfaces: GameplayInterfaces = {};
    if (dialogId >= 0 || numberInput) {
        interfaces.dialog = {
            interfaceId: dialogId >= 0 ? dialogId : null,
            kind: dialogId >= 0 ? dialogKind(dialogId) : 'number_input',
            ...(numberInput ? { numberInput: true } : {}),
            ...(dialogId >= 0 ? { page: getDialogPageId(client) } : {})
        };
    }
    const modalId = mainId >= 0 ? mainId : sideId;
    if (modalId >= 0) {
        const kind = modalKind(modalId);
        interfaces.modal = {
            kind,
            interfaceId: modalId,
            ...(mainId >= 0 && sideId >= 0 ? { sideInterfaceId: sideId } : {}),
            // Different shops can reuse the same modal. Compare the title locally.
            ...(kind === 'shop' ? { page: IfType.list[shopTitleComponent]?.text ?? undefined } : {})
        };
    }
    return interfaces;
}
