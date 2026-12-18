/**
 * Dev server precondition for the live test suites.
 *
 * The TacPhone pages (in-game and the Playwright dev pages) load the web apps
 * from the Vite dev server, so a live suite cannot pass without it. Every
 * live runner calls requireDevServer() at the start of main(); an unreachable
 * dev server aborts the run before any scenario touches the game.
 */

export const DEV_SERVER_URL = 'http://localhost:5173/';

/**
 * Resolves when the Vite dev server answers on its port; rejects with an
 * actionable message otherwise. Any HTTP status counts as reachable.
 * @param {{ timeoutMs?: number }} [options]
 */
export async function requireDevServer(options = {}) {
    const timeoutMs = options.timeoutMs ?? 5000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        await fetch(DEV_SERVER_URL, { signal: controller.signal });
    } catch {
        throw new Error(
            `Dev server unreachable at ${DEV_SERVER_URL}: start it with ` +
                '`npm run dev` (from addons/tacphone/websource) before running the live tests.',
        );
    } finally {
        clearTimeout(timer);
    }
}
