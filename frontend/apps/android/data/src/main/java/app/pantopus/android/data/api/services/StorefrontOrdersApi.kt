package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.businessdiscovery.ItemElsewhereResponse
import app.pantopus.android.data.api.models.orders.AcceptOrderRequest
import app.pantopus.android.data.api.models.orders.BroughtItemsRequest
import app.pantopus.android.data.api.models.orders.BroughtItemsResponse
import app.pantopus.android.data.api.models.orders.BusinessOrderResponse
import app.pantopus.android.data.api.models.orders.BusinessOrdersResponse
import app.pantopus.android.data.api.models.orders.BuyerOrderResponse
import app.pantopus.android.data.api.models.orders.CarSideWordRequest
import app.pantopus.android.data.api.models.orders.CommerceSettingsResponse
import app.pantopus.android.data.api.models.orders.CounterPaymentRequest
import app.pantopus.android.data.api.models.orders.CreateOrderRequest
import app.pantopus.android.data.api.models.orders.CreateOrderResponse
import app.pantopus.android.data.api.models.orders.DeclineOrderRequest
import app.pantopus.android.data.api.models.orders.DeclineRefundAskRequest
import app.pantopus.android.data.api.models.orders.DeliveryExampleResponse
import app.pantopus.android.data.api.models.orders.DeliverySettingsResponse
import app.pantopus.android.data.api.models.orders.HandOverRequest
import app.pantopus.android.data.api.models.orders.ItemBatchRequest
import app.pantopus.android.data.api.models.orders.ItemBatchResponse
import app.pantopus.android.data.api.models.orders.ItemStockRequest
import app.pantopus.android.data.api.models.orders.ItemStockResponse
import app.pantopus.android.data.api.models.orders.MakeOrderableRequest
import app.pantopus.android.data.api.models.orders.MakeOrderableResponse
import app.pantopus.android.data.api.models.orders.MyOrdersResponse
import app.pantopus.android.data.api.models.orders.OrderHelpRequest
import app.pantopus.android.data.api.models.orders.OrderPreviewDto
import app.pantopus.android.data.api.models.orders.OrderPreviewRequest
import app.pantopus.android.data.api.models.orders.OrderReminderAnswerDto
import app.pantopus.android.data.api.models.orders.OrderReminderListDto
import app.pantopus.android.data.api.models.orders.OrderReminderRequest
import app.pantopus.android.data.api.models.orders.OrderReminderSkipRequest
import app.pantopus.android.data.api.models.orders.OrderStatusRequest
import app.pantopus.android.data.api.models.orders.PickupDayCountDto
import app.pantopus.android.data.api.models.orders.PickupSlotsResponse
import app.pantopus.android.data.api.models.orders.RefundOrderRequest
import app.pantopus.android.data.api.models.orders.ReturnAnswerRequest
import app.pantopus.android.data.api.models.orders.ReturnCameBackRequest
import app.pantopus.android.data.api.models.orders.ReturnPhotoDto
import app.pantopus.android.data.api.models.orders.ReturnSentRequest
import app.pantopus.android.data.api.models.orders.ReturnStartRequest
import app.pantopus.android.data.api.models.orders.ReturnableItemsRequest
import app.pantopus.android.data.api.models.orders.ReturnableItemsResponse
import app.pantopus.android.data.api.models.orders.SavedCouponsResponse
import app.pantopus.android.data.api.models.orders.ShippedItemsResponse
import app.pantopus.android.data.api.models.orders.ShippingSettingsResponse
import okhttp3.MultipartBody
import okhttp3.RequestBody
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.Multipart
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Part
import retrofit2.http.Path
import retrofit2.http.Query

/** Wave D storefront orders (`backend/routes/businessOrders.js`): the buyer's bag and order, and the business's queue. */
@Suppress("TooManyFunctions")
interface StorefrontOrdersApi {
    // ---- the buyer ----

    @POST("api/businesses/{businessId}/orders/preview")
    suspend fun preview(
        @Path("businessId") businessId: String,
        @Body body: OrderPreviewRequest,
    ): OrderPreviewDto

    /** The pickup windows a customer can order for, at [locationId]; null is the store's main location. */
    @GET("api/businesses/{businessId}/pickup-slots")
    suspend fun pickupSlots(
        @Path("businessId") businessId: String,
        /** `no-cache` after a window was refused: a copy kept on the way would offer it again. */
        @Header("Cache-Control") cacheControl: String? = null,
        @Query("location_id") locationId: String? = null,
        /** What the bag takes to prepare, so no time is listed that it couldn't have. */
        @Query("prep_minutes") prepMinutes: Int? = null,
        /** What is in the bag, by comma, where one of it is a batch with a pickup window of its own. */
        @Query("items") items: String? = null,
    ): PickupSlotsResponse

