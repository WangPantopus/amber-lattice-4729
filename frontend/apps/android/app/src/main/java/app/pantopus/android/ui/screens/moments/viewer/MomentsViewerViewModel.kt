@file:Suppress("MagicNumber", "TooManyFunctions")

package app.pantopus.android.ui.screens.moments.viewer

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.moments.MomentBriefDto
import app.pantopus.android.data.api.models.moments.MomentDto
import app.pantopus.android.data.api.models.moments.MomentRingDto
import app.pantopus.android.data.api.models.moments.MomentViewersResponse
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.moments.MomentHeight
import app.pantopus.android.data.moments.MomentsDot
import app.pantopus.android.data.moments.MomentsRepository
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.data.moments.shownHeight
import app.pantopus.android.data.plans.PlanLocationResolver
import app.pantopus.android.ui.screens.moments.components.MomentImages
import app.pantopus.android.ui.sky.SkyWords
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import javax.inject.Inject

/** One ring in the viewer's queue: the Moments it plays (all of them, or only the new ones for Play all). */
data class ViewerRing(
    val ring: MomentRingDto,
    val moments: List<MomentBriefDto>,
    /** Where it opens: its first new Moment, or its first. */
    val startAt: Int,
)

/** The person on one side of the one showing, for the page a sideways drag brings in. */
data class ViewerPeek(
    val ringIndex: Int,
    val ring: ViewerRing,
    val index: Int,
    val brief: MomentBriefDto,
    /** Their opening Moment when it was read ahead (its picture is in memory by then). */
    val moment: MomentDto?,
)

/** A person muted from the viewer, for the note with Undo. */
data class MutedAuthor(
    val authorId: String,
    val text: String,
)

/** Where the current Moment stands. */
sealed interface ViewerLoad {
    data object Loading : ViewerLoad

    data class Ready(
        val moment: MomentDto,
    ) : ViewerLoad

    /** It ended (time up, deleted, removed) or can't be seen any more: the viewer moves on. */
    data object Ended : ViewerLoad

    data object Failed : ViewerLoad
}

data class MomentsViewerUiState(
    val rings: List<ViewerRing> = emptyList(),
    val ringIndex: Int = 0,
    val momentIndex: Int = 0,
    val load: ViewerLoad = ViewerLoad.Loading,
    /** Nothing (more) to play: the viewer closes. */
    val finished: Boolean = false,
    val viewers: MomentViewersResponse? = null,
    val viewersLoading: Boolean = false,
    /** Your own height now, in feet, from the fix the phone already had when the viewer opened; null without one. */
    val ownHeightFeet: Int? = null,
) {
    val ring: ViewerRing? get() = rings.getOrNull(ringIndex)
    val brief: MomentBriefDto? get() = ring?.moments?.getOrNull(momentIndex)
    val moment: MomentDto? get() = (load as? ViewerLoad.Ready)?.moment

    /**
     * The height rail for the Moment showing (`MomentsViewerHeights.kt`): its face, other people's rings that carry a
     * height, and you. Null when the Moment carries no height (or heights are off for you).
     */
    val heightRail: MomentHeightRail?
        get() {
            val current = ring?.ring ?: return null
            val height = moment?.takeIf { it.id == brief?.id }?.shownHeight ?: return null
            val others =
                rings
                    .asSequence()
                    .map { it.ring }
                    .filter { it.id != current.id && !it.mine && it.author.id != current.author.id }
                    .mapNotNull { other -> other.shownHeight?.let { MomentRailFace(other.id, other.author, it) } }
                    .take(MomentHeightRail.MOST_OTHERS)
                    .toList()
            return MomentHeightRail(MomentRailFace(current.id, current.author, height), others, ownHeightFeet)
        }
}

/**
 * The viewer (boards V1 to V5): plays the queue the map handed over ([MomentsRepository.playback]) ring by ring,
 * records each view once, and carries out reactions, replies, reports, mutes, blocks, Seen by and Delete.
 */
