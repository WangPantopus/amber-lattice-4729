@file:Suppress("MagicNumber", "PackageNaming", "TooManyFunctions", "LongMethod", "CyclomaticComplexMethod")

package app.pantopus.android.ui.screens.explore

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.gigs.GigDto
import app.pantopus.android.data.api.models.listings.ListingDto
import app.pantopus.android.data.api.models.postsmap.PostsMapMarkerDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.displayMessage
import app.pantopus.android.data.api.net.refusesStoredCopy
import app.pantopus.android.data.gigs.GigsRepository
import app.pantopus.android.data.listings.ListingsRepository
import app.pantopus.android.data.location.LocationProvider
import app.pantopus.android.data.location.UserCoordinate
import app.pantopus.android.data.location.ViewingLocationRepository
import app.pantopus.android.data.postsmap.PostsMapLayer
import app.pantopus.android.data.postsmap.PostsMapRepository
import app.pantopus.android.data.store.StoreKind
import app.pantopus.android.ui.components.RefreshNotice
import app.pantopus.android.ui.screens.gigs.offerCount
import app.pantopus.android.ui.screens.marketplace.LookedFor
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.util.Locale
import javax.inject.Inject
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Backs the A11.2 Explore map / P1-F.
 *
 * The production path fetches live discovery results for the viewport around
 * the user from three routes and fans them into a homogeneous
 * `List<ExploreEntity>`:
 *  - `GET /api/gigs/in-bounds` → Task (carries price + bid count)
 *  - `GET /api/listings/in-bounds` → Item
 *  - `GET /api/posts/map` with `layers=posts` → stored Post pins
 *  - a separate current-access map read → Home / enabled Spot pins
 *
 * Enabled tasks stay on the gigs route because it carries price + bid count for the rail card.
 * Launch-cut kinds do not request their routes.
 * Filtering, sort, and clustering run locally over the fetched window (mirrors
 * `ExploreMapViewModel.swift`). Previews / snapshots / tests seed deterministic
 * content via `load(scenario)`.
 */