    @POST("api/businesses/{businessId}/orders")
    suspend fun create(
        @Path("businessId") businessId: String,
        @Body body: CreateOrderRequest,
    ): CreateOrderResponse

    @POST("api/orders/{orderId}/confirm-auth")
    suspend fun confirmAuth(
        @Path("orderId") orderId: String,
    ): BuyerOrderResponse

    @POST("api/orders/{orderId}/cancel")
    suspend fun cancel(
        @Path("orderId") orderId: String,
    ): BuyerOrderResponse

    /** A new pickup code; the one before stops working. */
    @POST("api/orders/{orderId}/pickup-code")
    suspend fun newPickupCode(
        @Path("orderId") orderId: String,
    ): BuyerOrderResponse

    /** At the car, once the order is ready, with what the shop should look for. */
    @POST("api/orders/{orderId}/here")
    suspend fun sayHere(
        @Path("orderId") orderId: String,
        @Body body: CarSideWordRequest,
    ): BuyerOrderResponse

    /** Tapped too early. */
    @POST("api/orders/{orderId}/not-here")
    suspend fun takeBackHere(
        @Path("orderId") orderId: String,
    ): BuyerOrderResponse

    @GET("api/orders/mine")
    suspend fun mine(
        @Query("status") status: String,
        @Query("cursor") cursor: String?,
        @Query("limit") limit: Int?,
    ): MyOrdersResponse

    @GET("api/orders/{orderId}")
    suspend fun order(
        @Path("orderId") orderId: String,
    ): BuyerOrderResponse

    /** "Something was wrong": asks for the money back, or only tells the shop. The same request twice is one. */
    @POST("api/orders/{orderId}/help")
    suspend fun askHelp(
        @Path("orderId") orderId: String,
        @Body body: OrderHelpRequest,
    ): BuyerOrderResponse

    /** Takes that request back, until the shop has answered. */
    @DELETE("api/orders/{orderId}/help")
    suspend fun takeBackHelp(
        @Path("orderId") orderId: String,
    ): BuyerOrderResponse

    /** The coupons this person saved from a business and can still use (`backend/routes/savedCoupons.js`). */
    @GET("api/me/coupons")
    suspend fun savedCoupons(
        @Query("business_id") businessId: String,
        @Query("usable") usable: Int = 1,
    ): SavedCouponsResponse

    // ---- "Remind me to order this again" (docs/product/order-again-reminder/api.md) ----

    @GET("api/orders/{orderId}/reorder-reminder")
    suspend fun reorderReminder(
        @Path("orderId") orderId: String,
    ): OrderReminderAnswerDto

    /** Sets it, or changes it. The same choice sent again changes nothing. */
    @POST("api/orders/{orderId}/reorder-reminder")
    suspend fun setReorderReminder(
        @Path("orderId") orderId: String,
        @Body body: OrderReminderRequest,
    ): OrderReminderAnswerDto

    @POST("api/orders/{orderId}/reorder-reminder/skip")
    suspend fun skipReorderReminder(
        @Path("orderId") orderId: String,
        @Body body: OrderReminderSkipRequest,
    ): OrderReminderAnswerDto

    @POST("api/orders/{orderId}/reorder-reminder/pause")
    suspend fun pauseReorderReminder(
        @Path("orderId") orderId: String,
    ): OrderReminderAnswerDto

    @POST("api/orders/{orderId}/reorder-reminder/resume")
    suspend fun resumeReorderReminder(
        @Path("orderId") orderId: String,
    ): OrderReminderAnswerDto

    /** Ends it. Ending one that is over is no refusal. */
    @DELETE("api/orders/{orderId}/reorder-reminder")
    suspend fun endReorderReminder(
        @Path("orderId") orderId: String,
    ): OrderReminderAnswerDto

    @GET("api/orders/reorder-reminders")
    suspend fun reorderReminders(): OrderReminderListDto

    // ---- the business (`orders.manage`) ----

    @GET("api/businesses/{businessId}/orders")
    suspend fun queue(
        @Path("businessId") businessId: String,
        @Query("status") status: String,
        @Query("cursor") cursor: String?,
        @Query("limit") limit: Int?,
    ): BusinessOrdersResponse

    /** One pickup day counted; without a day, the latest with pickups. Route `backend/routes/businessOrders.js`. */
    @GET("api/businesses/{businessId}/pickup-day")
    suspend fun pickupDay(
        @Path("businessId") businessId: String,
        @Query("day") day: String?,
    ): PickupDayCountDto

