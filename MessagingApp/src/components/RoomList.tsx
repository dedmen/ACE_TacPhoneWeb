import type { JSX } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { ChatPresence, ChatRoomSummary, JoinResult, PublicRoomInfo } from '../api';
import { formatRelativeTime, matchesSearch, ownPreviewPrefix, presenceText, safeColor } from '../format';
import { JOIN_DENIED_MESSAGE } from '../state/joinDenied';
import { publicRoomMatchesSearch } from '../state/publicRoomUtils';
import { messagePreview, roomDisplayName } from '../state/roomUtils';
import { ChatIcon, PlusIcon } from './icons';
import { Avatar, EmptyState, PresenceDot, SearchInput } from './Ui';
import { t } from '../i18n';
import styles from './RoomList.module.css';

interface RoomListProps {
    rooms: readonly ChatRoomSummary[];
    /** Public rooms the local player can join, most recently active first. */
    publicRooms: readonly PublicRoomInfo[];
    activeRoomId: string | undefined;
    selfUid: string | undefined;
    selfPresence: ChatPresence;
    connected: boolean;
    syncing: boolean;
    /**
     * Last `JoinRoom` error, if any; fallback for the join banner when the
     * attempt carries no error of its own. Unrelated command failures must
     * not surface here.
     */
    joinError: string | undefined;
    /** Extrapolated server time. */
    now: number;
    onSelect(roomId: string): void;
    /** Joins a public room; the banner shows the settled result's own error. */
    onJoinPublic(roomId: string): Promise<JoinResult>;
    onCreate(): void;
}

/** Accent colour of a room, taken from the other participants' groups. */
function roomAccent(room: ChatRoomSummary, selfUid: string | undefined): string | undefined {
    const other = room.participants.find(participant => participant.uid !== selfUid);

    return safeColor(other?.groupColor);
}

/** Title of a public room, with the generic label for unnamed rooms. */
function publicRoomName(room: PublicRoomInfo): string {
    const name = room.name.trim();

    return name !== '' ? name : t('str_brief_group');
}

/** "%1 participant" / "%1 participants". */
function participantCountText(count: number): string {
    return count === 1
        ? t('STR_ACE_Tacphone_Messenger_PublicRooms_Participant_One', count)
        : t('STR_ACE_Tacphone_Messenger_PublicRooms_Participant_Other', count);
}

