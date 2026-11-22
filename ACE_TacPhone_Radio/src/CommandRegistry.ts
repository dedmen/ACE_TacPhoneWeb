/**
 * Tiny generic command registry: routes game messages by their `c` field.
 *
 * The host provides a built-in registry too (`window.TacPhone.utils.CommandRegistry`),
 * but the app keeps its own local copy so the module stays importable outside
 * a page and testable in the unit tier.
 */

export type CommandHandler = (payload: Record<string, unknown>) => void;

export interface CommandRegistry {
    /**
     * Registers a handler for one command name.
     * @returns A cleanup function that unregisters this handler.
     */
    register(command: string, handler: CommandHandler): () => void;
    /** Routes a raw game message to the handlers of its `c` field. */
    routeMessage(message: { c?: unknown } & Record<string, unknown>): void;
}

export function createCommandRegistry(): CommandRegistry {
    const handlers = new Map<string, Set<CommandHandler>>();

    return {
        register(command, handler) {
            const existing = handlers.get(command);

            if (existing) {
                existing.add(handler);
            } else {
                const created = new Set<CommandHandler>();
                created.add(handler);
                handlers.set(command, created);
            }

            return () => {
                const current = handlers.get(command);
                if (!current) {
                    return;
                }

                current.delete(handler);
                if (current.size === 0) {
                    handlers.delete(command);
                }
            };
        },

        routeMessage(message) {
            if (!message || typeof message.c !== 'string') {
                return;
            }

            const matching = handlers.get(message.c);

            if (!matching) {
                console.warn(`Radio app: no handler for command "${message.c}"`);
                return;
            }

            matching.forEach(handler => handler(message));
        },
    };
}

/**
 * The single shared registry of the Radio app.
 *
 * Defined here (a leaf module) instead of in `main.tsx` because `RadioApp`
 * imports it too: a `main.tsx` -> `RadioApp.tsx` -> `main.tsx` import cycle
 * makes the dev server evaluate `main.tsx` a second time under a different
 * URL, splitting the registry into two instances (the panel registered its
 * push handlers in one while the host routed in the other).
 */
export const radioCommandRegistry: CommandRegistry = createCommandRegistry();
