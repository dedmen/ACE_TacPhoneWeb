// Test page entry: installs the stubbed `window.TacPhone`, loads the app's
// real source module through Vite, and mounts its panel component with a
// realistic AppProps.
//
// The stub is installed BEFORE the app module is imported, because
// `src/main.tsx` runs `new window.TacPhone.utils.CommandRegistry()` at module
// scope. Bare `react` / `react-dom/client` imports here resolve to the same
// pre-bundled modules the app uses, so there is one React instance on the
// page.
//
// Pushes arrive the same way they do in the host: the tests call
// `window.__LOGISTICS_TEST__.push(message)`, which forwards to the app's
// exported `OnMessageFromGame`.

import { createElement } from 'react';
import { createRoot } from 'react-dom/client';

import { installTacPhoneStub } from './ui-stub.js';

const APP_NAME = 'ACE_TacPhone_Logistics';

installTacPhoneStub();

const app = await import('../src/main.tsx');
await app.init();

// Read-only inspection hook for the scenarios (module state after a push).
const moduleModule = await import('../src/LogisticsModule');
window.__LOGISTICS_TEST__.module = moduleModule.logisticsModule;

const panelInfo = (await app.GetTacPhoneApps())[0];

// Game pushes: exactly the host's path (OnMessageFromGame -> CommandRegistry
// -> logisticsModule.handleGameMessage).
window.__LOGISTICS_TEST__.push = (message) => app.OnMessageFromGame(message);

// A stand-in for the host's PanelInstance; the app only passes it to
// interApp.register() and does not call into it.
const panel = {
    instanceId: 'test-panel-1',
    tabId: 'test-tab-1',
    getInfo: () => ({
        tabId: 'test-tab-1',
        title: 'Logistics',
        mounted: true,
        isSelected: true,
        isActive: true,
        isVisible: true,
        isFloating: false,
        isPoppedOut: false,
        rect: { x: 0, y: 0, width: 1280, height: 900 },
        area: 1280 * 900,
    }),
    getConfig: () => ({}),
    activate: () => true,
    setApp: () => {},
    setTitle: () => {},
    setIcon: () => {},
};

const root = createRoot(document.getElementById('app'));
root.render(
    createElement(panelInfo.appComponent, {
        appId: APP_NAME,
        panelId: panelInfo.id,
        node: null,
        model: null,
        panel,
    }),
);

// Wait for the panel's mount-effect flush before reporting ready: the last
// declared effect registers the `logistics` inter-app service, so its
// presence proves the subscription effect is active too — a push arriving
// before that could update the module without re-rendering the panel.
await new Promise((resolve, reject) => {
    const deadline = performance.now() + 15000;

    const check = () => {
        if (window.TacPhone.interApp.list('logistics').length > 0) return resolve();
        if (performance.now() > deadline) {
            return reject(new Error('the Logistics panel never registered its service'));
        }
        requestAnimationFrame(check);
    };

    requestAnimationFrame(check);
});

window.__LOGISTICS_TEST__.ready = true;
