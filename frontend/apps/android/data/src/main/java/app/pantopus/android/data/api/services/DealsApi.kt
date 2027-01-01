@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.ai.AIRuleChangeBody
import app.pantopus.android.data.api.models.deals.BehindItemCardDto
import app.pantopus.android.data.api.models.deals.BehindTaskCardDto
import app.pantopus.android.data.api.models.deals.BidPreviewBody
import app.pantopus.android.data.api.models.deals.BidPreviewResponse
import app.pantopus.android.data.api.models.deals.CompareBidsResponse
import app.pantopus.android.data.api.models.deals.CounterDraftResponse
import app.pantopus.android.data.api.models.deals.DealPageResponse
import app.pantopus.android.data.api.models.deals.DealPreviewBody
import app.pantopus.android.data.api.models.deals.DealPreviewResponse
import app.pantopus.android.data.api.models.deals.DealRecapResponse
import app.pantopus.android.data.api.models.deals.DealSaveBody
import app.pantopus.android.data.api.models.deals.DealSaveResponse
import app.pantopus.android.data.api.models.deals.PausePreviewResponse
import app.pantopus.android.data.api.models.deals.RequirementsBody
import app.pantopus.android.data.api.models.deals.RequirementsResponse
import app.pantopus.android.data.api.models.deals.ReservationReceiptResponse
import okhttp3.ResponseBody
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * What a job includes, Compare bids and the deal agent (docs/product/deal-agent/02-pilot-contract.md). Every route here
 * answers 404 while its switch is off (`gig_scope` for the tasks' own, `deal_agent` for the deals').
 */
@Suppress("TooManyFunctions") // One address each.
interface DealsApi {
    /** `POST /api/gigs/requirements` (`backend/routes/gigs.js`): the category's list; the rows the task's words name come back picked. */
    @POST("api/gigs/requirements")
    suspend fun requirements(
        @Body body: RequirementsBody,
    ): RequirementsResponse

    /** `POST /api/gigs/:gigId/bid-preview`: a helper's take-home estimate, theirs alone. */
    @POST("api/gigs/{gigId}/bid-preview")
    suspend fun bidPreview(
        @Path("gigId") gigId: String,
        @Body body: BidPreviewBody,
    ): BidPreviewResponse

    /** `GET /api/gigs/:gigId/compare`: only for who may manage the task. */
    @GET("api/gigs/{gigId}/compare")
    suspend fun compare(
        @Path("gigId") gigId: String,
    ): CompareBidsResponse

    /** `POST /api/gigs/:gigId/bids/:bidId/reserve/cancel`: releases what Pantopus reserved, for free. */
    @POST("api/gigs/{gigId}/bids/{bidId}/reserve/cancel")
    suspend fun release(
        @Path("gigId") gigId: String,
        @Path("bidId") bidId: String,
    ): ResponseBody

    /** `GET /api/gigs/:gigId/bids/:bidId/reservation`: its receipt, also once it is over; 404 when there never was one. */
    @GET("api/gigs/{gigId}/bids/{bidId}/reservation")
    suspend fun reservationReceipt(
        @Path("gigId") gigId: String,
        @Path("bidId") bidId: String,
    ): ReservationReceiptResponse

    /** `GET /api/gigs/:gigId/bids/:bidId/counter-draft`. Nothing is sent. */
    @GET("api/gigs/{gigId}/bids/{bidId}/counter-draft")
    suspend fun counterDraft(
        @Path("gigId") gigId: String,
        @Path("bidId") bidId: String,
    ): CounterDraftResponse

    /** `POST /api/ai/deals/preview` (`backend/routes/ai.js`): gives no permission. */
    @POST("api/ai/deals/preview")
    suspend fun preview(
        @Body body: DealPreviewBody,
    ): DealPreviewResponse

    /** `POST /api/ai/rules` with a deal's card: on, exactly as it was read. */
    @POST("api/ai/rules")
    suspend fun save(
        @Body body: DealSaveBody,
    ): DealSaveResponse

    /** `GET /api/ai/deals/:id`: its owner's page. */
    @GET("api/ai/deals/{id}")
    suspend fun page(
        @Path("id") id: String,
    ): DealPageResponse

    /** `PATCH /api/ai/rules/:id` for a deal: only ever off. Starting it again is reading it once more ([preview], [save]). */
    @PATCH("api/ai/rules/{id}")
    suspend fun change(
        @Path("id") id: String,
        @Body body: AIRuleChangeBody,
    ): DealSaveResponse

    /** `POST /api/ai/deals/:id/end`: over for good. */
    @POST("api/ai/deals/{id}/end")
    suspend fun end(
        @Path("id") id: String,
    ): DealSaveResponse

    /** `GET /api/ai/deals/recap`: a week or a month; [of] is any day in it, left out for now. */
    @GET("api/ai/deals/recap")
    suspend fun recap(
        @Query("period") period: String,
        @Query("of") of: String?,
    ): DealRecapResponse

    /** `GET /api/ai/deals/cards/:id`: what a card of the assistant's was filled with, for a task or for work. */
    @GET("api/ai/deals/cards/{id}")
    suspend fun behindTaskCard(
        @Path("id") cardId: String,
    ): BehindTaskCardDto

    /** The same address, for an item that is looked for or sold. */
    @GET("api/ai/deals/cards/{id}")
    suspend fun behindItemCard(
        @Path("id") cardId: String,
    ): BehindItemCardDto

    /** `GET /api/ai/taken-care-of/pause-preview`: what "Pause all" stops. */
    @GET("api/ai/taken-care-of/pause-preview")
    suspend fun pausePreview(
        @Query("device_time_zone") zone: String,
    ): PausePreviewResponse
}
