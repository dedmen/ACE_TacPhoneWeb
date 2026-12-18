/**
 * Module-level messenger state.
 *
 * The store deliberately lives outside React so messages, unread counts and
 * notifications keep working while no Messenger panel is mounted. The panel
 * subscribes through `useSyncExternalStore`; every change replaces the state
 * object so React can compare snapshot references.
 *
 * Responsibilities:
 * - merge the chunked `ChatState.*` sync into immutable room/message snapshots;
 * - reconcile optimistic sends through `clientMessageId` (`Message.New` echo);
 * - track player/room presence, unread counts and the active room;
 * - announce page visibility (`SetClientPresence`) on lifecycle changes;
 * - re-`Hello` and re-sync whenever the transport reconnects.
 *
 * `initialize()` is idempotent: StrictMode may call it repeatedly, but only one
 * `Hello`/`RequestChatState` handshake is started here (a reconnect starts a new
 * one on purpose).
 */

import { createExternalStore, errorMessage } from '@ace-tacphone/api';

import type {
    ChatMessage,
    ChatObject,
    ChatObjectPreview,
    ChatParticipant,
    ChatPresence,
    ChatRoom,
    ChatRoomSummary,
    JoinResult,
    MessengerObjectRenderer,
    PublicRoomInfo,
    SendResult,
} from '../api';
import { MESSAGING_APP_NAME } from '../api';
import type {
    ChatStateDonePush,
    ChatStateRoomPush,
    CommandResult,
    ErrorPush,
    GameMessage,
    GetPlayerListResponse,
    GroupListEntry,
    HelloResponse,
    MessageNewPush,
    NewRoomSpec,
    PlayerListEntry,
    PlayerListStatePush,
    PresenceChangedPush,
    PublicRoomsStatePush,
    RoomCommandResult,
    RoomUpsertPush,
    SendMessageResult,
} from '../protocol';
import {
    CMD_ADD_PARTICIPANTS,
    CMD_CHAT_STATE_DONE,
    CMD_CHAT_STATE_ROOM,
    CMD_CREATE_ROOM,
    CMD_ERROR,
    CMD_FORWARD_MESSAGE,
    CMD_GET_PLAYER_LIST,
    CMD_GET_PUBLIC_ROOMS,
    CMD_HELLO,
    CMD_INVITE_TO_ROOM,
    CMD_JOIN_ROOM,
    CMD_MESSAGE_NEW,
    CMD_PLAYER_LIST_STATE,
    CMD_PRESENCE_CHANGED,
    CMD_PUBLIC_ROOMS_STATE,
    CMD_REMOVE_PARTICIPANTS,
    CMD_REQUEST_CHAT_STATE,
    CMD_ROOM_UPSERT,
    CMD_SEND_MESSAGE,
    CMD_SET_CLIENT_PRESENCE,
    CMD_SET_ROOM_PUBLIC,
} from '../protocol';
import type { ChatMessagesByRoom } from './roomUtils';
import { findRoomInvite, sortRoomSummaries } from './roomUtils';
import { isKnownPresence, normalizePresence, parsePublicRooms, prunePublicRooms, sortPublicRooms } from './publicRoomUtils';
import {
    applyPresenceToRooms,
    applyPlayerListToRooms,
    buildRoomSummary,
    placeholderRoomSummary,
    roomMatchesCreate,
    upsertRoomSummary,
} from './ChatRooms';
import {
    applyNewMessage,
    carryOverLiveMessages,
    createOptimisticMessage,
    keepMessagesForRooms,
    markMessageFailedInRoom,
    mergePendingOptimistic,
    mergeSyncChunk,
} from './ChatMessages';
import {
    checkEncodedObjects,
    decodeChatObjectsFromStorage,
    encodeChatObjectsForStorage,
    resetObjectDecodeCache,
} from '../objectCodec';
import { t } from '../i18n';

export type { ChatMessagesByRoom } from './roomUtils';

/** Whether the Messenger panel is currently mounted, visible and focused. */
export interface ChatPanelState {
    /** At least one Messenger panel is rendered (its tab is selected). */
    visible: boolean;
    /** The Messenger panel or its tabset has focus. */
    active: boolean;
}

/** Everything the panel renders. Treated as immutable by subscribers. */
export interface ChatStoreState {
    /** Room summaries, most recently active first. */
    rooms: ChatRoomSummary[];
    /** Public rooms the local player can join, most recently active first. */
    publicRooms: PublicRoomInfo[];
    /** Messages per room id, oldest first. */
    messages: ChatMessagesByRoom;
    /** Room selected in the panel, if any. */
    activeRoomId: string | undefined;
    /** Current roster from the game. */
    players: PlayerListEntry[];
    /** Current group list from the game. */
    groups: GroupListEntry[];
    /** Whether the last roster allowed chatting with enemies. */
    allowEnemyChat: boolean;
    /** Identity and presence of the local player, once `Hello` answered. */
    self: ChatParticipant | undefined;
    /** Effective presence of the local player. */
    selfPresence: ChatPresence;
    /** Panel visibility/focus, reported by the UI and used for notifications. */
    panel: ChatPanelState;
    /** True between `Hello` and `ChatState.Done`. */
    syncing: boolean;
    /** True while the page believes the game transport is usable. */
    connected: boolean;
    /** Last error reported by the game or a failed transport request. */
    lastError: string | undefined;
    /**
     * Command that produced {@link lastError}, when it came from a game
     * `Error` push. The room list uses it to scope its banner to join
     * denials, so any other failure does not read as one.
     */
    lastErrorRequest: string | undefined;
    /** Last server mission time received, in seconds. */
    serverTime: number;
    /** Wall-clock time (`Date.now()`) when {@link serverTime} was received. */
    serverTimeReceivedAt: number;
}

/** Callback invoked with the new state after every change. */
export type ChatStoreListener = (state: ChatStoreState) => void;

/**
 * Re-exported from `objectCodec` (which owns the limit) so existing imports
 * from the store keep working.
 */
export { MAX_ENCODED_MESSAGE_CHARS } from '../objectCodec';

/** Side-channel events for code that must not re-render on every state change. */
export type ChatStoreEvent =
    | {
        type: 'message';
        message: ChatMessage;
        room: ChatRoomSummary | undefined;
        /** True when the local player sent the message (from any client). */
        own: boolean;
        /** False for the server echo of an optimistic message. */
        isNew: boolean;
    }
    | { type: 'error'; error: string; request?: string }
    | { type: 'connection'; connected: boolean }
    | { type: 'sync-complete'; rooms: number };

export type ChatStoreEventListener = (event: ChatStoreEvent) => void;

/** Target of `forwardMessage`: an existing room or a new room spec. */
export interface ForwardTarget {
    roomId?: string;
    newRoom?: NewRoomSpec;
}

