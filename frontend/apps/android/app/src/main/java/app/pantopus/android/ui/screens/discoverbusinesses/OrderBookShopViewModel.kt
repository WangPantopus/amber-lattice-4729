package app.pantopus.android.ui.screens.discoverbusinesses

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businessdiscovery.BusinessDiscoveryItem
import app.pantopus.android.data.api.models.businessdiscovery.BusinessDiscoverySearchResponse
import app.pantopus.android.data.api.models.businessdiscovery.BusinessSearchListing
import app.pantopus.android.data.api.models.businessdiscovery.ItemSearchHitDto
import app.pantopus.android.data.api.models.businessdiscovery.ItemSearchResponse
import app.pantopus.android.data.api.models.businessdiscovery.closestWords
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businessdiscovery.BusinessDiscoveryRepository
import app.pantopus.android.data.businessdiscovery.BusinessMapFeature
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.data.universalsearch.SearchItemsRepository
import app.pantopus.android.ui.screens.businessmap.BusinessMapOpening
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.text.Normalizer
import java.util.Locale
import javax.inject.Inject

/** "Order, book & shop" as it stands: what is asked, and what answers it. */
data class OrderBookShopState(
    /** The search box, as typed. */
    val text: String = "",
    val intent: ShopIntent? = null,
    /** The category chip; [DiscoverBusinessesChip.ALL] for none. */
    val chip: String = DiscoverBusinessesChip.ALL,
    val filters: DiscoverBusinessFilters = DiscoverBusinessFilters.Default,
    val showsFilters: Boolean = false,
    /** The words were brought here by a tap elsewhere ([ShopDraft]) and nobody searched for them yet. */
    val isDraft: Boolean = false,
    /** The words the rows on screen are for. */
    val searched: String = "",
    /** Nothing to show yet, or the last read left nothing on screen: the rows' skeleton. */
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    /** The businesses couldn't be read, and no earlier answer to the same search is on screen. */
    val failed: Boolean = false,
    /** Nowhere to look: no home the server can look around, and the phone's place isn't shared. */
    val needsPlace: Boolean = false,
    /** Where someone with no home looks, kept for the visit: the phone forgets its last place within minutes. */
    val area: ShopArea? = null,
    /** "Use my location" is reading the phone's place. */
    val locating: Boolean = false,
    /** Why "Use my location" found nowhere. */
    val noLocation: NoLocation? = null,
    /** What local businesses sell that fits the words (two letters or more). */
    val items: List<ItemSearchHitDto> = emptyList(),
    val hasMoreItems: Boolean = false,
    /** Fewer than three things near there can still be had, and the words ask for a thing. */
    val few: Boolean = false,
    /** What businesses sell couldn't be read, which isn't the same as none. */
    val itemsFailed: Boolean = false,
    val showsAllItems: Boolean = false,
    val addingItems: Boolean = false,
    /** The businesses on Pantopus. */
    val businesses: List<BusinessDiscoveryItem> = emptyList(),
    val hasMoreBusinesses: Boolean = false,
    val addingBusinesses: Boolean = false,
    /** The nearest places not on Pantopus yet, while the business map is on for the person. */
    val places: List<BusinessSearchListing> = emptyList(),
    /** None fitted within the distance: these are from farther away, maybe another state. */
    val placesFarther: Boolean = false,
    /** Then, the line that says so ("showing closest near Camas"), and the businesses on Pantopus among the closest. */
    val closest: String? = null,
    val closestBusinesses: List<BusinessDiscoveryItem> = emptyList(),
    val readingPlaces: Boolean = false,
    /** They couldn't be read, and none from before are on screen. */
    val placesFailed: Boolean = false,
    /** When the rows on screen were read (wall clock), and whether reading the same search again failed since. */
    val readAt: Long = 0L,
    val refreshFailed: Boolean = false,
) {
    /** A chip or a filter other than the distance leaves some businesses out. */
    private val narrowed: Boolean
        get() = chip != DiscoverBusinessesChip.ALL || filters.categories.isNotEmpty() || filters.ratingFloor != null

    /** Something on the page is picked that "Clear filters" would undo. */
    val filtered: Boolean get() = chip != DiscoverBusinessesChip.ALL || filters.activeCount > 0

    /** Those near; with none, the closest there are. */
    val shownBusinesses: List<BusinessDiscoveryItem>
        get() = businesses.ifEmpty { closestBusinesses }.filter { it.fits(intent) }

    /** Said once over the rows when nothing near fits the words: what shows is the closest that does. */
    val closestLine: String?
        get() =
            closest.takeIf {
                items.isEmpty() && businesses.isEmpty() && (closestBusinesses.isNotEmpty() || places.isNotEmpty())
            }

    val near: ReinventedPoint? get() = area?.point

    /** The item search takes no category, rating or hours: the items follow the businesses those leave. */
    val shownItems: List<ItemSearchHitDto>
        get() {
            val listed = if (narrowed) businesses.map { it.businessUserId }.toSet() else null
            return items.filter { item ->
                item.fits(intent) && (listed == null || item.business.id in listed) &&
                    (!filters.openNow || item.business.openNow == true)
            }
        }

    /** A few shops to try and "Watch for this" follow. Not for a business looked for by its name: the lists here answer that. */
    val showsFewFound: Boolean
        get() {
            if (!few || intent != null || filtered) return false
            val asked = plainName(searched)
            val names = (businesses.map { it.name } + places.map { it.name }).map(::plainName)
            return names.none { it == asked || (' ' in asked && it.startsWith(asked)) }
        }

    /** The map opened where this page looks, for these [words]. */
    fun mapOpening(words: String) = BusinessMapOpening.Nearby(words, near, filters.openNow)

    private val showsAny: Boolean get() = shownItems.isNotEmpty() || shownBusinesses.isNotEmpty()

    /** There are results, none of them for the intent picked: without it there would be some. */
    val noneFit: Boolean get() = intent != null && !showsAny && copy(intent = null).showsAny

    /** Not a row of any kind. */
    val showsNothing: Boolean get() = !showsAny && places.isEmpty()

    /** What is here isn't known: the businesses couldn't be read or, with nothing else to show, the items or the nearby places. */
    val unread: Boolean get() = failed || ((placesFailed || itemsFailed) && showsNothing && !noneFit)
}

