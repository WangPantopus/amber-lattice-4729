package app.pantopus.android.ui.screens.feed.reinvented

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.moments.MomentDto
import app.pantopus.android.data.api.models.moments.MomentGuessSpotDto
import app.pantopus.android.data.api.models.moments.MomentRingDto
import app.pantopus.android.data.api.models.plans.PlanPinDto
import app.pantopus.android.data.api.models.reinvented.ReinventedAppliedFiltersDto
import app.pantopus.android.data.api.models.reinvented.ReinventedKeptDto
import app.pantopus.android.data.api.models.reinvented.ReinventedMarkDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.location.LocationProvider
import app.pantopus.android.data.location.UserCoordinate
import app.pantopus.android.data.moments.MomentPosting
import app.pantopus.android.data.moments.MomentPostingOutcome
import app.pantopus.android.data.moments.MomentsPosting
import app.pantopus.android.data.moments.MomentsRepository
import app.pantopus.android.data.plans.PlanLocationResolver
import app.pantopus.android.data.posts.PulsePostsRefreshNotifier
import app.pantopus.android.data.pulse.ReinventedBox
import app.pantopus.android.data.pulse.ReinventedFilterQuery
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.data.pulse.ReinventedRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import javax.inject.Inject
import kotlin.math.abs

/** One thing on the one map: a ring is a Moment, a mark a post that stays (a kept Moment too), a ticket a plan. */
sealed interface ReinventedMapItem {
    val id: String
    val latitude: Double
    val longitude: Double

    data class Ring(
        val ring: MomentRingDto,
    ) : ReinventedMapItem {
        override val id: String get() = "ring-${ring.id}"
        override val latitude: Double get() = ring.latitude
        override val longitude: Double get() = ring.longitude
    }

    data class Mark(
        val mark: ReinventedMarkDto,
    ) : ReinventedMapItem {
        override val id: String get() = "mark-${mark.id}"
        override val latitude: Double get() = mark.latitude
        override val longitude: Double get() = mark.longitude
    }

    data class Kept(
        val kept: ReinventedKeptDto,
    ) : ReinventedMapItem {
        override val id: String get() = "kept-${kept.id}"
        override val latitude: Double get() = kept.latitude
        override val longitude: Double get() = kept.longitude
    }

    data class Ticket(
        val ticket: PlanPinDto,
        override val latitude: Double,
        override val longitude: Double,
    ) : ReinventedMapItem {
        override val id: String get() = "ticket-${ticket.id}"
    }

    /** A Heads-up: red, pulsing and always on top. */
    val headsUp: Boolean get() = this is Mark && mark.headsUp
}

/** What the one map shows. */
data class ReinventedMapState(
    /** Where the map opens: the phone's place, else the person's home; null until known. */
    val center: ReinventedPoint? = null,
    /** Where the phone was when the map was last taken to it (the chip, "Show my place", location just allowed); null before. */
    val phone: ReinventedPoint? = null,
    /**
     * Neither is coming (2026-11-30): no place from the phone and no home, as for a newcomer. The map then follows from
     * where it opened, far out, instead of waiting for a place ([ReinventedPulseMap]); "See what's near me" asks for one.
     */
    val placeless: Boolean = false,
    /** The When: All time until the person picks one ([DEFAULT_TIME]). */
    val time: String = DEFAULT_TIME,
    /** Whether the current [time] should be saved as the person's preference (false on First Look auto-widening). */
    val persistTime: Boolean = true,
    val items: List<ReinventedMapItem> = emptyList(),
    /** The peek deck's cards: Heads-ups first, then what was nearest the map's middle when each first came. */
    val deck: List<ReinventedMapItem> = emptyList(),
    /** The card the deck shows, and the pin it lights. */
    val focused: String? = null,
    /** Guess the spot in the area (CONTRACT 5d): a list under the time row, never marks. */
    val guessSpots: List<MomentGuessSpotDto> = emptyList(),
    /** Rings float on the living map (phase 4, `feed/living/LivingMap.kt`): the answer said `heights_on` and `float_on`. */
    val floats: Boolean = false,
    /** My Atlas's map (the person's own kept Moments): no live beams on it (phase 4). */
    val atlas: Boolean = false,
    /** CONTRACT 10a: the filters the server says it applied to this answer; null with none, or while a new read is out. */
    val applied: ReinventedAppliedFiltersDto? = null,
    /** The box [items] were read for (the wider first look, 2026-11-29, waits for the opening view's own answer). */
    val answered: ReinventedBox? = null,
    /** The person has moved the map by hand in this visit: it is never then taken anywhere by itself. */
    val byHand: Boolean = false,
) {
    /** Heads-ups last, so they draw over everything else. */
    val drawOrder: List<ReinventedMapItem> get() = items.filterNot { it.headsUp } + items.filter { it.headsUp }

    companion object {
        const val LIVE = "live"
        const val ALL = "all"

        /**
         * The When for a person who hasn't picked one (founder, 2026-12-03: with few people on Pantopus yet, posts and
         * Moments both start on All time, not Live). Clear comes back to it; filter counts and lines leave it out.
         */
        const val DEFAULT_TIME = ALL
    }
}

