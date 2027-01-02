@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.ai.AIActionCardStore
import app.pantopus.android.data.ai.AIActionRunner
import app.pantopus.android.data.ai.AICardStateReporter
import app.pantopus.android.data.ai.AIChatRepository
import app.pantopus.android.data.ai.AIChatStreamEvent
import app.pantopus.android.data.ai.AIConversationSession
import app.pantopus.android.data.ai.AIPdfCheck
import app.pantopus.android.data.ai.AIScreenContext
import app.pantopus.android.data.ai.AIUrgentWords
import app.pantopus.android.data.ai.AiNotice
import app.pantopus.android.data.api.models.ai.AICardStateDto
import app.pantopus.android.data.api.models.chats.ChatAskKindDto
import app.pantopus.android.data.api.models.chats.ChatBlock
import app.pantopus.android.data.api.models.chats.ChatChangesResponse
import app.pantopus.android.data.api.models.chats.ChatItemCardDto
import app.pantopus.android.data.api.models.chats.ChatMessageDto
import app.pantopus.android.data.api.models.chats.ChatMessageReadReceipt
import app.pantopus.android.data.api.models.chats.ChatMessageSender
import app.pantopus.android.data.api.models.chats.ChatMessagesResponse
import app.pantopus.android.data.api.models.chats.ChatReactionSummary
import app.pantopus.android.data.api.models.chats.ChatReadReceipt
import app.pantopus.android.data.api.models.chats.ChatRoomDetail
import app.pantopus.android.data.api.models.chats.ChatSendRefusal
import app.pantopus.android.data.api.models.chats.ChatTopic
import app.pantopus.android.data.api.models.chats.FindOrCreateTopicBody
import app.pantopus.android.data.api.models.chats.SendChatMessageBody
import app.pantopus.android.data.api.models.chats.resolvedText
import app.pantopus.android.data.api.models.chats.resolvedType
import app.pantopus.android.data.api.models.money.MoneyCardDto
import app.pantopus.android.data.api.models.place.SetPickupDayRequest
import app.pantopus.android.data.api.models.profile.UserReportRequest
import app.pantopus.android.data.api.models.settings.BlockedTaskDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.displayMessage
import app.pantopus.android.data.api.net.readableForbiddenMessage
import app.pantopus.android.data.api.services.GeoApi
import app.pantopus.android.data.blocks.BlocksRepository
import app.pantopus.android.data.businesses.BusinessQuotesRepository
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.chats.ActiveChatThread
import app.pantopus.android.data.chats.ChatComposerDraft
import app.pantopus.android.data.chats.ChatConversationPreferences
import app.pantopus.android.data.chats.ChatOutbox
import app.pantopus.android.data.chats.ChatOutboxAttachment
import app.pantopus.android.data.chats.ChatOutboxEntry
import app.pantopus.android.data.chats.ChatOutboxTopic
import app.pantopus.android.data.chats.ChatRepository
import app.pantopus.android.data.chats.ChatSendTarget
import app.pantopus.android.data.gigs.GigsRepository
import app.pantopus.android.data.ideas.AskWords
import app.pantopus.android.data.ideas.HandedWords
import app.pantopus.android.data.links.LinkPreview
import app.pantopus.android.data.links.LinkPreviewRepository
import app.pantopus.android.data.location.LocationProvider
import app.pantopus.android.data.money.MoneyRepository
import app.pantopus.android.data.place.PlaceRepository
import app.pantopus.android.data.profile.UserReportsRepository
import app.pantopus.android.data.realtime.SocketManager
import app.pantopus.android.data.upload.UploadFile
import app.pantopus.android.data.upload.UploadRepository
import app.pantopus.android.sharein.ShareInRequest
import app.pantopus.android.ui.screens.calls.ChatCallLine
import app.pantopus.android.ui.screens.shared.media.PostMediaItem
import app.pantopus.android.ui.screens.shared.media.PostMediaKind
import app.pantopus.android.ui.theme.PantopusIcon
import com.squareup.moshi.Moshi
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import timber.log.Timber
import java.io.File
import java.io.IOException
import java.net.URLConnection
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.UUID
import javax.inject.Inject
import kotlin.random.Random

/** The server's code for a chat whose other person this one blocked. */
private const val YOU_BLOCKED_THEM = "YOU_BLOCKED_THEM"

/** The details' Mute row: how it stands, and whether the server is being asked. */
data class ChatMuteState(
    val muted: Boolean = false,
    val changing: Boolean = false,
)

