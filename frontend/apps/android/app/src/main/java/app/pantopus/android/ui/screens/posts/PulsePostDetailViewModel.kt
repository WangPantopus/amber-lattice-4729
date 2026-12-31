@file:Suppress("MagicNumber", "LongMethod", "PackageNaming", "TooGenericExceptionCaught", "TooManyFunctions", "LargeClass")

package app.pantopus.android.ui.screens.posts

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.core.identity.ProfileChanges
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.posts.BusinessReplyAttachmentRequest
import app.pantopus.android.data.api.models.posts.BusinessReplyOptionDto
import app.pantopus.android.data.api.models.posts.PostCommentDto
import app.pantopus.android.data.api.models.posts.PostCommentRequest
import app.pantopus.android.data.api.models.posts.PostDetailDto
import app.pantopus.android.data.api.models.posts.PostReactionEmoji
import app.pantopus.android.data.api.models.posts.PostReactionKind
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.displayMessage
import app.pantopus.android.data.api.net.refusesStoredCopy
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.data.pennames.PenNameRefusal
import app.pantopus.android.data.posts.BusinessReplyRules
import app.pantopus.android.data.posts.MatchedBusinessesRepository
import app.pantopus.android.data.posts.PostsRepository
import app.pantopus.android.data.posts.PulsePostsRefreshNotifier
import app.pantopus.android.data.pulse.PulseRepository
import app.pantopus.android.data.store.StoreKind
import app.pantopus.android.ui.components.IdentityPillar
import app.pantopus.android.ui.components.RefreshNotice
import app.pantopus.android.ui.screens.feed.pulse.PostStatus
import app.pantopus.android.ui.screens.feed.pulse.PulseMadeUpAuthor
import app.pantopus.android.ui.screens.feed.pulse.PulsePostCopy
import app.pantopus.android.ui.screens.feed.pulse.PulseQuotedCard
import app.pantopus.android.ui.screens.feed.pulse.PulseToastAction
import app.pantopus.android.ui.screens.feed.pulse.PulseToastActionFor
import app.pantopus.android.ui.screens.feed.pulse.pulseQuotedCard
import app.pantopus.android.ui.screens.pennames.PenNameVoice
import app.pantopus.android.ui.screens.profile.ProfilePinCopy
import app.pantopus.android.ui.screens.shared.content_detail.bodies.PostCommentRow
import app.pantopus.android.ui.screens.shared.content_detail.bodies.PostReactionCounts
import app.pantopus.android.ui.screens.shared.content_detail.headers.PostIntent
import app.pantopus.android.ui.screens.shared.media.PostMediaItem
import app.pantopus.android.ui.screens.shared.media.buildPostMediaItems
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import java.time.OffsetDateTime
import java.time.format.DateTimeFormatter
import javax.inject.Inject

/** Nav-arg key for the Pulse post ID. */
const val PULSE_POST_DETAIL_ID_KEY = "postId"

/** The post page was opened to reply (a card's "Reply" on Today's Around you): its reply box takes the keyboard. */
const val PULSE_POST_REPLY_KEY = "reply"

/** The comment a reply is being drafted against. */
data class PulseReplyTarget(
    val commentId: String,
    val authorName: String,
)

/** Render-ready payload for the Pulse post detail screen. */
data class PulsePostDetailContent(
    val post: PostDetailDto,
    val authorDisplayName: String,
    val authorAvatarUrl: String?,
    val authorIdentity: IdentityPillar,
    val authorVerified: Boolean,
    val timeAndLocality: String,
    /** Under an hour old, while the header still reads "Just now" or "Xm ago". */
    val postedWithinHour: Boolean,
    val intent: PostIntent,
    val media: List<PostMediaItem>,
    val reactions: PostReactionCounts,
    val comments: List<PostCommentRow>,
    val hiddenReplyCount: Int,
    /** How the post ended, or when a heads-up ends (S7): the pill under the author. */
    val status: PostStatus? = null,
    /** "Repost with your words": the quoted post's compact card under the text and media; null on an ordinary post. */
    val quoted: PulseQuotedCard? = null,
    /** Written under a made-up name: its name opens the small card, never a profile. Null on every other post. */
    val madeUp: PulseMadeUpAuthor? = null,
    /**
     * The voice the signed-in person already has in this conversation (one voice per conversation): the made-up name
     * when they wrote the post or a reply under it, their own name when they wrote either under it; null when they
     * haven't written here yet.
     */
    val replyVoice: PenNameVoice? = null,
)

/**
 * The voice [viewerId] already has in a conversation, from the thread as loaded (contract "One voice per
 * conversation"): a row with `viewer_is_author` (and `made_up_name`) is the made-up voice; a row whose `user_id` is the
 * viewer's with no `made_up_name` is the named one.
 */
internal fun conversationVoice(
    post: PostDetailDto,
    viewerId: String?,
): PenNameVoice? {
    val me = viewerId?.takeIf { it.isNotEmpty() }
    return when {
        post.isMadeUp && post.viewerIsAuthor == true -> PenNameVoice.MadeUp
        post.comments.any { it.isMadeUp && it.viewerIsAuthor == true } -> PenNameVoice.MadeUp
        me == null -> null
        !post.isMadeUp && post.userId == me -> PenNameVoice.Own
        post.comments.any { !it.isMadeUp && it.userId == me } -> PenNameVoice.Own
        else -> null
    }
}

/** Observed UI state for the Pulse post detail screen. */
sealed interface PulsePostDetailUiState {
    data object Loading : PulsePostDetailUiState

    data class Loaded(val content: PulsePostDetailContent) : PulsePostDetailUiState

    /** [retryable] is false when the post is gone or hidden (Try again can't help). */
    data class Error(val message: String, val retryable: Boolean = true) : PulsePostDetailUiState
}

/** `postAs` for a reply under the person's made-up name. */
private const val PEN_NAME_POST_AS = "pen_name"
private const val BUSINESS_POST_AS = "business"

