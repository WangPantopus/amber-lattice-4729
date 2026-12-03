package app.pantopus.android.ui.screens.place.today.magazine

import android.os.SystemClock
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.aroundyou.AroundTopicId
import app.pantopus.android.data.api.models.aroundyou.StoryCardDto
import app.pantopus.android.data.api.models.aroundyou.StoryDetailDto
import app.pantopus.android.data.api.models.aroundyou.StorySourceDto
import app.pantopus.android.data.api.models.feed.FeedPost
import app.pantopus.android.data.api.models.posts.PostCommentDto
import app.pantopus.android.data.api.models.posts.PostCommentRequest
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.aroundyou.ReaderPaper
import app.pantopus.android.data.aroundyou.ReaderSettings
import app.pantopus.android.data.aroundyou.ReaderTextSize
import app.pantopus.android.data.aroundyou.StoryReaderSettingsStore
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.posts.PostsRepository
import app.pantopus.android.data.saved_places.AroundYouRepository
import app.pantopus.android.ui.screens.place.today.aroundYouCards
import app.pantopus.android.ui.screens.profile.ProfilePostCards
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID
import javax.inject.Inject

/** The nav argument of the phone's Story Reader route: a story's id, its post's id or its slug. */
const val STORY_READER_KEY = "storyKey"

/** Where a story's read is. */
enum class StoryPhase {
    /** Nothing read yet: the card (when there is one) draws, the brief area shimmers. */
    Loading,

    /** Read, and the brief is still being written: the pending box shows while `wait=1` holds the answer. */
    Pending,

    /** The brief is here. */
    Ready,

    /** The brief could not be made: "This brief isn't ready. The original reporting is below." */
    BriefFailed,

    /** 404 `STORY_NOT_FOUND`: the story is gone. */
    NotFound,

    /** The read failed (offline, a server error): Try again. */
    Error,
}

/** What the reader knows about one story. */
data class StoryReaderStory(
    val key: String,
    /** The edition's card, then the read's: the first frame draws from it. */
    val card: StoryCardDto? = null,
    val detail: StoryDetailDto? = null,
    val phase: StoryPhase = StoryPhase.Loading,
    /** The brief has taken longer than the waits allow: the pending box offers Try again (never a spinner forever). */
    val slow: Boolean = false,
) {
    val story: StoryCardDto? get() = detail?.story ?: card
}

/** One reply under a story, flattened in thread order. */
data class StoryReply(
    val id: String,
    val authorName: String,
    /** "Vancouver": the writer's town, when their profile says. */
    val authorPlace: String?,
    val authorUserId: String?,
    val text: String,
    val createdAt: String,
    /** 0 for a reply to the story, 1+ for a reply to a reply (drawn one step in, at most two). */
    val depth: Int,
    val isOwn: Boolean,
    val isMadeUp: Boolean,
)

/** "Locals talking": the story post's replies and the reply box. */
data class StoryThread(
    val postId: String,
    val replies: List<StoryReply> = emptyList(),
    val loaded: Boolean = false,
    val failed: Boolean = false,
    val sending: Boolean = false,
    val draft: String = "",
    /** The reply being answered ("Replying to Maya R."); null answers the story. */
    val replyingTo: StoryReply? = null,
)

/**
 * The Story Reader (`CONTRACT.md` §3.3, §4): one story at a time or several (the phone's pager), each read once and
 * kept; a brief still being written is asked for again with `wait=1`, a few times, then the box offers Try again.
 * Reactions, saves and reposts go through Pulse's card controller ([cards]) on each story's post; replies through the
 * post's own routes. The Aa choices are the phone's ([settings]). On a phone the route's [openedKey] is the story; the
 * tablet's reader pane passes its story to [load].
 */
