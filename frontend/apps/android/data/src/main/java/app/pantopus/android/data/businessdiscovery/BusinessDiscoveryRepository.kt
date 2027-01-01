package app.pantopus.android.data.businessdiscovery

import app.pantopus.android.data.api.models.businessdiscovery.BusinessDiscoverySearchResponse
import app.pantopus.android.data.api.models.businessdiscovery.BusinessListingReportRequest
import app.pantopus.android.data.api.models.businessdiscovery.BusinessListingResponse
import app.pantopus.android.data.api.models.businessdiscovery.BusinessListingSubmissionRequest
import app.pantopus.android.data.api.models.businessdiscovery.BusinessListingSubmissionResponse
import app.pantopus.android.data.api.models.businessdiscovery.BusinessMapResponse
import app.pantopus.android.data.api.models.businessdiscovery.BusinessMapSearchResponse
import app.pantopus.android.data.api.models.businessdiscovery.BusinessOwnerPromptResponse
import app.pantopus.android.data.api.models.businessdiscovery.BusinessSuggestResponse
import app.pantopus.android.data.api.models.businessdiscovery.ItemSearchResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.BusinessDiscoveryApi
import app.pantopus.android.data.pulse.ReinventedBox
import app.pantopus.android.data.pulse.ReinventedPoint
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.math.roundToInt

/** What the business map asks for besides the box (CONTRACT 3 and 5): the group chips and the three filter chips. */
data class BusinessMapFilters(
    val groups: Set<String> = emptySet(),
    val openNow: Boolean = false,
    val onPantopus: Boolean = false,
    val verified: Boolean = false,
) {
    val any: Boolean get() = groups.isNotEmpty() || openNow || onPantopus || verified
}