@HiltViewModel
class ChatConversationViewModel
    @Inject
    constructor(
        private val repo: ChatRepository,
        private val socket: SocketManager,
        private val uploadRepo: UploadRepository,
        private val aiRepo: AIChatRepository,
        private val gigsRepo: GigsRepository,
        private val geoApi: GeoApi,
        private val locationProvider: LocationProvider,
        private val blocksRepo: BlocksRepository,
        private val reportsRepo: UserReportsRepository,
        private val linkPreviewRepo: LinkPreviewRepository,
        private val aiSession: AIConversationSession,
        private val activeChatThread: ActiveChatThread,
        private val placeRepository: PlaceRepository,
        private val aiActions: AIActionRunner,
        private val aiCards: AIActionCardStore,
        private val aiCardStates: AICardStateReporter,
        private val outbox: ChatOutbox? = null,
        /** Money cards (money loop, Dec 3): live states, and decline, cancel and refund. */
        private val money: MoneyRepository? = null,
        /** Quote cards (Wave C): live states. */
        quotes: BusinessQuotesRepository? = null,
        /** Words an idea hands to the box (`finding_things`). */
        private val askWords: AskWords? = null,
        /** The notice before the first use of Pantopus AI (none in tests). */
        private val aiNotice: AiNotice? = null,
        /** Which chats are muted, as the list knows them (none in tests). */
        private val chatPreferences: ChatConversationPreferences? = null,
    ) : ViewModel() {
        private val _state = MutableStateFlow<ChatConversationUiState>(ChatConversationUiState.Loading)
        val state: StateFlow<ChatConversationUiState> = _state.asStateFlow()

        /** Survives rotation with this view model; a screen restored after the process was stopped gets a new one. */
        val timelineSession: String = UUID.randomUUID().toString()

        private val _counterparty =
            MutableStateFlow<ChatCounterparty>(ChatCounterparty.Person(displayName = "", initials = ""))
        val counterparty: StateFlow<ChatCounterparty> = _counterparty.asStateFlow()

        private val _composerText = MutableStateFlow("")
        val composerText: StateFlow<String> = _composerText.asStateFlow()

        private val _isSending = MutableStateFlow(false)
        val isSending: StateFlow<Boolean> = _isSending.asStateFlow()

        private val _replyingTo = MutableStateFlow<ChatReplyPreview?>(null)
        val replyingTo: StateFlow<ChatReplyPreview?> = _replyingTo.asStateFlow()

        private val _editingMessageId = MutableStateFlow<String?>(null)
        val editingMessageId: StateFlow<String?> = _editingMessageId.asStateFlow()

        private val _topics = MutableStateFlow<List<ChatConversationTopic>>(emptyList())
        val topics: StateFlow<List<ChatConversationTopic>> = _topics.asStateFlow()

        private val _selectedTopicId = MutableStateFlow<String?>(null)
        val selectedTopicId: StateFlow<String?> = _selectedTopicId.asStateFlow()

        private val _isCounterpartyTyping = MutableStateFlow(false)
        val isCounterpartyTyping: StateFlow<Boolean> = _isCounterpartyTyping.asStateFlow()

        private val _queuedAttachments = MutableStateFlow<List<ChatQueuedAttachment>>(emptyList())
        val queuedAttachments: StateFlow<List<ChatQueuedAttachment>> = _queuedAttachments.asStateFlow()

        private val _isSharingLocation = MutableStateFlow(false)
        val isSharingLocation: StateFlow<Boolean> = _isSharingLocation.asStateFlow()

        // Timeline row id ("bubble_<messageId>") the screen should scroll
        // to — set once when opened from Chat Search with a matched message
        // present in the loaded page. Cleared via [consumePendingScroll].
        private val _pendingScrollTarget = MutableStateFlow<String?>(null)
        val pendingScrollTarget: StateFlow<String?> = _pendingScrollTarget.asStateFlow()

        // Pre-bid gig-room send limit notice (429 PRE_BID_LIMIT). Rendered
        // as a dismissible banner above the composer; cleared on the next
        // successful send or via [dismissSendLimitNotice].
        private val _sendLimitNotice = MutableStateFlow<String?>(null)
        val sendLimitNotice: StateFlow<String?> = _sendLimitNotice.asStateFlow()

        /** The notice the outbox last raised, so a notice from anywhere else outlives the outbox's own clearing. */
        private var outboxNotice: String? = null

        /**
         * The line shown in place of the composer when the conversation takes no messages from you (the server's
         * `sendRefusal` sentence: a direct chat with a draft or closed business), or null.
         */
        private val _composerClosedNote = MutableStateFlow<String?>(null)
        val composerClosedNote: StateFlow<String?> = _composerClosedNote.asStateFlow()

        /**
         * In a business's one-to-one chat with a customer, read as the business: who "Send invoice" picks (money loop,
         * Dec 3). Null in every other chat, and until the room has been read.
         */
        private val _invoiceCustomer = MutableStateFlow<ChatInvoiceCustomer?>(null)
        val invoiceCustomer: StateFlow<ChatInvoiceCustomer?> = _invoiceCustomer.asStateFlow()

        /** The group chat this room is, for its header and its page; null in any other conversation. */
        private val _group = MutableStateFlow<ChatRoomDetail?>(null)
        val group: StateFlow<ChatRoomDetail?> = _group.asStateFlow()

        /** When the open group's last message arrived as its own event. */
        private var groupHeardAt = Long.MIN_VALUE / 2

        /** The newest card read for each money message's invoice (a fetch, an action or a return to the chat). */
        private val moneyCards = mutableMapOf<String, MoneyCardDto>()

        /** Invoices whose card a socket message made this chat read; each is asked for once. */
        private val moneyCardsAsked = mutableSetOf<String>()

        /** The quotes drawn in this chat (Wave C). */
        private val quoteCards =
            ChatQuoteCards(quotes, viewModelScope) { card ->
                rebuild()
                // Its final bill, a card of its own in this chat, moved on with it.
                card.balanceInvoiceId?.takeIf { it in moneyCards }?.let { readMoneyCards(listOf(it)) }
            }

        /** Invoices with a decline, cancel or refund going through. */
        private val moneyBusy = mutableSetOf<String>()

        private val _isSelectionMode = MutableStateFlow(false)
        val isSelectionMode: StateFlow<Boolean> = _isSelectionMode.asStateFlow()

        private val _selectedMessageIds = MutableStateFlow<Set<String>>(emptySet())
        val selectedMessageIds: StateFlow<Set<String>> = _selectedMessageIds.asStateFlow()

        private val _isBlocking = MutableStateFlow(false)
        val isBlocking: StateFlow<Boolean> = _isBlocking.asStateFlow()

        /** This person blocked the other one: the details offer no second block. */
        private val _hasBlockedThem = MutableStateFlow(false)
        val hasBlockedThem: StateFlow<Boolean> = _hasBlockedThem.asStateFlow()

        private val _mute = MutableStateFlow(ChatMuteState())
        val mute: StateFlow<ChatMuteState> = _mute.asStateFlow()

        private val _isHidingChat = MutableStateFlow(false)
        val isHidingChat: StateFlow<Boolean> = _isHidingChat.asStateFlow()

        private val _isReporting = MutableStateFlow(false)
        val isReporting: StateFlow<Boolean> = _isReporting.asStateFlow()

        // One-shot toast/snackbar text after a report attempt (success or
        // friendly failure). Cleared via [dismissReportNotice].
        private val _reportNotice = MutableStateFlow<String?>(null)
        val reportNotice: StateFlow<String?> = _reportNotice.asStateFlow()

        // One-shot snackbar text when a delete, edit or reaction fails, so
        // the rollback isn't silent. Cleared via [dismissActionFailure].
        private val _actionFailure = MutableStateFlow<String?>(null)
        val actionFailure: StateFlow<String?> = _actionFailure.asStateFlow()

        // A downloaded attachment for the screen to hand to another app.
        // Cleared via [consumeOpenFile].
        private val _openFile = MutableStateFlow<ChatOpenFile?>(null)
        val openFile: StateFlow<ChatOpenFile?> = _openFile.asStateFlow()

        // Resolved link-preview metadata keyed by URL (A15.2 `.link-bubble`).
        // Held on the VM (not remember{}) so previews survive rotation. A
        // key mapped to null means resolution finished with no usable
        // metadata — the bubble renders nothing (no skeleton, no error).
        private val _linkPreviews = MutableStateFlow<Map<String, LinkPreview?>>(emptyMap())
        val linkPreviews: StateFlow<Map<String, LinkPreview?>> = _linkPreviews.asStateFlow()
        private val linkPreviewsInFlight = mutableSetOf<String>()

        // True while an AI reply stream is in flight — the composer swaps
        // its send disc for a stop button (A15.3) bound to [cancelAiStream].
        private val _isAiStreaming = MutableStateFlow(false)
        val isAiStreaming: StateFlow<Boolean> = _isAiStreaming.asStateFlow()

        // True while "Delete conversation" runs; the header's menu and sending wait.
        private val _isDeletingAi = MutableStateFlow(false)
        val isDeletingAi: StateFlow<Boolean> = _isDeletingAi.asStateFlow()

        // AI assistant phase 1: the screen the thread was opened from ("About: …"), sent with its messages.
        private val _aiContext = MutableStateFlow<AIScreenContext?>(null)
        val aiContext: StateFlow<AIScreenContext?> = _aiContext.asStateFlow()

        /** What an idea asks them to say, over the empty box until they send something. */
        private val _aiAsks = MutableStateFlow<HandedWords?>(null)
        val aiAsks: StateFlow<HandedWords?> = _aiAsks.asStateFlow()

        // That screen's starter prompts, offered until the person sends something.
        private val _aiStarters = MutableStateFlow<List<String>>(emptyList())
        val aiStarters: StateFlow<List<String>> = _aiStarters.asStateFlow()

        // A15 `.ctx-strip` — pinned gig context for gig rooms. Populated
        // once per VM from the gig detail fetch when the route carried a
        // gigId; null hides the strip.
        private val _gigContext = MutableStateFlow<ChatGigContextStrip?>(null)
        val gigContext: StateFlow<ChatGigContextStrip?> = _gigContext.asStateFlow()

        // A15.3 capability chips for the AI welcome card (tap-to-send). Launch cut #4 (Open gigs):
        // the assistant doesn't price tasks, so "Price a task" gives way to the nearby question (as on web).
        // Launch cut #10 (Mailbox): no mailbox to summarize; a home question it answers from the calendar instead.
        // The assistant can't look people up (it points to Search); it can start a Support Train.
        val aiPrompts: List<ChatPromptChip> =
            listOf(
                if (LaunchFeatures.openGigs) {
                    ChatPromptChip("price", "Price a task", PantopusIcon.Hammer)
                } else {
                    ChatPromptChip("nearby", "What's happening nearby?", PantopusIcon.MapPin)
                },
                ChatPromptChip("draft", "Draft a Pulse post", PantopusIcon.Pencil),
                if (LaunchFeatures.mailbox) {
                    ChatPromptChip("mail", "Summarize mail", PantopusIcon.Mailbox)
                } else {
                    ChatPromptChip("pickup", "When's my pickup?", PantopusIcon.Calendar)
                },
                ChatPromptChip("support_train", "Start a Support Train", PantopusIcon.Utensils),
            )

        val emptyChips: List<ChatPromptChip> =
            listOfNotNull(
                ChatPromptChip("intro", "Introduce yourself", PantopusIcon.Hand, opening = "Hi, I'm "),
                // Launch cuts #4 (Open Gigs) / #3 (Marketplace): no gig or listing openers.
                ChatPromptChip("gig", "Ask about the gig", PantopusIcon.Briefcase, opening = "Hi, I have a question about the gig: ")
                    .takeIf { LaunchFeatures.openGigs },
                ChatPromptChip("listing", "Share a listing", PantopusIcon.Tag, opening = "Hi, I'm selling something you might like: ")
                    .takeIf { LaunchFeatures.marketplace },
            )

        private var mode: ChatThreadMode = ChatThreadMode.Ai
        private var initialTopic: ChatInitialTopic? = null
        private var currentUserId: String = ""
        private val asBusinessUserId: String?
            get() = (mode as? ChatThreadMode.Room)?.asBusinessUserId
        private val messageIdentityId: String
            get() = asBusinessUserId ?: currentUserId
        private var gigId: String? = null
        private var scrollToMessageId: String? = null
        private var didResolveScrollTarget = false
        private var scrollToLatestOnLoad = false
        private var contextMessageId: String? = null
        private var contextHasNewer = false
        private val _olderPageFailed = MutableStateFlow(false)
        val olderPageFailed: StateFlow<Boolean> = _olderPageFailed.asStateFlow()

        private val _showLatestMessages = MutableStateFlow(false)
        val showLatestMessages: StateFlow<Boolean> = _showLatestMessages.asStateFlow()
        private var messages: MutableList<ChatMessageDto> = mutableListOf()
        private val messageTimes = LinkedHashMap<String, Instant>()
        private val dayKeys = LinkedHashMap<String, String>()
        private var dayKeysZone: ZoneId? = null
        private val messageOrder = compareBy<ChatMessageDto> { messageInstant(it.createdAt) }.thenBy { it.id }
        private val pendingByClientId = LinkedHashMap<String, ChatMessageDto>()
        private val failedClientIds = mutableSetOf<String>()

        /** Photos sent from this phone, by client message id: their bubbles show the picked bytes, sending and sent. */
        private val localPhotos = LinkedHashMap<String, LocalPhotos>()

        private class LocalPhotos(
            val caption: String?,
            val photos: List<ChatLocalPhoto>,
        ) {
            val bytes: Long = photos.sumOf { it.bytes.size.toLong() }
        }

        /**
         * Failed sends the server refused with a 403 (blocked, not a
         * participant, the account can't message). They show "Not sent"
         * with no Retry, since resending cannot succeed.
         */
        private val refusedClientIds = mutableSetOf<String>()

        /** Why the last direct-room creation failed, kept for the send that awaited it. */
        private var directRoomFailure: NetworkError? = null
        private var hasMore = false
        private var oldestCursor: String? = null
        private var activeRoomIds: Set<String> = emptySet()

        // A confirmed removal blocks delayed pages and socket backfill for this open conversation.
        private val retiredRoomIds = mutableSetOf<String>()
        private val ineligibleReceiptRooms = mutableSetOf<String>()

        /** Read stamps a correction cleared, still drawn until their saved copies are retired on disk. */
        private val retiringReadIds = mutableSetOf<String>()
        private var receiptRevision = 0L
        private val joinedRoomIds = mutableSetOf<String>()
        private val roomJoinJobs = mutableMapOf<String, Job>()
        private val roomSubscriptionIds = mutableMapOf<String, String>()
        private val roomJoinGate = Semaphore(ROOM_JOIN_CONCURRENCY)
        private val deferredRoomJoins = mutableMapOf<String, HistoryReadContext>()
        private var joinRecoveryContext: HistoryReadContext? = null
        private var backfillProjectionJob: Job? = null
        private val historyReadsInFlight = mutableSetOf<Pair<HistoryReadContext, String?>>()
        private val changedDuringCatchUp = mutableSetOf<String>()

        // Person-mode direct room — resolved once via `POST /api/chat/direct`
        // (find-or-create, idempotent server-side) and cached for the VM's
        // lifetime. Ordinary person messages send here. Replies may preserve another verified
        // direct room for the same pair, never a shared gig/group audience from the aggregate.
        private var directRoomId: String? = null
        private val replyRoomDetails = mutableMapOf<String, ChatRoomDetail>()

        // In-flight direct-room resolution, shared so concurrent sends make
        // a single `POST /api/chat/direct`.
        private var directRoomDeferred: Deferred<String?>? = null
        private var historyGeneration = 0L
        private var historyRefusal: String? = null
        private var historyCopyContext: HistoryReadContext? = null
        private var updateHistoryCopy: ((ChatMessagesResponse) -> Unit)? = null

        /** The newest server page behind the copy; the copy keeps its room list so an unchanged reopen can get a 304. */
        private var historyPage: ChatMessagesResponse? = null
        private val deletedMessageVersions = linkedMapOf<String, Long>()

        // Send inputs captured per optimistic row, keyed by its bare-UUID
        // `clientMessageId`. Survives refetches so retry resends the same
        // payload under the same idempotency key.
        private val sendContextsByClientId = LinkedHashMap<String, PendingSendContext>()
        private var outboxJob: Job? = null
        private var outboxAcceptedJob: Job? = null
        private val outboxClientIds = mutableSetOf<String>()
        private var draftSaveJob: Job? = null
        private var draftLoadJob: Job? = null
        private var draftScope: Pair<ChatSendTarget, String?>? = null
        private var composerRevision = 0L
        private var draftSaveFailed = false
        private var draftReady = false
        private var draftLoadRevision = 0L
        private var submittingDraft: ChatComposerDraft? = null

        /**
         * Inputs needed to (re)send one optimistic message. Captured at
         * send time so retry doesn't re-read mutated composer state.
         *
         * @property fileIds uploaded attachment ids — set after the first
         *   successful upload so a retry after a failed POST doesn't
         *   re-upload.
         * @property messageType explicit type for rich sends (`gig_offer`,
         *   `location`, …). `null` for composer sends, which infer
         *   `text` / `file` and are the only sends that carry the queued
         *   composer attachments.
         */
        private data class PendingSendContext(
            val text: String,
            val target: ChatSendTarget,
            val roomId: String,
            val fileIds: List<String>? = null,
            val replyToId: String? = null,
            val topicId: String? = null,
            val messageType: String? = null,
            val metadata: Map<String, Any>? = null,
        )

        // Photos sent to the assistant, by the message that carried them: where each is on the phone, because the
        // server deletes a photo once it has read it and its reference never loads.
        private val aiSentPhotos = mutableMapOf<String, List<String>>()

        // PDFs sent to the assistant, by the message that carried them: the name and size its chip shows.
        private val aiSentFiles = mutableMapOf<String, List<ChatSentFile>>()

        private var aiConversationId: String? = null

        // The brief or nudge the thread was opened for (its notification id): the thread scrolls to its message once.
        private var aiNudgeId: String? = null

        // The conversation that brief or nudge was added to (its notification says which).
        private var aiNudgeConversationId: String? = null
        private val aiDraftsByMessageId = mutableMapOf<String, List<ChatAIDraftCard>>()

        // Buttons to screens of the app under each reply (`link` events and history `links`).
        private val aiLinksByMessageId = mutableMapOf<String, List<ChatAILink>>()

        // What the assistant is doing while a tool runs ("Drafting your post…"), shown on the pending reply.
        private var aiStatus: String? = null
        private var markReadJob: Job? = null
        private var isForeground = true
        private var visibleReadThroughId: String? = null
        private val visibleReadThroughByRoom = mutableMapOf<String, ChatMessageDto>()
        private val acknowledgedReadByRoom = mutableMapOf<String, String>()
        private var visibleTimelineAnchor: String? = null
        private var viewingLatest = true
        private var lastReadMessageId: String? = null
        private var readReceiptJob: Job? = null
        private var topicReadReceiptJob: Job? = null
        private var connectionJob: Job? = null
        private var messageJob: Job? = null
        private var updateJob: Job? = null
        private var deleteJob: Job? = null
        private var reactJob: Job? = null

        // Live presence (item: user:online / user:offline) — flips the
        // person counterparty's `online` flag so the header dot reacts.
        private var presenceOnlineJob: Job? = null
        private var presenceOfflineJob: Job? = null

        // Debounce for `message:reaction_updated` refetches — the event
        // carries no viewer-relative reaction state, so we still refetch,
        // but a reaction burst collapses into one fetch.
        private var reactionRefetchJob: Job? = null

        // Adaptive fallback refresh while the socket is down — started by the
        // connectionState collector, cancelled on connect / teardown.
        private var fallbackPollJob: Job? = null
        private var catchUpJob: Job? = null
        private var topicsJob: Job? = null
        private var topicsRefreshRequested = false

        // The attachment download in flight; a second tap waits for it.
        private var openAttachmentJob: Job? = null

        // Decodes full socket payloads (`message:new` broadcasts the
        // serializeChatMessageForViewer spread — the same snake_case shape
        // the REST list returns) straight into [ChatMessageDto]. All chats
        // DTOs are Moshi codegen, so a plain builder resolves them.
        private val socketMessageAdapter = Moshi.Builder().build().adapter(ChatMessageDto::class.java)

        // In-flight AI stream — kept so [cancelAiStream] can stop generation
        // mid-reply. [streamingAssistantId] is the local assistant row the
        // stream is filling; partial deltas land in [messages] as they
        // arrive, so cancelling only needs to finalize an empty bubble.
        private var aiStreamJob: Job? = null
        private var streamingAssistantId: String? = null

        // Typing indicator (item: typing realtime). Incoming: socket
        // `typing:user` / `typing:stopped` flip [_isCounterpartyTyping] with
        // a 5s auto-clear. Outgoing: `typing:start` is emitted at most every
        // 3s while the composer changes (backend rate limit is 30/min),
        // `typing:stop` on send/clear.
        private var typingUserJob: Job? = null
        private var typingStoppedJob: Job? = null
        private var typingClearJob: Job? = null
        private var lastTypingEmitAtMs: Long = 0L
        private var didEmitTypingStart = false

        fun configure(
            mode: ChatThreadMode,
            counterparty: ChatCounterparty,
            currentUserId: String,
            scrollToMessageId: String? = null,
            initialTopic: ChatInitialTopic? = null,
            gigId: String? = null,
            aiContext: AIScreenContext? = null,
            aiNudgeId: String? = null,
            aiConversationId: String? = null,
        ) {
            if (this.currentUserId != null && (this.currentUserId != currentUserId || this.mode != mode)) {
                teardown()
                messages.clear()
                deletedMessageVersions.clear()
                pendingByClientId.clear()
                localPhotos.clear()
                sendContextsByClientId.clear()
                outboxClientIds.clear()
                _isSending.value = false
                _composerText.value = ""
                _queuedAttachments.value = emptyList()
                _replyingTo.value = null
                _editingMessageId.value = null
                draftScope = null
                failedClientIds.clear()
                refusedClientIds.clear()
                directRoomDeferred?.cancel()
                directRoomDeferred = null
                directRoomId = null
                replyRoomDetails.clear()
                activeRoomIds = emptySet()
                retiredRoomIds.clear()
                ineligibleReceiptRooms.clear()
                retiringReadIds.clear()
                receiptRevision++
                visibleReadThroughId = null
                visibleReadThroughByRoom.clear()
                acknowledgedReadByRoom.clear()
                visibleTimelineAnchor = null
                viewingLatest = true
                scrollToLatestOnLoad = false
                lastReadMessageId = null
                _selectedTopicId.value = null
                _topics.value = emptyList()
                _state.value = ChatConversationUiState.Loading
            }
            this.mode = mode
            this.currentUserId = currentUserId
            this._counterparty.value =
                if (counterparty is ChatCounterparty.Person) counterparty.copy(online = false) else counterparty
            if (this.scrollToMessageId != scrollToMessageId || contextMessageId != scrollToMessageId) {
                historyGeneration++
                didResolveScrollTarget = false
                contextMessageId = scrollToMessageId.takeUnless { mode is ChatThreadMode.Ai }
                contextHasNewer = contextMessageId != null
                _showLatestMessages.value = contextMessageId != null
                if (contextMessageId != null) _selectedTopicId.value = null
            }
            this.scrollToMessageId = scrollToMessageId
            this.initialTopic = initialTopic
            this.gigId = gigId
            if (mode is ChatThreadMode.Ai) {
                this.aiNudgeId = aiNudgeId
                this.aiNudgeConversationId = aiConversationId
            }
            // Configured again after a rotation: the starters already used stay gone.
            if (mode is ChatThreadMode.Ai && aiContext != _aiContext.value) {
                _aiContext.value = aiContext
                _aiStarters.value = aiContext?.starters.orEmpty()
            }
        }

        /** Clear the scroll target after the screen has scrolled to it. */
        fun consumePendingScroll() {
            _pendingScrollTarget.value = null
        }

        fun load() {
            // Sends restored from the outbox below can show rows at once; they are not a thread that was already open.
            val reopened = _state.value is ChatConversationUiState.Loaded
            observeOutbox()
            restoreComposerDraft()
            // Card reports that didn't reach the server go again each time the thread opens (AI assistant phase 3 §4.4).
            if (mode is ChatThreadMode.Ai) aiCardStates.retryUnreported(currentUserId)
            if (reopened) {
                // Back on screen after teardown() (a pushed screen, a tab
                // switch): listen again. Re-joining the rooms backfills what
                // arrived meanwhile.
                if (connectionJob == null) {
                    publishViewedRooms()
                    subscribeToSockets()
                }
                fetch(initial = true, quiet = true)
                return
            }
            // A brief or nudge opens the conversation it was added to, at its message (AI assistant phase 2 §8.2).
            val openedForNudge = aiNudgeId != null || aiNudgeConversationId != null
            if (mode is ChatThreadMode.Ai && aiConversationId == null && openedForNudge) {
                openAtNudge()
            } else if (mode is ChatThreadMode.Ai && aiConversationId == null) {
                // Seed AI continuity: a new VM instance for the AI thread keeps
                // appending to the conversation the app session already opened
                // for this account (another account's id is never handed out).
                aiConversationId = aiSession.conversationIdFor(aiOwner)
                // Cold relaunch: the session holder is empty — restore the
                // latest backend conversation id so the thread continues
                // across app restarts.
                if (aiConversationId == null && !aiSession.startedFresh(aiOwner)) restoreLatestAiConversation()
                // Reopened in the same app session (from Messages or an Ask button): the conversation
                // continues, so its earlier turns show as well.
                aiConversationId?.let { id -> viewModelScope.launch { loadAiHistory(id) } }
            }
            loadTopicsIfNeeded()
            loadGigContextIfNeeded()
            fetch(initial = true)
            subscribeToSockets()
        }

        /**
         * Cross-relaunch AI continuity: `GET /api/ai/conversations` lists
         * conversation metadata newest-updated first — adopt the latest id
         * so the next send appends to it instead of forking a new thread,
         * and show its earlier turns so the assistant never refers to
         * something the person can't see.
         */
        private fun restoreLatestAiConversation() {
            viewModelScope.launch {
                when (val result = aiRepo.conversations(businessId = aiBusinessId)) {
                    is NetworkResult.Success -> {
                        val latest = result.data.conversations.firstOrNull() ?: return@launch
                        // The SSE stream may have assigned an id while this
                        // fetch was in flight — never clobber it.
                        if (aiConversationId == null) {
                            aiConversationId = latest.id
                            aiSession.setConversation(latest.id, aiOwner)
                            loadAiHistory(latest.id)
                        }
                    }
                    is NetworkResult.Failure ->
                        if (!closedBusinessThread(result.error)) Timber.w("restore AI conversation failed: ${result.error.message}")
                }
            }
        }

        /**
         * A brief or nudge was tapped (a push or a notification row): the conversation its notification names opens and
         * continues while the person still has it (else the newest, which a nudge's arrival lists first), scrolled to
         * the message whose history item carries the notification's id. A server without that id opens it at its newest
         * message.
         */
        private fun openAtNudge() {
            viewModelScope.launch {
                val listed = (aiRepo.conversations(businessId = aiBusinessId) as? NetworkResult.Success)?.data?.conversations.orEmpty()
                val named = aiNudgeConversationId?.takeIf { id -> listed.any { it.id == id } }
                val id = named ?: listed.firstOrNull()?.id ?: aiSession.conversationIdFor(aiOwner) ?: return@launch
                // A message sent while the list loaded keeps its own conversation.
                if (aiConversationId != null || messages.isNotEmpty()) return@launch
                aiConversationId = id
                aiSession.setConversation(id, aiOwner)
                loadAiHistory(id)
            }
        }

        /**
         * A pickup-days card's Save: the household's days through the pickup calendar
         * route, exactly as the Today editor saves them. The card shows how it went.
         */
        fun savePickupSchedule(card: ChatAIDraftCard) {
            val pickup = card.pickup ?: return
            if (pickup.save == ChatAIPickupSave.Saving || pickup.save == ChatAIPickupSave.Saved) return
            updatePickup(card.id) { it.copy(save = ChatAIPickupSave.Saving) }
            viewModelScope.launch {
                val request =
                    SetPickupDayRequest(
                        weekday = pickup.garbageWeekday,
                        recyclingFrequency = pickup.recyclingFrequency,
                        recyclingNextDate = pickup.recyclingNextDate.takeIf { pickup.recyclingFrequency != "not_set" },
                    )
                val save =
                    when (val result = placeRepository.setPickupDay(pickup.homeId, request)) {
                        is NetworkResult.Success -> ChatAIPickupSave.Saved
                        is NetworkResult.Failure ->
                            ChatAIPickupSave.Failed(result.error.displayMessage("Couldn't save your pickup days. Try again."))
                    }
                updatePickup(card.id) { it.copy(save = save) }
            }
        }

        private fun updatePickup(
            cardId: String,
            change: (ChatAIPickupSchedule) -> ChatAIPickupSchedule,
        ) {
            val messageId = aiDraftsByMessageId.entries.firstOrNull { (_, cards) -> cards.any { it.id == cardId } }?.key ?: return
            aiDraftsByMessageId[messageId] =
                aiDraftsByMessageId[messageId].orEmpty().map { card ->
                    if (card.id == cardId) card.copy(pickup = card.pickup?.let(change)) else card
                }
            rebuild()
        }

        /** The business this thread is asked inside, or null for the person's own assistant. */
        private val aiBusinessId: String? get() = _aiContext.value?.businessId

        /** Whose conversation this phone goes on with: the person's own, or theirs inside one business. */
        private val aiOwner: String get() = AIConversationSession.owner(currentUserId, aiBusinessId)

        /**
         * The server refused this business thread: the person is off the team, or lost a right since it began. Its words
         * stand alone, and the next question starts a new conversation, which the server checks again.
         */
        private fun closedBusinessThread(error: NetworkError): Boolean {
            if (aiBusinessId == null || messages.isNotEmpty() || error !is NetworkError.Forbidden) return false
            closeBusinessThread(error.reason ?: "You can\u2019t ask about this business any more.")
            return true
        }

        private fun closeBusinessThread(
            words: String,
            givingBack: String = "",
        ) {
            if (_composerText.value.isEmpty()) _composerText.value = givingBack
            aiConversationId = null
            aiSession.startFresh(aiOwner)
            messages.clear()
            aiDraftsByMessageId.clear()
            aiLinksByMessageId.clear()
            messages.add(localMessage(id = "ai_closed_${UUID.randomUUID()}", text = words, userId = "ai", type = "ai_reply"))
            rebuild()
        }

        /**
         * Seed the thread with a restored conversation's turns
         * (`GET /api/ai/conversations/:id/messages`). A draft and the note
         * after it share one reply, as they did when it streamed. A server
         * without the route leaves the thread empty, as before.
         */
        @Suppress("CyclomaticComplexMethod")
        private suspend fun loadAiHistory(conversationId: String) {
            if (messages.isNotEmpty()) return
            val history =
                when (val result = aiRepo.conversationMessages(conversationId, aiBusinessId)) {
                    is NetworkResult.Success -> result.data
                    is NetworkResult.Failure -> {
                        if (!closedBusinessThread(result.error)) Timber.w("AI conversation history unavailable: ${result.error.message}")
                        return
                    }
                }
            // A message sent (or "New chat") while this loaded wins.
            if (messages.isNotEmpty() || aiConversationId != conversationId) return
            val restored = mutableListOf<ChatMessageDto>()
            val drafts = mutableMapOf<String, List<ChatAIDraftCard>>()
            val links = mutableMapOf<String, List<ChatAILink>>()
            // A brief's or nudge's notification id, by the reply its first item opened.
            val nudgeReplies = mutableMapOf<String, String>()
            var openReplyId: String? = null
            history.messages.forEachIndexed { index, item ->
                val id = "ai_history_$index"
                val text = item.text.orEmpty()
                if (item.role == "user") {
                    openReplyId = null
                    val sent = sentText(text, item.photos ?: 0, item.documents ?: 0)
                    restored.add(localMessage(id = id, text = sent, userId = currentUserId, type = "text", createdAt = item.at))
                    return@forEachIndexed
                }
                val draft = item.draft?.let { aiRepo.draftCard(it.type, it.draft) }
                val itemLinks = item.links.orEmpty().mapNotNull { aiRepo.link(it.label, it.url) }
                if (draft == null && text.isEmpty() && itemLinks.isEmpty()) return@forEachIndexed
                // A brief or nudge (its line, then its cards) is a reply of its own, never the note of the one before.
                val nudge = item.nudgeNotificationId
                if (nudge != null) openReplyId = null
                // A draft, its link buttons and the note after it share one reply, as they did when it streamed.
                val replyId =
                    openReplyId?.takeIf { open -> restored.any { it.id == open } }
                        ?: id.also { restored.add(localMessage(id = it, text = "", userId = "ai", type = "ai_reply", createdAt = item.at)) }
                if (text.isNotEmpty()) {
                    val at = restored.indexOfFirst { it.id == replyId }
                    restored[at] = localMessage(id = replyId, text = text, userId = "ai", type = "ai_reply", createdAt = item.at)
                }
                // A brief's or nudge's cards join its line.
                openReplyId = if (nudge != null) replyId else replyId.takeIf { text.isEmpty() }
                draft?.let { drafts[replyId] = drafts[replyId].orEmpty() + withSavedRuns(it, item.state) }
                if (itemLinks.isNotEmpty()) links[replyId] = links[replyId].orEmpty() + itemLinks
                nudge?.let { nudgeReplies.putIfAbsent(it, replyId) }
            }
            messages.addAll(restored)
            aiDraftsByMessageId.putAll(drafts)
            aiLinksByMessageId.putAll(links)
            // Opened for a brief or nudge: its message comes into view (the Chat Search scroll), once.
            aiNudgeId?.let { nudge ->
                aiNudgeId = null
                nudgeReplies[nudge]?.let { replyId ->
                    scrollToMessageId = replyId
                    didResolveScrollTarget = false
                }
            }
            rebuild()
        }

        /**
         * An action card as it was left: the buttons that succeeded, or "Not now", on this phone or, by the server's
         * [state], on any of the person's phones (AI assistant phase 3 contract §4.4). Either one is enough; for a
         * button both know, this phone's record wins, since it keeps the note. A card with a button that went through
         * shows it done, never put away, and one the server calls expired shows as expired.
         */
        private fun withSavedRuns(
            draft: ChatAIDraftCard,
            state: AICardStateDto? = null,
        ): ChatAIDraftCard {
            val card = draft.action ?: return draft
            val fewerId = card.fewerLikeThis?.id
            val reported =
                state?.done.orEmpty().mapNotNull { done ->
                    val actionId = done.actionId ?: return@mapNotNull null
                    val scope =
                        when {
                            done.itemId != null -> done.itemId
                            actionId == fewerId -> ChatAIActionCard.FEWER_SCOPE
                            else -> ChatAIActionCard.CARD_SCOPE
                        }
                    scope to ChatAICardRun.Done(actionId, done.link)
                }.distinctBy { it.first }.toMap()
            val saved =
                aiCards.done(card.id).associate { saved ->
                    // "Fewer like this" stands apart from the card's other buttons; an earlier version saved it with them.
                    val scope =
                        if (saved.scope == ChatAIActionCard.CARD_SCOPE && saved.actionId == fewerId) {
                            ChatAIActionCard.FEWER_SCOPE
                        } else {
                            saved.scope
                        }
                    scope to ChatAICardRun.Done(saved.actionId, saved.link, saved.note)
                }
            val runs = card.runs + reported + saved
            val putAway = aiCards.isDismissed(card.id) || state?.status == STATE_DISMISSED
            return draft.copy(
                action =
                    card.copy(
                        runs = runs,
                        dismissed = putAway && runs.values.none { it is ChatAICardRun.Done },
                        expiredOnServer = state?.status == STATE_EXPIRED,
                    ),
            )
        }

        /**
         * An action card's button (AI assistant phase 1 contract, section 4.3): the request goes out only if
         * it is on the allowlist, through the signed-in client. [scope] is [ChatAIActionCard.CARD_SCOPE], the
         * row's id or [ChatAIActionCard.FEWER_SCOPE]. The card's buttons wait while it runs; a success is remembered
         * on this phone. "Fewer like this" stays usable on an expired or finished card until it's used.
         */
        fun runAIAction(
            draft: ChatAIDraftCard,
            scope: String,
            action: ChatAICardAction,
        ) {
            val card = draft.action ?: return
            if (!card.canRun(scope, action)) return
            val runScope = card.runScope(scope, action)
            updateActionCard(draft.id) { it.copy(runs = it.runs + (runScope to ChatAICardRun.Running(action.id))) }
            viewModelScope.launch {
                val run =
                    when (val outcome = aiActions.run(action)) {
                        is AIActionRunner.Outcome.Done -> {
                            aiCards.markDone(card.id, AIActionCardStore.Done(runScope, action.id, outcome.link, outcome.note))
                            // The person's other phones show it too. A row's button names its row; the card's own don't.
                            val itemId = runScope.takeUnless { it == ChatAIActionCard.CARD_SCOPE || it == ChatAIActionCard.FEWER_SCOPE }
                            aiCardStates.reportDone(currentUserId, card.id, itemId, action.id, outcome.link)
                            ChatAICardRun.Done(action.id, outcome.link, outcome.note)
                        }
                        is AIActionRunner.Outcome.Failed -> ChatAICardRun.Failed(action.id, outcome.message, outcome.isOver)
                        AIActionRunner.Outcome.NotAllowed ->
                            ChatAICardRun.Failed(action.id, "This card can't be used in this version of Pantopus.")
                        AIActionRunner.Outcome.SessionChanged ->
                            ChatAICardRun.Failed(action.id, "This card is from an earlier sign-in. Ask again.")
                    }
                updateActionCard(draft.id) { it.copy(runs = it.runs + (runScope to run)) }
            }
        }

        /** "Not now": the card is put away, on the person's other phones too. */
        fun dismissAIAction(draft: ChatAIDraftCard) {
            val card = draft.action ?: return
            if (card.isRunning) return
            aiCards.dismiss(card.id)
            aiCardStates.reportDismissed(currentUserId, card.id)
            updateActionCard(draft.id) { it.copy(dismissed = true) }
        }

        private fun updateActionCard(
            draftId: String,
            change: (ChatAIActionCard) -> ChatAIActionCard,
        ) {
            val messageId = aiDraftsByMessageId.entries.firstOrNull { (_, cards) -> cards.any { it.id == draftId } }?.key ?: return
            aiDraftsByMessageId[messageId] =
                aiDraftsByMessageId[messageId].orEmpty().map { draft ->
                    if (draft.id == draftId) draft.copy(action = draft.action?.let(change)) else draft
                }
            rebuild()
        }

        /** A restored message of the person's: their words, or a line for the photos and documents they sent alone. */
        private fun sentText(
            text: String,
            photos: Int,
            documents: Int = 0,
        ): String {
            if (text.isNotEmpty()) return text
            val sent =
                listOfNotNull(
                    when {
                        photos == 1 -> "a photo"
                        photos > 1 -> "$photos photos"
                        else -> null
                    },
                    when {
                        documents == 1 -> "a document"
                        documents > 1 -> "$documents documents"
                        else -> null
                    },
                )
            return if (sent.isEmpty()) text else "Sent ${sent.joinToString(" and ")}"
        }

        /**
         * A15 `.ctx-strip` — resolve the pinned gig context for a gig room
         * from the existing gig detail endpoint (`GET /api/gigs/:id`).
         */
        private fun loadGigContextIfNeeded() {
            val id = gigId ?: return
            if (mode !is ChatThreadMode.Room) return
            if (_gigContext.value != null) return
            viewModelScope.launch {
                when (val result = gigsRepo.detail(id)) {
                    is NetworkResult.Success -> {
                        val gig = result.data.gig
                        val meta =
                            listOfNotNull(
                                gig.category?.replaceFirstChar { it.uppercase() },
                                gig.price?.let { "$${it.toInt()}" },
                                gig.status?.replace('_', ' ')?.replaceFirstChar { it.uppercase() },
                            ).joinToString(" · ")
                        _gigContext.value =
                            ChatGigContextStrip(
                                gigId = gig.id,
                                title = gig.title,
                                meta = meta,
                            )
                    }
                    is NetworkResult.Failure ->
                        Timber.w("load gig context failed: ${result.error.message}")
                }
            }
        }

        /**
         * Pull, Retry and the socket-down poll. A thread already on screen is read again in place (no Loading
         * flash, no lost scroll); only an error or an empty first load starts over.
         */
        fun refresh() {
            resetRoomSubscriptions()
            // An access refusal tears listeners down. Retry must restore live updates as well as the first page.
            if (connectionJob == null) subscribeToSockets()
            loadTopicsIfNeeded()
            fetch(initial = true, quiet = _state.value is ChatConversationUiState.Loaded, force = true)
        }

        fun selectTopic(topicId: String?) {
            persistComposerDraft()
            clearContextWindow()
            historyGeneration++
            resetRoomSubscriptions()
            catchUpJob?.cancel()
            visibleReadThroughId = null
            visibleReadThroughByRoom.clear()
            acknowledgedReadByRoom.clear()
            lastReadMessageId = null
            markReadJob?.cancel()
            _selectedTopicId.value = if (_selectedTopicId.value == topicId) null else topicId
            _composerText.value = ""
            _queuedAttachments.value = emptyList()
            _replyingTo.value = null
            _editingMessageId.value = null
            draftScope = null
            restoreComposerDraft()
            // A stale PRE_BID_LIMIT banner shouldn't survive a topic switch
            // (mirrors iOS selectTopic).
            _sendLimitNotice.value = null
            fetch(initial = true)
        }

        private fun clearContextWindow() {
            _olderPageFailed.value = false
            scrollToLatestOnLoad = false
            contextMessageId = null
            contextHasNewer = false
            _showLatestMessages.value = false
            scrollToMessageId = null
            didResolveScrollTarget = false
            _pendingScrollTarget.value = null
        }

        fun returnToLatestMessages() {
            if (contextMessageId == null) return
            clearContextWindow()
            scrollToLatestOnLoad = true
            historyGeneration++
            catchUpJob?.cancel()
            historyPage = null
            visibleReadThroughId = null
            visibleReadThroughByRoom.clear()
            fetch(initial = true, force = true)
        }

        fun loadOlder() {
            if (!hasMore) return
            val cursor = oldestCursor ?: return
            fetch(initial = false, before = cursor)
        }

        fun setComposerText(value: String) {
            _composerText.value = value
            composerChanged()
            if (value.isBlank()) {
                emitTypingStop()
            } else {
                emitTypingStartThrottled()
            }
        }

        /**
         * Room to address typing signals to. Only a room id that is already
         * known qualifies — typing must never trigger room creation, so an
         * unresolved person thread stays silent until the first send
         * resolves the direct room.
         */
        private fun typingRoomIdOrNull(): String? =
            when (val target = mode) {
                is ChatThreadMode.Room -> target.id
                is ChatThreadMode.Person -> directRoomId
                ChatThreadMode.Ai -> null
            }

        private fun emitTypingStartThrottled() {
            val roomId = typingRoomIdOrNull() ?: return
            if (socket.connectionState.value != SocketManager.ConnectionState.Connected) return
            val now = System.currentTimeMillis()
            // Refresh before the 5s remote indicator expires; 3s is below the server's 30/min start budget.
            if (now - lastTypingEmitAtMs < TYPING_EMIT_THROTTLE_MS) return
            lastTypingEmitAtMs = now
            didEmitTypingStart = true
            socket.emit("typing:start", JSONObject().put("roomId", roomId))
        }

        private fun emitTypingStop() {
            if (!didEmitTypingStart) return
            didEmitTypingStart = false
            lastTypingEmitAtMs = 0L
            val roomId = typingRoomIdOrNull() ?: return
            if (socket.connectionState.value != SocketManager.ConnectionState.Connected) return
            socket.emit("typing:stop", JSONObject().put("roomId", roomId))
        }

        fun tapPrompt(chip: ChatPromptChip) {
            _composerText.value = chip.opening ?: chip.label
        }

        fun queueSamplePhotoAttachment() {
            appendQueuedAttachment(
                ChatQueuedAttachment("queued_photo", ChatQueuedAttachmentKind.Image, "shelves.jpg", "image/jpeg"),
            )
        }

        fun queueSampleDocumentAttachment() {
            appendQueuedAttachment(
                ChatQueuedAttachment("queued_pdf", ChatQueuedAttachmentKind.Document, "shelf.pdf", "application/pdf"),
            )
        }

        fun queueSampleAttachments() {
            queueSamplePhotoAttachment()
            queueSampleDocumentAttachment()
        }

        fun removeQueuedAttachment(id: String) {
            _queuedAttachments.value = _queuedAttachments.value.filterNot { it.id == id }
            composerChanged()
        }

        fun queueAttachment(
            kind: ChatQueuedAttachmentKind,
            filename: String,
            mimeType: String,
            bytes: ByteArray,
            sourceUri: String? = null,
            poster: ByteArray? = null,
        ) {
            // The assistant reads a PDF of up to 10 MB (`POST /api/upload/ai-media`); a bigger one is turned away here.
            if (mode is ChatThreadMode.Ai && mimeType == PDF_MIME && bytes.size > AIPdfCheck.MAX_BYTES) {
                refuseAttachment(AIPdfCheck.TOO_LARGE)
                return
            }
            appendQueuedAttachment(
                ChatQueuedAttachment(
                    id = UUID.randomUUID().toString(),
                    kind = kind,
                    filename = filename,
                    mimeType = mimeType,
                    bytes = bytes,
                    sourceUri = sourceUri,
                    poster = poster,
                ),
            )
        }

        /**
         * A picture another screen hands this thread to send (Today's sky; its clip goes as a video): into the composer
         * once the thread's saved draft is back, so it joins that draft instead of being replaced by it.
         */
        fun attachShared(file: File) {
            viewModelScope.launch {
                draftLoadJob?.join()
                // Words or a link shared from another app's share sheet come as a file too: they go in the text box,
                // under anything already being written.
                if (file.name.endsWith(ShareInRequest.TEXT_SUFFIX)) {
                    val words = withContext(Dispatchers.IO) { runCatching { file.readText().also { file.delete() } }.getOrNull() }
                    if (!words.isNullOrBlank()) {
                        setComposerText(listOf(_composerText.value, words).filter { it.isNotBlank() }.joinToString("\n"))
                    }
                    return@launch
                }
                val bytes = withContext(Dispatchers.IO) { runCatching { file.readBytes() }.getOrNull() } ?: return@launch
                val mimeType = URLConnection.guessContentTypeFromName(file.name) ?: "image/png"
                val kind = if (mimeType.startsWith("image/")) ChatQueuedAttachmentKind.Image else ChatQueuedAttachmentKind.Document
                queueAttachment(kind, file.name, mimeType, bytes)
            }
        }

        private var offeredDraft: String? = null

        /**
         * Words another screen suggests ("Ask for a quote"): in the box, unsent, unless the person already has something
         * there. Untouched, they are nobody's draft and aren't kept as one.
         */
        fun offerDraft(words: String) {
            viewModelScope.launch {
                draftLoadJob?.join()
                val started = _composerText.value.isNotBlank() || _queuedAttachments.value.isNotEmpty() || _editingMessageId.value != null
                if (started) return@launch
                offeredDraft = words
                _composerText.value = words
            }
        }

        private var attachmentJob: Job? = null
        private var sendWhenReady = false
        private var picksUnderWay = 0
        private val _isPreparingFiles = MutableStateFlow(false)

        /** Picked files are being made ready, which takes a moment for a video. */
        val isPreparingFiles: StateFlow<Boolean> = _isPreparingFiles.asStateFlow()

        /**
         * Adds the files of one pick once [read] (off the main thread) has them ready: together, in their order, after
         * those of the pick before. Send waits for them.
         */
        internal fun addPickedFiles(read: () -> Pair<List<PickedChatFile>, String?>) {
            val previous = attachmentJob
            picksUnderWay += 1
            _isPreparingFiles.value = true
            attachmentJob =
                viewModelScope.launch {
                    previous?.join()
                    val (files, problem) = withContext(Dispatchers.IO) { read() }
                    files.forEach { picked ->
                        val file = picked.file
                        val isPhoto = file.mimeType.startsWith("image/")
                        queueAttachment(
                            kind = if (isPhoto) ChatQueuedAttachmentKind.Image else ChatQueuedAttachmentKind.Document,
                            filename = file.filename,
                            mimeType = file.mimeType,
                            bytes = file.bytes,
                            sourceUri = picked.source.toString(),
                            poster = file.poster,
                        )
                    }
                    problem?.let(::refuseAttachment)
                    picksUnderWay -= 1
                    _isPreparingFiles.value = picksUnderWay > 0
                }
        }

        /** A picked file the assistant can't take: the reason, in the server's words, and nothing queued. */
        fun refuseAttachment(reason: String) {
            _actionFailure.value = reason
        }

        private fun appendQueuedAttachment(attachment: ChatQueuedAttachment) {
            if (_queuedAttachments.value.any { it.id == attachment.id }) return
            _queuedAttachments.value = (_queuedAttachments.value + attachment).take(5)
            composerChanged()
        }

        /** Where the person is, with a readable place name; null when it can't be read. */
        suspend fun currentPlace(): Map<String, Any>? {
            val coordinate = locationProvider.requestCurrent() ?: return null
            var address = String.format(Locale.US, "%.2f, %.2f", coordinate.latitude, coordinate.longitude)
            try {
                val locality = geoApi.reverse(coordinate.latitude, coordinate.longitude).normalized.localityLabel
                if (locality.isNotEmpty()) address = locality
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // keep coordinate fallback
            }
            return mapOf("latitude" to coordinate.latitude, "longitude" to coordinate.longitude, "address" to address)
        }

        fun sendCurrentLocation() {
            if (_isSharingLocation.value || _isSending.value) return
            viewModelScope.launch {
                _isSharingLocation.value = true
                try {
                    val place = currentPlace() ?: return@launch
                    sendRichMessage(messageText = place["address"].toString(), messageType = "location", metadata = place)
                } finally {
                    _isSharingLocation.value = false
                }
            }
        }

        /** The room things are sent into, made now for a new conversation; null when it can't be. */
        suspend fun itemRoomId(): String? = ensureRoomId()

        /** Something from Pantopus: an ordinary message that says what it is about. The server checks it and writes its words. */
        fun sendItem(card: ChatItemCardDto) =
            sendRichMessage(
                messageText = card.label,
                messageType = "text",
                metadata = mapOf("item" to mapOf("kind" to card.kind, "id" to card.id)),
                // Tasks and listings are filed under their own topic in a person's conversation, as they always were.
                topicForPerson = Triple(card.kind, card.id, card.title).takeIf { card.kind in ITEM_TOPICS },
            )

        fun sendAsk(
            ask: ChatAskKindDto,
            fields: Map<String, Any>,
        ) = sendRichMessage(messageText = ask.label, messageType = "text", metadata = mapOf("ask" to fields + ("type" to ask.type)))

        /** A chat's photo or video as a file, to save or share; null when it can't be read now. */
        suspend fun readMedia(
            item: PostMediaItem,
            directory: File,
        ): File? {
            val fileId = item.url.substringAfter("/api/chat/files/", "").substringBefore('?').takeIf { it.isNotBlank() } ?: return null
            val folder = File(directory, UUID.randomUUID().toString()).apply { mkdirs() }
            val target = File(folder, if (item.kind == PostMediaKind.Video) "video.mp4" else "photo.jpg")
            if (repo.downloadFile(fileId, target) is NetworkResult.Success) return target
            folder.deleteRecursively()
            return null
        }

        private fun sendRichMessage(
            messageText: String,
            messageType: String,
            metadata: Map<String, Any>,
            topicForPerson: Triple<String, String, String>? = null,
        ) {
            if (mode is ChatThreadMode.Ai || _isSending.value || _composerClosedNote.value != null) return
            if (outbox != null) {
                enqueueRich(messageText, messageType, metadata, topicForPerson)
                return
            }
            val target = sendTarget() ?: return
            val reply = _replyingTo.value
            val roomId = replyRoomForSend(target, reply) ?: return
            val revision = composerRevision
            _isSending.value = true
            viewModelScope.launch {
                try {
                    val topicId = resolveTopicIdForShare(topicForPerson)
                    if (target != sendTarget() || revision != composerRevision) return@launch
                    val clientId = newClientMessageId()
                    val pending =
                        optimisticRich(
                            text = messageText,
                            clientId = clientId,
                            roomId = roomId,
                            messageType = messageType,
                            metadata = metadata,
                            replyToId = reply?.messageId,
                        ).copy(topicId = topicId)
                    pendingByClientId[clientId] = pending
                    sendContextsByClientId[clientId] =
                        PendingSendContext(
                            text = messageText,
                            target = target,
                            roomId = roomId,
                            replyToId = reply?.messageId,
                            topicId = topicId,
                            messageType = messageType,
                            metadata = metadata,
                        )
                    _replyingTo.value = null
                    rebuild()
                    val succeeded = performSend(clientId)
                    if (succeeded && topicForPerson != null) loadTopicsIfNeeded()
                } finally {
                    _isSending.value = false
                }
            }
        }

        private suspend fun resolveTopicIdForShare(topic: Triple<String, String, String>?): String? {
            if (topic == null) return _selectedTopicId.value
            val target = mode as? ChatThreadMode.Person ?: return _selectedTopicId.value
            return when (
                val result =
                    repo.findOrCreateTopic(
                        target.otherUserId,
                        FindOrCreateTopicBody(
                            topicType = topic.first,
                            topicRefId = topic.second,
                            title = topic.third,
                        ),
                    )
            ) {
                // Tag the card with its topic but keep the current view, as web does. Selecting
                // the topic here, without a refetch, hid the other person's later messages.
                is NetworkResult.Success -> result.data.topic.id
                is NetworkResult.Failure -> {
                    Timber.w("find/create share topic failed: ${result.error.message}")
                    _selectedTopicId.value
                }
            }
        }

        private fun optimisticRich(
            text: String,
            clientId: String,
            roomId: String,
            messageType: String,
            metadata: Map<String, Any>,
            replyToId: String?,
        ): ChatMessageDto =
            ChatMessageDto(
                id = "client_$clientId",
                roomId = roomId,
                userId = messageIdentityId,
                messageText = text,
                messageType = messageType,
                metadata = metadata,
                replyToId = replyToId,
                clientMessageId = clientId,
                createdAt = Instant.now().toString(),
                sender =
                    ChatMessageSender(
                        id = messageIdentityId,
                        username = null,
                        name = null,
                        profilePictureUrl = null,
                    ),
            )

        /**
         * Tap a welcome-card capability chip — send its label as the
         * thread's first message (transitions the AI thread out of the
         * welcome/empty state).
         */
        fun sendCapabilityPrompt(chip: ChatPromptChip) {
            sendAiStarter(chip.label)
        }

        /**
         * A launcher shortcut's fixed key (AI assistant phase 3 contract §8.4), mapped to this app's own words: a
         * starter's question goes as if its chip were tapped; a compose key's words wait in the composer, not sent
         * (true: the composer takes the keyboard). Words already typed stay. Any other key does nothing.
         */
        fun openWith(opening: String): Boolean {
            if (mode !is ChatThreadMode.Ai) return false
            val (kind, key) = opening.split(':', limit = 2).takeIf { it.size == 2 } ?: return false
            return when (kind) {
                "starter" -> {
                    AI_LINK_STARTERS[key]?.let(::sendAiStarter)
                    false
                }
                "compose" -> {
                    val words = AI_LINK_COMPOSE[key] ?: return false
                    if (_composerText.value.isBlank()) setComposerText(words)
                    true
                }
                // Words an idea's "Ask Pantopus" handed over in memory.
                "handed" -> {
                    val handed = askWords?.take()
                    val words = handed?.text
                    if (words != null && _composerText.value.isBlank()) setComposerText(words)
                    _aiAsks.value = handed?.takeIf { it.question != null }
                    true
                }
                else -> false
            }
        }

        /**
         * A starter prompt: a whole question goes at once; one that trails off ("Remind us…") fills the
         * composer for the person to finish.
         */
        fun sendAiStarter(text: String) {
            if (text.endsWith("…")) {
                _composerText.value = text.removeSuffix("…").trimEnd() + " "
                return
            }
            _composerText.value = text
            send()
        }

        fun send() {
            _aiAsks.value = null
            // Files still being made ready belong to this message.
            attachmentJob?.takeIf { it.isActive }?.let { preparing ->
                if (sendWhenReady) return
                sendWhenReady = true
                viewModelScope.launch {
                    preparing.join()
                    sendWhenReady = false
                    send()
                }
                return
            }
            if (outbox != null && mode !is ChatThreadMode.Ai && _editingMessageId.value == null) {
                enqueueComposer()
            } else {
                sendImmediately()
            }
        }

        @Suppress("ReturnCount") // Refuse an unsupported reply before clearing any composer content.
        private fun sendImmediately() {
            val trimmed = _composerText.value.trim()
            val hasQueuedFiles = _queuedAttachments.value.any { it.bytes != null }
            if ((trimmed.isEmpty() && !hasQueuedFiles) || _isSending.value) return
            // A conversation that takes no messages from you says why in place of the composer.
            if (_composerClosedNote.value != null) return
            // AI sends stream on their own cancellable job so the composer's
            // stop button can abort generation (A15.3) without blocking
            // [isSending] for the whole stream.
            if (_editingMessageId.value == null && mode is ChatThreadMode.Ai) {
                if (_isAiStreaming.value || _isDeletingAi.value) return
                _composerText.value = ""
                _aiStarters.value = emptyList()
                startAiStream(trimmed)
                return
            }
            val mutationTarget = sendTarget()
            val reply = _replyingTo.value
            val replyRoom = if (_editingMessageId.value == null && mutationTarget != null) replyRoomForSend(mutationTarget, reply) else ""
            if (replyRoom == null) return
            _composerText.value = ""
            emitTypingStop()
            _isSending.value = true

            viewModelScope.launch {
                try {
                    val editingId = _editingMessageId.value
                    if (editingId != null) {
                        when (val result = repo.editMessage(editingId, trimmed, mutationTarget)) {
                            is NetworkResult.Success -> {
                                applyUpdatedMessage(result.data.message)
                                cancelMessageAction()
                            }
                            is NetworkResult.Failure -> {
                                _composerText.value = trimmed
                                _actionFailure.value = "Couldn't save your edit. Try again."
                                Timber.w("chat edit failed: ${result.error.message}")
                            }
                        }
                        return@launch
                    }
                    val clientId = newClientMessageId()
                    val pending =
                        optimistic(
                            text = trimmed.ifEmpty { "Attachment" },
                            clientId = clientId,
                            roomId = replyRoom,
                            replyToId = reply?.messageId,
                        )
                    pendingByClientId[clientId] = pending
                    sendContextsByClientId[clientId] =
                        PendingSendContext(
                            text = trimmed,
                            target = mutationTarget ?: return@launch,
                            roomId = replyRoom,
                            replyToId = reply?.messageId,
                            topicId = _selectedTopicId.value,
                        )
                    // The sending bubble quotes the original now, and a retry keeps the reply.
                    _replyingTo.value = null
                    rebuild()
                    performSend(clientId)
                } finally {
                    _isSending.value = false
                }
            }
        }

        private fun enqueueRich(
            text: String,
            type: String,
            metadata: Map<String, Any>,
            topic: Triple<String, String, String>?,
        ) {
            val queue = outbox ?: return
            val target = sendTarget() ?: return
            val clientId = newClientMessageId()
            val roomId = replyRoomForSend(target, _replyingTo.value) ?: return
            val replyId = _replyingTo.value?.messageId
            val pending = optimisticRich(text, clientId, roomId, type, metadata, replyId).copy(topicId = _selectedTopicId.value)
            val entry =
                ChatOutboxEntry(
                    clientId = clientId,
                    target = target,
                    pending = pending,
                    body =
                        SendChatMessageBody(
                            roomId = roomId,
                            messageText = text,
                            messageType = type,
                            clientMessageId = clientId,
                            replyToId = replyId,
                            topicId = pending.topicId,
                            metadata = metadata,
                            asBusinessUserId = target.asBusinessUserId,
                        ),
                    topic = topic?.takeIf { target.kind == "person" }?.let { ChatOutboxTopic(it.first, it.second, it.third) },
                )
            _isSending.value = true
            viewModelScope.launch {
                try {
                    val error = queue.enqueue(entry, emptyList())
                    if (target != sendTarget()) return@launch
                    if (error != null) {
                        _actionFailure.value = error
                    } else if (_replyingTo.value?.messageId == replyId) {
                        _replyingTo.value = null
                    }
                } finally {
                    if (target == sendTarget()) _isSending.value = false
                }
            }
        }

        private fun sendTarget(): ChatSendTarget? =
            when (val target = mode) {
                is ChatThreadMode.Room -> ChatSendTarget(currentUserId, "room", target.id, target.asBusinessUserId)
                is ChatThreadMode.Person -> ChatSendTarget(currentUserId, "person", target.otherUserId)
                ChatThreadMode.Ai -> null
            }

        private fun observeOutbox() {
            val queue = outbox ?: return
            val target = sendTarget() ?: return
            if (outboxJob != null) return
            outboxJob =
                viewModelScope.launch {
                    queue.entries.collect { entries ->
                        if (target != sendTarget()) return@collect
                        val held = entries.filter { it.target == target }
                        val ids = held.mapTo(mutableSetOf()) { it.clientId }
                        (outboxClientIds - ids).forEach { id ->
                            pendingByClientId.remove(id)
                            failedClientIds.remove(id)
                            refusedClientIds.remove(id)
                        }
                        outboxClientIds.clear()
                        outboxClientIds.addAll(ids)
                        val confirmed = messages.mapNotNullTo(mutableSetOf()) { it.clientMessageId }
                        val unconfirmed = held.filterNot { it.clientId in confirmed }
                        unconfirmed.forEach { entry ->
                            pendingByClientId[entry.clientId] = entry.pending
                            restoreLocalPhotos(queue, entry)
                            if (entry.error != null) failedClientIds.add(entry.clientId) else failedClientIds.remove(entry.clientId)
                            if (entry.refused) refusedClientIds.add(entry.clientId) else refusedClientIds.remove(entry.clientId)
                        }
                        showOutboxNotice(unconfirmed)
                        if (held.isNotEmpty() || _state.value is ChatConversationUiState.Loaded) rebuild()
                    }
                }
            outboxAcceptedJob =
                viewModelScope.launch {
                    queue.accepted.collect { (destination, message) ->
                        if (destination != sendTarget()) return@collect
                        message.clientMessageId?.let { id ->
                            pendingByClientId.remove(id)
                            failedClientIds.remove(id)
                            refusedClientIds.remove(id)
                        }
                        if (mode is ChatThreadMode.Person && directRoomId == null && message.replyToId == null) {
                            directRoomId = message.roomId
                        }
                        activeRoomIds = activeRoomIds + message.roomId
                        if (matchesTopicFilter(message)) upsert(message)
                        refreshUnknownTopics(listOf(message))
                        _sendLimitNotice.value = null
                        publishViewedRooms()
                        joinActiveRoomsIfPossible()
                        rebuild()
                        scheduleMarkRead()
                    }
                }
        }

        /**
         * Show why the newest send the outbox holds can't go now: a final failure (refused or failed) or a rate limit's
         * wait. A send it retries on its own (a server error, a timeout, offline) raises nothing: "Please try again"
         * while it retries asks people to send it twice. A refusal reads as a direct send's does ([markRefused]): the
         * outbox keeps a 403's message, which is the server's own sentence or, when the body had none, the generic 403
         * copy. The notice clears once no such send is held, unless it came from somewhere else.
         */
        private fun showOutboxNotice(held: List<ChatOutboxEntry>) {
            val entry = held.lastOrNull { it.error != null && (it.terminal || it.rateLimited) }
            val failure =
                when {
                    entry == null -> null
                    entry.refused -> entry.error.takeUnless { it == NetworkError.Forbidden.message } ?: SEND_REFUSED_NOTICE
                    else -> entry.error
                }
            if (failure != null) {
                _sendLimitNotice.value = failure
            } else if (_sendLimitNotice.value == outboxNotice) {
                _sendLimitNotice.value = null
            }
            outboxNotice = failure
        }

        /**
         * The bubble shows and the composer clears on the tap; the complete send snapshot is then saved encrypted off the
         * main thread before network delivery. A failed save removes the bubble and gives the text, files and reply back.
         */
        @Suppress("ReturnCount") // Every validation failure leaves the original composer and attachments intact.
        private fun enqueueComposer() {
            val queue = outbox ?: return
            val target = sendTarget() ?: return
            val draft = _composerText.value
            val text = draft.trim()
            val attachments = _queuedAttachments.value.filter { it.bytes != null }
            if (text.isEmpty() && attachments.isEmpty()) return
            if (_isSending.value || _composerClosedNote.value != null) return
            val clientId = newClientMessageId()
            val reply = _replyingTo.value
            val roomId = replyRoomForSend(target, reply) ?: return
            val replyId = reply?.messageId
            val pending = optimistic(text.ifEmpty { "Attachment" }, clientId, roomId, replyId)
            val entry =
                ChatOutboxEntry(
                    clientId = clientId,
                    target = target,
                    pending = pending,
                    body =
                        SendChatMessageBody(
                            roomId = roomId,
                            messageText = text.ifEmpty { null },
                            messageType = if (attachments.isEmpty()) "text" else "file",
                            clientMessageId = clientId,
                            replyToId = replyId,
                            topicId = _selectedTopicId.value,
                            asBusinessUserId = target.asBusinessUserId,
                        ),
                )
            val files = attachments.map { UploadFile(it.filename, it.mimeType, requireNotNull(it.bytes), poster = it.poster) }
            val attachmentIds = attachments.mapTo(mutableSetOf()) { it.id }
            draftSaveJob?.cancel()
            val savedDraft = composerDraft(target, _selectedTopicId.value, attachments)
            submittingDraft = savedDraft
            _isSending.value = true
            pendingByClientId[clientId] = pending
            rememberLocalPhotos(
                clientId,
                text.ifEmpty { null },
                attachments.filter { it.mimeType.startsWith("image/") }.map { ChatLocalPhoto(it.id, requireNotNull(it.bytes)) },
            )
            // The encrypted save starts first (off the main thread) and keeps the composer's previous draft on disk until
            // it commits the entry; the bubble and the cleared composer follow in this same frame.
            viewModelScope.launch {
                try {
                    val error = queue.enqueue(entry, files, savedDraft)
                    if (target != sendTarget() || savedDraft.topicId != _selectedTopicId.value) return@launch
                    if (error != null) {
                        restoreUnsavedSend(clientId, draft, attachments, reply)
                        _actionFailure.value = error
                        return@launch
                    }
                    composerChanged()
                    persistComposerDraft()
                } finally {
                    if (submittingDraft == savedDraft) submittingDraft = null
                    if (target == sendTarget()) _isSending.value = false
                }
            }
            returnToLatestMessages()
            _composerText.value = ""
            _queuedAttachments.value = _queuedAttachments.value.filterNot { it.id in attachmentIds }
            _replyingTo.value = null
            rebuild()
            emitTypingStop()
        }

        /** A send that could not be saved on the device leaves the timeline; its content returns to the composer. */
        private fun restoreUnsavedSend(
            clientId: String,
            draft: String,
            attachments: List<ChatQueuedAttachment>,
            reply: ChatReplyPreview?,
        ) {
            if (clientId !in outboxClientIds) {
                pendingByClientId.remove(clientId)
                localPhotos.remove(clientId)
            }
            val typed = _composerText.value
            _composerText.value = if (typed.isBlank()) draft else "$draft\n$typed"
            val queued = _queuedAttachments.value
            _queuedAttachments.value = attachments.filterNot { saved -> queued.any { it.id == saved.id } } + queued
            if (_replyingTo.value == null) _replyingTo.value = reply
            composerChanged()
            rebuild()
        }

        /** Keep the newest sends' picked photos within a bound; a send still pending keeps its own. */
        private fun rememberLocalPhotos(
            clientId: String,
            caption: String?,
            photos: List<ChatLocalPhoto>,
        ) {
            if (photos.isEmpty()) return
            localPhotos[clientId] = LocalPhotos(caption, photos)
            var total = localPhotos.values.sumOf { it.bytes }
            val held = localPhotos.entries.iterator()
            while ((total > LOCAL_PHOTO_MAX_BYTES || localPhotos.size > LOCAL_PHOTO_MAX_MESSAGES) && held.hasNext()) {
                val (id, sent) = held.next()
                if (id == clientId || pendingByClientId.containsKey(id)) continue
                total -= sent.bytes
                held.remove()
            }
        }

        /**
         * After a relaunch, a queued photo's bubble shows it from the encrypted queue. The bubble has the photo's size
         * (its placeholder) while the copy is read, so nothing moves when the photo appears.
         */
        private fun restoreLocalPhotos(
            queue: ChatOutbox,
            entry: ChatOutboxEntry,
        ) {
            val images = entry.attachments.filter { it.mimeType.startsWith("image/") }
            if (entry.clientId in localPhotos || images.isEmpty()) return
            localPhotos[entry.clientId] = LocalPhotos(entry.body.messageText, emptyList())
            val target = sendTarget()
            viewModelScope.launch {
                val photos = images.mapNotNull { image -> queue.queuedPhoto(entry, image.id)?.let { ChatLocalPhoto(image.id, it) } }
                if (photos.isEmpty() || target != sendTarget() || localPhotos[entry.clientId]?.photos?.isEmpty() != true) return@launch
                rememberLocalPhotos(entry.clientId, entry.body.messageText, photos)
                rebuild()
            }
        }

        /**
         * Retry a failed optimistic send. Accepts the timeline row id
         * (`client_<uuid>`) or the bare client id, and resends with the
         * same `clientMessageId` — the backend dedups on it, so a retry
         * after a lost response can't double-post.
         */
        fun retry(clientId: String) {
            val bareId = clientId.removePrefix("client_")
            if (outbox != null && bareId in outboxClientIds) {
                outbox.retry(bareId)
            } else {
                retryImmediately(bareId)
            }
        }

        private fun retryImmediately(bareId: String) {
            if (!pendingByClientId.containsKey(bareId)) return
            if (!sendContextsByClientId.containsKey(bareId)) return
            if (refusedClientIds.contains(bareId)) return
            if (_isSending.value || _composerClosedNote.value != null) return
            failedClientIds.remove(bareId)
            _isSending.value = true
            viewModelScope.launch {
                try {
                    rebuild()
                    performSend(bareId)
                } finally {
                    _isSending.value = false
                }
            }
        }

        /**
         * Shared send/retry tail. Resolves the destination room (creating
         * the direct room on a person thread's first message), uploads the
         * composer's queued attachments at most once, and POSTs under the
         * pending row's idempotency key.
         */
        @Suppress("ReturnCount") // Account changes and each failed preparation step stop this captured send.
        private suspend fun performSend(clientId: String): Boolean {
            var context = sendContextsByClientId[clientId] ?: return false
            if (!pendingSendIsCurrent(clientId, context)) return false
            val roomId = pendingRoomId(clientId, context) ?: return false
            if (!validatePendingReply(clientId, context, roomId)) return false
            if (context.messageType == null && context.fileIds == null) {
                context =
                    try {
                        context.copy(fileIds = uploadQueuedAttachmentsIfNeeded(roomId, clientId))
                    } catch (error: IllegalStateException) {
                        Timber.w(error, "chat attachment upload failed")
                        failedClientIds.add(clientId)
                        rebuild()
                        return false
                    }
                sendContextsByClientId[clientId] = context
            }
            val fileIds = context.fileIds.orEmpty()
            if (!pendingSendIsCurrent(clientId, context)) return false
            val result =
                repo.sendMessage(
                    SendChatMessageBody(
                        roomId = roomId,
                        messageText = context.text.ifEmpty { null },
                        messageType = context.messageType ?: if (fileIds.isEmpty()) "text" else "file",
                        fileIds = fileIds.ifEmpty { null },
                        clientMessageId = clientId,
                        replyToId = context.replyToId,
                        topicId = context.topicId,
                        metadata = context.metadata,
                        asBusinessUserId = context.target.asBusinessUserId,
                    ),
                )
            return when (result) {
                is NetworkResult.Success -> {
                    // Swap optimistic → server message. The socket echo may
                    // have landed it via a refetch already, so replace-by-id.
                    pendingByClientId.remove(clientId)
                    sendContextsByClientId.remove(clientId)
                    failedClientIds.remove(clientId)
                    upsert(result.data.message)
                    _sendLimitNotice.value = null
                    if (context.messageType == null) _queuedAttachments.value = emptyList()
                    rebuild()
                    scheduleMarkRead()
                    true
                }
                is NetworkResult.Failure -> {
                    if (isPreBidLimit(result.error)) {
                        _sendLimitNotice.value = preBidLimitNotice()
                    } else if (isSendRefused(result.error)) {
                        markRefused(clientId, result.error)
                    }
                    // Don't resurrect a row that a concurrent socket echo
                    // already confirmed and retired (lost-response race —
                    // the server broadcasts `message:new` before the POST's
                    // HTTP response).
                    if (sendContextsByClientId.containsKey(clientId)) {
                        failedClientIds.add(clientId)
                        rebuild()
                    }
                    Timber.w("chat send failed: ${result.error.message}")
                    false
                }
            }
        }

        private fun pendingSendIsCurrent(
            clientId: String,
            context: PendingSendContext,
        ): Boolean = context.target == sendTarget() && clientId in sendContextsByClientId

        private suspend fun pendingRoomId(
            clientId: String,
            context: PendingSendContext,
        ): String? {
            val roomId = context.roomId.takeIf { it.isNotEmpty() } ?: ensureRoomId()
            if (roomId == null && pendingSendIsCurrent(clientId, context)) {
                directRoomFailure?.takeIf(::isSendRefused)?.let { markRefused(clientId, it) }
                directRoomFailure = null
                failedClientIds.add(clientId)
                rebuild()
            }
            return roomId.takeIf { pendingSendIsCurrent(clientId, context) }
        }

        private suspend fun validatePendingReply(
            clientId: String,
            context: PendingSendContext,
            roomId: String,
        ): Boolean {
            if (context.replyToId == null) return true
            val checked = repo.validateReplyRoom(context.target, roomId)
            if (!pendingSendIsCurrent(clientId, context)) return false
            if (checked is NetworkResult.Failure) {
                _actionFailure.value = checked.error.message
                failedClientIds.add(clientId)
                if (checked.error.code?.let { it in 400..499 && it != 429 } == true) refusedClientIds.add(clientId)
                rebuild()
            }
            return checked is NetworkResult.Success
        }

        /**
         * `POST /api/chat/messages` answers 429 with a body carrying
         * `code: "PRE_BID_LIMIT"` when a non-bidder exceeds the gig room's
         * pre-bid message allowance (`backend/routes/chats.js:1574`).
         */

        /** A 403 refusal of the send itself (`chats.js` "You can't message this person" / "Not a participant"). */
        private fun isSendRefused(error: NetworkError): Boolean =
            error is NetworkError.Forbidden || (error is NetworkError.ClientError && error.code == 403)

        /**
         * 403: the server refuses this pairing (blocked, not a participant,
         * or the account can't message). Retrying cannot succeed: show the
         * server's reason ("You can't message this person") and mark the row
         * "Not sent" without a Retry.
         */
        private fun markRefused(
            clientId: String,
            error: NetworkError,
        ) {
            val reason =
                when (error) {
                    is NetworkError.Forbidden -> error.reason
                    is NetworkError.ClientError -> readableForbiddenMessage(error.body)
                    else -> null
                }
            _sendLimitNotice.value = reason ?: SEND_REFUSED_NOTICE
            refusedClientIds.add(clientId)
        }

        private fun isPreBidLimit(error: NetworkError): Boolean =
            error is NetworkError.ClientError &&
                error.code == 429 &&
                error.body?.contains("PRE_BID_LIMIT") == true

        /** Keep the original destination in a reply, including an offline draft restored after process death. */
        private fun replyRoomForSend(
            target: ChatSendTarget,
            reply: ChatReplyPreview?,
        ): String? {
            if (reply == null) return knownRoomIdHint()
            val roomId = reply.roomId ?: messages.firstOrNull { it.id == reply.messageId }?.roomId
            val known = roomId?.let(replyRoomDetails::get)
            val unsupported =
                roomId.isNullOrBlank() || roomId in retiredRoomIds || reply.messageId.startsWith("client_") ||
                    (target.kind == "room" && roomId != target.id) ||
                    (known != null && !repo.replyRoomAllowed(target, roomId, known))
            if (unsupported) {
                _actionFailure.value = "Open the original conversation to reply to this message. Your draft is still here."
                return null
            }
            // Unknown audience stays queued offline. The worker checks it before uploading or sending.
            return roomId
        }

        private fun rememberReplyRoom(roomId: String) {
            val target = sendTarget() ?: return
            if (roomId.isBlank() || roomId in retiredRoomIds || replyRoomDetails.containsKey(roomId)) return
            val context = historyContext()
            viewModelScope.launch {
                when (val result = repo.room(roomId, target.asBusinessUserId)) {
                    is NetworkResult.Success ->
                        if (target == sendTarget() && context == historyContext() && roomId !in retiredRoomIds) {
                            replyRoomDetails[roomId] = result.data.room
                        }
                    is NetworkResult.Failure -> Unit // Offline drafting remains available; delivery will revalidate.
                }
            }
        }

        /**
         * Insert a persisted message, replacing any copy that already
         * arrived through a socket-triggered refetch.
         */
        private fun upsert(message: ChatMessageDto) {
            changedDuringCatchUp.add(message.id)
            if (!matchesTopicFilter(message) || !canMerge(message) || !belongsInContextWindow(message)) return
            val index = messages.indexOfFirst { it.id == message.id }
            if (index >= 0) messages[index] = keepingWriter(message, messages[index]) else messages.add(message)
            messages.sortWith(messageOrder)
        }

        /**
         * Bare UUID — the send validator is `Joi.string().uuid()`
         * (`backend/routes/chats.js:159`), so a prefixed id fails the
         * whole request with a 400. The `client_` prefix lives only on
         * the local optimistic row id.
         */
        private fun newClientMessageId(): String = UUID.randomUUID().toString()

        /** Launch the AI reply stream on its own cancellable job. */
        private fun startAiStream(
            text: String,
            sentAgain: Boolean = false,
        ) {
            if (answeredUrgent(text)) return
            _isAiStreaming.value = true
            aiStreamJob =
                viewModelScope.launch {
                    try {
                        if (!saidNotNow(text, sentAgain)) streamAiMessage(text, sentAgain)
                    } finally {
                        _isAiStreaming.value = false
                    }
                }
        }

        /**
         * Stop button (A15.3): cancel the in-flight AI stream and finalize
         * the assistant row. Partial deltas were committed to [messages] as
         * they streamed, so a partially-written reply simply stays; an
         * empty "thinking" bubble is dropped entirely (matches iOS).
         */
        fun cancelAiStream() {
            val job = aiStreamJob ?: return
            aiStreamJob = null
            job.cancel()
            _isAiStreaming.value = false
            aiStatus = null
            val assistantId = streamingAssistantId
            streamingAssistantId = null
            if (assistantId != null) {
                val index = messages.indexOfFirst { it.id == assistantId }
                if (index >= 0 && messages[index].resolvedText.isEmpty() && aiDraftsByMessageId[assistantId].isNullOrEmpty()) {
                    messages.removeAt(index)
                    rebuild()
                }
            }
        }

        /**
         * "Delete conversation" (the header's More menu): every conversation the assistant keeps for this person goes
         * (`DELETE /api/ai/conversations/:id`), the one on screen and any earlier one "New chat" or another device
         * left, which the next launch would otherwise show. Each one's cards are read first, so their records on this
         * phone go with it. Then the thread starts over, as "New chat" does.
         */
        fun deleteAiConversations() {
            if (mode !is ChatThreadMode.Ai || _isDeletingAi.value) return
            _isDeletingAi.value = true
            cancelAiStream()
            viewModelScope.launch {
                val inside = aiBusinessId
                val failure = if (inside == null) deleteEveryAiConversation() else deleteAiConversationsInside(inside)
                _isDeletingAi.value = false
                if (failure == null) {
                    startNewAiConversation()
                } else {
                    _actionFailure.value = failure
                }
            }
        }

        /** The same inside a business, in one request: closed conversations there are never listed, and they go too. */
        private suspend fun deleteAiConversationsInside(businessId: String): String? =
            when (val result = aiRepo.deleteConversations(businessId)) {
                is NetworkResult.Success -> {
                    aiCards.forget(aiDraftsByMessageId.values.flatten().mapNotNull { it.action?.id }.toSet())
                    null
                }
                is NetworkResult.Failure -> {
                    Timber.w("AI conversations inside a business weren't deleted: ${result.error.message}")
                    AI_DELETE_FAILED
                }
            }

        /** Null once none is left, else what to tell the person. */
        private suspend fun deleteEveryAiConversation(): String? {
            val deleted = mutableSetOf<String>()
            val activeId = aiConversationId
            return try {
                var listed = aiRepo.conversations(oldestFirst = true).orThrow().conversations.map { it.id }
                var rounds = 1
                // Oldest first across every page. Keep the displayed thread until it is the only one left.
                while (listed.any { it !in deleted } && rounds < AI_DELETE_ROUNDS) {
                    val onlyActive = listed.size == 1 && listed.first() == activeId
                    val ids = listed.filter { it !in deleted && (it != activeId || onlyActive) }
                    if (ids.isEmpty()) break
                    for (id in ids) {
                        deleteAiConversation(id, activeId)
                        deleted += id
                    }
                    listed = aiRepo.conversations(oldestFirst = true).orThrow().conversations.map { it.id }
                    rounds++
                }
                if (listed.isEmpty()) null else AI_DELETE_FAILED
            } catch (error: NetworkError) {
                Timber.w("AI conversation delete failed: ${error.message}")
                when {
                    // The one on screen goes only once it is the last one listed, so after its delete only the check failed.
                    activeId != null && activeId in deleted -> null
                    error.code == HTTP_TOO_MANY_REQUESTS -> AI_DELETE_TOO_MANY
                    else -> AI_DELETE_FAILED
                }
            }
        }

        private suspend fun deleteAiConversation(
            id: String,
            activeId: String?,
        ) {
            val cardIds = aiActionCardIds(id)
            aiRepo.deleteConversation(id).orThrow()
            aiCards.forget(cardIds)
            // Clear a confirmed deletion even if the following verification read fails.
            if (id == activeId) startNewAiConversation()
        }

        /** The action cards in one conversation, by card id; none when it is already gone. */
        private suspend fun aiActionCardIds(conversationId: String): Set<String> =
            when (val history = aiRepo.conversationMessages(conversationId)) {
                is NetworkResult.Success ->
                    history.data.messages
                        .mapNotNull { item -> item.draft?.takeIf { it.type == "action" } }
                        .mapNotNull { aiRepo.draftCard(it.type, it.draft)?.action?.id }
                        .toSet()
                is NetworkResult.Failure -> if (history.error is NetworkError.NotFound) emptySet() else throw history.error
            }

        /**
         * A15.3 "New chat": stop a reply in progress, clear the thread back to its starter prompts, and
         * forget the conversation so the next message starts a new one. A message being written stays.
         */
        fun startNewAiConversation() {
            if (mode !is ChatThreadMode.Ai) return
            aiStreamJob?.cancel()
            aiStreamJob = null
            _isAiStreaming.value = false
            aiStatus = null
            streamingAssistantId = null
            aiConversationId = null
            aiSession.startFresh(aiOwner)
            aiSentPhotos.clear()
            aiSentFiles.clear()
            messages.clear()
            aiDraftsByMessageId.clear()
            aiLinksByMessageId.clear()
            // Opened from a screen: the new conversation is about it too, with its starters again.
            _aiStarters.value = _aiContext.value?.starters.orEmpty()
            rebuild()
        }

        /**
         * "Verify it's me" passed (the screen ran the check): the question the last reply couldn't answer goes again, so
         * the answer comes in this thread. It is already in the thread, so it isn't shown a second time. Mirrors iOS
         * `verifyIdentityAndAskAgain`.
         */
        fun askAgainAfterIdentityCheck() {
            if (_isSending.value || _isAiStreaming.value || _isDeletingAi.value) return
            val question = identityAskMessageId()?.let(::questionBefore) ?: return
            startAiStream(question, sentAgain = true)
        }

        /** Whether "Verify it's me" can run now: nothing is being sent, and the button's reply is still the last one. */
        fun canAskIdentity(): Boolean = !_isSending.value && !_isAiStreaming.value && !_isDeletingAi.value && identityAskMessageId() != null

        /** The identity check couldn't run (not a cancel): its reason shows above the composer. */
        fun noteIdentityCheckFailed(message: String) {
            _sendLimitNotice.value = message
        }

        /**
         * The reply that shows "Verify it's me": the thread's last message, when the server put that button under it.
         * An earlier one has been answered or passed by, so its button is gone.
         */
        private fun identityAskMessageId(): String? {
            if (mode !is ChatThreadMode.Ai) return null
            val last = messages.lastOrNull() ?: return null
            if (last.resolvedType != "ai_reply" || aiLinksByMessageId[last.id].orEmpty().none { it.asksIdentity }) return null
            return last.id.takeIf { questionBefore(it) != null }
        }

        /** An idea's "Change my ask" or "Ask Pantopus": [words], or the question its card answers, wait in the box, not sent. What is being written stays. */
        fun changeAsk(
            cardId: String,
            words: String?,
        ) {
            if (_composerText.value.isNotBlank()) return
            val reply = aiDraftsByMessageId.entries.firstOrNull { (_, cards) -> cards.any { it.id == cardId } }?.key
            (words ?: reply?.let(::questionBefore))?.let(::setComposerText)
        }

        /** What the person asked just before a reply: their words, when they wrote any. */
        private fun questionBefore(messageId: String): String? {
            val index = messages.indexOfFirst { it.id == messageId }
            if (index <= 0) return null
            return messages.subList(0, index).lastOrNull { it.resolvedType != "ai_reply" }?.resolvedText?.trim()?.ifEmpty { null }
        }

        /** Nothing is uploaded or sent before the person knows who runs Pantopus AI; "Not now" leaves the words in the box. */
        private suspend fun saidNotNow(
            text: String,
            sentAgain: Boolean,
        ): Boolean {
            if (aiNotice?.allows() != false) return false
            if (!sentAgain && _composerText.value.isBlank()) _composerText.value = text
            return true
        }

        /** Somebody in danger: the answer stands below their words at once, and nothing leaves the phone ([AIUrgentWords]). */
        private fun answeredUrgent(text: String): Boolean {
            val answer = AIUrgentWords.answer(text) ?: return false
            _sendLimitNotice.value = null
            messages.add(localMessage("ai_user_${UUID.randomUUID()}", text, currentUserId, "text"))
            messages.add(localMessage("ai_assistant_${UUID.randomUUID()}", answer, "ai", "ai_reply"))
            rebuild()
            return true
        }

        /** [sentAgain]: the question goes again after the identity check; it shows no second bubble and carries no files. */
        private suspend fun streamAiMessage(
            text: String,
            sentAgain: Boolean = false,
        ) {
            // A refusal shown for the last Send.
            _sendLimitNotice.value = null
            // What the upload sends, taken before it starts: where each photo is on the phone, and each PDF's name and size.
            val queued = if (sentAgain) emptyList() else _queuedAttachments.value.filter { it.bytes != null }
            val photos = queued.filter { it.mimeType.startsWith("image/") }.mapNotNull { it.sourceUri }
            val files = queued.filter { it.mimeType == PDF_MIME }.map { ChatSentFile(it.filename, it.bytes?.size?.let(::chatFileSize)) }
            val imageUrls = uploadAIMessageFiles(text, queued) ?: return
            val userMessage =
                localMessage(
                    id = "ai_user_${UUID.randomUUID()}",
                    text = text,
                    userId = currentUserId,
                    type = "text",
                )
            if (imageUrls.isNotEmpty()) {
                if (photos.isNotEmpty()) aiSentPhotos[userMessage.id] = photos
                if (files.isNotEmpty()) aiSentFiles[userMessage.id] = files
            }
            val assistantId = "ai_assistant_${UUID.randomUUID()}"
            streamingAssistantId = assistantId
            // The question sent again is already in the thread.
            messages.addAll(listOfNotNull(userMessage.takeUnless { sentAgain }))
            messages.add(localMessage(id = assistantId, text = "", userId = "ai", type = "ai_reply"))
            // Files picked while the upload ran stay.
            _queuedAttachments.value = _queuedAttachments.value.filterNot { attachment -> queued.any { it.id == attachment.id } }
            rebuild()

            var streamedText = ""
            // A turn ends with `done` or an `error`; a stream that just stops was cut off (the server went away mid-turn).
            var ended = false
            runCatching {
                aiRepo.streamChat(
                    message = text.ifEmpty { aboutFilesAlone(documentsOnly = photos.isEmpty() && files.isNotEmpty()) },
                    conversationId = aiConversationId,
                    images = imageUrls,
                    context = _aiContext.value,
                ).collect { event ->
                    when (event) {
                        is AIChatStreamEvent.Conversation -> {
                            aiConversationId = event.id
                            aiSession.setConversation(event.id, aiOwner)
                        }
                        is AIChatStreamEvent.Status -> {
                            aiStatus = event.message
                            rebuild()
                        }
                        is AIChatStreamEvent.TextDelta -> {
                            aiStatus = null
                            streamedText += event.delta
                            replaceLocalMessage(assistantId, streamedText, "ai_reply", "ai")
                        }
                        is AIChatStreamEvent.Draft -> {
                            aiStatus = null
                            aiDraftsByMessageId[assistantId] = aiDraftsByMessageId[assistantId].orEmpty() + withSavedRuns(event.draft)
                            rebuild()
                        }
                        is AIChatStreamEvent.Link -> {
                            aiLinksByMessageId[assistantId] = aiLinksByMessageId[assistantId].orEmpty() + event.link
                            rebuild()
                        }
                        is AIChatStreamEvent.Error -> {
                            ended = true
                            aiStatus = null
                            giveBackIfUnanswered(assistantId, text, queued)
                            replaceLocalMessage(assistantId, event.message, "ai_reply", "ai")
                        }
                        is AIChatStreamEvent.Closed -> {
                            ended = true
                            aiStatus = null
                            closeBusinessThread(event.message, givingBack = text)
                        }
                        AIChatStreamEvent.Done -> {
                            ended = true
                            aiStatus = null
                        }
                    }
                }
                if (!ended) throw IOException("The reply stream stopped before it was done")
            }.onFailure { error ->
                // A user-initiated stop is not a connection failure —
                // [cancelAiStream] already finalized the row.
                if (error is CancellationException) throw error
                giveBackIfUnanswered(assistantId, text, queued)
                replaceLocalMessage(assistantId, "I lost the connection. Please try again.", "ai_reply", "ai")
            }
            aiStatus = null
            streamingAssistantId = null
        }

        /** What a question without words asks about the files it carries. */
        private fun aboutFilesAlone(documentsOnly: Boolean): String =
            if (documentsOnly) "What can you tell me about this document?" else "What can you tell me about this image?"

        /**
         * A reply that failed before it said anything (no words, card or link): the person's words and files go back
         * in the composer, so trying again is one tap, and the files upload again then. Words typed in the meantime
         * stay. Call it before the error replaces the empty reply.
         */
        private fun giveBackIfUnanswered(
            assistantId: String,
            text: String,
            queued: List<ChatQueuedAttachment>,
        ) {
            val answered =
                messages.any { it.id == assistantId && it.resolvedText.isNotEmpty() } ||
                    !aiDraftsByMessageId[assistantId].isNullOrEmpty() ||
                    !aiLinksByMessageId[assistantId].isNullOrEmpty()
            if (answered) return
            if (_composerText.value.isEmpty()) _composerText.value = text
            _queuedAttachments.value = (queued + _queuedAttachments.value).distinctBy { it.id }.take(5)
        }

        fun react(
            messageId: String,
            reaction: String,
        ) {
            // The request carries the state this tap asks for, so a retry after a lost reply keeps the reaction instead
            // of undoing it.
            val reacted =
                messages.firstOrNull { it.id == messageId }?.let { message ->
                    message.reactions.none { it.reaction == reaction && it.reactedByMe }
                }
            viewModelScope.launch {
                when (val result = repo.reactToMessage(messageId, reaction, reacted)) {
                    is NetworkResult.Failure -> {
                        _actionFailure.value = "Couldn't add your reaction. Try again."
                        Timber.w("chat react failed: ${result.error.message}")
                    }
                    is NetworkResult.Success -> result.data.reactions?.let { applyReactions(messageId, it) }
                    else -> Unit
                }
            }
        }

        fun beginReply(messageId: String) {
            val message = (messages + pendingByClientId.values).firstOrNull { it.id == messageId } ?: return
            _replyingTo.value =
                ChatReplyPreview(
                    messageId = message.id,
                    senderName = replyNameOf(message),
                    text = message.resolvedText,
                    roomId = message.roomId,
                )
            _editingMessageId.value = null
            composerChanged()
            rememberReplyRoom(message.roomId)
        }

        fun beginEdit(messageId: String) {
            val message = messages.firstOrNull { it.id == messageId && wroteMessage(it) } ?: return
            _editingMessageId.value = messageId
            _replyingTo.value = null
            _composerText.value = message.resolvedText
            composerChanged()
        }

        fun cancelMessageAction() {
            _replyingTo.value = null
            _editingMessageId.value = null
            composerChanged()
        }

        /**
         * Edit and delete are for the person who wrote a message: their own, or one they wrote for the business they
         * answer as here (the server names its writer only to them). A teammate's message for the same business stays
         * theirs; the API refuses it.
         */
        fun canDiscardMessage(messageId: String): Boolean {
            val id = messageId.removePrefix("client_")
            return id in outboxClientIds && (id in failedClientIds || outbox?.canTakeBack(id) == true)
        }

        /** How much of each waiting message's files has left, by client id. */
        val uploadProgress: StateFlow<Map<String, Float>> = outbox?.uploadProgress ?: MutableStateFlow(emptyMap())

        fun discardMessage(messageId: String) {
            if (canDiscardMessage(messageId)) outbox?.discard(messageId.removePrefix("client_"))
        }

        fun canManageMessage(messageId: String): Boolean = messages.any { it.id == messageId && wroteMessage(it) }

        private fun wroteMessage(message: ChatMessageDto): Boolean =
            message.userId == currentUserId ||
                (message.userId == messageIdentityId && message.actorUserId == currentUserId)

        fun delete(messageId: String) {
            if (!canManageMessage(messageId)) return
            val mutationTarget = sendTarget()
            viewModelScope.launch {
                when (val result = repo.deleteMessage(messageId, mutationTarget)) {
                    is NetworkResult.Success -> {
                        rememberDeletion(messageId)
                        rebuild()
                    }
                    is NetworkResult.Failure -> {
                        _actionFailure.value = "Couldn't delete the message. Try again."
                        Timber.w("chat delete failed: ${result.error.message}")
                    }
                }
            }
        }

        fun dismissActionFailure() {
            _actionFailure.value = null
        }

        /** Online, a video starts at once and arrives as it plays. Offline, a copy kept on the phone may still open. */
        private fun streamUrlOf(attachment: ChatBubbleBody.Attachment): String? {
            val isVideo = attachment.mimeType?.startsWith("video/") == true && attachment.liveVideoFileId == null
            if (!isVideo || socket.connectionState.value != SocketManager.ConnectionState.Connected) return null
            return ChatMediaUrl.resolve(attachment.fileUrl)
        }

        /**
         * Download [attachment] into [directory] and hand it to the screen to
         * open in another app (a PDF viewer, video player, …).
         */
        fun openAttachment(
            attachment: ChatBubbleBody.Attachment,
            directory: File,
        ) {
            val fileId =
                attachment.fileUrl
                    ?.substringAfter("/api/chat/files/", "")
                    ?.substringBefore('?')
                    ?.takeIf { it.isNotBlank() }
            if (fileId == null) {
                _actionFailure.value = "This file can't be opened."
                return
            }
            if (openAttachmentJob?.isActive == true) return
            val stream = streamUrlOf(attachment)
            if (stream != null) {
                _openFile.value = ChatOpenFile(File(""), attachment.mimeType ?: "video/mp4", streamUrl = stream)
                return
            }
            openAttachmentJob =
                viewModelScope.launch {
                    val name = File(attachment.filename).name.takeUnless { it.isBlank() || it == "." || it == ".." }
                    val previewDirectory = File(directory, UUID.randomUUID().toString()).apply { mkdirs() }
                    val target = File(previewDirectory, name ?: "attachment")
                    when (val result = repo.downloadFile(fileId, target)) {
                        is NetworkResult.Success -> {
                            val clip = attachment.liveVideoFileId?.let { File(previewDirectory, "live.mp4") }
                            if (
                                clip != null &&
                                repo.downloadFile(checkNotNull(attachment.liveVideoFileId), clip) is NetworkResult.Failure
                            ) {
                                previewDirectory.deleteRecursively()
                                _actionFailure.value = "Couldn't open the Live Photo. Try again."
                            } else {
                                _openFile.value = ChatOpenFile(target, attachment.mimeType ?: "application/octet-stream", clip)
                            }
                        }
                        is NetworkResult.Failure -> {
                            previewDirectory.deleteRecursively()
                            _actionFailure.value = "Couldn't open the file. Try again."
                            Timber.w("chat file download failed: ${result.error.message}")
                        }
                    }
                }
        }

        fun consumeOpenFile() {
            _openFile.value = null
        }

        fun dismissSendLimitNotice() {
            _sendLimitNotice.value = null
        }

        /**
         * Block the person counterparty via `POST /api/users/:userId/block`
         * (route `backend/routes/blocks.js:13`). Person threads only — on
         * success the caller dismisses the details sheet and leaves the
         * thread via [onBlocked]; on failure [onFailed] lets it say so,
         * because the details sheet covers the screen's snackbar.
         */
        fun blockUser(
            onFailed: () -> Unit = {},
            /** With the task the two still have together, if there is one: its way out is offered at once. */
            onBlocked: (BlockedTaskDto?) -> Unit = {},
        ) {
            val target = mode as? ChatThreadMode.Person ?: return
            if (_isBlocking.value) return
            viewModelScope.launch {
                _isBlocking.value = true
                try {
                    when (val result = blocksRepo.block(target.otherUserId)) {
                        is NetworkResult.Success -> onBlocked(result.data.tasks?.firstOrNull())
                        is NetworkResult.Failure -> {
                            Timber.w("block user failed: ${result.error.message}")
                            onFailed()
                        }
                    }
                } finally {
                    _isBlocking.value = false
                }
            }
        }

        /** "Hide this chat": out of the list until a new message arrives. The list says so, with Undo. */
        fun hideChat(
            onFailed: () -> Unit = {},
            onHidden: () -> Unit = {},
        ) {
            val target = mode as? ChatThreadMode.Person ?: return
            if (_isHidingChat.value) return
            viewModelScope.launch {
                _isHidingChat.value = true
                try {
                    if (repo.setConversationHidden(target.otherUserId, hidden = true) is NetworkResult.Success) onHidden() else onFailed()
                } finally {
                    _isHidingChat.value = false
                }
            }
        }

        /** Whether this chat is muted, read when the details open. */
        fun readMute() {
            val target = mode as? ChatThreadMode.Person ?: return
            val key = ChatConversationPreferences.personKey(target.otherUserId)
            _mute.value = _mute.value.copy(muted = key in chatPreferences?.mutedKeys().orEmpty())
        }

        /** Mute or unmute from the details, on every device; nothing changes when the server can't be asked. */
        fun toggleMute(onFailed: () -> Unit) {
            val target = mode as? ChatThreadMode.Person ?: return
            if (_mute.value.changing) return
            val wasMuted = _mute.value.muted
            _mute.value = _mute.value.copy(changing = true)
            viewModelScope.launch {
                when (val result = repo.setConversationNotifications(target.otherUserId, enabled = wasMuted)) {
                    is NetworkResult.Success -> {
                        val muted = !result.data.notificationsEnabled
                        chatPreferences?.syncMuted(mapOf(ChatConversationPreferences.personKey(target.otherUserId) to muted))
                        _mute.value = ChatMuteState(muted = muted)
                    }
                    is NetworkResult.Failure -> {
                        _mute.value = ChatMuteState(muted = wasMuted)
                        onFailed()
                    }
                }
            }
        }

        /**
         * Report the person counterparty via `POST /api/users/:userId/report`
         * (route `backend/routes/users.js:4153`, Joi validator `:4137` —
         * `reason` must be one of `spam · harassment · inappropriate ·
         * misinformation · safety · other`, `details` optional, max 1000).
         * Person threads only, mirroring [blockUser]. On success the
         * caller dismisses the report sheet via [onReported] and the
         * success toast is published through [reportNotice]. Failures go
         * to [onFailed] instead: the report sheet stays open over the
         * snackbar, so the caller shows its own alert.
         */
        fun reportUser(
            reason: String,
            details: String?,
            onFailed: () -> Unit = {},
            onReported: () -> Unit = {},
        ) {
            val target = mode as? ChatThreadMode.Person ?: return
            if (_isReporting.value) return
            viewModelScope.launch {
                _isReporting.value = true
                try {
                    val body =
                        UserReportRequest(
                            reason = reason,
                            details = details?.trim()?.takeIf { it.isNotEmpty() }?.take(MAX_REPORT_DETAILS),
                        )
                    when (val result = reportsRepo.report(target.otherUserId, body)) {
                        is NetworkResult.Success -> {
                            _reportNotice.value = "Report submitted — thanks for keeping Pantopus safe"
                            onReported()
                        }
                        is NetworkResult.Failure -> {
                            Timber.w("report user failed: ${result.error.message}")
                            onFailed()
                        }
                    }
                } finally {
                    _isReporting.value = false
                }
            }
        }

        fun dismissReportNotice() {
            _reportNotice.value = null
        }

        /**
         * Resolve link-preview metadata for [url] once (in-flight and
         * resolved URLs are skipped) and publish it into [linkPreviews].
         * A link with no card for good is recorded as null; a failure that
         * may pass (busy, offline) records nothing, so the bubble's next
         * appearance asks again.
         */
        fun resolveLinkPreview(url: String) {
            if (_linkPreviews.value.containsKey(url) || !linkPreviewsInFlight.add(url)) return
            viewModelScope.launch {
                linkPreviewRepo.preview(url, inChat = true).onSuccess { preview ->
                    _linkPreviews.value = _linkPreviews.value + (url to preview)
                }
                linkPreviewsInFlight.remove(url)
            }
        }

        // MARK: - Selection mode (bulk delete)

        /** Only rows you wrote are selectable — optimistic `client_` rows have no server id yet. */
        private fun isSelectable(messageId: String): Boolean = !messageId.startsWith("client_") && canManageMessage(messageId)

        fun enterSelectionMode(messageId: String) {
            if (!isSelectable(messageId)) return
            _isSelectionMode.value = true
            _selectedMessageIds.value = setOf(messageId)
        }

        fun toggleSelection(messageId: String) {
            if (!_isSelectionMode.value || !isSelectable(messageId)) return
            val current = _selectedMessageIds.value
            _selectedMessageIds.value = if (messageId in current) current - messageId else current + messageId
        }

        fun exitSelectionMode() {
            _isSelectionMode.value = false
            _selectedMessageIds.value = emptySet()
            if (messages.size > MAX_TIMELINE_MESSAGES) rebuild()
        }

        /**
         * Delete every selected message through the existing per-message
         * endpoint (no bulk route exists), drop the deleted rows, and exit
         * selection mode.
         */
        fun deleteSelected() {
            val ids = _selectedMessageIds.value
            if (ids.isEmpty()) {
                exitSelectionMode()
                return
            }
            val mutationTarget = sendTarget()
            viewModelScope.launch {
                var failed = 0
                ids.forEach { id ->
                    when (val result = repo.deleteMessage(id, mutationTarget)) {
                        is NetworkResult.Success -> {
                            rememberDeletion(id)
                        }
                        is NetworkResult.Failure -> {
                            failed++
                            Timber.w("bulk delete failed for $id: ${result.error.message}")
                        }
                    }
                }
                if (failed > 0) {
                    _actionFailure.value =
                        "Couldn't delete $failed ${if (failed == 1) "message" else "messages"}. Try again."
                }
                rebuild()
                exitSelectionMode()
            }
        }

        fun setForeground(foreground: Boolean) {
            if (isForeground == foreground) return
            isForeground = foreground
            if (foreground) {
                publishViewedRooms()
                resetRoomSubscriptions()
                joinActiveRoomsIfPossible()
                catchUpMessages()
                scheduleMarkRead()
                if (socket.connectionState.value != SocketManager.ConnectionState.Connected) startFallbackPollingIfNeeded()
            } else {
                persistComposerDraft()
                clearTransientPresence()
                emitTypingStop()
                activeChatThread.clear()
                sendUnsentReadMark()
                stopFallbackPolling()
                resetRoomSubscriptions()
            }
        }

        fun markVisibleMessageRead(messageId: String) {
            val visible = messages.firstOrNull { it.id == messageId } ?: return
            if (visible.id.startsWith("client_") || !matchesTopicFilter(visible)) return
            val previousInRoom = visibleReadThroughByRoom[visible.roomId]
            if (previousInRoom == null || messageOrder.compare(visible, previousInRoom) > 0) {
                visibleReadThroughByRoom[visible.roomId] = ChatMessageDto(visible.id, visible.roomId, createdAt = visible.createdAt)
            }
            val previous = messages.firstOrNull { it.id == visibleReadThroughId }
            if (previous == null || messageOrder.compare(visible, previous) >= 0) visibleReadThroughId = messageId
            scheduleMarkRead()
        }

        fun observeTimelineViewport(
            anchorId: String?,
            atBottom: Boolean,
        ) {
            if (anchorId != null) visibleTimelineAnchor = anchorId
            viewingLatest = atBottom
        }

        fun scheduleMarkRead() {
            if (!isForeground) return
            val throughId = visibleReadThroughId ?: return
            val throughIds =
                visibleReadThroughByRoom.mapValues { it.value.id }
                    .filter { (room, id) -> room in activeRoomIds && acknowledgedReadByRoom[room] != id }
            val nothingNew =
                if (mode is ChatThreadMode.Person) {
                    throughIds.isEmpty()
                } else {
                    throughId == lastReadMessageId || messages.none { it.id == throughId } || throughId.startsWith("client_")
                }
            if (nothingNew) return
            val context = historyContext()
            val mark = ReadMark(context, throughId, throughIds)
            // The same mark is already on its way: starting its wait again would only put it off.
            if (mark == pendingReadMark && markReadJob?.isActive == true) return
            markReadJob?.cancel()
            pendingReadMark = mark
            markReadJob =
                viewModelScope.launch {
                    delay(600)
                    if (!isForeground || context != historyContext()) return@launch
                    val result = submitVisibleRead(context, throughId, throughIds)
                    if (pendingReadMark == mark) pendingReadMark = null
                    if (result is NetworkResult.Success && context == historyContext()) {
                        lastReadMessageId = throughId
                        acknowledgedReadByRoom.putAll(throughIds)
                    }
                }
        }

        private data class ReadMark(
            val context: HistoryReadContext,
            val throughId: String,
            val throughIds: Map<String, String>,
        )

        private var pendingReadMark: ReadMark? = null

        /** Leaving within a moment of reading used to call the mark off, and the chat stayed unread on every device. */
        private fun sendUnsentReadMark() {
            markReadJob?.cancel()
            val mark = pendingReadMark ?: return
            pendingReadMark = null
            repo.afterLeaving { submitVisibleRead(mark.context, mark.throughId, mark.throughIds) }
        }

        private suspend fun submitVisibleRead(
            context: HistoryReadContext,
            throughId: String,
            throughIds: Map<String, String>,
        ): NetworkResult<Unit> =
            when (val target = context.mode) {
                is ChatThreadMode.Room ->
                    context.topicId?.let { topic ->
                        repo.markRoomTopicRead(target.id, topic, target.asBusinessUserId, throughId)
                    } ?: repo.markRoomRead(target.id, target.asBusinessUserId, throughId)
                is ChatThreadMode.Person ->
                    context.topicId?.let { topic ->
                        repo.markConversationTopicRead(target.otherUserId, topic, throughIds)
                    } ?: repo.markConversationRead(target.otherUserId, throughMessageIds = throughIds)
                ChatThreadMode.Ai -> NetworkResult.Success(Unit)
            }

        fun teardown() {
            persistComposerDraft()
            clearTransientPresence()
            draftLoadJob?.cancel()
            draftLoadJob = null
            outboxJob?.cancel()
            outboxJob = null
            outboxAcceptedJob?.cancel()
            outboxAcceptedJob = null
            historyGeneration++
            resetRoomSubscriptions()
            // Don't leave the counterparty staring at a stale "typing…" row.
            emitTypingStop()
            // Leaving the screen — chat pushes for these rooms notify again.
            activeChatThread.clear()
            sendUnsentReadMark()
            connectionJob?.cancel()
            messageJob?.cancel()
            updateJob?.cancel()
            deleteJob?.cancel()
            reactJob?.cancel()
            readReceiptJob?.cancel()
            topicReadReceiptJob?.cancel()
            presenceOnlineJob?.cancel()
            presenceOfflineJob?.cancel()
            reactionRefetchJob?.cancel()
            fallbackPollJob?.cancel()
            catchUpJob?.cancel()
            topicsRefreshRequested = false
            topicsJob?.cancel()
            topicsJob = null
            typingUserJob?.cancel()
            typingStoppedJob?.cancel()
            typingClearJob?.cancel()
            aiStreamJob?.cancel()
            markReadJob = null
            connectionJob = null
            messageJob = null
            updateJob = null
            deleteJob = null
            reactJob = null
            readReceiptJob = null
            topicReadReceiptJob = null
            presenceOnlineJob = null
            presenceOfflineJob = null
            reactionRefetchJob = null
            fallbackPollJob = null
            catchUpJob = null
            typingUserJob = null
            typingStoppedJob = null
            typingClearJob = null
            aiStreamJob = null
        }

        override fun onCleared() {
            super.onCleared()
            teardown()
        }

        private fun composerChanged() {
            composerRevision++
            draftSaveJob?.cancel()
            draftSaveJob =
                viewModelScope.launch {
                    delay(300)
                    persistComposerDraft()
                }
        }

        private fun persistComposerDraft() {
            draftSaveJob?.cancel()
            draftSaveJob = null
            val target = sendTarget() ?: return
            val topic = _selectedTopicId.value
            if (draftScope != (target to topic) || (!draftReady && composerRevision == draftLoadRevision)) return
            val attachments = _queuedAttachments.value.filter { it.bytes != null }
            val draft = composerDraft(target, topic, attachments)
            if (draft == submittingDraft) return
            val files = attachments.map { UploadFile(it.filename, it.mimeType, requireNotNull(it.bytes), poster = it.poster) }
            val untouched = draft.text == offeredDraft && attachments.isEmpty()
            outbox?.saveDraft(if (untouched) draft.copy(text = "") else draft, files) { message ->
                if (sendTarget() == target && !draftSaveFailed) {
                    draftSaveFailed = true
                    _actionFailure.value = message
                }
            }
        }

        private fun composerDraft(
            target: ChatSendTarget,
            topic: String?,
            attachments: List<ChatQueuedAttachment>,
        ): ChatComposerDraft {
            val reply = _replyingTo.value
            return ChatComposerDraft(
                target = target,
                topicId = topic,
                text = _composerText.value,
                attachments = attachments.map { ChatOutboxAttachment(it.id, it.filename, it.mimeType, requireNotNull(it.bytes).size) },
                replyMessageId = reply?.messageId,
                replyName = reply?.senderName,
                replyText = reply?.text,
                replyRoomId = reply?.roomId,
                editingMessageId = _editingMessageId.value,
            )
        }

        private fun restoreComposerDraft() {
            val target = sendTarget() ?: return
            val topic = _selectedTopicId.value
            val scope = target to topic
            if (draftScope == scope) return
            draftScope = scope
            draftSaveFailed = false
            draftReady = false
            val revision = composerRevision
            draftLoadRevision = revision
            draftLoadJob?.cancel()
            draftLoadJob =
                viewModelScope.launch {
                    val saved = outbox?.loadDraft(target, topic)
                    if (sendTarget() != target || _selectedTopicId.value != topic) return@launch
                    draftReady = true
                    if (composerRevision != revision || saved == null) return@launch
                    val (draft, files) = saved
                    _composerText.value = draft.text
                    _queuedAttachments.value =
                        draft.attachments.zip(files).map { (attachment, file) ->
                            val kind =
                                if (attachment.mimeType.startsWith("image/")) {
                                    ChatQueuedAttachmentKind.Image
                                } else {
                                    ChatQueuedAttachmentKind.Document
                                }
                            ChatQueuedAttachment(
                                attachment.id,
                                kind,
                                attachment.filename,
                                attachment.mimeType,
                                file.bytes,
                            )
                        }
                    _replyingTo.value =
                        draft.replyMessageId?.let {
                            ChatReplyPreview(it, draft.replyName.orEmpty(), draft.replyText.orEmpty(), draft.replyRoomId)
                        }
                    _editingMessageId.value = draft.editingMessageId
                    draft.replyRoomId?.let(::rememberReplyRoom)
                }
        }

        // MARK: - Fetch

        private data class HistoryReadContext(
            val generation: Long,
            val mode: ChatThreadMode,
            val user: String?,
            val topicId: String?,
        )

        private fun historyContext() = HistoryReadContext(historyGeneration, mode, currentUserId, _selectedTopicId.value)

        /**
         * [quiet]: refetch the newest page under the messages on screen instead of clearing them first. The page
         * replaces what it covers; older pages the reader loaded and rows newer than the page (a send that landed
         * meanwhile) stay. A failed quiet read keeps the thread as it is.
         */
        private fun fetch(
            initial: Boolean,
            before: String? = null,
            quiet: Boolean = false,
            force: Boolean = false,
        ) {
            val context = historyContext()
            val requestKey = context to before
            if (!historyReadsInFlight.add(requestKey)) return
            _olderPageFailed.value = false
            if (initial || context != historyCopyContext) followHistoryCopy(context)
            val copied = initial && !quiet && contextMessageId == null && showHistoryCopy()
            val keepMessages = quiet || copied || pendingByClientId.isNotEmpty()
            viewModelScope.launch {
                try {
                    if (initial && !keepMessages) {
                        _state.value = ChatConversationUiState.Loading
                        messages = mutableListOf()
                        // Pending / failed optimistic rows survive refetches —
                        // socket fallbacks refetch the thread, and eating an
                        // in-flight or failed send here would lose the message
                        // and its retry CTA. Confirmed rows are retired below by
                        // `client_message_id` match.
                        oldestCursor = null
                        hasMore = false
                    }
                    if (mode is ChatThreadMode.Ai) {
                        // The assistant's transcript lives in this view model; a quiet read leaves it alone.
                        if (!keepMessages) _state.value = ChatConversationUiState.Empty
                        return@launch
                    }
                    val response = readThreadPage(context, before, force)
                    // The topic changed while this page was in flight (the opening topic
                    // resolves alongside the first fetch); the fetch for it owns the thread.
                    if (context != historyContext()) return@launch
                    if (contextMessageId != null && response is NetworkResult.Failure && response.error == NetworkError.NotFound) {
                        returnToLatestMessages()
                        return@launch
                    }
                    publishHistoryPage(response, keepMessages, initial, firstPage = before == null)
                    refreshComposerAvailability(context, before, response)
                    recoverRetainedHistory(response, initial, keepMessages)
                } finally {
                    historyReadsInFlight.remove(requestKey)
                }
            }
        }

        private fun recoverRetainedHistory(
            response: NetworkResult<ChatMessagesResponse>,
            initial: Boolean,
            retained: Boolean,
        ) {
            if (initial && retained && response is NetworkResult.Success) catchUpMessages()
        }

        /** A departed member can retain history, including delta updates, without permission to send. */
        private suspend fun refreshComposerAvailability(
            context: HistoryReadContext,
            before: String?,
            response: NetworkResult<ChatMessagesResponse>,
        ) {
            if (before != null || response !is NetworkResult.Success) return
            refreshComposerNote(context, response.data)
        }

        /**
         * The line in place of the composer after a first page. A room's waits for the room read, which decides with the
         * page: setting the page's refusal first would open a closed composer for a moment.
         */
        private suspend fun refreshComposerNote(
            context: HistoryReadContext,
            page: ChatMessagesResponse?,
        ) {
            if (!refreshRoomAvailability(context) && page != null) {
                _composerClosedNote.value = page.sendRefusal?.error
                _hasBlockedThem.value = page.sendRefusal?.code == YOU_BLOCKED_THEM
            }
        }

        /** The one other person in a business's open one-to-one room, read as that business; else null. */
        private fun invoiceCustomerOf(
            target: ChatThreadMode.Room,
            room: ChatRoomDetail,
        ): ChatInvoiceCustomer? {
            val business = target.asBusinessUserId ?: return null
            if (room.isActive == false || room.type in setOf("group", "plan", "support_train")) return null
            val person =
                room.participants
                    .orEmpty()
                    .filter { !it.userId.isNullOrBlank() && it.userId != business && it.isActive != false && it.leftAt.isNullOrEmpty() }
                    .singleOrNull() ?: return null
            val name = person.user?.displayName?.takeIf { it.isNotBlank() } ?: _counterparty.value.displayName
            return ChatInvoiceCustomer(userId = person.userId.orEmpty(), name = name)
        }

        /**
         * Kept messages name their people as they were read then. A room's people are read anew each time it opens or catches up:
         * their names, as this reader may read them now, go before the kept ones (the website's `namedAsNow`).
         */
        private fun nameRoomPeople(room: ChatRoomDetail) {
            if (nameSenders(room.participants.orEmpty().associate { it.userId to it.user?.displayName })) rebuild()
        }

        /** Puts these names (by user id) on the messages of those people. Whether any changed. */
        private fun nameSenders(names: Map<String?, String?>): Boolean {
            var renamed = false
            messages.forEachIndexed { index, message ->
                val sender = message.sender ?: return@forEachIndexed
                val name = names[sender.id]?.trim()?.takeIf { it.isNotEmpty() && it != sender.displayLabel } ?: return@forEachIndexed
                messages[index] = message.copy(sender = sender.copy(displayName = name))
                renamed = true
            }
            return renamed
        }

        /**
         * The same for a chat with one person, by the name the header has. Only between a person's longer and shorter name
         * ("Lena Hart", "Lena H."): a header can also hold a placeholder.
         */
        private fun nameThePersonAsInTheHeader() {
            val otherUserId = (mode as? ChatThreadMode.Person)?.otherUserId ?: return
            val name = (_counterparty.value as? ChatCounterparty.Person)?.displayName ?: return
            val kept = messages.lastOrNull { it.sender?.id == otherUserId }?.sender?.displayLabel ?: return
            if (kept.substringBefore(' ') == name.substringBefore(' ')) nameSenders(mapOf(otherUserId to name))
        }

        /** False when there's no room to read or it couldn't be read; the page's own refusal then stands. */
        private suspend fun refreshRoomAvailability(context: HistoryReadContext): Boolean {
            val target = context.mode as? ChatThreadMode.Room ?: return false
            val result = repo.room(target.id, target.asBusinessUserId)
            if (context != historyContext()) return true
            if (result !is NetworkResult.Success) return false
            val room = result.data.room
            _invoiceCustomer.value = invoiceCustomerOf(target, room)
            nameRoomPeople(room)
            _group.value = room.takeIf { it.group != null && target.asBusinessUserId == null }
            val membership = room.participants?.firstOrNull { it.userId == messageIdentityId }
            val refusal =
                when {
                    // A Plan's chat has no one person to message instead; the server says only that it closed.
                    room.isActive == false && room.type == "plan" -> ChatSendRefusal("This chat has closed.", "ROOM_CLOSED")
                    room.isActive == false && room.type == "group" ->
                        ChatSendRefusal("This group was closed. You can still read earlier messages.", "ROOM_CLOSED")
                    room.isActive == false ->
                        ChatSendRefusal("This chat has closed. Message them directly to keep talking.", "ROOM_CLOSED")
                    // The server's own sentence for a member who left (`sendRefusal`), so the line never changes.
                    room.type == "group" && (membership?.isActive == false || !membership?.leftAt.isNullOrEmpty()) ->
                        ChatSendRefusal(
                            "You are no longer in this conversation. You can still read earlier messages.",
                            "ROOM_MEMBERSHIP_INACTIVE",
                        )
                    else -> null
                }
            // An unrelated server refusal (a draft or closed business) stands; the room decides the rest, including
            // after rejoining.
            val shown = refusal ?: historyPage?.sendRefusal?.takeUnless { it.code in setOf("ROOM_CLOSED", "ROOM_MEMBERSHIP_INACTIVE") }
            if (historyPage != null && historyPage?.sendRefusal != shown) {
                historyPage = historyPage?.copy(sendRefusal = shown)
                rebuild()
            }
            _composerClosedNote.value = shown?.error
            return true
        }

        /** A first-page read (or a new thread or topic): the copy writer follows the read's context. */
        private fun followHistoryCopy(context: HistoryReadContext) {
            if (context != historyCopyContext) {
                historyPage = null
                deletedMessageVersions.clear()
            }
            historyCopyContext = context
            updateHistoryCopy =
                when (val target = context.mode) {
                    is ChatThreadMode.Room -> repo.roomHistoryUpdater(target.id, target.asBusinessUserId)
                    is ChatThreadMode.Person -> repo.conversationHistoryUpdater(target.otherUserId, context.topicId)
                    ChatThreadMode.Ai -> null
                }
        }

        private fun publishHistoryPage(
            response: NetworkResult<ChatMessagesResponse>,
            keepMessages: Boolean,
            initial: Boolean,
            firstPage: Boolean,
        ) {
            when (response) {
                is NetworkResult.Success -> {
                    historyRefusal = null
                    if (firstPage && contextMessageId == null) {
                        val anchor = historyPage?.syncCursors.orEmpty().takeIf { keepMessages && it.isNotEmpty() }
                        historyPage = response.data.copy(syncCursors = anchor ?: response.data.syncCursors)
                    }
                    if (firstPage && contextMessageId != null) contextHasNewer = response.data.hasMoreAfter
                    val keptOlder = placePage(response.data.messages, keepMessages)
                    retireConfirmedSends(response.data.messages)
                    refreshUnknownTopics(response.data.messages)
                    updateActiveRooms(response.data)
                    // Older pages kept under a quiet read keep their own cursor.
                    if (!keptOlder) {
                        hasMore = response.data.hasMore ?: false
                        oldestCursor =
                            response.data.nextCursor
                                ?: paginationCursor(messages.firstOrNull())
                    }
                    resolveLatestScroll(firstPage)
                    rebuild()
                    joinActiveRoomsIfPossible()
                    scheduleMarkRead()
                    if (initial) prefetchDirectRoomIfNeeded()
                }
                is NetworkResult.Failure -> {
                    if (historyAccessEnded(response.error)) {
                        refuseHistory(response.error)
                    } else if (initial && !keepMessages && pendingByClientId.isEmpty()) {
                        _state.value = ChatConversationUiState.Error(response.error.message)
                    } else {
                        _olderPageFailed.value = !firstPage
                        Timber.w("chat refresh or pagination failed: ${response.error.message}")
                    }
                }
            }
        }

        private fun refuseHistory(error: NetworkError) {
            _olderPageFailed.value = false
            // A plain line in place of the composer (the web's words); the error panel keeps the server's answer.
            _composerClosedNote.value =
                when (error) {
                    NetworkError.NotFound -> "This conversation isn't available."
                    NetworkError.Unauthorized -> error.message
                    else -> "You don't have access to this conversation."
                }
            historyGeneration++
            historyRefusal = error.message
            historyPage = null
            messages.clear()
            activeRoomIds = emptySet()
            directRoomDeferred?.cancel()
            directRoomDeferred = null
            directRoomId = null
            teardown()
            _state.value = ChatConversationUiState.Error(error.message)
        }

        private fun resolveLatestScroll(firstPage: Boolean) {
            if (!firstPage || !scrollToLatestOnLoad) return
            scrollToLatestOnLoad = false
            viewingLatest = true
            visibleTimelineAnchor = null
            scrollToMessageId = messages.lastOrNull()?.id
            didResolveScrollTarget = false
        }

        /** The newest hundred server messages, restored from the account-scoped encrypted recent-history cache. */
        private fun showHistoryCopy(): Boolean {
            val copy =
                when (val target = mode) {
                    is ChatThreadMode.Room -> repo.roomMessagesCopy(target.id, target.asBusinessUserId)
                    is ChatThreadMode.Person -> repo.conversationMessagesCopy(target.otherUserId, _selectedTopicId.value)
                    ChatThreadMode.Ai -> null
                } ?: return false
            historyPage = copy
            deletedMessageVersions.putAll(copy.deletedMessageVersions)
            messages = copy.messages.filter(::canMerge).toMutableList()
            _composerClosedNote.value = copy.sendRefusal?.error
            _hasBlockedThem.value = copy.sendRefusal?.code == YOU_BLOCKED_THEM
            hasMore = copy.hasMore ?: false
            oldestCursor = copy.nextCursor ?: paginationCursor(messages.firstOrNull())
            updateActiveRooms(copy)
            nameThePersonAsInTheHeader()
            rebuild()
            return true
        }

        /** Puts a fetched [page] into [messages]; true when a quiet read kept older pages (they keep their cursor). */
        private fun placePage(
            page: List<ChatMessageDto>,
            quiet: Boolean,
        ): Boolean {
            if (quiet) return mergeNewestPage(page)
            page.filter(::canMerge).forEach { incoming ->
                val index = messages.indexOfFirst { it.id == incoming.id }
                if (index >= 0) messages[index] = keepingWriter(incoming, messages[index]) else messages.add(incoming)
            }
            messages.sortWith(messageOrder)
            return false
        }

        /**
         * Quiet refetch: the newest [page] replaces the rows it covers, so edits and deletions inside it show;
         * rows older than the page (pages the reader loaded) and newer than it (a send that landed while the page
         * was in flight) stay. Returns true when older rows were kept.
         */
        private fun mergeNewestPage(page: List<ChatMessageDto>): Boolean {
            val pageIds = page.mapTo(HashSet()) { it.id }
            val oldest = page.minWithOrNull(messageOrder)
            val newest = page.maxWithOrNull(messageOrder)
            val older = messages.filter { it.id !in pageIds && oldest != null && messageOrder.compare(it, oldest) < 0 }
            val newer = messages.filter { it.id !in pageIds && newest != null && messageOrder.compare(it, newest) > 0 }
            val existing = messages.associateBy { it.id }
            val fresh = page.filter(::canMerge).map { incoming -> existing[incoming.id]?.let { keepingWriter(incoming, it) } ?: incoming }
            messages = (older + fresh + newer).filter(::canMerge).sortedWith(messageOrder).toMutableList()
            return older.isNotEmpty()
        }

        /**
         * Resolve the room to send into. Room threads use their fixed id.
         * Ordinary person messages send to the pair's direct room — found or
         * created via `POST /api/chat/direct` and cached — never to a
         * shared gig/group room surfaced by the aggregated fetch, which
         * would misfile plain DMs and trip gig pre-bid send limits.
         */
        private suspend fun ensureRoomId(): String? =
            when (val target = mode) {
                is ChatThreadMode.Room -> target.id
                is ChatThreadMode.Person -> directRoomId ?: resolveDirectRoom(target.otherUserId)
                ChatThreadMode.Ai -> null
            }

        private suspend fun resolveDirectRoom(otherUserId: String): String? {
            val generation = historyGeneration
            val userId = currentUserId
            val deferred =
                directRoomDeferred ?: viewModelScope.async {
                    when (val result = repo.createDirectChat(otherUserId)) {
                        is NetworkResult.Success -> result.data.roomId
                        is NetworkResult.Failure -> {
                            Timber.w("create direct chat failed: ${result.error.message}")
                            directRoomFailure = result.error
                            null
                        }
                    }
                }.also { directRoomDeferred = it }
            val roomId = deferred.await()
            if (generation != historyGeneration || userId != currentUserId || historyRefusal != null) return null
            if (directRoomDeferred === deferred) directRoomDeferred = null
            if (roomId in retiredRoomIds) return null
            if (roomId != null && directRoomId == null) {
                directRoomId = roomId
                // Join the freshly resolved room so the socket delivers
                // `message:new` for replies that land in it.
                if (!activeRoomIds.contains(roomId)) {
                    activeRoomIds = activeRoomIds + roomId
                    publishViewedRooms()
                    joinActiveRoomsIfPossible()
                }
            }
            return roomId
        }

        /**
         * Best-known room id for the optimistic row (cosmetic only — the
         * authoritative id is resolved by [ensureRoomId] at send time).
         */
        private fun knownRoomIdHint(): String =
            when (val target = mode) {
                is ChatThreadMode.Room -> target.id
                is ChatThreadMode.Person -> directRoomId ?: ""
                ChatThreadMode.Ai -> ""
            }

        /**
         * Resolve the person thread's direct room in the background so the
         * first send doesn't pay the find-or-create round trip. Only runs
         * when history exists — opening an empty thread must not create
         * rooms for conversations that never start.
         */
        private fun prefetchDirectRoomIfNeeded() {
            if (mode !is ChatThreadMode.Person) return
            if (directRoomId != null || messages.isEmpty()) return
            viewModelScope.launch { ensureRoomId() }
        }

        private fun loadTopicsIfNeeded() {
            val target = mode as? ChatThreadMode.Person ?: return
            restoreTopicsCopy(target.otherUserId)
            if (topicsJob?.isActive == true) {
                topicsRefreshRequested = true
                return
            }
            val context = historyContext()
            topicsJob =
                viewModelScope.launch {
                    try {
                        val pendingInitial = initialTopic
                        if (pendingInitial != null && _selectedTopicId.value == null) {
                            when (
                                val result =
                                    repo.findOrCreateTopic(
                                        target.otherUserId,
                                        FindOrCreateTopicBody(
                                            topicType = pendingInitial.topicType,
                                            topicRefId = pendingInitial.topicRefId,
                                            title = pendingInitial.title,
                                        ),
                                    )
                            ) {
                                is NetworkResult.Success -> {
                                    if (context != historyContext()) return@launch
                                    historyGeneration++
                                    persistComposerDraft()
                                    _selectedTopicId.value = result.data.topic.id
                                    _composerText.value = ""
                                    _queuedAttachments.value = emptyList()
                                    _replyingTo.value = null
                                    _editingMessageId.value = null
                                    draftScope = null
                                    restoreComposerDraft()
                                    // The first fetch may already have left unfiltered.
                                    fetch(initial = true)
                                }
                                is NetworkResult.Failure -> Timber.w("find/create topic failed: ${result.error.message}")
                            }
                            if (context.mode != mode || context.user != currentUserId) return@launch
                            initialTopic = null
                        }
                        val topicsContext = historyContext()
                        when (val result = repo.conversationTopics(target.otherUserId)) {
                            is NetworkResult.Success -> {
                                if (topicsContext != historyContext()) return@launch
                                _topics.value = topicRows(result.data.topics)
                                // Topic dividers are labeled from this list; relabel a card
                                // shared into a new topic (it read "General" until then).
                                if (messages.isNotEmpty()) rebuild()
                            }
                            is NetworkResult.Failure -> {
                                if (topicsContext == historyContext() && historyAccessEnded(result.error)) _topics.value = emptyList()
                                Timber.w("load topics failed: ${result.error.message}")
                            }
                        }
                    } finally {
                        finishTopicsRefresh(context, coroutineContext[Job])
                    }
                }
        }

        private fun restoreTopicsCopy(otherUserId: String) {
            if (_topics.value.isEmpty()) {
                repo.conversationTopicsCopy(otherUserId)?.let { _topics.value = topicRows(it.topics) }
            }
        }

        private fun finishTopicsRefresh(
            context: HistoryReadContext,
            job: Job?,
        ) {
            if (topicsJob !== job) return
            topicsJob = null
            if (topicsRefreshRequested && context.mode == mode && context.user == currentUserId) {
                topicsRefreshRequested = false
                loadTopicsIfNeeded()
            }
        }

        private fun topicRows(topics: List<ChatTopic>): List<ChatConversationTopic> =
            topics.mapNotNull { topic ->
                val id = topic.id ?: return@mapNotNull null
                ChatConversationTopic(id, topic.topicType ?: "general", topic.title ?: "Topic", topic.status)
            }

        private fun refreshUnknownTopics(rows: List<ChatMessageDto>) {
            if (rows.any { row -> row.topicId != null && _topics.value.none { it.id == row.topicId } }) loadTopicsIfNeeded()
        }

        private fun updateActiveRooms(response: ChatMessagesResponse) {
            activeRoomIds =
                buildSet {
                    response.roomIds?.forEach(::add)
                    response.messages.forEach { add(it.roomId) }
                    (mode as? ChatThreadMode.Room)?.id?.let(::add)
                    directRoomId?.let(::add)
                } - retiredRoomIds
            publishViewedRooms()
        }

        /**
         * Tell the push layer which rooms are on screen so an incoming
         * `chat_message` FCM for one of them is suppressed while the user
         * is reading it ([ActiveChatThread]).
         */
        private fun publishViewedRooms() {
            if (isForeground) activeChatThread.viewedRoomIds = activeRoomIds
        }

        // MARK: - Realtime

        private suspend fun observeCanonicalChanges() {
            socket.eventsOf("sync:changed")
                .filter { payload ->
                    val topics = payload.optJSONArray("topics") ?: return@filter false
                    (0 until topics.length()).any { index ->
                        when (val thread = mode) {
                            is ChatThreadMode.Room -> topics.optString(index) == "chat:${thread.id.lowercase()}"
                            is ChatThreadMode.Person -> topics.optString(index) == "chats"
                            is ChatThreadMode.Ai -> false
                        }
                    }
                }
                .collectLatest {
                    // Unrelated account changes must not cancel a pending room refresh.
                    // Membership changes and DB-only edits have no message event.
                    if (isForeground) {
                        // A busy group's messages arrive as their own events. Reading it again for each would be one
                        // read per message on up to 200 phones, so it waits until the group is quiet.
                        delay(if (groupJustSpoke()) GROUP_QUIET_MS else CHANGE_SETTLES_MS)
                        if (isForeground) catchUpMessages()
                    }
                }
        }

        private fun groupJustSpoke(): Boolean = _group.value != null && nowMs() - groupHeardAt < GROUP_ECHO_MS

        /** The group's page changed it, or a line says someone did ("added Priya", a new name): its details are read again. */
        fun refreshGroup() {
            viewModelScope.launch { refreshRoomAvailability(historyContext()) }
        }

        private fun subscribeToSockets() {
            if (connectionJob == null) {
                connectionJob =
                    viewModelScope.launch {
                        var connectedBefore = false
                        socket.connectionState.collect { state ->
                            if (state == SocketManager.ConnectionState.Connected) {
                                if (connectedBefore || messages.isNotEmpty()) catchUpMessages()
                                connectedBefore = true
                                stopFallbackPolling()
                                resetRoomSubscriptions()
                                joinActiveRoomsIfPossible()
                            } else {
                                clearTransientPresence()
                                resetRoomSubscriptions()
                                startFallbackPollingIfNeeded()
                            }
                        }
                    }
            }
            if (messageJob == null) {
                messageJob =
                    viewModelScope.launch {
                        launch { socket.eventsOf("message:new").collect { handleIncoming(it) } }
                        launch { observeCanonicalChanges() }
                    }
            }
            if (updateJob == null) {
                updateJob =
                    viewModelScope.launch {
                        socket.eventsOf("message:edited").collect { handleUpdate(it) }
                    }
            }
            if (deleteJob == null) {
                deleteJob =
                    viewModelScope.launch {
                        socket.eventsOf("message:deleted").collect { handleDelete(it) }
                    }
            }
            if (readReceiptJob == null) {
                readReceiptJob =
                    viewModelScope.launch {
                        socket.eventsOf("messages:read").collect { handleReadReceipt(it) }
                    }
            }
            if (topicReadReceiptJob == null) {
                topicReadReceiptJob =
                    viewModelScope.launch {
                        socket.eventsOf("messages:topic_read").collect { handleTopicReadReceipt(it) }
                    }
            }
            if (reactJob == null) {
                reactJob =
                    viewModelScope.launch {
                        socket.eventsOf("message:reaction_updated").collect { handleReaction(it) }
                    }
            }
            // Typing indicator — backend/socket/chatSocketio.js:345-397
            // broadcasts `typing:user` / `typing:stopped` to joined rooms.
            if (typingUserJob == null) {
                typingUserJob =
                    viewModelScope.launch {
                        socket.eventsOf("typing:user").collect { handleTypingUser(it) }
                    }
            }
            if (typingStoppedJob == null) {
                typingStoppedJob =
                    viewModelScope.launch {
                        socket.eventsOf("typing:stopped").collect { handleTypingStopped(it) }
                    }
            }
            // Live presence — backend/socket/chatSocketio.js:240 + :646
            // broadcast `user:online` / `user:offline` with `{ userId }`.
            if (presenceOnlineJob == null) {
                presenceOnlineJob =
                    viewModelScope.launch {
                        socket.eventsOf("user:online").collect { handlePresence(it, online = true) }
                    }
            }
            if (presenceOfflineJob == null) {
                presenceOfflineJob =
                    viewModelScope.launch {
                        socket.eventsOf("user:offline").collect { handlePresence(it, online = false) }
                    }
            }
            joinActiveRoomsIfPossible()
        }

        /**
         * Flip the person counterparty's online flag when the presence
         * broadcast names the thread's other user — the header dot /
         * "Active now" line reacts live. Person mode only; group rooms
         * carry no single presence identity.
         */
        private fun handlePresence(
            json: JSONObject,
            online: Boolean,
        ) {
            if (!isForeground || socket.connectionState.value != SocketManager.ConnectionState.Connected) return
            val target = mode as? ChatThreadMode.Person ?: return
            val userId = json.optStringValue("userId") ?: json.optStringValue("user_id") ?: return
            if (userId != target.otherUserId) return
            val roomId = json.optStringValue("roomId") ?: json.optStringValue("room_id")
            if (roomId != null && roomId !in activeRoomIds) return
            val person = _counterparty.value as? ChatCounterparty.Person ?: return
            if (person.online == online) return
            _counterparty.value = person.copy(online = online)
        }

        /** A lost connection is unknown presence; keep the normal verified/locality subtitle without an online dot. */
        private fun clearTransientPresence() {
            val person = _counterparty.value as? ChatCounterparty.Person
            if (person?.online == true) _counterparty.value = person.copy(online = false)
            typingClearJob?.cancel()
            typingClearJob = null
            _isCounterpartyTyping.value = false
        }

        /** Keep a visible conversation responsive when HTTP works but realtime is unavailable. */
        private fun startFallbackPollingIfNeeded() {
            if (fallbackPollJob != null || mode is ChatThreadMode.Ai || !isForeground) return
            fallbackPollJob =
                viewModelScope.launch(Dispatchers.Default) {
                    var interval = SOCKET_FALLBACK_INITIAL_MS
                    while (socket.connectionState.value != SocketManager.ConnectionState.Connected) {
                        // The opening history read already covers now; do not race it with an immediate duplicate.
                        delay(interval)
                        withContext(Dispatchers.Main.immediate) {
                            if (_state.value is ChatConversationUiState.Loaded || _state.value is ChatConversationUiState.Empty) {
                                catchUpMessages()
                            }
                        }
                        interval = (interval * 2).coerceAtMost(SOCKET_FALLBACK_POLL_MS)
                    }
                }
        }

        private fun stopFallbackPolling() {
            fallbackPollJob?.cancel()
            fallbackPollJob = null
        }

        /**
         * Person threads join EVERY shared room (the aggregated fetch's
         * `roomIds` includes gig/group rooms with extra members), so a
         * room match alone would let a third member's typing light the
         * 1:1 indicator. Person mode additionally requires the event to
         * come from the thread's counterparty; room mode keeps room-match.
         */
        private fun typingEventMatchesThread(
            roomId: String,
            userId: String,
        ): Boolean {
            if (!activeRoomIds.contains(roomId) || userId == currentUserId) return false
            val person = mode as? ChatThreadMode.Person ?: return true
            return userId == person.otherUserId
        }

        private fun handleTypingUser(json: JSONObject) {
            val roomId = json.optStringValue("room_id") ?: json.optStringValue("roomId") ?: return
            val userId = json.optStringValue("user_id") ?: json.optStringValue("userId") ?: return
            if (!typingEventMatchesThread(roomId, userId)) return
            _isCounterpartyTyping.value = true
            // Auto-clear in case the counterparty's `typing:stop` is lost —
            // the backend's ChatTyping rows expire after 10s; 5s keeps the
            // indicator snappy.
            typingClearJob?.cancel()
            typingClearJob =
                viewModelScope.launch {
                    delay(TYPING_AUTO_CLEAR_MS)
                    _isCounterpartyTyping.value = false
                }
        }

        private fun handleTypingStopped(json: JSONObject) {
            val roomId = json.optStringValue("room_id") ?: json.optStringValue("roomId") ?: return
            val userId = json.optStringValue("user_id") ?: json.optStringValue("userId") ?: return
            if (!typingEventMatchesThread(roomId, userId)) return
            typingClearJob?.cancel()
            typingClearJob = null
            _isCounterpartyTyping.value = false
        }

        /**
         * Whether the change log can catch the window up. A Moment ending, being deleted or a block changes no message,
         * so the log never brings it: while a held quote still reads as running, the window is read again instead and
         * each message takes the server's `moment` (Moments contract "Chat"; as iPhone's #3871).
         */
        private fun changeLogCatchesUp(): Boolean = contextMessageId == null && messages.none { it.moment?.ended == false }

        private var catchUpAgain = false
        private var catchUpFailures = 0

        /**
         * Re-read every loaded page after reconnect. New-message-only backfill cannot repair a missed edit,
         * reaction or deletion, and a fixed newest-page window can leave a gap after a busy disconnection.
         * Apply once at the end so the reader keeps the same timeline and scroll anchor during recovery.
         */
        private fun catchUpMessages() {
            if (mode is ChatThreadMode.Ai) return
            if (catchUpJob?.isActive == true) {
                // Asked again while one is on its way: what this request is about may be newer than that answer.
                catchUpAgain = true
                return
            }
            catchUpAgain = false
            val context = historyContext()
            val oldest = messages.minWithOrNull(messageOrder)
            changedDuringCatchUp.clear()
            val viaChangeLog = changeLogCatchesUp()
            catchUpJob =
                viewModelScope.launch {
                    if (viaChangeLog && recoverChanges(context)) return@launch
                    var before: String? = null
                    val authoritative = LinkedHashMap<String, ChatMessageDto>()
                    var firstPage: ChatMessagesResponse? = null
                    do {
                        val result = readHistoryPage(context, before)
                        if (context != historyContext()) return@launch
                        when (result) {
                            is NetworkResult.Success -> {
                                val page = result.data
                                if (firstPage == null) firstPage = page
                                page.messages.forEach { authoritative[it.id] = it }
                                before = nextCatchUpCursor(page, before, oldest)
                                if (before == null) applyCaughtUpHistory(authoritative.values, oldest, page)
                            }
                            is NetworkResult.Failure -> {
                                catchUpRefused(result.error)
                                return@launch
                            }
                        }
                    } while (before != null)
                    firstPage?.let { page ->
                        if (contextMessageId == null) historyPage = page else contextHasNewer = page.hasMoreAfter
                        updateActiveRooms(page)
                    }
                    retireConfirmedSends(authoritative.values.toList())
                    rebuild()
                    refreshComposerNote(context, firstPage)
                    joinActiveRoomsIfPossible()
                    scheduleMarkRead()
                }.also { job ->
                    job.invokeOnCompletion { cause -> if (cause == null) viewModelScope.launch { afterCatchUp(context) } }
                }
        }

        private fun catchUpRefused(error: NetworkError) {
            if (contextMessageId != null && error == NetworkError.NotFound) {
                returnToLatestMessages()
            } else if (historyAccessEnded(error)) {
                refuseHistory(error)
            }
        }

        /** Runs the catch-up asked for meanwhile, or tries one that failed again, a little later each time. */
        private suspend fun afterCatchUp(context: HistoryReadContext) {
            if (catchUpFailures > 0 && !catchUpAgain) {
                delay((CATCH_UP_RETRY_MS shl (catchUpFailures - 1).coerceAtMost(MAX_CATCH_UP_BACKOFF)))
                catchUpAgain = true
            }
            if (!catchUpAgain || catchUpJob?.isActive == true) return
            if (isForeground && context == historyContext()) catchUpMessages()
        }

        /**
         * A block made since this chat was last read shows its sentence, and one that ended gives the message box back.
         * Nothing changes when the server couldn't tell.
         */
        private fun takeBlock(block: ChatBlock?) {
            val refusal = block?.refusal
            if (block == null || (refusal == null && !_hasBlockedThem.value)) return
            historyPage = historyPage?.copy(sendRefusal = refusal)
            _composerClosedNote.value = refusal?.error
            _hasBlockedThem.value = refusal != null
        }

        /** Apply a complete, fixed server revision window before advancing the durable recovery anchor. */
        @Suppress("ReturnCount") // Scope changes, access refusal and server reset each end this recovery attempt.
        private suspend fun recoverChanges(context: HistoryReadContext): Boolean {
            val receiptVersion = receiptRevision
            var cursor = historyPage?.syncCursors.orEmpty()
            if (cursor.isEmpty()) return false
            var until: Map<String, Long>? = null
            val changes = linkedMapOf<String, ChatMessageDto>()
            val receipts = linkedMapOf<String, ChatReadReceipt>()
            val messageReceipts = linkedMapOf<String, ChatMessageReadReceipt>()
            val retireAccess = repo.historyAccessRetirer()
            val removedRooms = retiredRoomIds.toMutableSet()
            var pages = 0
            while (pages++ < MAX_CHANGE_PAGES) {
                val result = readChanges(context, cursor, until)
                if (context != historyContext()) return true
                if (result is NetworkResult.Failure) {
                    if (historyAccessEnded(result.error)) refuseHistory(result.error) else catchUpFailures++
                    return true
                }
                catchUpFailures = 0
                val page = (result as NetworkResult.Success).data
                val newlyRemoved = page.removedRoomIds.toSet() - removedRooms
                if (newlyRemoved.isNotEmpty()) {
                    // Block delayed/topic-switch projections before suspending for durable retirement.
                    removedRooms.addAll(newlyRemoved)
                    retireRemovedRooms(newlyRemoved)
                    retireAccess(newlyRemoved)
                    if (context != historyContext()) return true
                }
                if (page.resetRequired) return false
                collectChanges(page, changes, receipts)
                page.messageReadReceipts.orEmpty().forEach { receipt ->
                    messageReceipts[receipt.messageId] = receipt
                }
                changes.entries.removeAll { it.value.roomId in retiredRoomIds }
                receipts.entries.removeAll { it.value.roomId in retiredRoomIds }
                if (!page.hasMore) {
                    val admitted =
                        page.copy(
                            roomIds = page.roomIds.filterNot { it in retiredRoomIds },
                            syncCursors = page.syncCursors.filterKeys { it !in retiredRoomIds },
                            removedRoomIds = (page.removedRoomIds + removedRooms).distinct(),
                        )
                    applyChanges(admitted, changes.values, receipts.values, messageReceipts.values, receiptVersion == receiptRevision)
                    takeBlock(page.block)
                    refreshRoomAvailability(context)
                    return true
                }
                if (page.syncCursors == cursor) return false
                cursor = page.syncCursors
                until = until ?: page.untilCursors
            }
            // A very old anchor can cost more than the loaded window. Reconcile that bounded window instead.
            return false
        }

        private suspend fun readChanges(
            context: HistoryReadContext,
            cursor: Map<String, Long>,
            until: Map<String, Long>?,
        ): NetworkResult<ChatChangesResponse> {
            val receiptIds =
                messages.asSequence().filter { it.userId == messageIdentityId && canMerge(it) }
                    .map { it.id }.filterNot { it.startsWith("client_") }.take(MAX_TIMELINE_MESSAGES).toList().takeIf { it.isNotEmpty() }
            return when (val target = context.mode) {
                is ChatThreadMode.Room -> repo.roomChanges(target.id, cursor, until, target.asBusinessUserId, receiptIds)
                is ChatThreadMode.Person -> repo.conversationChanges(target.otherUserId, cursor, until, receiptIds)
                ChatThreadMode.Ai -> NetworkResult.Success(ChatChangesResponse())
            }
        }

        /** Access loss is applied immediately; ordinary edits and cursor advancement still wait for complete recovery. */
        private fun retireRemovedRooms(roomIds: Set<String>) {
            retiredRoomIds.addAll(roomIds)
            messages.removeAll { it.roomId in roomIds }
            activeRoomIds = activeRoomIds - roomIds
            historyPage =
                historyPage?.copy(
                    messages = historyPage?.messages.orEmpty().filterNot { it.roomId in roomIds },
                    roomIds = activeRoomIds.toList(),
                    syncCursors = historyPage?.syncCursors.orEmpty().filterKeys { it !in roomIds },
                )
            visibleReadThroughByRoom.keys.removeAll(roomIds)
            acknowledgedReadByRoom.keys.removeAll(roomIds)
            replyRoomDetails.keys.removeAll(roomIds)
            if (directRoomId in roomIds) directRoomId = null
            publishViewedRooms()
            joinActiveRoomsIfPossible()
            rebuild()
        }

        private fun collectChanges(
            page: ChatChangesResponse,
            changes: MutableMap<String, ChatMessageDto>,
            receipts: MutableMap<String, ChatReadReceipt>,
        ) {
            page.messages.forEach { row ->
                if ((row.syncVersion ?: 0) >= (changes[row.id]?.syncVersion ?: 0)) changes[row.id] = row
            }
            page.readReceipts.forEach { receipts["${it.roomId}:${it.userId}"] = it }
        }

        private fun applyChanges(
            page: ChatChangesResponse,
            changes: Collection<ChatMessageDto>,
            receipts: Collection<ChatReadReceipt>,
            messageReceipts: Collection<ChatMessageReadReceipt>,
            clearCanonicalNull: Boolean,
        ) {
            val oldest = messages.minWithOrNull(messageOrder)
            val merged = messages.associateBy { it.id }.toMutableMap()
            changes.forEach { row ->
                if (row.deleted || row.deletedAt != null) {
                    rememberDeletion(row.id, row.syncVersion)
                } else if (belongsInRecoveredWindow(row, merged, oldest)) {
                    merged[row.id] = merged[row.id]?.let { keepingWriter(row, it) } ?: row
                    changedDuringCatchUp.add(row.id)
                }
            }
            messages =
                merged.values.filter { it.roomId !in page.removedRoomIds && canMerge(it) }
                    .sortedWith(messageOrder).toMutableList()
            historyPage = (historyPage ?: ChatMessagesResponse(emptyList())).copy(syncCursors = page.syncCursors, roomIds = page.roomIds)
            activeRoomIds = page.roomIds.toSet()
            retireConfirmedSends(changes.filterNot { it.deleted })
            refreshUnknownTopics(changes.filterNot { it.deleted })
            receipts.forEach(::applyReadReceipt)
            applyMessageReadReceipts(messageReceipts, clearCanonicalNull)
            rebuild()
            publishViewedRooms()
            joinActiveRoomsIfPossible()
            scheduleMarkRead()
        }

        private fun belongsInRecoveredWindow(
            row: ChatMessageDto,
            held: Map<String, ChatMessageDto>,
            oldest: ChatMessageDto?,
        ): Boolean {
            if (!matchesTopicFilter(row) || !canMerge(row)) return false
            return row.id in held || oldest == null || messageOrder.compare(row, oldest) >= 0
        }

        private fun rememberDeletion(
            id: String,
            version: Long? = null,
        ) {
            val known = messages.firstOrNull { it.id == id }?.syncVersion ?: 0
            if (version != null && version < known) return
            deletedMessageVersions[id] = maxOf(deletedMessageVersions[id] ?: 0, version ?: (known + 1))
            while (deletedMessageVersions.size > MAX_TOMBSTONES) deletedMessageVersions.remove(deletedMessageVersions.keys.first())
            messages.removeAll { it.id == id }
            changedDuringCatchUp.add(id)
        }

        private fun canMerge(message: ChatMessageDto): Boolean =
            message.roomId !in retiredRoomIds && message.createdAt.isNotBlank() && !message.deleted &&
                message.deletedAt == null && message.id !in deletedMessageVersions

        private suspend fun readHistoryPage(
            context: HistoryReadContext,
            before: String?,
        ): NetworkResult<ChatMessagesResponse> = readThreadPage(context, before, force = true)

        private suspend fun readThreadPage(
            context: HistoryReadContext,
            before: String?,
            force: Boolean,
        ): NetworkResult<ChatMessagesResponse> =
            if (before == null && contextMessageId != null) {
                readMessageContext(context)
            } else {
                when (val target = context.mode) {
                    is ChatThreadMode.Room ->
                        repo.roomMessages(target.id, before = before, asBusinessUserId = target.asBusinessUserId, force = force)
                    is ChatThreadMode.Person ->
                        repo.conversationMessages(target.otherUserId, before = before, topicId = context.topicId, force = force)
                    ChatThreadMode.Ai -> NetworkResult.Success(ChatMessagesResponse(emptyList()))
                }
            }

        private suspend fun readMessageContext(context: HistoryReadContext): NetworkResult<ChatMessagesResponse> {
            val messageId = contextMessageId ?: return NetworkResult.Success(ChatMessagesResponse(emptyList()))
            return when (val target = context.mode) {
                is ChatThreadMode.Room -> repo.roomMessageContext(target.id, messageId, target.asBusinessUserId)
                is ChatThreadMode.Person -> repo.conversationMessageContext(target.otherUserId, messageId)
                ChatThreadMode.Ai -> NetworkResult.Success(ChatMessagesResponse(emptyList()))
            }
        }

        private fun belongsInContextWindow(message: ChatMessageDto): Boolean {
            if (contextMessageId == null) return true
            val oldest = messages.minWithOrNull(messageOrder) ?: return false
            val newest = messages.maxWithOrNull(messageOrder) ?: return false
            return messageOrder.compare(message, oldest) >= 0 && (!contextHasNewer || messageOrder.compare(message, newest) <= 0)
        }

        private fun nextCatchUpCursor(
            page: ChatMessagesResponse,
            before: String?,
            oldest: ChatMessageDto?,
        ): String? {
            val earliest = page.messages.minWithOrNull(messageOrder)
            if (oldest == null || earliest == null || messageOrder.compare(earliest, oldest) <= 0) return null
            return page.nextCursor.takeIf { page.hasMore == true && it != before }
        }

        private fun applyCaughtUpHistory(
            authoritative: Collection<ChatMessageDto>,
            oldest: ChatMessageDto?,
            page: ChatMessagesResponse,
        ) {
            val olderLoadedMeanwhile = messages.filter { oldest != null && messageOrder.compare(it, oldest) < 0 }
            val liveRows = messages.filter { it.id in changedDuringCatchUp }
            val held = messages.associateBy { it.id }
            val refreshed =
                authoritative.filter { it.id !in changedDuringCatchUp && canMerge(it) }
                    .map { incoming -> held[incoming.id]?.let { keepingWriter(incoming, it) } ?: incoming }
            messages = (refreshed + liveRows + olderLoadedMeanwhile).distinctBy { it.id }.sortedWith(messageOrder).toMutableList()
            if (olderLoadedMeanwhile.isEmpty()) {
                hasMore = page.hasMore == true
                oldestCursor = page.nextCursor ?: paginationCursor(messages.firstOrNull())
            }
        }

        private fun historyAccessEnded(error: NetworkError): Boolean =
            error is NetworkError.Forbidden || error == NetworkError.NotFound || error == NetworkError.Unauthorized

        private fun resetRoomSubscriptions() {
            backfillProjectionJob?.cancel()
            backfillProjectionJob = null
            // Cancelling a join that holds a gate permit resumes a queued join at once on this thread, and that join
            // removes (or, for a new context, adds) entries in this map. Cancel a detached copy.
            val joins = roomJoinJobs.values.toList()
            roomJoinJobs.clear()
            joins.forEach { it.cancel() }
            roomSubscriptionIds.forEach { (roomId, subscriptionId) -> leaveRoomSubscription(roomId, subscriptionId) }
            roomSubscriptionIds.clear()
            joinedRoomIds.clear()
            deferredRoomJoins.clear()
            joinRecoveryContext = null
        }

        private fun roomNeedsJoin(roomId: String): Boolean =
            isForeground && roomId in activeRoomIds && roomId !in joinedRoomIds &&
                deferredRoomJoins[roomId] != historyContext() && socket.connectionState.value == SocketManager.ConnectionState.Connected

        private fun joinActiveRoomsIfPossible() {
            if (!isForeground || socket.connectionState.value != SocketManager.ConnectionState.Connected) return
            pruneRoomSubscriptions()
            val pending = activeRoomIds - joinedRoomIds - roomJoinJobs.keys
            pending.filter(::roomNeedsJoin).forEach { roomId ->
                val context = historyContext()
                roomJoinJobs[roomId] =
                    viewModelScope.launch {
                        joinRoomWithRetry(roomId, context)
                        roomJoinJobs.remove(roomId)
                        if (context != historyContext()) joinActiveRoomsIfPossible()
                    }
            }
        }

        private suspend fun joinRoomWithRetry(
            roomId: String,
            context: HistoryReadContext,
        ) {
            var retryDelay = ROOM_JOIN_RETRY_INITIAL_MS
            var attempts = 0
            while (context == historyContext() && roomNeedsJoin(roomId)) {
                val subscriptionId = UUID.randomUUID().toString()
                val payload = JSONObject().put("roomId", roomId).put("subscriptionId", subscriptionId)
                val ack =
                    roomJoinGate.withPermit {
                        if (context == historyContext() && roomNeedsJoin(roomId)) {
                            socket.emitWithAck("room:join", payload, cancelEvent = "room:leave")
                        } else {
                            null
                        }
                    }
                if (context != historyContext() || !roomNeedsJoin(roomId)) {
                    leaveRoomSubscription(roomId, subscriptionId)
                    return
                }
                if (ack?.optBoolean("success") == true) {
                    joinedRoomIds.add(roomId)
                    roomSubscriptionIds[roomId] = subscriptionId
                    val backfill = withContext(Dispatchers.Default) { parseMessages(ack.optJSONArray("messages")) }
                    if (context == historyContext() && roomId in activeRoomIds) mergeBackfill(backfill)
                    return
                }
                if (joinWasRefused(ack) || ++attempts >= ROOM_JOIN_MAX_ATTEMPTS) {
                    deferRoomJoin(roomId, context)
                    return
                }
                val advised = ack?.optLong("retryAfterMs", retryDelay) ?: retryDelay
                delay(advised.coerceIn(ROOM_JOIN_RETRY_INITIAL_MS, ROOM_JOIN_RETRY_MAX_MS) + Random.nextLong(250))
                retryDelay = (retryDelay * 2).coerceAtMost(ROOM_JOIN_RETRY_MAX_MS)
            }
        }

        private fun leaveRoomSubscription(
            roomId: String,
            subscriptionId: String,
        ) {
            socket.emit("room:leave", JSONObject().put("roomId", roomId).put("subscriptionId", subscriptionId))
        }

        private fun pruneRoomSubscriptions() {
            (roomJoinJobs.keys - activeRoomIds).forEach { roomJoinJobs.remove(it)?.cancel() }
            (joinedRoomIds - activeRoomIds).forEach { roomId ->
                roomSubscriptionIds.remove(roomId)?.let { leaveRoomSubscription(roomId, it) }
                joinedRoomIds.remove(roomId)
            }
        }

        private fun joinWasRefused(ack: JSONObject?): Boolean =
            ack != null && (
                ack.has("retryable") && !ack.optBoolean("retryable") ||
                    ack.optString("error") in setOf("Access denied", "Invalid room", "Forbidden") ||
                    ack.optString("code") in setOf("FORBIDDEN", "ACCESS_DENIED", "UNAUTHORIZED")
            )

        private fun deferRoomJoin(
            roomId: String,
            context: HistoryReadContext,
        ) {
            deferredRoomJoins[roomId] = context
            _actionFailure.value = "Couldn't restore live updates. Pull to refresh."
            // A burst of refusals shares one canonical membership/history repair for this scope.
            // Manual refresh, foreground/reconnect, or a new scope permits another bounded join attempt.
            if (joinRecoveryContext == context) return
            joinRecoveryContext = context
            catchUpMessages()
        }

        /**
         * Rows carrying one of our client ids mean those sends landed server-side
         * (e.g. the POST response was lost, then a socket refetch or backfill ran).
         * Retire every trace of each optimistic copy so a delivered message never
         * lingers as "failed" or renders next to a "Failed — Retry" twin.
         * Returns whether anything was retired.
         */
        private fun retireConfirmedSends(rows: List<ChatMessageDto>): Boolean {
            outbox?.acknowledge(rows)
            var retired = false
            rows.forEach { row ->
                val confirmedId = row.clientMessageId ?: return@forEach
                val held =
                    pendingByClientId.containsKey(confirmedId) ||
                        sendContextsByClientId.containsKey(confirmedId) ||
                        failedClientIds.contains(confirmedId)
                if (held) {
                    pendingByClientId.remove(confirmedId)
                    sendContextsByClientId.remove(confirmedId)
                    failedClientIds.remove(confirmedId)
                    retired = true
                }
            }
            return retired
        }

        private fun mergeBackfill(backfill: List<ChatMessageDto>) {
            // Confirm accepted outbox ids even when their old messages are outside the loaded window.
            val retiredPending = retireConfirmedSends(backfill)
            val existing = messages.mapTo(mutableSetOf()) { it.id }
            val oldest = messages.firstOrNull()
            val fresh =
                backfill.filter {
                    it.id !in existing && (oldest == null || messageOrder.compare(it, oldest) >= 0) &&
                        matchesTopicFilter(it) && canMerge(it) && belongsInContextWindow(it)
                }
            if (fresh.isEmpty() && !retiredPending) return
            refreshUnknownTopics(fresh)
            changedDuringCatchUp.addAll(fresh.map { it.id })
            messages.addAll(fresh)
            messages.sortWith(messageOrder)
            boundTimelineWindow()
            // Hundreds of join ACKs must not synchronously rebuild the whole timeline once per room.
            // This never advances the REST delta cursor; its authoritative replay still repairs mutations.
            if (backfillProjectionJob?.isActive == true) return
            val context = historyContext()
            backfillProjectionJob =
                viewModelScope.launch {
                    delay(ROOM_BACKFILL_PROJECTION_MS)
                    if (context == historyContext()) {
                        rebuild()
                        scheduleMarkRead()
                    }
                }
        }

        private fun applyUpdatedMessage(updated: ChatMessageDto) {
            if (!canMerge(updated) || !belongsInContextWindow(updated)) return
            changedDuringCatchUp.add(updated.id)
            val index = messages.indexOfFirst { it.id == updated.id }
            if (index >= 0) {
                messages[index] = keepingWriter(updated, messages[index])
            } else {
                messages.add(updated)
            }
            rebuild()
        }

        /**
         * A room broadcast never names who wrote for a business (only the writer's own REST reads do), and a message's
         * writer doesn't change, so a broadcast copy keeps the writer this row already had.
         */
        private fun keepingWriter(
            incoming: ChatMessageDto,
            existing: ChatMessageDto,
        ): ChatMessageDto {
            if ((incoming.syncVersion ?: 0) < (existing.syncVersion ?: 0)) return existing
            val readAt = if (incoming.roomId in ineligibleReceiptRooms) null else incoming.readAt ?: existing.readAt
            if (readAt != existing.readAt) receiptRevision++
            return incoming.copy(actorUserId = incoming.actorUserId ?: existing.actorUserId, readAt = readAt)
        }

        private fun applyReactions(
            messageId: String,
            reactions: List<app.pantopus.android.data.api.models.chats.ChatReactionSummary>,
            revision: Long? = null,
        ) {
            val index = messages.indexOfFirst { it.id == messageId }
            if (index < 0) return
            if (revision != null && revision < (messages[index].syncVersion ?: 0)) return
            changedDuringCatchUp.add(messageId)
            messages[index] = messages[index].copy(reactions = reactions, syncVersion = revision ?: messages[index].syncVersion)
            rebuild()
        }

        /**
         * The event's `reactions` carry each reaction's full `users` list; its
         * `reacted_by_me` is the reactor's, so derive it for this viewer and
         * patch the row in place. A full refetch here flipped the thread to a
         * spinner and dropped older pages. Payloads without `users` still fall
         * back to the debounced (300ms) refetch.
         */
        private fun handleReaction(json: JSONObject) {
            val id =
                json.optString("message_id").takeIf { it.isNotEmpty() }
                    ?: json.optString("messageId").takeIf { it.isNotEmpty() } ?: return
            if (messages.none { it.id == id }) return
            val summaries = json.optJSONArray("reactions")?.let(::viewerReactions)
            if (summaries != null) {
                applyReactions(id, summaries, json.optLong("sync_version").takeIf { it > 0 })
                return
            }
            reactionRefetchJob?.cancel()
            reactionRefetchJob =
                viewModelScope.launch {
                    delay(REACTION_REFETCH_DEBOUNCE_MS)
                    fetch(initial = true, quiet = true, force = true)
                }
        }

        /** This viewer's reaction summaries, or null when a reaction carries no `users` list. */
        private fun viewerReactions(array: JSONArray): List<ChatReactionSummary>? {
            val rows = (0 until array.length()).mapNotNull { array.optJSONObject(it) }
            if (rows.any { !it.has("users") }) return null
            return rows.mapNotNull { row ->
                val reaction = row.optString("reaction").takeIf { it.isNotEmpty() } ?: return@mapNotNull null
                val users = row.optJSONArray("users")
                val mine = users != null && (0 until users.length()).any { users.optJSONObject(it)?.optString("id") == currentUserId }
                ChatReactionSummary(reaction = reaction, count = row.optInt("count"), reactedByMe = mine)
            }
        }

        /**
         * `message:new` broadcasts the full serialized message
         * (`backend/routes/chats.js:1771` — serializeChatMessageForViewer
         * spread, the same snake_case shape the REST list returns), so the
         * row merges incrementally instead of refetching the whole page —
         * no Loading flicker. Decode failure falls back to the refetch.
         */
        private fun handleIncoming(json: JSONObject) {
            val roomId = json.optStringValue("room_id") ?: json.optStringValue("roomId")
            if (roomId != null && !activeRoomIds.contains(roomId)) return
            val decoded = decodeSocketMessage(json)
            if (_group.value != null) {
                groupHeardAt = nowMs()
                if (decoded?.resolvedType == "system") refreshGroup()
            }
            decoded?.let {
                outbox?.acknowledge(listOf(it))
                refreshUnknownTopics(listOf(it))
            }
            val clientId = json.optString("client_message_id").takeIf { it.isNotEmpty() }
            if (clientId != null && pendingByClientId.containsKey(clientId)) {
                // Echo of our own in-flight send (the broadcast can beat
                // the POST response) — retire the optimistic copy and land
                // the server row directly; no refetch needed.
                pendingByClientId.remove(clientId)
                sendContextsByClientId.remove(clientId)
                failedClientIds.remove(clientId)
                if (decoded != null) {
                    if (matchesTopicFilter(decoded)) insertIncoming(decoded) else rebuild()
                } else {
                    fetch(initial = true, quiet = true, force = true)
                }
                return
            }
            // Our own REST response usually lands first — skip the merge
            // when the broadcast echoes a message we already hold.
            val id = decoded?.id ?: json.optStringValue("id")
            if (id != null && messages.any { it.id == id }) return
            repo.inboxChanged()
            if (decoded != null) {
                // A topic-filtered person view only shows that topic's
                // messages — the old filtered refetch excluded the rest,
                // so the incremental merge must too.
                if (matchesTopicFilter(decoded)) insertIncoming(decoded)
            } else {
                fetch(initial = true, quiet = true, force = true)
            }
        }

        /**
         * Whether [message] belongs in the current view: always true with
         * no topic filter; under a filter, only the selected topic's rows.
         */
        private fun matchesTopicFilter(message: ChatMessageDto): Boolean {
            val selected = _selectedTopicId.value ?: return true
            return message.topicId == selected
        }

        /** Dedupe by id, insert sorted by createdAt, rebuild, mark read. */
        private fun insertIncoming(message: ChatMessageDto) {
            if (!canMerge(message) || !belongsInContextWindow(message)) return
            changedDuringCatchUp.add(message.id)
            val index = messages.indexOfFirst { it.id == message.id }
            if (index >= 0) {
                messages[index] = keepingWriter(message, messages[index])
            } else {
                messages.add(message)
                messages.sortWith(messageOrder)
            }
            rebuild()
            scheduleMarkRead()
        }

        /**
         * `message:edited` carries `{ messageId, message }` with the full
         * serialized row (`backend/routes/chats.js:1900`) — apply it in
         * place; refetch only if decoding fails.
         */
        private fun handleUpdate(json: JSONObject) {
            val roomId = json.optStringValue("room_id") ?: json.optStringValue("roomId")
            if (roomId != null && !activeRoomIds.contains(roomId)) return
            val id =
                json.optStringValue("id")
                    ?: json.optStringValue("message_id")
                    ?: json.optStringValue("messageId")
                    ?: json.optJSONObject("message")?.optStringValue("id")
                    ?: return
            if (messages.none { it.id == id }) return
            val decoded = json.optJSONObject("message")?.let { decodeSocketMessage(it) }
            if (decoded != null) {
                applyUpdatedMessage(decoded)
            } else {
                fetch(initial = true, quiet = true, force = true)
            }
        }

        /**
         * Decode one socket payload into a [ChatMessageDto] via the same
         * Moshi codegen adapter the REST layer uses (CLAUDE.md: "pass
         * through Moshi with the same @Json annotations"). Null on any
         * decode failure — callers fall back to a full refetch.
         */
        private fun decodeSocketMessage(json: JSONObject): ChatMessageDto? =
            runCatching { socketMessageAdapter.fromJson(json.toString()) }
                .onFailure { Timber.w(it, "socket message decode failed") }
                .getOrNull()

        @Suppress("ReturnCount") // Invalid boundaries stop early; historical rooms use authorized per-message recovery.
        private fun handleReadReceipt(json: JSONObject) {
            val person = mode as? ChatThreadMode.Person ?: return
            val roomId = json.optStringValue("roomId")
            val reader = json.optStringValue("userId")
            if (roomId == null || roomId !in activeRoomIds || reader != person.otherUserId) return
            if (!acceptReceiptEligibility(json, roomId)) return
            val throughId = json.optStringValue("throughMessageId")
            val readAt = json.optStringValue("readAt")
            if (throughId == null || readAt == null) return
            if (roomId != directRoomId) {
                // Aggregate history can include groups. Let authorized per-message receipts establish
                // the reader for historical direct rooms without trusting a group boundary as 1:1 Read.
                if (messages.any { it.roomId == roomId && it.userId == messageIdentityId }) catchUpMessages()
                return
            }
            // The last-read cursor is needed: a server clock timestamp alone could mark a newer send as read.
            val through = messages.firstOrNull { it.id == throughId && it.roomId == roomId } ?: return
            receiptRevision++
            messages.replaceAll { message ->
                if (message.roomId == roomId && message.userId == messageIdentityId && messageOrder.compare(message, through) <= 0) {
                    changedDuringCatchUp.add(message.id)
                    message.copy(readAt = message.readAt ?: readAt)
                } else {
                    message
                }
            }
            rebuild()
        }

        private fun applyReadReceipt(receipt: ChatReadReceipt) {
            val person = mode as? ChatThreadMode.Person ?: return
            if (receipt.roomId != directRoomId || receipt.userId != person.otherUserId || receipt.roomId in ineligibleReceiptRooms) return
            val through =
                ChatMessageDto(id = receipt.throughMessageId, roomId = receipt.roomId, createdAt = receipt.throughCreatedAt)
            messages.replaceAll { message ->
                if (message.roomId == receipt.roomId && message.userId == messageIdentityId &&
                    messageOrder.compare(message, through) <= 0
                ) {
                    message.copy(readAt = message.readAt ?: receipt.readAt)
                } else {
                    message
                }
            }
        }

        /** Topic receipts are a distinct protocol and can never acknowledge a different topic. */
        @Suppress("ReturnCount") // Discard incomplete or out-of-scope socket boundaries before projection.
        private fun handleTopicReadReceipt(json: JSONObject) {
            val roomId = json.optStringValue("roomId") ?: return
            val topicId = json.optStringValue("topicId") ?: return
            val reader = json.optStringValue("userId") ?: return
            val throughId = json.optStringValue("throughMessageId") ?: return
            val throughAt = json.optStringValue("throughCreatedAt") ?: return
            val readAt = json.optStringValue("readAt") ?: return
            if (roomId !in activeRoomIds || reader == messageIdentityId) return
            val person = mode as? ChatThreadMode.Person
            if (person != null && reader != person.otherUserId) return
            if (!acceptReceiptEligibility(json, roomId)) return
            val through = ChatMessageDto(throughId, roomId, createdAt = throughAt)
            receiptRevision++
            messages.replaceAll { message ->
                val matchesScope = message.roomId == roomId && message.topicId == topicId && message.userId == messageIdentityId
                if (matchesScope && messageOrder.compare(message, through) <= 0) {
                    changedDuringCatchUp.add(message.id)
                    message.copy(readAt = message.readAt ?: readAt)
                } else {
                    message
                }
            }
            rebuild()
        }

        /** Bounded, authorized per-message receipts also repair historical direct rooms and missed topic events. */
        private fun applyMessageReadReceipts(
            receipts: Collection<ChatMessageReadReceipt>,
            clearCanonicalNull: Boolean,
        ) {
            val known = receipts.associateBy { it.messageId }
            val correctedRooms = mutableSetOf<String>()
            val corrected = mutableListOf<String>()
            messages.replaceAll { message ->
                val receipt = known[message.id]
                if (receipt != null && message.userId == messageIdentityId && canMerge(message)) {
                    // A fresh authorized per-message result can restore eligibility; a delayed socket flag cannot.
                    if (receipt.readAt != null && clearCanonicalNull) ineligibleReceiptRooms.remove(message.roomId)
                    val readAt =
                        when {
                            message.roomId in ineligibleReceiptRooms -> null
                            receipt.readAt != null -> message.readAt ?: receipt.readAt
                            clearCanonicalNull -> null
                            else -> message.readAt
                        }
                    if (message.readAt != null && readAt == null) {
                        correctedRooms.add(message.roomId)
                        corrected.add(message.id)
                    }
                    message.copy(readAt = readAt)
                } else {
                    message
                }
            }
            if (correctedRooms.isNotEmpty()) retireReceiptCopies(correctedRooms, corrected)
        }

        /**
         * Missing eligibility never invents a receipt; explicit false also repairs Read stamps this screen showed. A
         * peer's read in a shared task room (never projected as Read) leaves the encrypted copies alone.
         */
        private fun acceptReceiptEligibility(
            json: JSONObject,
            roomId: String,
        ): Boolean {
            if (!json.has("directReceiptEligible") || json.isNull("directReceiptEligible")) {
                catchUpMessages()
                return false
            }
            if (json.optBoolean("directReceiptEligible")) {
                if (roomId in ineligibleReceiptRooms) catchUpMessages()
                return roomId !in ineligibleReceiptRooms
            }
            ineligibleReceiptRooms.add(roomId)
            val shown = messages.filter { it.roomId == roomId && it.userId == messageIdentityId && it.readAt != null }.map { it.id }
            if (shown.isNotEmpty()) {
                messages.replaceAll { if (it.roomId == roomId && it.userId == messageIdentityId) it.copy(readAt = null) else it }
                retireReceiptCopies(setOf(roomId), shown)
            }
            return false
        }

        /**
         * Fence older requests immediately, then retire this thread's and the rooms' saved windows (every topic) before a
         * canonical recheck; the inbox and other conversations keep theirs. The cleared stamps stay drawn until that is on
         * disk, so being killed at any point can't bring one back.
         */
        private fun retireReceiptCopies(
            roomIds: Set<String>,
            readIds: List<String>,
        ) {
            receiptRevision++
            historyGeneration++
            catchUpJob?.cancel()
            catchUpJob = null
            historyCopyContext = null
            updateHistoryCopy = null
            retiringReadIds.addAll(readIds)
            val context = historyContext()
            val retire = repo.historyReceiptRetirer()
            val person = (mode as? ChatThreadMode.Person)?.otherUserId
            val rooms = roomIds + listOfNotNull((mode as? ChatThreadMode.Room)?.id)
            rebuild()
            viewModelScope.launch {
                retire(person, rooms)
                retiringReadIds.removeAll(readIds.toSet())
                rebuild()
                if (context != historyContext()) return@launch
                // The retired slot has no ETag/data; this authorized store read can seed a new encrypted copy.
                fetch(initial = false, quiet = true)
            }
        }

        private fun handleDelete(json: JSONObject) {
            val roomId = json.optStringValue("room_id") ?: json.optStringValue("roomId")
            if (roomId != null && !activeRoomIds.contains(roomId)) return
            val id =
                json.optStringValue("id")
                    ?: json.optStringValue("message_id")
                    ?: json.optStringValue("messageId")
                    ?: return
            rememberDeletion(id, json.optLong("sync_version").takeIf { it > 0 })
            rebuild()
        }

        private suspend fun uploadQueuedAttachmentsIfNeeded(
            roomId: String,
            clientId: String,
        ): List<String> {
            val files =
                _queuedAttachments.value.mapNotNull { attachment ->
                    val bytes = attachment.bytes ?: return@mapNotNull null
                    UploadFile(
                        filename = attachment.filename,
                        mimeType = attachment.mimeType,
                        bytes = bytes,
                    )
                }
            if (files.isEmpty()) return emptyList()
            return when (val result = uploadRepo.uploadChatMedia(roomId, files, clientRequestId = clientId)) {
                is NetworkResult.Success -> result.data.media.map { it.id }
                is NetworkResult.Failure -> throw IllegalStateException(result.error.message)
            }
        }

        /**
         * The person's photos and PDFs, uploaded first: their references, or null when the upload failed. Then nothing
         * went, and the composer keeps the words and the files for another try, except a file the server refused: that
         * one leaves, and the server's reason stays above the composer.
         */
        private suspend fun uploadAIMessageFiles(
            text: String,
            queued: List<ChatQueuedAttachment>,
        ): List<String>? {
            val error =
                when (val upload = uploadAIMedia(queued)) {
                    is NetworkResult.Success -> return upload.data
                    is NetworkResult.Failure -> upload.error
                }
            if (_composerText.value.isEmpty()) _composerText.value = text
            val refusal = aiUploadRefusal(error)
            if (refusal == null) {
                _actionFailure.value = error.displayMessage("Couldn't send your files. Try again.")
                return null
            }
            // Sent again, it would be refused again: it leaves the queue. A snackbar would be gone before the reason is read.
            refusedAIFile(refusal, queued)?.let { refused ->
                _queuedAttachments.value = _queuedAttachments.value.filterNot { it.id == refused.id }
            }
            _sendLimitNotice.value = refusal.message
            return null
        }

        /**
         * [attachments]' photos and PDFs through `POST /api/upload/ai-media`, as the references the chat's `images`
         * carries (AI assistant phase 2 §7.1); nothing to send needs no request.
         */
        private suspend fun uploadAIMedia(attachments: List<ChatQueuedAttachment>): NetworkResult<List<String>> {
            val files =
                attachments.mapNotNull { attachment ->
                    val bytes = attachment.bytes ?: return@mapNotNull null
                    if (!attachment.mimeType.startsWith("image/") && attachment.mimeType != PDF_MIME) return@mapNotNull null
                    UploadFile(
                        filename = attachment.filename,
                        mimeType = attachment.mimeType,
                        bytes = bytes,
                    )
                }
            if (files.isEmpty()) return NetworkResult.Success(emptyList())
            return when (val result = uploadRepo.uploadAIMedia(files)) {
                is NetworkResult.Success -> NetworkResult.Success(result.data.images.map { it.url })
                is NetworkResult.Failure -> result
            }
        }

        // MARK: - Projection

        private fun rebuild() {
            historyRefusal?.let {
                _state.value = ChatConversationUiState.Error(it)
                return
            }
            boundTimelineWindow()
            if (contextMessageId == null && historyCopyContext == historyContext()) {
                // In the server's shape (no cursor without older messages, its room list), so unchanged is equal.
                val page = historyPage
                updateHistoryCopy?.invoke(
                    ChatMessagesResponse(
                        messages = messages.toList(),
                        hasMore = hasMore,
                        nextCursor = oldestCursor.takeIf { hasMore },
                        roomIds = (page?.roomIds ?: activeRoomIds.toList()).filterNot { it in retiredRoomIds },
                        sendRefusal = page?.sendRefusal,
                        syncCursors = page?.syncCursors.orEmpty().filterKeys { it !in retiredRoomIds },
                        deletedMessageVersions = deletedMessageVersions.toMap(),
                    ),
                )
            }
            // The other person's photo for the header, the empty thread and the typing dots, as their latest
            // message names it (none when they have none).
            (mode as? ChatThreadMode.Person)?.let { thread ->
                val latest = messages.lastOrNull { it.userId == thread.otherUserId && it.sender != null }
                val person = _counterparty.value as? ChatCounterparty.Person
                if (latest != null && person != null && person.avatarUrl != latest.sender?.photoUrl) {
                    _counterparty.value = person.copy(avatarUrl = latest.sender?.photoUrl)
                }
            }
            val queuedClientIds =
                outbox?.entries?.value.orEmpty()
                    .filter { it.error != null && !it.terminal }.mapTo(mutableSetOf()) { it.clientId }
            val combined = messages + pendingByClientId.values.filter(::matchesTopicFilter)
            val messagesById = combined.associateBy { it.id }
            if (combined.isEmpty()) {
                _state.value = ChatConversationUiState.Empty
                return
            }
            val rows = mutableListOf<ChatTimelineRow>()
            var lastDayKey: String? = null
            // Topic dividers mark where the thread switches topics — only on
            // the unfiltered ("All") person view, where messages from every
            // topic interleave. A topic filter or room thread stays clean.
            val showTopicDividers =
                mode is ChatThreadMode.Person && _selectedTopicId.value == null && _topics.value.isNotEmpty()
            val topicTitlesById = _topics.value.associate { it.id to it.title }
            val dayKeys = combined.map { dayKey(it.createdAt) }
            combined.forEachIndexed { index, message ->
                val dayKey = dayKeys[index]
                if (dayKey != lastDayKey) {
                    rows.add(ChatTimelineRow.DayDivider(ChatDayDivider(id = dayKey, label = dayLabel(message.createdAt))))
                    lastDayKey = dayKey
                }
                if (showTopicDividers && index > 0 && combined[index - 1].topicId != message.topicId) {
                    rows.add(
                        ChatTimelineRow.TopicDivider(
                            id = message.id,
                            label = message.topicId?.let { topicTitlesById[it] } ?: "General",
                        ),
                    )
                }
                if (message.resolvedType == "broadcast_reference") {
                    rows.add(ChatTimelineRow.BroadcastReference(broadcastReferenceOf(message)))
                    return@forEachIndexed
                }
                if (message.resolvedType == "system") {
                    rows.add(systemRowOf(message))
                    return@forEachIndexed
                }
                val side = if (message.userId == messageIdentityId) ChatMessageSide.Outgoing else ChatMessageSide.Incoming
                val previousSameSide = sharesBubbleGroup(message, combined.getOrNull(index - 1), dayKey == dayKeys.getOrNull(index - 1))
                val nextSameSide = sharesBubbleGroup(message, combined.getOrNull(index + 1), dayKey == dayKeys.getOrNull(index + 1))
                val hasTail = !nextSameSide
                val deliveryState =
                    if (side != ChatMessageSide.Outgoing) {
                        null
                    } else if (message.id.startsWith("client_") && message.clientMessageId in queuedClientIds) {
                        ChatDeliveryState.Queued
                    } else if (message.clientMessageId != null && failedClientIds.contains(message.clientMessageId)) {
                        if (refusedClientIds.contains(message.clientMessageId)) {
                            ChatDeliveryState.Refused
                        } else {
                            ChatDeliveryState.Failed
                        }
                    } else if (message.id.startsWith("client_")) {
                        ChatDeliveryState.Sending
                    } else if (message.readAt != null || message.id in retiringReadIds) {
                        ChatDeliveryState.Read
                    } else {
                        ChatDeliveryState.Sent
                    }
                // The stamp row is the ONLY surface for "Failed to send" +
                // Retry and the "Sending..." spinner — force it for in-flight
                // and failed sends even when a same-sender follow-up strips
                // the group tail. Tail visuals stay driven by [hasTail].
                val showStamp =
                    hasTail || deliveryState in
                        setOf(
                            ChatDeliveryState.Failed, ChatDeliveryState.Refused, ChatDeliveryState.Sending, ChatDeliveryState.Queued,
                        )
                val stamp = if (showStamp) stampLabel(message) else null
                val body = bodyOf(message)
                val replyPreview = replyPreviewOf(message, messagesById)
                val reactions =
                    message.reactions.map {
                        ChatBubbleReaction(
                            reaction = it.reaction,
                            count = it.count,
                            reactedByMe = it.reactedByMe,
                        )
                    }
                rows.add(
                    ChatTimelineRow.Bubble(
                        ChatBubbleContent(
                            id = message.id,
                            side = side,
                            body = body,
                            replyPreview = replyPreview,
                            momentQuote =
                                message.moment?.let { moment ->
                                    ChatMomentQuote(
                                        momentId = moment.id,
                                        label =
                                            when {
                                                moment.ended -> "Moment ended"
                                                side == ChatMessageSide.Outgoing -> "Replied to their Moment"
                                                else -> "Replied to your Moment"
                                            },
                                        thumbUrl = moment.thumbUrl.takeIf { !moment.ended },
                                        ended = moment.ended,
                                        kind = moment.kind,
                                        background = moment.background.takeIf { !moment.ended },
                                        excerpt = moment.excerpt?.trim()?.takeIf { it.isNotEmpty() && !moment.ended },
                                    )
                                },
                            reactions = reactions,
                            hasTail = hasTail,
                            stamp = stamp,
                            deliveryState = deliveryState,
                            lockedTier = lockedTierOf(message),
                            sentSupportTier = sentSupportTierOf(message),
                            isContinuation = previousSameSide,
                            senderName =
                                if (mode is ChatThreadMode.Room && side == ChatMessageSide.Incoming) {
                                    message.sender?.displayLabel?.takeIf { it.isNotBlank() } ?: "Participant"
                                } else {
                                    null
                                },
                            // The person behind a room's message, for their profile; none for a business's.
                            senderUserId =
                                message.userId?.takeIf {
                                    mode is ChatThreadMode.Room && side == ChatMessageSide.Incoming && it.isNotEmpty() &&
                                        (message.sender?.type ?: "local") == "local"
                                },
                            senderAvatarUrl = message.sender?.photoUrl?.takeIf { side == ChatMessageSide.Incoming },
                            attachments = message.attachments,
                            linkedItem = linkedItemIn(message),
                        ),
                    ),
                )
            }
            _state.value = ChatConversationUiState.Loaded(rows)
            resolveScrollTarget(rows)
        }

        /** Keep scrolling and live projection bounded without discarding the reader's visible message. */
        private fun boundTimelineWindow() {
            if (messages.size <= MAX_TIMELINE_MESSAGES || mode is ChatThreadMode.Ai || _isSelectionMode.value) return
            val anchorIndex = messages.indexOfFirst { it.id == visibleTimelineAnchor }
            val start =
                if (viewingLatest || anchorIndex < 0) {
                    messages.size - MAX_TIMELINE_MESSAGES
                } else {
                    (anchorIndex - MAX_TIMELINE_MESSAGES / 2).coerceIn(0, messages.size - MAX_TIMELINE_MESSAGES)
                }
            val end = start + MAX_TIMELINE_MESSAGES
            if (end < messages.size) {
                // This is now a historical window. The existing Latest messages control returns to the live tail.
                historyGeneration++
                contextMessageId = visibleTimelineAnchor ?: messages[start].id
                contextHasNewer = true
                _showLatestMessages.value = true
            }
            messages = messages.subList(start, end).toMutableList()
            if (start > 0) {
                hasMore = true
                oldestCursor = paginationCursor(messages.firstOrNull())
            }
        }

        /**
         * Resolve the Chat Search scroll target once: if the deep-linked
         * message is in the loaded page, publish its row id for the screen
         * to scroll to. Server search opens a bounded context window around an older match.
         */
        private fun resolveScrollTarget(rows: List<ChatTimelineRow>) {
            if (didResolveScrollTarget) return
            val target = scrollToMessageId ?: return
            val row = rows.firstOrNull { it.messageId == target } ?: return
            didResolveScrollTarget = true
            _pendingScrollTarget.value = row.rowId
        }

        /** "See the new quote": scrolls to that message, or opens the newest ones when it isn't loaded here. */
        fun showMessage(messageId: String) {
            val row = (_state.value as? ChatConversationUiState.Loaded)?.rows?.firstOrNull { it.messageId == messageId }
            if (row != null) _pendingScrollTarget.value = row.rowId else returnToLatestMessages()
        }

        /**
         * Photos and files keep the text sent with them as a caption, and every
         * photo in the message shows, not just the first attachment.
         */
        private fun attachmentBodyOf(message: ChatMessageDto): ChatBubbleBody? {
            val attachments = message.attachments
            if (attachments.isEmpty()) return null
            val caption = message.resolvedText.trim().takeIf { it.isNotEmpty() && !ATTACHMENT_PLACEHOLDER.matches(it) }
            val photoUrls =
                attachments
                    .filter { it.mimeType.orEmpty().startsWith("image/") }
                    .mapNotNull { ChatMediaUrl.resolve(it.fileUrl) }
            if (photoUrls.isNotEmpty()) {
                return ChatBubbleBody.Image(url = photoUrls.first(), caption = caption, moreUrls = photoUrls.drop(1))
            }
            val file = attachments.first()
            return ChatBubbleBody.Attachment(
                filename = file.originalFilename ?: "Attachment",
                sizeLabel = file.fileSize?.let(::chatFileSize),
                caption = caption,
                fileUrl = file.fileUrl,
                mimeType = file.mimeType,
            )
        }

        /** A photo sent from this phone shows from its picked bytes, sending or sent; the viewer opens the sent copy. */
        private fun localPhotoBodyOf(message: ChatMessageDto): ChatBubbleBody? {
            val local = message.clientMessageId?.let { localPhotos[it] } ?: return null
            if (message.id.startsWith("client_")) return ChatBubbleBody.Image(url = null, caption = local.caption, local = local.photos)
            return (attachmentBodyOf(message) as? ChatBubbleBody.Image)?.copy(local = local.photos)
        }

        private fun bodyOf(message: ChatMessageDto): ChatBubbleBody =
            localPhotoBodyOf(message) ?: attachmentBodyOf(message) ?: itemIn(message)?.let(ChatBubbleBody::Item) ?: wordsBodyOf(message)

        @Suppress("CyclomaticComplexMethod") // One branch a kind.
        private fun wordsBodyOf(message: ChatMessageDto): ChatBubbleBody =
            when (message.resolvedType) {
                "ai_reply" ->
                    ChatBubbleBody.AiReply(
                        text = message.resolvedText,
                        estimate = null,
                        drafts = aiDraftsByMessageId[message.id].orEmpty(),
                        status = aiStatus.takeIf { message.id == streamingAssistantId },
                        // A link this version can't open shows no button; "Verify it's me" shows under the last reply only.
                        links =
                            aiLinksByMessageId[message.id].orEmpty().filter { link ->
                                when {
                                    link.asksIdentity -> message.id == identityAskMessageId()
                                    link.url == ChatAILink.PICKUP_SEARCH_URL -> true
                                    else -> DeepLinkRouter.canRoute(link.url)
                                }
                            },
                    )
                "text" -> {
                    val imageUrls =
                        aiSentPhotos[message.id]
                            ?: (message.metadata?.get("image_urls") as? List<*>)
                                ?.filterIsInstance<String>()
                                ?.mapNotNull(ChatMediaUrl::resolve)
                                .orEmpty()
                    val files = aiSentFiles[message.id].orEmpty()
                    if (imageUrls.isNotEmpty() || files.isNotEmpty()) {
                        ChatBubbleBody.TextWithImages(message.resolvedText, imageUrls, files)
                    } else {
                        ChatBubbleBody.Text(message.resolvedText)
                    }
                }
                "image" ->
                    ChatBubbleBody.Image(
                        ChatMediaUrl.resolve(message.metadata?.get("image_url") as? String),
                    )
                "file", "audio" ->
                    ChatBubbleBody.Attachment(
                        filename = (message.metadata?.get("filename") as? String) ?: "Attachment",
                    )
                "gig_offer" -> {
                    val meta = message.metadata
                    val gigId =
                        metadataString(meta, "gigId", "gig_id")
                            ?: extractEntityId(message.resolvedText, "gigs")
                    val title = metadataString(meta, "title") ?: message.resolvedText.ifEmpty { null } ?: "Shared gig"
                    ChatBubbleBody.GigOfferCard(
                        ChatGigOfferCard(
                            gigId = gigId.orEmpty(),
                            title = title,
                            category = metadataString(meta, "category"),
                            priceLabel = metadataPriceLabel(meta),
                            status = metadataString(meta, "status"),
                        ),
                    )
                }
                "listing_offer" -> {
                    val meta = message.metadata
                    val listingId =
                        metadataString(meta, "listingId", "listing_id")
                            ?: extractEntityId(message.resolvedText, "listings")
                    val title = metadataString(meta, "title") ?: message.resolvedText.ifEmpty { null } ?: "Shared listing"
                    val isFree = metadataBool(meta, "isFree", "is_free") == true
                    ChatBubbleBody.ListingOfferCard(
                        ChatListingOfferCard(
                            listingId = listingId.orEmpty(),
                            title = title,
                            category = metadataString(meta, "category"),
                            priceLabel = metadataListingPriceLabel(meta, isFree),
                            condition = metadataString(meta, "condition"),
                            imageUrl = metadataString(meta, "imageUrl", "image_url"),
                        ),
                    )
                }
                "location" -> {
                    val meta = message.metadata
                    ChatBubbleBody.LocationCard(
                        ChatLocationCard(
                            latitude = metadataDouble(meta, "latitude", "lat") ?: 0.0,
                            longitude = metadataDouble(meta, "longitude", "lng", "lon") ?: 0.0,
                            address = metadataString(meta, "address") ?: message.resolvedText.ifEmpty { null } ?: "Pinned location",
                        ),
                    )
                }
                else -> ChatBubbleBody.Text(message.resolvedText)
            }

        /** A server-written message: its quote or money card, or else its own line. */
        private fun systemRowOf(message: ChatMessageDto): ChatTimelineRow {
            quoteCards.cardOf(message)?.let { return ChatTimelineRow.QuoteCard(message.id, it) }
            ChatCallLine.of(message.resolvedType, message.metadata)?.let {
                return ChatTimelineRow.VoiceCall(message.id, it, isMine = message.userId == messageIdentityId, time = stampLabel(message))
            }
            val card = moneyCardOf(message) ?: return ChatTimelineRow.SystemNote(message.id, systemWords(message))
            return ChatTimelineRow.MoneyCard(ChatMoneyCard(message.id, card, busy = card.invoiceId in moneyBusy))
        }

        /** A line the server wrote. Some begin where a name should be: "added Priya" reads "Dan Reyes added Priya". */
        private fun systemWords(message: ChatMessageDto): String {
            val text = message.resolvedText
            if (text.firstOrNull()?.let { it in 'a'..'z' } != true) return text
            val who = if (message.userId == messageIdentityId) "You" else message.sender?.displayLabel ?: "Someone"
            return "$who $text"
        }

        /**
         * The live card for a server-written money message, or null to draw its line. A message read with the history
         * carries its card; one that came by socket has none, so its card is read once and the line shows until then
         * (and stays when the card can't be read: the viewer is no party to it).
         */
        private fun moneyCardOf(message: ChatMessageDto): MoneyCardDto? {
            val invoiceId = moneyInvoiceIdOf(message) ?: return null
            message.moneyRequest?.let { fromHistory -> if (invoiceId !in moneyCards) moneyCards[invoiceId] = fromHistory }
            moneyCards[invoiceId]?.let { return it }
            if (money != null && moneyCardsAsked.add(invoiceId)) {
                viewModelScope.launch {
                    val result = money.card(invoiceId)
                    if (result is NetworkResult.Success) {
                        moneyCards[invoiceId] = result.data
                        rebuild()
                    }
                }
            }
            return null
        }

        private fun moneyInvoiceIdOf(message: ChatMessageDto): String? {
            if (message.resolvedType != "system") return null
            val meta = message.metadata
            return message.moneyRequest?.invoiceId
                ?: (meta?.get("invoice_id") as? String)?.takeIf { it.isNotBlank() && meta["kind"] == "money_request" }
        }

        /**
         * Reads every money card in this chat again, so coming back from paying (or from the other person's change)
         * shows its state now. Called when the chat comes back to the screen.
         */
        fun refreshMoneyCards() {
            quoteCards.refresh(messages)
            readMoneyCards(messages.mapNotNull(::moneyInvoiceIdOf).distinct())
        }

        private fun readMoneyCards(ids: List<String>) {
            val repo = money ?: return
            if (ids.isEmpty()) return
            viewModelScope.launch {
                var changed = false
                ids.forEach { id ->
                    val result = repo.card(id)
                    if (result is NetworkResult.Success && moneyCards[id] != result.data) {
                        moneyCards[id] = result.data
                        changed = true
                    }
                }
                if (changed) rebuild()
            }
        }

        /** Decline (the payer of a person's request). */
        fun declineMoney(invoiceId: String) = moneyAction(invoiceId, "Couldn't decline. Try again.") { it.decline(invoiceId) }

        /** Cancel (the person who asked, while unpaid). */
        fun cancelMoney(invoiceId: String) = moneyAction(invoiceId, "Couldn't cancel. Try again.") { it.cancel(invoiceId) }

        /** Refund (the person who was paid, until the payout). One id per refund, kept for a retry of the same one. */
        fun refundMoney(invoiceId: String) {
            val requestId = moneyRefundIds.getOrPut(invoiceId) { UUID.randomUUID().toString() }
            moneyAction(invoiceId, "Couldn't refund. Try again.") { it.refund(invoiceId, requestId) }
        }

        private val moneyRefundIds = mutableMapOf<String, String>()

        private fun moneyAction(
            invoiceId: String,
            fallback: String,
            call: suspend (MoneyRepository) -> NetworkResult<MoneyCardDto>,
        ) {
            val repo = money ?: return
            if (!moneyBusy.add(invoiceId)) return
            rebuild()
            viewModelScope.launch {
                when (val result = call(repo)) {
                    is NetworkResult.Success -> {
                        moneyCards[invoiceId] = result.data
                        moneyRefundIds.remove(invoiceId)
                    }
                    is NetworkResult.Failure -> {
                        _actionFailure.value = result.error.moneyMessage(fallback)
                        // The server's state may have moved on (paid meanwhile): show it as it is now.
                        (repo.card(invoiceId) as? NetworkResult.Success)?.let { moneyCards[invoiceId] = it.data }
                    }
                }
                moneyBusy.remove(invoiceId)
                rebuild()
                repo.refreshToPayCount()
            }
        }

        private fun replyPreviewOf(
            message: ChatMessageDto,
            allMessages: Map<String, ChatMessageDto>,
        ): ChatReplyPreview? {
            val replyToId = message.replyToId ?: return null
            val original = allMessages[replyToId] ?: return null
            return ChatReplyPreview(
                messageId = original.id,
                senderName = replyNameOf(original),
                text = original.resolvedText,
                roomId = original.roomId,
            )
        }

        /**
         * Who a reply quotes: "You" for a message sent as this viewer's identity (the business in its inbox),
         * as those bubbles and stamps carry no name, else the sender's name.
         */
        private fun replyNameOf(message: ChatMessageDto): String =
            if (message.userId == messageIdentityId) "You" else message.sender?.displayLabel ?: "Message"

        private fun lockedTierOf(message: ChatMessageDto): String? {
            val metadata = message.metadata ?: return null
            val isLocked =
                metadata["tier_locked"] as? Boolean
                    ?: metadata["is_locked"] as? Boolean
                    ?: metadata["locked"] as? Boolean
                    ?: false
            if (!isLocked) return null
            return metadata["required_tier"] as? String
                ?: metadata["locked_tier"] as? String
                ?: metadata["tier"] as? String
                ?: "Silver"
        }

        private fun sentSupportTierOf(message: ChatMessageDto): String? {
            val metadata = message.metadata ?: return null
            return metadata["sent_support_tier"] as? String
                ?: metadata["support_tier"] as? String
                ?: metadata["paid_support_tier"] as? String
        }

        private fun broadcastReferenceOf(message: ChatMessageDto): ChatBroadcastReference =
            ChatBroadcastReference(
                id = message.id,
                title = (message.metadata?.get("title") as? String) ?: "Broadcast referenced",
                subtitle =
                    (message.metadata?.get("subtitle") as? String)
                        ?: "This conversation started from a creator broadcast.",
                metric = (message.metadata?.get("metric") as? String) ?: "Audience update",
            )

        /**
         * Optimistic local row. Its `id` keeps the `client_` prefix — the
         * projection and screen key "still sending" off that — while
         * `clientMessageId` stays a bare UUID for the wire. A reply quotes its
         * original while it sends, when the send will carry that reply.
         */
        private fun optimistic(
            text: String,
            clientId: String,
            roomId: String,
            replyToId: String?,
        ): ChatMessageDto =
            ChatMessageDto(
                id = "client_$clientId",
                roomId = roomId,
                userId = messageIdentityId,
                messageText = text,
                messageType = "text",
                topicId = _selectedTopicId.value,
                replyToId = replyToId,
                clientMessageId = clientId,
                createdAt = Instant.now().toString(),
                sender =
                    ChatMessageSender(
                        id = messageIdentityId,
                        username = null,
                        name = null,
                        profilePictureUrl = null,
                    ),
            )

        /** An assistant-thread message, dated now unless it was restored with its time. */
        private fun localMessage(
            id: String,
            text: String,
            userId: String,
            type: String,
            createdAt: String? = null,
        ): ChatMessageDto =
            ChatMessageDto(
                id = id,
                roomId = "ai",
                userId = userId,
                messageText = text,
                messageType = type,
                createdAt = createdAt ?: Instant.now().toString(),
            )

        private fun replaceLocalMessage(
            id: String,
            text: String,
            type: String,
            userId: String,
        ) {
            val index = messages.indexOfFirst { it.id == id }
            if (index < 0) return
            messages[index] = localMessage(id = id, text = text, userId = userId, type = type)
            rebuild()
        }

        private fun parseMessages(array: JSONArray?): List<ChatMessageDto> {
            if (array == null) return emptyList()
            return buildList {
                for (index in 0 until array.length()) {
                    val json = array.optJSONObject(index) ?: continue
                    val decoded = decodeSocketMessage(json)
                    if (decoded != null) {
                        add(decoded)
                        continue
                    }
                    add(
                        ChatMessageDto(
                            id = json.optStringValue("id") ?: continue,
                            roomId = json.optStringValue("room_id") ?: json.optStringValue("roomId") ?: continue,
                            userId = json.optStringValue("user_id") ?: json.optStringValue("userId"),
                            messageText =
                                json.optStringValue("message_text")
                                    ?: json.optStringValue("messageText")
                                    ?: json.optStringValue("message"),
                            message =
                                json.optStringValue("message")
                                    ?: json.optStringValue("message_text")
                                    ?: json.optStringValue("messageText"),
                            messageType =
                                json.optStringValue("message_type")
                                    ?: json.optStringValue("messageType")
                                    ?: json.optStringValue("type"),
                            type =
                                json.optStringValue("type")
                                    ?: json.optStringValue("message_type")
                                    ?: json.optStringValue("messageType"),
                            topicId = json.optStringValue("topic_id") ?: json.optStringValue("topicId"),
                            clientMessageId = json.optStringValue("client_message_id") ?: json.optStringValue("clientMessageId"),
                            createdAt = json.optStringValue("created_at") ?: json.optStringValue("createdAt") ?: continue,
                        ),
                    )
                }
            }
        }

        private fun messageInstant(iso: String): Instant =
            messageTimes.get(iso) ?: runCatching { Instant.parse(iso.replace("+00:00", "Z")) }
                .getOrDefault(Instant.EPOCH).also {
                    if (messageTimes.size >= 2_048) messageTimes.remove(messageTimes.keys.first())
                    messageTimes[iso] = it
                }

        /** Every rebuild groups each row by day; the parsed key is reused until the device time zone changes. */
        private fun dayKey(iso: String): String {
            val zone = ZoneId.systemDefault()
            if (zone != dayKeysZone) {
                dayKeys.clear()
                dayKeysZone = zone
            }
            dayKeys[iso]?.let { return it }
            if (dayKeys.size >= 2_048) dayKeys.remove(dayKeys.keys.first())
            return runCatching { Instant.parse(iso).atZone(zone).toLocalDate().toString() }
                .getOrDefault(iso)
                .also { dayKeys[iso] = it }
        }

        private fun dayLabel(iso: String): String =
            runCatching {
                val date = Instant.parse(iso).atZone(ZoneId.systemDefault()).toLocalDate()
                val today = java.time.LocalDate.now()
                when (date) {
                    today -> "Today"
                    today.minusDays(1) -> "Yesterday"
                    else -> date.format(dayFormatter).uppercase()
                }
            }.getOrDefault(iso)

        /** System notices break message groups even when they carry the same actor id. */
        private fun sharesBubbleGroup(
            message: ChatMessageDto,
            neighbor: ChatMessageDto?,
            sameDay: Boolean,
        ): Boolean =
            neighbor != null && neighbor.resolvedType !in GROUP_BREAKING_TYPES &&
                neighbor.userId == message.userId && sameDay &&
                // A card stands on its own, with its own time.
                itemIn(message) == null && itemIn(neighbor) == null

        private fun stampLabel(message: ChatMessageDto): String? =
            runCatching {
                val time =
                    Instant
                        .parse(message.createdAt)
                        .atZone(ZoneId.systemDefault())
                        .format(stampFormatter)
                // Replies sent as the business are this viewer's own outgoing messages here.
                if (message.userId == messageIdentityId) {
                    time
                } else {
                    val sender = message.sender?.displayLabel?.takeIf { it.isNotEmpty() }
                    sender?.let { "$it · $time" } ?: time
                }
            }.getOrNull()

        private fun metadataString(
            metadata: Map<String, Any>?,
            vararg keys: String,
        ): String? {
            if (metadata == null) return null
            for (key in keys) {
                val value = metadata[key] as? String
                if (!value.isNullOrBlank()) return value
            }
            return null
        }

        private fun metadataDouble(
            metadata: Map<String, Any>?,
            vararg keys: String,
        ): Double? {
            if (metadata == null) return null
            for (key in keys) {
                when (val value = metadata[key]) {
                    is Number -> return value.toDouble()
                    is String -> value.toDoubleOrNull()?.let { return it }
                }
            }
            return null
        }

        private fun metadataBool(
            metadata: Map<String, Any>?,
            vararg keys: String,
        ): Boolean? {
            if (metadata == null) return null
            for (key in keys) {
                when (val value = metadata[key]) {
                    is Boolean -> return value
                }
            }
            return null
        }

        private fun metadataPriceLabel(metadata: Map<String, Any>?): String? {
            val raw = metadataDouble(metadata, "price") ?: return null
            return "$${raw.toInt()}"
        }

        private fun metadataListingPriceLabel(
            metadata: Map<String, Any>?,
            isFree: Boolean,
        ): String {
            if (isFree) return "FREE"
            val raw = metadataDouble(metadata, "price") ?: return "Make Offer"
            return "$${raw.toInt()}"
        }

        private fun extractEntityId(
            text: String?,
            collection: String,
        ): String? {
            if (text.isNullOrBlank()) return null
            val pattern = Regex("""/$collection/([A-Za-z0-9-]+)""")
            return pattern.find(text)?.groupValues?.getOrNull(1)
        }

        /** Stable `(created_at|id)` cursor — avoids `+` offsets mangled in query strings. */
        private fun paginationCursor(message: ChatMessageDto?): String? {
            val createdAt = message?.createdAt ?: return null
            val id = message.id
            val timestamp =
                createdAt
                    .replace("+00:00", "Z")
                    .replace("+0000", "Z")
            return "$timestamp|$id"
        }
    }