/**
 * "Pulse, reinvented" phase 1, the one map (PHASE-1 §2 piece 7, board B4 flat; CONTRACT 6b), behind the list and full
 * screen at the Map height: `GET /api/reinvented/map` for the box in view and a time. Nothing is read before the list's
 * first page has arrived ([allow]), so the map never competes with what opens the tab; then each box is read once the
 * map has been still a moment.
 *
 * Where it opens (2026-12-03, as the iPhone): on the person's place at once when the phone already holds a fix; else
 * far out, and it is taken there once ([findStart]): to the phone's fix when location is allowed (waited for up to 3
 * seconds, never asked for), else to the Home, else it stays far out and "See what's near me" asks. Location allowed
 * later brings it to the person once ([resumed]).
 */
@HiltViewModel
class ReinventedMapViewModel
    @Inject
    constructor(
        private val repository: ReinventedRepository,
        private val location: LocationProvider,
        private val places: PlanLocationResolver,
        internal val posting: MomentsPosting,
        private val moments: MomentsRepository,
        private val postsRefresh: PulsePostsRefreshNotifier,
        private val auth: AuthRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow(ReinventedMapState())
        val state: StateFlow<ReinventedMapState> = _state.asStateFlow()

        /** Moments currently uploading, checking or failed, drawn on the map right away. */
        val postings: StateFlow<List<MomentPosting>> = posting.posts

        private val _postingMessages = MutableSharedFlow<String>(extraBufferCapacity = 4)

        /** Short notices when a Moment finishes uploading ("Your Moment is live...", or held for review). */
        val postingMessages: SharedFlow<String> = _postingMessages.asSharedFlow()

        private val _spotlightId = MutableStateFlow<String?>(null)

        /** Newly published Moment or Post id kept standalone and emphasized briefly so it never hides in a cluster. */
        val spotlightId: StateFlow<String?> = _spotlightId.asStateFlow()
        private var spotlightClear: Job? = null
        private val framedPostingIds = HashSet<String>()

        private val _publishFocus = MutableSharedFlow<Unit>(extraBufferCapacity = 4)

        /** Emitted when the viewer publishes a placed Moment or Post so the screen reveals the map (exits Atlas or full List). */
        val publishFocus: SharedFlow<Unit> = _publishFocus.asSharedFlow()

        val viewerId: String? get() = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id
        val viewerAvatarUrl: String? get() = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.avatarUrl

        private val _flight = MutableStateFlow<ReinventedFlight?>(null)

        /** Where the map glides next (a card swiped to, a place tapped in the list); the screen moves the camera. */
        val flight: StateFlow<ReinventedFlight?> = _flight.asStateFlow()
        private var flights = 0

        private var allowed = false
        private var box: ReinventedBox? = null
        private var pendingBox: ReinventedBox? = null
        private var reading: Job? = null

        /** Location was not allowed when the map was made, and the map has not been taken to the person since. */
        private var withoutLocation = !places.hasLocationPermission()
        private var locating: Job? = null

        /** The one "Show my place" under way ([flyHere]): a second tap starts over. */
        private var showingHere: Job? = null

        /** The kept time already given to the map ([takeKept]). */
        private var keptTaken: String? = null

        /** PHASE-5 B, the filters while any is on (CONTRACT 10a, no `when`); null reads the map exactly as before. */
        private var filters: ReinventedFilterQuery? = null

        private val _zoomOuts = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

        /** Emitted when the empty state asks the map to zoom out one step. */
        val zoomOuts: SharedFlow<Unit> = _zoomOuts.asSharedFlow()

        /** The wider first look (2026-11-29): once a visit, where the nearest things are when the opening view is empty. */
        val firstLook =
            ReinventedFirstLook(
                scope = viewModelScope,
                read = {
                    val fix = location.cachedCoordinate()?.let { ReinventedPoint(it.latitude, it.longitude) }
                    repository.nearest(fix, _state.value.time, filters)
                },
                // "Be the first." only where no answer means nothing within 100 miles at all: All time, or Live (it
                // widens to All time); a narrower When or a filter keeps its own empty words.
                filtered = { filters != null || _state.value.time !in setOf(ReinventedMapState.LIVE, ReinventedMapState.ALL) },
                onTime = { widened -> pickTime(widened, persist = false) },
            )

        init {
            // The phone's place, when it already has one, without waiting: the map opens there.
            val fix = location.cachedCoordinate()
            if (fix != null) {
                _state.update { it.copy(center = ReinventedPoint(fix.latitude, fix.longitude)) }
            } else {
                findStart()
            }
            observePublishing()
        }

        private fun observePublishing() {
            val coalesceRefresh: (ReinventedBox?) -> Unit = { dest ->
                if (dest != null) pendingBox = dest
                readSoon(waitMs = PUBLISH_COALESCE_MS)
            }
            val ensureNow: () -> Unit = {
                if (_state.value.time == "tonight" || _state.value.time == "weekend") {
                    _state.update { it.copy(time = ReinventedMapState.DEFAULT_TIME, persistTime = false) }
                    coalesceRefresh(null)
                }
            }
            val spotlight: (String) -> Unit = { id ->
                ensureNow()
                _spotlightId.value = id
                spotlightClear?.cancel()
                spotlightClear =
                    viewModelScope.launch {
                        delay(SPOTLIGHT_MS)
                        if (_spotlightId.value == id) _spotlightId.value = null
                    }
            }
            val frame: (Double?, Double?) -> ReinventedBox? = { lat, lng ->
                ensureNow()
                if (lat != null && lng != null) {
                    _publishFocus.tryEmit(Unit)
                    val point = ReinventedPoint(lat, lng)
                    firstLook.moved()
                    val mode = box.frameMode(point)
                    if (mode != FrameMode.NONE) {
                        if (_flight.value?.point?.near(point) != true) flyTo(point, zoomIn = mode == FrameMode.ZOOM_IN)
                        box.destinationBox(point, mode)
                    } else {
                        null
                    }
                } else {
                    null
                }
            }
            viewModelScope.launch {
                posting.posts.collect { list ->
                    val activeIds = list.mapTo(HashSet(list.size)) { it.momentId }
                    framedPostingIds.retainAll(activeIds)
                    val fresh = list.lastOrNull { it.latitude != null && it.longitude != null && it.momentId !in framedPostingIds }
                    if (fresh != null) {
                        framedPostingIds.addAll(activeIds)
                        frame(fresh.latitude, fresh.longitude)
                    }
                }
            }
            viewModelScope.launch {
                posting.outcomes.collect { outcome ->
                    val dest =
                        when (outcome) {
                            is MomentPostingOutcome.Held -> {
                                _postingMessages.tryEmit(HELD_NOTICE)
                                null
                            }
                            is MomentPostingOutcome.Live -> {
                                // Made from Pulse's +, its line comes with its row ([ReinventedPulseViewModel.own]).
                                if (!posting.isFromPulse(outcome.moment.id)) outcome.moment.liveNotice()?.let(_postingMessages::tryEmit)
                                spotlight(outcome.moment.id)
                                frame(outcome.moment.latitude, outcome.moment.longitude)
                            }
                        }
                    coalesceRefresh(dest)
                }
            }
            viewModelScope.launch { moments.changes.collect { coalesceRefresh(null) } }
            // A post hidden from its card, or somebody muted: their pins go too.
            viewModelScope.launch { postsRefresh.takenOut.collect { coalesceRefresh(null) } }
            viewModelScope.launch { postsRefresh.ended.collect { coalesceRefresh(null) } }
            viewModelScope.launch {
                postsRefresh.created.collect { created ->
                    spotlight(created.postId)
                    val dest = frame(created.latitude, created.longitude)
                    coalesceRefresh(dest)
                }
            }
        }

        /**
         * No fix held when the map is made: it opens far out, and its place is found at once rather than after the list's
         * first page. The phone's fix when location is allowed (it used to go to the Home even then, and stayed far out
         * for a person with no Home though the phone knew where it was), else the Home, looked up meanwhile; with
         * neither the map stays far out ([ReinventedMapState.placeless]).
         */
        private fun findStart() {
            viewModelScope.launch {
                val home = async { places.home() }
                val fix =
                    if (places.hasLocationPermission()) {
                        // With a Home to fall back on (the phone's own copy answers at once) the fix gets a short wait:
                        // nothing is read or listed for the far view meanwhile, and a slow GPS must not hold the map and
                        // the list that follows it for three seconds where it used to open on the Home at once. With no
                        // Home there is nothing else to show, so the fix gets its whole wait.
                        val known = withTimeoutOrNull(HOME_PEEK_MS) { home.await() } != null
                        location.requestCurrent(if (known) START_FIX_WITH_HOME_MS else START_FIX_MS)
                    } else {
                        null
                    }
                if (fix != null) home.cancel()
                val point = fix?.asPoint() ?: home.await()?.let { ReinventedPoint(it.latitude, it.longitude) }
                _state.update {
                    when {
                        it.center != null -> it
                        point == null -> it.copy(placeless = true)
                        else -> it.copy(center = point)
                    }
                }
            }
        }

        /** The list's first page arrived (or could not be read): the map may read now. */
        fun allow() {
            if (allowed) return
            allowed = true
            readSoon(waitMs = 0L)
        }

        /** The map settled on a box. The first one is read at once: nothing is on screen to settle. */
        fun moved(next: ReinventedBox) {
            if (next == box) return
            val first = box == null
            box = next
            pendingBox = null
            readSoon(waitMs = if (first) 0L else SETTLE_MS)
        }

        /**
         * The time kept on this phone, given to the map once per kept value. Given again each time Pulse showed (back
         * from a post, the viewer, another tab), it put the kept time back over the one the person had just picked.
         */
        fun takeKept(time: String) {
            if (time == keptTaken) return
            keptTaken = time
            if (_state.value.persistTime) pickTime(time)
        }

        /** The kept [time] has been given to the map already; true when there is none. */
        fun tookKept(time: String?): Boolean = time == null || time == keptTaken

        /** The time row's choice: back (Live, Today, This week, All time) or forward (Tonight, This weekend). */
        fun pickTime(
            time: String,
            persist: Boolean = true,
        ) {
            if (time == _state.value.time && persist == _state.value.persistTime) return
            _state.update { it.copy(time = time, persistTime = persist) }
            readSoon(waitMs = 0L)
        }

        /** Widens the map one step from the empty state. */
        fun zoomOut() {
            firstLook.moved()
            _zoomOuts.tryEmit(Unit)
        }

        /** Read again (a pull on the list, coming back to the tab). */
        fun refresh() = readSoon(waitMs = 0L)

        /** The filters changed (PHASE-5 B): the map reads again with them. */
        fun filter(query: ReinventedFilterQuery?) {
            if (query == filters) return
            filters = query
            // What the last answer applied is no longer what is asked: the line says the phone's choice until the next one.
            _state.update { it.copy(applied = null) }
            readSoon(waitMs = 0L)
        }

        /** The deck moved to [item]: its pin lights and the map glides to it. A row opened ([glide] false) only lights it. */
        fun focus(
            item: ReinventedMapItem,
            glide: Boolean = true,
        ) {
            _state.update { it.copy(focused = item.id) }
            if (glide) flyTo(ReinventedPoint(item.latitude, item.longitude))
        }

        /** Glides the map to a place (a card's place, a pin the deck moved to). */
        fun flyTo(
            point: ReinventedPoint,
            zoomIn: Boolean = false,
            elsewhere: Boolean = false,
        ) {
            flights += 1
            _flight.value = ReinventedFlight(point, flights, zoomIn, elsewhere)
        }

        /**
         * The screen flew the map to flight [serial]: taken once. Left as the map's flight, it was flown again each time
         * Pulse showed (back from a post, a turn of the phone) though the person had since moved the map elsewhere.
         */
        fun landed(serial: Int) {
            _flight.update { if (it?.serial == serial) null else it }
        }

        /** The person's hand moved the map. */
        fun handMoved() {
            if (!_state.value.byHand) _state.update { it.copy(byHand = true) }
        }

        /** "See what's near me" found the phone: the map glides there, and that is its place from now on. */
        fun nearMe(point: ReinventedPoint) {
            took(point)
            flyTo(point, zoomIn = true, elsewhere = true)
        }

        /**
         * "Show my place" and the searched place's ✕: the map glides to where the person is. The fix the phone holds,
         * else the place the map opened on, at once; then, with location allowed, a new fix is always asked for (never
         * the permission) and the map goes on to it when it is somewhere else. A held fix may be two minutes old: taken
         * alone, the button put the map back on the town the phone had just left. It used to go to where the phone was
         * when the tab was made, and did nothing for a map that never had a place.
         */
        fun flyHere(zoomIn: Boolean) {
            showingHere?.cancel()
            showingHere =
                viewModelScope.launch {
                    // A map that never had a place is still far out: it comes in to the zoom it opens at.
                    val close = zoomIn || _state.value.center == null
                    val held = location.cachedCoordinate()?.asPoint()
                    val first = held ?: _state.value.center
                    if (held != null) took(held)
                    if (first != null) flyTo(first, close, elsewhere = true)
                    if (!places.hasLocationPermission()) return@launch
                    val fresh = location.requestCurrent(START_FIX_MS)?.asPoint() ?: return@launch
                    took(fresh)
                    if (first == null || !first.near(fresh)) flyTo(fresh, close, elsewhere = true)
                }
        }

        /**
         * Pulse is at the front again. Location was not allowed when the map was made and is now (asked for elsewhere, or
         * turned on in Settings): the map is taken to the person, once, unless they have since moved it by hand or lit a
         * pin, or [elsewhere] says a place is searched or My Atlas is open.
         */
        fun resumed(elsewhere: () -> Boolean) {
            if (!withoutLocation || !places.hasLocationPermission() || locating?.isActive == true) return
            val untouched = { !_state.value.byHand && _state.value.focused == null && !elsewhere() }
            if (!untouched()) {
                withoutLocation = false
                return
            }
            locating =
                viewModelScope.launch {
                    val fix = location.cachedCoordinate() ?: location.requestCurrent(START_FIX_MS) ?: return@launch
                    // The chip or "Show my place" got there meanwhile.
                    if (!withoutLocation) return@launch
                    if (untouched()) nearMe(fix.asPoint()) else withoutLocation = false
                }
        }

        /** The map has been taken to the phone's place: it is the map's place now. */
        private fun took(point: ReinventedPoint) {
            withoutLocation = false
            _state.update { it.copy(center = point, phone = point, placeless = false) }
        }

        private fun readSoon(waitMs: Long) {
            if (!allowed) return
            val fallbackArea = pendingBox ?: box ?: return
            reading?.cancel()
            reading =
                viewModelScope.launch {
                    if (waitMs > 0) delay(waitMs)
                    val area = pendingBox.also { pendingBox = null } ?: box ?: fallbackArea
                    val time = _state.value.time
                    // One more try (a new box cancels this read): a failed read left the map without pins until it moved.
                    val answer = readTwice { repository.map(area, time, filters) } as? NetworkResult.Success ?: return@launch
                    val map = answer.data
                    val items =
                        map.rings.filterNot { it.noLocation }.map(ReinventedMapItem::Ring) +
                            map.marks.map(ReinventedMapItem::Mark) +
                            map.kept.map(ReinventedMapItem::Kept) +
                            map.tickets.mapNotNull { ticket ->
                                val lat = ticket.latitude ?: return@mapNotNull null
                                val lng = ticket.longitude ?: return@mapNotNull null
                                ReinventedMapItem.Ticket(ticket, lat, lng)
                            }
                    val spots = map.guessSpots.filter { it.momentId != null }
                    _state.update {
                        if (it.time == time) {
                            it.copy(
                                items = items,
                                deck = arrange(it.deck, items, area),
                                guessSpots = spots,
                                floats = map.heightsOn && map.floatOn,
                                applied = map.filters,
                                answered = area,
                            )
                        } else {
                            it
                        }
                    }
                    posting.posts.value
                        .filter { it.stage == MomentPosting.Stage.DONE }
                        .forEach { done ->
                            if (items.any { it.containsMoment(done.momentId) }) posting.markShown(done.momentId)
                        }
                }
        }

        private companion object {
            const val SETTLE_MS = 350L
            const val PUBLISH_COALESCE_MS = 40L
            const val SPOTLIGHT_MS = 20_000L
            const val HELD_NOTICE = "Your Moment is waiting for a quick review before it shows."

            /** How long the map waits for the phone's fix when it has no Home to open on (the iPhone's 3 seconds). */
            const val START_FIX_MS = 3_000L

            /** The same wait when a Home is known: then the Home, at once (a fix the phone held is still taken first). */
            const val START_FIX_WITH_HOME_MS = 1_200L

            /** How long the Home's own lookup is given before the fix's wait is chosen. */
            const val HOME_PEEK_MS = 300L
        }
    }