@HiltViewModel
class ExploreMapViewModel
    @Inject
    constructor(
        private val gigsRepository: GigsRepository,
        private val listingsRepository: ListingsRepository,
        private val postsMapRepository: PostsMapRepository,
        private val locationProvider: LocationProvider,
        private val viewingLocation: ViewingLocationRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow<ExploreMapUiState>(ExploreMapUiState.Loading)
        val state: StateFlow<ExploreMapUiState> = _state.asStateFlow()

        private val _activeKind = MutableStateFlow<ExploreKind?>(null)
        val activeKind: StateFlow<ExploreKind?> = _activeKind.asStateFlow()

        private val _activeSort = MutableStateFlow(ExploreSort.Closest)
        val activeSort: StateFlow<ExploreSort> = _activeSort.asStateFlow()

        private val _sheetStop = MutableStateFlow(ExploreSheetStop.Standard)
        val sheetStop: StateFlow<ExploreSheetStop> = _sheetStop.asStateFlow()

        private val _userCoordinate = MutableStateFlow<UserCoordinate?>(null)
        val userCoordinate: StateFlow<UserCoordinate?> = _userCoordinate.asStateFlow()
        private val _viewingCenter = MutableStateFlow<UserCoordinate?>(null)
        val viewingCenter: StateFlow<UserCoordinate?> = _viewingCenter.asStateFlow()
        private var explicitCenter: UserCoordinate? = null
        private var fetchGeneration = 0
        private var readJob: Job? = null
        private val _refreshNotice = MutableStateFlow<RefreshNotice?>(null)
        val refreshNotice = _refreshNotice.asStateFlow()

        private val _filters = MutableStateFlow(ExploreFilterCriteria())
        val filters: StateFlow<ExploreFilterCriteria> = _filters.asStateFlow()

        private var liveMode: Boolean = true
        private var scenario: ExploreScenario = ExploreScenario.Populated
        private var allEntities: List<ExploreEntity> = emptyList()
        private var homeLayerChecked = false
        private var homeLayerError: NetworkError? = null
        private var clusterRadiusDegrees: Double = 0.005

        /** Returning keeps the public map; household pins are fetched for each active visit. */
        fun load() = load(force = false)

        private fun load(force: Boolean) {
            liveMode = true
            if (_userCoordinate.value == null) _userCoordinate.value = locationProvider.cachedCoordinate()
            readJob?.cancel()
            val generation = ++fetchGeneration
            hideHomePins()
            readJob = viewModelScope.launch { fetchAroundUser(generation, force) }
        }

        fun suspendContent() {
            readJob?.cancel()
            fetchGeneration++
            hideHomePins()
        }

        private fun hideHomePins() {
            homeLayerChecked = false
            homeLayerError = null
            // The mixed map has no role/expiry metadata. Only current-access reads may display home pins.
            allEntities = allEntities.filterNot { it.kind == ExploreKind.Home }
            if (_state.value is ExploreMapUiState.Loaded) rebuild(keptSelection())
        }

        /** Sample/preview load — local sample entities, no network. */
        fun load(scenario: ExploreScenario) {
            liveMode = false
            this.scenario = scenario
            allEntities = ExploreMapSampleData.entities(scenario)
            _filters.value = ExploreMapSampleData.filters(scenario)
            _userCoordinate.value = ExploreMapSampleData.center
            _viewingCenter.value = ExploreMapSampleData.center
            when (scenario) {
                ExploreScenario.Loading -> _state.value = ExploreMapUiState.Loading
                ExploreScenario.Error -> _state.value = ExploreMapUiState.Error("Couldn't load the map.")
                else -> rebuild(selectedId = null)
            }
        }

        fun refresh() {
            if (liveMode) load(force = true) else load(scenario)
        }

        fun configureFocus(focus: ExploreMapFocus?) {
            val next = focus?.let { UserCoordinate(it.latitude, it.longitude, 0.0) }
            if (next == explicitCenter) return
            readJob?.cancel()
            fetchGeneration++
            explicitCenter = next
            allEntities = emptyList()
            _state.value = ExploreMapUiState.Loading
            _sheetStop.value = ExploreSheetStop.Standard
            _refreshNotice.value = null
        }

        fun locate() {
            fetchGeneration += 1
            val generation = fetchGeneration
            viewModelScope.launch {
                val coordinate = locationProvider.requestCurrent(timeoutMillis = 4_000L)
                if (generation != fetchGeneration) return@launch
                if (coordinate == null) {
                    _state.value = ExploreMapUiState.Error("Turn on location to find your current area.")
                } else {
                    _userCoordinate.value = coordinate
                    explicitCenter = coordinate
                    load()
                }
            }
        }

        private suspend fun fetchAroundUser(
            generation: Int,
            force: Boolean,
        ) = coroutineScope {
            val center = resolveCurrentCenter(generation) ?: return@coroutineScope
            val minLat = center.latitude - 0.012
            val maxLat = center.latitude + 0.012
            val minLon = center.longitude - 0.016
            val maxLon = center.longitude + 0.016
            val priorCenter = _viewingCenter.value
            val sameArea = priorCenter != null && priorCenter.latitude == center.latitude && priorCenter.longitude == center.longitude
            if (!sameArea) {
                allEntities = emptyList()
                _state.value = ExploreMapUiState.Loading
            }
            _viewingCenter.value = center
            val copy = postsMapRepository.postsCopy(minLat, minLon, maxLat, maxLon)
            if (_state.value !is ExploreMapUiState.Loaded && copy.data != null) {
                allEntities = projectMarkers(copy.data.markers, center).filter { it.kind == ExploreKind.Post }
                rebuild(selectedId = null)
            }
            val postsDeferred = async { postsMapRepository.postsStored(minLat, minLon, maxLat, maxLon, force = force) }
            val homesDeferred =
                async {
                    postsMapRepository.markers(
                        south = minLat,
                        west = minLon,
                        north = maxLat,
                        east = maxLon,
                        layers =
                            listOf(PostsMapLayer.Homes) +
                                if (ExploreKind.Spot.isLaunchAvailable) listOf(PostsMapLayer.Businesses) else emptyList(),
                    )
                }
            val gigsDeferred =
                async {
                    if (ExploreKind.Task.isLaunchAvailable) {
                        gigsRepository.inBounds(minLat = minLat, minLon = minLon, maxLat = maxLat, maxLon = maxLon)
                    } else {
                        null
                    }
                }
            val listingsDeferred =
                async {
                    if (ExploreKind.Item.isLaunchAvailable) {
                        listingsRepository.inBounds(south = minLat, west = minLon, north = maxLat, east = maxLon)
                    } else {
                        null
                    }
                }
            val posts = postsDeferred.await()
            if (generation != fetchGeneration) return@coroutineScope
            if (posts.data == null) {
                homesDeferred.cancel()
                gigsDeferred.cancel()
                listingsDeferred.cancel()
                homeLayerChecked = true
                homeLayerError = posts.failure
                allEntities = emptyList()
                _refreshNotice.value = null
                _state.value = ExploreMapUiState.Error(posts.failure?.displayMessage("Couldn't load the map.") ?: "Couldn't load the map.")
                return@coroutineScope
            }
            // Public posts can appear while the independent Home access check is still running.
            allEntities = projectMarkers(posts.data.markers, center).filter { it.kind == ExploreKind.Post }
            rebuild(keptSelection())
            val homes = homesDeferred.await()
            val gigs = gigsDeferred.await()
            val listings = listingsDeferred.await()
            if (generation != fetchGeneration) return@coroutineScope
            homeLayerChecked = true
            homeLayerError = (homes as? NetworkResult.Failure)?.error
            val privateMarkers = (homes as? NetworkResult.Success)?.data?.markers.orEmpty()
            _refreshNotice.value =
                if (posts.showsRefreshFailure(StoreKind.NEARBY) || homes is NetworkResult.Failure) {
                    RefreshNotice(posts.fetchedAt, ::refresh)
                } else {
                    null
                }
            val selectedId = currentSelectedId()
            allEntities =
                project(
                    (gigs as? NetworkResult.Success)?.data?.gigs.orEmpty(),
                    (listings as? NetworkResult.Success)?.data?.listings.orEmpty(),
                    posts.data?.markers.orEmpty() + privateMarkers,
                    center,
                )
            rebuild(selectedId.takeIf { id -> allEntities.any { it.id == id } })
        }

        private suspend fun resolveCurrentCenter(generation: Int): UserCoordinate? {
            val result = resolveCenter()
            if (generation != fetchGeneration) return null
            return when (result) {
                is NetworkResult.Failure -> {
                    allEntities = emptyList()
                    _refreshNotice.value = null
                    _state.value = ExploreMapUiState.Error("Couldn't load your selected area. Please try again.")
                    null
                }
                is NetworkResult.Success ->
                    result.data.also { center ->
                        if (center == null) {
                            _refreshNotice.value = null
                            _state.value = ExploreMapUiState.Error("Choose an area or turn on location to explore nearby.")
                        }
                    }
            }
        }

        private suspend fun resolveCenter(): NetworkResult<UserCoordinate?> {
            _userCoordinate.value = locationProvider.cachedCoordinate()
            explicitCenter?.let { return NetworkResult.Success(it) }
            return when (val payload = viewingLocation.resolve()) {
                is NetworkResult.Failure -> {
                    val prior = _viewingCenter.value
                    if (prior != null && !payload.error.refusesStoredCopy) NetworkResult.Success(prior) else payload
                }
                is NetworkResult.Success -> {
                    val selected = payload.data.viewingLocation
                    if (selected != null) {
                        NetworkResult.Success(UserCoordinate(selected.latitude, selected.longitude, 0.0))
                    } else {
                        if (_userCoordinate.value == null) {
                            _userCoordinate.value = locationProvider.requestCurrent(timeoutMillis = 4_000L)
                        }
                        // The server already checked homes and saved places. A cached
                        // deleted address must not override its no-location result.
                        NetworkResult.Success(_userCoordinate.value)
                    }
                }
            }
        }

        // MARK: Type toggle

        fun selectKind(kind: ExploreKind?) {
            if (_activeKind.value == kind) return
            _activeKind.value = kind
            rebuild(selectedId = keptSelection())
        }

        // MARK: Sort

        fun selectSort(sort: ExploreSort) {
            if (_activeSort.value == sort) return
            _activeSort.value = sort
            rebuild(selectedId = currentSelectedId())
        }

        // MARK: Filters

        fun applyFilters(criteria: ExploreFilterCriteria) {
            _filters.value = criteria
            rebuild(selectedId = keptSelection())
        }

        /** Empty-state "Clear filters" — reset every dimension. */
        fun clearFilters() {
            _filters.value = ExploreFilterCriteria()
            _activeKind.value = null
            rebuild(selectedId = null)
        }

        /** Empty-state "Widen area" — open the radius to the widest stop. */
        fun widenArea() {
            _filters.value = _filters.value.copy(distanceUpper = ExploreFilterCriteria.DISTANCE_STOPS.last())
            rebuild(selectedId = currentSelectedId())
        }

        // MARK: Selection / sheet

        fun selectEntity(id: String?) {
            val current = _state.value as? ExploreMapUiState.Loaded ?: return
            _state.value = current.copy(selectedId = id)
        }

        fun setSheetStop(stop: ExploreSheetStop) {
            _sheetStop.value = stop
        }

        fun setClusterRadius(radiusDegrees: Double) {
            val clamped = radiusDegrees.coerceIn(0.0005, 0.05)
            if (kotlin.math.abs(clamped - clusterRadiusDegrees) < 1e-6) return
            clusterRadiusDegrees = clamped
            val current = _state.value as? ExploreMapUiState.Loaded ?: return
            rebuild(selectedId = current.selectedId)
        }

        // MARK: Projection

        private fun currentSelectedId(): String? = (_state.value as? ExploreMapUiState.Loaded)?.selectedId

        private fun keptSelection(): String? {
            val prior = currentSelectedId()
            return if (filtered().any { it.id == prior }) prior else null
        }

        private fun filtered(): List<ExploreEntity> =
            allEntities.filter { entity ->
                val kind = _activeKind.value
                // Launch cut: kinds hidden for the first launch never reach the map or the rail.
                entity.kind.isLaunchAvailable && (kind == null || entity.kind == kind) && _filters.value.matches(entity)
            }

        private fun sortFor(source: List<ExploreEntity>): List<ExploreEntity> =
            when (_activeSort.value) {
                ExploreSort.Closest -> source.sortedBy { it.distanceMiles }
                ExploreSort.Newest -> source
            }

        private fun rebuild(selectedId: String?) {
            val homesOnly =
                _activeKind.value == ExploreKind.Home ||
                    (_activeKind.value == null && _filters.value.kinds == setOf(ExploreKind.Home))
            val sorted = sortFor(filtered())
            val includesHomes =
                _activeKind.value == ExploreKind.Home ||
                    (_activeKind.value == null && (_filters.value.kinds.isEmpty() || ExploreKind.Home in _filters.value.kinds))
            // An empty public copy cannot establish an empty mixed map before the current Home check.
            val requiresHomeResult = includesHomes && (homesOnly || sorted.isEmpty())
            if (liveMode && requiresHomeResult) {
                if (!homeLayerChecked) {
                    _state.value = ExploreMapUiState.Loading
                    return
                }
                homeLayerError?.let { error ->
                    _refreshNotice.value = null
                    _state.value = ExploreMapUiState.Error(error.displayMessage("Couldn't load homes."))
                    return
                }
            }
            _state.value =
                ExploreMapUiState.Loaded(
                    entities = sorted,
                    markers = cluster(sorted, clusterRadiusDegrees),
                    userCoordinate = _userCoordinate.value,
                    selectedId = selectedId,
                )
        }

        companion object {
            /**
             * Map live gigs + listings + `/api/posts/map` markers into the
             * unified entity vocabulary.
             */
            fun project(
                gigs: List<GigDto>,
                listings: List<ListingDto>,
                markers: List<PostsMapMarkerDto> = emptyList(),
                anchor: UserCoordinate,
            ): List<ExploreEntity> {
                val out = mutableListOf<ExploreEntity>()
                gigs.forEach { gig ->
                    val coord = coordinate(gig) ?: return@forEach
                    val miles = distanceMiles(anchor, coord.first, coord.second)
                    val bids = gig.bidCount ?: 0
                    out.add(
                        ExploreEntity(
                            id = gig.id,
                            kind = ExploreKind.Task,
                            state =
                                if (gig.status == "pending" || gig.status == "draft") {
                                    ExploreEntityState.Pending
                                } else {
                                    ExploreEntityState.Confirmed
                                },
                            latitude = coord.first,
                            longitude = coord.second,
                            title = gig.title,
                            metaLead = priceLabel(gig.price) ?: "Open",
                            distanceLabel = distanceLabel(miles),
                            distanceMiles = miles,
                            badge =
                                if (bids > 0) {
                                    ExploreBadge(
                                        offerCount(gig.priceStyle, bids, gig.category),
                                        ExploreBadgeTone.Bids,
                                    )
                                } else {
                                    null
                                },
                            city = gig.approxLocation?.label,
                            sourceId = gig.id,
                            verified = false,
                            openNow = gig.status == "open",
                        ),
                    )
                }
                listings.forEach { listing ->
                    val coord = coordinate(listing) ?: return@forEach
                    val miles = distanceMiles(anchor, coord.first, coord.second)
                    out.add(
                        ExploreEntity(
                            id = listing.id,
                            kind = ExploreKind.Item,
                            state = ExploreEntityState.Confirmed,
                            latitude = coord.first,
                            longitude = coord.second,
                            title = listing.title ?: "Listing",
                            metaLead = LookedFor.onMap(listing) ?: priceLabel(listing.price) ?: "Free",
                            distanceLabel = distanceLabel(miles),
                            distanceMiles = miles,
                            badge = null,
                            city = listing.locationName ?: listing.approxLocation?.label,
                            sourceId = listing.id,
                            verified = false,
                            openNow = true,
                        ),
                    )
                }
                out += projectMarkers(markers, anchor)
                return out
            }

            /**
             * Fan `/api/posts/map` markers onto the entity vocabulary. Task /
             * offer layers are skipped here — the gigs in-bounds route already
             * supplies richer task rows and double-projecting would duplicate
             * pins.
             */
            fun projectMarkers(
                markers: List<PostsMapMarkerDto>,
                anchor: UserCoordinate,
            ): List<ExploreEntity> {
                val out = mutableListOf<ExploreEntity>()
                markers.forEach { marker ->
                    val lat = marker.latitude ?: return@forEach
                    val lon = marker.longitude ?: return@forEach
                    val miles = distanceMiles(anchor, lat, lon)
                    when (marker.layerType) {
                        "post" -> {
                            val replies = marker.commentCount ?: 0
                            out.add(
                                ExploreEntity(
                                    id = marker.id,
                                    kind = ExploreKind.Post,
                                    state = ExploreEntityState.Confirmed,
                                    latitude = lat,
                                    longitude = lon,
                                    title = marker.title ?: marker.content ?: "Local post",
                                    metaLead = postMetaLead(marker),
                                    distanceLabel = distanceLabel(miles),
                                    distanceMiles = miles,
                                    badge =
                                        if (replies > 0) {
                                            ExploreBadge("$replies replies", ExploreBadgeTone.Replies)
                                        } else {
                                            null
                                        },
                                    city = marker.locationName,
                                    sourceId = marker.id,
                                    verified = false,
                                    openNow = true,
                                ),
                            )
                        }
                        "business" -> {
                            out.add(
                                ExploreEntity(
                                    id = marker.id,
                                    kind = ExploreKind.Spot,
                                    state = ExploreEntityState.Confirmed,
                                    latitude = lat,
                                    longitude = lon,
                                    title = marker.businessName ?: "Local business",
                                    metaLead = marker.category ?: "Open",
                                    distanceLabel = distanceLabel(miles),
                                    distanceMiles = miles,
                                    badge =
                                        if (marker.isVerified == true) {
                                            ExploreBadge("Verified", ExploreBadgeTone.Rating)
                                        } else {
                                            null
                                        },
                                    city = marker.address,
                                    sourceId = marker.id,
                                    verified = marker.isVerified == true,
                                    openNow = true,
                                ),
                            )
                        }
                        "home" -> {
                            val locality =
                                listOfNotNull(marker.city, marker.state)
                                    .filter { it.isNotBlank() }
                                    .joinToString(", ")
                            out.add(
                                ExploreEntity(
                                    id = marker.id,
                                    kind = ExploreKind.Home,
                                    state = ExploreEntityState.Confirmed,
                                    latitude = lat,
                                    longitude = lon,
                                    title = marker.address ?: "Home",
                                    metaLead =
                                        marker.homeType
                                            ?.replace('_', ' ')
                                            ?.replaceFirstChar { it.uppercase() }
                                            ?: "Home",
                                    distanceLabel = distanceLabel(miles),
                                    distanceMiles = miles,
                                    badge = null,
                                    city = locality.ifBlank { null },
                                    stateName = marker.state,
                                    sourceId = marker.id,
                                    verified = false,
                                    openNow = true,
                                ),
                            )
                        }
                        else -> Unit
                    }
                }
                return out
            }

            /**
             * A Connections post with no place, as a row of the Pulse map's list
             * of them: no pin, so its coordinate is never read and it says
             * "No place" where a pin's row gives its distance.
             */
            fun unplacedPostEntity(marker: PostsMapMarkerDto): ExploreEntity =
                ExploreEntity(
                    id = marker.id,
                    kind = ExploreKind.Post,
                    state = ExploreEntityState.Confirmed,
                    latitude = 0.0,
                    longitude = 0.0,
                    title = marker.title ?: marker.content ?: "Post",
                    metaLead = postMetaLead(marker),
                    distanceLabel = "No place",
                    distanceMiles = 0.0,
                    badge = null,
                    sourceId = marker.id,
                    verified = false,
                    openNow = true,
                )

            /**
             * Post rail-card lead — "Question · 2h ago" style, falling back to
             * the post type when the timestamp is unusable.
             */
            private fun postMetaLead(marker: PostsMapMarkerDto): String {
                val kind =
                    if (marker.postType == "neighborhood_win") {
                        "Local win"
                    } else {
                        (marker.postType ?: "post")
                            .replace('_', ' ')
                            .replaceFirstChar { it.uppercase() }
                    }
                val createdAt = marker.createdAt ?: return kind
                val instant =
                    runCatching { java.time.Instant.parse(createdAt) }.getOrNull() ?: return kind
                val minutes = java.time.Duration.between(instant, java.time.Instant.now()).toMinutes()
                val ago =
                    when {
                        minutes < 1L -> "just now"
                        minutes < 60L -> "${minutes}m ago"
                        minutes < 60L * 24L -> "${minutes / 60L}h ago"
                        else -> "${minutes / (60L * 24L)}d ago"
                    }
                // A post its author's photo placed sits where the photo was taken.
                val photo = if (marker.locationBasis == "photo") " · Photo taken here" else ""
                return "$kind · $ago$photo"
            }

            fun distanceMiles(
                origin: UserCoordinate,
                latitude: Double,
                longitude: Double,
            ): Double {
                val earthRadiusMiles = 3958.8
                val dLat = Math.toRadians(latitude - origin.latitude)
                val dLon = Math.toRadians(longitude - origin.longitude)
                val lat1 = Math.toRadians(origin.latitude)
                val lat2 = Math.toRadians(latitude)
                val a = sin(dLat / 2).pow(2) + sin(dLon / 2).pow(2) * cos(lat1) * cos(lat2)
                return earthRadiusMiles * 2 * atan2(sqrt(a), sqrt(1 - a))
            }

            private fun coordinate(gig: GigDto): Pair<Double, Double>? {
                if (gig.latitude != null && gig.longitude != null) return gig.latitude to gig.longitude
                val approx = gig.approxLocation
                if (approx?.latitude != null && approx.longitude != null) return approx.latitude to approx.longitude
                return null
            }

            private fun coordinate(listing: ListingDto): Pair<Double, Double>? {
                if (listing.latitude != null && listing.longitude != null) return listing.latitude to listing.longitude
                val approx = listing.approxLocation
                if (approx?.latitude != null && approx.longitude != null) return approx.latitude to approx.longitude
                return null
            }

            private fun distanceLabel(miles: Double): String =
                when {
                    miles < 0.1 -> "< 0.1 mi"
                    miles < 10 -> String.format(Locale.US, "%.1f mi", miles)
                    else -> "${miles.toInt()} mi"
                }

            private fun priceLabel(price: Double?): String? {
                if (price == null || price <= 0) return null
                return if (price % 1.0 == 0.0) "$${price.toInt()}" else String.format(Locale.US, "$%.2f", price)
            }

            /** Grid-bucket clusterer — buckets of ≥2 collapse into a cluster. */
            fun cluster(
                entities: List<ExploreEntity>,
                radiusDegrees: Double,
            ): List<ExploreMarker> {
                if (radiusDegrees <= 0) return entities.map { ExploreMarker.Entity(it) }
                val buckets = linkedMapOf<String, MutableList<ExploreEntity>>()
                entities.forEach { entity ->
                    val key = bucketKey(entity.latitude, entity.longitude, radiusDegrees)
                    buckets.getOrPut(key) { mutableListOf() }.add(entity)
                }
                return buckets.entries.sortedBy { it.key }.map { (key, group) ->
                    if (group.size == 1) {
                        ExploreMarker.Entity(group[0])
                    } else {
                        val lats = group.map { it.latitude }
                        val lons = group.map { it.longitude }
                        val representative =
                            group.groupingBy { it.kind }.eachCount().maxByOrNull { it.value }?.key ?: group[0].kind
                        ExploreMarker.Cluster(
                            ExploreCluster(
                                id = key,
                                latitude = lats.average(),
                                longitude = lons.average(),
                                kind = representative,
                                count = group.size,
                                entityIds = group.map { it.id },
                                minLatitude = lats.min(),
                                maxLatitude = lats.max(),
                                minLongitude = lons.min(),
                                maxLongitude = lons.max(),
                            ),
                        )
                    }
                }
            }

            private fun bucketKey(
                latitude: Double,
                longitude: Double,
                radius: Double,
            ): String {
                val latBucket = kotlin.math.floor(latitude / radius).toInt()
                val lonBucket = kotlin.math.floor(longitude / radius).toInt()
                return "${latBucket}_$lonBucket"
            }
        }
    }
