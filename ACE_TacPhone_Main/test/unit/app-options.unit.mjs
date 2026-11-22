/**
 * Unit tests for the options registry (`window.TacPhone.options` backend).
 *
 * The store is React-free and timer-free, so it runs game-free. The tests
 * cover registration validation, value coercion and clamping, the
 * default-vs-override storage rule, change events, reset and the
 * `load()`/`toJson()` persistence envelope used by the saved layout.
 */

import { assert, deepEqual, equal, ok } from '../lib/assertions.mjs';
import { AppOptionsStore } from '../../src/Backend/AppOptions.ts';

export const name = 'app-options';
export const description = 'options registration, coercion, change events and the layout envelope';

function registration() {
    return {
        app: 'Test',
        options: [
            { key: 'volume', label: 'Volume', type: 'number', default: 50, min: 0, max: 100 },
            { key: 'enabled', label: 'Enabled', type: 'boolean', default: true },
            {
                key: 'channel',
                label: 'Channel',
                type: 'select',
                default: 1,
                choices: [{ label: 'One', value: 1 }, { label: 'Two', value: 2 }],
            },
            { key: 'note', label: 'Note', type: 'text', default: '' },
        ],
    };
}

export async function run() {
    const realWarn = console.warn;
    const warns = [];
    console.warn = (...args) => warns.push(args.join(' '));

    try {
        // ----------------------------------------------------------------
        // Registration: valid defaults surface through get().
        // ----------------------------------------------------------------
        {
            const store = new AppOptionsStore();
            store.register(registration());

            equal(store.get('Test', 'volume'), 50, 'number default');
            equal(store.get('Test', 'enabled'), true, 'boolean default');
            equal(store.get('Test', 'channel'), 1, 'select default');
            equal(store.get('Test', 'note'), '', 'text default');
            equal(store.get('Other', 'volume'), undefined, 'unknown app has no values');

            const listed = store.list().find(entry => entry.app === 'Test');
            ok(listed, 'the app is listed');
            equal(listed.options.length, 4, 'all four definitions registered');
        }

        // ----------------------------------------------------------------
        // set() coerces, clamps and rejects values the widget cannot produce.
        // ----------------------------------------------------------------
        {
            const store = new AppOptionsStore();
            store.register(registration());

            store.set('Test', 'volume', '90');
            equal(store.get('Test', 'volume'), 90, 'a numeric string becomes a number');

            store.set('Test', 'volume', 500);
            equal(store.get('Test', 'volume'), 100, 'numbers are clamped to max');

            store.set('Test', 'volume', 'abc');
            equal(store.get('Test', 'volume'), 100, 'a non-numeric string is rejected');

            store.set('Test', 'enabled', 'true');
            equal(store.get('Test', 'enabled'), true, 'a boolean is not coerced from a string');

            store.set('Test', 'channel', '2');
            equal(store.get('Test', 'channel'), 2, 'a choice value keeps the choice type');

            store.set('Test', 'channel', 3);
            equal(store.get('Test', 'channel'), 2, 'a value without a choice is rejected');

            store.set('Test', 'note', 'hello');
            equal(store.get('Test', 'note'), 'hello', 'text is stored as-is');
        }

        // ----------------------------------------------------------------
        // Unknown options and apps only warn.
        // ----------------------------------------------------------------
        {
            const store = new AppOptionsStore();
            store.register(registration());

            warns.length = 0;
            store.set('Test', 'nope', 1);
            store.set('Nope', 'volume', 1);
            assert(warns.length === 2, `two warnings, got ${warns.length}`);
            assert(warns[0].includes('unknown option'), 'unknown option warns');
            assert(warns[1].includes('unknown option'), 'unknown app warns');
        }

        // ----------------------------------------------------------------
        // Invalid registrations are dropped, never half-registered.
        // ----------------------------------------------------------------
        {
            const store = new AppOptionsStore();

            warns.length = 0;
            store.register({
                app: 'Bad',
                options: [
                    'not-an-object',
                    { label: 'No key', type: 'text', default: '' },
                    { key: 'no-label', type: 'text', default: '' },
                    { key: 'bad-type', label: 'Bad', type: 'checkbox', default: true },
                    { key: 'select-no-choices', label: 'Select', type: 'select', default: 'a' },
                    { key: 'ok', label: 'OK', type: 'text', default: '' },
                ],
            });
            assert(warns.length >= 5, `each invalid option warns (${warns.length})`);
            equal(store.get('Bad', 'ok'), '', 'the valid option still registers');
            equal(store.get('Bad', 'bad-type'), undefined, 'the invalid options are gone');

            warns.length = 0;
            store.register({ options: [] });
            store.register({ app: 'Empty', options: ['nope'] });
            assert(warns.length >= 2, 'a registration without any valid option warns');
            assert(!store.list().some(entry => entry.app === 'Empty'), 'no options, no registration');
        }

        // ----------------------------------------------------------------
        // Duplicate keys: the first definition wins.
        // ----------------------------------------------------------------
        {
            const store = new AppOptionsStore();
            store.register({
                app: 'Dup',
                options: [
                    { key: 'k', label: 'First', type: 'text', default: 'first' },
                    { key: 'k', label: 'Second', type: 'text', default: 'second' },
                ],
            });
            equal(store.get('Dup', 'k'), 'first', 'the first definition wins');
        }

        // ----------------------------------------------------------------
        // Values survive re-registration; unregister removes the app.
        // ----------------------------------------------------------------
        {
            const store = new AppOptionsStore();
            const unregister = store.register(registration());
            store.set('Test', 'volume', 80);
            unregister();

            assert(!store.list().some(entry => entry.app === 'Test'), 'unregister removes the app');
            unregister(); // a second call is a no-op

            store.register(registration());
            equal(store.get('Test', 'volume'), 80, 'stored values survive a re-registration');
        }

        // ----------------------------------------------------------------
        // onDidChange reports the change; the subscription is disposable.
        // ----------------------------------------------------------------
        {
            const store = new AppOptionsStore();
            store.register(registration());

            const changes = [];
            const off = store.onDidChange(change => changes.push(change));
            store.set('Test', 'volume', 60);
            off();
            store.set('Test', 'volume', 70);

            equal(changes.length, 1, 'the listener fired once');
            deepEqual(changes[0], { app: 'Test', key: 'volume', value: 60 });
        }

        // ----------------------------------------------------------------
        // reset returns a key, or the whole app, to its defaults.
        // ----------------------------------------------------------------
        {
            const store = new AppOptionsStore();
            store.register(registration());
            store.set('Test', 'volume', 80);
            store.set('Test', 'note', 'x');

            store.reset('Test', 'volume');
            equal(store.get('Test', 'volume'), 50, 'one key resets to its default');
            equal(store.get('Test', 'note'), 'x', 'other keys are untouched');

            store.reset('Test');
            equal(store.get('Test', 'note'), '', 'resetting the app resets every key');
        }

        // ----------------------------------------------------------------
        // The layout envelope stores overrides only, never defaults.
        // ----------------------------------------------------------------
        {
            const store = new AppOptionsStore();
            store.register(registration());

            store.set('Test', 'volume', 50); // equal to the default
            store.set('Test', 'channel', 2);

            deepEqual(store.toJson(), { Test: { channel: 2 } }, 'only non-default overrides are stored');

            store.set('Test', 'channel', 1); // back to the default
            deepEqual(store.toJson(), {}, 'setting a value back to its default drops the override');

            store.load({ Test: { volume: 30, note: 'saved' } });
            equal(store.get('Test', 'volume'), 30, 'load() restores stored values');
            equal(store.get('Test', 'note'), 'saved', 'load() restores other keys');

            store.load(null);
            equal(store.get('Test', 'volume'), 50, 'load(null) clears every override');
        }
    } finally {
        console.warn = realWarn;
    }
}
