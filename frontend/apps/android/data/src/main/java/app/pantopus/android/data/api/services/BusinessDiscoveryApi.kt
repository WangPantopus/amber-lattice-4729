package app.pantopus.android.data.api.services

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
import app.pantopus.android.data.api.models.businesses.BusinessFeatureFlagResponse
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query
import retrofit2.http.QueryMap

/**
 * Business discovery routes from `backend/routes/businessDiscovery.js`,
 * mounted at `/api/businesses` (backend `app.js:339`).
 */
interface BusinessDiscoveryApi {
    /**
     * `GET /api/businesses/search` — route
     * `backend/routes/businessDiscovery.js:436`.
     *
     * T5.4.2 — Discover businesses uses this for the chip-filtered
     * browse list. The chip-strip id is passed as a comma-separated
     * value on `categories`; when "all" is selected the param is
     * omitted entirely.
     */
    @GET("api/businesses/search")
    suspend fun search(
        @QueryMap query: Map<String, String>,
    ): BusinessDiscoverySearchResponse

    /**
     * The business map's list (CONTRACT 7): `GET /api/businesses/search` with `listings=1`, a box (`south`, `west`,
     * `north`, `east`), `groups` and `q`; the listings come under today's `results`.
     */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/businesses/search")
    suspend fun searchMap(
        @QueryMap query: Map<String, String>,
    ): BusinessMapSearchResponse

    /** Instant mixed typeahead for the business map search bar (`GET /api/businesses/suggest`). */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/businesses/suggest")
    suspend fun suggest(
        @QueryMap query: Map<String, String>,
    ): BusinessSuggestResponse

    /**
     * The business map (CONTRACT 5): `GET /api/businesses/map` (`backend/routes/businessDiscovery.js`) with the box,
     * `listings=1`, `zoom`, `groups`, `open_now`, `on_pantopus` and `verified`.
     */
    @GET("api/businesses/map")
    suspend fun map(
        @QueryMap query: Map<String, String>,
    ): BusinessMapResponse

    /** Wave D: things to buy or book nearby, nearest good match first (`backend/routes/businessItemSearch.js`). */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/businesses/items/search")
    suspend fun searchItems(
        @QueryMap query: Map<String, String>,
    ): ItemSearchResponse

    /**
     * One listing's card (CONTRACT 6): `GET /api/businesses/listings/:id`; 404 while the switch is off. Its point, when
     * it is known, finds one that comes from OpenStreetMap faster.
     */
    @GET("api/businesses/listings/{id}")
    suspend fun listing(
        @Path("id") id: String,
        @Query("lat") lat: Double? = null,
        @Query("lng") lng: Double? = null,
    ): BusinessListingResponse

    /** A person's report on a listing (CONTRACT 8): 201 made, 200 already made. Its point as for its card. */
    @POST("api/businesses/listings/{id}/reports")
    suspend fun reportListing(
        @Path("id") id: String,
        @Body body: BusinessListingReportRequest,
        @Query("lat") lat: Double? = null,
        @Query("lng") lng: Double? = null,
    )

    /** Neighbor suggestion for a missing physical storefront (business-catalog-v2 Step 6a). */
    @POST("api/businesses/listings/submissions")
    suspend fun submitMissingBusiness(
        @Body body: BusinessListingSubmissionRequest,
    ): BusinessListingSubmissionResponse

    /** `GET /api/businesses/owner-prompt`: Wave 4 sole-proprietor prompt eligibility (Step 6b). */
    @GET("api/businesses/owner-prompt")
    suspend fun ownerPrompt(): BusinessOwnerPromptResponse

    /** `GET /api/feature-flags/business_map` (`backend/routes/featureFlags.js`): anything but a clear true is off. */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/feature-flags/{flagName}")
    suspend fun flag(
        @Path("flagName") flagName: String,
    ): BusinessFeatureFlagResponse
}