private fun UserCoordinate.asPoint() = ReinventedPoint(latitude, longitude)

/** Within about a hundred metres: the map is already there. */
internal fun ReinventedPoint.near(other: ReinventedPoint): Boolean =
    abs(latitude - other.latitude) + abs(longitude - other.longitude) < NEAR_DEGREES

private const val NEAR_DEGREES = 0.001
private const val WIDE_FRAME_SPAN_DEGREES = 0.35
private const val DEST_ZOOM_SPAN_DEGREES = 0.08
private const val MAX_LATITUDE = 89.9
private const val MAX_LONGITUDE = 179.9

private enum class FrameMode { NONE, PAN, ZOOM_IN }

/** Whether bringing [point] into view needs no move, a smooth pan at the current zoom, or a zoom-in from a wide view. */
private fun ReinventedBox?.frameMode(point: ReinventedPoint): FrameMode {
    val area = this ?: return FrameMode.NONE
    val tooWide = (area.north - area.south) > WIDE_FRAME_SPAN_DEGREES || (area.east - area.west) > WIDE_FRAME_SPAN_DEGREES
    val outside = point.latitude !in area.south..area.north || point.longitude !in area.west..area.east
    return when {
        tooWide -> FrameMode.ZOOM_IN
        outside -> FrameMode.PAN
        else -> FrameMode.NONE
    }
}