/** Why "Use my location" found nowhere, as the page says it. */
enum class NoLocation(val words: String) {
    Refused("Location is off for Pantopus. Choose an area, or add your home."),
    NotFound("We couldn't find where you are. Try again, choose an area, or add your home."),
}

/** One search of the businesses and of what they sell. */
private data class ShopAsk(
    val words: String,
    val categories: List<String>,
    val miles: Double?,
    val openNow: Boolean,
    val rating: Double?,
)

/** One search of the nearest places not on Pantopus. */
private data class PlacesAsk(
    val words: String,
    val groups: Set<String>,
    val miles: Double?,
    val openNow: Boolean,
)

/** What a [ShopAsk] found; no [items] when the words are too short for any. */
private class ShopFound(
    val businesses: NetworkResult<BusinessDiscoverySearchResponse>,
    val items: NetworkResult<ItemSearchResponse>?,
)

/** The kinds of places a category chip or a filter's category stands for, and the word that finds them among their kind. */
private class PlaceKinds(val groups: Set<String>, val word: String = "")

private val CHIP_PLACES =
    mapOf(
        DiscoverBusinessesChip.HANDYMAN to PlaceKinds(setOf("home_services"), "handyman"),
        DiscoverBusinessesChip.CLEANING to PlaceKinds(setOf("home_services"), "cleaning"),
        DiscoverBusinessesChip.PET_CARE to PlaceKinds(setOf("pets")),
        DiscoverBusinessesChip.PLUMBING to PlaceKinds(setOf("home_services"), "plumbing"),
        DiscoverBusinessesChip.TUTORING to PlaceKinds(setOf("kids"), "tutoring"),
        DiscoverBusinessesChip.CHILDCARE to PlaceKinds(setOf("kids"), "child"),
        // "mov" finds movers and moving companies both.
        DiscoverBusinessesChip.MOVING to PlaceKinds(setOf("home_services"), "mov"),
        DiscoverBusinessesChip.LAWN_CARE to PlaceKinds(setOf("home_services"), "lawn"),
    )

