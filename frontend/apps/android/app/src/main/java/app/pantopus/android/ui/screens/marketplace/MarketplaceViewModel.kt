@file:Suppress("MagicNumber", "PackageNaming", "TooManyFunctions", "LongMethod")

package app.pantopus.android.ui.screens.marketplace

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.listings.ItemSearchFiltersDto
import app.pantopus.android.data.api.models.listings.ListingDto
import app.pantopus.android.data.api.models.listings.ListingsNearbyResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.displayMessage
import app.pantopus.android.data.listings.ListingsRepository
import app.pantopus.android.data.location.LocationProvider
import app.pantopus.android.data.location.UserCoordinate
import app.pantopus.android.data.location.ViewingLocationRepository
import app.pantopus.android.ui.theme.PantopusIcon
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant
import javax.inject.Inject

/**
 * Backs the Marketplace tab (T2.5). Fetches `/api/listings/nearby` with
 * the active layer + free filter and projects each row into a
 * `MarketplaceCardContent`.
 *
 * Reliability contract mirrors iOS `MarketplaceViewModel`:
 * - every fetch carries a generation token; stale responses are
 *   discarded instead of clobbering a newer chip tap / search,
 * - chip tap, search submit, and radius widen flip to the loading
 *   skeleton; pull-to-refresh and refresh-on-return keep the grid,
 * - offset pagination dedups by id and trusts `pagination.hasMore`.
 */
