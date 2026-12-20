@file:Suppress("TooManyFunctions")

package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.dispatch.ApproveOfferRequest
import app.pantopus.android.data.api.models.dispatch.CreateItemRequest
import app.pantopus.android.data.api.models.dispatch.CreateWantRequest
import app.pantopus.android.data.api.models.dispatch.DepositRequest
import app.pantopus.android.data.api.models.dispatch.DraftFromPhotosRequest
import app.pantopus.android.data.api.models.dispatch.DraftFromPhotosResponse
import app.pantopus.android.data.api.models.dispatch.GoodsOptionsDto
import app.pantopus.android.data.api.models.dispatch.HandoffRequest
import app.pantopus.android.data.api.models.dispatch.ItemAnswerDto
import app.pantopus.android.data.api.models.dispatch.ItemAttentionRequest
import app.pantopus.android.data.api.models.dispatch.ItemCancelRequest
import app.pantopus.android.data.api.models.dispatch.ItemEnvelope
import app.pantopus.android.data.api.models.dispatch.ItemPageDto
import app.pantopus.android.data.api.models.dispatch.ItemPayRequest
import app.pantopus.android.data.api.models.dispatch.ItemPayResponse
import app.pantopus.android.data.api.models.dispatch.ItemQuestionRequest
import app.pantopus.android.data.api.models.dispatch.ItemResolveRequest
import app.pantopus.android.data.api.models.dispatch.MakeOfferRequest
import app.pantopus.android.data.api.models.dispatch.PickupRunRequest
import app.pantopus.android.data.api.models.dispatch.PickupRunResponse
import app.pantopus.android.data.api.models.dispatch.PickupRunViewEnvelope
import app.pantopus.android.data.api.models.dispatch.PublishItemRequest
import app.pantopus.android.data.api.models.dispatch.SellingDefaultsDto
import app.pantopus.android.data.api.models.dispatch.SellingDefaultsEnvelope
import app.pantopus.android.data.api.models.dispatch.SlotsDto
import app.pantopus.android.data.api.models.dispatch.WantResponse
import app.pantopus.android.data.api.models.dispatch.WatchRequest
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Headers
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * Goods on the dispatch engine (Track A 2C): `backend/routes/dispatchGoods.js`, mounted at `/api/dispatch/goods`
 * (contract addendum, `ta-goods` 2C.9, 2C.13, 2C.14). Every route answers 404 while the server has dispatch off for the
 * caller, and the paid steps while paid goods are off. Reads carry `Cache-Control: no-store`.
 */
interface GoodsApi {
    @Headers("Cache-Control: no-store")
    @GET("api/dispatch/goods/options")
    suspend fun options(): GoodsOptionsDto

    @Headers("Cache-Control: no-store")
    @GET("api/dispatch/goods/selling-defaults")
    suspend fun sellingDefaults(): SellingDefaultsEnvelope

    @PUT("api/dispatch/goods/selling-defaults")
    suspend fun saveSellingDefaults(
        @Body body: SellingDefaultsDto,
    ): SellingDefaultsEnvelope

    /** 1–3 photos to a suggested item (nothing saved); works with the model off. */
    @POST("api/dispatch/goods/items/draft-from-photos")
    suspend fun draftFromPhotos(
        @Body body: DraftFromPhotosRequest,
    ): DraftFromPhotosResponse

    @POST("api/dispatch/goods/items")
    suspend fun createItem(
        @Body body: CreateItemRequest,
    ): ItemEnvelope

    @POST("api/dispatch/goods/{id}/publish")
    suspend fun publish(
        @Path("id") id: String,
        @Body body: PublishItemRequest,
    ): ItemEnvelope

    @POST("api/dispatch/goods/{id}/unpublish")
    suspend fun unpublish(
        @Path("id") id: String,
    ): ItemEnvelope

    @POST("api/dispatch/goods/wants")
    suspend fun createWant(
        @Body body: CreateWantRequest,
    ): WantResponse

    @POST("api/dispatch/goods/wants/{id}/watch")
    suspend fun watch(
        @Path("id") id: String,
        @Body body: WatchRequest,
    ): ItemEnvelope

