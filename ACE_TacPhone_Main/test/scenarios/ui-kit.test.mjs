/**
 * The dev-only UI kit panel must render every published primitive, state, tone,
 * icon and token swatch with the documented `--tp-*` styling.
 *
 * `ACE_TacPhone_UiKit` is registered only when `import.meta.env.DEV`, so this
 * scenario needs the Vite dev page (the normal host browser-test page). When the
 * page was built without the dev panel, the scenario is a SKIP, not a failure.
 *
 * Plan reference: `plans/PLAN_MILITARY_UI.md` section 6.8 and phase 0/2
 * (primitive rendering, computed tokens, focus ring, 40 px hit boxes and portal
 * theming).
 */

import { assert, equal } from '../lib/assertions.mjs';
import { launchHostPage } from '../lib/host-page.mjs';
import { skip } from '../lib/skip.mjs';

export const name = 'ui-kit';
export const kind = 'browser';
export const description = 'Dev UI kit renders every primitive, tone, icon and token';

const PANEL_ID = 'ACE_TacPhone_UiKit';
const PANEL_TESTID = 'ui-kit-panel';

const TONES = ['neutral', 'accent', 'ok', 'warn', 'danger', 'muted'];

/** Every primitive instance the panel must render. */
const EXPECTED_TESTIDS = [
    PANEL_TESTID,
    'ui-kit-panel-header',
    'ui-kit-buttons',
    'ui-kit-button-primary',
    'ui-kit-button-secondary',
    'ui-kit-button-ghost',
    'ui-kit-button-danger',
    'ui-kit-button-loading',
    'ui-kit-button-disabled',
    'ui-kit-button-sm',
    'ui-kit-button-md',
    'ui-kit-button-lg',
    'ui-kit-icon-button-add',
    'ui-kit-icon-button-close',
    'ui-kit-icon-button-settings',
    'ui-kit-form',
    'ui-kit-field',
    'ui-kit-field-mono',
    'ui-kit-field-invalid',
    'ui-kit-field-number',
    'ui-kit-field-select',
    'ui-kit-field-search',
    'ui-kit-field-textarea',
    'ui-kit-text-input',
    'ui-kit-text-input-mono',
    'ui-kit-text-input-invalid',
    'ui-kit-number-input',
    'ui-kit-select',
    'ui-kit-search-input',
    'ui-kit-textarea',
    'ui-kit-checkbox',
    'ui-kit-switch',
    'ui-kit-checkbox-disabled',
    'ui-kit-radio-group',
    'ui-kit-segmented',
    'ui-kit-slider',
    'ui-kit-status',
    ...TONES.map((tone) => `ui-kit-badge-${tone}`),
    'ui-kit-badge-icon',
    ...TONES.map((tone) => `ui-kit-status-dot-${tone}`),
    'ui-kit-status-dot-live',
    ...TONES.map((tone) => `ui-kit-status-badge-${tone}`),
    'ui-kit-status-badge-live',
    'ui-kit-notice-info',
    'ui-kit-notice-ok',
    'ui-kit-notice-warn',
    'ui-kit-notice-danger',
    'ui-kit-surfaces',
    'ui-kit-toolbar',
    'ui-kit-card',
    'ui-kit-card-selected',
    'ui-kit-card-interactive',
    'ui-kit-list-row',
    'ui-kit-list-row-selected',
    'ui-kit-list-row-disabled',
    'ui-kit-app-icon',
    'ui-kit-key-value',
    'ui-kit-progress',
    'ui-kit-spinner',
    'ui-kit-spinner-bare',
    'ui-kit-empty-state',
    'ui-kit-overlays',
    'ui-kit-open-dialog',
    'ui-kit-open-sheet',
    'ui-kit-open-menu',
    'ui-kit-icons',
    'ui-kit-tokens',
    'ui-kit-palette',
    'ui-kit-variants',
    'ui-kit-variant-field',
    'ui-kit-variant-night',
    'ui-kit-variant-day',
];

