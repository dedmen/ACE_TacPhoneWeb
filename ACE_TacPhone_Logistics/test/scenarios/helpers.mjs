// Shared helpers for the Logistics stubbed-game UI scenarios.
//
// The scenarios drive the stub page served by the runner's ephemeral Vite
// server. All game interaction goes through `window.__LOGISTICS_TEST__`:
// pushes are injected through the app's own `OnMessageFromGame`, and the
// recorded `networking.Request` calls are read back for assertions.

import { assert } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

export const LOCAL_UID = 'uid-1';

/** 2026-01-01T00:00:00Z as the UTC epoch-seconds string the game sends. */
export const FIXED_EPOCH = '1767225600';

/** Settle window for the negative "no toast" checks (the toast scenarios). */
export const NO_TOAST_SETTLE_MS = 250;

/**
 * Opens a fresh stub page and waits until the app is mounted and the stub
 * reports `ready`. Each scenario gets its own page, so every scenario starts
 * from a clean module state.
 *
 * `initConfig` (optional) is installed as `window.__LOGISTICS_STUB_CONFIG__`
 * BEFORE the page loads; the stub reads it for its defaults (e.g.
 * `{ playerUid: '' }` to start without a local identity, or
 * `{ playerId: '0', playerUid: LOCAL_UID }` for a realistic identity shape).
 *
 * `{ fakeClock: true }` installs Playwright's fake clock (pinned to
 * 2026-01-01T00:00:00Z) AFTER the page is ready, so the app loads on the
 * real clock and every timer the scenarios trigger afterwards (like the
 * dialog's 10 s send timeout) is driven by `page.clock.fastForward()`.
 */
export async function openStubPage(context, pageUrl, log, initConfig, { fakeClock = false } = {}) {
    const page = await context.newPage();
    const consoleErrors = [];
    page.on('pageerror', (error) => consoleErrors.push(error.message));

    if (initConfig !== undefined) {
        await page.addInitScript((config) => {
            window.__LOGISTICS_STUB_CONFIG__ = config;
        }, initConfig);
    }

    await page.goto(pageUrl, { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(
        () => window.__LOGISTICS_TEST__?.ready === true,
        null,
        { timeout: 30000 },
    );
    log?.('The stub page is loaded and the Logistics panel is mounted');

    if (fakeClock) {
        // After ready: the app is mounted and its initial timers (if any)
        // have run, so pinning the clock now leaves nothing real pending.
        await page.clock.install({ now: new Date('2026-01-01T00:00:00Z') });
        log?.('The fake clock is installed (timers now need page.clock.fastForward)');
    }

    return { page, consoleErrors };
}

/** The queue row (a button) of one request id. */
export function rowFor(page, id) {
    // The `(?!-)` guard keeps `req-mine` from matching `req-mine-done`.
    return page.getByRole('button', { name: new RegExp(`\\b${id}\\b(?!-)`) });
}

/**
 * The rendered id of every visible queue row, in render order. Row
 * structure: button > span(rowTop) > span(rowId) + ...
 */
export function visibleRowIds(page) {
    return page.evaluate(() =>
        [...document.querySelectorAll('button')]
            .map((row) => {
                const top = row.querySelector('span');
                return top?.firstElementChild?.textContent ?? '';
            })
            .filter((text) => text.startsWith('req-')),
    );
}

/** One well-formed request record (the module's sanitizer accepts it). */
export function makeRequest(overrides = {}) {
    const id = overrides.id ?? 'req-1';
    const state = overrides.state ?? 'queued';

    return {
        id,
        description: overrides.description ?? 'Test request',
        location: overrides.location ?? { kind: 'position', marker: '', position: [1000, 2000] },
        requesterUid: overrides.requesterUid ?? 'other-1',
        requesterName: overrides.requesterName ?? 'Other Player',
        created: overrides.created ?? FIXED_EPOCH,
        state,
        history: overrides.history ?? [
            { state, byUid: 'system', byName: 'System', at: overrides.created ?? FIXED_EPOCH },
        ],
        roomId: overrides.roomId ?? `room-${id}`,
    };
}

/** Pushes a `Logistics.State` snapshot (replaces the queue and role map). */
export async function pushState(page, requests, roles = {}) {
    await page.evaluate(
        ({ requests, roles }) => window.__LOGISTICS_TEST__.push({ c: 'Logistics.State', requests, roles }),
        { requests, roles },
    );
}

/**
 * Pushes a `Logistics.Request.Upsert` for one request. With `clientToken`,
 * the create's upsert echo (H-4) is carried top-level, like the game's push.
 */
export async function pushUpsert(page, request, clientToken) {
    await page.evaluate(
        ({ request, clientToken }) => window.__LOGISTICS_TEST__.push({
            c: 'Logistics.Request.Upsert',
            request,
            ...(clientToken ? { clientToken } : {}),
        }),
        { request, clientToken },
    );
}

/** Pushes a `Logistics.Role.Changed` for one uid. */
export async function pushRole(page, uid, role) {
    await page.evaluate(
        ({ uid, role }) => window.__LOGISTICS_TEST__.push({ c: 'Logistics.Role.Changed', uid, role }),
        { uid, role },
    );
}

/** Every recorded `networking.Request` payload (oldest first). */
export async function getRequests(page) {
    return page.evaluate(() => [...window.__LOGISTICS_TEST__.requests]);
}

/** Records only the requests with the given command. */
export async function getRequestsFor(page, command) {
    return (await getRequests(page)).filter((request) => request.c === command);
}

/** Asserts at least one recorded request carries all of `fields`. */
export function assertSent(requests, command, fields, message) {
    const found = requests.some(
        (request) => request.c === command && Object.entries(fields).every(([key, value]) => request[key] === value),
    );
    assert(
        found,
        message ?? `expected a sent ${command} request with ${JSON.stringify(fields)}`,
    );
}

/** The notification store snapshot (id/title/body). */
export async function getNotifications(page) {
    return page.evaluate(() =>
        window.__LOGISTICS_TEST__.notifications.map((entry) => ({
            id: entry.id,
            title: entry.title,
            body: entry.body,
        })),
    );
}

/** Switches the local role through the segmented control (sends SetRole). */
export async function clickRole(page, role) {
    const label = role === 'worker' ? 'Logistics worker' : 'Normal player';
    await page.getByRole('button', { name: label, exact: true }).click();
}

/** Opens one queue row and waits for its detail view (id in the head). */
export async function openDetail(page, id, log) {
    await rowFor(page, id).click();
    // `exact: true`: a request id containing "back" would otherwise match
    // the substring name match against its own queue row.
    await page.getByRole('button', { name: 'Back', exact: true }).waitFor({ state: 'visible', timeout: 10000 });
    log?.(`Detail view of ${id} is open`);
}

/** Closes the new-request dialog through its Esc handler. */
export async function closeDialog(page) {
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached', timeout: 10000 });
}

/** Fails the scenario when the page raised uncaught errors. */
export function assertNoPageErrors(consoleErrors) {
    assert(consoleErrors.length === 0, `the page raised errors: ${consoleErrors.join(' | ')}`);
}