/** Approximate destination box around [point] so `/api/reinvented/map` prefetches in parallel with the camera glide. */
private fun ReinventedBox?.destinationBox(
    point: ReinventedPoint,
    mode: FrameMode,
): ReinventedBox? {
    val area = this ?: return null
    val latSpan = if (mode == FrameMode.ZOOM_IN) DEST_ZOOM_SPAN_DEGREES else (area.north - area.south)
    val lngSpan = if (mode == FrameMode.ZOOM_IN) DEST_ZOOM_SPAN_DEGREES else (area.east - area.west)
    return ReinventedBox(
        south = (point.latitude - latSpan / 2).coerceIn(-MAX_LATITUDE, MAX_LATITUDE),
        west = (point.longitude - lngSpan / 2).coerceIn(-MAX_LONGITUDE, MAX_LONGITUDE),
        north = (point.latitude + latSpan / 2).coerceIn(-MAX_LATITUDE, MAX_LATITUDE),
        east = (point.longitude + lngSpan / 2).coerceIn(-MAX_LONGITUDE, MAX_LONGITUDE),
    )
}

internal fun MomentDto.liveNotice(): String? {
    val shows = "It shows for ${if (hours == 1) "1 hour" else "$hours hours"}."
    val part = series
    return when {
        part == null -> "Your Moment is live. $shows"
        part.index == part.count -> "Your video is live. $shows"
        else -> null
    }
}

