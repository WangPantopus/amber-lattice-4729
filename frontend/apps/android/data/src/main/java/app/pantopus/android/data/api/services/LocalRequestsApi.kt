package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.businesses.BusinessFeatureFlagResponse
import app.pantopus.android.data.api.models.businessquotes.BusinessQuotePreviewDto
import app.pantopus.android.data.api.models.businessquotes.SentBusinessQuoteDto
import app.pantopus.android.data.api.models.localrequests.LocalRequestListDto
import app.pantopus.android.data.api.models.localrequests.LocalRequestQuote
import app.pantopus.android.data.api.models.localrequests.LocalRequestQuotePreview
import app.pantopus.android.data.api.models.localrequests.LocalRequestSettingsDto
import app.pantopus.android.data.api.models.localrequests.PassLocalRequest
import app.pantopus.android.data.api.models.localrequests.PassedLocalRequest
import app.pantopus.android.data.api.models.localrequests.PauseLocalRequests
import app.pantopus.android.data.api.models.localrequests.SaveLocalRequestSettings
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path

/** A business's local requests (`backend/routes/localRequests.js`): 404 while `business_task_leads` is off for the person. */
interface LocalRequestsApi {
    /** Anything but a clear true is off. */
    @Headers("Cache-Control: no-cache, no-store")
    @GET("api/feature-flags/business_task_leads")
    suspend fun flag(): BusinessFeatureFlagResponse

    @GET("api/businesses/{businessId}/local-requests")
    suspend fun settings(
        @Path("businessId") businessId: String,
    ): LocalRequestSettingsDto

    @PUT("api/businesses/{businessId}/local-requests")
    suspend fun save(
        @Path("businessId") businessId: String,
        @Body body: SaveLocalRequestSettings,
    ): LocalRequestSettingsDto

    @POST("api/businesses/{businessId}/local-requests/pause")
    suspend fun pause(
        @Path("businessId") businessId: String,
        @Body body: PauseLocalRequests,
    ): LocalRequestSettingsDto

    @GET("api/businesses/{businessId}/local-requests/open")
    suspend fun open(
        @Path("businessId") businessId: String,
    ): LocalRequestListDto

    @POST("api/businesses/{businessId}/local-requests/{gigId}/quote/preview")
    suspend fun preview(
        @Path("businessId") businessId: String,
        @Path("gigId") gigId: String,
        @Body body: LocalRequestQuotePreview,
    ): BusinessQuotePreviewDto

    @POST("api/businesses/{businessId}/local-requests/{gigId}/quote")
    suspend fun quote(
        @Path("businessId") businessId: String,
        @Path("gigId") gigId: String,
        @Body body: LocalRequestQuote,
    ): SentBusinessQuoteDto

    @POST("api/businesses/{businessId}/local-requests/{gigId}/pass")
    suspend fun pass(
        @Path("businessId") businessId: String,
        @Path("gigId") gigId: String,
        @Body body: PassLocalRequest,
    ): PassedLocalRequest
}