@HiltViewModel
class MarketplaceViewModel
    @Inject
    constructor(
        private val repo: ListingsRepository,
        private val location: LocationProvider,
        private val viewingLocation: ViewingLocationRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow<MarketplaceUiState>(MarketplaceUiState.Loading)
        val state: StateFlow<MarketplaceUiState> = _state.asStateFlow()

        private val _activeCategory = MutableStateFlow(MarketplaceCategory.All)
        val activeCategory: StateFlow<MarketplaceCategory> = _activeCategory.asStateFlow()

        private val _searchText = MutableStateFlow("")
        val searchText: StateFlow<String> = _searchText.asStateFlow()

        /** The words the grid answers, on every page of it: what is typed after them waits for the Search key. */
        private var searchedWords = ""

        /** What a saved search is narrowed by that the chips don't offer: a category, a price, "Wanted". */
        private val _extras = MutableStateFlow(ItemSearchFiltersDto())
        val extras: StateFlow<ItemSearchFiltersDto> = _extras.asStateFlow()

        /** What the grid is looking for, to save it; null while that is everything. */
        private val _search = MutableStateFlow<ItemSearch?>(null)
        val search: StateFlow<ItemSearch?> = _search.asStateFlow()

        /** Where it looks from; null until that is known. */
        private val _area = MutableStateFlow<SearchArea?>(null)
        val area: StateFlow<SearchArea?> = _area.asStateFlow()

        val savedSearches = SavedItemSearches(repo, viewModelScope)
        private var opened = false

        /** True while a pagination fetch is in flight — two tail skeletons. */
        private val _isLoadingMore = MutableStateFlow(false)
        val isLoadingMore: StateFlow<Boolean> = _isLoadingMore.asStateFlow()

        /** True while a pull-to-refresh fetch is in flight — grid stays live. */
        private val _isRefreshing = MutableStateFlow(false)
        val isRefreshing: StateFlow<Boolean> = _isRefreshing.asStateFlow()

        /** False only before the first fetch completes — drives the
         *  A08 cold-load chrome skeleton (search bar + chip row). */
        var hasLoadedOnce = false
            private set

        var radiusMiles: Double = 2.0
            private set
        private var loadedItems: List<ListingDto> = emptyList()
        private var viewingCenter: UserCoordinate? = null
        private var hasMore = false

        /** Monotonic fetch token. A response only applies when its
         *  generation is still current — a boolean `loading` guard
         *  dropped refetches and let stale responses land. */
        private var fetchGeneration = 0
        private var firstPageInFlight = false

        /** Empty-state pill steps: 2 → 5 → 10 → 25 mi. */
        val canWidenRadius: Boolean
            get() = RADIUS_STEPS.any { it > radiusMiles }

        fun configureRadius(miles: Double) {
            radiusMiles = miles
        }

        /**
         * First composition fetches cold; later compositions (popping
         * back from the wizard or a listing detail) re-fetch so a
         * just-posted listing appears, keeping the grid while in flight.
         */
        fun load() {
            fetch()
            if (_search.value != null) savedSearches.read()
        }

        /** As [load], the first time on a saved search: its words, filters and distance. */
        fun load(opensOn: ItemSearch?) {
            if (opened || opensOn == null) return load()
            opened = true
            val filters = opensOn.filters
            val chip =
                when {
                    filters.isFree == true -> MarketplaceCategory.Free
                    filters.layer == null -> MarketplaceCategory.All
                    else -> MarketplaceCategory.entries.firstOrNull { it.layerParam == filters.layer } ?: MarketplaceCategory.All
                }
            _activeCategory.value = chip
            _extras.value = filters.copy(layer = filters.layer.takeIf { it != chip.layerParam }, isFree = null, radiusMiles = null)
            filters.radiusMiles?.let { radiusMiles = it }
            _searchText.value = opensOn.words
            submitSearch()
        }

        /** The chip of what only a saved search is narrowed by was taken off. */
        fun clearExtras() {
            _extras.value = ItemSearchFiltersDto()
            submitSearch()
        }

        /** Pull-to-refresh / error retry — keeps the current frame live. */
        fun refresh() {
            _isRefreshing.value = true
            fetch()
        }

        fun selectCategory(category: MarketplaceCategory) {
            if (_activeCategory.value == category) return
            _activeCategory.value = category
            searchedWords = _searchText.value.trim()
            _state.value = MarketplaceUiState.Loading
            fetch()
        }

        fun setSearchText(value: String) {
            _searchText.value = value
            // Emptied by hand, as with its ✕: everything again.
            if (value.isBlank() && searchedWords.isNotEmpty()) submitSearch()
        }

        fun submitSearch() {
            searchedWords = _searchText.value.trim()
            _state.value = MarketplaceUiState.Loading
            fetch()
        }

        /** Empty-state pill tap — widen to the next radius step and refetch. */
        fun widenRadius() {
            val next = RADIUS_STEPS.firstOrNull { it > radiusMiles } ?: return
            radiusMiles = next
            _state.value = MarketplaceUiState.Loading
            fetch()
        }

        /** Near-tail trigger — fires when one of the last four cards composes. */
        fun loadMoreIfNeeded(currentId: String) {
            if (!hasMore || _isLoadingMore.value || firstPageInFlight) return
            if (_state.value !is MarketplaceUiState.Loaded) return
            if (loadedItems.takeLast(LOAD_MORE_LOOKAHEAD).none { it.id == currentId }) return
            fetchNextPage()
        }

        private fun currentSearch(): ItemSearch? {
            val category = _activeCategory.value
            val filters =
                _extras.value.copy(
                    layer = category.layerParam ?: _extras.value.layer,
                    isFree = true.takeIf { category == MarketplaceCategory.Free },
                )
            return ItemSearch(searchedWords, filters).takeIf { searchedWords.isNotEmpty() || filters != ItemSearchFiltersDto() }
        }

        private fun fetch() {
            val before = _search.value
            _search.value = currentSearch()
            if (before == null && _search.value != null) savedSearches.read()
            fetchGeneration += 1
            val generation = fetchGeneration
            firstPageInFlight = true
            _isLoadingMore.value = false
            viewModelScope.launch {
                val centerResult = resolveCenter()
                if (generation != fetchGeneration) return@launch
                if (centerResult is NetworkResult.Failure) {
                    finishFirstPage()
                    hasMore = false
                    _state.value = MarketplaceUiState.Error("Couldn't load your selected area. Please try again.")
                    return@launch
                }
                val area = (centerResult as NetworkResult.Success).data
                _area.value = area
                if (area == null) {
                    finishFirstPage()
                    hasMore = false
                    _state.value = MarketplaceUiState.Error("Choose an area or turn on location to browse nearby listings.")
                    return@launch
                }
                val center = UserCoordinate(area.latitude, area.longitude, 0.0)
                val result = nearbyPage(center, offset = 0)
                if (generation != fetchGeneration) return@launch
                finishFirstPage()
                when (result) {
                    is NetworkResult.Success -> {
                        // Coordinates and rows belong to the same accepted first page.
                        viewingCenter = center
                        loadedItems = result.data.listings
                        hasMore = result.data.pagination?.hasMore ?: false
                        _state.value =
                            if (loadedItems.isEmpty()) {
                                MarketplaceUiState.Empty(radiusMiles = radiusMiles, words = searchedWords.takeIf { it.isNotEmpty() })
                            } else {
                                MarketplaceUiState.Loaded(rows = loadedItems.map(::projectCard))
                            }
                    }
                    is NetworkResult.Failure -> {
                        hasMore = false
                        _state.value = MarketplaceUiState.Error(result.error.displayMessage("Couldn't load Marketplace."))
                    }
                }
            }
        }

        private fun finishFirstPage() {
            firstPageInFlight = false
            _isRefreshing.value = false
            hasLoadedOnce = true
        }

        private fun fetchNextPage() {
            if (firstPageInFlight) return
            val center = viewingCenter ?: return
            val generation = fetchGeneration
            _isLoadingMore.value = true
            viewModelScope.launch {
                val result = nearbyPage(center, offset = loadedItems.size)
                if (generation != fetchGeneration) return@launch
                _isLoadingMore.value = false
                when (result) {
                    is NetworkResult.Success -> {
                        val knownIds = loadedItems.map { it.id }.toSet()
                        val fresh = result.data.listings.filter { it.id !in knownIds }
                        loadedItems = loadedItems + fresh
                        hasMore =
                            (result.data.pagination?.hasMore ?: false) &&
                            result.data.listings.isNotEmpty()
                        _state.value = MarketplaceUiState.Loaded(rows = loadedItems.map(::projectCard))
                    }
                    is NetworkResult.Failure -> {
                        // Keep the loaded grid; the near-tail trigger retries
                        // on the next scroll.
                    }
                }
            }
        }

        private suspend fun resolveCenter(): NetworkResult<SearchArea?> {
            return when (val payload = viewingLocation.resolve()) {
                is NetworkResult.Failure -> payload
                is NetworkResult.Success -> {
                    val selected = payload.data.viewingLocation
                    val area =
                        if (selected != null) {
                            val town = listOfNotNull(selected.city, selected.state).filter { it.isNotBlank() }.joinToString(", ")
                            SearchArea(selected.latitude, selected.longitude, town.ifEmpty { selected.label.takeIf { it.isNotBlank() } })
                        } else {
                            (location.cachedCoordinate() ?: location.requestCurrent(timeoutMillis = 4_000L))
                                ?.let { SearchArea(it.latitude, it.longitude, name = null) }
                        }
                    NetworkResult.Success(area)
                }
            }
        }

        private suspend fun nearbyPage(
            center: UserCoordinate,
            offset: Int,
        ): NetworkResult<ListingsNearbyResponse> {
            val category = _activeCategory.value
            val extras = _extras.value
            return repo.nearby(
                latitude = center.latitude,
                longitude = center.longitude,
                radiusMiles = radiusMiles,
                layer = category.layerParam ?: extras.layer,
                isFree = if (category == MarketplaceCategory.Free) true else null,
                search = searchedWords.takeIf { it.isNotEmpty() },
                sort = "newest",
                limit = PAGE_SIZE,
                offset = offset,
                category = extras.category,
                isWanted = extras.isWanted,
                minPrice = extras.minPrice,
                maxPrice = extras.maxPrice,
            )
        }

        private fun projectCard(row: ListingDto): MarketplaceCardContent {
            val imageUrl = row.firstImage ?: row.mediaUrls?.firstOrNull()
            val gradient = ListingGradient.from(row.id)
            val icon = placeholderIcon(category = row.category, layer = row.layer)
            val isFree = row.isFree ?: false
            val price = LookedFor.onCard(row) ?: priceLabel(row.price, isFree, row.layer, row.listingType)
            val distance = distanceLabel(row.distanceMeters)
            val age = ageLabel(row.createdAt)
            val meta = listOfNotNull(distance, age).joinToString(" · ")
            val badge = conditionBadge(row.condition, row.layer, isFree)
            return MarketplaceCardContent(
                id = row.id,
                title = row.title ?: "Listing",
                imageUrl = imageUrl,
                placeholderGradient = gradient,
                placeholderIcon = icon,
                price = price,
                isFree = isFree,
                metaLine = meta,
                conditionBadge = badge,
            )
        }

        private fun priceLabel(
            price: Double?,
            isFree: Boolean,
            layer: String?,
            listingType: String?,
        ): String {
            if (isFree) return "Free"
            if (price == null) return "—"
            val base =
                if (price % 1.0 == 0.0) {
                    "$${price.toInt()}"
                } else {
                    String.format("$%.2f", price)
                }
            val isRental = layer == "rentals" || listingType == "rent_sublet" || listingType == "vehicle_rent"
            return if (isRental) "$base / wk" else base
        }

        private fun distanceLabel(meters: Double?): String? {
            if (meters == null) return null
            val miles = meters / 1609.344
            return when {
                miles < 0.1 -> "< 0.1mi"
                miles < 10 -> String.format("%.1fmi", miles)
                else -> "${miles.toInt()}mi"
            }
        }

        private fun ageLabel(iso: String?): String? {
            if (iso.isNullOrEmpty()) return null
            return runCatching {
                val instant = Instant.parse(iso)
                val seconds = Duration.between(instant, Instant.now()).seconds
                when {
                    seconds < 60 -> "now"
                    seconds < 3_600 -> "${seconds / 60}m"
                    seconds < 86_400 -> "${seconds / 3_600}h"
                    seconds < 604_800 -> "${seconds / 86_400}d"
                    else -> "${seconds / 604_800}w"
                }
            }.getOrNull()
        }

        private fun conditionBadge(
            condition: String?,
            layer: String?,
            isFree: Boolean,
        ): String? {
            if (layer == "rentals" || isFree) return null
            if (condition.isNullOrEmpty()) return null
            return when (condition) {
                "new" -> "New"
                "like_new" -> "Like new"
                "good" -> "Good"
                "fair" -> "Fair"
                "for_parts" -> "For parts"
                else -> condition.replace("_", " ").replaceFirstChar { it.uppercase() }
            }
        }

        companion object {
            /** Empty-state widening ladder, in miles. Mirrors iOS `radiusSteps`. */
            private val RADIUS_STEPS = listOf(2.0, 5.0, 10.0, 25.0)

            /** `/api/listings/nearby` page size. */
            private const val PAGE_SIZE = 30

            /** How close to the tail a card must be to trigger load-more. */
            private const val LOAD_MORE_LOOKAHEAD = 4
        }

        private fun placeholderIcon(
            category: String?,
            layer: String?,
        ): PantopusIcon {
            if (layer == "vehicles") return PantopusIcon.Send
            if (layer == "rentals") return PantopusIcon.Calendar
            return when (category) {
                "furniture" -> PantopusIcon.Home
                "electronics" -> PantopusIcon.Lightbulb
                "clothing" -> PantopusIcon.ShoppingBag
                "kids_baby" -> PantopusIcon.Heart
                "tools" -> PantopusIcon.Hammer
                "home_garden" -> PantopusIcon.Sun
                "sports_outdoors" -> PantopusIcon.Star
                "vehicles" -> PantopusIcon.Send
                "books_media" -> PantopusIcon.File
                "appliances" -> PantopusIcon.Lightbulb
                "food_baked_goods" -> PantopusIcon.Heart
                "plants_garden" -> PantopusIcon.Sun
                "pet_supplies" -> PantopusIcon.Heart
                "arts_crafts" -> PantopusIcon.Pencil
                "tickets_events" -> PantopusIcon.Calendar
                "free_stuff" -> PantopusIcon.ShoppingBag
                else -> PantopusIcon.ShoppingBag
            }
        }
    }
