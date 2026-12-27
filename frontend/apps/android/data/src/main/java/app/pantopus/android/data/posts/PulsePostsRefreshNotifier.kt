package app.pantopus.android.data.posts

import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Broadcast when a Pulse post is created or edited so feed + My Posts
 * lists refetch without shared view-model references.
 *
 * A quiet refetch keeps the rows already on screen (Instant Screens), so a post the person ended on another screen
 * (closed, deleted, archived, or found gone on its own page) is also recorded here. A list hides it when it next looks
 * and shows it again only after it is restored.
 */
@Singleton
class PulsePostsRefreshNotifier
    @Inject
    constructor() {
        private val _ticks = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
        val ticks: SharedFlow<Unit> = _ticks.asSharedFlow()

        private val _created = MutableSharedFlow<CreatedPost>(extraBufferCapacity = 4)

        /** Newly created posts with their shown coordinates when present, so Pulse can spotlight and frame them. */
        val created: SharedFlow<CreatedPost> = _created.asSharedFlow()

        private val _seen = MutableSharedFlow<SeenPost>(extraBufferCapacity = 4)

        /** A post as its own page just read it: the new Pulse's lists bring its card up to that without reading again. */
        val seen: SharedFlow<SeenPost> = _seen.asSharedFlow()

        private val _takenOut = MutableSharedFlow<Boolean>(extraBufferCapacity = 4)

        /** A post was hidden from its card or shown again (false), or its author muted (true): the new Pulse follows. */
        val takenOut: SharedFlow<Boolean> = _takenOut.asSharedFlow()

        private val _ended = MutableSharedFlow<String>(extraBufferCapacity = 4)

        /** A post ended ([notifyPostEnded]): the new Pulse takes its card out where it stands. */
        val ended: SharedFlow<String> = _ended.asSharedFlow()

        private val _rewritten = MutableSharedFlow<Unit>(extraBufferCapacity = 4)

        /** A post's words or pictures changed, or it came back: the new Pulse reads its list again. */
        val rewritten: SharedFlow<Unit> = _rewritten.asSharedFlow()

        /** The latest ended-or-restored change per post, in the order they happened. */
        private val postEvents = LinkedHashMap<String, PostEvent>()
        private var lastSequence = 0L

        fun notifyPostsDidChange() {
            _ticks.tryEmit(Unit)
        }

        /** A post was edited: lists read it again, the new Pulse's included. */
        fun notifyPostEdited() {
            _rewritten.tryEmit(Unit)
            _ticks.tryEmit(Unit)
        }

        /** A new post was just published: refresh feeds and let the Pulse map bring it into view when placed. */
        fun notifyPostCreated(post: CreatedPost) {
            _created.tryEmit(post)
            _ticks.tryEmit(Unit)
        }

        /** [author]: the person muted a post's author, so what they made leaves everywhere; else one post was hidden or came back. */
        fun notifyTakenOut(author: Boolean) {
            _takenOut.tryEmit(author)
        }

        /** The post's own page just read it: how many answers it has, and whether it was solved. */
        fun notifyPostSeen(post: SeenPost) {
            _seen.tryEmit(post)
        }

        /** The person closed, deleted or archived [postId], or its page found it gone: lists stop showing it. */
        fun notifyPostEnded(postId: String) = record(postId, ended = true)

        /** The person restored [postId] from My posts: lists may show it again. */
        fun notifyPostRestored(postId: String) = record(postId, ended = false)

        /** The changes recorded after [sequence], oldest first, and the sequence to pass next time. */
        fun postEventsAfter(sequence: Long): Pair<Long, List<PostEvent>> =
            synchronized(postEvents) {
                lastSequence to postEvents.values.filter { it.sequence > sequence }
            }

        private fun record(
            postId: String,
            ended: Boolean,
        ) {
            synchronized(postEvents) {
                postEvents.remove(postId)
                postEvents[postId] = PostEvent(sequence = ++lastSequence, postId = postId, ended = ended)
            }
            if (ended) _ended.tryEmit(postId) else _rewritten.tryEmit(Unit)
            _ticks.tryEmit(Unit)
        }

        /** One post ended ([ended]) or restored. */
        data class PostEvent(
            val sequence: Long,
            val postId: String,
            val ended: Boolean,
        )

        /** What a post's own page just read of it. */
        data class SeenPost(
            val postId: String,
            val commentCount: Int,
            val state: String? = null,
            val resolution: String? = null,
        )

        /** One post just created, with its coordinates when placed. */
        data class CreatedPost(
            val postId: String,
            val latitude: Double? = null,
            val longitude: Double? = null,
            /** It went to the person's connections only; else to people nearby. */
            val toConnections: Boolean = false,
            /** Made from the new Pulse's +: its list there shows it first. */
            val fromPulse: Boolean = false,
        )
    }
