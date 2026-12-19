package app.pantopus.android.ui.screens.businessmap

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businessdiscovery.BusinessDiscoveryItem
import app.pantopus.android.data.api.models.businessdiscovery.BusinessListingDetail
import app.pantopus.android.data.api.models.businessdiscovery.BusinessLiveMomentDto
import app.pantopus.android.data.api.models.businessdiscovery.BusinessMapCell
import app.pantopus.android.data.api.models.businessdiscovery.BusinessMapListing
import app.pantopus.android.data.api.models.businessdiscovery.BusinessMapMarker
import app.pantopus.android.data.api.models.businessdiscovery.BusinessSearchListing
import app.pantopus.android.data.api.models.businessdiscovery.ItemSearchHitDto
import app.pantopus.android.data.api.models.businessdiscovery.MatchedItemDto
import app.pantopus.android.data.api.models.businesses.BusinessDetailResponse
import app.pantopus.android.data.api.models.businesses.BusinessPublicResponse
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businessdiscovery.BusinessDiscoveryRepository
import app.pantopus.android.data.businessdiscovery.BusinessMapFeature
import app.pantopus.android.data.businessdiscovery.BusinessMapFilters
import app.pantopus.android.data.businesses.BusinessBeaconEvent
import app.pantopus.android.data.businesses.BusinessBeaconSource
import app.pantopus.android.data.businesses.BusinessBeacons
import app.pantopus.android.data.businesses.BusinessQuotesRepository
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.data.location.LocationProvider
import app.pantopus.android.data.plans.PlanLocationResolver
import app.pantopus.android.data.pulse.ReinventedBox
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.ui.screens.contentdetail.GigOpenChatEvent
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlin.math.abs
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt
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

/** What the map draws, as the server said (CONTRACT 5): an app never decides it itself. */
enum class BusinessMapMode {
    Unknown,
    Pins,
    Cells,
    ZoomIn,
    ;

    /** The list follows the map (pins, or before the first answer); a wide view lists nothing until a search. */
    val lists: Boolean get() = this == Unknown || this == Pins
}

/** A business on Pantopus, from the map's markers or the search's results. */
data class PantopusBusiness(
    val id: String,
    val username: String?,
    val name: String,
    val pictureUrl: String?,
    val verified: Boolean,
    val rating: Double?,
    val reviewCount: Int,
    val openNow: Boolean?,
    val kind: String?,
    val group: String?,
    val point: ReinventedPoint?,
    val distanceMiles: Double? = null,
    /** How many live Business Moments the person may see (CONTRACT 11): "Live Moment" beside "On Pantopus". */
    val liveMomentCount: Int = 0,
    /** The newest of them, drawn on the card until the business's page answers. */
    val liveMoment: BusinessLiveMomentDto? = null,
    /** Wave D: what it sells that fits the search, at most three. */
    val matchedItems: List<MatchedItemDto> = emptyList(),
)

/** One business on the map, in the list and in the peek deck. */
sealed interface BusinessPin {
    val key: String
    val name: String
    val point: ReinventedPoint?

    data class OnPantopus(val business: PantopusBusiness) : BusinessPin {
        override val key: String get() = "b:${business.id}"
        override val name: String get() = business.name
        override val point: ReinventedPoint? get() = business.point
    }

    data class Listing(
        val id: String,
        override val name: String,
        val group: String?,
        val category: String?,
        override val point: ReinventedPoint?,
        val openNow: Boolean?,
        val city: String? = null,
        val servesArea: Boolean = false,
        val distanceM: Double? = null,
    ) : BusinessPin {
        override val key: String get() = "l:$id"
    }
}

/** The list under the map (CONTRACT 7). */
data class BusinessMapList(
    val rows: List<BusinessPin> = emptyList(),
    val listingsTotal: Int = 0,
    val page: Int = 1,
    val hasMore: Boolean = false,
    val loading: Boolean = false,
    val failed: Boolean = false,
    /** A read has answered for the box (or the query) on screen. */
    val read: Boolean = false,
)

/** Wave D: the things that fit the search, in place of the businesses while "Items nearby" is on. */
data class BusinessItemList(
    val rows: List<ItemSearchHitDto> = emptyList(),
    val total: Int = 0,
    val page: Int = 1,
    val hasMore: Boolean = false,
    val loading: Boolean = false,
    val failed: Boolean = false,
    val read: Boolean = false,
)

/** The card a pin or a row opened. */
sealed interface BusinessCard {
    val pin: BusinessPin

    data class Loading(override val pin: BusinessPin) : BusinessCard

    data class Failed(override val pin: BusinessPin) : BusinessCard

    data class Listing(override val pin: BusinessPin, val detail: BusinessListingDetail, val attribution: String?) : BusinessCard