/** Colour tokens the panel must show with a swatch (plan section 3.1). */
const COLOR_TOKENS = [
    '--tp-black',
    '--tp-bg',
    '--tp-panel',
    '--tp-surface',
    '--tp-raised',
    '--tp-inset',
    '--tp-line',
    '--tp-line-strong',
    '--tp-text',
    '--tp-text-muted',
    '--tp-text-faint',
    '--tp-accent',
    '--tp-accent-strong',
    '--tp-accent-soft',
    '--tp-ok',
    '--tp-warn',
    '--tp-danger',
    '--tp-danger-text',
    '--tp-focus',
    '--tp-icon-plate',
    '--tp-icon-ink',
];

/** Layout/type tokens the panel must show as text (plan section 3.1). */
const METRIC_TOKENS = [
    '--tp-font-ui',
    '--tp-font-data',
    '--tp-font-size',
    '--tp-font-size-sm',
    '--tp-font-size-label',
    '--tp-font-size-title',
    '--tp-tracking-label',
    '--tp-space-1',
    '--tp-space-2',
    '--tp-space-3',
    '--tp-space-4',
    '--tp-space-5',
    '--tp-radius-sm',
    '--tp-control',
    '--tp-touch',
    '--tp-duration',
];

/** Palette members the JS theme API must expose. */
const PALETTE_KEYS = [
    'black', 'bg', 'panel', 'surface', 'raised', 'inset', 'line', 'lineStrong',
    'text', 'textMuted', 'textFaint', 'accent', 'accentStrong', 'onAccent',
    'onDanger', 'ok', 'warn', 'danger', 'dangerText', 'focus', 'iconPlate',
    'iconInk',
];

/** Core icon set from plan section 3.4 (app-specific icons, e.g. the
    Vehicle app's control-tile set, are not part of the shared host set). */
const CORE_ICONS = [
    'map', 'gps', 'layers', 'marker', 'polyline', 'search', 'send', 'back',
    'close', 'add', 'remove', 'settings', 'signal', 'link', 'warning', 'check',
    'chevron-down', 'clock', 'user', 'group', 'radio', 'antenna', 'volume',
    'speaker', 'mic', 'power', 'route', 'battery', 'lock', 'copy', 'qr',
    'package', 'truck', 'clipboard', 'pin', 'filter', 'refresh',
];

const testIdSelector = (id) => `[data-testid="${id}"]`;

async function openUiKitPanel(page) {
    const available = await page
        .waitForFunction(
            (panelId) => window.TacPhone?.apps?.knownPanels?.has?.(panelId) === true,
            PANEL_ID,
            { timeout: 30000 },
        )
        .then(() => true)
        .catch(() => false);

    if (!available) {
        skip(
            `The host page does not provide ${PANEL_ID}; a debug (DEV) page is required for the UI kit.`,
        );
    }

    const opened = await page.evaluate(({ panelId, selector }) => {
        const tabsetId = window.TacPhone.panels.list()[0]?.tabSetId ?? null;
        const info = window.TacPhone.panels.open(panelId, {
            placement: 'tab',
            tabsetId,
            select: true,
        });
        return Boolean(info) && Boolean(document.querySelector(selector));
    }, { panelId: PANEL_ID, selector: testIdSelector(PANEL_TESTID) });

    if (!opened) {
        // The open may resolve before React commits the first render.
        await page.waitForSelector(testIdSelector(PANEL_TESTID), { state: 'visible', timeout: 15000 });
    }

    await page.waitForSelector(testIdSelector(PANEL_TESTID), { state: 'visible', timeout: 15000 });
}

/** Color/background resolution of a token through a hidden probe element. */
async function assertPrimitivesPresent(page) {
    const missing = await page.evaluate(
        (ids) => ids.filter((id) => !document.querySelector(`[data-testid="${id}"]`)),
        EXPECTED_TESTIDS,
    );

    assert(
        missing.length === 0,
        `The UI kit is missing primitives/states: ${missing.join(', ')}`,
    );
}

