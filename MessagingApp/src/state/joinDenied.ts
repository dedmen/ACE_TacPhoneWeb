/**
 * The server's generic side-rule denial for `JoinRoom`, verbatim.
 *
 * Kept in one place because the UI compares against the server's literal to
 * swap it for the localized denial banner. If the SQF message changes, this
 * constant must change with it:
 * `apps/messaging/functions/server/fnc_serverJoinRoom.sqf`
 * (the `_allowed` exit branch).
 */
export const JOIN_DENIED_MESSAGE = 'Joining this room is not allowed';
