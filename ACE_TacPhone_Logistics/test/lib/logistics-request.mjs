// The shared `LogisticsRequestInfo` factory for the Logistics unit tests:
// one complete payload (plan §4.2), in the shape the server stores and
// pushes, with `uid-1` as the default requester.

/** One complete request payload, in the shape the server pushes. */
export function makeRequestPayload(overrides = {}) {
    return {
        id: 'L-1',
        description: 'Sandwiches and water',
        location: { kind: 'marker', marker: 'h_q', position: [120.5, -34.25] },
        requesterUid: 'uid-1',
        requesterName: 'Alpha 1-1',
        created: '1762404000',
        state: 'queued',
        history: [{ state: 'queued', byUid: 'uid-1', byName: 'Alpha 1-1', at: '1762404000' }],
        roomId: '',
        ...overrides,
    };
}