async function assertTokensAndPalette(page) {
    const problems = await page.evaluate(({ colorTokens, metricTokens, paletteKeys }) => {
        const issues = [];
        const root = document.documentElement;
        const tokenValue = (name) => getComputedStyle(root).getPropertyValue(name).trim();
        const probe = installTokenProbePlaceholder();

        for (const token of colorTokens) {
            const testId = `ui-kit-token-${token.replace(/^--tp-/, '')}`;
            const cell = document.querySelector(`[data-testid="${testId}"]`);
            if (!cell) {
                issues.push(`missing swatch ${token}`);
                continue;
            }

            const value = tokenValue(token);
            if (!value) {
                issues.push(`${token} resolves to an empty value`);
                continue;
            }

            const shown = cell.querySelector('code')?.textContent?.trim() ?? '';
            if (shown !== value) {
                issues.push(`${token} shows "${shown}" but resolves to "${value}"`);
            }

            const swatch = cell.querySelector('[aria-hidden="true"]');
            if (!swatch) {
                issues.push(`${token} has no swatch element`);
                continue;
            }

            const expected = probe.background(token);
            const actual = getComputedStyle(swatch).backgroundColor;
            if (actual !== expected) {
                issues.push(`${token} swatch paints ${actual}, expected ${expected}`);
            }
        }

        for (const token of metricTokens) {
            const testId = `ui-kit-metric-${token.replace(/^--tp-/, '')}`;
            const row = document.querySelector(`[data-testid="${testId}"]`);
            if (!row) {
                issues.push(`missing metric row ${token}`);
                continue;
            }

            const value = tokenValue(token);
            const shown = row.querySelectorAll('code')[1]?.textContent?.trim() ?? '';
            if (!value) {
                issues.push(`${token} resolves to an empty value`);
            } else if (shown !== value) {
                issues.push(`${token} row shows "${shown}" but resolves to "${value}"`);
            }
        }

        const palette = window.TacPhone.theme.palette();

        for (const key of paletteKeys) {
            const row = document.querySelector(`[data-testid="ui-kit-palette-${key}"]`);
            if (!row) {
                issues.push(`missing palette row ${key}`);
                continue;
            }

            if (!(key in palette)) {
                issues.push(`theme palette has no member ${key}`);
                continue;
            }

            const expected = palette[key];
            const shown = row.querySelectorAll('code')[1]?.textContent?.trim() ?? '';
            if (shown !== expected) {
                issues.push(`palette ${key} shows "${shown}" but is "${expected}"`);
            }

            const swatch = row.querySelector('[aria-hidden="true"]');
            if (!swatch) {
                issues.push(`palette ${key} has no swatch`);
                continue;
            }

            const actual = getComputedStyle(swatch).backgroundColor;
            probe.setBackgroundValue(expected);
            const resolved = probe.value();
            if (actual !== resolved) {
                issues.push(`palette ${key} swatch paints ${actual}, expected ${resolved}`);
            }
        }

        probe.remove();
        return issues;

        // A tiny probe that accepts any CSS colour value (palette entries are
        // not `var()` references).
        function installTokenProbePlaceholder() {
            const element = document.createElement('span');
            element.style.position = 'absolute';
            element.style.visibility = 'hidden';
            document.body.appendChild(element);

            return {
                background(token) {
                    element.style.background = `var(${token})`;
                    return getComputedStyle(element).backgroundColor;
                },
                setBackgroundValue(value) {
                    element.style.background = value;
                },
                value() {
                    return getComputedStyle(element).backgroundColor;
                },
                remove() {
                    element.remove();
                },
            };
        }
    }, { colorTokens: COLOR_TOKENS, metricTokens: METRIC_TOKENS, paletteKeys: PALETTE_KEYS });

    assert(problems.length === 0, `Token/palette mismatches:\n  - ${problems.join('\n  - ')}`);
}

