@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.inbox

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.identity.MadeUpUsername
import app.pantopus.android.data.api.models.businessinbox.BusinessInboxRoomDto
import app.pantopus.android.data.api.models.businessinbox.BusinessInboxRoomsResponse
import app.pantopus.android.data.api.models.businessinbox.BusinessMatchedPostDto
import app.pantopus.android.data.api.models.posts.BusinessReplyAttachmentRequest
import app.pantopus.android.data.api.models.posts.PostCommentRequest
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.refusesStoredCopy
import app.pantopus.android.data.businessinbox.BusinessInboxRepository
import app.pantopus.android.data.posts.BusinessReplyRules
import app.pantopus.android.data.posts.PostsRepository
import app.pantopus.android.data.realtime.SocketManager
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.net.HttpURLConnection.HTTP_BAD_REQUEST
import java.time.Duration
import java.time.Instant
import javax.inject.Inject

/** Nav-arg key for the owned business UUID (shared with the owner dashboard). */
const val BUSINESS_INBOX_BUSINESS_ID_KEY = "businessId"

/**
 * Drives the business-side inbox. Mirrors RN's `InboxTab` load flow: the
 * active section fetches on selection, each section keeps its own state,
 * and the unread badge comes from the chat route's `totalUnread`.
 *
 * Mirrors iOS `BusinessInboxViewModel.swift`.
 */