/** By the filter sheet's category ids ([BusinessFilterStops.categories]). */
private val SHEET_PLACES =
    mapOf(
        "home-services" to setOf("home_services"),
        "food" to setOf("food_drink", "coffee", "groceries"),
        "retail" to setOf("shops"),
        "wellness" to setOf("health", "beauty", "fitness"),
        "auto" to setOf("auto"),
        "pets" to setOf("pets"),
        "other" to setOf("other"),
    )

private val OrderBookShopState.miles: Double?
    get() = filters.radiusMiles.takeIf { it != DiscoverBusinessFilters.DEFAULT_RADIUS_MILES }

/** The accents a letter was split from, and every apostrophe a keyboard can type. */
private val NOT_COMPARED = Regex("[\\p{M}'’‘ʼ]")

/**
 * A name as it is compared: "Tany's" is "TANY’S". `TypedWords` can't tell a name's beginning: it matches a whole name
 * (`isNameOf`), or its words in any order and in the middle of others (`foundIn`: "bread pan" is in "Panera Bread").
 */
private fun plainName(text: String): String =
    Normalizer.normalize(text, Normalizer.Form.NFD).replace(NOT_COMPARED, "").lowercase(Locale.ROOT)

private fun OrderBookShopState.ask(): ShopAsk =
    ShopAsk(
        words = if (isDraft) "" else text.trim(),
        // The chip and the sheet's categories add up (the server matches any of them), as in Discover businesses.
        categories = (filters.categories + setOf(chip).minus(DiscoverBusinessesChip.ALL)).sorted(),
        miles = miles,
        openNow = filters.openNow,
        rating = filters.ratingFloor,
    )

/** Null when no place can fit: nobody rates them here, and an intent can rule out the category picked. */
private fun OrderBookShopState.placesAsk(): PlacesAsk? {
    if (filters.ratingFloor != null) return null
    val typed = text.trim()
    val fromChip = CHIP_PLACES[chip]
    val fromSheet = filters.categories.flatMap { SHEET_PLACES[it].orEmpty() }.toSet()
    var groups = fromChip?.groups.orEmpty() + fromSheet
    // Typed words say what is wanted by themselves; without any, the intent does.
    if (typed.isEmpty() && intent != null) {
        groups = if (groups.isEmpty()) intent.groups else groups intersect intent.groups
        if (groups.isEmpty()) return null
    }
    val chipWord = fromChip?.word.orEmpty().takeIf { fromSheet.isEmpty() }.orEmpty()
    return PlacesAsk(typed.ifEmpty { chipWord }, groups, miles, filters.openNow)
}

/** The page with what [ask] found of the nearest places; null for none. */
private fun OrderBookShopState.withPlaces(
    ask: PlacesAsk?,
    found: BusinessDiscoverySearchResponse?,
): OrderBookShopState {
    val farther = found?.expandedSearch == true
    return copy(
        places = found?.listings.orEmpty(),
        placesFarther = farther,
        closest = closestWords(farther, found?.expandedNear),
        // Their categories aren't what a chip's or a filter's say, so with one picked only the places are shown.
        closestBusinesses = found?.results?.takeIf { farther && ask?.groups.isNullOrEmpty() }.orEmpty(),
    )
}

/**
 * "Order, book & shop" (nav simplification spec 2.1b): what fits the words, the intent and the filters near the person.
 * The businesses on Pantopus with what they sell are one read (`GET /api/businesses/search`, `/items/search`); the
 * nearest places not on Pantopus are another, so a catalog that can't answer never takes the businesses away with it.
 */
