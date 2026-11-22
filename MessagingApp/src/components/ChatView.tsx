import type { JSX } from 'react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type { ChatObject, ChatRoomSummary, SendResult } from '../api';
import { presenceText, showsSenderGroups } from '../format';
import type { ChatStoreState } from '../state/ChatStore';
import { chatStore } from '../state/ChatStore';
import { roomDisplayName } from '../state/roomUtils';
import { useMessengerUi } from '../ui';
import { Composer } from './Composer';
import { DialogActions, FloatingDialog } from './FloatingDialog';
import { BackIcon, InviteIcon, UserPlusIcon, UsersIcon } from './icons';
import { MessageItem } from './MessageItem';
import { EmptyState, PresenceDot, StatusStrip } from './Ui';
import { t } from '../i18n';
import styles from './ChatView.module.css';
import dialogStyles from './Dialogs.module.css';

interface ChatViewProps {
    room: ChatRoomSummary;
    state: ChatStoreState;
    /** Extrapolated server time. */
    now: number;
    /** True in the single-pane layout; shows the back button. */
    narrow: boolean;
    onBack(): void;
}

/** Time gap after which a new sender group starts even for the same author. */
const GROUP_GAP_SECONDS = 5 * 60;

/** Messages rendered by default; "Show older messages" grows the window. */
const TAIL_WINDOW = 100;
/** How many earlier messages one expansion adds. */
const TAIL_STEP = 100;