internal fun ReinventedMapItem.containsMoment(momentId: String): Boolean =
    when (this) {
        is ReinventedMapItem.Ring -> ring.moments.any { it.id == momentId }
        is ReinventedMapItem.Kept -> kept.moment.id == momentId
        is ReinventedMapItem.Mark, is ReinventedMapItem.Ticket -> false
    }

/**
 * A read that failed for want of the server (no connection, a timeout, a 5xx) is asked once more after a short wait; a
 * refusal is not. Cancelling the caller cancels the wait.
 */
internal suspend fun <T> readTwice(read: suspend () -> NetworkResult<T>): NetworkResult<T> {
    val first = read()
    val error = (first as? NetworkResult.Failure)?.error ?: return first
    if (error !is NetworkError.Transport && error !is NetworkError.Server && error != NetworkError.RetriesExhausted) return first
    delay(READ_AGAIN_MS)
    return read()
}

private const val READ_AGAIN_MS = 2_000L

/** One glide of the map; [serial] tells two glides to the same place apart. */
data class ReinventedFlight(
    val point: ReinventedPoint,
    val serial: Int,
    /** "See what's near me" (2026-11-30): in to the zoom the map opens at, not the zoom it is at. */
    val zoomIn: Boolean = false,
    /** To another place (to where the person is), not to a pin or a row's: the list there starts at its top (2026-12-22). */
    val elsewhere: Boolean = false,
)

/**
 * The deck's cards: those already in it keep their places (swiping moves the map, which reads again, and must never
 * reshuffle what is under the thumb), then the new ones, Heads-ups first and the rest nearest the box's middle first.
 */
internal fun arrange(
    deck: List<ReinventedMapItem>,
    items: List<ReinventedMapItem>,
    box: ReinventedBox,
): List<ReinventedMapItem> {
    val byId = items.associateBy { it.id }
    val kept = deck.mapNotNull { byId[it.id] }
    val keptIds = kept.mapTo(mutableSetOf()) { it.id }
    val middleLat = (box.south + box.north) / 2
    val middleLng = (box.west + box.east) / 2
    val fresh =
        items
            .filterNot { it.id in keptIds }
            .sortedWith(
                compareByDescending<ReinventedMapItem> { it.headsUp }
                    .thenBy { squared(it.latitude - middleLat) + squared(it.longitude - middleLng) },
            )
    return kept + fresh
}

private fun squared(value: Double): Double = value * value