/** A create request waiting for the room to arrive as a `Room.Upsert` push. */
interface PendingRoomCreate {
    spec: NewRoomSpec;
    /** Rooms that already existed when the request was sent. */
    baseline: ReadonlySet<string>;
    settled: boolean;
    timer: number;
    resolve(result: RoomCommandResult): void;
}

/** A join request waiting for the joiner's `ChatState.Room` sync. */
interface PendingJoin {
    roomId: string;
    timer: number;
    settled: boolean;
    resolve(result: JoinResult): void;
}

/** Participants of `inviteToRoom` plus the destination room or new room spec. */
export interface InviteOptions {
    roomId?: string;
    newRoom?: NewRoomSpec;
    playerUids?: string[];
    groupIds?: string[];
}

/** Read-only surface other modules (services, notifications, debug) may use. */
export interface ChatStoreApi {
    getSnapshot(): ChatStoreState;
    subscribe(listener: ChatStoreListener): () => void;
    /** Subscribes to message/connection events; returns the unsubscribe function. */
    onEvent(listener: ChatStoreEventListener): () => void;
    /** Starts the transport handshake once; safe to call repeatedly (StrictMode). */
    initialize(): Promise<void>;
    /** Detaches every listener; used by tests and page teardown. */
    dispose(): void;
    /** Drops all state and renderers, keeping listeners attached. */
    reset(): void;

    setActiveRoom(roomId: string | undefined): void;
    markRoomRead(roomId: string): void;
    setPanelState(panel: Partial<ChatPanelState>): void;
    /** Reports page visibility to the game (external WebSocket clients). */
    setClientPresence(visible: boolean): void;

    getRooms(): ChatRoomSummary[];
    getRoom(roomId: string): ChatRoomSummary | undefined;
    /** Public rooms the local player can join, most recently active first. */
    getPublicRooms(): PublicRoomInfo[];
    getMessages(roomId: string): ChatMessage[];
    getSelf(): ChatParticipant | undefined;
    /** Current server mission time in seconds, extrapolated between pushes. */
    getServerTime(): number;

    requestPlayerList(): Promise<GetPlayerListResponse | undefined>;
    sendMessage(roomId: string, content: string, objects?: ChatObject[]): Promise<SendResult>;
    createRoom(room: NewRoomSpec): Promise<RoomCommandResult>;
    addParticipants(roomId: string, playerUids: string[], groupIds?: string[]): Promise<CommandResult>;
    removeParticipants(roomId: string, playerUids: string[]): Promise<CommandResult>;
    forwardMessage(sourceRoomId: string, messageId: string, target?: ForwardTarget): Promise<RoomCommandResult>;
    inviteToRoom(options: InviteOptions): Promise<RoomCommandResult>;
    joinRoom(roomId: string, inviteKey?: string): Promise<JoinResult>;
    /** Makes a group room public (or private again); creator only on the server. */
    setRoomPublic(roomId: string, isPublic: boolean): Promise<CommandResult>;

    handleGameMessage(message: GameMessage): void;

    registerObjectRenderer(renderer: MessengerObjectRenderer): () => void;
    getObjectRenderer(kind: string): MessengerObjectRenderer | undefined;
    /** Synchronous preview: a renderer returning a promise falls back to `stored`. */
    getObjectPreview(kind: string, data: unknown, stored: ChatObjectPreview | undefined): ChatObjectPreview | undefined;
    /** Awaits asynchronous renderers before falling back to `stored`. */
    resolveObjectPreview(
        kind: string,
        data: unknown,
        stored: ChatObjectPreview | undefined,
    ): Promise<ChatObjectPreview | undefined>;
}

const INITIAL_STATE: ChatStoreState = {
    rooms: [],
    publicRooms: [],
    messages: {},
    activeRoomId: undefined,
    players: [],
    groups: [],
    allowEnemyChat: false,
    self: undefined,
    selfPresence: 'offline',
    panel: { visible: false, active: false },
    syncing: false,
    connected: false,
    lastError: undefined,
    lastErrorRequest: undefined,
    serverTime: 0,
    serverTimeReceivedAt: 0,
};