@HiltViewModel
class BusinessInboxViewModel
    @Inject
    constructor(
        private val repository: BusinessInboxRepository,
        private val postsRepository: PostsRepository,
        private val socket: SocketManager,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String =
            requireNotNull(savedStateHandle[BUSINESS_INBOX_BUSINESS_ID_KEY]) {
                "BusinessInboxViewModel requires a '$BUSINESS_INBOX_BUSINESS_ID_KEY' nav arg."
            }

        private val _section = MutableStateFlow(BusinessInboxSection.Messages)
        val section: StateFlow<BusinessInboxSection> = _section.asStateFlow()

        private val _state = MutableStateFlow<BusinessInboxUiState>(BusinessInboxUiState.Loading)
        val state: StateFlow<BusinessInboxUiState> = _state.asStateFlow()

        /** `totalUnread` from the chat route — renders in the header title. */
        private val _totalUnread = MutableStateFlow(0)
        val totalUnread: StateFlow<Int> = _totalUnread.asStateFlow()

        /** Wave B: inline reply submission state from Business Inbox -> Mentions. */
        private val _replySending = MutableStateFlow(false)
        val replySending: StateFlow<Boolean> = _replySending.asStateFlow()

        private val _replyNotice = MutableStateFlow<String?>(null)
        val replyNotice: StateFlow<String?> = _replyNotice.asStateFlow()

        /** Why the reply in the open sheet couldn't be posted; what was written stays in the sheet. */
        private val _replyProblem = MutableStateFlow<String?>(null)
        val replyProblem: StateFlow<String?> = _replyProblem.asStateFlow()

        /** The reply being posted and its post: the same words sent again are the same reply, never a second one. */
        private var pendingReply: Pair<String, PostCommentRequest>? = null

        fun consumeReplyNotice() {
            _replyNotice.value = null
        }

        fun clearReplyProblem() {
            _replyProblem.value = null
        }

        fun submitBusinessReply(
            postId: String,
            text: String,
            attachment: BusinessReplyAttachmentRequest?,
            onSuccess: () -> Unit,
        ) {
            val words = text.trim()
            if (words.isEmpty() || _replySending.value) return
            _replyProblem.value = BusinessReplyRules.problem(words)
            if (_replyProblem.value != null) return
            val request =
                pendingReply?.takeIf { it.first == postId && it.second.comment == words && it.second.attachment == attachment }?.second
                    ?: PostCommentRequest(
                        comment = words,
                        clientRequestId = java.util.UUID.randomUUID().toString(),
                        postAs = "business",
                        businessId = businessId,
                        attachment = attachment,
                    )
            pendingReply = postId to request
            _replySending.value = true
            viewModelScope.launch {
                when (val result = postsRepository.createComment(postId, request)) {
                    is NetworkResult.Success -> {
                        pendingReply = null
                        _replyNotice.value = "Reply posted."
                        onSuccess()
                    }
                    is NetworkResult.Failure -> _replyProblem.value = message(result.error, "Couldn't post your reply. Try again.")
                }
                _replySending.value = false
                // The row's state and the week's count, also when a teammate's reply or the cap refused this one.
                refresh()
            }
        }

        /** Per-section cache so flipping back doesn't re-blank the list. */
        private var messagesState: BusinessInboxUiState? = null
        private var mentionsState: BusinessInboxUiState? = null
        private var roomsGeneration = 0L
        private var nextRoomCursor: String? = null
        private var roomPageJob: Job? = null

        private var isForeground = false
        private var realtimeJob: Job? = null
        private var liveRefreshJob: Job? = null
        private var refreshJob: Job? = null
        private var refreshRequested = false

        fun setForeground(foreground: Boolean) {
            if (isForeground == foreground) return
            isForeground = foreground
            if (!foreground) {
                realtimeJob?.cancel()
                liveRefreshJob?.cancel()
                refreshJob?.cancel()
                roomPageJob?.cancel()
                roomsGeneration++
                return
            }
            realtimeJob =
                viewModelScope.launch {
                    launch {
                        socket.eventsOf("sync:changed").collect { payload ->
                            val topics = payload.optJSONArray("topics")
                            if (topics != null && (0 until topics.length()).any { topics.optString(it) == "chats" }) requestLiveRefresh()
                        }
                    }
                    launch {
                        var observedState = false
                        socket.connectionState.collect { state ->
                            if (state == SocketManager.ConnectionState.Connected && observedState) requestLiveRefresh()
                            observedState = true
                        }
                    }
                }
            refresh()
        }

        private fun requestLiveRefresh() {
            if (!isForeground || liveRefreshJob?.isActive == true) return
            liveRefreshJob =
                viewModelScope.launch {
                    delay(300)
                    if (isForeground && _section.value == BusinessInboxSection.Messages) refresh()
                }
        }

        fun load() = refresh()

        fun refresh() {
            refreshRequested = true
            if (refreshJob?.isActive == true) return
            refreshJob =
                viewModelScope.launch {
                    do {
                        refreshRequested = false
                        val target = _section.value
                        if (target == BusinessInboxSection.Mentions) cache(null, target)
                        val showLoading = _state.value is BusinessInboxUiState.Loading || _state.value is BusinessInboxUiState.Error
                        fetch(target, showLoading)
                    } while (refreshRequested && isForeground)
                }
        }

        private var openedOn: BusinessInboxSection? = null

        /** Opens the inbox on [section] once for each opening: coming back from a chat keeps the section being read. */
        fun openOn(section: BusinessInboxSection?) {
            if (section != null && section != openedOn) selectSection(section)
            openedOn = section
        }

        fun selectSection(next: BusinessInboxSection) {
            if (_section.value == next) return
            refreshJob?.cancel()
            _section.value = next
            _state.value = cached(next) ?: BusinessInboxUiState.Loading
            refresh()
        }

        private suspend fun fetch(
            target: BusinessInboxSection,
            showLoading: Boolean = true,
        ) {
            if (showLoading) _state.value = BusinessInboxUiState.Loading
            when (target) {
                BusinessInboxSection.Messages -> fetchRooms()
                BusinessInboxSection.Mentions -> fetchMentions()
            }
        }

        private suspend fun fetchRooms() {
            val generation = ++roomsGeneration
            roomPageJob?.cancel()
            val previous = messagesState as? BusinessInboxUiState.LoadedRooms
            when (val result = readLoadedRooms(previous?.rooms?.size ?: 0)) {
                is NetworkResult.Success -> {
                    if (generation != roomsGeneration) return
                    _totalUnread.value = result.data.totalUnread ?: 0
                    nextRoomCursor = result.data.nextCursor
                    val rooms = result.data.rooms.map { projectRoom(it) }
                    apply(
                        if (rooms.isEmpty()) {
                            BusinessInboxUiState.Empty
                        } else {
                            BusinessInboxUiState.LoadedRooms(rooms, hasMore = result.data.hasMore && nextRoomCursor != null)
                        },
                        BusinessInboxSection.Messages,
                    )
                }
                is NetworkResult.Failure -> {
                    if (generation != roomsGeneration) return
                    if (result.error.refusesStoredCopy) {
                        nextRoomCursor = null
                        _totalUnread.value = 0
                    }
                    apply(
                        if (previous != null && !result.error.refusesStoredCopy) {
                            previous.copy(
                                loadingMore = false,
                                loadError = message(result.error, "Couldn't refresh messages."),
                                retryFromStart = true,
                            )
                        } else {
                            BusinessInboxUiState.Error(message(result.error, "Couldn't load messages."))
                        },
                        BusinessInboxSection.Messages,
                    )
                }
            }
        }

        /** Revalidate the loaded depth atomically so live updates do not collapse a paged inbox. */
        @Suppress("ReturnCount") // Failure, completed depth, and an invalid cursor each end the bounded read.
        private suspend fun readLoadedRooms(targetCount: Int): NetworkResult<BusinessInboxRoomsResponse> {
            val rooms = linkedMapOf<String, BusinessInboxRoomDto>()
            val seenCursors = mutableSetOf<String>()
            var cursor: String? = null
            do {
                when (val result = repository.rooms(businessId, before = cursor)) {
                    is NetworkResult.Failure -> return result
                    is NetworkResult.Success -> {
                        val page = result.data
                        page.rooms.forEach { rooms[it.id] = it }
                        cursor = page.nextCursor
                        if (rooms.size >= targetCount || !page.hasMore || cursor == null) {
                            return NetworkResult.Success(page.copy(rooms = rooms.values.toList()))
                        }
                        if (!seenCursors.add(cursor) || page.rooms.isEmpty()) return NetworkResult.Failure(NetworkError.RetriesExhausted)
                    }
                }
            } while (seenCursors.size <= (targetCount + 49) / 50)
            return NetworkResult.Failure(NetworkError.RetriesExhausted)
        }

        fun loadMoreRooms() {
            val previous = (messagesState as? BusinessInboxUiState.LoadedRooms)?.takeUnless { refreshJob?.isActive == true } ?: return
            if (previous.retryFromStart) {
                refresh()
                return
            }
            val cursor = nextRoomCursor ?: return
            if (!previous.hasMore || previous.loadingMore) return
            val generation = roomsGeneration
            apply(previous.copy(loadingMore = true, loadError = null), BusinessInboxSection.Messages)
            roomPageJob =
                viewModelScope.launch {
                    val result = repository.rooms(businessId, before = cursor)
                    if (generation != roomsGeneration || nextRoomCursor != cursor) return@launch
                    when (result) {
                        is NetworkResult.Success -> {
                            _totalUnread.value = result.data.totalUnread ?: _totalUnread.value
                            nextRoomCursor = result.data.nextCursor
                            val rows = (previous.rooms + result.data.rooms.map(::projectRoom)).associateBy { it.id }.values.toList()
                            apply(
                                BusinessInboxUiState.LoadedRooms(
                                    rows,
                                    hasMore = result.data.hasMore && nextRoomCursor != null && nextRoomCursor != cursor,
                                ),
                                BusinessInboxSection.Messages,
                            )
                        }
                        is NetworkResult.Failure -> {
                            if (result.error.refusesStoredCopy) {
                                nextRoomCursor = null
                                _totalUnread.value = 0
                                apply(
                                    BusinessInboxUiState.Error(message(result.error, "Couldn't load messages.")),
                                    BusinessInboxSection.Messages,
                                )
                            } else {
                                apply(
                                    previous.copy(
                                        loadingMore = false,
                                        loadError = message(result.error, "Couldn't load more messages."),
                                        retryFromStart = result.error.code == HTTP_BAD_REQUEST,
                                    ),
                                    BusinessInboxSection.Messages,
                                )
                            }
                        }
                    }
                }
        }

        private suspend fun fetchMentions() {
            when (val result = repository.matchedPosts(businessId)) {
                is NetworkResult.Success -> {
                    val mentions = result.data.posts.map { projectMention(it) }
                    apply(
                        // With no posts, the prompt to verify still shows.
                        if (mentions.isEmpty() && !result.data.verificationRequired) {
                            BusinessInboxUiState.Empty
                        } else {
                            BusinessInboxUiState.LoadedMentions(
                                mentions = mentions,
                                weeklyReplies = result.data.weeklyReplies,
                                canReplyAsBusiness = result.data.canReplyAsBusiness,
                                verificationRequired = result.data.verificationRequired,
                                attachmentChoices = result.data.attachmentChoices,
                            )
                        },
                        BusinessInboxSection.Mentions,
                    )
                }
                is NetworkResult.Failure ->
                    apply(
                        BusinessInboxUiState.Error(message(result.error, "Couldn't load mentions.")),
                        BusinessInboxSection.Mentions,
                    )
            }
        }

        private fun apply(
            next: BusinessInboxUiState,
            target: BusinessInboxSection,
        ) {
            cache(next, target)
            if (_section.value == target) _state.value = next
        }

        private fun cached(target: BusinessInboxSection): BusinessInboxUiState? =
            when (target) {
                BusinessInboxSection.Messages -> messagesState
                BusinessInboxSection.Mentions -> mentionsState
            }

        private fun cache(
            value: BusinessInboxUiState?,
            target: BusinessInboxSection,
        ) {
            when (target) {
                BusinessInboxSection.Messages -> messagesState = value
                BusinessInboxSection.Mentions -> mentionsState = value
            }
        }

        private fun message(
            error: NetworkError,
            fallback: String,
        ): String =
            when (error) {
                NetworkError.Forbidden -> "You don't have access to this business inbox."
                else -> error.message.ifBlank { fallback }
            }

        companion object {
            /** Pure projection of a room row (exposed for unit tests). */
            fun projectRoom(dto: BusinessInboxRoomDto): BusinessInboxRoom {
                val handle = MadeUpUsername.chosen(dto.otherParticipantUsername).orEmpty()
                val name =
                    dto.otherParticipantName?.takeIf { it.isNotEmpty() }
                        ?: dto.roomName?.takeIf { it.isNotEmpty() }
                        ?: if (handle.isEmpty()) "Conversation" else "@$handle"
                return BusinessInboxRoom(
                    id = dto.id,
                    title = name,
                    handle = handle,
                    preview = dto.lastMessagePreview.orEmpty(),
                    timeAgo = relativeTime(dto.lastMessageAt),
                    unreadCount = (dto.unreadCount ?: 0).coerceAtLeast(0),
                    avatarUrl = dto.otherParticipantIdentity?.avatarUrl?.takeIf { it.isNotBlank() },
                )
            }

            /** Pure projection of a matched-post row (exposed for unit tests). */
            fun projectMention(dto: BusinessMatchedPostDto): BusinessInboxMention {
                val likes = dto.likeCount ?: 0
                val comments = dto.commentCount ?: 0
                val parts = mutableListOf<String>()
                if (likes > 0) parts += "$likes like${if (likes == 1) "" else "s"}"
                if (comments > 0) parts += "$comments comment${if (comments == 1) "" else "s"}"
                return BusinessInboxMention(
                    id = dto.id,
                    authorName =
                        dto.creator?.name?.takeIf { it.isNotEmpty() }
                            ?: MadeUpUsername.chosen(dto.creator?.username)
                            ?: "Someone",
                    avatarUrl = dto.creator?.profilePictureUrl,
                    title = dto.title?.trim().orEmpty(),
                    body = dto.content?.trim().orEmpty(),
                    timeAgo = relativeTime(dto.createdAt),
                    engagement = parts.joinToString(" · "),
                    replyBasis = dto.replyBasis,
                    alreadyReplied = dto.alreadyReplied,
                    canReply = dto.canReply,
                )
            }

            /** "2h ago" / "3d ago"; empty when missing or unparseable. */
            fun relativeTime(iso: String?): String {
                if (iso.isNullOrEmpty()) return ""
                val instant =
                    try {
                        Instant.parse(iso)
                    } catch (_: Throwable) {
                        return ""
                    }
                val seconds = Duration.between(instant, Instant.now()).seconds
                return when {
                    seconds < 60 -> "just now"
                    seconds < 3_600 -> "${seconds / 60}m ago"
                    seconds < 86_400 -> "${seconds / 3_600}h ago"
                    seconds < 604_800 -> "${seconds / 86_400}d ago"
                    else -> "${seconds / 604_800}w ago"
                }
            }
        }
    }