@HiltViewModel
@Suppress("TooManyFunctions")
class StoryReaderViewModel
    @Inject
    constructor(
        private val aroundYou: AroundYouRepository,
        private val posts: PostsRepository,
        private val auth: AuthRepository,
        private val settingsStore: StoryReaderSettingsStore,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        /** The story the phone's route opened; null in the tablet's reader pane. */
        val openedKey: String? = savedStateHandle.get<String>(STORY_READER_KEY)?.takeIf { it.isNotBlank() }

        /** The story the route opened, as the edition names it (its id), or the key itself when it isn't listed. */
        val openedId: String? = openedKey?.let { key -> aroundYou.editionCard(key)?.id ?: key }

        /**
         * The order the phone's reader swipes through: the list it was opened from, or (from a link, or a story the list
         * doesn't hold) the opened story alone, whose Prev and Next then come from the server.
         */
        val order: List<String> =
            when {
                openedKey == null -> aroundYou.edition.map { it.id }
                aroundYou.editionCard(openedKey) != null -> aroundYou.edition.map { it.id }
                else -> listOf(openedKey)
            }

        val settings: StateFlow<ReaderSettings> =
            settingsStore.settings.stateIn(viewModelScope, SharingStarted.Eagerly, settingsStore.last)

        fun setPaper(paper: ReaderPaper) {
            viewModelScope.launch { settingsStore.setPaper(paper) }
        }

        fun setSize(size: ReaderTextSize) {
            viewModelScope.launch { settingsStore.setSize(size) }
        }

        private val _toast = MutableStateFlow<String?>(null)

        /** Feedback for a tap ("Saved.", "Thanks. We'll look at this source."). */
        val toast: StateFlow<String?> = _toast.asStateFlow()

        fun dismissToast() {
            _toast.value = null
        }

        /** Shows [message] as the reader's toast (a tap's own feedback, such as "No calendar app on this phone."). */
        fun say(message: String) {
            _toast.value = message
        }

        /** The edition's story ids as they are now (the tablet pane's Prev and Next follow the magazine as it changes). */
        fun editionIds(): List<String> = aroundYou.edition.map { it.id }

        /** A story's headline for "Next: …": as read, or as the edition's card has it; null when neither knows it. */
        fun headlineOf(id: String): String? =
            stories[id]?.value?.story?.headline?.takeIf { it.isNotBlank() }
                ?: aroundYou.editionCard(id)?.headline?.takeIf { it.isNotBlank() }

        /** Reactions, saves and reposts on the stories' posts, as a Pulse card does them. */
        val cards: ProfilePostCards = aroundYouCards(viewModelScope, posts, auth) { _toast.value = it }

        private val _mutedTopics = MutableStateFlow<Set<AroundTopicId>>(emptySet())

        /** Topics muted from a story ("Mute Crime & safety"): Today reads Around you again on the way back. */
        val mutedTopics: StateFlow<Set<AroundTopicId>> = _mutedTopics.asStateFlow()

        private val stories = mutableMapOf<String, MutableStateFlow<StoryReaderStory>>()
        private val reads = mutableMapOf<String, Job>()
        private val storyPosts = linkedMapOf<String, FeedPost>()

        /** Stories that have been on screen (not only read ahead): a brief still being written for one is waited for. */
        private val onScreen = mutableSetOf<String>()

        /** When each story was last read ([SystemClock.elapsedRealtime]): an opening reads it again, a quick return doesn't. */
        private val readAt = mutableMapOf<String, Long>()

        /** The story [key] names, as far as it has been read. */
        fun story(key: String): StateFlow<StoryReaderStory> = flowFor(key).asStateFlow()

        private fun flowFor(key: String): MutableStateFlow<StoryReaderStory> =
            stories.getOrPut(key) {
                // The first frame: a story read before (kept by the repository), or the edition's card. The edition's card
                // stays as [StoryReaderStory.card] (it alone knows the viewer's distance to the pin), and its post is the
                // newer one: Today reads the edition again each time it shows, after a reaction or a save made in here.
                val kept = aroundYou.storyCopy(key)
                val edition = aroundYou.editionCard(key)
                MutableStateFlow(
                    if (kept != null) {
                        val post = edition?.post ?: kept.story.post
                        val shown = kept.copy(story = kept.story.copy(post = post))
                        StoryReaderStory(key, card = edition ?: shown.story, detail = shown, phase = phaseOf(kept))
                    } else {
                        StoryReaderStory(key, card = edition)
                    },
                )
            }

        /**
         * Reads [key] ([force]: Try again). What was read before draws at once and is read again, without waiting, on
         * each opening (a return within [REREAD_AFTER_MS] doesn't read twice), so its timeline, sources, counts and a
         * brief that had failed are current. A brief still being written is asked for again with `wait=1` up to
         * [MAX_WAITS] times (the server holds each up to 20 seconds), then the box offers Try again. With [waitForBrief]
         * false (the pager reading the next story ahead) it is read once; when that story comes on screen it is waited
         * for, also when the early read is still out (that read goes on to wait when it answers).
         */
        @Suppress("CyclomaticComplexMethod")
        fun load(
            key: String,
            force: Boolean = false,
            waitForBrief: Boolean = true,
        ) {
            val flow = flowFor(key)
            val now = flow.value
            if (waitForBrief) onScreen += key
            if (reads[key]?.isActive == true) return
            // The edition card's post joins the card controller at once, so Save and the reactions work before the read.
            if (now.detail == null) showPost(now.card?.post, cards.actionRevision)
            if (!force && now.detail != null && now.phase != StoryPhase.Pending) {
                showPost(now.detail.story.post, cards.actionRevision)
                if (readRecently(key)) return
            }
            if (force) flow.update { it.copy(slow = false, phase = if (it.detail == null) StoryPhase.Loading else it.phase) }
            readAt[key] = SystemClock.elapsedRealtime()
            reads[key] =
                viewModelScope.launch {
                    var revision = cards.actionRevision
                    var result = aroundYou.story(key, wait = key in onScreen && now.phase == StoryPhase.Pending && !force)
                    var waits = 0
                    while (true) {
                        when (val answer = result) {
                            is NetworkResult.Failure -> {
                                flow.update { shown ->
                                    when {
                                        // What shows stays; a brief still on its way says so and offers Try again.
                                        shown.detail != null -> shown.copy(slow = shown.phase == StoryPhase.Pending)
                                        answer.error == NetworkError.NotFound -> shown.copy(phase = StoryPhase.NotFound)
                                        else -> shown.copy(phase = StoryPhase.Error)
                                    }
                                }
                                return@launch
                            }
                            is NetworkResult.Success -> {
                                val detail = answer.data
                                flow.update {
                                    StoryReaderStory(key, card = it.card ?: detail.story, detail = detail, phase = phaseOf(detail))
                                }
                                showPost(detail.story.post, revision)
                                if (phaseOf(detail) != StoryPhase.Pending || key !in onScreen) return@launch
                                if (waits >= MAX_WAITS) {
                                    flow.update { it.copy(slow = true) }
                                    return@launch
                                }
                                waits += 1
                                revision = cards.actionRevision
                                result = aroundYou.story(key, wait = true)
                            }
                        }
                    }
                }
        }

        private fun readRecently(key: String): Boolean = readAt[key]?.let { SystemClock.elapsedRealtime() - it < REREAD_AFTER_MS } == true

        /** The story's post joins the card controller's rows, so its reactions, save and repost work and stay. */
        private fun showPost(
            post: FeedPost?,
            revision: Int,
        ) {
            post ?: return
            storyPosts[post.id] = post
            cards.show(storyPosts.values.toList(), revision)
        }

        private val threads = mutableMapOf<String, MutableStateFlow<StoryThread>>()

        /** "Locals talking" for the story post [postId]. */
        fun thread(postId: String): StateFlow<StoryThread> = threadFlow(postId).asStateFlow()

        private fun threadFlow(postId: String) = threads.getOrPut(postId) { MutableStateFlow(StoryThread(postId)) }

        /** Reads the replies (through the screens' store: a post read a minute ago costs nothing; [force] reads now). */
        fun loadThread(
            postId: String,
            force: Boolean = false,
        ) {
            val flow = threadFlow(postId)
            if (flow.value.loaded && !force) return
            viewModelScope.launch {
                val stored = posts.detailStored(postId, force = force || !flow.value.loaded)
                val detail = stored.data?.post
                flow.update { thread ->
                    if (detail == null) {
                        thread.copy(failed = stored.failure != null && !thread.loaded)
                    } else {
                        thread.copy(replies = repliesOf(detail.comments), loaded = true, failed = false)
                    }
                }
            }
        }

        fun setDraft(
            postId: String,
            text: String,
        ) = threadFlow(postId).update { it.copy(draft = text) }

        /** "Reply" under a reply: the box answers it. Null answers the story again. */
        fun replyTo(
            postId: String,
            reply: StoryReply?,
        ) = threadFlow(postId).update { it.copy(replyingTo = reply) }

        /** Sends the box's words as a reply (to the story, or to the reply being answered), then reads the thread again. */
        fun sendReply(postId: String) {
            val flow = threadFlow(postId)
            val now = flow.value
            val text = now.draft.trim()
            if (text.isEmpty() || now.sending) return
            flow.update { it.copy(sending = true) }
            viewModelScope.launch {
                val result =
                    posts.createComment(
                        postId,
                        PostCommentRequest(
                            comment = text,
                            parentCommentId = now.replyingTo?.id,
                            clientRequestId = UUID.randomUUID().toString(),
                        ),
                    )
                when (result) {
                    is NetworkResult.Success -> {
                        flow.update { it.copy(sending = false, draft = "", replyingTo = null) }
                        loadThread(postId, force = true)
                    }
                    is NetworkResult.Failure -> {
                        flow.update { it.copy(sending = false) }
                        _toast.value =
                            result.error.message.takeIf { result.error is NetworkError.ClientError }
                                ?: "Couldn’t send your reply. Try again."
                    }
                }
            }
        }

        /** Deletes your own reply. */
        fun deleteReply(
            postId: String,
            reply: StoryReply,
        ) {
            viewModelScope.launch {
                when (posts.deleteComment(postId, reply.id)) {
                    is NetworkResult.Success -> {
                        _toast.value = "Reply deleted."
                        loadThread(postId, force = true)
                    }
                    is NetworkResult.Failure -> _toast.value = "Couldn’t delete your reply. Try again."
                }
            }
        }

        /** Reports someone else's reply ([reason] is the post routes' report reason). */
        fun reportReply(
            postId: String,
            reply: StoryReply,
            reason: String,
        ) {
            viewModelScope.launch {
                _toast.value =
                    when (posts.reportComment(postId, reply.id, reason)) {
                        is NetworkResult.Success -> "Thanks. We’ll review this reply."
                        is NetworkResult.Failure -> "Couldn’t send your report. Try again."
                    }
            }
        }

        /** ⋯ on a source: "Not local", "Low quality" or "Broken link". */
        fun sourceFeedback(
            source: StorySourceDto,
            reason: String,
        ) {
            viewModelScope.launch {
                _toast.value =
                    when (aroundYou.sourceFeedback(source.id, reason)) {
                        is NetworkResult.Success -> "Thanks. We’ll look at ${source.outletName.ifBlank { "this source" }}."
                        is NetworkResult.Failure -> "Couldn’t send that. Try again."
                    }
            }
        }

        /** [topic] may be muted: as the last edition read said (`mutable`), else the server's usual three. */
        fun canMute(topic: AroundTopicId): Boolean = topic in (aroundYou.mutableTopicIds ?: USUALLY_MUTABLE)

        /**
         * "Mute Crime & safety" on a sensitive story: adds [topic] to the muted topics (Around you and the Morning and
         * Evening Briefings), keeping the others. The server replaces the whole set, so the others are read first and
         * nothing is changed without them; it says "muted" only when the saved set holds the topic.
         */
        fun muteTopic(
            topic: AroundTopicId,
            label: String,
        ) {
            val failed = "Couldn’t mute ${label.ifBlank { "this topic" }}. Try again."
            viewModelScope.launch {
                val current =
                    when (val preferences = aroundYou.preferences()) {
                        is NetworkResult.Success -> preferences.data
                        is NetworkResult.Failure -> {
                            _toast.value = failed
                            return@launch
                        }
                    }
                if (current.topics.isNotEmpty() && current.topics.none { it.id == topic && it.mutable }) {
                    _toast.value = "${label.ifBlank { "This topic" }} can’t be muted."
                    return@launch
                }
                val result = aroundYou.setMutedTopics(current.mutedTopics + topic)
                val saved = (result as? NetworkResult.Success)?.data?.mutedTopics
                if (saved != null && topic in saved) {
                    _mutedTopics.value = saved.toSet()
                    _toast.value = "${label.ifBlank { "This topic" }} muted. Change it anytime in Topics."
                } else {
                    _toast.value = failed
                }
            }
        }

        private val viewerId: String? get() = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id

        /** The replies in thread order: each reply follows the one it answers, oldest first, at most two steps in. */
        private fun repliesOf(comments: List<PostCommentDto>): List<StoryReply> {
            val visible = comments.filter { !it.isDeleted && it.comment.isNotBlank() }
            val byParent = visible.filter { it.parentCommentId != null }.groupBy { it.parentCommentId }
            val ids = visible.map { it.id }.toSet()
            // A reply whose parent is gone is shown as a reply to the story.
            val top = visible.filter { it.parentCommentId == null || it.parentCommentId !in ids }.sortedBy { it.createdAt }
            val out = mutableListOf<StoryReply>()
            val seen = mutableSetOf<String>()

            fun walk(
                comment: PostCommentDto,
                depth: Int,
            ) {
                if (!seen.add(comment.id)) return
                out += replyOf(comment, depth)
                byParent[comment.id].orEmpty().sortedBy { it.createdAt }.forEach { walk(it, minOf(depth + 1, MAX_DEPTH)) }
            }
            top.forEach { walk(it, 0) }
            return out
        }

        private fun replyOf(
            comment: PostCommentDto,
            depth: Int,
        ): StoryReply =
            StoryReply(
                id = comment.id,
                authorName = comment.author?.displayName ?: "Pantopus member",
                authorPlace = comment.author?.city?.takeIf { it.isNotBlank() && !comment.isMadeUp },
                authorUserId = comment.author?.id?.takeIf { it.isNotBlank() },
                text = comment.comment.trim(),
                createdAt = comment.createdAt,
                depth = depth,
                isOwn = comment.userId != null && comment.userId == viewerId,
                isMadeUp = comment.isMadeUp,
            )

        private companion object {
            /** How many times a pending brief is waited for (each up to 20 seconds) before the box offers Try again. */
            const val MAX_WAITS = 3

            /** A story opened again within this long isn't read again (a quick back-and-forth through the edition). */
            const val REREAD_AFTER_MS = 10_000L

            /** The topics the server lets people mute today, for a reader opened before any edition was read. */
            val USUALLY_MUTABLE = setOf("politics", "crime", "sports")
            const val MAX_DEPTH = 2

            fun phaseOf(detail: StoryDetailDto): StoryPhase =
                when {
                    detail.story.isFailed -> StoryPhase.BriefFailed
                    detail.brief != null && detail.story.isReady -> StoryPhase.Ready
                    // A ready story whose brief can't be read: the sources show, as for a failed brief.
                    detail.story.isReady -> StoryPhase.BriefFailed
                    else -> StoryPhase.Pending
                }
        }
    }