    data class OnPantopus(
        override val pin: BusinessPin.OnPantopus,
        val detail: BusinessDetailResponse?,
        val page: BusinessPublicResponse?,
        val following: Boolean? = null,
    ) : BusinessCard
}

/** Where distances are measured from: the home first, else the phone. */
data class BusinessOrigin(val point: ReinventedPoint, val home: Boolean)

data class BusinessMapState(
    /** Where the map opens: the phone's place or the home; null until known (it opens on the country). */
    val center: ReinventedPoint? = null,
    val origin: BusinessOrigin? = null,
    val box: ReinventedBox? = null,
    val zoom: Float = 0f,
    val mode: BusinessMapMode = BusinessMapMode.Unknown,
    val markers: List<BusinessMapMarker> = emptyList(),
    val listings: List<BusinessMapListing> = emptyList(),
    val cells: List<BusinessMapCell> = emptyList(),
    val listingsTotal: Int = 0,
    val attribution: String? = null,
    val mapReading: Boolean = false,
    val mapFailed: Boolean = false,
    /** The words in the search box. */
    val typed: String = "",
    /** The search that is on: its words, and the box it looked in. */
    val searched: String? = null,
    val searchedBox: ReinventedBox? = null,
    /** The map moved away from [searchedBox]: "Search this area" shows. */
    val searchHere: Boolean = false,
    val filters: BusinessMapFilters = BusinessMapFilters(),
    val list: BusinessMapList = BusinessMapList(),
    /** Wave D: "Items nearby" is on: the sheet lists things, not businesses. */
    val showsItems: Boolean = false,
    val items: BusinessItemList = BusinessItemList(),
    val card: BusinessCard? = null,
    /** The deck's card at the front: its pin is lit while no card is open. */
    val focused: String? = null,
    /** The person's place has been looked for (found or not): with none, the map reads where it is. */
    val looked: Boolean = false,
) {
    /** The peek deck: one card per business on the map, Pantopus businesses first, the list's order (nearest first). */
    val deck: List<BusinessPin>
        get() = list.rows.filter { it.point != null }.take(DECK_MAX)

    /** The pins the map draws: the search's while one is on, otherwise the map's own answer. */
    val pins: List<BusinessPin>
        get() =
            if (searched != null) {
                list.rows.filter { it.point != null }
            } else {
                markers.mapNotNull { it.asPin() } + listings.map { it.asPin() }
            }

    /** "214 businesses here · 9 on Pantopus", or what the map says instead. */
    val line: String
        get() =
            when {
                showsItems && searched == null -> "Search for something to buy or book"
                showsItems && items.failed && items.rows.isEmpty() -> "Couldn't search here"
                showsItems && !items.read -> "Searching for “$searched”…"
                showsItems && items.rows.isEmpty() -> "No “$searched” nearby"
                showsItems -> "${count(items.total.coerceAtLeast(items.rows.size))} ${if (items.rows.size == 1) "item" else "items"} nearby"
                searched != null && list.failed && list.rows.isEmpty() -> "Couldn't search here"
                searched != null && list.read -> searchLine(searched, list)
                searched != null -> "Searching for “$searched”…"
                mapFailed -> "Couldn't load businesses here"
                mode == BusinessMapMode.ZoomIn -> "Zoom in to see businesses"
                mode == BusinessMapMode.Cells -> countLine(listingsTotal + markers.size, inView = true)
                mode == BusinessMapMode.Pins -> pinsLine(listingsTotal + markers.size, markers.size, filters.onPantopus)
                else -> "Businesses near you"
            }
}

private const val DECK_MAX = 50

private fun searchLine(
    q: String,
    list: BusinessMapList,
): String {
    val pantopus = list.rows.count { it is BusinessPin.OnPantopus }
    val total = list.listingsTotal + pantopus
    return if (total == 0) "No “$q” here" else "${count(total)} for “$q”"
}

private fun countLine(
    total: Int,
    inView: Boolean,
): String =
    if (total == 0) {
        "No businesses here"
    } else {
        "${count(
            total,
        )} ${if (total == 1) "business" else "businesses"} ${if (inView) "in view" else "here"}"
    }

private fun pinsLine(
    total: Int,
    onPantopus: Int,
    onlyPantopus: Boolean,
): String =
    when {
        onlyPantopus && onPantopus == 0 -> "No businesses on Pantopus here yet"
        onlyPantopus -> "$onPantopus on Pantopus here"
        total == 0 -> "No businesses here"
        onPantopus == 0 -> countLine(total, inView = false)
        else -> "${countLine(total, inView = false)} · $onPantopus on Pantopus"
    }

/** 73,400 */
private fun count(n: Int): String = "%,d".format(n)