async function assertVariants(page) {
    const problems = await page.evaluate(() => {
        const issues = [];
        const root = document.documentElement;
        const rootAccent = getComputedStyle(root).getPropertyValue('--tp-accent').trim();

        for (const variant of ['field', 'night', 'day']) {
            const element = document.querySelector(`[data-testid="ui-kit-variant-${variant}"]`);
            if (!element) {
                issues.push(`missing ${variant} variant preview`);
                continue;
            }

            if (element.dataset.tpTheme !== variant) {
                issues.push(`${variant} preview sets data-tp-theme="${element.dataset.tpTheme}"`);
            }

            const accent = getComputedStyle(element).getPropertyValue('--tp-accent').trim();
            if (!accent) {
                issues.push(`${variant} preview has no --tp-accent`);
                continue;
            }

            if (variant === 'field' && accent !== rootAccent) {
                issues.push(`field preview accent ${accent} differs from root ${rootAccent}`);
            }

            const probe = document.createElement('span');
            probe.style.background = accent;
            document.body.appendChild(probe);
            const accentPaint = getComputedStyle(probe).backgroundColor;
            probe.remove();

            const badges = [...element.querySelectorAll('span')];
            const accentBadge = badges.find((badge) => badge.textContent?.trim() === 'accent');
            if (!accentBadge) {
                issues.push(`${variant} preview has no accent badge`);
            } else if (getComputedStyle(accentBadge).borderTopColor !== accentPaint) {
                issues.push(`${variant} accent badge does not use the variant accent`);
            }
        }

        return issues;
    });

    assert(problems.length === 0, `Theme variant mismatches:\n  - ${problems.join('\n  - ')}`);
}

