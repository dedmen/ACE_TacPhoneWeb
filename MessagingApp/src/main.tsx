import type { AppPanelInfo } from '@ace-tacphone/api';
import { TACPHONE_API_VERSION, createAppInit, createPushRouter } from '@ace-tacphone/api';

import { MESSAGING_PANEL_ID } from './api';
import { MESSENGER_BASE_GAME_STRINGS } from './i18n';
import { MessengerApp } from './MessengerApp';
import { installMessengerNotifications } from './notifications';
import type { GameMessage } from './protocol';
import { PUSH_COMMANDS } from './protocol';
import { chatStore } from './state/ChatStore';
import { t } from './i18n';

/** Version of the host contract this app was built against. */
export const apiVersion = TACPHONE_API_VERSION;

// One router per app. It is created at module load (the host imports the app
// before delivering any game message) and routes every push into the store, so
// messages are handled even when no Messenger panel is mounted.
const { route: routeGameMessage } = createPushRouter(Object.values(PUSH_COMMANDS), payload => {
    chatStore.handleGameMessage(payload as GameMessage);
});

// The host may call `init()` more than once (StrictMode, reloads); the shared
// guard in createAppInit makes the store handshake and the notification
// subscription one-time, and a failed run is retried on the next init.
export const init = createAppInit({
    baseGameStrings: MESSENGER_BASE_GAME_STRINGS,
    extra: async () => {
        installMessengerNotifications();
        // The `Hello`/`RequestChatState` handshake runs once per connection; a
        // reconnect re-runs it through `OnConnectionChange`.
        await chatStore.initialize();
    },
    label: 'Messaging',
});

export function GetTacPhoneApps(): Array<AppPanelInfo> {
    return [
        {
            id: MESSAGING_PANEL_ID,
            appComponent: MessengerApp,
            GetDefaultTitle() {
                return t('str_a3_c_man_messenger_01_f0');
            },
            GetTacPhoneIcon() {
                // Simple chat bubble, encoded as a data URL (ascii only).
                return "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 512 512'%3E%3Cpath fill='%23222222' d='M64 64h384v288H224L128 432v-80H64z'/%3E%3C/svg%3E";
            },
        },
    ];
}

/**
 * Delivers every game -> web push to the store through the command registry.
 * The store handles sync, optimistic reconciliation, presence and errors.
 */
export function OnMessageFromGame(message: object): void {
    routeGameMessage(message);
}