@HiltViewModel
class MomentsViewerViewModel
    @Inject
    constructor(
        private val repository: MomentsRepository,
        private val dot: MomentsDot,
        private val locations: PlanLocationResolver,
        @ApplicationContext private val context: Context,
    ) : ViewModel() {
        private val _state = MutableStateFlow(MomentsViewerUiState())
        val state: StateFlow<MomentsViewerUiState> = _state.asStateFlow()

        private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 2)

        /** One-line notices for the viewer's toast ("Sent to Elena in Messages"). */
        val messages: SharedFlow<String> = _messages.asSharedFlow()

        private val _muted = MutableSharedFlow<MutedAuthor>(extraBufferCapacity = 1)

        /** A person just muted: the viewer offers Undo (MOMLEAD 22:10Z: no confirm, a note with Undo, as on iPhone). */
        val muted: SharedFlow<MutedAuthor> = _muted.asSharedFlow()

        private val loaded = LinkedHashMap<String, Pair<MomentDto, Long>>(MAX_LOADED_CACHE + 1, 0.75f, true)
        private val viewed = mutableSetOf<String>()
        private val inFlightActions = mutableSetOf<String>()
        private var loadingJob: Job? = null
        private var viewersJob: Job? = null

        private fun putLoaded(
            id: String,
            moment: MomentDto,
            at: Long = System.currentTimeMillis(),
        ) {
            loaded[id] = moment to at
            while (loaded.size > MAX_LOADED_CACHE) {
                val oldest = loaded.keys.firstOrNull() ?: break
                loaded.remove(oldest)
            }
        }

        init {
            val playback = repository.playback
            val watched = repository.watched.value
            val rings =
                playback?.rings.orEmpty().mapNotNull { ring ->
                    val fresh = { brief: MomentBriefDto -> !brief.seen && brief.id !in watched && !ring.mine }
                    val moments = if (playback?.newOnly == true) ring.moments.filter(fresh) else ring.moments
                    if (moments.isEmpty()) return@mapNotNull null
                    ViewerRing(ring, moments, startAt = moments.indexOfFirst(fresh).coerceAtLeast(0))
                }
            val start = (playback?.startIndex ?: 0).coerceIn(0, (rings.size - 1).coerceAtLeast(0))
            _state.value =
                MomentsViewerUiState(
                    rings = rings,
                    ringIndex = start,
                    momentIndex = rings.getOrNull(start)?.startAt ?: 0,
                    finished = rings.isEmpty(),
                )
            // "You" on the height rail: the height of the fix the phone already has. The viewer asks for no location.
            viewModelScope.launch {
                val feet = locations.fixHeight()?.let { MomentHeight.feet(it.meters, it.accuracyMeters, it.speedMps) }
                if (feet != null) _state.update { it.copy(ownHeightFeet = feet) }
            }
            load()
        }

        /** Tap on the right: the next Moment, or the next ring after the last one. */
        fun next() {
            val current = _state.value
            val ring = current.ring ?: return finish()
            if (current.momentIndex < ring.moments.size - 1) {
                _state.update { it.copy(momentIndex = it.momentIndex + 1, viewers = null) }
                load()
            } else {
                nextRing()
            }
        }

        /** Tap on the left: the Moment before, or the ring before at its start. */
        fun previous() {
            val current = _state.value
            when {
                current.momentIndex > 0 -> _state.update { it.copy(momentIndex = it.momentIndex - 1, viewers = null) }
                current.ringIndex > 0 -> _state.update { it.copy(ringIndex = it.ringIndex - 1, momentIndex = 0, viewers = null) }
                else -> _state.update { it.copy(load = (it.load as? ViewerLoad.Ready) ?: it.load) }
            }
            load()
        }

        /** Swipe left: the next ring nearby. */
        fun nextRing() {
            val current = _state.value
            if (current.ringIndex >= current.rings.size - 1) return finish()
            val next = current.ringIndex + 1
            _state.update { it.copy(ringIndex = next, momentIndex = it.rings[next].startAt, viewers = null) }
            load()
        }

        /** Swipe right: the ring before. */
        fun previousRing() {
            val current = _state.value
            if (current.ringIndex == 0) return
            val back = current.ringIndex - 1
            _state.update { it.copy(ringIndex = back, momentIndex = it.rings[back].startAt, viewers = null) }
            load()
        }

        fun retry() = load()

        private fun finish() {
            _state.update { it.copy(finished = true) }
        }

        /** The place under the name, tapped: the viewer closes and the map comes in on that spot. */
        fun showPlace() {
            val ring = _state.value.ring?.ring ?: return
            if (ring.noLocation) return
            repository.showPlace(ring.latitude, ring.longitude)
            finish()
        }

        /** Wave B: record a tap on a Business Moment's attached action chip. */
        fun recordActionTap(momentId: String) {
            viewModelScope.launch { repository.recordActionTap(momentId) }
        }

        /**
         * Reads the current Moment (signed links last 15 minutes, so a copy older than 10 is read again). A Moment whose
         * time is up never shows, whatever copy the phone holds: it says it ended and the viewer moves on.
         */
        private fun load() {
            loadingJob?.cancel()
            val brief = _state.value.brief ?: return finish()
            if (hasEnded(brief.expiresAt)) return showEnded(brief.id)
            val cached = loaded[brief.id]?.takeIf { System.currentTimeMillis() - it.second < LINK_REUSE_MS }?.first
            if (cached != null) {
                if (hasEnded(cached.expiresAt)) return showEnded(brief.id)
                _state.update { it.copy(load = ViewerLoad.Ready(cached)) }
                prefetchNext()
                return
            }
            _state.update { it.copy(load = ViewerLoad.Loading) }
            loadingJob =
                viewModelScope.launch {
                    val result = repository.moment(brief.id)
                    if (_state.value.brief?.id != brief.id) return@launch
                    when (result) {
                        is NetworkResult.Success ->
                            if (hasEnded(result.data.expiresAt)) {
                                showEnded(brief.id)
                            } else {
                                putLoaded(brief.id, result.data)
                                _state.update { it.copy(load = ViewerLoad.Ready(result.data)) }
                                prefetchNext()
                            }
                        is NetworkResult.Failure ->
                            if (result.error.isGone()) showEnded(brief.id) else _state.update { it.copy(load = ViewerLoad.Failed) }
                    }
                }
        }

        /** The Moment ended (time up, deleted, removed): its copy and its pictures are forgotten, and the viewer says so. */
        private fun showEnded(momentId: String) {
            loaded.remove(momentId)
            MomentImages.forget(context, momentId)
            _state.update { it.copy(load = ViewerLoad.Ended) }
        }

        /** The Moment on screen ran out of time while it was up (a long pause): the same as finding it ended. */
        fun endedOnScreen() {
            val brief = _state.value.brief ?: return
            if (hasEnded(brief.expiresAt) || hasEnded(_state.value.moment?.expiresAt)) showEnded(brief.id)
        }

        private var readingAhead: Job? = null

        /** A Moment read a short while ago whose link is still good and whose time isn't up. */
        private fun held(id: String): MomentDto? =
            loaded[id]?.takeIf { System.currentTimeMillis() - it.second < LINK_REUSE_MS }?.first?.takeIf { !hasEnded(it.expiresAt) }

        /**
         * Reads ahead what a tap or a swipe can show next, nearest first: the next Moment, the one before, the first of
         * the person after and of the person before, then the rest of this ring. One request reads them all; the nearest
         * four get their pictures too (a video its poster), and the next one, when it's a video, is handed to the screen
         * to make ready ([upNext]). So moving on never waits on the network.
         */
        private fun prefetchNext() {
            val current = _state.value
            val ring = current.ring ?: return
            val after =
                ring.moments.getOrNull(current.momentIndex + 1)
                    ?: current.rings.getOrNull(current.ringIndex + 1)?.let { it.moments.getOrNull(it.startAt) }
            val wanted =
                (
                    listOfNotNull(
                        after,
                        ring.moments.getOrNull(current.momentIndex - 1),
                        current.rings.getOrNull(current.ringIndex + 1)?.let { it.moments.getOrNull(it.startAt) },
                        current.rings.getOrNull(current.ringIndex - 1)?.let { it.moments.getOrNull(it.startAt) },
                    ) + ring.moments.drop(current.momentIndex + 1)
                ).filter { !hasEnded(it.expiresAt) }.map { it.id }.distinct().filter { it != current.brief?.id }.take(READ_AHEAD)
            _upNext.value = after?.id?.let(::held)
            if (wanted.isEmpty()) return
            readingAhead?.cancel()
            readingAhead =
                viewModelScope.launch {
                    val missing = wanted.filter { held(it) == null }
                    val read = repository.moments(missing)
                    val now = System.currentTimeMillis()
                    read.forEach { putLoaded(it.id, it, now) }
                    // A server from before the batch read (or a read that failed): the two nearest, one at a time.
                    if (read.isEmpty()) {
                        missing.take(SINGLE_READS_AHEAD).forEach { id ->
                            (repository.moment(id) as? NetworkResult.Success)?.data?.let { putLoaded(id, it) }
                        }
                    }
                    wanted.mapNotNull(::held).take(PICTURES_AHEAD).forEach { next ->
                        when (next.kind) {
                            "photo" -> next.mediaUrl?.let { MomentImages.prefetch(context, it, MomentImages.mediaKey(next.id)) }
                            "video" -> next.posterUrl?.let { MomentImages.prefetch(context, it, MomentImages.posterKey(next.id)) }
                        }
                    }
                    if (_state.value.brief?.id == current.brief?.id) _upNext.value = after?.id?.let(::held)
                }
        }

        private val _upNext = MutableStateFlow<MomentDto?>(null)

        /** The Moment a tap shows next, once it has been read: the screen gets its video ready to play. */
        val upNext: StateFlow<MomentDto?> = _upNext.asStateFlow()

        /**
         * The person a sideways drag brings in ([step] 1 after, -1 before): their ring, the Moment it opens on and,
         * when it was read ahead, that Moment itself for its picture.
         */
        fun peek(step: Int): ViewerPeek? {
            val current = _state.value
            val ring = current.rings.getOrNull(current.ringIndex + step) ?: return null
            val brief = ring.moments.getOrNull(ring.startAt) ?: return null
            return ViewerPeek(current.ringIndex + step, ring, ring.startAt, brief, held(brief.id))
        }

        /** The Moment is on screen (its picture loaded or its video started): one view, once, never your own. */
        fun shown(moment: MomentDto) {
            if (_state.value.ring?.ring?.mine == true || !viewed.add(moment.id)) return
            viewModelScope.launch { repository.recordView(moment.id) }
        }

        /** A quick reaction: the same emoji again takes it back. */
        fun react(emoji: String) {
            val moment = _state.value.moment ?: return
            val actionKey = "react:${moment.id}"
            if (!inFlightActions.add(actionKey)) return
            val next = if (moment.myReaction == emoji) null else emoji
            replaceMoment(moment.copy(myReaction = next))
            viewModelScope.launch {
                try {
                    when (val result = repository.react(moment.id, next)) {
                        is NetworkResult.Success -> replaceMoment(moment.copy(myReaction = result.data))
                        is NetworkResult.Failure -> {
                            replaceMoment(moment)
                            _messages.tryEmit(result.error.viewerMessage("Couldn't send that reaction."))
                        }
                    }
                } finally {
                    inFlightActions.remove(actionKey)
                }
            }
        }

        /** A reply lands in Messages, a direct chat with the author, with the Moment above it. */
        fun reply(
            text: String,
            onSent: () -> Unit,
        ) {
            val moment = _state.value.moment ?: return
            val body = text.trim().take(MAX_REPLY)
            if (body.isEmpty()) return
            val actionKey = "reply:${moment.id}"
            if (!inFlightActions.add(actionKey)) return
            viewModelScope.launch {
                try {
                    when (val result = repository.reply(moment.id, body)) {
                        is NetworkResult.Success -> {
                            onSent()
                            _messages.tryEmit("Sent to ${moment.author.firstName ?: moment.author.name ?: "them"} in Messages")
                        }
                        is NetworkResult.Failure -> _messages.tryEmit(result.error.viewerMessage("Couldn't send your reply."))
                    }
                } finally {
                    inFlightActions.remove(actionKey)
                }
            }
        }

        fun report(reason: String) {
            val moment = _state.value.moment ?: return
            val actionKey = "report:${moment.id}"
            if (!inFlightActions.add(actionKey)) return
            viewModelScope.launch {
                try {
                    when (val result = repository.report(moment.id, reason)) {
                        is NetworkResult.Success -> {
                            _messages.tryEmit("Thanks. The Pantopus team will take a look.")
                            // What you reported doesn't keep playing for you: the viewer moves on (staying a moment with
                            // the note when nothing is left), and the map leaves it out.
                            loaded.remove(moment.id)
                            MomentImages.forget(context, moment.id)
                            if (_state.value.moment?.id == moment.id) removeCurrent(lingering = true)
                        }
                        is NetworkResult.Failure -> _messages.tryEmit(result.error.viewerMessage("Couldn't send your report."))
                    }
                } finally {
                    inFlightActions.remove(actionKey)
                }
            }
        }

        /** Mutes this person's Moments at once: their rings leave the queue and the map, and the viewer offers Undo. */
        fun muteAuthor() {
            val author = _state.value.ring?.ring?.author ?: return
            val actionKey = "mute:${author.id}"
            if (!inFlightActions.add(actionKey)) return
            viewModelScope.launch {
                try {
                    when (val result = repository.mute(author.id)) {
                        is NetworkResult.Success -> {
                            val who = author.firstName ?: author.name
                            val mutedText =
                                if (who != null) "You won't see $who's Moments." else "You won't see their Moments."
                            _muted.tryEmit(MutedAuthor(author.id, mutedText))
                            dropAuthor(author.id, lingering = true)
                        }
                        is NetworkResult.Failure -> _messages.tryEmit(result.error.viewerMessage("Couldn't mute them."))
                    }
                } finally {
                    inFlightActions.remove(actionKey)
                }
            }
        }

        /** Undo after muting: their Moments come back on the map. */
        fun unmute(authorId: String) {
            viewModelScope.launch {
                when (val result = repository.unmute(authorId)) {
                    is NetworkResult.Success -> Unit
                    is NetworkResult.Failure -> _messages.tryEmit(result.error.viewerMessage("Couldn't undo that."))
                }
            }
        }

        /** Blocks this person (the existing blocks): their rings leave the queue and the map. */
        fun blockAuthor() {
            val author = _state.value.ring?.ring?.author ?: return
            val actionKey = "block:${author.id}"
            if (!inFlightActions.add(actionKey)) return
            viewModelScope.launch {
                try {
                    when (val result = repository.block(author.id)) {
                        is NetworkResult.Success -> {
                            // The first name: "Grace K." would end in two periods.
                            _messages.tryEmit("You blocked ${author.firstName?.takeIf { it.isNotBlank() } ?: author.name ?: "them"}.")
                            dropAuthor(author.id)
                        }
                        is NetworkResult.Failure -> _messages.tryEmit(result.error.viewerMessage("Couldn't block them."))
                    }
                } finally {
                    inFlightActions.remove(actionKey)
                }
            }
        }

        /**
         * Takes [authorId]'s rings out of the queue and plays on. With [lingering] (a mute, whose note offers Undo) the
         * viewer stays open a moment when nothing is left, so the note can be read.
         */
        private fun dropAuthor(
            authorId: String,
            lingering: Boolean = false,
        ) {
            val current = _state.value
            val kept = current.rings.filter { it.ring.author.id != authorId }
            val nextIndex = current.rings.drop(current.ringIndex).firstOrNull { it.ring.author.id != authorId }?.let { kept.indexOf(it) }
            if (kept.isEmpty() || nextIndex == null) return if (lingering) lingerThenFinish() else finish()
            _state.update { it.copy(rings = kept, ringIndex = nextIndex, momentIndex = kept[nextIndex].startAt, viewers = null) }
            load()
        }

        /** Seen by (V5): who watched your Moment, newest first, with their reaction or "Replied". */
        fun loadViewers() {
            val moment = _state.value.moment ?: return
            viewersJob?.cancel()
            _state.update { it.copy(viewersLoading = true) }
            viewersJob =
                viewModelScope.launch {
                    val result = repository.viewers(moment.id)
                    if (_state.value.moment?.id != moment.id) return@launch
                    _state.update {
                        it.copy(viewersLoading = false, viewers = (result as? NetworkResult.Success)?.data ?: it.viewers)
                    }
                    if (result is NetworkResult.Failure) _messages.tryEmit(result.error.viewerMessage("Couldn't load who saw it."))
                }
        }

        /** Deletes your Moment: it leaves the map now, and the viewer moves on. */
        fun delete(onDeleted: () -> Unit) {
            val moment = _state.value.moment ?: return
            val actionKey = "delete:${moment.id}"
            if (!inFlightActions.add(actionKey)) return
            viewModelScope.launch {
                try {
                    when (val result = repository.delete(moment.id)) {
                        is NetworkResult.Success -> {
                            onDeleted()
                            _messages.tryEmit("Moment deleted")
                            removeCurrent()
                        }
                        is NetworkResult.Failure -> _messages.tryEmit(result.error.viewerMessage("Couldn't delete it."))
                    }
                } finally {
                    inFlightActions.remove(actionKey)
                }
            }
        }

        /**
         * Nothing left to play after a mute or a report: the viewer stays up a moment, black, so the note on it can be
         * read, then closes.
         */
        private fun lingerThenFinish() {
            _state.update { it.copy(rings = emptyList(), load = ViewerLoad.Loading) }
            viewModelScope.launch {
                kotlinx.coroutines.delay(LINGER_MS)
                finish()
            }
        }

        /**
         * The current Moment ended, was deleted or was reported: drop it and play what's next. With [lingering], when
         * nothing is left the viewer stays a moment so its note can be read.
         */
        fun removeCurrent(lingering: Boolean = false) {
            val current = _state.value
            val ring = current.ring ?: return finish()
            val left = ring.moments.filterIndexed { index, _ -> index != current.momentIndex }
            if (left.isEmpty()) {
                val rings = current.rings.filterIndexed { index, _ -> index != current.ringIndex }
                if (current.ringIndex >= rings.size) return if (lingering) lingerThenFinish() else finish()
                _state.update { it.copy(rings = rings, momentIndex = rings[it.ringIndex].startAt, viewers = null) }
            } else {
                val rings = current.rings.toMutableList().also { it[current.ringIndex] = ring.copy(moments = left, startAt = 0) }
                _state.update { it.copy(rings = rings, momentIndex = it.momentIndex.coerceAtMost(left.size - 1), viewers = null) }
            }
            load()
        }

        /** "Pulse, reinvented": your Moment as its 15-minute edit saved it. */
        fun edited(moment: MomentDto) = replaceMoment(moment)

        /** "Pulse, reinvented" (CONTRACT 7g): a step deck's bar opens the Moment [id] of the ring showing; false if it isn't in it. */
        fun showInRing(id: String): Boolean {
            val at = _state.value.ring?.moments?.indexOfFirst { it.id == id } ?: -1
            if (at < 0) return false
            _state.update { it.copy(momentIndex = at, viewers = null) }
            load()
            return true
        }

        /** "Pulse, reinvented" (CONTRACT 7g): the ring showing plays [moments] (a step with its deck's other steps), still on [showing]. */
        fun joinRing(
            moments: List<MomentBriefDto>,
            showing: String,
        ) {
            val current = _state.value
            val ring = current.ring ?: return
            val at = moments.indexOfFirst { it.id == showing }
            if (at < 0 || current.brief?.id != showing) return
            val rings = current.rings.toMutableList().apply { set(current.ringIndex, ring.copy(moments = moments)) }
            _state.update { it.copy(rings = rings, momentIndex = at) }
            prefetchNext()
        }

        private fun replaceMoment(moment: MomentDto) {
            putLoaded(moment.id, moment, loaded[moment.id]?.second ?: System.currentTimeMillis())
            _state.update { state -> if (state.moment?.id == moment.id) state.copy(load = ViewerLoad.Ready(moment)) else state }
        }

        override fun onCleared() {
            // The viewer closed: what was just watched no longer counts as new for the tab's dot.
            dot.read()
            // And the map shows where the last person watched was, when it isn't showing it (a push's Moment too).
            _state.value.ring?.ring?.let(repository::showWatched)
            super.onCleared()
        }

        private companion object {
            const val MAX_LOADED_CACHE = 48
            const val LINK_REUSE_MS = 10 * 60 * 1000L
            const val READ_AHEAD = 24
            const val PICTURES_AHEAD = 4
            const val SINGLE_READS_AHEAD = 2
            const val MAX_REPLY = 1000
            const val LINGER_MS = 4_000L
        }
    }