internal fun BusinessMapMarker.asPantopus(): PantopusBusiness =
    PantopusBusiness(
        id = businessUserId,
        username = username,
        name = name?.takeIf { it.isNotBlank() } ?: username ?: "Business",
        pictureUrl = profilePictureUrl,
        verified = verified,
        rating = averageRating,
        reviewCount = reviewCount,
        openNow = isOpenNow,
        kind = categories.firstOrNull(),
        group = group,
        point = if (latitude != null && longitude != null) ReinventedPoint(latitude, longitude) else null,
        liveMomentCount = activeMomentCount,
        liveMoment = latestMoment,
        matchedItems = matchedItems.orEmpty(),
    )

private fun BusinessMapMarker.asPin(): BusinessPin? = asPantopus().takeIf { it.point != null }?.let { BusinessPin.OnPantopus(it) }

private fun BusinessMapListing.asPin(): BusinessPin.Listing =
    BusinessPin.Listing(id = id, name = name, group = group, category = category, point = ReinventedPoint(lat, lng), openNow = openNow)

private fun BusinessSearchListing.asPin(): BusinessPin.Listing =
    BusinessPin.Listing(
        id = id,
        name = name,
        group = group,
        category = category,
        point = if (lat != null && lng != null && !servesArea) ReinventedPoint(lat, lng) else null,
        openNow = openNow,
        city = city,
        servesArea = servesArea,
        distanceM = distanceM,
    )

/**
 * The business map (founder, 2026-12-09; CONTRACT 1, 5 to 8): reads the map's answer each time the map rests, and the
 * list under it; a search looks in the box on screen until "Search this area" moves it. A pin or a row opens its card.
 */
