import type { JSX } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { ChatRoomSummary, SendResult } from '../api';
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

    // A new room means stale toggle state from another conversation.
    useEffect(() => {
        setConfirmingPrivate(false);
        setTogglingPublic(false);
        setExpectedPublic(undefined);
        setPublicNotice(undefined);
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

    const send = async (text: string): Promise<{ ok: boolean; error?: string }> => {
        const result: SendResult = await chatStore.sendMessage(room.id, text);

        return { ok: result.ok, error: result.error };
    };

    const error = state.lastError !== undefined && state.lastError !== dismissedError
        ? state.lastError
        : undefined;

    const participantCount = room.participants.length;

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
                                {t('STR_ACE_Tacphone_Messenger_RoomPublic_Badge')}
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
                                setDismissedError(state.lastError);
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
                    messages.map((message, index) => {
                        const previous = index > 0 ? messages[index - 1] : undefined;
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
                    })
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
