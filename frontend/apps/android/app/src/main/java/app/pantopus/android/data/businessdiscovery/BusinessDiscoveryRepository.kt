package app.pantopus.android.data.businessdiscovery

import app.pantopus.android.data.api.models.businessdiscovery.BusinessDiscoverySearchResponse
import app.pantopus.android.data.api.models.businessdiscovery.BusinessListingReportRequest
import app.pantopus.android.data.api.models.businessdiscovery.BusinessListingResponse
import app.pantopus.android.data.api.models.businessdiscovery.BusinessMapResponse
import app.pantopus.android.data.api.models.businessdiscovery.BusinessMapSearchResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.BusinessDiscoveryApi
import app.pantopus.android.data.pulse.ReinventedBox
import javax.inject.Inject
import javax.inject.Singleton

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

        /** One listing's card (CONTRACT 6). */
        suspend fun listing(id: String): NetworkResult<BusinessListingResponse> = safeApiCall { api.listing(id) }

        /** A report on a listing (CONTRACT 8): `closed`, `wrong_place`, `not_a_business`, `duplicate`, `remove_my_listing`, `other`. */
        suspend fun report(
            id: String,
            kind: String,
            note: String?,
        ): NetworkResult<Unit> =
            safeApiCall {
                api.reportListing(
                    id,
                    BusinessListingReportRequest(kind, note?.trim()?.takeIf { it.isNotEmpty() }),
                )
            }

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
        }
    }
