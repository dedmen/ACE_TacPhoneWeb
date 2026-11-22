// The dialog's location field is filled from the stubbed Map pickPosition()
// result - marker kind and position kind - and a complete send round trip
// (CreateRequest with a client token, the token-echoing upsert push, dialog
// closes).

import { assert, equal } from '../../../ACE_TacPhone_Main/test/lib/assertions.mjs';

import {
    assertNoPageErrors,
    getRequests,
    LOCAL_UID,
    makeRequest,
    openStubPage,
    pushUpsert,
    rowFor,
} from './helpers.mjs';

const dialogLocationPick = {
    name: 'dialog-location-pick',
    description: 'the location field is filled from a stubbed pickPosition (marker and position kinds)',
    async run({ pageUrl, log, browser }) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

        try {
            const { page, consoleErrors } = await openStubPage(context, pageUrl, log);

            await page.getByRole('button', { name: 'New request', exact: true }).click();
            await page.getByRole('dialog', { name: 'New request' }).waitFor({ state: 'visible', timeout: 10000 });
            await page.fill('#logistics-new-description', 'Crate for the north');

            // Marker kind: the field shows the marker name.
            await page.evaluate(() => {
                window.__LOGISTICS_TEST__.pickResult = {
                    kind: 'marker',
                    marker: 'Green Base',
                    name: 'Green Base',
                    position: [100, 200],
                };
            });
            await page.getByRole('button', { name: 'Pick location', exact: true }).click();
            await page.getByText('Green Base', { exact: true }).waitFor({ state: 'visible', timeout: 10000 });
            log?.('The location field shows the picked marker name');

            // Position kind: the field shows the grid coordinates.
            await page.evaluate(() => {
                window.__LOGISTICS_TEST__.pickResult = { kind: 'position', position: [12345, 67890] };
            });
            await page.getByRole('button', { name: 'Pick location', exact: true }).click();
            await page.getByText('12345 67890', { exact: true }).waitFor({ state: 'visible', timeout: 10000 });
            log?.('The location field shows the picked grid position');

            // Both fields filled: send is enabled. Send and confirm through
            // the matching upsert push (server answers pending, then pushes).
            const sendButton = page.getByRole('button', { name: 'Send request', exact: true });
            equal(await sendButton.isDisabled(), false, 'send is enabled with a description and a location');
            await sendButton.click();

            const createRequests = (await getRequests(page)).filter((request) => request.c === 'CreateRequest');
            assert(
                createRequests.some(
                    (request) =>
                        request.a === 'ACE_TacPhone_Logistics' &&
                        request.description === 'Crate for the north' &&
                        request.location?.kind === 'position' &&
                        request.location?.marker === '' &&
                        JSON.stringify(request.location?.position) === JSON.stringify([12345, 67890]),
                ),
                'the CreateRequest request must carry the description and the picked position location',
            );
            assert(createRequests[0]?.clientToken, 'the CreateRequest request carries a client token');

            // The dialog closes only on the upsert echoing its own token
            // (H-4), so the game-style push carries it top-level.
            await pushUpsert(
                page,
                makeRequest({
                    id: 'req-new',
                    description: 'Crate for the north',
                    requesterUid: LOCAL_UID,
                    requesterName: 'Alice',
                    location: { kind: 'position', marker: '', position: [12345, 67890] },
                }),
                createRequests[0].clientToken,
            );
            await page.getByRole('dialog').waitFor({ state: 'detached', timeout: 10000 });
            await rowFor(page, 'req-new').waitFor({ state: 'visible', timeout: 10000 });
            log?.('The matching upsert closed the dialog and queued the new request');

            assertNoPageErrors(consoleErrors);
        } finally {
            await context.close().catch(() => {});
        }
    },
};

export default dialogLocationPick;