/** Wraps [BusinessDiscoveryApi] in the [NetworkResult] taxonomy. */
@Singleton
class BusinessDiscoveryRepository
    @Inject
    constructor(
        private val api: BusinessDiscoveryApi,
    ) {
        /**
         * `GET /api/businesses/search`. T5.4.2 — Discover businesses
         * passes the selected chip id as `categories` (omitted on "all").
         * [near] is for a person without a home (the server searches around a
         * home by itself). [groups] narrows the catalog's places, and the
         * businesses on Pantopus with them.
         */
        @Suppress("LongParameterList")
        suspend fun search(
            q: String? = null,
            categories: List<String>? = null,
            sort: String? = null,
            page: Int = 1,
            pageSize: Int = 20,
            radiusMiles: Double? = null,
            openNow: Boolean? = null,
            ratingMin: Double? = null,
            listings: Boolean = false,
            near: ReinventedPoint? = null,
            groups: Set<String> = emptySet(),
        ): NetworkResult<BusinessDiscoverySearchResponse> =
            safeApiCall {
                val query =
                    buildMap {
                        q?.takeIf { it.isNotBlank() }?.let { put("q", it) }
                        categories?.takeIf { it.isNotEmpty() }?.joinToString(",")?.let { put("categories", it) }
                        sort?.takeIf { it.isNotBlank() }?.let { put("sort", it) }
                        put("page", page.toString())
                        put("page_size", pageSize.toString())
                        radiusMiles?.let { put("radius_miles", it.toString()) }
                        if (openNow == true) put("open_now", "true")
                        ratingMin?.let { put("rating_min", it.toString()) }
                        if (listings) put("listings", "1")
                        near?.let {
                            put("lat", it.latitude.toString())
                            put("lon", it.longitude.toString())
                        }
                        if (groups.isNotEmpty()) put("groups", groups.joinToString(","))
                    }
                api.search(query)
            }

        /** The business map's pins, bubbles or "zoom in" for [box] at [zoom] (CONTRACT 5). */
        suspend fun map(
            box: ReinventedBox,
            zoom: Float,
            filters: BusinessMapFilters,
        ): NetworkResult<BusinessMapResponse> =
            safeApiCall {
                val query =
                    buildMap {
                        putBox(box)
                        put("listings", "1")
                        put("zoom", "%.2f".format(java.util.Locale.US, zoom))
                        putFilters(filters)
                    }
                api.map(query)
            }

        /** The list under the map (CONTRACT 7): [q] a name or a kind, or nothing for what the box holds, nearest first. */
        suspend fun searchMap(
            box: ReinventedBox,
            q: String?,
            filters: BusinessMapFilters,
            page: Int,
        ): NetworkResult<BusinessMapSearchResponse> =
            safeApiCall {
                val query =
                    buildMap {
                        // No lat/lon: with a box and no centre the route works out both from the box, so the Pantopus
                        // businesses follow the view too.
                        putBox(box)
                        put("listings", "1")
                        q?.trim()?.takeIf { it.isNotEmpty() }?.let { put("q", it) }
                        putFilters(filters)
                        // The Pantopus businesses come whole on the first page; the listings page on their own.
                        put("page", "1")
                        put("listings_page", page.toString())
                        put("page_size", PAGE_SIZE.toString())
                    }
                api.searchMap(query)
            }

        /** Instant mixed autocomplete for the business map (`GET /api/businesses/suggest`). */
        suspend fun suggest(
            q: String,
            center: ReinventedPoint?,
            box: ReinventedBox?,
            includeAddresses: Boolean = true,
            limit: Int = SUGGEST_LIMIT,
        ): NetworkResult<BusinessSuggestResponse> =
            safeApiCall {
                val query =
                    buildMap {
                        put("q", q.trim())
                        if (center != null) {
                            put("lat", center.latitude.toString())
                            put("lon", center.longitude.toString())
                        }
                        if (box != null) putBox(box)
                        if (includeAddresses) put("include_addresses", "1")
                        put("limit", limit.toString())
                    }
                api.suggest(query)
            }

        /**
         * Wave D: things to buy or book that fit [q], around the middle of [box] and about as far as it reaches. The
         * server orders them by how well they fit, what can be had now, and how near; nobody pays to be first.
         */
        suspend fun searchItems(
            q: String,
            box: ReinventedBox,
            page: Int,
        ): NetworkResult<ItemSearchResponse> =
            safeApiCall {
                val lat = (box.north + box.south) / 2
                val lon = (box.east + box.west) / 2
                val reach = (box.north - box.south) / 2 * MILES_PER_DEGREE
                api.searchItems(
                    mapOf(
                        "q" to q.trim(),
                        "lat" to lat.toString(),
                        "lon" to lon.toString(),
                        "radius_miles" to reach.roundToInt().coerceIn(LEAST_ITEM_MILES, MOST_ITEM_MILES).toString(),
                        "page" to page.toString(),
                        "page_size" to PAGE_SIZE.toString(),
                    ),
                )
            }

        /**
         * The item search's answer with a few shops near there (`shops`), for words that found little. Around [near], or the
         * person's home without it.
         */
        suspend fun shopsNear(
            q: String,
            near: ReinventedPoint?,
            radiusMiles: Double,
        ): NetworkResult<ItemSearchResponse> =
            safeApiCall {
                api.searchItems(
                    buildMap {
                        put("q", q)
                        near?.let {
                            put("lat", it.latitude.toString())
                            put("lon", it.longitude.toString())
                        }
                        put("radius_miles", radiusMiles.toString())
                        put("page_size", "1")
                        put("shops", "1")
                    },
                )
            }

        /** One listing's card (CONTRACT 6); [at] is where it stands, when known. */
        suspend fun listing(
            id: String,
            at: ReinventedPoint? = null,
        ): NetworkResult<BusinessListingResponse> = safeApiCall { api.listing(id, at?.latitude, at?.longitude) }

        /** A report on a listing (CONTRACT 8): `closed`, `wrong_place`, `not_a_business`, `duplicate`, `remove_my_listing`, `other`. */
        suspend fun report(
            id: String,
            kind: String,
            note: String?,
            at: ReinventedPoint? = null,
        ): NetworkResult<Unit> =
            safeApiCall {
                api.reportListing(
                    id,
                    BusinessListingReportRequest(kind, note?.trim()?.takeIf { it.isNotEmpty() }),
                    lat = at?.latitude,
                    lng = at?.longitude,
                )
            }

        /** Suggest a missing physical storefront for admin review (business-catalog-v2 Step 6a). */
        suspend fun submitMissingBusiness(request: BusinessListingSubmissionRequest): NetworkResult<BusinessListingSubmissionResponse> =
            safeApiCall { api.submitMissingBusiness(request) }

        /** Wave 4 sole-proprietor prompt eligibility (Step 6b). */
        suspend fun ownerPrompt(): NetworkResult<BusinessOwnerPromptResponse> = safeApiCall { api.ownerPrompt() }

        private fun MutableMap<String, String>.putBox(box: ReinventedBox) {
            put("south", box.south.toString())
            put("west", box.west.toString())
            put("north", box.north.toString())
            put("east", box.east.toString())
        }

        private fun MutableMap<String, String>.putFilters(filters: BusinessMapFilters) {
            if (filters.groups.isNotEmpty()) put("groups", filters.groups.sorted().joinToString(","))
            if (filters.openNow) put("open_now", "true")
            if (filters.onPantopus) put("on_pantopus", "true")
            if (filters.verified) put("verified", "true")
        }

        private companion object {
            const val PAGE_SIZE = 30
            const val SUGGEST_LIMIT = 8

            /** A street-level view still looks this far for an item, and a wide one no farther than the server does. */
            const val LEAST_ITEM_MILES = 10
            const val MOST_ITEM_MILES = 30
            const val MILES_PER_DEGREE = 69.0
        }
    }