async function assertPrimitiveStyling(page) {
    const problems = await page.evaluate((tones) => {
        const issues = [];
        const root = document.documentElement;
        const token = (name) => getComputedStyle(root).getPropertyValue(name).trim();

        const probe = document.createElement('span');
        probe.style.position = 'absolute';
        probe.style.visibility = 'hidden';
        document.body.appendChild(probe);

        const colorOf = (name) => {
            probe.style.color = `var(${name})`;
            return getComputedStyle(probe).color;
        };
        const backgroundOf = (name) => {
            probe.style.background = `var(${name})`;
            return getComputedStyle(probe).backgroundColor;
        };

        const byId = (id) => document.querySelector(`[data-testid="${id}"]`);
        const check = (id, property, expected, label) => {
            const element = byId(id);
            if (!element) {
                issues.push(`missing ${id}`);
                return null;
            }

            const actual = getComputedStyle(element)[property];
            if (actual !== expected) {
                issues.push(`${label ?? id} ${property} is ${actual}, expected ${expected}`);
            }

            return element;
        };

        const checkToken = (id, property, tokenName, label) => {
            const element = check(id, property, colorOf(tokenName), label);
            return element;
        };

        // Panel and chrome.
        checkToken('ui-kit-panel', 'backgroundColor', '--tp-bg');
        checkToken('ui-kit-panel-header', 'backgroundColor', '--tp-panel');
        checkToken('ui-kit-toolbar', 'borderBottomColor', '--tp-line');

        // Buttons: one background per variant plus the disabled/loading states.
        checkToken('ui-kit-button-primary', 'backgroundColor', '--tp-accent');
        checkToken('ui-kit-button-primary', 'color', '--tp-on-accent');
        checkToken('ui-kit-button-secondary', 'backgroundColor', '--tp-surface');
        checkToken('ui-kit-button-danger', 'backgroundColor', '--tp-danger');
        checkToken('ui-kit-button-danger', 'color', '--tp-on-danger');

        const primary = byId('ui-kit-button-primary');
        if (primary && !(Number.parseFloat(getComputedStyle(primary).borderRadius) <= 6)) {
            issues.push(`button radius is ${getComputedStyle(primary).borderRadius}, expected <= 6px`);
        }

        const disabled = byId('ui-kit-button-disabled');
        if (disabled && !disabled.hasAttribute('disabled')) {
            issues.push('ui-kit-button-disabled is not disabled');
        }

        const loading = byId('ui-kit-button-loading');
        if (loading && !loading.hasAttribute('disabled')) {
            issues.push('ui-kit-button-loading must be disabled while it loads');
        }

        // Inputs and fields.
        checkToken('ui-kit-text-input', 'backgroundColor', '--tp-inset');
        checkToken('ui-kit-text-input', 'borderTopColor', '--tp-line');
        checkToken('ui-kit-text-input-invalid', 'borderTopColor', '--tp-danger');
        checkToken('ui-kit-textarea', 'backgroundColor', '--tp-inset');
        checkToken('ui-kit-number-input', 'backgroundColor', '--tp-inset');

        const monoInput = byId('ui-kit-text-input-mono');
        if (monoInput) {
            const fontProbe = document.createElement('span');
            fontProbe.style.fontFamily = 'var(--tp-font-data)';
            document.body.appendChild(fontProbe);
            const expected = getComputedStyle(fontProbe).fontFamily;
            fontProbe.remove();
            if (getComputedStyle(monoInput).fontFamily !== expected) {
                issues.push('mono input does not use the data font');
            }
        }

        const checkBox = byId('ui-kit-checkbox');
        if (checkBox) {
            const box = checkBox.querySelector('span');
            if (box && getComputedStyle(box).backgroundColor !== backgroundOf('--tp-accent')) {
                issues.push('checked checkbox does not use the accent fill');
            }
        }

        const switchInput = byId('ui-kit-switch');
        if (switchInput) {
            const track = switchInput.querySelector('span');
            if (track && getComputedStyle(track).borderTopColor !== colorOf('--tp-accent')) {
                issues.push('enabled switch does not use the accent border');
            }
        }

        const slider = byId('ui-kit-slider');
        if (slider && !slider.querySelector('input[type="range"]')) {
            issues.push('slider has no range input');
        }

        // Surfaces.
        checkToken('ui-kit-card', 'backgroundColor', '--tp-surface');
        checkToken('ui-kit-card', 'borderTopColor', '--tp-line');
        checkToken('ui-kit-card-selected', 'borderTopColor', '--tp-line-strong');
        checkToken('ui-kit-list-row', 'color', '--tp-text');
        checkToken('ui-kit-list-row', 'borderBottomColor', '--tp-line');
        checkToken('ui-kit-list-row-selected', 'backgroundColor', '--tp-accent-soft');
        checkToken('ui-kit-progress', 'color', '--tp-text');

        // Tones: every Badge/StatusDot/StatusBadge must resolve through the tokens.
        const badgeBorder = {
            neutral: '--tp-line',
            accent: '--tp-accent',
            ok: '--tp-ok',
            warn: '--tp-warn',
            danger: '--tp-danger',
            muted: '--tp-line',
        };
        const dotBackground = {
            neutral: '--tp-text-faint',
            accent: '--tp-accent',
            ok: '--tp-ok',
            warn: '--tp-warn',
            danger: '--tp-danger',
            muted: '--tp-text-faint',
        };

        for (const tone of tones) {
            checkToken(`ui-kit-badge-${tone}`, 'borderTopColor', badgeBorder[tone], `badge ${tone}`);
            checkToken(`ui-kit-status-badge-${tone}`, 'borderTopColor', badgeBorder[tone], `status badge ${tone}`);

            const dot = byId(`ui-kit-status-dot-${tone}`);
            const dotElement = dot?.querySelector('span');
            if (!dotElement) {
                issues.push(`status dot ${tone} has no LED`);
            } else {
                const expected = backgroundOf(dotBackground[tone]);
                if (getComputedStyle(dotElement).backgroundColor !== expected) {
                    issues.push(`status dot ${tone} does not use ${dotBackground[tone]}`);
                }
            }
        }

        // Notices use their semantic tone on the leading rule.
        checkToken('ui-kit-notice-info', 'borderLeftColor', '--tp-text-muted');
        checkToken('ui-kit-notice-ok', 'borderLeftColor', '--tp-ok');
        checkToken('ui-kit-notice-warn', 'borderLeftColor', '--tp-warn');
        checkToken('ui-kit-notice-danger', 'borderLeftColor', '--tp-danger');

        // Touch targets: rows and toggle rows must keep the 40 px hit box.
        const touchTargets = [
            ['ui-kit-list-row', 'list row'],
            ['ui-kit-checkbox', 'checkbox row'],
            ['ui-kit-switch', 'switch row'],
        ];
        for (const [id, label] of touchTargets) {
            const element = byId(id);
            if (!element) {
                continue;
            }
            const height = element.getBoundingClientRect().height;
            if (height < 40) {
                issues.push(`${label} is ${height}px tall, expected >= 40px`);
            }
        }

        const large = byId('ui-kit-button-lg');
        if (large && large.getBoundingClientRect().height < 40) {
            issues.push(`large button is ${large.getBoundingClientRect().height}px tall, expected >= 40px`);
        }

        const medium = byId('ui-kit-button-md');
        if (medium && medium.getBoundingClientRect().height < 30) {
            issues.push(`medium button is ${medium.getBoundingClientRect().height}px tall, expected >= 30px`);
        }

        const iconButton = byId('ui-kit-icon-button-add');
        if (iconButton) {
            const rect = iconButton.getBoundingClientRect();
            const expected = Number.parseFloat(token('--tp-control')) || 32;
            if (rect.width !== expected || rect.height !== expected) {
                issues.push(`icon button is ${rect.width}x${rect.height}, expected ${expected}x${expected}`);
            }
        }

        probe.remove();
        return issues;
    }, TONES);

    assert(problems.length === 0, `Primitive styling mismatches:\n  - ${problems.join('\n  - ')}`);
}