    @DELETE("api/dispatch/goods/wants/{id}/watch")
    suspend fun unwatch(
        @Path("id") id: String,
    ): ItemEnvelope

    @Headers("Cache-Control: no-store")
    @GET("api/dispatch/goods/matches")
    suspend fun matches(
        @Query("want_id") wantId: String,
    ): WantResponse

    /** `side`: `offer` (own items), `want` (watches), `offers` (items they offered on). */
    @Headers("Cache-Control: no-store")
    @GET("api/dispatch/goods/mine")
    suspend fun mine(
        @Query("side") side: String,
        @Query("status") status: String?,
        @Query("cursor") cursor: String? = null,
    ): ItemPageDto

    @Headers("Cache-Control: no-store")
    @GET("api/dispatch/goods/{id}")
    suspend fun item(
        @Path("id") id: String,
    ): ItemEnvelope

    @Headers("Cache-Control: no-store")
    @GET("api/dispatch/goods/{id}/slots")
    suspend fun slots(
        @Path("id") id: String,
    ): SlotsDto

    @POST("api/dispatch/goods/{id}/questions")
    suspend fun question(
        @Path("id") id: String,
        @Body body: ItemQuestionRequest,
    ): ItemAnswerDto

    @POST("api/dispatch/goods/{id}/offers")
    suspend fun offer(
        @Path("id") id: String,
        @Body body: MakeOfferRequest,
    ): ItemEnvelope

    @DELETE("api/dispatch/goods/{id}/offers/mine")
    suspend fun withdraw(
        @Path("id") id: String,
    ): ItemEnvelope

    @POST("api/dispatch/goods/{id}/offers/{offerId}/approve")
    suspend fun approveOffer(
        @Path("id") id: String,
        @Path("offerId") offerId: String,
        @Body body: ApproveOfferRequest,
    ): ItemEnvelope

    @POST("api/dispatch/goods/{id}/offers/{offerId}/decline")
    suspend fun declineOffer(
        @Path("id") id: String,
        @Path("offerId") offerId: String,
    ): ItemEnvelope

    @POST("api/dispatch/goods/{id}/pay")
    suspend fun pay(
        @Path("id") id: String,
        @Body body: ItemPayRequest,
    ): ItemPayResponse

    @POST("api/dispatch/goods/{id}/pay/confirm")
    suspend fun payConfirm(
        @Path("id") id: String,
    ): ItemEnvelope

    @POST("api/dispatch/goods/{id}/handoff")
    suspend fun handoff(
        @Path("id") id: String,
        @Body body: HandoffRequest,
    ): ItemEnvelope

    @POST("api/dispatch/goods/{id}/cancel")
    suspend fun cancel(
        @Path("id") id: String,
        @Body body: ItemCancelRequest,
    ): ItemEnvelope

    @POST("api/dispatch/goods/{id}/attention")
    suspend fun attention(
        @Path("id") id: String,
        @Body body: ItemAttentionRequest,
    ): ItemEnvelope

    @POST("api/dispatch/goods/{id}/resolve")
    suspend fun resolve(
        @Path("id") id: String,
        @Body body: ItemResolveRequest,
    ): ItemEnvelope

    @POST("api/dispatch/goods/{id}/refund")
    suspend fun refund(
        @Path("id") id: String,
    ): ItemEnvelope

    @POST("api/dispatch/goods/{id}/deposit")
    suspend fun deposit(
        @Path("id") id: String,
        @Body body: DepositRequest,
    ): ItemEnvelope

    /** The runner's pickup: where and when to collect (inside the window), and "Collected". */
    @Headers("Cache-Control: no-store")
    @GET("api/dispatch/goods/pickup-run/{runId}")
    suspend fun pickupRunView(
        @Path("runId") runId: String,
    ): PickupRunViewEnvelope

    @POST("api/dispatch/goods/pickup-run/{runId}/collected")
    suspend fun collected(
        @Path("runId") runId: String,
    ): PickupRunViewEnvelope

    @POST("api/dispatch/goods/{id}/pickup-run")
    suspend fun pickupRun(
        @Path("id") id: String,
        @Body body: PickupRunRequest,
    ): PickupRunResponse
}
