package app.pantopus.android.ui.screens.businessmap

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.search.PlaceWords
import app.pantopus.android.core.search.searchFailure
import app.pantopus.android.data.api.models.businessdiscovery.BusinessDiscoveryItem
import app.pantopus.android.data.api.models.businessdiscovery.BusinessListingDetail
import app.pantopus.android.data.api.models.businessdiscovery.BusinessListingSubmissionRequest
import app.pantopus.android.data.api.models.businessdiscovery.BusinessLiveMomentDto
import app.pantopus.android.data.api.models.businessdiscovery.BusinessMapCell
import app.pantopus.android.data.api.models.businessdiscovery.BusinessMapListing
import app.pantopus.android.data.api.models.businessdiscovery.BusinessMapMarker
import app.pantopus.android.data.api.models.businessdiscovery.BusinessMapNear
import app.pantopus.android.data.api.models.businessdiscovery.BusinessMapResponse
import app.pantopus.android.data.api.models.businessdiscovery.BusinessMapSearchResponse
import app.pantopus.android.data.api.models.businessdiscovery.BusinessSearchListing
import app.pantopus.android.data.api.models.businessdiscovery.BusinessSuggestionDto
import app.pantopus.android.data.api.models.businessdiscovery.ItemSearchHitDto
import app.pantopus.android.data.api.models.businessdiscovery.MatchedItemDto
import app.pantopus.android.data.api.models.businessdiscovery.closestWords
import app.pantopus.android.data.api.models.businesses.BusinessDetailResponse
import app.pantopus.android.data.api.models.businesses.BusinessPublicResponse
import app.pantopus.android.data.api.models.geo.GeoResolveRequest
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.GeoApi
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
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import javax.inject.Inject
import kotlin.math.abs
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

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
    /** A search that found nothing where it looked: "No matches right here — showing closest near Camas", over the rows. */
    val closest: String? = null,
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

    /** Its read failed; [gone] when the server says there is no such listing (any more), so asking again is no use. */
    data class Failed(override val pin: BusinessPin, val gone: Boolean = false) : BusinessCard

    data class Listing(override val pin: BusinessPin, val detail: BusinessListingDetail, val attribution: String?) : BusinessCard

    data class OnPantopus(
        override val pin: BusinessPin.OnPantopus,
        val detail: BusinessDetailResponse?,
        val page: BusinessPublicResponse?,
        val following: Boolean? = null,
    ) : BusinessCard
}

/** Where distances are measured from: a [searched] address while there is one, else the home, else the phone. */
data class BusinessOrigin(val point: ReinventedPoint, val home: Boolean, val searched: Boolean = false)

data class BusinessMapState(
    /** Where the map opens: the phone's place or the home; null until known (it opens on the country). */
    val center: ReinventedPoint? = null,
    /** How close it opens there: a few streets, or the town when it opens on words to look for. */
    val openZoom: Float = BusinessMapViewModel.OPEN_ZOOM,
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
    /** Words the map was opened on, until it rests on a town to look for them in. */
    val waiting: String? = null,
    /** The search that is on: its words, and the box it looked in. */
    val searched: String? = null,
    val searchedBox: ReinventedBox? = null,
    /** Where the map came to rest after flying to a widened search's closest match by itself. */
    val widenedBox: ReinventedBox? = null,
    /** The search is asked for beside the map's own answer, which brings the places of its businesses on Pantopus. */
    val placesComing: Boolean = false,
    /** The map moved away from [searchedBox] (or [widenedBox]): "Search this area" shows. */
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
    /** Temporary address or town chosen in the search bar (never replaces the user's Home). */
    val searchedAddress: BusinessMapSearchedAddress? = null,
    val suggestOpen: Boolean = false,
    val suggestions: List<BusinessSuggestionDto> = emptyList(),
    val suggestLoading: Boolean = false,
    /** The words [suggestions] answer; null while there is no answer. */
    val suggestedFor: String? = null,
    /** Why the suggestions couldn't be read; null when they were. */
    val suggestProblem: String? = null,
    /** The Search key was pressed, and the suggestions that may have the place typed are on their way. */
    val entering: Boolean = false,
    val recents: List<String> = emptyList(),
) {
    /** Active distance origin: located address while active, otherwise Home or device location. */
    val distanceOrigin: BusinessOrigin?
        get() = searchedAddress?.let { BusinessOrigin(it.point, home = false, searched = true) } ?: origin

    /** The box on screen while it shows a region; null while it shows a good part of the country. */
    val regionalBox: ReinventedBox?
        get() = box?.takeIf { it.north - it.south < REGIONAL_BOX_LAT_SPAN }

    /** The middle of [regionalBox]. */
    val regionCenter: ReinventedPoint?
        get() = regionalBox?.let { ReinventedPoint((it.north + it.south) / 2, (it.east + it.west) / 2) }

    /**
     * The peek deck: one card per business on the map, Pantopus businesses first, the list's order (nearest first). A
     * search's cards wait for [placesComing], so that no card is put in before the one in front.
     */
    val deck: List<BusinessPin>
        get() = if (searched != null && placesComing) emptyList() else list.rows.filter { it.point != null }.take(DECK_MAX)

    /** The pins the map draws: the search's while one is on, otherwise the map's own answer, and always the open card's. */
    val pins: List<BusinessPin>
        get() {
            val shown =
                if (searched != null) {
                    list.rows.filter { it.point != null }
                } else {
                    markers.mapNotNull { it.asPin() } + listings.map { it.asPin() }
                }
            // One opened from another screen, or picked before the map has read where it stands.
            val open = card?.pin?.takeIf { it.point != null && shown.none { pin -> pin.key == it.key } }
            return if (open == null) shown else shown + open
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
                waiting != null && typed.trim() == waiting -> "Zoom in to look for “$waiting”"
                mode == BusinessMapMode.ZoomIn -> "Zoom in to see businesses"
                mode == BusinessMapMode.Cells -> countLine(listingsTotal + markers.size, inView = true)
                mode == BusinessMapMode.Pins -> pinsLine(listingsTotal + markers.size, markers.size, filters.onPantopus)
                else -> "Businesses near you"
            }
}