// A JSON null is absent: optString() alone returns the text "null" for it.
private fun JSONObject.optStringValue(key: String): String? = if (isNull(key)) null else optString(key).takeIf { it.isNotEmpty() }

/** Banner copy for the pre-bid gig-room send limit (429 `PRE_BID_LIMIT`). */
private const val PRE_BID_LIMIT_NOTICE =
    "Message limit reached — make an offer or wait for acceptance to keep chatting."

/** Launch cut #4 (Open Gigs): bidding is hidden, so the limit banner doesn't suggest a bid. */
private const val PRE_BID_LIMIT_NOTICE_NO_BIDS = "Message limit reached — wait for acceptance to keep chatting."

private fun preBidLimitNotice(): String = if (LaunchFeatures.openGigs) PRE_BID_LIMIT_NOTICE else PRE_BID_LIMIT_NOTICE_NO_BIDS

private const val SEND_REFUSED_NOTICE = "You can't send messages in this conversation."

/**
 * Text the server fills in for a message that is only attachments ("Photo",
 * "Document"), or an older client's "[1 attachment]"; not a caption.
 */
private val ATTACHMENT_PLACEHOLDER = Regex("""^(\[.+ attachments?]|Photo|Video|Document|Media)$""", RegexOption.IGNORE_CASE)