@HiltViewModel
@Suppress("TooManyFunctions")
class BusinessMapViewModel
    @Inject
    constructor(
        private val repository: BusinessDiscoveryRepository,
        private val businesses: BusinessesRepository,
        private val feature: BusinessMapFeature,
        private val location: LocationProvider,
        private val places: PlanLocationResolver,
        /** "Ask for a quote" from a card (Wave C), as the business page asks. */
        private val quotes: BusinessQuotesRepository? = null,
        /** Wave F §4.1: a card opened and its buttons tapped, counted for the business without saying who. */
        private val beacons: BusinessBeacons? = null,
    ) : ViewModel() {
        private val _state = MutableStateFlow(BusinessMapState())
        val state: StateFlow<BusinessMapState> = _state.asStateFlow()

        private val _flights = MutableSharedFlow<BusinessFlight>(extraBufferCapacity = 1)

        /** Where the map should glide: a picked row or deck card, a bubble, the person's place. */
        val flights: SharedFlow<BusinessFlight> = _flights.asSharedFlow()

        private val _notes = MutableSharedFlow<String>(extraBufferCapacity = 1)

        /** One-line notes: a report sent, a follow, a refusal. */
        val notes: SharedFlow<String> = _notes.asSharedFlow()

        private val _quoteChats = MutableSharedFlow<GigOpenChatEvent>(extraBufferCapacity = 1)

        /** "Ask for a quote" from a card: the chat with the business, the server's words waiting unsent in its box. */
        val quoteChats: SharedFlow<GigOpenChatEvent> = _quoteChats.asSharedFlow()
        private var askingQuote = false

        private var mapJob: Job? = null
        private var listJob: Job? = null
        private var itemsJob: Job? = null
        private var cardJob: Job? = null

        /** The next rest comes from a glide the app made to a business: the list stays as it is. */
        private var keepListUntil = 0L

        /** The box and filters the list (without a search) was last asked for. */
        private var listReadFor: Pair<ReinventedBox, BusinessMapFilters>? = null

        init {
            val fix = location.cachedCoordinate()?.let { ReinventedPoint(it.latitude, it.longitude) }
            if (fix != null) _state.update { it.copy(center = fix) }
            // As Pulse finds its start: the phone's fix and the home at once; the map goes to the fix as soon as it comes,
            // else to the home; neither holds the map for long. Distances are from the home when there is one.
            viewModelScope.launch {
                val home = async { places.home()?.let { ReinventedPoint(it.latitude, it.longitude) } }
                val device =
                    fix ?: if (places.hasLocationPermission()) {
                        location.requestCurrent(START_FIX_MS)?.let { ReinventedPoint(it.latitude, it.longitude) }
                    } else {
                        null
                    }
                if (device != null) _state.update { it.copy(center = it.center ?: device) }
                val homePoint = withTimeoutOrNull(HOME_WAIT_MS) { home.await() }
                _state.update {
                    it.copy(
                        looked = true,
                        center = it.center ?: homePoint,
                        origin =
                            homePoint?.let {
                                    h ->
                                BusinessOrigin(h, home = true)
                            } ?: device?.let { d -> BusinessOrigin(d, home = false) },
                    )
                }
            }
        }

        /** The map rests on [box] at [zoom]: its answer is read, and the list follows it unless a search is on. */
        fun moved(
            box: ReinventedBox,
            zoom: Float,
        ) {
            val before = _state.value
            if (before.box == box && before.zoom == zoom && before.mode != BusinessMapMode.Unknown) return
            // A search asked for before the map first rested had nowhere to look: it looks here.
            val searchWaits = before.searched != null && before.searchedBox == null
            _state.update {
                it.copy(
                    box = box,
                    zoom = zoom,
                    searchedBox = if (searchWaits) box else it.searchedBox,
                    searchHere = it.searched != null && it.searchedBox?.let { s -> farFrom(s, box) } == true,
                )
            }
            // A glide the app made to a business (a deck card, a row) keeps the list as it is: it never reorders under the
            // person's thumb. Their own moves read it again.
            val follow = System.currentTimeMillis() > keepListUntil
            keepListUntil = 0L
            readMap(followList = follow)
            // While the last answer was pins the list is read beside the map; out of a wide view it follows the answer.
            val listFollows = follow && _state.value.searched == null && before.mode.lists
            if (searchWaits || listFollows) readList(page = 1)
        }

        /** Typing in the search box. */
        fun type(text: String) {
            _state.update { it.copy(typed = text.take(MAX_QUERY)) }
            if (text.isBlank() && _state.value.searched != null) clearSearch()
        }

        /** The search key: looks for the words in the box on screen. */
        fun search() {
            val q = _state.value.typed.trim()
            if (q.isEmpty()) {
                clearSearch()
                return
            }
            _state.update {
                it.copy(
                    searched = q,
                    searchedBox = it.box,
                    searchHere = false,
                    card = null,
                    list = BusinessMapList(loading = true),
                    items = BusinessItemList(),
                )
            }
            readList(page = 1)
            if (_state.value.showsItems) readItems(page = 1)
        }

        /** Wave D: "Items nearby": the same words, but the things themselves; a second tap goes back to the businesses. */
        fun toggleItems() {
            _state.update { it.copy(showsItems = !it.showsItems, card = null) }
            val state = _state.value
            if (state.showsItems && state.searched != null && !state.items.read) readItems(page = 1)
        }

        fun moreItems() {
            val items = _state.value.items
            if (!items.loading && items.hasMore) readItems(page = items.page + 1)
        }

        fun retryItems() = readItems(page = 1)

        private fun readItems(page: Int) {
            val state = _state.value
            val q = state.searched?.takeIf { it.length >= MIN_ITEM_QUERY }
            val box = state.searchedBox ?: state.box
            itemsJob?.cancel()
            if (q == null || box == null) {
                // One letter names nothing to buy.
                _state.update { it.copy(items = BusinessItemList(read = true)) }
                return
            }
            _state.update { it.copy(items = it.items.copy(loading = true, failed = false)) }
            itemsJob =
                viewModelScope.launch {
                    when (val answer = repository.searchItems(q, box, page)) {
                        is NetworkResult.Success ->
                            _state.update {
                                val before = if (page == 1) emptyList() else it.items.rows
                                val rows = (before + answer.data.items.orEmpty()).distinctBy(ItemSearchHitDto::id)
                                it.copy(
                                    items =
                                        BusinessItemList(
                                            rows = rows,
                                            total = answer.data.total ?: rows.size,
                                            page = page,
                                            hasMore = answer.data.hasMore == true,
                                            read = true,
                                        ),
                                )
                            }
                        is NetworkResult.Failure ->
                            _state.update {
                                // A server that doesn't search items has none to show.
                                val none = answer.error is NetworkError.NotFound
                                it.copy(items = it.items.copy(loading = false, failed = !none, read = true))
                            }
                    }
                }
        }

        /** "Search this area": the same words in the box now on screen. */
        fun searchHere() {
            _state.update {
                it.copy(searchedBox = it.box, searchHere = false, list = it.list.copy(loading = true), items = BusinessItemList())
            }
            readList(page = 1)
            if (_state.value.showsItems) readItems(page = 1)
        }

        /** ✕ in the search box: the map's own answer and the box's list again. */
        fun clearSearch() {
            val lists = _state.value.mode.lists
            _state.update {
                it.copy(
                    typed = "",
                    searched = null,
                    searchedBox = null,
                    searchHere = false,
                    items = BusinessItemList(),
                    list = BusinessMapList(loading = lists, read = !lists),
                )
            }
            if (lists) readList(page = 1)
        }

        /** A group chip: one group at a time (as on the iPhone); a second tap clears it. */
        fun toggleGroup(key: String) {
            setFilters(_state.value.filters.let { f -> f.copy(groups = if (key in f.groups) emptySet() else setOf(key)) })
        }

        fun toggleOpenNow() = setFilters(_state.value.filters.let { it.copy(openNow = !it.openNow) })

        fun toggleOnPantopus() = setFilters(_state.value.filters.let { it.copy(onPantopus = !it.onPantopus) })

        fun toggleVerified() = setFilters(_state.value.filters.let { it.copy(verified = !it.verified) })

        private fun setFilters(filters: BusinessMapFilters) {
            _state.update { it.copy(filters = filters) }
            readMap()
            if (_state.value.searched != null || _state.value.mode.lists) readList(page = 1)
        }

        /** The list's end came into view: its next page. */
        fun more() {
            val list = _state.value.list
            if (list.loading || !list.hasMore) return
            readList(page = list.page + 1)
        }

        fun retry() {
            readMap()
            if (_state.value.searched != null || _state.value.mode.lists) readList(page = 1)
        }

        /** A bubble: the map flies in. */
        fun openCell(cell: BusinessMapCell) {
            _flights.tryEmit(
                BusinessFlight(ReinventedPoint(cell.lat, cell.lng), zoom = (_state.value.zoom + CELL_ZOOM_STEP).coerceAtMost(PINS_ZOOM)),
            )
        }

        /** "14 on Pantopus" in a wide view: the map flies in over them. */
        fun openPantopusGroup(points: List<ReinventedPoint>) {
            if (points.isEmpty()) return
            val mid = ReinventedPoint(points.map { it.latitude }.average(), points.map { it.longitude }.average())
            _flights.tryEmit(BusinessFlight(mid, zoom = (_state.value.zoom + CELL_ZOOM_STEP).coerceAtMost(PINS_ZOOM)))
        }

        /** "Zoom out" in an empty view: the map steps back around its middle. */
        fun zoomOut() {
            val box = _state.value.box ?: return
            val mid = ReinventedPoint((box.north + box.south) / 2, (box.east + box.west) / 2)
            _flights.tryEmit(BusinessFlight(mid, zoom = (_state.value.zoom - ZOOM_OUT_STEP).coerceAtLeast(MIN_ZOOM)))
        }

        /** Locate me: the phone's place, else the home. */
        fun locate() {
            viewModelScope.launch {
                val fix =
                    location.cachedCoordinate()?.let { ReinventedPoint(it.latitude, it.longitude) }
                        ?: if (places.hasLocationPermission()) {
                            location.requestCurrent(START_FIX_MS)?.let { ReinventedPoint(it.latitude, it.longitude) }
                        } else {
                            null
                        }
                val to = fix ?: places.home()?.let { ReinventedPoint(it.latitude, it.longitude) }
                if (to == null) {
                    _notes.tryEmit("Turn on location, or add your home, to see what's near you.")
                    return@launch
                }
                _flights.tryEmit(BusinessFlight(to, zoom = OPEN_ZOOM))
            }
        }

        /** A pin, a row or a deck card: its card opens; [glide] takes the map to it (a row or a swiped card). */
        fun open(
            pin: BusinessPin,
            glide: Boolean = false,
        ) {
            // Wave F: one map-card open for a business on Pantopus (a listing isn't one); a retry isn't another.
            if (pin is BusinessPin.OnPantopus) {
                beacons?.send(pin.business.id, BusinessBeaconEvent.MapCardOpen, BusinessBeaconSource.BusinessMap)
            }
            openCard(pin, glide)
        }

        /** Wave F: a button on the open card was tapped (Call, Directions, Website, Message, Book). Only on Pantopus. */
        fun tapped(event: BusinessBeaconEvent) {
            val card = _state.value.card as? BusinessCard.OnPantopus ?: return
            if (card.detail?.access?.hasAccess == true) return
            beacons?.send(card.pin.business.id, event, BusinessBeaconSource.BusinessMap)
        }

        private fun openCard(
            pin: BusinessPin,
            glide: Boolean,
        ) {
            if (glide) pin.point?.let { glideTo(it) }
            cardJob?.cancel()
            _state.update { it.copy(card = BusinessCard.Loading(pin)) }
            cardJob =
                viewModelScope.launch {
                    val card =
                        when (pin) {
                            is BusinessPin.Listing -> listingCard(pin)
                            is BusinessPin.OnPantopus -> pantopusCard(pin)
                        }
                    if (_state.value.card?.pin?.key != pin.key) return@launch
                    _state.update { it.copy(card = card) }
                    if (card is BusinessCard.OnPantopus) {
                        businesses.followsBusiness(card.pin.business.id)?.let { showFollowing(card.pin.key, it, onlyUnknown = true) }
                    }
                }
        }

        /** [onlyUnknown]: a tap on Follow meanwhile has the last word. */
        private fun showFollowing(
            pinKey: String,
            following: Boolean,
            onlyUnknown: Boolean = false,
        ) {
            _state.update { s ->
                val now = s.card as? BusinessCard.OnPantopus
                val stands = now == null || now.pin.key != pinKey || (onlyUnknown && now.following != null)
                if (now == null || stands) s else s.copy(card = now.copy(following = following))
            }
        }

        /** The deck was swiped to [pin]: the map glides there and lights it, without opening the card. */
        fun focus(pin: BusinessPin) {
            _state.update { it.copy(focused = pin.key) }
            pin.point?.let { glideTo(it) }
        }

        private fun glideTo(point: ReinventedPoint) {
            keepListUntil = System.currentTimeMillis() + GLIDE_KEEPS_LIST_MS
            _flights.tryEmit(BusinessFlight(point, zoom = null))
        }

        fun closeCard() {
            cardJob?.cancel()
            _state.update { it.copy(card = null) }
        }

        fun retryCard() {
            _state.value.card?.pin?.let { openCard(it, glide = false) }
        }

        private var followJob: Job? = null

        /** Follow, or stop following when the button says Following. */
        fun follow() {
            val card = _state.value.card as? BusinessCard.OnPantopus ?: return
            if (followJob?.isActive == true) return
            val id = card.pin.business.id
            val stop = card.following == true
            followJob =
                viewModelScope.launch {
                    when (val result = if (stop) businesses.unfollowBusiness(id) else businesses.followBusiness(id)) {
                        is NetworkResult.Success -> {
                            val following = result.data.following
                            showFollowing(card.pin.key, following)
                            _notes.tryEmit(if (following) "Following ${card.pin.name}" else "Stopped following ${card.pin.name}")
                        }
                        is NetworkResult.Failure ->
                            _notes.tryEmit(if (stop) "Couldn't stop following. Try again." else "Couldn't follow just now. Try again.")
                    }
                }
        }

        /** "Ask for a quote" (Wave C) from the open card, about one service when its row was tapped. */
        fun askForQuote(serviceId: String?) {
            val card = _state.value.card as? BusinessCard.OnPantopus ?: return
            val repo = quotes ?: return
            if (askingQuote) return
            tapped(BusinessBeaconEvent.Quote)
            askingQuote = true
            val name = card.pin.business.name
            val initials = name.split(" ").mapNotNull { it.firstOrNull()?.toString() }.take(2).joinToString("").uppercase()
            viewModelScope.launch {
                val asked =
                    repo.ask(
                        card.pin.business.id,
                        subject = "Quote from $name",
                        catalogItemId = serviceId,
                        source = BusinessBeaconSource.BusinessMap.key,
                    )
                when (val result = asked) {
                    is NetworkResult.Success ->
                        _quoteChats.tryEmit(
                            GigOpenChatEvent(
                                roomId = result.data.roomId,
                                displayName = name,
                                initials = initials,
                                verified = card.pin.business.verified,
                                draftText = result.data.draftText?.takeIf { it.isNotBlank() },
                            ),
                        )
                    is NetworkResult.Failure ->
                        _notes.tryEmit(
                            when (val error = result.error) {
                                is NetworkError.Forbidden, is NetworkError.ClientError -> error.message
                                else -> "Couldn't open the chat. Try again."
                            },
                        )
                }
                askingQuote = false
            }
        }

        /**
         * Reads the open business's card again (back from its Moments: one that ended or was muted leaves it). A read
         * that fails keeps what the card already shows.
         */
        fun refreshCard() {
            val card = _state.value.card as? BusinessCard.OnPantopus ?: return
            cardJob?.cancel()
            cardJob =
                viewModelScope.launch {
                    val fresh = pantopusCard(card.pin, kept = card)
                    _state.update { s ->
                        val now = s.card as? BusinessCard.OnPantopus
                        if (now?.pin?.key == card.pin.key) s.copy(card = fresh.copy(following = now.following)) else s
                    }
                }
        }

        /** A report on a listing (CONTRACT 8). */
        fun report(
            listingId: String,
            kind: String,
            note: String?,
        ) {
            viewModelScope.launch {
                when (val result = repository.report(listingId, kind, note)) {
                    is NetworkResult.Success -> _notes.tryEmit("Thanks. We'll look at it.")
                    is NetworkResult.Failure ->
                        if (result.error is NetworkError.NotFound) {
                            // 404: a listing the map no longer shows, or the switch went off (CONTRACT 8).
                            feature.refresh()
                            _notes.tryEmit("This listing isn't on the map any more.")
                        } else {
                            _notes.tryEmit("Couldn't send the report. Try again.")
                        }
                }
            }
        }

        private suspend fun listingCard(pin: BusinessPin.Listing): BusinessCard =
            when (val answer = repository.listing(pin.id)) {
                is NetworkResult.Success -> {
                    val listing = answer.data.listing
                    val claimedBy = listing.claimedBy
                    if (claimedBy == null) {
                        BusinessCard.Listing(pin, listing, answer.data.attribution)
                    } else {
                        // Claimed since the map was read (CONTRACT 6): the business's own card stands for it.
                        pantopusCard(
                            BusinessPin.OnPantopus(
                                PantopusBusiness(
                                    id = claimedBy.businessUserId,
                                    username = claimedBy.username,
                                    name = listing.name.ifBlank { pin.name },
                                    pictureUrl = null,
                                    verified = false,
                                    rating = null,
                                    reviewCount = 0,
                                    openNow = listing.openNow,
                                    kind = listing.category,
                                    group = listing.group,
                                    point = pin.point,
                                ),
                            ),
                        )
                    }
                }
                is NetworkResult.Failure -> BusinessCard.Failed(pin)
            }

        /** A read's answer. One that failed keeps what the card had ([kept]), unless the server says it is gone. */
        private fun <T> NetworkResult<T>.orKept(kept: T?): T? =
            when (this) {
                is NetworkResult.Success -> data
                is NetworkResult.Failure -> kept.takeUnless { error is NetworkError.NotFound }
            }

        private suspend fun pantopusCard(
            pin: BusinessPin.OnPantopus,
            kept: BusinessCard.OnPantopus? = null,
        ): BusinessCard.OnPantopus {
            val detail = viewModelScope.async { businesses.business(pin.business.id).orKept(kept?.detail) }
            // The card's read isn't a page visit: the card open is counted on its own (Wave F).
            val page =
                viewModelScope.async {
                    pin.business.username?.let { businesses.publicBusiness(it, source = null, countsView = false).orKept(kept?.page) }
                }
            val read = detail.await()
            return BusinessCard.OnPantopus(pin, read, page.await())
        }

        private fun readMap(followList: Boolean = true) {
            val box = _state.value.box ?: return
            val zoom = _state.value.zoom
            val filters = _state.value.filters
            mapJob?.cancel()
            _state.update { it.copy(mapReading = true) }
            mapJob =
                viewModelScope.launch {
                    delay(READ_DEBOUNCE_MS)
                    when (val answer = repository.map(box, zoom, filters)) {
                        is NetworkResult.Success -> {
                            val data = answer.data
                            val mode =
                                when (data.listingsMode) {
                                    "pins" -> BusinessMapMode.Pins
                                    "cells" -> BusinessMapMode.Cells
                                    "zoom_in" -> BusinessMapMode.ZoomIn
                                    // A server from before the map: its markers only.
                                    else -> BusinessMapMode.Pins
                                }
                            _state.update {
                                it.copy(
                                    mode = mode,
                                    markers = data.markers,
                                    listings = if (mode == BusinessMapMode.Pins) data.listings else emptyList(),
                                    cells = if (mode == BusinessMapMode.Cells) data.cells else emptyList(),
                                    listingsTotal = data.listingsTotal,
                                    attribution = data.attribution ?: it.attribution,
                                    mapReading = false,
                                    mapFailed = false,
                                )
                            }
                            if (_state.value.searched == null) {
                                if (mode.lists) {
                                    // Came in from a wide view (or the filters changed meanwhile): the list follows now.
                                    if (followList && listReadFor != box to filters) readList(page = 1)
                                } else {
                                    // A wide view has no list (the bubbles say how many): only a search still lists.
                                    listJob?.cancel()
                                    listReadFor = null
                                    _state.update { s -> s.copy(list = BusinessMapList(read = true)) }
                                }
                            }
                        }
                        is NetworkResult.Failure -> _state.update { it.copy(mapReading = false, mapFailed = true) }
                    }
                }
        }

        private fun readList(page: Int) {
            val state = _state.value
            val box = (if (state.searched != null) state.searchedBox else state.box) ?: return
            val q = state.searched
            val filters = state.filters
            if (page == 1) listReadFor = if (q == null) box to filters else null
            listJob?.cancel()
            _state.update { it.copy(list = it.list.copy(loading = true, failed = false)) }
            listJob =
                viewModelScope.launch {
                    if (page == 1) delay(READ_DEBOUNCE_MS)
                    when (val answer = repository.searchMap(box, q, filters, page)) {
                        is NetworkResult.Success -> {
                            val data = answer.data
                            val pantopus = if (page == 1) data.results.map { it.asPantopus(_state.value.markers) } else emptyList()
                            // The chips apply to the listings on the server (CONTRACT 7).
                            val listings = data.listings.map { it.asPin() }
                            _state.update {
                                val rows =
                                    if (page == 1) {
                                        pantopus.map { b -> BusinessPin.OnPantopus(b) } + listings
                                    } else {
                                        (it.list.rows + listings).distinctBy { row -> row.key }
                                    }
                                it.copy(
                                    list =
                                        BusinessMapList(
                                            rows = rows,
                                            listingsTotal = data.listingsTotal,
                                            page = data.listingsPage,
                                            hasMore = data.listingsHasMore,
                                            read = true,
                                        ),
                                )
                            }
                        }
                        is NetworkResult.Failure -> {
                            // The switch may have gone off for this person: read it again (the menu follows its answer).
                            if (answer.error is NetworkError.NotFound) feature.refresh()
                            // What was listed before answers another place, other words or other chips: only a next page keeps it.
                            _state.update {
                                val kept = if (page == 1) BusinessMapList() else it.list
                                it.copy(list = kept.copy(loading = false, failed = true, read = true))
                            }
                        }
                    }
                }
        }

        private fun BusinessDiscoveryItem.asPantopus(markers: List<BusinessMapMarker>): PantopusBusiness {
            val marker = markers.firstOrNull { it.businessUserId == businessUserId }
            val verified = marker?.verified ?: (verificationStatus in VERIFIED || verificationBadge != null)
            return PantopusBusiness(
                id = businessUserId,
                username = username,
                name = name,
                pictureUrl = profilePictureUrl,
                verified = verified,
                rating = averageRating,
                reviewCount = reviewCount,
                openNow = isOpenNow,
                kind = categories.firstOrNull(),
                group = marker?.group,
                point =
                    marker?.let {
                            m ->
                        if (m.latitude != null && m.longitude != null) ReinventedPoint(m.latitude, m.longitude) else null
                    },
                distanceMiles = distanceMiles.takeIf { it > 0.0 },
                matchedItems = matchedItems.orEmpty(),
            )
        }

        companion object {
            /** The zoom the map opens at on a place, and where a locate lands: a few streets. */
            const val OPEN_ZOOM = 15f

            /** From about here the server answers pins (CONTRACT 5's starting point); a bubble never flies past it. */
            const val PINS_ZOOM = 14f
            private const val CELL_ZOOM_STEP = 2.5f
            private const val ZOOM_OUT_STEP = 2f
            private const val MIN_ZOOM = 3f
            private const val READ_DEBOUNCE_MS = 150L

            /** How long after the app glides to a business its rest is the glide's (the glide takes 600 ms). */
            private const val GLIDE_KEEPS_LIST_MS = 2_000L
            private const val START_FIX_MS = 3_000L
            private const val HOME_WAIT_MS = 3_000L
            private const val MAX_QUERY = 100

            /** The server searches items from two letters on. */
            private const val MIN_ITEM_QUERY = 2
            private val VERIFIED = setOf("document_verified", "government_verified")

            /** The share of the searched box's size the map must move for "Search this area" to show. */
            private const val MOVED_SHARE = 0.25
            private const val TINY = 1e-6
        }

        private fun mid(
            a: Double,
            b: Double,
        ): Double = (a + b) / 2

        private fun farFrom(
            from: ReinventedBox,
            to: ReinventedBox,
        ): Boolean {
            val height = (from.north - from.south).coerceAtLeast(TINY)
            val width = (from.east - from.west).coerceAtLeast(TINY)
            val dy = abs(mid(from.north, from.south) - mid(to.north, to.south)) / height
            val dx = abs(mid(from.east, from.west) - mid(to.east, to.west)) / width
            val scale = abs((to.north - to.south) / height - 1)
            return dy > MOVED_SHARE || dx > MOVED_SHARE || scale > MOVED_SHARE
        }
    }

