package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.businesses.BusinessEnrichPreviewRequest
import app.pantopus.android.data.api.models.businesses.BusinessEnrichPreviewResponse
import app.pantopus.android.data.api.models.businesses.BusinessFeatureFlagResponse
import app.pantopus.android.data.api.models.businesses.BusinessFilePatchRequest
import app.pantopus.android.data.api.models.businesses.BusinessFileResponse
import app.pantopus.android.data.api.models.businesses.BusinessFindResponse
import app.pantopus.android.data.api.models.businesses.BusinessFromWebsiteRequest
import app.pantopus.android.data.api.models.businesses.BusinessWebsiteCheck
import app.pantopus.android.data.api.models.businesses.ClaimConfirmRequest
import app.pantopus.android.data.api.models.businesses.ClaimDomainStartRequest
import app.pantopus.android.data.api.models.businesses.ClaimPhoneStartRequest
import app.pantopus.android.data.api.models.businesses.ClaimRecordRequest
import app.pantopus.android.data.api.models.businesses.ClaimResult
import app.pantopus.android.data.api.models.businesses.ClaimStartResponse
import app.pantopus.android.data.api.models.businesses.ClaimStatusResponse
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * Fast business onboarding: find a business in public records, business listings and the map, prove it is yours,
 * and keep its business file. Route `backend/routes/businessClaim.js` (mounted on `/api/businesses`), behind the
 * `business_claim` and `business_file` switches (404 while off). Shapes: the build contract's §5.
 */
@Suppress("TooManyFunctions") // one function per claim route
interface BusinessClaimApi {
    /** `GET /api/feature-flags/:flagName` (`backend/routes/featureFlags.js:30`): `business_claim` or `business_file`. */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/feature-flags/{flagName}")
    suspend fun flag(
        @Path("flagName") flagName: String,
    ): BusinessFeatureFlagResponse

    /** `GET /api/businesses/find`: [q] may be a name, a phone or a licence/UBI/EIN/NPI/USDOT number. */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/businesses/find")
    suspend fun find(
        @Query("q") query: String,
        @Query("lat") lat: Double? = null,
        @Query("lng") lng: Double? = null,
        @Query("state") state: String? = null,
        @Query("city") city: String? = null,
        @Query("business_id") businessId: String? = null,
    ): BusinessFindResponse

    /**
     * `GET /api/businesses/find?candidate=cat:<pantopus_id>` (the business map's CONTRACT 8): Find's own answer holding
     * exactly that candidate, or none. Opens "Is this you?" from a listing's card.
     */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/businesses/find")
    suspend fun findCandidate(
        @Query("candidate") candidate: String,
    ): BusinessFindResponse

    /**
     * `POST /api/businesses/from-website`: a business on no list, from its own website. What is listed with that website
     * comes first, the website's own result (`web:<address>`) last; a site that can't be read is refused with a sentence.
     */
    @POST("api/businesses/from-website")
    suspend fun fromWebsite(
        @Body body: BusinessFromWebsiteRequest,
    ): BusinessFindResponse

    /** `POST /api/businesses/enrich-preview`: the record, listing and website facts for a picked result. */
    @POST("api/businesses/enrich-preview")
    suspend fun enrichPreview(
        @Body body: BusinessEnrichPreviewRequest,
    ): BusinessEnrichPreviewResponse

    @POST("api/businesses/{businessId}/claim/phone/start")
    suspend fun startPhone(
        @Path("businessId") businessId: String,
        @Body body: ClaimPhoneStartRequest,
    ): ClaimStartResponse

    @POST("api/businesses/{businessId}/claim/phone/confirm")
    suspend fun confirmPhone(
        @Path("businessId") businessId: String,
        @Body body: ClaimConfirmRequest,
    ): ClaimResult

    @POST("api/businesses/{businessId}/claim/domain/start")
    suspend fun startDomain(
        @Path("businessId") businessId: String,
        @Body body: ClaimDomainStartRequest,
    ): ClaimStartResponse

    @POST("api/businesses/{businessId}/claim/domain/confirm")
    suspend fun confirmDomain(
        @Path("businessId") businessId: String,
        @Body body: ClaimConfirmRequest,
    ): ClaimResult

    @POST("api/businesses/{businessId}/claim/dns/start")
    suspend fun startDns(
        @Path("businessId") businessId: String,
        @Body body: ClaimRecordRequest,
    ): ClaimStartResponse

    @POST("api/businesses/{businessId}/claim/dns/confirm")
    suspend fun confirmDns(
        @Path("businessId") businessId: String,
        @Body body: ClaimConfirmRequest,
    ): ClaimResult

    @POST("api/businesses/{businessId}/claim/mail/start")
    suspend fun startMail(
        @Path("businessId") businessId: String,
        @Body body: ClaimRecordRequest,
    ): ClaimStartResponse

    @POST("api/businesses/{businessId}/claim/mail/confirm")
    suspend fun confirmMail(
        @Path("businessId") businessId: String,
        @Body body: ClaimConfirmRequest,
    ): ClaimResult

    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/businesses/{businessId}/claim/status")
    suspend fun claimStatus(
        @Path("businessId") businessId: String,
    ): ClaimStatusResponse

    /** `GET /api/businesses/:businessId/file` (`business_file`, `profile.edit`). */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/businesses/{businessId}/file")
    suspend fun businessFile(
        @Path("businessId") businessId: String,
    ): BusinessFileResponse

    /** `PATCH /api/businesses/:businessId/file`: confirm, fix, hide or unhide one line. */
    @PATCH("api/businesses/{businessId}/file")
    suspend fun updateBusinessFile(
        @Path("businessId") businessId: String,
        @Body body: BusinessFilePatchRequest,
    ): BusinessFileResponse

    /** `POST /api/businesses/:businessId/file/website-check`: reads the business's own website; nothing is saved. */
    @POST("api/businesses/{businessId}/file/website-check")
    suspend fun checkWebsite(
        @Path("businessId") businessId: String,
    ): BusinessWebsiteCheck
}