async function assertIcons(page) {
    const result = await page.evaluate(() => {
        const cells = [...document.querySelectorAll('[data-testid^="ui-kit-icon-"]')];
        const issues = [];
        const names = [];

        for (const cell of cells) {
            const raw = cell.getAttribute('data-testid') ?? '';
            const iconName = raw.slice('ui-kit-icon-'.length);
            names.push(iconName);

            const svg = cell.querySelector('svg');
            if (!svg) {
                issues.push(`${iconName} has no SVG`);
                continue;
            }

            if (svg.getAttribute('viewBox') !== '0 0 24 24') {
                issues.push(`${iconName} viewBox is ${svg.getAttribute('viewBox')}, expected 0 0 24 24`);
            }

            if (svg.getAttribute('stroke') !== 'currentColor') {
                issues.push(`${iconName} does not stroke with currentColor`);
            }

            const path = svg.querySelector('path');
            if (!path || !(path.getAttribute('d') ?? '').trim()) {
                issues.push(`${iconName} has no path data`);
            }
        }

        return { names, issues };
    });

    assert(result.names.length > 0, 'The UI kit rendered no icons');
    assert(result.issues.length === 0, `Icon mismatches:\n  - ${result.issues.join('\n  - ')}`);

    const missing = CORE_ICONS.filter((icon) => !result.names.includes(icon));
    assert(missing.length === 0, `Core icon set is missing: ${missing.join(', ')}`);
}

/** Keyboard focus, then read the focus ring. */
async function focusWithKeyboard(page, testId) {
    const locator = page.locator(testIdSelector(testId));
    await locator.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');

    return page.evaluate((id) => {
        const element = document.querySelector(`[data-testid="${id}"]`);
        const style = getComputedStyle(element);
        return {
            active: document.activeElement === element,
            focusVisible: element.matches(':focus-visible'),
            outlineColor: style.outlineColor,
            outlineStyle: style.outlineStyle,
            outlineWidth: style.outlineWidth,
        };
    }, testId);
}

async function assertFocusRings(page) {
    const focusToken = await page.evaluate(() => {
        const probe = document.createElement('span');
        probe.style.color = 'var(--tp-focus)';
        document.body.appendChild(probe);
        const value = getComputedStyle(probe).color;
        probe.remove();
        return value;
    });

    const button = await focusWithKeyboard(page, 'ui-kit-button-primary');
    assert(button.active, 'Keyboard focus did not land on the primary button');
    assert(button.focusVisible, 'The primary button does not match :focus-visible after keyboard focus');
    equal(button.outlineStyle, 'solid', 'The primary button focus ring is not solid');
    equal(button.outlineColor, focusToken, 'The primary button focus ring does not use --tp-focus');

    const input = await focusWithKeyboard(page, 'ui-kit-text-input');
    assert(input.active, 'Keyboard focus did not land on the text input');
    assert(input.focusVisible, 'The text input does not match :focus-visible after keyboard focus');
    equal(input.outlineColor, focusToken, 'The text input focus ring does not use --tp-focus');
}