internal const val POST_REPORT_SUBMITTED_TOAST = "Report submitted"
internal const val ASK_KEPT_OPEN_TOAST = "Kept open for 7 more days."
internal const val ASK_CLOSED_TOAST = "Question closed."

/** How far a thread of replies steps in: a reply to a reply to a reply sits three steps in, and deeper ones stay there. */
private const val MAX_REPLY_INDENT = 4

/** The success toasts on this screen; every other toast reports a failure. */
internal val POST_DETAIL_SUCCESS_TOASTS =
    setOf(
        POST_REPORT_SUBMITTED_TOAST,
        ASK_KEPT_OPEN_TOAST,
        ASK_CLOSED_TOAST,
        PulsePostCopy.SAVED,
        PulsePostCopy.UNSAVED,
        PulsePostCopy.REPOSTED,
        PulsePostCopy.REPOST_REMOVED,
    )

/** Loads + mutates a single Pulse post. */
@HiltViewModel
class PulsePostDetailViewModel
    @Inject
    constructor(
        private val repo: PostsRepository,
        private val authRepo: AuthRepository,
        private val postsRefresh: PulsePostsRefreshNotifier,
        private val matchedBusinessesRepo: MatchedBusinessesRepository,
        savedStateHandle: SavedStateHandle,
        /** Pulse's own routes: the asker's keep-open and close (S7). */
        private val pulseRepo: PulseRepository,
        /** Whether the reader is on a business's team at all, before asking which may reply (Wave B). */
        private val businessesRepo: BusinessesRepository,
    ) : ViewModel() {
        private val postId: String =
            requireNotNull(savedStateHandle[PULSE_POST_DETAIL_ID_KEY]) {
                "PulsePostDetailViewModel requires a '$PULSE_POST_DETAIL_ID_KEY' nav arg."
            }

        private val _state = MutableStateFlow<PulsePostDetailUiState>(PulsePostDetailUiState.Loading)
        val state: StateFlow<PulsePostDetailUiState> = _state.asStateFlow()

        /**
         * "Nearby Providers" — organically matched local businesses for this
         * post's `service_category`. Empty when the post has no category, is
         * older than the 30-day window, or nothing matched; the card is hidden
         * in all three cases, exactly like RN.
         */
        private val _nearbyProviders = MutableStateFlow<List<NearbyProviderRow>>(emptyList())
        val nearbyProviders: StateFlow<List<NearbyProviderRow>> = _nearbyProviders.asStateFlow()

        /** Wave B: verified businesses eligible to reply publicly on this Pulse post. */
        private val _businessReplyOptions = MutableStateFlow<List<BusinessReplyOptionDto>>(emptyList())
        val businessReplyOptions: StateFlow<List<BusinessReplyOptionDto>> = _businessReplyOptions.asStateFlow()

        private val _selectedReplyBusinessId = MutableStateFlow<String?>(null)
        val selectedReplyBusinessId: StateFlow<String?> = _selectedReplyBusinessId.asStateFlow()

        private val _selectedReplyAttachment = MutableStateFlow<BusinessReplyAttachmentRequest?>(null)
        val selectedReplyAttachment: StateFlow<BusinessReplyAttachmentRequest?> = _selectedReplyAttachment.asStateFlow()

        private val _likePending = MutableStateFlow(false)
        val likePending: StateFlow<Boolean> = _likePending.asStateFlow()
        private val _savePending = MutableStateFlow(false)
        val savePending: StateFlow<Boolean> = _savePending.asStateFlow()

        private var reactionRevision = 0L
        private var composerRevision = 0L
        private var pendingComment: PostCommentRequest? = null
        private val _composerText = MutableStateFlow("")
        val composerText: StateFlow<String> = _composerText.asStateFlow()

        private val _isSendingComment = MutableStateFlow(false)
        val isSendingComment: StateFlow<Boolean> = _isSendingComment.asStateFlow()

        private val _toastMessage = MutableStateFlow<String?>(null)
        val toastMessage: StateFlow<String?> = _toastMessage.asStateFlow()

        /** "View" on the "Saved." toast (contract §5), shown while the toast says its words. */
        private val _toastAction = MutableStateFlow<PulseToastActionFor?>(null)
        val toastAction: StateFlow<PulseToastActionFor?> = _toastAction.asStateFlow()

        private val _showsOverflowMenu = MutableStateFlow(false)

        /**
         * Bound to the screen's overflow modal — Save / Repost / Edit /
         * Delete / Report per ownership.
         */
        val showsOverflowMenu: StateFlow<Boolean> = _showsOverflowMenu.asStateFlow()

        /** True once the post is deleted — the screen pops back. */
        private val _didDeletePost = MutableStateFlow(false)
        val didDeletePost: StateFlow<Boolean> = _didDeletePost.asStateFlow()

        /** Bookmark state — seeded from the wire, toggled optimistically. */
        private val _isSaved = MutableStateFlow(false)
        val isSaved: StateFlow<Boolean> = _isSaved.asStateFlow()

        /** Repost state — seeded from the wire, toggled optimistically. */
        private val _isReposted = MutableStateFlow(false)
        val isReposted: StateFlow<Boolean> = _isReposted.asStateFlow()

        /** The post shows from its feed card (Instant Screens) and its comments are still loading. */
        private val _commentsLoading = MutableStateFlow(false)
        val commentsLoading: StateFlow<Boolean> = _commentsLoading.asStateFlow()

        /** Comment being replied to — drives the composer banner. */
        private val _replyTarget = MutableStateFlow<PulseReplyTarget?>(null)
        val replyTarget: StateFlow<PulseReplyTarget?> = _replyTarget.asStateFlow()

        private val showingAllReplies = MutableStateFlow(false)

        private val maxInitialReplies = 3

        /**
         * True when the signed-in user authored the post on screen. The
         * screen uses this to gate the Edit / Delete overflow actions.
         */
        /**
         * Your own post: whether it's pinned to your profile (PRF step 5); null hides the menu item. A plan's post never
         * shows on a profile, so the server refuses its pin (iOS hides it too).
         */
        val profilePinned: Boolean?
            get() =
                (_state.value as? PulsePostDetailUiState.Loaded)?.content?.post?.profilePinned?.takeIf {
                    isOwner && !isPlanPost
                }

        private var pinPending = false
        private var deletingPost = false
        private var reportingPost = false
        private val likingComments = mutableSetOf<String>()
        private val deletingComments = mutableSetOf<String>()
        private val reportingComments = mutableSetOf<String>()

        /** "Pin to profile" / "Unpin from profile"; a 4th pin shows the server's sentence. */
        fun toggleProfilePin() {
            if (pinPending) return
            val pinned = profilePinned ?: return
            pinPending = true
            dismissOverflowMenu()
            viewModelScope.launch {
                try {
                    when (val result = repo.setProfilePin(postId, !pinned)) {
                        is NetworkResult.Success -> {
                            _toastMessage.value = if (result.data.profilePinned) ProfilePinCopy.PINNED else ProfilePinCopy.UNPINNED
                            ProfileChanges.notifyChanged()
                            postsRefresh.notifyPostsDidChange()
                            load()
                        }
                        is NetworkResult.Failure -> _toastMessage.value = result.error.displayMessage(ProfilePinCopy.FAILED)
                    }
                } finally {
                    pinPending = false
                }
            }
        }

        val isOwner: Boolean
            get() {
                val loaded = _state.value as? PulsePostDetailUiState.Loaded ?: return false
                val signedIn = authRepo.state.value as? AuthRepository.State.SignedIn ?: return false
                return loaded.content.post.userId == signedIn.user.id
            }

        /**
         * A plan's own post (Plans marks it `post_metadata.plan`): the author's menu opens the plan, where Change and
         * Cancel tell everyone, instead of Edit post and Delete post (the server refuses both for a plan's post).
         */
        val isPlanPost: Boolean
            get() = (_state.value as? PulsePostDetailUiState.Loaded)?.content?.post?.isPlanPost == true

        /** Opens this post's plan on the Plans tab (the `/plans/<id>` link path). */
        fun openPlan() {
            dismissOverflowMenu()
            DeepLinkRouter.handle("/plans/$postId")
        }

        private val signedInUser get() = (authRepo.state.value as? AuthRepository.State.SignedIn)?.user

        private val signedInUserId: String?
            get() = signedInUser?.id

        /** Whoever is signed in, as the reply box shows them. */
        val ownName: String get() = signedInUser?.displayName?.takeIf { it.isNotBlank() } ?: "You"
        val ownPictureUrl: String? get() = signedInUser?.avatarUrl

        private var keptOpen = false
        private var endingAsk = false

        /** The asker's own Ask that hasn't ended (S7): no resolution, not solved or archived, not past its end. */
        private val isOwnOpenAsk: Boolean
            get() {
                // Keep open and Close came with the Pulse redesign; the October 13 page has neither.
                if (!LaunchFeatures.pulseRedesign) return false
                val post = (_state.value as? PulsePostDetailUiState.Loaded)?.content?.post ?: return false
                if (!isOwner || post.postType != "ask_local" || post.resolution != null) return false
                if (post.archivedAt != null || (post.state != null && post.state != "open")) return false
                return PostStatus.askWindowIsOpen(post.createdAt, post.expiresAt)
            }

        /** "Keep open 7 more days": once per Ask (S7). */
        val canKeepOpen: Boolean
            get() {
                val post = (_state.value as? PulsePostDetailUiState.Loaded)?.content?.post
                return isOwnOpenAsk && !keptOpen && post?.lifecycleMetadata?.keptOpenAt.isNullOrBlank()
            }

        /** "Close" (S7). */
        val canCloseAsk: Boolean get() = isOwnOpenAsk

        private val _confirmingClose = MutableStateFlow(false)

        /** "Close this question?" is on screen. */
        val confirmingClose: StateFlow<Boolean> = _confirmingClose.asStateFlow()

        /** "Keep open 7 more days" (contract 2.12); a refusal shows the server's sentence. */
        fun keepOpen() {
            if (endingAsk) return
            endingAsk = true
            _showsOverflowMenu.value = false
            viewModelScope.launch {
                try {
                    when (val result = pulseRepo.keepOpen(postId)) {
                        is NetworkResult.Success -> {
                            keptOpen = true
                            _toastMessage.value = ASK_KEPT_OPEN_TOAST
                            fetch(force = true)
                        }
                        is NetworkResult.Failure -> {
                            if (PulseRepository.refusalCode(result.error) == PulseRepository.ALREADY_KEPT_OPEN) keptOpen = true
                            _toastMessage.value = result.error.displayMessage("Couldn't keep it open. Try again.")
                            fetch(force = true)
                        }
                    }
                } finally {
                    endingAsk = false
                }
            }
        }

        fun beginCloseAsk() {
            _showsOverflowMenu.value = false
            _confirmingClose.value = true
        }

        fun cancelCloseAsk() {
            _confirmingClose.value = false
        }

        /** The confirmed "Close" (contract 2.12): the Ask ends and leaves Pulse; My posts can restore it. */
        fun closeAsk() {
            if (endingAsk) return
            endingAsk = true
            _confirmingClose.value = false
            viewModelScope.launch {
                try {
                    when (val result = pulseRepo.close(postId)) {
                        is NetworkResult.Success -> {
                            _toastMessage.value = ASK_CLOSED_TOAST
                            // A list still showing it (the feed it was opened from) drops it; My posts files it as ended.
                            postsRefresh.notifyPostEnded(postId)
                            fetch(force = true)
                        }
                        is NetworkResult.Failure -> {
                            _toastMessage.value = result.error.displayMessage("Couldn't close it. Try again.")
                            fetch(force = true)
                        }
                    }
                } finally {
                    endingAsk = false
                }
            }
        }

        /** The screen observes post changes only while it is visible. */
        val postChanges = postsRefresh.ticks
        private val _refreshing = MutableStateFlow(false)
        val refreshing: StateFlow<Boolean> = _refreshing.asStateFlow()
        private val _refreshNotice = MutableStateFlow<RefreshNotice?>(null)
        val refreshNotice: StateFlow<RefreshNotice?> = _refreshNotice.asStateFlow()

        init {
            showStoredCopy()
        }

        /** The stored post, or its feed card, in the first frame (Instant Screens); the read follows in [load]. */
        private fun showStoredCopy() {
            val copy = repo.detailCopy(postId)
            val post = copy.data?.post ?: return
            _isSaved.value = post.userHasSaved
            _isReposted.value = post.userHasReposted
            _commentsLoading.value = copy.fetchedAt == 0L
            _state.value = PulsePostDetailUiState.Loaded(rebuildContent(post))
        }

        fun openOverflowMenu() {
            _showsOverflowMenu.value = true
        }

        fun dismissOverflowMenu() {
            _showsOverflowMenu.value = false
        }

        /** Entry and every return: reads only when the stored post is out of date (1 minute) or a card stood in. */
        fun load() {
            viewModelScope.launch { fetch(force = false) }
        }

        /** Retry: reads now; the skeleton only when nothing is on screen. */
        fun refresh() {
            if (_refreshing.value) return
            _refreshing.value = _state.value is PulsePostDetailUiState.Loaded
            if (!_refreshing.value) _state.value = PulsePostDetailUiState.Loading
            viewModelScope.launch {
                try {
                    fetch(force = true)
                } finally {
                    _refreshing.value = false
                }
            }
        }

        /** Refetch without dropping to the loading state (pull-to-refresh, a post changed elsewhere). */
        suspend fun refetchInPlace() {
            fetch(force = true)
        }

        fun setComposerText(text: String) {
            if (text != _composerText.value) composerRevision += 1
            if (text.isEmpty()) pendingComment = null
            _composerText.value = text
        }

        fun dismissToast() {
            _toastMessage.value = null
            _toastAction.value = null
        }

        /** Something a tap here asked for couldn't be done (a business's "Message" chip). */
        fun showProblem(message: String) {
            _toastMessage.value = message
        }

        /**
         * The quoted post's page opens from its card: its copy goes in the store first (Instant Screens), as a feed card
         * tapped does.
         */
        fun seedQuotedPost(postId: String) {
            val loaded = (_state.value as? PulsePostDetailUiState.Loaded)?.content?.post ?: return
            val quoted = loaded.quotedPost?.takeIf { it.available }?.post ?: return
            if (quoted.id == postId) repo.seedDetail(quoted)
        }

        fun showMoreReplies() {
            val loaded = _state.value as? PulsePostDetailUiState.Loaded ?: return
            showingAllReplies.value = true
            _state.value = PulsePostDetailUiState.Loaded(rebuildContent(loaded.content.post))
        }

        /** Start drafting a reply to [commentId]. */
        fun beginReply(
            commentId: String,
            authorName: String,
        ) {
            composerRevision += 1
            _replyTarget.value = PulseReplyTarget(commentId = commentId, authorName = authorName)
        }

        /** Clear the reply banner without losing typed text. */
        fun cancelReply() {
            composerRevision += 1
            _replyTarget.value = null
        }

        /**
         * The emoji tapped under the post (a chip, or the picker's): it becomes the signed-in person's reaction, or
         * takes theirs away when it already is. Shown at once, then the server's counts; rolled back on failure. A tap
         * while one is pending does nothing; an Event's reaction is its Going ([tapReaction]).
         */
        fun chooseReaction(emoji: PostReactionEmoji) {
            val loaded = _state.value as? PulsePostDetailUiState.Loaded ?: return
            val initialReactions = loaded.content.reactions
            if (initialReactions.kind != PostReactionKind.Emoji || _likePending.value) return
            _likePending.value = true
            reactionRevision++
            val next = initialReactions.emoji.afterPicking(emoji)
            val optimistic = PostReactionCounts.emoji(initialReactions.emoji.withMine(next))
            _state.value = PulsePostDetailUiState.Loaded(loaded.content.copy(reactions = optimistic))

            viewModelScope.launch {
                try {
                    when (val result = repo.setReaction(postId, next)) {
                        is NetworkResult.Success -> {
                            val reconciled = PostReactionCounts.emoji(optimistic.emoji.settled(result.data))
                            _state.update { current ->
                                (current as? PulsePostDetailUiState.Loaded)?.let {
                                    PulsePostDetailUiState.Loaded(it.content.copy(reactions = reconciled))
                                } ?: current
                            }
                            // Lists showing this post (the Pulse feed) refetch, so their card isn't left stale.
                            postsRefresh.notifyPostsDidChange()
                        }
                        is NetworkResult.Failure -> {
                            _toastMessage.value = "Couldn't update your reaction"
                            _state.update { current ->
                                (current as? PulsePostDetailUiState.Loaded)?.let {
                                    PulsePostDetailUiState.Loaded(it.content.copy(reactions = initialReactions))
                                } ?: current
                            }
                        }
                    }
                } finally {
                    _likePending.value = false
                    reactionRevision++
                    load()
                }
            }
        }

        /** Tap an Event's Going: the like toggle, optimistic. Every other post takes an emoji ([chooseReaction]). */
        fun tapReaction() {
            val loaded = _state.value as? PulsePostDetailUiState.Loaded ?: return
            if (loaded.content.reactions.kind != PostReactionKind.Going || _likePending.value) return
            _likePending.value = true
            reactionRevision++
            val initialReactions = loaded.content.reactions
            val wasOn = initialReactions.isOn
            val optimistic =
                initialReactions.copy(
                    likeCount = if (wasOn) (initialReactions.likeCount - 1).coerceAtLeast(0) else initialReactions.likeCount + 1,
                    isOn = !wasOn,
                )
            _state.value = PulsePostDetailUiState.Loaded(loaded.content.copy(reactions = optimistic))

            viewModelScope.launch {
                try {
                    when (val result = repo.toggleLike(postId, liked = !wasOn)) {
                        is NetworkResult.Success -> {
                            val reconciled = optimistic.copy(likeCount = result.data.likeCount, isOn = result.data.liked)
                            _state.update { current ->
                                (current as? PulsePostDetailUiState.Loaded)?.let {
                                    PulsePostDetailUiState.Loaded(it.content.copy(reactions = reconciled))
                                } ?: current
                            }
                            // Lists showing this post (the Pulse feed) refetch, so their card isn't left stale.
                            postsRefresh.notifyPostsDidChange()
                        }
                        is NetworkResult.Failure -> {
                            _toastMessage.value = "Couldn't update your reaction"
                            _state.update { current ->
                                (current as? PulsePostDetailUiState.Loaded)?.let {
                                    PulsePostDetailUiState.Loaded(
                                        it.content.copy(reactions = initialReactions),
                                    )
                                } ?: current
                            }
                        }
                    }
                } finally {
                    _likePending.value = false
                    reactionRevision++
                    load()
                }
            }
        }

        /** Toggle the heart on one comment — optimistic with rollback. */
        fun toggleCommentLike(commentId: String) {
            if (!likingComments.add(commentId)) return
            val loaded = _state.value as? PulsePostDetailUiState.Loaded
            val index = loaded?.content?.comments?.indexOfFirst { it.id == commentId } ?: -1
            if (loaded == null || index < 0) {
                likingComments.remove(commentId)
                return
            }
            val original = loaded.content.comments[index]
            val toggled = !original.userReacted
            val optimisticRow =
                original.copy(
                    userReacted = toggled,
                    reactionCount = (original.reactionCount + if (toggled) 1 else -1).coerceAtLeast(0),
                )
            applyCommentRow(index, optimisticRow)

            viewModelScope.launch {
                try {
                    when (val result = repo.toggleCommentLike(postId, commentId, liked = toggled)) {
                        is NetworkResult.Success -> {
                            val current = _state.value as? PulsePostDetailUiState.Loaded ?: return@launch
                            val rIndex = current.content.comments.indexOfFirst { it.id == commentId }
                            if (rIndex >= 0) {
                                applyCommentRow(
                                    rIndex,
                                    current.content.comments[rIndex].copy(
                                        userReacted = result.data.liked,
                                        reactionCount = result.data.likeCount,
                                    ),
                                )
                            }
                        }
                        is NetworkResult.Failure -> {
                            _toastMessage.value = "Couldn't update the comment"
                            val current = _state.value as? PulsePostDetailUiState.Loaded ?: return@launch
                            val rIndex = current.content.comments.indexOfFirst { it.id == commentId }
                            if (rIndex >= 0) applyCommentRow(rIndex, original)
                        }
                    }
                } finally {
                    likingComments.remove(commentId)
                }
            }
        }

        /** Delete the signed-in user's own comment, then refetch. */
        fun deleteComment(commentId: String) {
            if (!deletingComments.add(commentId)) return
            viewModelScope.launch {
                try {
                    when (repo.deleteComment(postId, commentId)) {
                        is NetworkResult.Success -> {
                            fetch(force = true)
                            // A business's reply taken away may be written again.
                            if (_businessReplyOptions.value.isNotEmpty()) loadBusinessReplyOptions()
                        }
                        is NetworkResult.Failure -> _toastMessage.value = "Couldn't delete the comment"
                    }
                } finally {
                    deletingComments.remove(commentId)
                }
            }
        }

        /** Author-only post delete — flips [didDeletePost] on success. */
        fun deletePost() {
            if (deletingPost) return
            deletingPost = true
            viewModelScope.launch {
                try {
                    when (repo.deletePost(postId)) {
                        is NetworkResult.Success -> {
                            postsRefresh.notifyPostEnded(postId)
                            _didDeletePost.value = true
                        }
                        is NetworkResult.Failure -> _toastMessage.value = "Couldn't delete the post"
                    }
                } finally {
                    deletingPost = false
                }
            }
        }

        /** Flag the post with one of the report reasons. */
        fun reportPost(reason: String) {
            if (reportingPost) return
            reportingPost = true
            viewModelScope.launch {
                try {
                    when (repo.report(postId, reason)) {
                        is NetworkResult.Success -> _toastMessage.value = POST_REPORT_SUBMITTED_TOAST
                        is NetworkResult.Failure -> _toastMessage.value = "Couldn't submit the report"
                    }
                } finally {
                    reportingPost = false
                }
            }
        }

        /** Flag someone else's reply with one of the post's report reasons. */
        fun reportComment(
            commentId: String,
            reason: String,
        ) {
            if (!reportingComments.add(commentId)) return
            viewModelScope.launch {
                try {
                    when (repo.reportComment(postId, commentId, reason)) {
                        is NetworkResult.Success -> _toastMessage.value = POST_REPORT_SUBMITTED_TOAST
                        is NetworkResult.Failure -> _toastMessage.value = "Couldn't submit the report"
                    }
                } finally {
                    reportingComments.remove(commentId)
                }
            }
        }

        /** Toggle Save — optimistic with reconcile/rollback; "Saved." comes with "View" (contract §5). */
        fun toggleSave() {
            if (_savePending.value) return
            _savePending.value = true
            reactionRevision++
            val before = _isSaved.value
            _isSaved.value = !before
            viewModelScope.launch {
                try {
                    when (val result = repo.toggleSave(postId, saved = !before)) {
                        is NetworkResult.Success -> {
                            _isSaved.value = result.data.saved
                            if (result.data.saved) {
                                _toastAction.value = PulseToastActionFor(PulsePostCopy.SAVED, PulseToastAction.ViewSaved)
                                _toastMessage.value = PulsePostCopy.SAVED
                            } else {
                                _toastMessage.value = PulsePostCopy.UNSAVED
                            }
                            // A stale card's next tap would undo this save: lists showing the post refetch.
                            postsRefresh.notifyPostsDidChange()
                        }
                        is NetworkResult.Failure -> {
                            _isSaved.value = before
                            _toastMessage.value = PulsePostCopy.SAVE_FAILED
                        }
                    }
                } finally {
                    _savePending.value = false
                    reactionRevision++
                    load()
                }
            }
        }

        private var reposting = false

        /** "Repost" / "Undo repost" in the Repost chooser — optimistic with reconcile/rollback (contract §1–§2). */
        fun toggleRepost() {
            if (reposting) return
            reposting = true
            val before = _isReposted.value
            _isReposted.value = !before
            viewModelScope.launch {
                try {
                    when (val result = repo.share(postId, shareType = "repost", reposted = !before)) {
                        is NetworkResult.Success -> {
                            val reposted = result.data.reposted ?: !before
                            _isReposted.value = reposted
                            _toastMessage.value = if (reposted) PulsePostCopy.REPOSTED else PulsePostCopy.REPOST_REMOVED
                            postsRefresh.notifyPostsDidChange()
                        }
                        is NetworkResult.Failure -> {
                            _isReposted.value = before
                            _toastMessage.value = PulsePostCopy.REPOST_FAILED
                        }
                    }
                } finally {
                    reposting = false
                }
            }
        }

        private var sharingPost = false

        /** Recheck permission before exposing the link; the audience may have narrowed since this page loaded. */
        fun shareExternally(onReady: (String, () -> Unit) -> Boolean) {
            val actor = signedInUserId ?: return
            val post = (_state.value as? PulsePostDetailUiState.Loaded)?.content?.post ?: return
            if (sharingPost || !post.canShareExternally) return
            sharingPost = true
            viewModelScope.launch {
                try {
                    when (val result = repo.share(postId, shareType = "external", checkOnly = true)) {
                        is NetworkResult.Success -> {
                            val current = (_state.value as? PulsePostDetailUiState.Loaded)?.content?.post
                            if (signedInUserId == actor && current?.canShareExternally == true) {
                                val opened =
                                    result.data.canShare == true &&
                                        onReady("https://www.pantopus.com/posts/$postId") { recordCompletedShare(actor) }
                                if (!opened) _toastMessage.value = "Couldn't share this post. Try again."
                            }
                        }
                        is NetworkResult.Failure ->
                            _toastMessage.value = result.error.displayMessage("Couldn't share this post. Try again.")
                    }
                } finally {
                    sharingPost = false
                }
            }
        }

        private fun recordCompletedShare(actor: String) {
            if (signedInUserId != actor) return
            viewModelScope.launch {
                when (repo.share(postId, shareType = "external")) {
                    is NetworkResult.Success -> Unit
                    is NetworkResult.Failure ->
                        if (signedInUserId == actor) _toastMessage.value = "Couldn't update the share count."
                }
            }
        }

        /** The reply box's "Post as" chose the made-up name. */
        private var replyUnderPenName = false

        private val _penNameNeeded = MutableStateFlow(false)

        /** The server answered `PEN_NAME_NEEDED`: the screen opens the name screen. */
        val penNameNeeded: StateFlow<Boolean> = _penNameNeeded.asStateFlow()

        /** "Post as" in the reply box: the reply goes out under the made-up name ([on]) or the person's own. */
        fun setReplyUnderPenName(on: Boolean) {
            replyUnderPenName = on
        }

        fun consumePenNameNeeded() {
            _penNameNeeded.value = false
        }

        /** Wave B: load verified business reply options for this post. */
        fun loadBusinessReplyOptions() {
            viewModelScope.launch {
                // Most people are on no business's team: only someone who is asks which of their businesses may reply
                // here. Their teams come through the screens' store (fresh 10 minutes), not a request with every post.
                if (businessesRepo.myBusinessesStored().data?.businesses?.isEmpty() == true) return@launch
                when (val result = repo.businessReplyOptions(postId)) {
                    is NetworkResult.Success -> _businessReplyOptions.value = result.data.options
                    is NetworkResult.Failure -> Unit
                }
            }
        }

        /** Wave B: switch reply identity between personal (`null`) and a verified business. */
        fun selectReplyBusiness(businessId: String?) {
            if (_selectedReplyBusinessId.value != businessId) {
                composerRevision += 1
                pendingComment = null
                _selectedReplyBusinessId.value = businessId
                _selectedReplyAttachment.value = null
            }
        }

        /** Wave B: attach or clear the single verified Pantopus action on a business reply. */
        fun selectReplyAttachment(attachment: BusinessReplyAttachmentRequest?) {
            composerRevision += 1
            pendingComment = null
            _selectedReplyAttachment.value = attachment
        }

        /** Submit the composer's current text — threaded under the reply target when set. */
        fun sendComment() {
            val body = _composerText.value.trim()
            if (body.isEmpty() || _isSendingComment.value) return
            val selectedBizId = _selectedReplyBusinessId.value
            val req = buildCommentRequest(body, selectedBizId) ?: return
            pendingComment = req
            val submittedRevision = composerRevision
            _isSendingComment.value = true
            viewModelScope.launch {
                try {
                    when (val result = repo.createComment(postId, req)) {
                        is NetworkResult.Success -> {
                            pendingComment = null
                            if (submittedRevision == composerRevision) {
                                _composerText.value = ""
                                _replyTarget.value = null
                                _selectedReplyAttachment.value = null
                            }
                            fetch(force = true)
                            if (selectedBizId != null) loadBusinessReplyOptions()
                        }
                        is NetworkResult.Failure -> {
                            // A made-up-name refusal's sentence shows as it is; PEN_NAME_NEEDED opens the name screen.
                            val refusal = PenNameRefusal.from(result.error)
                            if (refusal?.code == PenNameRefusal.NEEDED) _penNameNeeded.value = true
                            _toastMessage.value = refusal?.message ?: result.error.displayMessage("Couldn't post your comment. Try again.")
                        }
                    }
                } finally {
                    _isSendingComment.value = false
                }
            }
        }

        private fun buildCommentRequest(
            body: String,
            selectedBizId: String?,
        ): PostCommentRequest? {
            if (selectedBizId != null) {
                val invalid = BusinessReplyRules.problem(body)
                if (invalid != null) {
                    _toastMessage.value = invalid
                    return null
                }
            }
            val parentId = _replyTarget.value?.commentId
            val postAs =
                when {
                    selectedBizId != null -> BUSINESS_POST_AS
                    replyUnderPenName -> PEN_NAME_POST_AS
                    else -> null
                }
            val attachment = if (selectedBizId != null) _selectedReplyAttachment.value else null
            return pendingComment?.takeIf {
                it.comment == body &&
                    it.parentCommentId == parentId &&
                    it.postAs == postAs &&
                    it.businessId == selectedBizId &&
                    it.attachment == attachment
            }
                ?: PostCommentRequest(
                    comment = body,
                    parentCommentId = parentId,
                    clientRequestId = java.util.UUID.randomUUID().toString(),
                    postAs = postAs,
                    businessId = selectedBizId,
                    attachment = attachment,
                )
        }

        // MARK: - Internal helpers

        private fun applyCommentRow(
            index: Int,
            row: PostCommentRow,
        ) {
            _state.update { current ->
                val loaded = current as? PulsePostDetailUiState.Loaded ?: return@update current
                val rows = loaded.content.comments.toMutableList().also { it[index] = row }
                PulsePostDetailUiState.Loaded(loaded.content.copy(comments = rows))
            }
        }

        /**
         * Reads the post through the screens' store. A failed read keeps what's on screen (the stored post, or the
         * feed card with a note that the comments didn't load); the server's refusal (deleted, or no longer visible to
         * you) shows its answer.
         */
        private suspend fun fetch(force: Boolean) {
            val revision = reactionRevision
            val asked = System.currentTimeMillis()
            val stored = repo.detailStored(postId, force)
            _refreshNotice.value = RefreshNotice(stored.fetchedAt, ::refresh).takeIf { stored.showsRefreshFailure(StoreKind.POST) }
            val failure = stored.failure
            val gone = failure.refusesStoredCopy
            // Refusals always clear content; an older read cannot undo a pending or just-confirmed tap.
            val editInFlight = _likePending.value || _savePending.value
            if (!gone && (revision != reactionRevision || editInFlight)) return
            val detail = stored.data
            if (detail != null && !gone) {
                _commentsLoading.value = false
                _isSaved.value = detail.post.userHasSaved
                _isReposted.value = detail.post.userHasReposted
                _state.value = PulsePostDetailUiState.Loaded(rebuildContent(detail.post))
                // Read just now, not the stored copy: a list's card says the same on the way back ("1 answer", "solved").
                if (stored.fetchedAt >= asked) postsRefresh.notifyPostSeen(detail.post.asSeen())
                if (failure != null && force) _toastMessage.value = friendlyMessage(failure)
                return
            }
            if (failure == null) return
            if (!gone && _state.value is PulsePostDetailUiState.Loaded) {
                // Only the feed card is on screen.
                _commentsLoading.value = false
                _toastMessage.value = "Couldn't load the comments. Pull down to try again."
                return
            }
            val wasGone = (_state.value as? PulsePostDetailUiState.Error)?.retryable == false
            _commentsLoading.value = false
            _state.value = PulsePostDetailUiState.Error(message = friendlyMessage(failure), retryable = !gone)
            // Gone (deleted, or no longer visible to you): a list still showing its card drops it.
            // Only on the way into this state: this screen refetches on the same signal.
            if (gone && !wasGone) postsRefresh.notifyPostEnded(postId)
        }

        /**
         * `GET /api/posts/:id/matched-businesses?cached=true`
         * (`backend/routes/posts.js:2550`). Best-effort — a failure just hides
         * the card rather than failing the post. Kicked from its own
         * `LaunchedEffect` so the card never blocks (or fails) the post itself.
         */
        fun loadNearbyProviders() {
            // Launch cuts #6/#4 hide the card (business discovery and broad provider search): nothing is asked for it.
            if (!(LaunchFeatures.businessDirectory && LaunchFeatures.openGigs)) return
            viewModelScope.launch { fetchNearbyProviders() }
        }

        private suspend fun fetchNearbyProviders() {
            _nearbyProviders.value =
                when (val result = matchedBusinessesRepo.matchedBusinesses(postId)) {
                    is NetworkResult.Success ->
                        result.data.businesses.mapNotNull { NearbyProviderFormat.row(it) }
                    is NetworkResult.Failure -> emptyList()
                }
        }

        private fun rebuildContent(post: PostDetailDto): PulsePostDetailContent {
            val (rows, hidden) = buildCommentRows(post.comments)
            val identity = mapAccountType(post.creator?.accountType)
            // A made-up name's post: its name and drawn picture (the identity projection), and the writer's "(you)".
            val madeUp =
                post.penNameId?.let { id ->
                    val badges = post.author?.badges
                    PulseMadeUpAuthor(
                        penNameId = id,
                        isYou = post.viewerIsAuthor == true || post.author?.isYou == true,
                        verifiedHome = badges == null || "verified_home" in badges,
                    )
                }
            val author = if (madeUp != null) post.author ?: post.creator else post.creator
            return PulsePostDetailContent(
                post = post,
                madeUp = madeUp,
                replyVoice = conversationVoice(post, signedInUserId),
                authorDisplayName = author?.displayName ?: "Pantopus user",
                authorAvatarUrl = author?.avatarUrl ?: author?.profilePictureUrl,
                authorIdentity = identity,
                // TODO(backend): backend `CREATOR_SELECT` for posts does
                // not include the `verified` column today, so the post
                // header can never show a verified badge. Wire this up
                // once feedService.js#CREATOR_SELECT joins `verified`.
                authorVerified = false,
                timeAndLocality =
                    formatTimeAndLocality(
                        createdAt = post.createdAt,
                        locality = post.locationName ?: post.creator?.locality ?: post.home?.city,
                    ),
                postedWithinHour = postedWithinHour(post.createdAt),
                intent = PostIntent.from(post.purpose, post.postType),
                media =
                    buildPostMediaItems(
                        urls = post.mediaUrls,
                        types = post.mediaTypes,
                        thumbnails = post.mediaThumbnails,
                        liveUrls = post.mediaLiveUrls,
                    ),
                reactions =
                    when (val kind = PostReactionKind.fromPostType(post.postType)) {
                        PostReactionKind.Going -> PostReactionCounts(kind = kind, likeCount = post.likeCount, isOn = post.userHasLiked)
                        PostReactionKind.Emoji -> PostReactionCounts.emoji(post.reactionSummary)
                    },
                comments = rows,
                hiddenReplyCount = hidden,
                // No status word on the October 13 page (the Pulse redesign off).
                status =
                    PostStatus
                        .of(
                            postType = post.postType,
                            state = post.state,
                            resolution = post.resolution,
                            expiresAt = post.expiresAt.takeIf { post.archivedAt == null },
                            goingCount = post.likeCount,
                        )?.takeIf { LaunchFeatures.pulseRedesign },
                quoted = pulseQuotedCard(post.quotedPost),
            )
        }

        private fun mapAccountType(type: String?): IdentityPillar =
            when (type) {
                "business" -> IdentityPillar.Business
                "home" -> IdentityPillar.Home
                else -> IdentityPillar.Personal
            }

        private fun buildCommentRows(comments: List<PostCommentDto>): Pair<List<PostCommentRow>, Int> {
            val visible = comments.filter { !it.isDeleted }
            val topLevel = visible.filter { it.parentCommentId == null }
            val repliesByParent =
                visible.filter { it.parentCommentId != null }
                    .groupBy { it.parentCommentId ?: "" }
                    .mapValues { (_, list) -> list.sortedBy { it.createdAt } }

            val rows = mutableListOf<PostCommentRow>()
            var visibleReplyCount = 0
            var totalReplyCount = 0

            for (parent in topLevel) {
                rows += rowFrom(parent, indent = 0)
                // Reply is available on every row. Each reply follows the one it answers, oldest first, one step
                // further in (founder 2026-11-15: threads of threads read as threads).
                val replies = mutableListOf<Pair<PostCommentDto, Int>>()
                val pending = ArrayDeque(repliesByParent[parent.id].orEmpty().asReversed().map { it to 1 })
                val visited = mutableSetOf(parent.id)
                while (pending.isNotEmpty()) {
                    val (reply, depth) = pending.removeLast()
                    if (!visited.add(reply.id)) continue
                    replies += reply to depth
                    pending.addAll(repliesByParent[reply.id].orEmpty().asReversed().map { it to depth + 1 })
                }
                totalReplyCount += replies.size
                val cap =
                    if (showingAllReplies.value) {
                        replies.size
                    } else {
                        minOf(maxInitialReplies, replies.size)
                    }
                for ((reply, depth) in replies.take(cap)) {
                    rows += rowFrom(reply, indent = minOf(depth, MAX_REPLY_INDENT))
                    visibleReplyCount++
                }
            }
            val hidden =
                if (showingAllReplies.value) {
                    0
                } else {
                    (totalReplyCount - visibleReplyCount).coerceAtLeast(0)
                }
            return rows to hidden
        }

        private fun rowFrom(
            comment: PostCommentDto,
            indent: Int,
        ): PostCommentRow {
            val isBusinessComment =
                comment.identityContextType == "business" ||
                    comment.author?.kind == "business" ||
                    comment.author?.accountType == "business"
            return PostCommentRow(
                id = comment.id,
                authorName = comment.author?.displayName ?: "Pantopus user",
                authorAvatarUrl = comment.author?.avatarUrl ?: comment.author?.profilePictureUrl,
                authorIdentity = if (isBusinessComment) IdentityPillar.Business else mapAccountType(comment.author?.accountType),
                body = comment.comment,
                timestamp = relativeTimestamp(comment.createdAt),
                reactionCount = comment.likeCount ?: 0,
                userReacted = comment.userHasLiked ?: false,
                indentLevel = indent,
                authorUserId = comment.author?.id?.takeIf { it.isNotBlank() },
                isOwn = comment.canDelete || (comment.userId != null && comment.userId == signedInUserId),
                isMadeUp = comment.isMadeUp,
                isMadeUpByYou = comment.isMadeUp && (comment.viewerIsAuthor == true || comment.author?.isYou == true),
                isVerifiedBusiness = isBusinessComment && comment.author?.verified == true,
                businessPageId = comment.author?.id?.takeIf { isBusinessComment && it.isNotBlank() },
                businessAttachment = comment.attachment,
            )
        }

        private fun formatTimeAndLocality(
            createdAt: String,
            locality: String?,
        ): String {
            val ts = relativeTimestamp(createdAt)
            return if (!locality.isNullOrEmpty()) "$ts · $locality" else ts
        }

        private fun parseIsoInstant(iso: String?): Instant? {
            if (iso.isNullOrEmpty()) return null
            return runCatching { OffsetDateTime.parse(iso).toInstant() }
                .recoverCatching { Instant.parse(iso) }
                .getOrNull()
        }

        /** An unreadable date is not "just posted" (its header shows no time either). */
        private fun postedWithinHour(iso: String?): Boolean {
            val instant = parseIsoInstant(iso) ?: return false
            return Duration.between(instant, Instant.now()).seconds < 3_600
        }

        private fun relativeTimestamp(iso: String?): String {
            val instant = parseIsoInstant(iso) ?: return ""
            val elapsed = Duration.between(instant, Instant.now())
            val seconds = elapsed.seconds
            return when {
                seconds < 60 -> "Just now"
                seconds < 3_600 -> "${seconds / 60}m ago"
                seconds < 86_400 -> "${seconds / 3_600}h ago"
                seconds < 604_800 -> "${seconds / 86_400}d ago"
                else ->
                    DateTimeFormatter.ISO_LOCAL_DATE.format(
                        instant.atZone(java.time.ZoneId.systemDefault()).toLocalDate(),
                    )
            }
        }

        private fun friendlyMessage(error: NetworkError): String =
            when (error) {
                NetworkError.NotFound -> "We couldn't find this post."
                NetworkError.Forbidden -> "You don't have access to this post."
                is NetworkError.Transport -> "Check your connection and try again."
                else -> "Something went wrong. Try again."
            }
    }

private fun PostDetailDto.asSeen() =
    PulsePostsRefreshNotifier.SeenPost(postId = id, commentCount = commentCount, state = state, resolution = resolution)