/** The documents the assistant reads (AI assistant phase 2 §7.1). */
private const val PDF_MIME = "application/pdf"

// Backend Joi cap for report `details` (`backend/routes/users.js:4140`).
private const val MAX_REPORT_DETAILS = 1000

/** Refresh before the 5s display expiry, within the backend's 30/min start limit. */
private const val TYPING_EMIT_THROTTLE_MS = 3_000L

/** Clear a stale counterparty typing indicator after this long. */
private const val TYPING_AUTO_CLEAR_MS = 5_000L

/** Collapse `message:reaction_updated` bursts into one refetch. */
private const val REACTION_REFETCH_DEBOUNCE_MS = 300L

/** Refresh cadence while the socket is disconnected (fallback polling). */
private const val SOCKET_FALLBACK_INITIAL_MS = 2_000L
private const val SOCKET_FALLBACK_POLL_MS = 15_000L
private const val ROOM_JOIN_CONCURRENCY = 4
private const val ROOM_JOIN_MAX_ATTEMPTS = 6
private const val ROOM_BACKFILL_PROJECTION_MS = 100L
private const val ROOM_JOIN_RETRY_INITIAL_MS = 1_000L
private const val ROOM_JOIN_RETRY_MAX_MS = 15_000L

private val dayFormatter = DateTimeFormatter.ofPattern("MMM d")