function createClientMessageId(): string {
    const cryptoApi = typeof globalThis.crypto === 'undefined' ? undefined : globalThis.crypto;
    if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID();

    return `cm${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

function documentVisible(): boolean {
    if (typeof document === 'undefined') return true;

    return document.visibilityState === 'visible';
}

/** True when the user can see `roomId` now; the unread rule mirrors `notifications.ts`. */
function roomVisibleToUser(state: ChatStoreState, roomId: string): boolean {
    return state.activeRoomId === roomId
        && state.panel.visible
        && state.panel.active
        && documentVisible();
}

/** The one messenger store of this page. */
class ChatStoreImpl implements ChatStoreApi {
    private state: ChatStoreState = INITIAL_STATE;
    private readonly store = createExternalStore<ChatStoreState>(() => this.state);
    private readonly eventListeners = new Set<ChatStoreEventListener>();
    private readonly renderers = new Map<string, MessengerObjectRenderer>();

    /** Rooms seen by the sync in progress; anything else is dropped on done. */
    private readonly syncedRoomIds = new Set<string>();
    /** Messages accumulated per room while the sync is chunked. */
    private readonly syncBuffers = new Map<string, ChatMessage[]>();
    /** Create requests waiting for their new room to be pushed. */
    private readonly pendingRoomCreates: PendingRoomCreate[] = [];
    /** Join requests waiting for the joiner's `ChatState.Room` sync. */
    private readonly pendingJoins: PendingJoin[] = [];

    private ready: Promise<void> | undefined;
    private disposed = false;
    private handshakeChain: Promise<void> = Promise.resolve();
    private handshakeQueued = false;
    private startCompleted = false;

    /** FIFO of incoming pushes, so async object decoding cannot reorder them. */
    private pushQueue: Promise<void> = Promise.resolve();
    /** Bumped by `reset()`; queued pushes from before it are dropped. */
    private generation = 0;

    private connectionUnsubscribe: (() => void) | undefined;
    private connectionKnown = false;
    private connected = false;

    private lifecycleInstalled = false;
    private clientVisible = documentVisible();
    private presenceAnnounced = false;

    // -- subscriptions ------------------------------------------------------

    getSnapshot(): ChatStoreState {
        return this.store.getSnapshot();
    }

    subscribe(listener: ChatStoreListener): () => void {
        return this.store.subscribeToSnapshot(() => {
            try {
                listener(this.state);
            } catch (error) {
                console.error('Messaging: store listener failed:', error);
            }
        });
    }

    onEvent(listener: ChatStoreEventListener): () => void {
        this.eventListeners.add(listener);

        return () => {
            this.eventListeners.delete(listener);
        };
    }

    // -- lifecycle ----------------------------------------------------------

    initialize(): Promise<void> {
        if (this.disposed) this.disposed = false;
        if (this.ready) return this.ready;

        this.ready = this.start().catch(error => {
            console.error('Messaging: store initialization failed:', error);
        });

        return this.ready;
    }

    dispose(): void {
        if (this.disposed) return;

        this.disposed = true;
        this.connectionUnsubscribe?.();
        this.connectionUnsubscribe = undefined;
        this.removeLifecycleListeners();
        this.ready = undefined;
        this.startCompleted = false;
        this.connectionKnown = false;
        this.connected = false;
        this.cancelPendingRoomCreates();
        this.cancelPendingJoins();
    }

    private async start(): Promise<void> {
        this.installLifecycleListeners();

        const networking = this.getNetworking();
        if (!networking) {
            this.setState({
                connected: false,
                lastError: t('STR_ACE_Tacphone_Messenger_Error_NetworkingUnavailable'),
                lastErrorRequest: undefined,
            });
            return;
        }

        if (this.connectionUnsubscribe === undefined) {
            this.connectionUnsubscribe = networking.OnConnectionChange(this.handleConnectionChange);
        }

        try {
            await networking.WhenReady();
        } catch (error) {
            this.reportError(errorMessage(error));
            this.setState({ connected: false, syncing: false });
            return;
        }

        if (this.disposed) return;

        this.setConnected(true);
        this.startCompleted = true;
        await this.queueHandshake('initial');
    }

    private readonly handleConnectionChange = (connected: boolean): void => {
        if (this.disposed) return;

        this.setConnected(connected);

        if (!connected) {
            this.setState({ syncing: false });
            return;
        }

        // The first connection is followed by `start()`'s own handshake; later
        // transitions are reconnects and need a full re-`Hello` plus re-sync.
        if (this.startCompleted) void this.queueHandshake('reconnect');
    };

    /** Serializes handshakes so a reconnect during a sync cannot interleave. */
    private queueHandshake(reason: string): Promise<void> {
        if (this.handshakeQueued) return this.handshakeChain;

        this.handshakeQueued = true;

        const step = this.handshakeChain.then(async () => {
            this.handshakeQueued = false;
            await this.performHandshake(reason);
        });
        const settled = step.catch(error => {
            this.handshakeQueued = false;
            console.error('Messaging: handshake failed:', error);
            this.setState({ syncing: false });
        });
        this.handshakeChain = settled;

        // The chain only exists to serialize handshakes: once this one has
        // settled, drop the history so reconnects do not grow it forever.
        // A queued handshake reassigns `handshakeChain` first, so only the
        // still-current chain is re-anchored.
        void settled.then(
            () => {
                if (this.handshakeChain === settled) this.handshakeChain = Promise.resolve();
            },
            () => undefined,
        );

        return settled;
    }

    private async performHandshake(reason: string): Promise<void> {
        if (this.disposed) return;

        console.debug(`Messaging: handshake (${reason}).`);
        this.setState({ syncing: true, lastError: undefined, lastErrorRequest: undefined });

        const hello = await this.request<HelloResponse>({
            c: CMD_HELLO,
            clientId: undefined,
            visible: this.clientVisible,
        });

        if (!hello) {
            this.setState({ syncing: false });
            return;
        }

        const self = hello.self;
        if (self && typeof self.uid === 'string') {
            // An unvalidated presence would throw in the label lookup at render.
            const presence = normalizePresence(self.presence);
            this.setState({ self: { ...self, presence }, selfPresence: presence });
        }

        this.touchServerTime(hello.serverTime);
        this.setState({ connected: true, allowEnemyChat: hello.allowEnemyChat === true });

        // The visibility only counts as announced once the game confirmed it:
        // `request` swallows transport failures and returns undefined, and a
        // failed announce must stay retryable, or the `setClientPresence`
        // dedupe would suppress it until the visibility actually changes.
        const announced = await this.request<CommandResult>({
            c: CMD_SET_CLIENT_PRESENCE,
            visible: this.clientVisible,
        });
        this.presenceAnnounced = announced?.ok === true;
        await this.request({ c: CMD_REQUEST_CHAT_STATE });

        // Fire and forget: the public list arrives as a `PublicRooms.State` push.
        void this.request({ c: CMD_GET_PUBLIC_ROOMS });

        // `syncing` stays true until `ChatState.Done`; a game that never answers
        // keeps the panel in its loading state instead of showing half state.
    }

    // -- panel, active room and presence ------------------------------------

    setPanelState(panel: Partial<ChatPanelState>): void {
        const next: ChatPanelState = {
            visible: panel.visible ?? this.state.panel.visible,
            active: panel.active ?? this.state.panel.active,
        };

        if (next.visible === this.state.panel.visible && next.active === this.state.panel.active) return;

        this.setState({ panel: next });

        // Badges earned while the panel was hidden retire once the room is visible again.
        const roomId = this.state.activeRoomId;
        if (roomId !== undefined && roomVisibleToUser(this.state, roomId)) this.markRoomRead(roomId);
    }

    setActiveRoom(roomId: string | undefined): void {
        // Errors are action-scoped, not room-scoped; a leftover join/send error
        // must not follow the user into another conversation.
        const clearError = this.state.lastError !== undefined
            ? { lastError: undefined, lastErrorRequest: undefined }
            : undefined;

        if (roomId !== undefined && !this.state.rooms.some(room => room.id === roomId)) {
            // Still select it: the room may arrive with the next sync push.
            this.setState({ activeRoomId: roomId, ...clearError });

            return;
        }

        if (this.state.activeRoomId === roomId) {
            if (roomId !== undefined) this.markRoomRead(roomId);
            if (clearError) this.setState(clearError);

            return;
        }

        this.setState({ activeRoomId: roomId, ...clearError });
        if (roomId !== undefined) this.markRoomRead(roomId);
    }

    markRoomRead(roomId: string): void {
        const room = this.getRoom(roomId);
        if (!room || room.unreadCount === 0) return;

        const rooms = this.state.rooms.map(existing =>
            existing.id === roomId ? { ...existing, unreadCount: 0 } : existing,
        );
        this.setState({ rooms });
    }

    setClientPresence(visible: boolean): void {
        const changed = this.clientVisible !== visible;
        this.clientVisible = visible;

        if (!changed && this.presenceAnnounced) return;

        // Before the handshake the visibility is only recorded; `Hello` and the
        // explicit update in `performHandshake` announce it once connected.
        if (!this.connected) {
            this.presenceAnnounced = false;

            return;
        }

        this.presenceAnnounced = true;
        // A failed announce resets the flag, so the next visibility event
        // re-announces instead of trusting the dedupe above.
        void this.request<CommandResult>({ c: CMD_SET_CLIENT_PRESENCE, visible }).then(result => {
            if (result?.ok !== true) this.presenceAnnounced = false;
        });
    }

    private installLifecycleListeners(): void {
        if (this.lifecycleInstalled || typeof window === 'undefined') return;

        this.lifecycleInstalled = true;
        window.addEventListener('visibilitychange', this.handleVisibilityChange);
        window.addEventListener('pagehide', this.handlePageHide);
        window.addEventListener('pageshow', this.handlePageShow);
    }

    private removeLifecycleListeners(): void {
        if (!this.lifecycleInstalled || typeof window === 'undefined') return;

        this.lifecycleInstalled = false;
        window.removeEventListener('visibilitychange', this.handleVisibilityChange);
        window.removeEventListener('pagehide', this.handlePageHide);
        window.removeEventListener('pageshow', this.handlePageShow);
    }

    private readonly handleVisibilityChange = (): void => {
        this.setClientPresence(documentVisible());
    };

    private readonly handlePageHide = (): void => {
        this.setClientPresence(false);
    };

    private readonly handlePageShow = (): void => {
        this.setClientPresence(documentVisible());
    };

    // -- selectors ----------------------------------------------------------

    getRooms(): ChatRoomSummary[] {
        return this.state.rooms;
    }

    getRoom(roomId: string): ChatRoomSummary | undefined {
        return this.state.rooms.find(room => room.id === roomId);
    }

    getPublicRooms(): PublicRoomInfo[] {
        return this.state.publicRooms;
    }

    getMessages(roomId: string): ChatMessage[] {
        return this.state.messages[roomId] ?? [];
    }

    getSelf(): ChatParticipant | undefined {
        return this.state.self;
    }

    getServerTime(): number {
        if (!(this.state.serverTime > 0)) return Date.now() / 1000;

        return this.state.serverTime + Math.max(0, Date.now() - this.state.serverTimeReceivedAt) / 1000;
    }

    // -- game pushes --------------------------------------------------------

    handleGameMessage(message: GameMessage): void {
        if (!message || typeof message.c !== 'string') return;

        // Every push is queued: decoding stored objects is asynchronous, and a
        // `ChatState.Room` chunk must never be applied after `ChatState.Done`.
        const generation = this.generation;
        this.pushQueue = this.pushQueue
            .then(() => this.handleQueuedGameMessage(message, generation))
            .catch((error: unknown) => {
                console.warn('Messaging: failed to handle a game push:', error);
            });
    }

    /** Applies one push after its stored objects were decoded. */
    private async handleQueuedGameMessage(message: GameMessage, generation: number): Promise<void> {
        let decoded: GameMessage = message;

        switch (message.c) {
            case CMD_CHAT_STATE_ROOM:
                decoded = await this.decodeRoomPush(message as unknown as ChatStateRoomPush) as unknown as GameMessage;
                break;
            case CMD_MESSAGE_NEW:
                decoded = await this.decodeMessagePush(message as unknown as MessageNewPush) as unknown as GameMessage;
                break;
            default:
                break;
        }

        // A reset while the payload was decoding discards the stale push.
        if (generation !== this.generation) return;

        switch (message.c) {
            case CMD_CHAT_STATE_ROOM:
                this.applyChatStateRoom(decoded as unknown as ChatStateRoomPush);
                break;
            case CMD_CHAT_STATE_DONE:
                this.applyChatStateDone(decoded as unknown as ChatStateDonePush);
                break;
            case CMD_ROOM_UPSERT:
                this.applyRoomUpsert(decoded as unknown as RoomUpsertPush);
                break;
            case CMD_MESSAGE_NEW:
                this.applyMessageNew(decoded as unknown as MessageNewPush);
                break;
            case CMD_PRESENCE_CHANGED:
                this.applyPresenceChanged(decoded as unknown as PresenceChangedPush);
                break;
            case CMD_PLAYER_LIST_STATE:
                this.applyPlayerList(decoded as unknown as PlayerListStatePush);
                break;
            case CMD_PUBLIC_ROOMS_STATE:
                this.applyPublicRoomsState(decoded as unknown as PublicRoomsStatePush);
                break;
            case CMD_ERROR:
                this.applyError(decoded as unknown as ErrorPush);
                break;
            default:
                console.debug(`Messaging: ignoring push "${message.c}".`);
                break;
        }
    }

    /** Decodes the stored objects of a `Message.New` push. */
    private async decodeMessagePush(push: MessageNewPush): Promise<MessageNewPush> {
        if (!push.message) return push;

        const objects = push.message.objects;
        if (!Array.isArray(objects) || objects.length === 0) return push;

        return {
            ...push,
            message: { ...push.message, objects: await decodeChatObjectsFromStorage(objects) },
        };
    }

    /** Decodes the stored objects of every message in a `ChatState.Room` chunk. */
    private async decodeRoomPush(push: ChatStateRoomPush): Promise<ChatStateRoomPush> {
        if (!Array.isArray(push.messages) || push.messages.length === 0) return push;

        let changed = false;
        const messages = await Promise.all(push.messages.map(async (message) => {
            const objects = message?.objects;
            if (!Array.isArray(objects) || objects.length === 0) return message;

            changed = true;

            return { ...message, objects: await decodeChatObjectsFromStorage(objects) };
        }));

        return changed ? { ...push, messages } : push;
    }

    private applyChatStateRoom(push: ChatStateRoomPush): void {
        this.touchServerTime(push.now);

        const roomId = push.room.id;
        const buffered = mergeSyncChunk(this.syncBuffers.get(roomId), push.chunk, push.messages);
        const live = this.state.messages[roomId];

        this.syncBuffers.set(roomId, buffered);
        this.syncedRoomIds.add(roomId);

        // Optimistic messages the server has not echoed yet survive the sync;
        // non-pending live messages the chunk buffer does not contain (a
        // `Message.New` that landed between chunks) are carried over, so a
        // chunked rebuild never loses a message.
        const merged = mergePendingOptimistic(buffered, live);
        const carried = carryOverLiveMessages(buffered, live);
        const next = carried.length > 0 ? [...merged, ...carried] : merged;

        const existing = this.getRoom(roomId);
        const summary = buildRoomSummary(push.room, next, existing?.unreadCount ?? 0, this.state.self?.uid);
        const rooms = upsertRoomSummary(this.state.rooms, summary);

        this.setState({
            syncing: true,
            messages: { ...this.state.messages, [roomId]: next },
            rooms,
            publicRooms: prunePublicRooms(this.state.publicRooms, rooms),
        });

        // The joiner's sync is the success signal of a pending join for this room.
        this.resolvePendingJoins(roomId);
    }

    private applyChatStateDone(push: ChatStateDonePush): void {
        this.touchServerTime(push.now);

        // The server is authoritative: rooms missing from the sync are gone.
        // Rooms that reached the page only through a room invite are an
        // exception: the server never syncs a room the local player has not
        // joined, so the invite placeholder is rebuilt from the invite
        // message instead of being dropped with the sync.
        let rooms = sortRoomSummaries(this.state.rooms.filter(room => this.syncedRoomIds.has(room.id)));

        for (const dropped of this.state.rooms) {
            if (this.syncedRoomIds.has(dropped.id)) continue;

            const buffered = this.state.messages[dropped.id];
            const invite = buffered?.find(message => findRoomInvite(message) !== undefined);
            if (invite === undefined) continue;

            const placeholder = placeholderRoomSummary(invite, undefined);
            const data = findRoomInvite(invite);
            if (data !== undefined) placeholder.name = data.roomName;
            placeholder.unreadCount = dropped.unreadCount;

            rooms = upsertRoomSummary(rooms, placeholder);
        }

        const messages = keepMessagesForRooms(this.state.messages, rooms);

        const activeRoomId = this.state.activeRoomId !== undefined && rooms.some(room => room.id === this.state.activeRoomId)
            ? this.state.activeRoomId
            : undefined;

        // Sanity check: the server reports how many rooms it synced; a
        // mismatch means a ChatState.Room chunk never reached the page.
        if (this.syncedRoomIds.size !== push.rooms) {
            console.warn(`Messaging: ChatState.Done reported ${push.rooms} rooms, synced ${this.syncedRoomIds.size}`);
        }

        this.syncedRoomIds.clear();
        this.syncBuffers.clear();

        this.setState({
            syncing: false,
            connected: true,
            rooms,
            publicRooms: prunePublicRooms(this.state.publicRooms, rooms),
            messages,
            activeRoomId,
            // A successful full sync supersedes any error from an earlier action.
            lastError: undefined,
            lastErrorRequest: undefined,
        });
        this.emit({ type: 'sync-complete', rooms: rooms.length });
    }

    private applyRoomUpsert(push: RoomUpsertPush): void {
        this.touchServerTime(push.now);

        if (push.removed === true) {
            const messages = { ...this.state.messages };
            delete messages[push.room.id];

            this.setState({
                rooms: this.state.rooms.filter(room => room.id !== push.room.id),
                messages,
                activeRoomId: this.state.activeRoomId === push.room.id
                    ? undefined
                    : this.state.activeRoomId,
            });

            return;
        }

        this.resolvePendingRoomCreate(push.room);

        const existing = this.getRoom(push.room.id);
        const messages = this.state.messages[push.room.id] ?? [];
        const summary = buildRoomSummary(push.room, messages, existing?.unreadCount ?? 0, this.state.self?.uid);

        // A room the local player now has is no longer joinable from the list.
        const publicRooms = this.state.publicRooms.some(room => room.id === push.room.id)
            ? this.state.publicRooms.filter(room => room.id !== push.room.id)
            : this.state.publicRooms;

        this.setState({ rooms: upsertRoomSummary(this.state.rooms, summary), publicRooms });
    }

    private applyMessageNew(push: MessageNewPush): void {
        this.touchServerTime(push.now);

        const message = push.message;
        if (!message || typeof message.roomId !== 'string') return;

        const roomId = message.roomId;
        const existingRoom = this.getRoom(roomId);

        if (existingRoom === undefined) {
            // The server pushes a message only to its participants, and a
            // participant always receives the room's `Room.Upsert` /
            // `ChatState.Room` state first (server events are FIFO per client).
            // Outside a sync an unknown room is therefore a late duplicate for
            // a removed room: dropping it keeps ghost rows from resurrecting.
            // One exception: a room invite reaches the invitee before they ever
            // have a row for that room (the server does not send them the room
            // state), so build the placeholder the pre-sync code used.
            // While a sync is in flight the room may still be a chunk that has
            // not arrived: keep the message without a room row, so the chunk's
            // carry-over picks it up; `ChatState.Done` drops it if the room
            // never arrives.
            if (!this.state.syncing) {
                const invite = findRoomInvite(message);

                if (invite !== undefined) {
                    const applied = applyNewMessage(this.state.messages[roomId], message, this.state.self?.uid);
                    if (!applied) return;

                    // No self in the participants: the server does not count
                    // the invitee as a member until they join. Including self
                    // would light up the composer and the invite card's
                    // disabled "Joined" state for a room they cannot message.
                    const placeholder = placeholderRoomSummary(message, undefined);
                    // The invite carries the room name; the real Room.Upsert
                    // replaces the placeholder when the invitee joins.
                    placeholder.name = invite.roomName;
                    const unread = applied.isNew && !applied.own && !roomVisibleToUser(this.state, roomId);
                    placeholder.unreadCount = unread ? 1 : 0;

                    this.setState({
                        messages: { ...this.state.messages, [roomId]: applied.messages },
                        rooms: upsertRoomSummary(this.state.rooms, placeholder),
                    });

                    this.emit({
                        type: 'message',
                        message: applied.echoIndex !== -1 ? applied.messages[applied.echoIndex] : message,
                        room: placeholder,
                        own: applied.own,
                        isNew: applied.isNew,
                    });

                    return;
                }

                console.debug(`Messaging: dropping Message.New for unknown room "${roomId}".`);
                return;
            }

            const applied = applyNewMessage(this.state.messages[roomId], message, this.state.self?.uid);
            if (!applied) return;

            this.setState({
                messages: { ...this.state.messages, [roomId]: applied.messages },
            });

            this.emit({
                type: 'message',
                message: applied.echoIndex !== -1 ? applied.messages[applied.echoIndex] : message,
                room: undefined,
                own: applied.own,
                isNew: applied.isNew,
            });

            return;
        }

        const applied = applyNewMessage(this.state.messages[roomId], message, this.state.self?.uid);
        if (!applied) return;

        const { messages: nextMessages, echoIndex, isNew, own } = applied;

        const previousUnread = existingRoom.unreadCount;
        const unreadCount = isNew && !own && !roomVisibleToUser(this.state, roomId)
            ? previousUnread + 1
            : previousUnread;

        this.setState({
            messages: { ...this.state.messages, [roomId]: nextMessages },
            rooms: upsertRoomSummary(this.state.rooms, {
                ...existingRoom,
                lastMessage: nextMessages[nextMessages.length - 1],
                unreadCount,
            }),
        });

        this.emit({
            type: 'message',
            message: echoIndex !== -1 ? nextMessages[echoIndex] : message,
            room: existingRoom,
            own,
            isNew,
        });
    }

    private applyPresenceChanged(push: PresenceChangedPush): void {
        this.touchServerTime(push.now);

        // An unknown presence value would throw in the UI's label lookup; a
        // malformed push keeps the previous state instead.
        if (!isKnownPresence(push.presence)) return;

        const { presence } = push;
        const players = this.state.players.map(player =>
            player.uid === push.uid ? { ...player, presence } : player,
        );
        const rooms = applyPresenceToRooms(this.state.rooms, push.uid, presence, this.state.self?.uid);

        this.setState({
            players,
            rooms,
            selfPresence: this.state.self?.uid === push.uid ? presence : this.state.selfPresence,
        });
    }

    private applyPlayerList(push: PlayerListStatePush): void {
        this.touchServerTime(push.now);

        // Sanitize every presence before it reaches the roster, the rooms or
        // the self merge: an unknown value would throw in the UI's label lookup.
        const players: PlayerListEntry[] = push.players.map(entry =>
            isKnownPresence(entry.presence) ? entry : { ...entry, presence: 'offline' },
        );
        // The group pickers assume a well-formed entry (the name sort and the
        // `filterGroups` member lookup both throw otherwise), so malformed
        // entries are dropped, mirroring the players sanitization above.
        const groups: GroupListEntry[] = Array.isArray(push.groups)
            ? push.groups.filter(group =>
                group !== null
                && typeof group === 'object'
                && typeof group.id === 'string'
                && typeof group.name === 'string'
                && Array.isArray(group.memberUids),
            )
            : [];
        const presenceByUid = new Map<string, ChatPresence>(
            players.map(player => [player.uid, player.presence]),
        );
        const selfUid = this.state.self?.uid;
        const selfEntry = selfUid === undefined
            ? undefined
            : players.find(player => player.uid === selfUid);

        const rooms = applyPlayerListToRooms(this.state.rooms, presenceByUid, selfUid);

        this.setState({
            players,
            groups,
            allowEnemyChat: push.allowEnemyChat === true,
            rooms,
            // The roster now includes the local player: the entry refreshes
            // name/group/side and the sanitized presence; fields it does not
            // carry (e.g. `creator`) survive from the `Hello` identity.
            self: selfEntry && this.state.self ? { ...this.state.self, ...selfEntry } : this.state.self,
            selfPresence: selfUid === undefined
                ? this.state.selfPresence
                : presenceByUid.get(selfUid) ?? this.state.selfPresence,
        });
    }

    /** Replaces the public list wholesale; the server always sends the full side-filtered list. */
    private applyPublicRoomsState(push: PublicRoomsStatePush): void {
        this.touchServerTime(push.now);

        this.setState({
            publicRooms: prunePublicRooms(sortPublicRooms(parsePublicRooms(push.rooms)), this.state.rooms),
        });
    }

    private applyError(push: ErrorPush): void {
        this.touchServerTime(push.now);

        if (push.clientMessageId !== undefined) this.markMessageFailed(push.clientMessageId);
        if (push.request === CMD_CREATE_ROOM) this.failPendingRoomCreates(push.message);
        if (push.request === CMD_JOIN_ROOM) this.failPendingJoins(push.message, push.roomId);

        const patch: Partial<ChatStoreState> = {
            lastError: push.message,
            // Scopes the error to its command; the room list banner only shows
            // a `JoinRoom` error as a join denial.
            lastErrorRequest: push.request,
        };
        if (push.request === CMD_HELLO || push.request === CMD_REQUEST_CHAT_STATE) patch.syncing = false;

        this.setState(patch);
        this.emit({ type: 'error', error: push.message, request: push.request });
    }

    private markMessageFailed(clientMessageId: string): void {
        const messages = markMessageFailedInRoom(this.state.messages, clientMessageId);
        if (messages) this.setState({ messages });
    }

    // -- commands -----------------------------------------------------------

    async requestPlayerList(): Promise<GetPlayerListResponse | undefined> {
        const result = await this.request<GetPlayerListResponse>({ c: CMD_GET_PLAYER_LIST });
        if (!result || result.ok === false) return result;

        // Relayed commands answer `{ ok: true, pending: true }`; the list itself
        // arrives as a `PlayerList.State` push. Applying an empty list here would
        // wipe the push that may already have been handled.
        if (!Array.isArray(result.players) && !Array.isArray(result.groups)) return result;

        this.applyPlayerList({
            c: CMD_PLAYER_LIST_STATE,
            players: result.players ?? [],
            groups: result.groups ?? [],
            allowEnemyChat: result.allowEnemyChat === true,
            now: this.getServerTime(),
        });

        return result;
    }

    async sendMessage(roomId: string, content: string, objects?: ChatObject[]): Promise<SendResult> {
        const text = content ?? '';
        const objectList = objects && objects.length > 0 ? objects : undefined;

        if (text.trim().length === 0 && objectList === undefined) {
            return {
                ok: false,
                roomId,
                clientMessageId: '',
                error: t('STR_ACE_Tacphone_Messenger_Error_EmptyMessage'),
            };
        }

        // The game stores messages in memory: send a compressed copy, but keep
        // the raw objects for the optimistic message the panel renders.
        let wireObjects: ChatObject[] | undefined = objectList;
        if (objectList) {
            wireObjects = await encodeChatObjectsForStorage(objectList);

            const size = checkEncodedObjects(wireObjects);
            if (!size.ok) {
                console.warn(
                    `Messaging: message objects are too large for the game ` +
                    `(${size.chars} > ${size.limit} characters).`,
                );

                return {
                    ok: false,
                    roomId,
                    clientMessageId: '',
                    error: t('STR_ACE_Tacphone_Messenger_Error_MessageRejected'),
                };
            }
        }

        const clientMessageId = createClientMessageId();
        this.insertOptimistic(createOptimisticMessage(roomId, clientMessageId, text, objectList, this.state.self, this.getServerTime()));

        const result = await this.request<SendMessageResult>({
            c: CMD_SEND_MESSAGE,
            roomId,
            clientMessageId,
            content: text,
            objects: wireObjects,
        });

        if (!result) {
            this.markMessageFailed(clientMessageId);

            return {
                ok: false,
                roomId,
                clientMessageId,
                error: this.state.lastError ?? t('STR_ACE_Tacphone_Messenger_Composer_SendFailed'),
            };
        }

        if (result.ok === false) {
            this.markMessageFailed(clientMessageId);

            return {
                ok: false,
                roomId,
                clientMessageId,
                error: result.error ?? t('STR_ACE_Tacphone_Messenger_Error_MessageRejected'),
            };
        }

        return {
            ok: true,
            roomId,
            clientMessageId,
            message: this.findByClientMessageId(roomId, clientMessageId),
        };
    }

    async createRoom(room: NewRoomSpec): Promise<RoomCommandResult> {
        let settlePromise: (result: RoomCommandResult) => void = () => undefined;
        const promise = new Promise<RoomCommandResult>(resolve => {
            settlePromise = resolve;
        });
        const pending = this.beginPendingRoomCreate(room, settlePromise);

        const result = await this.roomCommand(
            { c: CMD_CREATE_ROOM, room },
            t('STR_ACE_Tacphone_Messenger_CreateRoom_Failed'),
        );

        if (!result.ok) {
            this.settlePendingRoomCreate(pending, result);

            return promise;
        }

        // A game build that answers with the room id directly needs no wait.
        if (typeof result.roomId === 'string' && result.roomId !== '') {
            this.settlePendingRoomCreate(pending, result);

            return promise;
        }

        // Relayed commands answer `{ ok: true, pending: true }`; the room itself
        // arrives as a `Room.Upsert` push. Resolve when that push matches.
        this.matchPendingRoomCreates();

        return promise;
    }

    /** Registers a create request before it is sent, so a synchronous push can match. */
    private beginPendingRoomCreate(
        spec: NewRoomSpec,
        resolvePromise: (result: RoomCommandResult) => void,
    ): PendingRoomCreate {
        const pending: PendingRoomCreate = {
            spec,
            baseline: new Set(this.state.rooms.map(room => room.id)),
            settled: false,
            timer: window.setTimeout(() => {
                this.settlePendingRoomCreate(pending, {
                    ok: false,
                    error: t('STR_ACE_Tacphone_Messenger_Error_RoomNotAnnounced'),
                });
            }, 5000),
            resolve: resolvePromise,
        };

        this.pendingRoomCreates.push(pending);

        return pending;
    }

    /** Completes a pending create, exactly once. */
    private settlePendingRoomCreate(pending: PendingRoomCreate, result: RoomCommandResult): void {
        if (pending.settled) return;

        pending.settled = true;
        window.clearTimeout(pending.timer);

        const index = this.pendingRoomCreates.indexOf(pending);
        if (index !== -1) this.pendingRoomCreates.splice(index, 1);

        pending.resolve(result);
    }

    /**
     * Whether a room announced for a pending create counts as new. Group rooms
     * must be absent from the baseline (a concurrent create must not
     * cross-match); a direct room reuses its deterministic id, so re-creating
     * an existing one announces a room the page already lists.
     */
    private isNewForPending(pending: PendingRoomCreate, room: { id: string; kind: string }): boolean {
        if (!pending.baseline.has(room.id)) return true;

        return pending.spec.kind === 'direct' && room.kind === 'direct';
    }

    /** Resolves every pending create that a room push satisfies. */
    private matchPendingRoomCreates(): void {
        for (const pending of [...this.pendingRoomCreates]) {
            const room = this.state.rooms.find(candidate =>
                this.isNewForPending(pending, candidate) && roomMatchesCreate(candidate, pending.spec, this.state.self?.uid),
            );

            if (room) this.settlePendingRoomCreate(pending, { ok: true, roomId: room.id });
        }
    }

    /** Called from `applyRoomUpsert` while the new room is not yet in the snapshot. */
    private resolvePendingRoomCreate(room: Omit<ChatRoom, 'messages'>): void {
        for (const pending of [...this.pendingRoomCreates]) {
            if (!this.isNewForPending(pending, room)) continue;
            if (!roomMatchesCreate(room, pending.spec, this.state.self?.uid)) continue;

            this.settlePendingRoomCreate(pending, { ok: true, roomId: room.id });
        }
    }

    addParticipants(roomId: string, playerUids: string[], groupIds: string[] = []): Promise<CommandResult> {
        return this.command(
            { c: CMD_ADD_PARTICIPANTS, roomId, playerUids, groupIds },
            t('STR_ACE_Tacphone_Messenger_AddParticipants_Failed'),
        );
    }

    removeParticipants(roomId: string, playerUids: string[]): Promise<CommandResult> {
        return this.command(
            { c: CMD_REMOVE_PARTICIPANTS, roomId, playerUids },
            t('STR_ACE_Tacphone_Messenger_Error_RemoveParticipantsFailed'),
        );
    }

    forwardMessage(sourceRoomId: string, messageId: string, target: ForwardTarget = {}): Promise<RoomCommandResult> {
        return this.roomCommand(
            {
                c: CMD_FORWARD_MESSAGE,
                sourceRoomId,
                messageId,
                targetRoomId: target.roomId,
                newRoom: target.newRoom,
            },
            t('STR_ACE_Tacphone_Messenger_Target_ForwardFailed'),
        );
    }

    inviteToRoom(options: InviteOptions): Promise<RoomCommandResult> {
        return this.roomCommand(
            {
                c: CMD_INVITE_TO_ROOM,
                roomId: options.roomId,
                newRoom: options.newRoom,
                playerUids: options.playerUids ?? [],
                groupIds: options.groupIds ?? [],
            },
            t('STR_ACE_Tacphone_Messenger_Target_InviteFailed'),
        );
    }

    /**
     * Joins a room and resolves when the game announces the join, not on the
     * pending reply: a relayed command answers `{ ok: true, pending: true }`
     * before the server has decided anything, and a denial only ever arrives
     * as an `Error` push or a timeout.
     */
    async joinRoom(roomId: string, inviteKey?: string): Promise<JoinResult> {
        let settlePromise: (result: JoinResult) => void = () => undefined;
        const promise = new Promise<JoinResult>(resolve => {
            settlePromise = resolve;
        });
        const pending = this.beginPendingJoin(roomId, settlePromise);

        const result = await this.request<RoomCommandResult>({
            c: CMD_JOIN_ROOM,
            roomId,
            inviteKey,
        });

        if (!result) {
            this.settlePendingJoin(pending, {
                ok: false,
                roomId,
                error: this.state.lastError ?? t('STR_ACE_Tacphone_Messenger_Invite_JoinFailed'),
            });

            return promise;
        }

        if (result.ok === false) {
            this.settlePendingJoin(pending, {
                ok: false,
                roomId,
                error: result.error ?? t('STR_ACE_Tacphone_Messenger_Invite_JoinFailed'),
            });

            return promise;
        }

        // Success settles from the joiner's `ChatState.Room` sync in
        // `applyChatStateRoom`, or from an `Error` push / the 5 s timeout.
        return promise;
    }

    setRoomPublic(roomId: string, isPublic: boolean): Promise<CommandResult> {
        return this.command(
            { c: CMD_SET_ROOM_PUBLIC, roomId, public: isPublic },
            t('STR_ACE_Tacphone_Messenger_RoomPublic_Failed'),
        );
    }

    /** Registers a join before it is sent, so the sync that answers it can settle it. */
    private beginPendingJoin(roomId: string, resolvePromise: (result: JoinResult) => void): PendingJoin {
        const pending: PendingJoin = {
            roomId,
            settled: false,
            timer: window.setTimeout(() => {
                this.settlePendingJoin(pending, {
                    ok: false,
                    roomId,
                    error: t('STR_ACE_Tacphone_Messenger_Error_JoinNotAnnounced'),
                });
            }, 5000),
            resolve: resolvePromise,
        };

        this.pendingJoins.push(pending);

        return pending;
    }

    /** Completes a pending join, exactly once. */
    private settlePendingJoin(pending: PendingJoin, result: JoinResult): void {
        if (pending.settled) return;

        pending.settled = true;
        window.clearTimeout(pending.timer);

        const index = this.pendingJoins.indexOf(pending);
        if (index !== -1) this.pendingJoins.splice(index, 1);

        pending.resolve(result);
    }

    /** Completes every pending join that the join sync for `roomId` satisfies. */
    private resolvePendingJoins(roomId: string): void {
        for (const pending of [...this.pendingJoins]) {
            if (pending.roomId === roomId) this.settlePendingJoin(pending, { ok: true, roomId });
        }
    }

    /**
     * Completes pending joins with a denial from an `Error` push.
     *
     * When the push carries a room id, only that room's join fails. Without
     * one, a single in-flight join is the errored one (a relayed command
     * answers `pending` and settles only here); with several in flight none
     * can be attributed, so every one fails as before.
     */
    private failPendingJoins(error: string, roomId?: string): void {
        for (const pending of [...this.pendingJoins]) {
            if (roomId !== undefined && pending.roomId !== roomId) continue;

            this.settlePendingJoin(pending, { ok: false, roomId: pending.roomId, error });
        }
    }

    /** Completes outstanding joins when the store resets or the page disposes. */
    private cancelPendingJoins(): void {
        for (const pending of [...this.pendingJoins]) {
            this.settlePendingJoin(pending, {
                ok: false,
                roomId: pending.roomId,
                error: t('STR_ACE_Tacphone_Messenger_Error_RoomRequestCancelled'),
            });
        }
    }

    private async command(payload: object, fallback: string): Promise<CommandResult> {
        const result = await this.request<CommandResult>(payload);
        if (!result) return { ok: false, error: this.state.lastError ?? fallback };
        if (result.ok === false) return { ok: false, error: result.error ?? fallback };

        return { ok: true };
    }

    private async roomCommand(payload: object, fallback: string): Promise<RoomCommandResult> {
        const result = await this.request<RoomCommandResult>(payload);
        if (!result) return { ok: false, error: this.state.lastError ?? fallback };
        if (result.ok === false) return { ok: false, error: result.error ?? fallback };

        return { ok: true, roomId: result.roomId };
    }

    // -- chat objects -------------------------------------------------------

    registerObjectRenderer(renderer: MessengerObjectRenderer): () => void {
        this.renderers.set(renderer.kind, renderer);

        return () => {
            if (this.renderers.get(renderer.kind) === renderer) this.renderers.delete(renderer.kind);
        };
    }

    getObjectRenderer(kind: string): MessengerObjectRenderer | undefined {
        return this.renderers.get(kind);
    }

    getObjectPreview(
        kind: string,
        data: unknown,
        stored: ChatObjectPreview | undefined,
    ): ChatObjectPreview | undefined {
        const renderer = this.renderers.get(kind);
        if (!renderer) return stored;

        try {
            const preview = renderer.describe(data, stored);
            if (preview instanceof Promise) return stored;

            return preview ?? stored;
        } catch (error) {
            console.warn(`Messaging: object renderer "${kind}" failed:`, error);

            return stored;
        }
    }

    async resolveObjectPreview(
        kind: string,
        data: unknown,
        stored: ChatObjectPreview | undefined,
    ): Promise<ChatObjectPreview | undefined> {
        const renderer = this.renderers.get(kind);
        if (!renderer) return stored;

        try {
            const preview = await renderer.describe(data, stored);

            return preview ?? stored;
        } catch (error) {
            console.warn(`Messaging: object renderer "${kind}" failed:`, error);

            return stored;
        }
    }

    // -- reset --------------------------------------------------------------

    reset(): void {
        this.cancelPendingRoomCreates();
        this.cancelPendingJoins();
        this.syncedRoomIds.clear();
        this.syncBuffers.clear();
        this.presenceAnnounced = false;
        // Queued pushes from before the reset must not repopulate the state,
        // and their decoded payloads are no longer needed.
        this.generation++;
        this.pushQueue = Promise.resolve();
        resetObjectDecodeCache();
        this.state = INITIAL_STATE;
        this.store.commit(() => this.state);
    }

    private cancelPendingRoomCreates(): void {
        for (const pending of [...this.pendingRoomCreates]) {
            this.settlePendingRoomCreate(pending, {
                ok: false,
                error: t('STR_ACE_Tacphone_Messenger_Error_RoomRequestCancelled'),
            });
        }
    }

    /**
     * Completes pending room creates with a failure from an `Error` push.
     *
     * A `CreateRoom` request carries no room id, so the server cannot echo a
     * correlation id back and no create can be attributed to the error:
     * fail-closed settles every in-flight create. The same constraint the
     * join side documents in {@link failPendingJoins}; noted here so the
     * parallel is not mistaken for an oversight.
     */
    private failPendingRoomCreates(error: string): void {
        for (const pending of [...this.pendingRoomCreates]) {
            this.settlePendingRoomCreate(pending, { ok: false, error });
        }
    }

    // -- internals ----------------------------------------------------------

    private getNetworking(): Window['TacPhone']['networking'] | undefined {
        if (typeof window === 'undefined') return undefined;

        return window.TacPhone?.networking;
    }

    private async request<T = CommandResult>(payload: object): Promise<T | undefined> {
        const networking = this.getNetworking();
        if (!networking) {
            this.reportError(t('STR_ACE_Tacphone_Messenger_Error_NetworkingUnavailable'));

            return undefined;
        }

        try {
            const result = await networking.Request({ a: MESSAGING_APP_NAME, ...payload });

            return result as unknown as T;
        } catch (error) {
            this.reportError(errorMessage(error));

            return undefined;
        }
    }

    private insertOptimistic(message: ChatMessage): void {
        const roomId = message.roomId;
        const messages = [...(this.state.messages[roomId] ?? []), message];
        const existing = this.getRoom(roomId);
        const summary = existing
            ? { ...existing, lastMessage: message }
            : placeholderRoomSummary(message, this.state.self);

        this.setState({
            messages: { ...this.state.messages, [roomId]: messages },
            rooms: upsertRoomSummary(this.state.rooms, summary),
        });
    }

    private findByClientMessageId(roomId: string, clientMessageId: string): ChatMessage | undefined {
        return this.getMessages(roomId).find(message => message.clientMessageId === clientMessageId);
    }

    private touchServerTime(now: number | undefined): void {
        if (typeof now !== 'number' || !Number.isFinite(now) || now <= 0) return;

        this.setState({ serverTime: now, serverTimeReceivedAt: Date.now() });
    }

    private setConnected(connected: boolean): void {
        if (this.connectionKnown && this.connected === connected) return;

        this.connectionKnown = true;
        this.connected = connected;
        this.setState({ connected });
        this.emit({ type: 'connection', connected });
    }

    private reportError(error: string): void {
        // A transport failure is not a game `Error` push: it belongs to no
        // command, so the join-denial scope is cleared with it.
        this.setState({ lastError: error, lastErrorRequest: undefined });
        this.emit({ type: 'error', error });
    }

    private setState(patch: Partial<ChatStoreState>): void {
        this.state = { ...this.state, ...patch };
        this.store.commit(() => this.state);
    }

    private emit(event: ChatStoreEvent): void {
        for (const listener of this.eventListeners) {
            try {
                listener(event);
            } catch (error) {
                console.error('Messaging: store event listener failed:', error);
            }
        }
    }
}

/** The one messenger store of this page. */
export const chatStore: ChatStoreApi = new ChatStoreImpl();