@HiltViewModel
@Suppress("TooManyFunctions")
class OrderBookShopViewModel
    @Inject
    constructor(
        private val repo: BusinessDiscoveryRepository,
        private val things: SearchItemsRepository,
        private val map: BusinessMapFeature,
        private val areas: ShopAreas,
        private val draft: ShopDraft,
    ) : ViewModel() {
        private val _state = MutableStateFlow(OrderBookShopState())
        val state: StateFlow<OrderBookShopState> = _state.asStateFlow()

        private var searchJob: Job? = null
        private var placesJob: Job? = null
        private var moreJob: Job? = null
        private var moreItemsJob: Job? = null

        private var area: ShopArea?
            get() = _state.value.area
            set(value) = _state.update { it.copy(area = value) }
        private val near: ReinventedPoint? get() = area?.point

        /** The phone was asked for its place already: it isn't asked again with every letter. */
        private var looked = false

        /** Where it was before it is asked again: that stands when no new place comes, as indoors. */
        private var lastArea: ShopArea? = null
        private var hadHome: Boolean? = null

        /** The search the rows on screen answer; reading the same one again and failing keeps them. */
        private var answered: ShopAsk? = null
        private var placesAnswered: PlacesAsk? = null

        /** Some of the shops there were still being read when they were asked for. */
        private var placesPending = false
        private var page = 1
        private var itemsPage = 1

        init {
            read()
            // The map's switch can answer after the page opened: the places follow it.
            viewModelScope.launch { map.on.drop(1).collect { readPlaces(again = true) } }
        }

        // What the person does

        fun type(text: String) {
            val changed = text.trim() != _state.value.text.trim()
            _state.update { it.copy(text = text, isDraft = it.isDraft && !changed) }
            if (changed) read(after = TYPING_RESTS_MS)
        }

        fun clearText() {
            _state.update { it.copy(text = "", isDraft = false) }
            read()
        }

        /** The page came up for words left for it: they stand in the box unsearched, and what an earlier search found goes. */
        fun takeDraft() {
            val words = draft.take() ?: return
            val before = _state.value.ask()
            _state.update { it.copy(text = words, isDraft = true) }
            if (_state.value.ask() != before) read()
        }

        /** The keyboard's Search key. */
        fun submit() {
            _state.update { it.copy(isDraft = false) }
            read()
        }

        /** An intent sorts what is already here; only the nearby places are read again for it. */
        fun pick(intent: ShopIntent?) {
            _state.update { it.copy(intent = if (it.intent == intent) null else intent) }
            readPlaces()
        }

        fun pickChip(id: String) {
            if (_state.value.chip == id) return
            _state.update { it.copy(chip = id) }
            read()
        }

        fun toggleOpenNow() = applyFilters(_state.value.filters.let { it.copy(openNow = !it.openNow) })

        fun applyFilters(filters: DiscoverBusinessFilters) {
            _state.update { it.copy(filters = filters) }
            read()
        }

        fun showFilters(shown: Boolean) = _state.update { it.copy(showsFilters = shown) }

        fun clearFilters() {
            _state.update { it.copy(chip = DiscoverBusinessesChip.ALL, filters = DiscoverBusinessFilters.Default) }
            read()
        }

        fun refresh() {
            _state.update { it.copy(refreshing = true) }
            lookAfresh()
        }

        /** Back on the page: with nowhere to look before, or a home added or left meanwhile, it looks again. */
        fun resumed() {
            val before = hadHome ?: return
            viewModelScope.launch { if (_state.value.needsPlace || things.hasHome() != before) lookAfresh() }
        }

        /** The same search around where the person is now. */
        private fun lookAfresh() {
            lastArea = area ?: lastArea
            area = null
            looked = false
            hadHome = null
            read(again = true)
        }

        /** "Use my location", once the system allows it. */
        fun useMyLocation() {
            if (_state.value.locating) return
            _state.update { it.copy(locating = true, noLocation = null) }
            viewModelScope.launch {
                val place = areas.here(ASKED_FIX_MS)
                val nowhere = NoLocation.NotFound.takeIf { place == null }
                _state.update { it.copy(locating = false, noLocation = nowhere, needsPlace = place == null) }
                if (place != null) {
                    area = place
                    read()
                }
            }
        }

        /** Another area was chosen: the same search around that one. */
        fun areaChanged() {
            viewModelScope.launch {
                areas.find()?.let { area = it }
                looked = true
                read(again = true)
            }
        }

        fun locationRefused() = _state.update { it.copy(locating = false, noLocation = NoLocation.Refused) }

        // The reads

        /** Reads what is asked now. The rows on screen stay until the answer comes. */
        private fun read(
            after: Long = 0L,
            again: Boolean = false,
        ) {
            searchJob?.cancel()
            placesJob?.cancel()
            moreJob?.cancel()
            moreItemsJob?.cancel()
            searchJob =
                viewModelScope.launch {
                    delay(after)
                    val ask = _state.value.ask()
                    _state.update { it.copy(loading = answered == null && !it.needsPlace, addingBusinesses = false, addingItems = false) }
                    if (hadHome == null) hadHome = things.hasHome()
                    if (hadHome == false) lookFromHere()
                    readPlaces(again)
                    var found = look(ask)
                    // A home the server can't look around (no point for it yet): around the phone, when it is shared.
                    if (found.businesses.nowhere && near == null && lookFromHere()) {
                        readPlaces(again = true)
                        found = look(ask)
                    }
                    show(ask, found)
                }
        }

        /** True when there is now a place to look around. Asked of the phone once a visit, without a question to the person. */
        private suspend fun lookFromHere(): Boolean {
            if (near == null && !looked) {
                area = areas.find() ?: lastArea
                // Only once it answered: the next letter typed meanwhile starts this read over.
                looked = true
            }
            return near != null
        }

        private suspend fun look(ask: ShopAsk): ShopFound =
            coroutineScope {
                val businesses = async { businesses(ask, page = 1) }
                val items = async { if (ask.words.length >= MIN_ITEM_LETTERS) things.page(ask.words, 1, near, ask.miles) else null }
                ShopFound(businesses.await(), items.await())
            }

        private suspend fun businesses(
            ask: ShopAsk,
            page: Int,
        ): NetworkResult<BusinessDiscoverySearchResponse> =
            repo.search(
                q = ask.words,
                categories = ask.categories,
                // With words the best match comes first, without any the nearest.
                sort = NEAREST_FIRST.takeIf { ask.words.isEmpty() },
                page = page,
                pageSize = PAGE_SIZE,
                radiusMiles = ask.miles,
                openNow = ask.openNow,
                ratingMin = ask.rating,
                near = near,
            )

        private fun show(
            ask: ShopAsk,
            found: ShopFound,
        ) {
            val same = answered == ask
            val businesses = found.businesses
            val sold = (found.items as? NetworkResult.Success)?.data
            // The server's no ("type at least 2 letters") is none; anything else is unread.
            val itemsFailed = (found.items as? NetworkResult.Failure)?.let { it.error.code !in NO_ITEMS } == true
            val rest = { state: OrderBookShopState -> state.copy(loading = false, refreshing = false, refreshFailed = false) }
            when {
                businesses is NetworkResult.Success -> {
                    answered = ask
                    page = 1
                    itemsPage = 1
                    _state.update {
                        rest(it).copy(
                            failed = false,
                            needsPlace = false,
                            searched = ask.words,
                            items = sold?.items.orEmpty(),
                            hasMoreItems = sold?.hasMore == true,
                            few = sold?.few == true && sold.namesBusiness != true,
                            itemsFailed = itemsFailed,
                            showsAllItems = same && it.showsAllItems,
                            businesses = businesses.data.results,
                            hasMoreBusinesses = businesses.data.pagination.hasMore,
                            readAt = System.currentTimeMillis(),
                        )
                    }
                }
                // The same search as before couldn't be read again: its rows stay, and say from when they are.
                same && !businesses.nowhere -> _state.update { rest(it).copy(refreshFailed = true) }
                else -> {
                    answered = null
                    _state.update {
                        rest(it).copy(
                            failed = !businesses.nowhere,
                            needsPlace = businesses.nowhere,
                            searched = ask.words,
                            items = sold?.items.orEmpty(),
                            hasMoreItems = false,
                            few = false,
                            itemsFailed = itemsFailed,
                            showsAllItems = false,
                            businesses = emptyList(),
                            hasMoreBusinesses = false,
                        )
                    }
                }
            }
        }

        private fun readPlaces(again: Boolean = false) {
            placesJob?.cancel()
            val ask = _state.value.placesAsk()?.takeIf { map.on.value }
            val complete = ask == placesAnswered && !placesPending
            if (ask != null && complete && !again) {
                // Back to the search these places answer, maybe before the one after it was read.
                _state.update { it.copy(readingPlaces = false) }
                return
            }
            if (ask == null) {
                placesAnswered = null
                placesPending = false
                _state.update { it.withPlaces(null, null).copy(placesFailed = false, readingPlaces = false) }
                return
            }
            _state.update { it.copy(readingPlaces = true) }
            placesJob =
                viewModelScope.launch {
                    var asks = 1
                    var found = places(ask)
                    // The catalog's first read of an area can run out of time and answer with none; the next one has them.
                    if (found?.listings?.isEmpty() == true && !found.expandedSearch) {
                        delay(PLACES_WARM_MS)
                        found = places(ask) ?: found
                        asks += 1
                    }
                    showPlaces(ask, found)
                    // Some of the shops there were still being read: asked for again, quietly, as the map's list is.
                    while (placesPending && asks < MOST_PLACES_ASKS) {
                        delay(PLACES_PENDING_MS)
                        places(ask)?.let { more -> showPlaces(ask, more) }
                        asks += 1
                    }
                }
        }

        /** Places are extra: a read that failed ([found] is null) leaves them out, or as they were for the same search. */
        private fun showPlaces(
            ask: PlacesAsk,
            found: BusinessDiscoverySearchResponse?,
        ) {
            val kept = found == null && placesAnswered == ask
            placesAnswered = ask.takeIf { found != null || kept }
            placesPending = found?.listingsPending == true
            _state.update {
                val now = if (kept) it else it.withPlaces(ask, found)
                now.copy(placesFailed = found == null && now.places.isEmpty(), readingPlaces = false)
            }
        }

        private suspend fun places(ask: PlacesAsk): BusinessDiscoverySearchResponse? {
            val answer =
                repo.search(
                    q = ask.words,
                    sort = NEAREST_FIRST.takeIf { ask.words.isEmpty() },
                    pageSize = PLACES_SHOWN,
                    radiusMiles = ask.miles,
                    openNow = ask.openNow,
                    listings = true,
                    near = near,
                    groups = ask.groups,
                )
            return (answer as? NetworkResult.Success)?.data
        }

        // More of the same

        fun moreBusinesses() {
            val ask = answered ?: return
            if (moreJob?.isActive == true || !_state.value.hasMoreBusinesses) return
            _state.update { it.copy(addingBusinesses = true) }
            moreJob =
                viewModelScope.launch {
                    val next = (businesses(ask, page + 1) as? NetworkResult.Success)?.data
                    if (next != null) page += 1
                    _state.update {
                        it.copy(
                            addingBusinesses = false,
                            businesses = (it.businesses + next?.results.orEmpty()).distinctBy { row -> row.businessUserId },
                            hasMoreBusinesses = next?.pagination?.hasMore ?: it.hasMoreBusinesses,
                        )
                    }
                }
        }

        /** The rest of the items here, then the next page of them. */
        fun moreItems() {
            val ask = answered ?: return
            if (!_state.value.showsAllItems) {
                _state.update { it.copy(showsAllItems = true) }
                return
            }
            if (moreItemsJob?.isActive == true || !_state.value.hasMoreItems) return
            _state.update { it.copy(addingItems = true) }
            moreItemsJob =
                viewModelScope.launch {
                    val next = (things.page(ask.words, itemsPage + 1, near, ask.miles) as? NetworkResult.Success)?.data
                    if (next != null) itemsPage += 1
                    _state.update {
                        it.copy(
                            addingItems = false,
                            items = (it.items + next?.items.orEmpty()).distinctBy { row -> row.id },
                            hasMoreItems = next?.let { answer -> answer.hasMore == true } ?: it.hasMoreItems,
                        )
                    }
                }
        }

        /** 400: the server has nowhere to look for this person. */
        private val NetworkResult<*>.nowhere: Boolean
            get() = ((this as? NetworkResult.Failure)?.error as? NetworkError.ClientError)?.code == NO_PLACE

        private companion object {
            const val TYPING_RESTS_MS = 300L
            const val PAGE_SIZE = 50

            /** How many of the nearest places the page shows before "See all on the map". */
            const val PLACES_SHOWN = 20
            const val PLACES_WARM_MS = 600L

            /** How long the server gets to read the rest of a place's shops, and how often it is asked for them then. */
            const val PLACES_PENDING_MS = 1_500L
            const val MOST_PLACES_ASKS = 3

            /** The server searches items from two letters on. */
            const val MIN_ITEM_LETTERS = 2

            /** "Use my location" was tapped: worth waiting longer than a page that only opens. */
            const val ASKED_FIX_MS = 8_000L
            const val NEAREST_FIRST = "distance"
            const val NO_PLACE = 400
            val NO_ITEMS = setOf(400, 404)
        }
    }