/** Where the map glides to; a null [zoom] keeps the zoom. */
data class BusinessFlight(val point: ReinventedPoint, val zoom: Float?)

/** Metres between two points (haversine). */
internal fun metresBetween(
    a: ReinventedPoint,
    b: ReinventedPoint,
): Double {
    val dLat = Math.toRadians(b.latitude - a.latitude) / 2
    val dLng = Math.toRadians(b.longitude - a.longitude) / 2
    val h = sin(dLat).pow(2) + cos(Math.toRadians(a.latitude)) * cos(Math.toRadians(b.latitude)) * sin(dLng).pow(2)
    return EARTH_DIAMETER_M * asin(sqrt(h))
}

private const val EARTH_DIAMETER_M = 12_742_000.0
private const val METRES_IN_A_MILE = 1_609.344
private const val WHOLE_MILES_FROM = 10

/** "0.4 mi" (a tenth under 10 miles, whole miles past it); "under 0.1 mi" close by, never "0.0 mi". */
internal fun milesWords(metres: Double): String {
    val miles = metres / METRES_IN_A_MILE
    return when {
        miles < TENTH_MILE -> "under 0.1 mi"
        miles < WHOLE_MILES_FROM -> "%.1f mi".format(miles)
        else -> "${miles.toInt()} mi"
    }
}

private const val TENTH_MILE = 0.05