/** Sidebar: header, search, room rows with unread counts and presence. */
export function RoomList({
    rooms,
    publicRooms,
    activeRoomId,
    selfUid,
    selfPresence,
    connected,
    syncing,
    joinError,
    now,
    onSelect,
    onJoinPublic,
    onCreate,
}: RoomListProps): JSX.Element {
    const [query, setQuery] = useState('');
    /** Room whose join request is in flight; one join at a time. */
    const [joiningRoomId, setJoiningRoomId] = useState<string | undefined>(undefined);
    /** Room the join just succeeded for; its row is pruned by the next push. */
    const [joinedRoomId, setJoinedRoomId] = useState<string | undefined>(undefined);
    /** A join failed; the section shows the denial until the next list push. */
    const [joinDenied, setJoinDenied] = useState(false);
    /** Error the last join attempt settled with; wins over the `joinError` prop. */
    const [joinAttemptError, setJoinAttemptError] = useState<string | undefined>(undefined);
    // The state guard above only becomes visible after a re-render; the ref
    // keeps a double tap from starting two joins within the same frame.
    const joinInFlightRef = useRef(false);

    const visibleRooms = useMemo(() => rooms.filter(room => {
        const name = roomDisplayName(room, selfUid);
        const participantNames = room.participants.map(participant => participant.name);

        return matchesSearch(query, name, ...participantNames);
    }), [rooms, selfUid, query]);

    const visiblePublicRooms = useMemo(
        () => publicRooms.filter(room => publicRoomMatchesSearch(query, room)),
        [publicRooms, query],
    );

    // A fresh list push supersedes the row-local join feedback.
    useEffect(() => {
        setJoinDenied(false);
        setJoinedRoomId(undefined);
        setJoinAttemptError(undefined);
    }, [publicRooms]);

    const joinPublic = async (roomId: string): Promise<void> => {
        if (joinInFlightRef.current) return;

        joinInFlightRef.current = true;
        setJoiningRoomId(roomId);
        setJoinDenied(false);

        try {
            const result = await onJoinPublic(roomId);

            setJoinedRoomId(result.ok ? roomId : undefined);
            setJoinDenied(!result.ok);
            setJoinAttemptError(result.ok ? undefined : result.error);
        } finally {
            joinInFlightRef.current = false;
            setJoiningRoomId(undefined);
        }
    };

    // `JOIN_DENIED_MESSAGE` is the server's generic side-rule denial (see
    // `state/joinDenied.ts`); the banner shows the localized text for it.
    // The attempt's own error wins; `joinError` is only the fallback.
    const joinFailure = joinAttemptError ?? joinError;
    const deniedMessage = joinFailure !== undefined && joinFailure !== JOIN_DENIED_MESSAGE
        ? joinFailure
        : t('STR_ACE_Tacphone_Messenger_PublicRooms_JoinDenied');

    // The empty state only once the list is known; while the handshake runs the
    // section simply has not arrived yet.
    const showPublicEmpty = publicRooms.length === 0 && connected && !syncing;

    const totalUnread = rooms.reduce((sum, room) => sum + room.unreadCount, 0);

    return (
        <div className={styles.list} data-testid="messenger-room-list">
            <header className={styles.header}>
                <div className={styles.heading}>
                    <div className={styles.titleRow}>
                        <span className={styles.title}>{t('STR_ACE_Tacphone_Messenger_RoomList_Title')}</span>
                        {totalUnread > 0 && <span className={styles.totalUnread}>{totalUnread}</span>}
                    </div>
                    <div className={styles.selfStatus}>
                        <PresenceDot presence={selfPresence} />
                        <span>{t('STR_ACE_Tacphone_Messenger_RoomList_You', presenceText(selfPresence))}</span>
                    </div>
                </div>
                <button
                    type="button"
                    className={styles.newButton}
                    title={t('STR_ACE_Tacphone_Messenger_RoomList_NewChat')}
                    aria-label={t('STR_ACE_Tacphone_Messenger_RoomList_NewChat')}
                    onClick={onCreate}
                >
                    <PlusIcon className={styles.newIcon} />
                </button>
            </header>

            <div className={styles.search}>
                <SearchInput value={query} onChange={setQuery} placeholder={t('STR_ACE_Tacphone_Messenger_RoomList_SearchRooms')} />
            </div>

            <div className={styles.rooms}>
                <div className={styles.roomScroll}>
                    {visibleRooms.map(room => {
                        const displayName = roomDisplayName(room, selfUid);
                        const accent = roomAccent(room, selfUid);
                        const lastMessage = room.lastMessage;
                        const preview = lastMessage === undefined
                            ? t('STR_ACE_Tacphone_Messenger_RoomList_NoMessages')
                            : ownPreviewPrefix(lastMessage, selfUid)
                                ? t('STR_ACE_Tacphone_Messenger_RoomList_YouPreview', messagePreview(lastMessage))
                                : messagePreview(lastMessage);
                        const unread = room.unreadCount > 0;

                        return (
                            <button
                                key={room.id}
                                type="button"
                                className={styles.row}
                                data-active={room.id === activeRoomId}
                                data-unread={unread}
                                onClick={() => {
                                    onSelect(room.id);
                                }}
                            >
                                <Avatar name={displayName || t('str_a3_rscdisplayremotemissions_buttonlog')} color={accent} size={34} />
                                <span className={styles.rowBody}>
                                    <span className={styles.rowTop}>
                                        <span className={styles.rowName}>{displayName || t('STR_ACE_Tacphone_Messenger_RoomList_ConversationFallback')}</span>
                                        {lastMessage && (
                                            <span className={styles.rowTime}>
                                                {formatRelativeTime(lastMessage.timestamp, now)}
                                            </span>
                                        )}
                                    </span>
                                    <span className={styles.rowBottom}>
                                        <span className={styles.rowPreview}>{preview}</span>
                                        {unread && <span className={styles.unread}>{room.unreadCount}</span>}
                                    </span>
                                </span>
                                <PresenceDot presence={room.presence} className={styles.rowPresence} />
                            </button>
                        );
                    })}

                    {visibleRooms.length === 0 && rooms.length > 0 && (
                        <div className={styles.noResults}>{t('STR_ACE_Tacphone_Messenger_RoomList_NoResults')}</div>
                    )}

                    {rooms.length === 0 && (
                        <div className={styles.empty}>
                            <EmptyState
                                title={connected
                                    ? t('STR_ACE_Tacphone_Messenger_RoomList_EmptyTitle')
                                    : syncing
                                        ? t('STR_ACE_Tacphone_Messenger_RoomList_LoadingTitle')
                                        : t('str_a3_c_man_messenger_01_f0')}
                                hint={
                                    connected
                                        ? t('STR_ACE_Tacphone_Messenger_RoomList_EmptyHint')
                                        : syncing
                                            ? t('STR_ACE_Tacphone_Messenger_RoomList_LoadingHint')
                                            : t('STR_ACE_Tacphone_Messenger_RoomList_OfflineHint')
                                }
                                icon={<ChatIcon />}
                            >
                                {connected ? (
                                    <button type="button" className={styles.emptyButton} onClick={onCreate}>
                                        <PlusIcon className={styles.emptyButtonIcon} />
                                        {t('STR_ACE_Tacphone_Messenger_RoomList_NewChat')}
                                    </button>
                                ) : (
                                    <span />
                                )}
                            </EmptyState>
                        </div>
                    )}
                </div>

                {(visiblePublicRooms.length > 0 || showPublicEmpty) && (
                    <div className={styles.publicArea}>
                        {visiblePublicRooms.length > 0 && (
                            <section className={styles.publicSection} aria-label={t('STR_ACE_Tacphone_Messenger_PublicRooms_Title')}>
                                <div className={styles.publicHeader}>
                                    <span className={styles.publicTitle}>{t('STR_ACE_Tacphone_Messenger_PublicRooms_Title')}</span>
                                    <span className={styles.publicCount}>{visiblePublicRooms.length}</span>
                                </div>

                                {joinDenied && (
                                    <div className={styles.joinDenied} role="alert">{deniedMessage}</div>
                                )}

                                {visiblePublicRooms.map(room => {
                                    const name = publicRoomName(room);
                                    const joining = joiningRoomId === room.id;
                                    const joined = joinedRoomId === room.id;

                                    return (
                                        <div key={room.id} className={`${styles.row} ${styles.publicRow}`}>
                                            <Avatar name={name} size={34} />
                                            <span className={styles.rowBody}>
                                                <span className={styles.rowTop}>
                                                    <span className={styles.rowName}>{name}</span>
                                                    <span className={styles.rowTime}>
                                                        {formatRelativeTime(room.lastActivity ?? room.createdAt, now)}
                                                    </span>
                                                </span>
                                                <span className={styles.rowBottom}>
                                                    <span className={styles.rowPreview}>{participantCountText(room.participants.length)}</span>
                                                </span>
                                            </span>
                                            <button
                                                type="button"
                                                className={styles.joinButton}
                                                disabled={joiningRoomId !== undefined || joined}
                                                onClick={() => {
                                                    void joinPublic(room.id);
                                                }}
                                            >
                                                {joining
                                                    ? t('STR_ACE_Tacphone_Messenger_PublicRooms_Joining')
                                                    : joined
                                                        ? t('STR_ACE_Tacphone_Messenger_PublicRooms_Joined')
                                                        : t('str_disp_multi_join')}
                                            </button>
                                        </div>
                                    );
                                })}
                            </section>
                        )}

                        {showPublicEmpty && (
                            <div className={styles.publicEmpty}>
                                <div>{t('STR_ACE_Tacphone_Messenger_PublicRooms_Empty')}</div>
                                <div className={styles.publicEmptyHint}>{t('STR_ACE_Tacphone_Messenger_PublicRooms_EmptyHint')}</div>
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