    @GET("api/businesses/{businessId}/orders/{orderId}")
    suspend fun businessOrder(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
    ): BusinessOrderResponse

    @POST("api/businesses/{businessId}/orders/{orderId}/accept")
    suspend fun accept(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
        @Body body: AcceptOrderRequest,
    ): BusinessOrderResponse

    @POST("api/businesses/{businessId}/orders/{orderId}/status")
    suspend fun setStatus(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
        @Body body: OrderStatusRequest,
    ): BusinessOrderResponse

    /** The four digits the customer says; `409`, `422` and `429` say why not. */
    @POST("api/businesses/{businessId}/orders/{orderId}/hand-over")
    suspend fun handOver(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
        @Body body: HandOverRequest,
    ): BusinessOrderResponse

    /** The same twice is once. */
    @POST("api/businesses/{businessId}/orders/{orderId}/counter-payment")
    suspend fun counterPayment(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
        @Body body: CounterPaymentRequest,
    ): BusinessOrderResponse

    @POST("api/businesses/{businessId}/orders/{orderId}/decline")
    suspend fun decline(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
        @Body body: DeclineOrderRequest,
    ): BusinessOrderResponse

    /** `finance.manage`. */
    @POST("api/businesses/{businessId}/orders/{orderId}/refund")
    suspend fun refund(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
        @Body body: RefundOrderRequest,
    ): BusinessOrderResponse

    /** "We can't refund this", to a customer who asked for the money (`finance.manage`). */
    @POST("api/businesses/{businessId}/orders/{orderId}/refund-ask/decline")
    suspend fun declineRefundAsk(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
        @Body body: DeclineRefundAskRequest,
    ): BusinessOrderResponse

    /** `orders.manage` or `catalog.edit`: sold out, or back in stock. */
    @PATCH("api/businesses/{businessId}/catalog/items/{itemId}/stock")
    suspend fun setStock(
        @Path("businessId") businessId: String,
        @Path("itemId") itemId: String,
        @Body body: ItemStockRequest,
    ): ItemStockResponse

    /** `catalog.edit`: how an item's batch stands. */
    @GET("api/businesses/{businessId}/catalog/items/{itemId}/batch")
    suspend fun batch(
        @Path("businessId") businessId: String,
        @Path("itemId") itemId: String,
    ): ItemBatchResponse

    /** `catalog.edit`: offers a batch of an item, changes the one that is open, offers it again, or only looks at one. */
    @POST("api/businesses/{businessId}/catalog/items/{itemId}/batch")
    suspend fun offerBatch(
        @Path("businessId") businessId: String,
        @Path("itemId") itemId: String,
        @Body body: ItemBatchRequest,
    ): ItemBatchResponse

    /** `catalog.edit`: stops a batch's orders; with [ordinary] (`1`) the item is sold without a batch again. */
    @DELETE("api/businesses/{businessId}/catalog/items/{itemId}/batch")
    suspend fun stopBatch(
        @Path("businessId") businessId: String,
        @Path("itemId") itemId: String,
        @Query("ordinary") ordinary: String? = null,
    ): ItemBatchResponse

    /** `catalog.edit`: let people order these items. */
    @POST("api/businesses/{businessId}/catalog/items/orderable")
    suspend fun makeOrderable(
        @Path("businessId") businessId: String,
        @Body body: MakeOrderableRequest,
    ): MakeOrderableResponse

    /** Something like a thing that can't be ordered now, at one other shop near it (`backend/routes/businessItemSearch.js`). */
    @GET("api/businesses/{businessId}/items/{itemId}/elsewhere")
    suspend fun itemElsewhere(
        @Path("businessId") businessId: String,
        @Path("itemId") itemId: String,
        @Query("location_id") locationId: String? = null,
    ): ItemElsewhereResponse

    /** `orders.manage` or `catalog.edit`. */
    @GET("api/businesses/{businessId}/commerce-settings")
    suspend fun settings(
        @Path("businessId") businessId: String,
    ): CommerceSettingsResponse

    /** Only the keys sent change; `pause_minutes` (30, 60, `rest_of_day` or 0) pauses or resumes orders. */
    @PATCH("api/businesses/{businessId}/commerce-settings")
    suspend fun updateSettings(
        @Path("businessId") businessId: String,
        @Body body: RequestBody,
    ): CommerceSettingsResponse

    // ---- the shop's own delivery ----

    /** The ordering settings again, for their `delivery`. `orders.manage` or `catalog.edit`. */
    @GET("api/businesses/{businessId}/commerce-settings")
    suspend fun deliverySettings(
        @Path("businessId") businessId: String,
    ): DeliverySettingsResponse