/** System notices and broadcast references never join a sender's bubble group. */
private val GROUP_BREAKING_TYPES = setOf("system", "broadcast_reference")

private fun nowMs(): Long = System.nanoTime() / 1_000_000

/** A change signal settles this long before the conversation is read again. */
private const val CHANGE_SETTLES_MS = 500L

/** A signal this soon after a group's message only repeats it. */
private const val GROUP_ECHO_MS = 2_000L

/** How long a busy group is left to go quiet before it is read again. */
private const val GROUP_QUIET_MS = 10_000L
private val stampFormatter = DateTimeFormatter.ofPattern("h:mm a")

/** How many lists of 50 "Delete conversation" works through before it gives up. */
private const val AI_DELETE_ROUNDS = 20

private const val AI_DELETE_FAILED = "Couldn't delete the conversation. Try again."

private const val AI_DELETE_TOO_MANY = "Couldn't delete it all yet. Try again in a minute."

private const val HTTP_TOO_MANY_REQUESTS = 429

private const val HTTP_REQUEST_TIMEOUT = 408

/** `pantopus://assistant?starter=`: each fixed key's question (AI assistant phase 3 contract §8.4). */
private val AI_LINK_STARTERS = mapOf("catch_up_nearby" to "What did I miss nearby?")

/** `pantopus://assistant?compose=`: each fixed key's words, left in the composer for the person to finish. */
private val AI_LINK_COMPOSE = mapOf("start_plan" to "Start a plan: ", "remind_household" to "Remind my household to ")

