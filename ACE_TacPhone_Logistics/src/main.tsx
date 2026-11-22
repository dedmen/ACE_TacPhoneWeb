// App module entry for ACE_TacPhone_Logistics.
//
// Registers the queue panel, the `role` option in the host Options panel, and
// the base-game string preload. Game pushes (`Logistics.State`,
// `Logistics.Request.Upsert` / `.Remove`, `Logistics.Role.Changed`, `Error`)
// are handed to the page-wide `logisticsModule` singleton; the panel subscribes
// to the module itself, so pushes are handled even when no panel is mounted.
//
// StrictMode-safe: `init()` is idempotent (localization.load deduplicates,
// options.register replaces, and only the first call runs the body) and
// GetTacPhoneApps() only builds a plain panel list.

import type { AppOptionDefinition, AppPanelInfo } from '@ace-tacphone/api';
import { TACPHONE_API_VERSION } from '@ace-tacphone/api';

import { LOGISTICS_PANEL_ID } from './api';
import { logisticsModule } from './LogisticsModule';
import { LogisticsPanel } from './LogisticsPanel';
import { LOGISTICS_BASE_GAME_STRINGS, t } from './i18n';
import { LOGISTICS_OPTION_KEYS } from './options';
import { APP_NAME, PUSH_COMMANDS } from './types';

/** Contract version this app was built against; checked by the host. */
export const apiVersion = TACPHONE_API_VERSION;

// One registry per app. It is created at module load (the host imports the app
// before delivering any game message) and routes every push into the module,
// so messages are handled even when no Logistics panel is mounted.
const commandRegistry = new window.TacPhone.utils.CommandRegistry();

for (const command of Object.values(PUSH_COMMANDS)) {
    commandRegistry.register(command, (payload) => {
        logisticsModule.handleGameMessage(payload);
    });
}

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

const LOGISTICS_OPTIONS = (): readonly AppOptionDefinition[] => [
    {
        key: LOGISTICS_OPTION_KEYS.role,
        label: t('STR_ACE_Tacphone_Logistics_PanelTitle'),
        type: 'select',
        default: 'player',
        choices: [
            { label: t('STR_ACE_Tacphone_Logistics_RolePlayer'), value: 'player' },
            { label: t('STR_ACE_Tacphone_Logistics_RoleWorker'), value: 'worker' },
        ],
    },
];

/**
 * Registers (or replaces) the Logistics option schema. Called from init() and
 * re-called when the string table changes, so option labels resolve once the
 * strings arrive; the host keeps the values the user already chose.
 */
function registerLogisticsOptions(): void {
    window.TacPhone.options.register({
        app: APP_NAME,
        title: t('STR_ACE_Tacphone_Logistics_PanelTitle'),
        options: LOGISTICS_OPTIONS(),
    });
}

// The host may call `init()` more than once (StrictMode, reloads); the option
// registration and the string preload are both idempotent.
let initialization: Promise<void> | undefined;

/**
 * One-time setup, called by the host before GetTacPhoneApps(). Idempotent, so
 * a double init (StrictMode / host re-init) is harmless.
 */
export function init(): Promise<void> {
    if (!initialization) {
        initialization = (async () => {
            // Some UI labels reuse base-game keys; load them before the option
            // schema or a panel needs them.
            await window.TacPhone.localization.load(LOGISTICS_BASE_GAME_STRINGS);
            registerLogisticsOptions();
            window.TacPhone.localization.onDidChange(() => {
                registerLogisticsOptions();
            });
        })().catch(error => {
            console.error('Logistics: app initialization failed:', error);
        });
    }

    return initialization;
}

// ---------------------------------------------------------------------------
// Panels
// ---------------------------------------------------------------------------

/** Parcel/crate silhouette (box with a tape cross, evenodd holes). */
function logisticsIcon(): string {
    return "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 512 512'%3E%3Cpath fill='%23222222' fill-rule='evenodd' d='M64 96h384v320H64zM64 224h384v64H64zM224 96h64v320h-64z'/%3E%3C/svg%3E";
}

export function GetTacPhoneApps(): Array<AppPanelInfo> {
    return [
        {
            id: LOGISTICS_PANEL_ID,
            appComponent: LogisticsPanel,
            GetDefaultTitle() {
                return t('STR_ACE_Tacphone_Logistics_PanelTitle');
            },
            GetTacPhoneIcon() {
                return logisticsIcon();
            },
        },
    ];
}

// ---------------------------------------------------------------------------
// Game pushes
// ---------------------------------------------------------------------------

/**
 * Forwards every routed game push to the module. The module handles the
 * `Logistics.*` commands and ignores anything else, so the queue, the roles
 * and the toasts all stay in sync from this one handler.
 */
export function OnMessageFromGame(message: object): void {
    commandRegistry.routeMessage(message as { c: string });
}