private const val DECK_MAX = 50

/** A box taller than this (in degrees) shows a good part of the country, not a region. */
private const val REGIONAL_BOX_LAT_SPAN = 4.0

private fun searchLine(
    q: String,
    list: BusinessMapList,
): String {
    val pantopus = list.rows.count { it is BusinessPin.OnPantopus }
    val total = list.listingsTotal + pantopus
    return when {
        total == 0 -> "No “$q” here"
        list.closest != null -> "${count(total)} farther away for “$q”"
        else -> "${count(total)} for “$q”"
    }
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

/** Nothing suggested, and nothing on its way: the words changed, or their suggestions couldn't be read. */
private fun BusinessMapState.withoutSuggestions(): BusinessMapState =
    copy(suggestions = emptyList(), suggestLoading = false, suggestedFor = null, suggestProblem = null)

/**
 * The list's answer has no places: its businesses on Pantopus still without one take it from the map's [markers] (a
 * widened search's, after the flight), else the row of cards would leave them out.
 */
private fun List<BusinessPin>.placedBy(markers: List<BusinessMapMarker>): List<BusinessPin> {
    val known = markers.associateBy { it.businessUserId }
    return map { row ->
        val onMap = (row as? BusinessPin.OnPantopus)?.takeIf { it.point == null }?.let { known[it.business.id] }?.asPantopus()
        if (row is BusinessPin.OnPantopus && onMap != null) {
            row.copy(business = row.business.copy(verified = onMap.verified, group = onMap.group, point = onMap.point))
        } else {
            row
        }
    }
}

private fun BusinessMapListing.asPin(): BusinessPin.Listing =
    BusinessPin.Listing(id = id, name = name, group = group, category = category, point = ReinventedPoint(lat, lng), openNow = openNow)

internal fun BusinessSearchListing.asPin(): BusinessPin.Listing =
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

/** The listing with what its card's read says of it: one opened from a link came with only its id, and maybe its place. */
private fun BusinessPin.Listing.knownFrom(detail: BusinessListingDetail): BusinessPin.Listing {
    val there = if (detail.lat != null && detail.lng != null) ReinventedPoint(detail.lat, detail.lng) else point
    return copy(
        name = name.ifBlank { detail.name },
        group = group ?: detail.group,
        category = category ?: detail.category,
        point = there.takeUnless { detail.servesArea },
        openNow = openNow ?: detail.openNow,
        city = city ?: detail.city,
        servesArea = detail.servesArea,
    )
}

/** This place's card, for the map to open on from another screen, which looked [around] there (null: around the home). */
internal fun BusinessSearchListing.asOpening(around: ReinventedPoint? = null): BusinessMapOpening.Place =
    BusinessMapOpening.Place(
        id = id,
        name = name,
        group = group,
        category = category,
        city = city,
        point = asPin().point,
        around = around,
    )

/** The pin of a place another screen opened, until its card is read. */
private fun BusinessMapOpening.Place.asPin(): BusinessPin.Listing =
    BusinessPin.Listing(
        id = id,
        name = name,
        group = group,
        category = category,
        point = point,
        openNow = null,
        city = city,
        servesArea = point == null,
    )

/** The pin of a place a link names, until its card is read: its name, and maybe where it stands, come with that. */
private fun BusinessMapOpening.Link.asPin(): BusinessPin.Listing =
    BusinessPin.Listing(id = id, name = "", group = null, category = null, point = point, openNow = null)

/**
 * The business map (founder, 2026-12-09; CONTRACT 1, 5 to 8): reads the map's answer each time the map rests, and the
 * list under it; a search looks in the box on screen until "Search this area" moves it. A pin or a row opens its card.
 * Another screen or a link can ask it to open on a place's card, or on words to look for ([BusinessMapOpening]).
 */
@HiltViewModel
@Suppress("TooManyFunctions", "LargeClass")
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
        private val geoApi: GeoApi? = null,
        /** What another screen asked it to open on ([BusinessMapOpening]). */
        savedState: SavedStateHandle? = null,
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
        private var suggestJob: Job? = null

        /** The Search key was pressed: what it does waits for the suggestions, which may have the place typed. */
        private var enterJob: Job? = null

        /** The group chip a category suggestion set, until other words are typed; a chip the person tapped is theirs. */
        private var suggestedGroup: String? = null

        /** The next rest comes from a glide the app made to a business: the list stays as it is. */
        private var keepListUntil = 0L

        /** The box and filters the list (without a search) was last asked for. */
        private var listReadFor: Pair<ReinventedBox, BusinessMapFilters>? = null

        /** Where the map is flying by itself: a widened search's closest match. */
        private var widenedTo: ReinventedPoint? = null

        /** The suggestion whose card is open: its name stays in the search box until the card closes. */
        private var picked: String? = null

        init {
            val savedRecents = feature.readRecents()
            val fix = location.cachedCoordinate()?.let { ReinventedPoint(it.latitude, it.longitude) }
            val asked = savedState?.let { BusinessMapOpening.from(it) }
            // A page that looked around the home opens the map there too, wherever the phone is.
            val homeFirst = asked is BusinessMapOpening.Nearby || (asked is BusinessMapOpening.Place && asked.point == null)
            // A link that doesn't say where its place is: the card's read does, and the map waits for that.
            val cardFirst = asked is BusinessMapOpening.Link && asked.point == null
            _state.update { it.copy(center = fix.takeUnless { homeFirst || cardFirst }, recents = savedRecents) }
            when (asked) {
                is BusinessMapOpening.Nearby -> openNearby(asked)
                is BusinessMapOpening.Place -> openAt(asked.asPin(), asked.point ?: asked.around)
                is BusinessMapOpening.Link -> openAt(asked.asPin(), asked.point)
                null -> Unit
            }
            // As Pulse finds its start: the phone's fix and the home at once; the map goes to the fix as soon as it comes,
            // else to the home; neither holds the map for long. Distances are from the home when there is one.
            viewModelScope.launch {
                val home = async { places.home()?.let { ReinventedPoint(it.latitude, it.longitude) } }
                val early = if (homeFirst) withTimeoutOrNull(HOME_WAIT_MS) { home.await() } else null
                if (early != null) _state.update { it.copy(center = it.center ?: early) }
                val device =
                    fix ?: if (places.hasLocationPermission()) {
                        location.requestCurrent(START_FIX_MS)?.let { ReinventedPoint(it.latitude, it.longitude) }
                    } else {
                        null
                    }
                if (cardFirst) withTimeoutOrNull(HOME_WAIT_MS) { cardJob?.join() }
                if (device != null) _state.update { it.copy(center = it.center ?: device) }
                val homePoint = if (homeFirst) early else withTimeoutOrNull(HOME_WAIT_MS) { home.await() }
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

        /** The card of a place another screen or a link named; the map is at [center] from its first frame when that is known. */
        private fun openAt(
            pin: BusinessPin.Listing,
            center: ReinventedPoint?,
        ) {
            if (center != null) _state.update { it.copy(center = center) }
            open(pin)
        }

        /** Where the page that opened the map looked, with its words and its Open now ([lookForOpeningWords] looks for them). */
        private fun openNearby(asked: BusinessMapOpening.Nearby) {
            val words = asked.words.take(MAX_QUERY).trim()
            _state.update { it.copy(center = asked.around, filters = it.filters.copy(openNow = asked.openNow)) }
            if (words.isEmpty()) return
            _state.update {
                it.copy(openZoom = AREA_ZOOM, typed = words, waiting = words, searched = words, list = BusinessMapList(loading = true))
            }
        }

        /**
         * The words the map was opened on are looked for in the first town it rests on. With no place known it opens on
         * the whole country, which is no place to look: they wait in the search box, unless it says something else by then.
         */
        private fun lookForOpeningWords(box: ReinventedBox) {
            val words = _state.value.waiting ?: return
            val onTown = !box.isWide
            _state.update {
                val unlooked = it.searched == words && it.searchedBox == null
                when {
                    !onTown && unlooked -> it.copy(searched = null, list = BusinessMapList())
                    !onTown -> it
                    it.searched == null && it.typed.trim() == words ->
                        it.copy(waiting = null, searched = words, list = BusinessMapList(loading = true))
                    else -> it.copy(waiting = null)
                }
            }
        }

        /** The map rests on [box] at [zoom]: its answer is read, and the list follows it unless a search is on. */
        fun moved(
            box: ReinventedBox,
            zoom: Float,
        ) {
            lookForOpeningWords(box)
            val before = _state.value
            val flownTo = widenedTo
            widenedTo = null
            if (before.box == box && before.zoom == zoom && before.mode != BusinessMapMode.Unknown) return
            // A search asked for before the map first rested had nowhere to look: it looks here.
            val searchWaits = before.searched != null && before.searchedBox == null
            // Where the map flew by itself to a widened search's closest match, "Search this area" waits for the person's
            // own next move; a hand on the map before it got there ends that.
            val landed = before.searched != null && flownTo != null && box.holds(flownTo)
            _state.update {
                val widened = if (landed) box else it.widenedBox
                it.copy(
                    box = box,
                    zoom = zoom,
                    searchedBox = if (searchWaits) box else it.searchedBox,
                    widenedBox = widened,
                    placesComing = searchWaits || it.placesComing,
                    searchHere = it.searched != null && leftBehind(widened ?: it.searchedBox, box),
                )
            }
            if (landed) forgetUnshownItems()
            // A glide the app made to a business (a deck card, a row) keeps the list as it is: it never reorders under the
            // person's thumb. Their own moves read it again.
            val follow = System.currentTimeMillis() > keepListUntil
            keepListUntil = 0L
            readMap(followList = follow)
            // While the last answer was pins the list is read beside the map; out of a wide view it follows the answer.
            val listFollows = follow && _state.value.searched == null && before.mode.lists
            if (searchWaits || listFollows) readList(page = 1)
        }

        /** Show or hide the live autocomplete dropdown when search focus changes. */
        fun setSuggestOpen(open: Boolean) {
            if (open) {
                val freshRecents = feature.readRecents()
                _state.update { it.copy(suggestOpen = true, recents = freshRecents) }
                val trimmed = _state.value.typed.trim()
                if (trimmed.length >= MIN_SUGGEST_QUERY && _state.value.suggestedFor != trimmed) {
                    fetchSuggestions(trimmed)
                }
            } else {
                _state.update { it.copy(suggestOpen = false) }
            }
        }

        /** Typing in the search box: triggers debounced instant autocomplete. */
        fun type(text: String) {
            stopEntering()
            val bounded = text.take(MAX_QUERY)
            val trimmed = bounded.trim()
            if (trimmed != _state.value.typed.trim()) forgetSuggestedGroup()
            _state.update { it.copy(typed = bounded, suggestOpen = true) }
            if (trimmed.length >= MIN_SUGGEST_QUERY) return fetchSuggestions(trimmed)
            suggestJob?.cancel()
            _state.update { it.withoutSuggestions() }
            if (trimmed.isEmpty() && _state.value.searched != null) clearSearch()
        }

        fun retrySuggestions() = fetchSuggestions(_state.value.typed.trim())

        private fun fetchSuggestions(query: String) {
            suggestJob?.cancel()
            // What the letters before found stays until these words are answered, so the list doesn't blink.
            _state.update { it.copy(suggestLoading = true, suggestProblem = null) }
            suggestJob =
                viewModelScope.launch {
                    delay(SUGGEST_DEBOUNCE_MS)
                    val s = _state.value
                    val biasCenter =
                        s.searchedAddress?.point
                            ?: s.regionCenter
                            ?: s.origin?.point
                            ?: s.center
                            ?: s.box?.let { ReinventedPoint(mid(it.north, it.south), mid(it.east, it.west)) }
                    when (val answer = repository.suggest(query, biasCenter, s.regionalBox, includeAddresses = true)) {
                        is NetworkResult.Success -> {
                            if (_state.value.typed.trim() == query) {
                                _state.update {
                                    it.copy(suggestions = answer.data.suggestions, suggestLoading = false, suggestedFor = query)
                                }
                            }
                        }
                        is NetworkResult.Failure -> {
                            if (_state.value.typed.trim() == query) {
                                _state.update { it.withoutSuggestions().copy(suggestProblem = answer.error.searchFailure()) }
                            }
                        }
                    }
                }
        }

        /**
         * The keyboard's Search key: the place the words name (an address, a ZIP code, a town in the list), exactly as a
         * tap on its row; anything else is looked for as [search] does. Suggestions still on their way are waited for: an
         * address as long as the read may take, a name that may be a town's only a moment. [onlyAddress]: from the
         * "Search for" row, where a town's name is something to look for.
         */
        fun enter(onlyAddress: Boolean = false) {
            val q = _state.value.typed.trim()
            val somewhere = PlaceWords.isSomewhere(q)
            if (q.length < MIN_SUGGEST_QUERY || !(if (onlyAddress) somewhere else PlaceWords.mayBePlace(q))) return search()
            enterJob?.cancel()
            enterJob =
                viewModelScope.launch {
                    if (_state.value.suggestedFor != q) {
                        if (!_state.value.suggestLoading) fetchSuggestions(q)
                        _state.update { it.copy(entering = true) }
                        withTimeoutOrNull(if (somewhere) PLACE_WAIT_MS else ENTER_WAIT_MS) { state.first { !it.suggestLoading } }
                    }
                    val now = _state.value
                    val place = if (now.suggestedFor == q) now.suggestions.placeNamed(q) else null
                    when {
                        place != null -> pickSuggestion(place)
                        // Not read, so not "none": the words stay, for the Search key again.
                        somewhere && now.suggestedFor != q -> {
                            _state.update { it.copy(entering = false) }
                            _notes.tryEmit(now.suggestProblem?.let { "$it Try again." } ?: "Couldn't look up that address. Try again.")
                        }
                        else -> search()
                    }
                }
        }

        private fun stopEntering() {
            enterJob?.cancel()
            _state.update { it.copy(entering = false) }
        }

        /** Tapping an autocomplete row: locates an address, opens a business/listing card, or searches a category. */
        fun pickSuggestion(item: BusinessSuggestionDto) {
            stopEntering()
            suggestJob?.cancel()
            _state.update { it.copy(suggestOpen = false) }
            when (item.kind) {
                "address", "place" -> pickAddressSuggestion(item)
                "category" -> pickCategorySuggestion(item)
                "business" -> item.asPantopusPin()?.let { openPickedPin(item.title, it) }
                else -> {
                    val pin = item.asListingPin()
                    if (pin != null) {
                        openPickedPin(item.title, pin)
                    } else {
                        _state.update { it.copy(typed = item.title) }
                        search()
                    }
                }
            }
        }

        private fun pickAddressSuggestion(item: BusinessSuggestionDto) {
            val isStreet = item.kind == "address"
            val fullLabel =
                listOfNotNull(item.title.takeIf { it.isNotBlank() }, item.subtitle?.takeIf { it.isNotBlank() })
                    .joinToString(", ")
                    .ifBlank { item.title }
            if (item.lat != null && item.lng != null) {
                locateAddress(fullLabel, ReinventedPoint(item.lat, item.lng), isStreet)
                return
            }
            val placeId = item.placeId?.takeIf { it.isNotBlank() } ?: return
            val api = geoApi ?: return
            // As the Search key's wait: words typed meanwhile end it.
            enterJob =
                viewModelScope.launch {
                    val resolved = safeApiCall { api.resolve(GeoResolveRequest(placeId)) }
                    val norm = (resolved as? NetworkResult.Success)?.data?.normalized
                    if (norm?.latitude != null && norm.longitude != null) {
                        val full = listOfNotNull(norm.address, norm.city, norm.state).filter { it.isNotBlank() }.joinToString(", ")
                        locateAddress(full.ifBlank { fullLabel }, ReinventedPoint(norm.latitude, norm.longitude), isStreet)
                    } else {
                        _notes.tryEmit("Couldn't load that address. Try again.")
                    }
                }
        }

        private fun pickCategorySuggestion(item: BusinessSuggestionDto) {
            val words = item.queryText?.takeIf { it.isNotBlank() } ?: item.title
            recordRecent(words)
            val group = item.group
            suggestedGroup = group
            _state.update {
                it.copy(
                    typed = words,
                    filters = if (group != null) it.filters.copy(groups = setOf(group)) else it.filters,
                    card = null,
                )
            }
            search()
        }

        /** A suggestion picked ends the search before it: its card opens, with everything around it on the map. */
        private fun openPickedPin(
            title: String,
            pin: BusinessPin,
        ) {
            recordRecent(title)
            if (_state.value.searched != null) clearSearch()
            picked = title
            _state.update { it.copy(typed = title, waiting = null) }
            pin.point?.let { flyTo(it) }
            open(pin, glide = false)
        }

        /** The map goes to [point], as near as it opens on a place, or nearer when it is already. */
        private fun flyTo(point: ReinventedPoint) {
            _flights.tryEmit(BusinessFlight(point, zoom = maxOf(_state.value.zoom, OPEN_ZOOM)))
        }

        fun pickRecent(query: String) {
            forgetSuggestedGroup()
            _state.update { it.copy(typed = query.take(MAX_QUERY), suggestOpen = false) }
            // An address looked for before is somewhere to go.
            enter(onlyAddress = true)
        }

        fun clearRecents() {
            feature.saveRecents(emptyList())
            _state.update { it.copy(recents = emptyList()) }
        }

        private fun recordRecent(query: String) {
            val clean = query.trim()
            if (clean.length < MIN_SUGGEST_QUERY) return
            val next = (listOf(clean) + _state.value.recents.filterNot { it.equals(clean, ignoreCase = true) }).take(MAX_RECENTS)
            feature.saveRecents(next)
            _state.update { it.copy(recents = next) }
        }

        /** Flies the map to a chosen street address or area without overwriting the user's Home. */
        fun locateAddress(
            label: String,
            point: ReinventedPoint,
            isAddress: Boolean,
        ) {
            if (_state.value.searched != null) clearSearch()
            val shortLabel = label.substringBefore(",").trim().ifEmpty { label }
            val located = BusinessMapSearchedAddress(label = label, shortLabel = shortLabel, point = point, isAddress = isAddress)
            widenedTo = null
            _state.update {
                it.copy(
                    searchedAddress = located,
                    typed = "",
                    searched = null,
                    searchedBox = null,
                    widenedBox = null,
                    searchHere = false,
                    card = null,
                    suggestOpen = false,
                ).withoutSuggestions()
            }
            _flights.tryEmit(BusinessFlight(point, zoom = if (isAddress) ADDRESS_ZOOM else AREA_ZOOM))
        }

        /** Clears the located address pill and temporary map pin. */
        fun clearSearchedAddress() {
            _state.update { it.copy(searchedAddress = null) }
        }

        /** The search key: looks for the words in the box on screen. */
        fun search() {
            val q = _state.value.typed.trim()
            if (q.isEmpty()) {
                clearSearch()
                return
            }
            stopEntering()
            suggestJob?.cancel()
            itemsJob?.cancel()
            recordRecent(q)
            widenedTo = null
            _state.update {
                it.copy(
                    searched = q,
                    searchedBox = it.box,
                    widenedBox = null,
                    searchHere = false,
                    suggestOpen = false,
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
            closeCard()
            _state.update { it.copy(showsItems = !it.showsItems) }
            val state = _state.value
            if (state.showsItems && state.searched != null && !state.items.read) readItems(page = 1)
            // The businesses were looked for further out behind the items: now the map goes to the closest, unless a hand
            // has moved it since.
            val unseen = state.list.closest != null && state.widenedBox == null && !state.searchHere
            if (!state.showsItems && unseen) readList(page = 1)
        }

        fun moreItems() {
            val items = _state.value.items
            if (!items.loading && items.hasMore) readItems(page = items.page + 1)
        }

        fun retryItems() = readItems(page = 1)

        /** The items found were from where the search began, and the map has come to rest elsewhere: they are read again there. */
        private fun forgetUnshownItems() = _state.update { if (it.showsItems) it else it.copy(items = BusinessItemList()) }

        private fun readItems(page: Int) {
            val state = _state.value
            val q = state.searched?.takeIf { it.length >= MIN_ITEM_QUERY }
            // After a widened search "nearby" is where the map came to rest.
            val box = state.widenedBox ?: state.searchedBox ?: state.box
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
            itemsJob?.cancel()
            widenedTo = null
            _state.update {
                it.copy(
                    searchedBox = it.box,
                    widenedBox = null,
                    searchHere = false,
                    list = it.list.copy(loading = true, closest = null),
                    items = BusinessItemList(),
                )
            }
            readList(page = 1)
            if (_state.value.showsItems) readItems(page = 1)
        }

        /** ✕ in the search box: the map's own answer and the box's list again. */
        fun clearSearch() {
            stopEntering()
            suggestJob?.cancel()
            listJob?.cancel()
            itemsJob?.cancel()
            widenedTo = null
            forgetSuggestedGroup()
            val lists = _state.value.mode.lists
            _state.update {
                it.copy(
                    typed = "",
                    searched = null,
                    searchedBox = null,
                    widenedBox = null,
                    searchHere = false,
                    suggestOpen = false,
                    items = BusinessItemList(),
                    list = BusinessMapList(loading = lists, read = !lists),
                ).withoutSuggestions()
            }
            if (lists) readList(page = 1)
        }

        /** A group chip: one group at a time (as on the iPhone); a second tap clears it. */
        fun toggleGroup(key: String) {
            suggestedGroup = null
            setFilters(_state.value.filters.let { f -> f.copy(groups = if (key in f.groups) emptySet() else setOf(key)) })
        }

        /** Other words are typed: the chip the last category suggestion set goes with it. */
        private fun forgetSuggestedGroup() {
            val group = suggestedGroup ?: return
            suggestedGroup = null
            val filters = _state.value.filters
            if (filters.groups != setOf(group)) return
            _state.update { it.copy(filters = filters.copy(groups = emptySet())) }
            readMap()
        }

        fun toggleOpenNow() = setFilters(_state.value.filters.let { it.copy(openNow = !it.openNow) })

        fun toggleOnPantopus() = setFilters(_state.value.filters.let { it.copy(onPantopus = !it.onPantopus) })

        fun toggleVerified() = setFilters(_state.value.filters.let { it.copy(verified = !it.verified) })

        private fun setFilters(filters: BusinessMapFilters) {
            _state.update { it.copy(filters = filters) }
            readMap()
            when {
                // A widened search took the map to the closest match: the chips look there, not where there was none.
                _state.value.widenedBox != null -> searchHere()
                _state.value.searched != null || _state.value.mode.lists -> readList(page = 1)
            }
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
                // Words still waiting for a town are looked for in the whole of it, not in a few streets.
                _flights.tryEmit(BusinessFlight(to, zoom = if (_state.value.waiting != null) AREA_ZOOM else OPEN_ZOOM))
            }
        }

        /** A pin, a row or a deck card: its card opens; [glide] takes the map to it (a row or a swiped card). */
        fun open(
            pin: BusinessPin,
            glide: Boolean = false,
        ) {
            if (pin.name != picked) forgetPicked()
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
                    // Opened without its place, or at another (a link says where, or not): the map goes where its card says.
                    card.pin.point?.takeIf { there -> pin.point?.let { metresBetween(it, there) < SAME_SPOT_M } != true }?.let { there ->
                        _state.update { it.copy(center = there) }
                        flyTo(there)
                    }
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

        /** The map glides to [point] at the zoom it has, and the list stays as it is. */
        fun glideTo(point: ReinventedPoint) {
            keepListUntil = System.currentTimeMillis() + GLIDE_KEEPS_LIST_MS
            _flights.tryEmit(BusinessFlight(point, zoom = null))
        }

        fun closeCard() {
            cardJob?.cancel()
            _state.update { it.copy(card = null) }
            forgetPicked()
        }

        /** The name of a picked suggestion was only its card's: with that card gone the search box is empty again. */
        private fun forgetPicked() {
            val title = picked ?: return
            picked = null
            _state.update { if (it.searched == null && it.typed == title) it.copy(typed = "") else it }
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
            val at = (_state.value.card?.pin as? BusinessPin.Listing)?.takeIf { it.id == listingId }?.point
            viewModelScope.launch {
                when (val result = repository.report(listingId, kind, note, at)) {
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

        /** Suggest a business the map is missing (Step 6a). */
        suspend fun submitMissingBusiness(request: BusinessListingSubmissionRequest): Result<Unit> =
            when (val result = repository.submitMissingBusiness(request)) {
                is NetworkResult.Success -> {
                    _notes.tryEmit("Thanks! We'll review it before adding it to the map.")
                    Result.success(Unit)
                }
                is NetworkResult.Failure -> Result.failure(IllegalStateException(result.error.message))
            }

        private suspend fun listingCard(pin: BusinessPin.Listing): BusinessCard =
            when (val answer = repository.listing(pin.id, pin.point)) {
                is NetworkResult.Success -> {
                    val listing = answer.data.listing
                    val claimedBy = listing.claimedBy
                    if (claimedBy == null) {
                        BusinessCard.Listing(pin.knownFrom(listing), listing, answer.data.attribution)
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
                                    point = pin.knownFrom(listing).point,
                                ),
                            ),
                        )
                    }
                }
                is NetworkResult.Failure -> BusinessCard.Failed(pin, gone = answer.error is NetworkError.NotFound)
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
                    var asks = 1
                    var pending = askMap(box, zoom, filters, followList, first = true)
                    // The first look at a place: some of its shops were still being read. Asked for again, quietly.
                    while (pending && asks < MOST_MAP_ASKS) {
                        delay(PENDING_MS)
                        pending = askMap(box, zoom, filters, followList, first = false)
                        asks += 1
                    }
                }
        }

        /** Reads the map once and shows what came. True when the server is still reading some of the shops here. */
        private suspend fun askMap(
            box: ReinventedBox,
            zoom: Float,
            filters: BusinessMapFilters,
            followList: Boolean,
            first: Boolean,
        ): Boolean =
            when (val answer = repository.map(box, zoom, filters)) {
                is NetworkResult.Success -> {
                    showMap(answer.data, box, filters, followList)
                    answer.data.listingsPending
                }
                is NetworkResult.Failure -> {
                    if (first) _state.update { it.copy(mapReading = false, mapFailed = true, placesComing = false) }
                    false
                }
            }

        private fun showMap(
            data: BusinessMapResponse,
            box: ReinventedBox,
            filters: BusinessMapFilters,
            followList: Boolean,
        ) {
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
                    // The list is asked for beside this answer and can come first, without places for the businesses on Pantopus.
                    list = it.list.copy(rows = it.list.rows.placedBy(data.markers)),
                    placesComing = false,
                    listings = if (mode == BusinessMapMode.Pins) data.listings else emptyList(),
                    cells = if (mode == BusinessMapMode.Cells) data.cells else emptyList(),
                    listingsTotal = data.listingsTotal,
                    attribution = data.attribution ?: it.attribution,
                    mapReading = false,
                    mapFailed = false,
                )
            }
            if (_state.value.searched != null) return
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

        private fun readList(page: Int) {
            val state = _state.value
            val box = (if (state.searched != null) state.searchedBox else state.box) ?: return
            val q = state.searched
            // A wide view lists only the businesses on Pantopus: for the rest the server would read every place in it.
            val filters = if (q == null && box.isWide) state.filters.copy(onPantopus = true) else state.filters
            if (page == 1) listReadFor = if (q == null) box to state.filters else null
            listJob?.cancel()
            _state.update { it.copy(list = it.list.copy(loading = true, failed = false)) }
            listJob =
                viewModelScope.launch {
                    if (page == 1) delay(READ_DEBOUNCE_MS)
                    var asks = 1
                    var pending = askList(box, q, filters, page, first = true)
                    // As the map's: a first page that came before all the shops here were read is asked for again, quietly.
                    while (pending && page == 1 && asks < MOST_MAP_ASKS) {
                        delay(PENDING_MS)
                        pending = askList(box, q, filters, page, first = false)
                        asks += 1
                    }
                }
        }

        /** Reads a page of the list and shows what came. True when the server is still reading some of the shops here. */
        private suspend fun askList(
            box: ReinventedBox,
            q: String?,
            filters: BusinessMapFilters,
            page: Int,
            first: Boolean,
        ): Boolean =
            when (val answer = repository.searchMap(box, q, filters, page)) {
                is NetworkResult.Success -> {
                    showList(answer.data, page, first)
                    answer.data.listingsPending
                }
                is NetworkResult.Failure -> {
                    // The switch may have gone off for this person: read it again (the menu follows its answer).
                    if (answer.error is NetworkError.NotFound) feature.refresh()
                    // What was listed before answers another place, other words or other chips: only a next page keeps it.
                    if (first) {
                        _state.update {
                            val kept = if (page == 1) BusinessMapList() else it.list
                            it.copy(list = kept.copy(loading = false, failed = true, read = true))
                        }
                    }
                    false
                }
            }

        private fun showList(
            data: BusinessMapSearchResponse,
            page: Int,
            first: Boolean,
        ) {
            val before = _state.value
            val pantopus = if (page == 1) data.results.map { it.asPantopus(before.markers) } else emptyList()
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
                            closest = if (page == 1) closestWords(data.expandedSearch, data.expandedNear) else it.list.closest,
                        ),
                )
            }
            // The widened answer may be a later one: the shops in view were still being read before it. A map a hand has moved
            // since the search began stays.
            val newly = !before.searchHere && (first || before.list.closest == null)
            if (page == 1 && newly && data.expandedSearch) flyToClosest(data.expandedNear, listings)
        }

        /**
         * A search that widened: the map flies to the closest match. That one may have no point to show (its address is
         * private): then to the first listing in the same town that has one. Behind "Items nearby" the map stays.
         */
        private fun flyToClosest(
            near: BusinessMapNear?,
            listings: List<BusinessPin.Listing>,
        ) {
            if (_state.value.showsItems) return
            val to =
                if (near?.lat != null && near.lng != null) {
                    ReinventedPoint(near.lat, near.lng)
                } else {
                    listings.firstOrNull { it.point != null && (near?.city == null || it.city == near.city) }?.point
                }
            if (to == null) return
            widenedTo = to
            _flights.tryEmit(BusinessFlight(to, zoom = OPEN_ZOOM))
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
            const val ADDRESS_ZOOM = 16f
            const val AREA_ZOOM = 13f

            /** From about here the server answers pins (CONTRACT 5's starting point); a bubble never flies past it. */
            const val PINS_ZOOM = 14f
            private const val CELL_ZOOM_STEP = 2.5f
            private const val ZOOM_OUT_STEP = 2f
            private const val MIN_ZOOM = 3f
            private const val READ_DEBOUNCE_MS = 150L

            /** How long the server gets to read the rest of a place's shops, and how often the map is asked in all. */
            private const val PENDING_MS = 1_500L
            private const val MOST_MAP_ASKS = 3
            private const val SUGGEST_DEBOUNCE_MS = 180L
            private const val MIN_SUGGEST_QUERY = 2
            private const val MAX_RECENTS = 5

            /** How long the Search key waits for the suggestions: for an address or a ZIP code, and for a town's name. */
            private const val PLACE_WAIT_MS = 10_000L
            private const val ENTER_WAIT_MS = 1_500L

            /** How long after the app glides to a business its rest is the glide's (the glide takes 600 ms). */
            private const val GLIDE_KEEPS_LIST_MS = 2_000L
            private const val START_FIX_MS = 3_000L
            private const val HOME_WAIT_MS = 3_000L
            private const val MAX_QUERY = 100

            /** The server searches items from two letters on. */
            private const val MIN_ITEM_QUERY = 2
            private val VERIFIED = setOf("document_verified", "government_verified")

            /** A place's card and its pin this near each other say the same spot. */
            private const val SAME_SPOT_M = 50.0

            /** The share of the searched box's size the map must move for "Search this area" to show. */
            private const val MOVED_SHARE = 0.25
            private const val TINY = 1e-6
        }

        private fun mid(
            a: Double,
            b: Double,
        ): Double = (a + b) / 2

        private fun ReinventedBox.holds(point: ReinventedPoint): Boolean = point.latitude in south..north && point.longitude in west..east

        private fun leftBehind(
            looked: ReinventedBox?,
            now: ReinventedBox,
        ): Boolean = looked != null && farFrom(looked, now)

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

/** More than a town and what is around it: nobody looks through every place in such a view. */
private val ReinventedBox.isWide: Boolean get() = north - south > WIDE_DEGREES || east - west > WIDE_DEGREES

private const val WIDE_DEGREES = 1.0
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