/** A card's server state (AI assistant phase 3 contract §4.3) after "Not now", and past its time with nothing done. */
private const val STATE_DISMISSED = "dismissed"
private const val STATE_EXPIRED = "expired"

/**
 * `ai-media` turning the upload down for what was sent (a locked PDF, a file that isn't what it says), not a lost
 * connection, a busy server or too many uploads, which another Send may get past.
 */
private class AIUploadRefusal(
    /** The server's own sentence. */
    val message: String,
    /** `PDF_ENCRYPTED`, … */
    val code: String?,
    /** Its `error` text, which names the file when the refusal is about one. */
    val error: String?,
)

private fun aiUploadRefusal(error: NetworkError): AIUploadRefusal? {
    if (error !is NetworkError.ClientError || error.code == HTTP_REQUEST_TIMEOUT || error.code == HTTP_TOO_MANY_REQUESTS) return null
    val json = error.body?.let { runCatching { JSONObject(it) }.getOrNull() }
    return AIUploadRefusal(message = error.message, code = json?.optStringValue("code"), error = json?.optStringValue("error"))
}

/**
 * The file a refusal is about: the one it names (`File "name" …`), else, for a PDF the server can't read (`PDF_…`),
 * the only PDF sent; null when it can't tell (two PDFs, say), and then every file stays.
 */
