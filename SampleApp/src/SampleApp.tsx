import React from 'react';
import type { AppProps } from '@ace-tacphone/api';

import {
    SAMPLEAPP_SERVICE,
    SAMPLEAPP_SERVICE_VERSION,
    type SampleAppApi,
} from './api';
import { t } from './i18n';
import styles from './SampleApp.module.css';

/** Message text used by both the phone notification and the game-side hint. */
function incrementText(count: number): string {
    return t('STR_ACE_Tacphone_SampleApp_Incremented', count);
}

export function SampleApp(props: AppProps): React.JSX.Element {
    // The host is one global object; props.panel is the live handle of the tab
    // this content is rendered in.
    const host = window.TacPhone;
    // Apps never import host code: the shared component kit is published on the
    // global host object. This is the canonical template for a new app.
    const { ThemeRoot, Panel, PanelHeader, Button, KeyValue } = host.components;
    const { panel } = props;

    const [count, setCount] = React.useState(0);
    // Mirrors `count` for the inter-app service, whose closures outlive renders.
    const countRef = React.useRef(0);
    // Id of the last notification, so pressing the button again replaces it.
    const lastNotificationId = React.useRef<string | undefined>(undefined);

    // Expose the app service for the lifetime of this panel. The host keeps the
    // registration per panel, so StrictMode's double mount is safe: the cleanup
    // unregisters before the effect runs again.
    React.useEffect(() => {
        const api: SampleAppApi = {
            getCount: () => countRef.current,
        };

        return window.TacPhone.interApp.register(panel, {
            service: SAMPLEAPP_SERVICE,
            version: SAMPLEAPP_SERVICE_VERSION,
            api,
        });
    }, [panel]);

    // Game -> panel pushes (the other direction of the request/response above)
    // are demand-driven through data interests: hold one for the lifetime of
    // the panel and the game only assembles and sends data while at least one
    // page holds it. acquire() returns the release function, which the effect
    // cleanup calls on unmount. Pushed messages arrive through
    // OnMessageFromGame (see src/main.tsx), never through a Request reply.
    //
    // React.useEffect(() => window.TacPhone.interests.acquire('SampleApp.counter'), []);

    const increment = () => {
        const nextCount = count + 1;
        const text = incrementText(nextCount);
        countRef.current = nextCount;
        setCount(nextCount);

        // Replace the previous notification instead of stacking banners.
        if (lastNotificationId.current !== undefined) {
            host.notifications.dismiss(lastNotificationId.current);
        }
        lastNotificationId.current = host.notifications.show({
            title: t('STR_ACE_Tacphone_SampleApp_NotificationTitle'),
            body: text,
            app: 'SampleApp',
        });

        // The game shows the same text as a hint and a systemChat message.
        // The promise resolves with the reply hashmap ({ ok: true, count });
        // it rejects only on transport failure or timeout, so a command the
        // handler rejects with { ok: false, error } still resolves and is the
        // case to check for here.
        host.networking
            .Request({
                a: 'SampleApp',
                c: 'Increment',
                count: nextCount,
                text,
            })
            .then((reply: { ok?: boolean; error?: string }) => {
                if (reply.ok === false) {
                    console.warn('SampleApp: game rejected the request:', reply.error);
                }
            })
            .catch((error: unknown) => {
                console.warn('SampleApp: game request failed:', error);
            });
    };

    return (
        <ThemeRoot>
            <Panel>
                <PanelHeader title={t('STR_ACE_Tacphone_SampleApp_Title')} />
                <div className={styles.body}>
                    <div className={styles.label} aria-hidden="true">
                        {t('STR_ACE_Tacphone_SampleApp_Counter')}
                    </div>
                    <div className={styles.counter} aria-live="polite" aria-atomic="true">
                        {count}
                    </div>
                    <KeyValue
                        label={t('STR_ACE_Tacphone_SampleApp_ServiceCount')}
                        value={count}
                    />
                    <Button variant="primary" icon="add" onClick={increment}>
                        {t('STR_ACE_Tacphone_SampleApp_Increment')}
                    </Button>
                </div>
            </Panel>
        </ThemeRoot>
    );
}