async function assertOverlay(page, { openTestId, overlayTestId, role, closeKey = 'Escape' }) {
    await page.locator(testIdSelector(openTestId)).click();
    await page.waitForSelector(testIdSelector(overlayTestId), { state: 'visible', timeout: 10000 });

    const info = await page.evaluate(({ overlayId }) => {
        const element = document.querySelector(`[data-testid="${overlayId}"]`);
        if (!element) {
            return null;
        }

        const rootAccent = getComputedStyle(document.documentElement).getPropertyValue('--tp-accent').trim();
        // The Dialog test hook sits on the ThemeRoot backdrop, the Sheet and
        // Menu hooks sit on the role-bearing element itself.
        const roleElement = element.hasAttribute('role') ? element : element.querySelector('[role]');

        return {
            inBody: document.body.contains(element),
            themed: Boolean(element.closest('.tp-theme')),
            accent: getComputedStyle(element).getPropertyValue('--tp-accent').trim(),
            rootAccent,
            role: roleElement?.getAttribute('role') ?? null,
            visible: element.getBoundingClientRect().width > 0 && element.getBoundingClientRect().height > 0,
        };
    }, { overlayId: overlayTestId });

    assert(info, `${overlayTestId} did not render`);
    assert(info.visible, `${overlayTestId} is not visible`);
    equal(info.role, role, `${overlayTestId} has the wrong role`);
    // The Sheet is an in-panel overlay (documented in plan section 5.4); only
    // the portaled Dialog and Menu carry their own ThemeRoot.
    if (overlayTestId !== 'ui-kit-sheet') {
        assert(info.themed, `${overlayTestId} is not inside a ThemeRoot (.tp-theme)`);
    }
    equal(info.accent, info.rootAccent, `${overlayTestId} does not inherit the active theme variant`);

    if (overlayTestId === 'ui-kit-dialog') {
        assert(info.inBody, 'The dialog must be portaled to document.body');
    }

    if (overlayTestId === 'ui-kit-menu') {
        const menuItems = await page.locator(`${testIdSelector(overlayTestId)} [role="menuitem"]`).count();
        assert(menuItems >= 4, `The menu rendered ${menuItems} items, expected 4`);
    }

    await page.keyboard.press(closeKey);
    await page.waitForSelector(testIdSelector(overlayTestId), { state: 'detached', timeout: 10000 });
}

export async function run({ pageUrl, options }) {
    const { browser, page, consoleErrors } = await launchHostPage({
        pageUrl,
        headed: options?.headed === true,
        slowMo: options?.slow ?? 0,
    });

    try {
        await openUiKitPanel(page);

        await assertPrimitivesPresent(page);
        await assertTokensAndPalette(page);
        await assertVariants(page);
        await assertPrimitiveStyling(page);
        await assertIcons(page);
        await assertFocusRings(page);

        await assertOverlay(page, {
            openTestId: 'ui-kit-open-dialog',
            overlayTestId: 'ui-kit-dialog',
            role: 'dialog',
        });
        await assertOverlay(page, {
            openTestId: 'ui-kit-open-sheet',
            overlayTestId: 'ui-kit-sheet',
            role: 'dialog',
        });
        await assertOverlay(page, {
            openTestId: 'ui-kit-open-menu',
            overlayTestId: 'ui-kit-menu',
            role: 'menu',
        });

        if (consoleErrors.length > 0) {
            throw new Error(`The UI kit raised uncaught errors: ${consoleErrors.join(' | ')}`);
        }
    } finally {
        await page.close().catch(() => {});
        await browser.close().catch(() => {});
    }
}