private fun refusedAIFile(
    refusal: AIUploadRefusal,
    among: List<ChatQueuedAttachment>,
): ChatQueuedAttachment? {
    val named = refusal.error?.let { error -> among.firstOrNull { error.contains("File \"${it.filename}\"") } }
    if (named != null || refusal.code?.startsWith("PDF_") != true) return named
    return among.filter { it.mimeType == PDF_MIME }.singleOrNull()
}

/** The body, or the failure thrown, for a run of calls that stops at the first one. */
private fun <T> NetworkResult<T>.orThrow(): T =
    when (this) {
        is NetworkResult.Success -> data
        is NetworkResult.Failure -> throw error
    }

private const val MAX_CHANGE_PAGES = 100
private const val CATCH_UP_RETRY_MS = 2_000L
private const val MAX_CATCH_UP_BACKOFF = 4
private const val MAX_TOMBSTONES = 2000
private const val MAX_TIMELINE_MESSAGES = 500

/** Picked photos kept for the sends' own bubbles: a few recent messages, bounded in bytes. */
private const val LOCAL_PHOTO_MAX_MESSAGES = 8
private const val LOCAL_PHOTO_MAX_BYTES = 24L * 1024 * 1024

/** The kinds of thing that start their own topic in a person's conversation. */
private val ITEM_TOPICS = setOf("task", "listing")
