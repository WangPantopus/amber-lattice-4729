@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.common.RawJson
import app.pantopus.android.data.api.models.deals.HoldHoursSheetDto
import app.pantopus.android.data.api.models.deals.HoldPermissionResponse
import app.pantopus.android.data.api.models.deals.HoldReceiptDto
import app.pantopus.android.data.api.models.deals.HoldSheetDto
import app.pantopus.android.data.api.models.deals.HoldWordsDto
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.Path

/** One automatic hold for a buyer's search (docs/product/deal-agent/09-commitment-contract.md, section 10; `backend/routes/ai.js`). */
interface HoldsApi {
    /** `GET /api/ai/deals/:id/hold-permission`: both sheets. */
    @GET("api/ai/deals/{id}/hold-permission")
    suspend fun sheet(
        @Path("id") dealId: String,
    ): HoldSheetDto

    /** `POST …/hold-permission/preview`: the exact words of what was chosen. Nothing is allowed by it. */
    @POST("api/ai/deals/{id}/hold-permission/preview")
    suspend fun words(
        @Path("id") dealId: String,
        @Body body: RawJson,
    ): HoldWordsDto

    /** `POST …/hold-permission`: the yes, with a proof for `allow_item_hold` that is good once. */
    @POST("api/ai/deals/{id}/hold-permission")
    suspend fun allow(
        @Path("id") dealId: String,
        @Header("X-Step-Up") proof: String,
        @Body body: RawJson,
    ): HoldPermissionResponse

    /** `DELETE …/hold-permission`: taken back at once, also while the switch is off. */
    @DELETE("api/ai/deals/{id}/hold-permission")
    suspend fun takeBack(
        @Path("id") dealId: String,
    ): HoldPermissionResponse

    /** `GET …/hold-permission/hours`: the hours of the one that stands (20-hold-hours-contract.md, section 3); 404 without one. */
    @GET("api/ai/deals/{id}/hold-permission/hours")
    suspend fun hours(
        @Path("id") dealId: String,
    ): HoldHoursSheetDto

    /** `POST …/hours/preview`: the words of the permission with other hours. */
    @POST("api/ai/deals/{id}/hold-permission/hours/preview")
    suspend fun hoursWords(
        @Path("id") dealId: String,
        @Body body: RawJson,
    ): HoldWordsDto

    /** `POST …/hours`: the yes to them, proven as the first one was. */
    @POST("api/ai/deals/{id}/hold-permission/hours")
    suspend fun changeHours(
        @Path("id") dealId: String,
        @Header("X-Step-Up") proof: String,
        @Body body: RawJson,
    ): HoldPermissionResponse

    /** `GET /api/ai/hold-receipts/:offerId`: 404 for everybody but the buyer. */
    @GET("api/ai/hold-receipts/{offerId}")
    suspend fun receipt(
        @Path("offerId") offerId: String,
    ): HoldReceiptDto
}
