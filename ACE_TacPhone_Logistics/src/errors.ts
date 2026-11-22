/**
 * Maps the raw wire strings of server `Error` pushes (plus the local
 * transport-failure token of `reportSendFailure`) to stringtable keys (L-19).
 *
 * The keys are case sensitive: the capitalized strings (`Invalid request`,
 * `No player`, `Not the server`) come from `fnc_serverHandleRequest`, the
 * lowercase ones from the per-command handlers. The wire strings are protocol
 * values — the live suite asserts them byte-identical — so they are mapped at
 * display time only, never rewritten. Anything not in the table (including
 * the dynamic `Unknown Logistics command: <c>` and future server messages)
 * falls back to the generic text; the raw message stays on
 * `logisticsModule.sendError` for dedupe and diagnostics.
 */
const ERROR_KEYS: Readonly<Record<string, string>> = {
    // fnc_serverCreateRequest
    'empty description': 'STR_ACE_Tacphone_Logistics_ErrorEmptyDescription',
    'description too long': 'STR_ACE_Tacphone_Logistics_ErrorDescriptionTooLong',
    'invalid location': 'STR_ACE_Tacphone_Logistics_ErrorInvalidLocation',
    'invalid location kind': 'STR_ACE_Tacphone_Logistics_ErrorInvalidLocation',
    'invalid position': 'STR_ACE_Tacphone_Logistics_ErrorInvalidLocation',
    'missing marker': 'STR_ACE_Tacphone_Logistics_ErrorInvalidLocation',
    'marker too long': 'STR_ACE_Tacphone_Logistics_ErrorInvalidLocation',
    'queue full': 'STR_ACE_Tacphone_Logistics_ErrorQueueFull',
    // fnc_serverSetRequestState
    'request gone': 'STR_ACE_Tacphone_Logistics_ErrorRequestGone',
    'already closed': 'STR_ACE_Tacphone_Logistics_ErrorAlreadyClosed',
    'invalid state': 'STR_ACE_Tacphone_Logistics_ErrorInvalidState',
    'workers only': 'STR_ACE_Tacphone_Logistics_ErrorWorkersOnly',
    'not your request': 'STR_ACE_Tacphone_Logistics_ErrorNotYourRequest',
    // fnc_serverHandleRequest (capitalized by design)
    'Invalid request': 'STR_ACE_Tacphone_Logistics_ErrorGeneric',
    'No player': 'STR_ACE_Tacphone_Logistics_ErrorGeneric',
    'Not the server': 'STR_ACE_Tacphone_Logistics_ErrorGeneric',
    'debug disabled': 'STR_ACE_Tacphone_Logistics_ErrorDebugDisabled',
    'Request failed': 'STR_ACE_Tacphone_Logistics_ErrorGeneric',
    // reportSendFailure's transport-failure token (L-13): a stable raw value,
    // localized back through its own key so the banner keeps one display rule.
    'command failed': 'STR_ACE_Tacphone_Logistics_CommandFailed',
};

/** The stringtable key for one raw error message; the generic text as fallback. */
export function errorKey(message: string): string {
    return ERROR_KEYS[message] ?? 'STR_ACE_Tacphone_Logistics_ErrorGeneric';
}