    /** `{ delivery: { … } }`, only the keys that change. `catalog.manage`; what it costs, and whether it is on, `finance.manage` too. */
    @PATCH("api/businesses/{businessId}/commerce-settings")
    suspend fun updateDeliverySettings(
        @Path("businessId") businessId: String,
        @Body body: RequestBody,
    ): DeliverySettingsResponse

    /** One example order with amounts that aren't saved yet: whole cents, or `none`. Writes nothing. */
    @GET("api/businesses/{businessId}/commerce-settings/delivery-example")
    suspend fun deliveryExample(
        @Path("businessId") businessId: String,
        @Query("fee_cents") feeCents: Int,
        @Query("free_from_cents") freeFromCents: String,
        @Query("min_order_cents") minOrderCents: String,
        @Query("with_offer") withOffer: Int,
    ): DeliveryExampleResponse

    /** `catalog.edit`: which items the shop brings itself. */
    @POST("api/businesses/{businessId}/catalog/items/brought")
    suspend fun chooseBrought(
        @Path("businessId") businessId: String,
        @Body body: BroughtItemsRequest,
    ): BroughtItemsResponse

    // ---- shipping ----

    /** The ordering settings again, for their `shipping`. */
    @GET("api/businesses/{businessId}/commerce-settings")
    suspend fun shippingSettings(
        @Path("businessId") businessId: String,
    ): ShippingSettingsResponse

    /** `{ shipping: { … } }`, only the keys that change; the same rights as delivery's. */
    @PATCH("api/businesses/{businessId}/commerce-settings")
    suspend fun updateShippingSettings(
        @Path("businessId") businessId: String,
        @Body body: RequestBody,
    ): ShippingSettingsResponse

    /** As the delivery example, without a smallest order. */
    @GET("api/businesses/{businessId}/commerce-settings/shipping-example")
    suspend fun shippingExample(
        @Path("businessId") businessId: String,
        @Query("fee_cents") feeCents: Int,
        @Query("free_from_cents") freeFromCents: String,
        @Query("with_offer") withOffer: Int,
    ): DeliveryExampleResponse

    /** `catalog.edit`: which items the shop ships. */
    @POST("api/businesses/{businessId}/catalog/items/shipped")
    suspend fun chooseShipped(
        @Path("businessId") businessId: String,
        @Body body: BroughtItemsRequest,
    ): ShippedItemsResponse

    // ---- returns (`backend/routes/businessOrders.js`) ----

    /** What the customer wants to send back; every change here answers the whole order, and a refusal carries it too. */
    @POST("api/orders/{orderId}/return")
    suspend fun startReturn(
        @Path("orderId") orderId: String,
        @Body body: ReturnStartRequest,
    ): BuyerOrderResponse

    @POST("api/orders/{orderId}/return/sent")
    suspend fun returnSent(
        @Path("orderId") orderId: String,
        @Body body: ReturnSentRequest,
    ): BuyerOrderResponse

    /** "I'm keeping it". */
    @DELETE("api/orders/{orderId}/return")
    suspend fun keepReturn(
        @Path("orderId") orderId: String,
    ): BuyerOrderResponse

    @GET("api/orders/{orderId}/return/photo")
    suspend fun returnPhoto(
        @Path("orderId") orderId: String,
    ): ReturnPhotoDto

    /** `finance.manage`, as the three below. */
    @POST("api/businesses/{businessId}/orders/{orderId}/return/answer")
    suspend fun answerReturn(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
        @Body body: ReturnAnswerRequest,
    ): BusinessOrderResponse

    @POST("api/businesses/{businessId}/orders/{orderId}/return/came-back")
    suspend fun returnCameBack(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
        @Body body: ReturnCameBackRequest,
    ): BusinessOrderResponse

    /** Fields `photo` and `id`, before [returnCameBack]. */
    @Multipart
    @POST("api/businesses/{businessId}/orders/{orderId}/return/photo")
    suspend fun sendReturnPhoto(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
        @Part id: MultipartBody.Part,
        @Part photo: MultipartBody.Part,
    ): BusinessOrderResponse

    @GET("api/businesses/{businessId}/orders/{orderId}/return/photo")
    suspend fun shopReturnPhoto(
        @Path("businessId") businessId: String,
        @Path("orderId") orderId: String,
    ): ReturnPhotoDto

    /** Which items can be sent back; answers the settings as they are then. */
    @POST("api/businesses/{businessId}/catalog/items/returnable")
    suspend fun chooseReturnable(
        @Path("businessId") businessId: String,
        @Body body: ReturnableItemsRequest,
    ): ReturnableItemsResponse
}
