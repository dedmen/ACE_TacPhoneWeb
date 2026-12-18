/**
 * Shared argv parsing and name selection for the test runners.
 *
 * The live runners (run-tests.mjs, run-browser-tests.mjs) and the shared unit
 * runner (unit-runner.mjs) each used to reimplement the same argv loop and
 * the same scenario/module name matching; the copies drifted apart (the
 * browser runner reported its own accepted `--scenario audio.test.mjs` form
 * as unknown). This module is the single source for both.
 *
 * Contract:
 * - Input: a raw argv (`process.argv.slice(2)`) plus a declarative flag spec
 *   (see `parseCliArgs`). Each spec entry maps a camelCase option name to a
 *   long flag (`--<flag>`); `alias` adds one more accepted name for the same
 *   option (the runners accept `--scenario`/`--only` interchangeably).
 * - `parseCliArgs` always accepts `--help`/`-h` (returned as `help: true`)
 *   and rejects unknown arguments and missing values with an Error.
 * - Return shape: one key per spec entry plus `help`. `boolean` flags are
 *   false until seen; string/number options take their `default` (or
 *   undefined) until seen; `number` options are `Number()`-coerced; `repeat`
 *   options collect comma-separated values into a trimmed string array.
 *   `--flag value` and `--flag=value` are accepted. A flag with `bareValue`
 *   uses that value when bare or followed by another flag, and an explicit
 *   value otherwise (the browser runner's `--slow` means 700, `--slow 250`
 *   means 250).
 * - `selectByName` resolves each requested name against an item list using
 *   the name forms every runner accepts: the exact name, the name plus
 *   `suffix` (`.test.mjs` for scenarios, `.unit.mjs` for modules) and the
 *   hyphen-stripped form. An empty request returns the whole list; an
 *   unknown name throws naming the entry and the available names.
 *
 * Browser-free: Node only, no DOM or network.
 */

/**
 * Parses an argv against a declarative flag spec.
 *
 * @param {string[]} argv Raw CLI arguments (`process.argv.slice(2)`).
 * @param {Record<string, {
 *   flag: string,
 *   alias?: string,
 *   type?: 'boolean' | 'string' | 'number',
 *   repeat?: boolean,
 *   bareValue?: unknown,
 *   default?: unknown,
 * }>} spec
 * @returns {Record<string, unknown>} One key per spec entry plus `help`.
 */
export function parseCliArgs(argv, spec) {
    const options = {};
    const byFlag = new Map();

    for (const [name, entry] of Object.entries(spec)) {
        byFlag.set(entry.flag, { name, entry });
        if (entry.alias) {
            byFlag.set(entry.alias, { name, entry });
        }

        if (entry.repeat) {
            options[name] = [];
        } else if (entry.type === 'boolean') {
            options[name] = entry.default ?? false;
        } else {
            options[name] = entry.default;
        }
    }

    options.help = false;

    for (let index = 0; index < argv.length; index += 1) {
        const argument = argv[index];

        if (argument === '--help' || argument === '-h') {
            options.help = true;
            continue;
        }

        const nextValue = () => {
            index += 1;
            if (index >= argv.length) {
                throw new Error(`Missing value after ${argument}`);
            }
            return argv[index];
        };

        const flagName = argument.startsWith('--') ? argument.slice(2).split('=')[0] : argument;
        const inlineValue = argument.includes('=') ? argument.slice(argument.indexOf('=') + 1) : undefined;
        const found = byFlag.get(flagName);

        if (!found) {
            throw new Error(`Unknown argument: ${argument}`);
        }

        const { name, entry } = found;

        if (entry.type === 'boolean') {
            options[name] = true;
            continue;
        }

        let value = inlineValue;
        if (value === undefined) {
            if (entry.bareValue !== undefined) {
                // A bare-flag option takes an explicit value when the next
                // token is not another flag; otherwise it keeps its default.
                const next = argv[index + 1];
                if (next !== undefined && !next.startsWith('--')) {
                    index += 1;
                    value = next;
                } else {
                    value = entry.bareValue;
                }
            } else {
                value = nextValue();
            }
        }

        value = entry.type === 'number' ? Number(value) : String(value);

        if (entry.repeat) {
            options[name].push(...value.split(',').map(part => part.trim()));
        } else {
            options[name] = value;
        }
    }

    return options;
}

/**
 * Whether `requested` names `canonical` in one of the accepted forms: the
 * exact name, the name plus `suffix` (e.g. `audio.test.mjs`) or the
 * hyphen-stripped form.
 *
 * @param {string} canonical The item's canonical name.
 * @param {string} requested The name the user typed.
 * @param {string} [suffix] File suffix form (default `.test.mjs`).
 */
export function matchesName(canonical, requested, suffix = '.test.mjs') {
    return canonical === requested
        || `${canonical}${suffix}` === requested
        || canonical.replaceAll('-', '') === requested.replaceAll('-', '');
}

/**
 * Resolves requested names against an item list (see `matchesName`) and
 * returns the selected items in request order, deduplicated. An empty
 * request returns the whole list; the first unknown name throws.
 *
 * @param {Array<Record<string, unknown>>} items
 * @param {string[]} requested
 * @param {{name?: (item: Record<string, unknown>) => string, suffix?: string, label?: string}} [options]
 * @returns {Array<Record<string, unknown>>}
 */
export function selectByName(items, requested, options = {}) {
    if (requested.length === 0) {
        return items;
    }

    const nameOf = options.name ?? (item => item.name);
    const suffix = options.suffix ?? '.test.mjs';
    const label = options.label ?? 'name';
    const selected = [];

    for (const name of requested) {
        const match = items.find(item => matchesName(nameOf(item), name, suffix));

        if (!match) {
            throw new Error(
                `Unknown ${label} "${name}". Available: ${items.map(nameOf).join(', ')}`,
            );
        }

        if (!selected.includes(match)) {
            selected.push(match);
        }
    }

    return selected;
}
