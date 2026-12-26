package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.common.RawJson
import app.pantopus.android.data.api.models.deals.HandoverAnswer
import app.pantopus.android.data.api.models.deals.HandoverCodeAnswer
import app.pantopus.android.data.api.models.deals.LetGoBody
import app.pantopus.android.data.api.models.deals.OpenCodeBody
import app.pantopus.android.data.api.models.deals.ReportProblemBody
import app.pantopus.android.data.api.models.deals.TypedCodeBody
import retrofit2.http.Body
import retrofit2.http.POST
import retrofit2.http.Path

/**
 * Handing over a thing that is kept for a buyer (docs/product/deal-agent/09-commitment-contract.md, section 5;
 * `backend/routes/listingOffers.js`). The buyer's own confirmation is `complete`, as before. Nothing here charges a card but that
 * and the code the buyer gave.
 */
interface HandoverApi {
    @POST("api/listings/{id}/offers/{offerId}/let-go")
    suspend fun letGo(
        @Path("id") listingId: String,
        @Path("offerId") offerId: String,
        @Body body: LetGoBody,
    ): HandoverAnswer

    @POST("api/listings/{id}/offers/{offerId}/problem")
    suspend fun problem(
        @Path("id") listingId: String,
        @Path("offerId") offerId: String,
        @Body body: ReportProblemBody,
    ): HandoverAnswer

    @POST("api/listings/{id}/offers/{offerId}/code")
    suspend fun code(
        @Path("id") listingId: String,
        @Path("offerId") offerId: String,
        @Body body: OpenCodeBody,
    ): HandoverCodeAnswer

    @POST("api/listings/{id}/offers/{offerId}/code/confirm")
    suspend fun confirmCode(
        @Path("id") listingId: String,
        @Path("offerId") offerId: String,
        @Body body: TypedCodeBody,
    ): HandoverAnswer

    /** [step] is `still-have`, `handed-over` or `dont-have`. */
    @POST("api/listings/{id}/offers/{offerId}/{step}")
    suspend fun say(
        @Path("id") listingId: String,
        @Path("offerId") offerId: String,
        @Path("step") step: String,
        @Body body: RawJson = RawJson("{}"),
    ): HandoverAnswer
}