/** Ended, removed or no longer visible: not an error to show, the viewer moves on. */
private fun NetworkError.isGone(): Boolean = code == 410 || this == NetworkError.NotFound || serverCode == "MOMENT_ENDED"

private fun NetworkError.viewerMessage(fallback: String): String =
    when (serverCode) {
        "MOMENT_ENDED" -> "This Moment has ended."
        "MOMENT_REPLY_UNAVAILABLE" -> "Pantopus Moments don't take replies."
        "MOMENT_OWN" -> "That's your own Moment."
        else -> if (this is NetworkError.Transport) message else fallback
    }

/** "2h ago" from a Moment's start (board V1). */
internal fun agoLabel(
    iso: String?,
    now: Instant = Instant.now(),
): String? {
    val then = iso?.let { runCatching { Instant.parse(it.replace("+00:00", "Z")) }.getOrNull() } ?: return null
    val minutes = java.time.Duration.between(then, now).toMinutes().coerceAtLeast(0)
    return when {
        minutes < 1 -> "just now"
        minutes < 60 -> "${minutes}m ago"
        minutes < 24 * 60 -> "${minutes / 60}h ago"
        else -> "${minutes / (24 * 60)}d ago"
    }
}

/** The Sky: "Earlier today", or "Yesterday", for a Moment shared later, by the day it went live (`created_at`). */
internal fun earlierLabel(
    iso: String?,
    today: java.time.LocalDate = java.time.LocalDate.now(),
): String {
    val then = iso?.let { runCatching { Instant.parse(it.replace("+00:00", "Z")) }.getOrNull() }
    val day = then?.atZone(java.time.ZoneId.systemDefault())?.toLocalDate()
    return if (day == null || day == today) SkyWords.EARLIER_TODAY else SkyWords.YESTERDAY
}

/** "22h left" until a Moment ends (board V1). */
internal fun leftLabel(
    iso: String?,
    now: Instant = Instant.now(),
): String? {
    val end = iso?.let { runCatching { Instant.parse(it.replace("+00:00", "Z")) }.getOrNull() } ?: return null
    val seconds = java.time.Duration.between(now, end).seconds
    // An ended Moment has no time left to show.
    if (seconds <= 0) return null
    // Under an hour, minutes, never less than "1m left": a Moment in its last seconds is still up. An hour or more
    // rounds up to whole hours, so a Moment just posted for 24 hours says "24h left" (REVIEW P7).
    return if (seconds < 3600) "${(seconds / 60).coerceAtLeast(1)}m left" else "${(seconds + 3599) / 3600}h left"
}

/** Whether a Moment's end time has passed (an unreadable or missing time counts as not ended: the server decides). */
internal fun hasEnded(
    expiresAt: String?,
    now: Instant = Instant.now(),
): Boolean {
    val end = expiresAt?.let { runCatching { Instant.parse(it.replace("+00:00", "Z")) }.getOrNull() } ?: return false
    return !end.isAfter(now)
}