/** Selected room: header, message list and composer. */
export function ChatView({ room, state, now, narrow, onBack }: ChatViewProps): JSX.Element {
    const ui = useMessengerUi();
    const listRef = useRef<HTMLDivElement>(null);
    const [dismissedError, setDismissedError] = useState<string | undefined>(undefined);
    /** "Make private" confirmation dialog, waiting for the user. */
    const [confirmingPrivate, setConfirmingPrivate] = useState(false);
    /** True while a `SetRoomPublic` request is in flight. */
    const [togglingPublic, setTogglingPublic] = useState(false);
    // The state guard above only becomes visible after a re-render; the ref
    // keeps a double tap from sending two `SetRoomPublic` requests.
    const toggleInFlightRef = useRef(false);
    /** Requested public state of a successful toggle; the upsert announces it. */
    const [expectedPublic, setExpectedPublic] = useState<boolean | undefined>(undefined);
    /** Public state to announce in a brief status strip. */
    const [publicNotice, setPublicNotice] = useState<boolean | undefined>(undefined);

    const messages = state.messages[room.id] ?? [];
    /** Size of the rendered tail window; the full list always stays in state. */
    const [visibleCount, setVisibleCount] = useState(TAIL_WINDOW);
    /**
     * Topmost visible row captured before a tail expansion and its position
     * in the scroll content; the layout effect keeps the row in place.
     */
    const expandRef = useRef<{ anchor: HTMLElement; offset: number } | null>(null);
    const selfUid = state.self?.uid;
    const displayName = roomDisplayName(room, selfUid);
    const isPublic = room.kind === 'group' && room.isPublic === true;
    const isCreator = room.kind === 'group'
        && selfUid !== undefined
        && selfUid === room.createdBy;
    const isParticipant = selfUid !== undefined
        && room.participants.some(participant => participant.uid === selfUid);
    const showGroupNames = showsSenderGroups(room.participants);
    const presence = room.presence;

    const joinedRoomIds = useMemo(() => {
        const ids = new Set<string>();
        for (const known of state.rooms) {
            if (selfUid === undefined) break;
            if (known.participants.some(participant => participant.uid === selfUid)) ids.add(known.id);
        }

        return ids;
    }, [state.rooms, selfUid]);

    // Jump to the newest message when the room changes.
    useEffect(() => {
        const element = listRef.current;
        if (!element) return;

        element.scrollTop = element.scrollHeight;
    }, [room.id]);

    // Follow new messages only when the user is already near the bottom.
    useEffect(() => {
        const element = listRef.current;
        if (!element) return;

        const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
        if (distance < 140) element.scrollTop = element.scrollHeight;
    }, [messages.length]);

    // A tail expansion prepends older messages; keep the anchored row in
    // place. Measuring the row instead of the scroll height means a message
    // that lands in the same commit as the expansion cannot shift the view.
    useLayoutEffect(() => {
        const pending = expandRef.current;
        if (pending === null) return;
        expandRef.current = null;

        const element = listRef.current;
        if (!element) return;

        const offset = pending.anchor.getBoundingClientRect().top
            - element.getBoundingClientRect().top
            + element.scrollTop;
        element.scrollTop += offset - pending.offset;
    }, [visibleCount]);

    const showOlder = (): void => {
        const element = listRef.current;
        if (element) {
            // Anchor on the row the viewport top edge sits in (or the first
            // row above the fold); message rows keep their DOM node across
            // the expansion, so the layout effect can re-measure them.
            for (const child of Array.from(element.children)) {
                if (child instanceof HTMLButtonElement) continue;

                const row = child as HTMLElement;
                const top = row.getBoundingClientRect().top - element.getBoundingClientRect().top;
                if (top + row.clientHeight > 0) {
                    expandRef.current = { anchor: row, offset: top + element.scrollTop };
                    break;
                }
            }
        }

        // The list bounds the window, so the counter cannot run past it.
        setVisibleCount(count => Math.min(count + TAIL_STEP, messages.length));
    };

    // A new room means stale toggle state and a fresh tail window.
    useEffect(() => {
        setConfirmingPrivate(false);
        setTogglingPublic(false);
        setExpectedPublic(undefined);
        setPublicNotice(undefined);
        setVisibleCount(TAIL_WINDOW);
    }, [room.id]);

    // Announce the flip once the room upsert carries the requested state.
    useEffect(() => {
        if (expectedPublic === undefined || room.isPublic !== expectedPublic) return;

        const requested = expectedPublic;
        setExpectedPublic(undefined);
        setPublicNotice(requested);

        const timer = window.setTimeout(() => {
            setPublicNotice(undefined);
        }, 4000);

        return () => {
            window.clearTimeout(timer);
        };
    }, [expectedPublic, room.isPublic]);

    const togglePublic = async (isPublic: boolean): Promise<void> => {
        if (toggleInFlightRef.current) return;

        toggleInFlightRef.current = true;
        setTogglingPublic(true);
        setConfirmingPrivate(false);

        try {
            const result = await chatStore.setRoomPublic(room.id, isPublic);
            // A rejection surfaces through `lastError`; the success flip is
            // observed on the room upsert by the effect above.
            if (result.ok) setExpectedPublic(isPublic);
        } finally {
            toggleInFlightRef.current = false;
            setTogglingPublic(false);
        }
    };

    const send = async (
        text: string,
        objects?: ChatObject[],
    ): Promise<{ ok: boolean; error?: string }> => {
        const result: SendResult = await chatStore.sendMessage(room.id, text, objects);

        return { ok: result.ok, error: result.error };
    };

    // The dismissal is keyed by command and text: the same message raised by
    // a different command (or after the request changed) shows again.
    const lastErrorKey = state.lastError === undefined
        ? undefined
        : `${state.lastErrorRequest ?? ''}:${state.lastError}`;
    const error = lastErrorKey !== undefined && lastErrorKey !== dismissedError
        ? state.lastError
        : undefined;

    const participantCount = room.participants.length;

    // Bounded render: only the tail of the list is mounted; the "show older"
    // button above it expands the window (the layout effect above keeps the
    // viewport anchored while older messages are prepended).
    const visibleMessages = messages.length > visibleCount
        ? messages.slice(messages.length - visibleCount)
        : messages;
    const hiddenCount = messages.length - visibleMessages.length;

    return (
        <section className={styles.view} aria-label={t('STR_ACE_Tacphone_Messenger_ChatView_Conversation')}>
            <header className={styles.header}>
                {narrow && (
                    <button
                        type="button"
                        className={`${styles.iconButton} ${styles.back}`}
                        aria-label={t('STR_ACE_Tacphone_Messenger_ChatView_Back')}
                        onClick={onBack}
                    >
                        <BackIcon className={styles.icon} />
                    </button>
                )}

                <div className={styles.heading}>
                    <div className={styles.titleRow}>
                        <div className={styles.title} title={displayName}>
                            {displayName}
                        </div>
                        {isPublic && (
                            <span className={styles.publicBadge}>
                                {t('STR_MISSION_PUBLIC')}
                            </span>
                        )}
                    </div>
                    <div className={styles.meta}>
                        {presence && <PresenceDot presence={presence} />}
                        <span>
                            {participantCount === 1
                                ? t('STR_ACE_Tacphone_Messenger_ChatView_Participant_One')
                                : t('STR_ACE_Tacphone_Messenger_ChatView_Participant_Other', participantCount)}
                            {presence ? ` - ${presenceText(presence)}` : ''}
                        </span>
                    </div>
                </div>

                <div className={styles.actions}>
                    <button
                        type="button"
                        className={styles.iconButton}
                        title={t('STR_ACE_Tacphone_Messenger_ChatView_Members')}
                        data-tooltip={t('STR_ACE_Tacphone_Messenger_ChatView_MembersHint')}
                        aria-label={t('STR_ACE_Tacphone_Messenger_ChatView_Members')}
                        onClick={() => {
                            ui.openMembers(room.id);
                        }}
                    >
                        <UsersIcon className={styles.icon} />
                    </button>
                    {(room.kind === 'group' || room.participants.length < 2) && (
                        <button
                            type="button"
                            className={styles.iconButton}
                            title={t('STR_ACE_Tacphone_Messenger_ChatView_Invite')}
                            data-tooltip={t('STR_ACE_Tacphone_Messenger_ChatView_InviteHint')}
                            aria-label={t('STR_ACE_Tacphone_Messenger_ChatView_Invite')}
                            onClick={() => {
                                ui.openInvite(room.id);
                            }}
                        >
                            <InviteIcon className={styles.icon} />
                        </button>
                    )}
                    {(room.kind === 'group' || room.participants.length < 2) && (
                        <button
                            type="button"
                            className={styles.iconButton}
                            title={t('STR_ACE_Tacphone_Messenger_ChatView_AddParticipants')}
                            data-tooltip={t('STR_ACE_Tacphone_Messenger_ChatView_AddParticipantsHint')}
                            aria-label={t('STR_ACE_Tacphone_Messenger_ChatView_AddParticipants')}
                            onClick={() => {
                                ui.openAddParticipants(room.id);
                            }}
                        >
                            <UserPlusIcon className={styles.icon} />
                        </button>
                    )}
                    {isCreator && (
                        <button
                            type="button"
                            className={styles.publicToggle}
                            title={isPublic
                                ? t('STR_ACE_Tacphone_Messenger_RoomPublic_MakePrivate')
                                : t('STR_ACE_Tacphone_Messenger_RoomPublic_MakePublic')}
                            aria-label={isPublic
                                ? t('STR_ACE_Tacphone_Messenger_RoomPublic_MakePrivate')
                                : t('STR_ACE_Tacphone_Messenger_RoomPublic_MakePublic')}
                            disabled={togglingPublic}
                            onClick={() => {
                                if (isPublic) {
                                    setConfirmingPrivate(true);
                                } else {
                                    void togglePublic(true);
                                }
                            }}
                        >
                            {isPublic
                                ? t('STR_ACE_Tacphone_Messenger_RoomPublic_MakePrivate')
                                : t('STR_ACE_Tacphone_Messenger_RoomPublic_MakePublic')}
                        </button>
                    )}
                </div>
            </header>

            {!state.connected && (
                <StatusStrip tone="error">{t('STR_ACE_Tacphone_Messenger_ChatView_Disconnected')}</StatusStrip>
            )}
            {state.connected && state.syncing && messages.length === 0 && (
                <StatusStrip>{t('STR_ACE_Tacphone_Messenger_ChatView_Syncing')}</StatusStrip>
            )}
            {error && (
                <StatusStrip
                    tone="error"
                    action={(
                        <button
                            type="button"
                            className={styles.dismiss}
                            aria-label={t('str_disp_close')}
                            onClick={() => {
                                setDismissedError(lastErrorKey);
                            }}
                        >
                            x
                        </button>
                    )}
                >
                    {error}
                </StatusStrip>
            )}
            {publicNotice !== undefined && (
                <StatusStrip>
                    {publicNotice
                        ? t('STR_ACE_Tacphone_Messenger_RoomPublic_MadePublic')
                        : t('STR_ACE_Tacphone_Messenger_RoomPublic_MadePrivate')}
                </StatusStrip>
            )}

            <div className={styles.messages} ref={listRef}>
                {messages.length === 0 ? (
                    <EmptyState
                        title={t('STR_ACE_Tacphone_Messenger_ChatView_EmptyTitle')}
                        hint={t('STR_ACE_Tacphone_Messenger_ChatView_EmptyHint', displayName || t('STR_ACE_Tacphone_Messenger_ChatView_TheRoom'))}
                    />
                ) : (
                    <>
                        {hiddenCount > 0 && (
                            <button
                                type="button"
                                className={styles.showOlder}
                                onClick={showOlder}
                            >
                                {t('STR_ACE_Tacphone_Messenger_ChatView_ShowOlder')}
                            </button>
                        )}
                        {visibleMessages.map((message, index) => {
                            const previous = index > 0 ? visibleMessages[index - 1] : undefined;
                            const showHeader = previous === undefined
                                || previous.senderUid !== message.senderUid
                                || message.timestamp - previous.timestamp > GROUP_GAP_SECONDS;

                            return (
                                <MessageItem
                                    key={message.id !== '' ? message.id : message.clientMessageId ?? `local-${index}`}
                                    message={message}
                                    room={room}
                                    selfUid={selfUid}
                                    now={now}
                                    showGroupNames={showGroupNames}
                                    showHeader={showHeader}
                                    joinedRoomIds={joinedRoomIds}
                                />
                            );
                        })}
                    </>
                )}
            </div>

            <Composer
                disabled={!state.connected || !isParticipant}
                disabledReason={
                    !state.connected
                        ? t('STR_ACE_Tacphone_Messenger_ChatView_NotConnectedReason')
                        : t('STR_ACE_Tacphone_Messenger_ChatView_NotParticipantReason')
                }
                onSend={send}
            />

            {confirmingPrivate && (
                <FloatingDialog
                    title={t('STR_ACE_Tacphone_Messenger_RoomPublic_MakePrivate')}
                    onClose={() => {
                        setConfirmingPrivate(false);
                    }}
                    footer={(
                        <DialogActions>
                            <button
                                type="button"
                                className={dialogStyles.button}
                                disabled={togglingPublic}
                                onClick={() => {
                                    setConfirmingPrivate(false);
                                }}
                            >
                                {t('STR_3DEN_Display3DEN_ControlsHint_Cancel')}
                            </button>
                            <button
                                type="button"
                                className={`${dialogStyles.button} ${dialogStyles.buttonPrimary}`}
                                disabled={togglingPublic}
                                onClick={() => {
                                    void togglePublic(false);
                                }}
                            >
                                {t('str_a3_cfgvehicles_modulecuratoraddeditableobjects_arguments_addcrew_values_yes')}
                            </button>
                        </DialogActions>
                    )}
                >
                    <div className={dialogStyles.note}>
                        {t('STR_ACE_Tacphone_Messenger_RoomPublic_ConfirmPrivate')}
                    </div>
                </FloatingDialog>
            )}
        </section>
    );
}
