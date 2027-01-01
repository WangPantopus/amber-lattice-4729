@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.common.RawJson
import app.pantopus.android.data.api.models.deals.AskSellerBody
import app.pantopus.android.data.api.models.deals.AskSellerResponse
import app.pantopus.android.data.api.models.deals.FactListDto
import app.pantopus.android.data.api.models.deals.GoalRoleDto
import app.pantopus.android.data.api.models.deals.HomeSearchDto
import app.pantopus.android.data.api.models.deals.ItemBlockDto
import app.pantopus.android.data.api.models.deals.ItemGoalDto
import app.pantopus.android.data.api.models.deals.ItemPreviewBody
import app.pantopus.android.data.api.models.deals.ItemPreviewResponse
import app.pantopus.android.data.api.models.deals.ItemQuestionsDto
import app.pantopus.android.data.api.models.deals.OfferFormDto
import app.pantopus.android.data.api.models.deals.OfferInboxDto
import app.pantopus.android.data.api.models.deals.OfferPreviewBody
import app.pantopus.android.data.api.models.deals.OfferReviewDto
import app.pantopus.android.data.api.models.deals.QuestionDoneDto
import app.pantopus.android.data.api.models.deals.ReviewItemOfferBody
import app.pantopus.android.data.api.models.deals.SendItemOfferBody
import app.pantopus.android.data.api.models.deals.ShareHomeBody
import app.pantopus.android.data.api.models.deals.ShareHomeResponse
import app.pantopus.android.data.api.models.deals.YouReceiveBody
import app.pantopus.android.data.api.models.deals.YouReceiveResponse
import app.pantopus.android.data.api.models.listing_offers.ListingOfferResponseEnvelope
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * Buying and selling an item with its facts, a day and an hour (docs/product/deal-agent/07-items-contract.md;
 * `backend/routes/listingItems.js`). Every route here answers 404 while `deal_items` is off.
 */
@Suppress("TooManyFunctions") // one function per request
interface ItemsApi {
    /** `GET /api/listings/item-facts`: what a seller of [category] can confirm, with what [text] suggests. */
    @GET("api/listings/item-facts")
    suspend fun factList(
        @Query("category") category: String,
        @Query("kind") kind: String?,
        @Query("text") text: String?,
    ): FactListDto

    /** `GET /api/listings/:id/item` */
    @GET("api/listings/{id}/item")
    suspend fun item(
        @Path("id") listingId: String,
    ): ItemBlockDto

    /** `PUT /api/listings/:id/item`: only what was changed, over the `facts_version` it was read with (409 LISTING_CHANGED). */
    @PUT("api/listings/{id}/item")
    suspend fun saveItem(
        @Path("id") listingId: String,
        @Body body: RawJson,
    ): ItemBlockDto

    /** `GET /api/listings/:id/offer-form`: what a buyer can choose. */
    @GET("api/listings/{id}/offer-form")
    suspend fun offerForm(
        @Path("id") listingId: String,
    ): OfferFormDto

    /** `POST /api/listings/:id/offer-preview`: the offer as it would read. It sends nothing. */
    @POST("api/listings/{id}/offer-preview")
    suspend fun previewOffer(
        @Path("id") listingId: String,
        @Body body: OfferPreviewBody,
    ): OfferReviewDto

    /** `POST /api/listings/:id/offers` with `terms`. */
    @POST("api/listings/{id}/offers")
    suspend fun sendOffer(
        @Path("id") listingId: String,
        @Body body: SendItemOfferBody,
    ): ListingOfferResponseEnvelope

    /** `POST /api/listings/:id/offers/:offerId/review`: after a correction. */
    @POST("api/listings/{id}/offers/{offerId}/review")
    suspend fun reviewOffer(
        @Path("id") listingId: String,
        @Path("offerId") offerId: String,
        @Body body: ReviewItemOfferBody,
    ): ListingOfferResponseEnvelope

    /** `GET /api/listings/:id/inbox`: only for its seller. */
    @GET("api/listings/{id}/inbox")
    suspend fun inbox(
        @Path("id") listingId: String,
    ): OfferInboxDto

    /** `POST /api/listings/:id/ask`: a buyer's questions, at most six at once. */
    @POST("api/listings/{id}/ask")
    suspend fun ask(
        @Path("id") listingId: String,
        @Body body: AskSellerBody,
    ): AskSellerResponse

    /** `GET /api/listings/:id/ask`: what waits for its seller. */
    @GET("api/listings/{id}/ask")
    suspend fun questions(
        @Path("id") listingId: String,
    ): ItemQuestionsDto

    /** `POST /api/listings/:id/ask/:key/answer` */
    @POST("api/listings/{id}/ask/{key}/answer")
    suspend fun answerQuestion(
        @Path("id") listingId: String,
        @Path("key") key: String,
        @Body body: RawJson,
    ): QuestionDoneDto

    /** `POST /api/listings/:id/ask/:key/skip` */
    @POST("api/listings/{id}/ask/{key}/skip")
    suspend fun skipQuestion(
        @Path("id") listingId: String,
        @Path("key") key: String,
        @Body body: RawJson = RawJson("{}"),
    ): QuestionDoneDto

    /** `POST /api/ai/deals/preview` (`backend/routes/ai.js`) for a goal about an item: the terms read back. It gives no permission. */
    @POST("api/ai/deals/preview")
    suspend fun previewGoal(
        @Body body: ItemPreviewBody,
    ): ItemPreviewResponse

    /** `GET /api/ai/deals/:id`: the same address as a task's or a search for work; [ItemGoalDto.role] says which it is. */
    @GET("api/ai/deals/{id}")
    suspend fun goal(
        @Path("id") id: String,
        /** This app draws private matches; without it the page has the public ones alone (contract 08, section 3). */
        @Query("private") withPrivate: Int = 1,
    ): ItemGoalDto

    @GET("api/ai/deals/{id}")
    suspend fun goalRole(
        @Path("id") id: String,
    ): GoalRoleDto

    /** `PUT /api/ai/deals/:id/home`: shared with their home, or theirs alone again. It works at once. */
    @PUT("api/ai/deals/{id}/home")
    suspend fun shareHome(
        @Path("id") id: String,
        @Body body: ShareHomeBody,
    ): ShareHomeResponse

    /** A search somebody at home shared, for whoever joined it. */
    @GET("api/ai/home-searches/{id}")
    suspend fun homeSearch(
        @Path("id") id: String,
    ): HomeSearchDto

    @POST("api/ai/home-searches/{id}/join")
    suspend fun joinHomeSearch(
        @Path("id") id: String,
    ): HomeSearchDto

    @DELETE("api/ai/home-searches/{id}")
    suspend fun leaveHomeSearch(
        @Path("id") id: String,
    ): Response<Unit>

    /** What amounts leave the seller, while they type. Route `backend/routes/listings.js`, `POST /you-receive`. */
    @POST("api/listings/you-receive")
    suspend fun youReceive(
        @Body body: YouReceiveBody,
    ): YouReceiveResponse
}
