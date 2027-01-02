package app.pantopus.android.data.orders

import app.pantopus.android.data.api.models.businessdiscovery.ItemElsewhereResponse
import app.pantopus.android.data.api.models.orders.AcceptOrderRequest
import app.pantopus.android.data.api.models.orders.BroughtItemsRequest
import app.pantopus.android.data.api.models.orders.BroughtItemsResponse
import app.pantopus.android.data.api.models.orders.BusinessOrderDto
import app.pantopus.android.data.api.models.orders.BusinessOrderEventDto
import app.pantopus.android.data.api.models.orders.BusinessOrderResponse
import app.pantopus.android.data.api.models.orders.BusinessOrdersResponse
import app.pantopus.android.data.api.models.orders.BuyerOrderDto
import app.pantopus.android.data.api.models.orders.CarSideWordRequest
import app.pantopus.android.data.api.models.orders.CommerceSettingsDto
import app.pantopus.android.data.api.models.orders.CounterPaymentRequest
import app.pantopus.android.data.api.models.orders.CreateOrderRequest
import app.pantopus.android.data.api.models.orders.CreateOrderResponse
import app.pantopus.android.data.api.models.orders.DeclineOrderRequest
import app.pantopus.android.data.api.models.orders.DeclineRefundAskRequest
import app.pantopus.android.data.api.models.orders.DeliveryExampleDto
import app.pantopus.android.data.api.models.orders.DeliveryHoursDto
import app.pantopus.android.data.api.models.orders.DeliverySettingsOwnerDto
import app.pantopus.android.data.api.models.orders.HandOverRequest
import app.pantopus.android.data.api.models.orders.ItemBatchRequest
import app.pantopus.android.data.api.models.orders.ItemBatchResponse
import app.pantopus.android.data.api.models.orders.ItemOptionRef
import app.pantopus.android.data.api.models.orders.ItemStockDto
import app.pantopus.android.data.api.models.orders.ItemStockRequest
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
import app.pantopus.android.data.api.models.orders.SavedCouponDto
import app.pantopus.android.data.api.models.orders.ShippedItemsResponse
import app.pantopus.android.data.api.models.orders.ShippingSettingsOwnerDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.StorefrontOrdersApi
import app.pantopus.android.data.auth.TokenStorage
import app.pantopus.android.data.realtime.SocketManager
import com.squareup.moshi.JsonAdapter
import com.squareup.moshi.Moshi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.update
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/** A buyer's order moved on (`order:status`). */
data class OrderStatusEvent(
    val orderId: String,
    val status: String,
)

/** What came of an answer about an order: the order as it stands now, also after a refusal, and why it was refused. */
data class OrderAnswer<T>(
    val order: T? = null,
    val error: NetworkError? = null,
)

/** Wave D storefront orders: the buyer's bag and orders, and the business's live queue. Nothing here logs what it carries. */
@Singleton
@Suppress("TooManyFunctions") // one function per route, and the live rooms
open class StorefrontOrdersRepository
    @Inject
    constructor(
        private val api: StorefrontOrdersApi,
        private val socket: SocketManager,
        private val cards: OrderCards,
        private val tokens: TokenStorage,
        moshi: Moshi,
    ) {
        private val eventAdapter = moshi.adapter(BusinessOrderEventDto::class.java)
        private val buyerAdapter = moshi.adapter(BuyerOrderDto::class.java)
        private val businessAdapter = moshi.adapter(BusinessOrderDto::class.java)
        private val reminderAdapter = moshi.adapter(OrderReminderAnswerDto::class.java)

        // ---- the buyer ----

        open suspend fun preview(
            businessId: String,
            body: OrderPreviewRequest,
        ): NetworkResult<OrderPreviewDto> = safeApiCall { api.preview(businessId, body) }

        /** One thing like [itemId] at one other shop near [locationId] of [businessId]; none where nothing fits. */
        open suspend fun itemElsewhere(
            businessId: String,
            itemId: String,
            locationId: String?,
        ): NetworkResult<ItemElsewhereResponse> = safeApiCall { api.itemElsewhere(businessId, itemId, locationId) }

        /** [fresh]: a window was just refused, so no copy kept on the way will do. */
        open suspend fun pickupSlots(
            businessId: String,
            fresh: Boolean = false,
            locationId: String? = null,
            prepMinutes: Int? = null,
            /** What is in the bag, where one of it is a batch. */
            items: List<String> = emptyList(),
        ): NetworkResult<PickupSlotsResponse> =
            safeApiCall {
                api.pickupSlots(
                    businessId,
                    if (fresh) "no-cache" else null,
                    locationId,
                    prepMinutes,
                    items.joinToString(",").ifEmpty { null },
                )
            }

        open suspend fun create(
            businessId: String,
            body: CreateOrderRequest,
        ): NetworkResult<CreateOrderResponse> = buyers({ listOf(it.order) }) { api.create(businessId, body) }

        /** The card sheet said yes: the server asks Stripe itself, and the order goes to the business. */
        open suspend fun confirmAuth(orderId: String): NetworkResult<BuyerOrderDto> =
            buyers({ listOf(it) }) { api.confirmAuth(orderId).order }

        open suspend fun cancel(orderId: String): NetworkResult<BuyerOrderDto> = buyers({ listOf(it) }) { api.cancel(orderId).order }

        /** A new pickup code; the one before stops working. */
        open suspend fun newPickupCode(orderId: String): NetworkResult<BuyerOrderDto> =
            buyers({ listOf(it) }) { api.newPickupCode(orderId).order }

        /** "I'm here", at the car, with what they should look for; null: not there yet. */
        open suspend fun sayHere(
            orderId: String,
            word: String?,
        ): NetworkResult<BuyerOrderDto> =
            buyers({ listOf(it) }) {
                (if (word == null) api.takeBackHere(orderId) else api.sayHere(orderId, CarSideWordRequest(word))).order
            }

        open suspend fun order(orderId: String): NetworkResult<BuyerOrderDto> = buyers({ listOf(it) }) { api.order(orderId).order }

        /** "Something was wrong" (contract 14, section 7.1). */
        open suspend fun askHelp(
            orderId: String,
            request: OrderHelpRequest,
        ): OrderAnswer<BuyerOrderDto> = buyers({ listOf(it) }) { api.askHelp(orderId, request).order }.answer(buyerAdapter)

        open suspend fun takeBackHelp(orderId: String): OrderAnswer<BuyerOrderDto> =
            buyers({ listOf(it) }) { api.takeBackHelp(orderId).order }.answer(buyerAdapter)

        /** Most refusals carry the order as it stands, so the screen can show that. */
        private fun <T> NetworkResult<T>.answer(adapter: JsonAdapter<T>): OrderAnswer<T> =
            when (this) {
                is NetworkResult.Success -> OrderAnswer(data)
                is NetworkResult.Failure -> {
                    val body =
                        when (val why = error) {
                            is NetworkError.ClientError -> why.body
                            is NetworkError.Server -> why.body
                            is NetworkError.Forbidden -> why.body
                            else -> null
                        }
                    val order =
                        runCatching {
                            JSONObject(body.orEmpty()).optJSONObject("order")?.let { adapter.fromJson(it.toString()) }
                        }
                    OrderAnswer(order.getOrNull(), error)
                }
            }

        // ---- returns ----

        open suspend fun startReturn(
            orderId: String,
            request: ReturnStartRequest,
        ): OrderAnswer<BuyerOrderDto> = buyers({ listOf(it) }) { api.startReturn(orderId, request).order }.answer(buyerAdapter)

        open suspend fun returnSent(
            orderId: String,
            request: ReturnSentRequest,
        ): OrderAnswer<BuyerOrderDto> = buyers({ listOf(it) }) { api.returnSent(orderId, request).order }.answer(buyerAdapter)

        open suspend fun keepReturn(orderId: String): OrderAnswer<BuyerOrderDto> =
            buyers({ listOf(it) }) { api.keepReturn(orderId).order }.answer(buyerAdapter)

        open suspend fun returnPhoto(orderId: String): NetworkResult<ReturnPhotoDto> = safeApiCall { api.returnPhoto(orderId) }

        open suspend fun answerReturn(
            businessId: String,
            orderId: String,
            request: ReturnAnswerRequest,
        ): OrderAnswer<BusinessOrderDto> = safeApiCall { api.answerReturn(businessId, orderId, request).order }.answer(businessAdapter)

        open suspend fun returnCameBack(
            businessId: String,
            orderId: String,
            request: ReturnCameBackRequest,
        ): OrderAnswer<BusinessOrderDto> = safeApiCall { api.returnCameBack(businessId, orderId, request).order }.answer(businessAdapter)

        /** The photo of what came back, before the refund. */
        open suspend fun sendReturnPhoto(
            businessId: String,
            orderId: String,
            returnId: String,
            jpeg: ByteArray,
        ): OrderAnswer<BusinessOrderDto> =
            safeApiCall {
                val photo = MultipartBody.Part.createFormData("photo", "photo.jpg", jpeg.toRequestBody("image/jpeg".toMediaType()))
                api.sendReturnPhoto(businessId, orderId, MultipartBody.Part.createFormData("id", returnId), photo).order
            }.answer(businessAdapter)

        open suspend fun shopReturnPhoto(
            businessId: String,
            orderId: String,
        ): NetworkResult<ReturnPhotoDto> = safeApiCall { api.shopReturnPhoto(businessId, orderId) }

        open suspend fun chooseReturnable(
            businessId: String,
            add: List<String>,
            remove: List<String>,
        ): NetworkResult<ReturnableItemsResponse> = safeApiCall { api.chooseReturnable(businessId, ReturnableItemsRequest(add, remove)) }

        /** "Remind me to order this again" (docs/product/order-again-reminder/api.md): each answer is the whole state. */
        open suspend fun reorderReminder(orderId: String): NetworkResult<OrderReminderAnswerDto> =
            safeApiCall { api.reorderReminder(orderId) }

        open suspend fun setReorderReminder(
            orderId: String,
            request: OrderReminderRequest,
        ): NetworkResult<OrderReminderAnswerDto> {
            // The version goes back as the server wrote it: every answer's `+00:00` is read as `Z` (UtcTimestampInterceptor), and
            // the server compares the text.
            val version = request.version?.let { if (it.endsWith("Z")) it.dropLast(1) + "+00:00" else it }
            return safeApiCall { api.setReorderReminder(orderId, request.copy(version = version)) }
        }

        open suspend fun skipReorderReminder(
            orderId: String,
            nextOn: String,
        ): NetworkResult<OrderReminderAnswerDto> = safeApiCall { api.skipReorderReminder(orderId, OrderReminderSkipRequest(nextOn)) }

        open suspend fun pauseReorderReminder(orderId: String): NetworkResult<OrderReminderAnswerDto> =
            safeApiCall { api.pauseReorderReminder(orderId) }

        open suspend fun resumeReorderReminder(orderId: String): NetworkResult<OrderReminderAnswerDto> =
            safeApiCall { api.resumeReorderReminder(orderId) }

        open suspend fun endReorderReminder(orderId: String): NetworkResult<OrderReminderAnswerDto> =
            safeApiCall { api.endReorderReminder(orderId) }

        open suspend fun reorderReminders(): NetworkResult<OrderReminderListDto> = safeApiCall { api.reorderReminders() }

        /** A refusal's code and, when the reminder was changed somewhere else, how it stands now. */
        open fun reminderRefusal(error: NetworkError): Pair<String?, OrderReminderAnswerDto?> {
            val body =
                when (error) {
                    is NetworkError.ClientError -> error.body
                    is NetworkError.Forbidden -> error.body
                    else -> null
                }
            val json = runCatching { JSONObject(body.orEmpty()) }.getOrNull()
            val now = runCatching { json?.optJSONObject("details")?.let { reminderAdapter.fromJson(it.toString()) } }.getOrNull()
            return json?.optString("code")?.takeIf { it.isNotBlank() } to now
        }

        /** [status]: `active` or `past`. */
        open suspend fun mine(
            status: String,
            cursor: String? = null,
        ): NetworkResult<MyOrdersResponse> =
            buyers({ if (status == "active") it.orders.orEmpty() else emptyList() }) { api.mine(status, cursor, PAGE) }

        /** What a buyer reads of their orders: each one's card on the lock screen says the same. */
        private suspend fun <T> buyers(
            orders: (T) -> List<BuyerOrderDto>,
            read: suspend () -> T,
        ): NetworkResult<T> {
            val buyer = tokens.userId()
            return safeApiCall { read() }.also { result ->
                // Not one read for someone who has signed out since.
                if (result is NetworkResult.Success && buyer != null && tokens.userId() == buyer) orders(result.data).forEach(cards::follow)
            }
        }

        /** The coupons this person saved from the business and can use in its bag; none when they can't be read. */
        open suspend fun savedCoupons(businessId: String): List<SavedCouponDto> =
            (safeApiCall { api.savedCoupons(businessId) } as? NetworkResult.Success)
                ?.data
                ?.coupons
                .orEmpty()
                .filter { it.deliveryId != null }

        /** The signed-in person's orders as they move on. */
        open val orderStatus: Flow<OrderStatusEvent> by lazy {
            socket.eventsOf("order:status").mapNotNull { json ->
                val id = json.optString("order_id").takeIf { it.isNotBlank() } ?: return@mapNotNull null
                OrderStatusEvent(id, json.optString("status"))
            }
        }

        // ---- the business ----

        /** One pickup day counted; without a day, the latest with pickups. */
        open suspend fun pickupDay(
            businessId: String,
            day: String?,
        ): NetworkResult<PickupDayCountDto> = safeApiCall { api.pickupDay(businessId, day) }

        open suspend fun queue(
            businessId: String,
            status: String,
            cursor: String? = null,
        ): NetworkResult<BusinessOrdersResponse> {
            val result = safeApiCall { api.queue(businessId, status, cursor, QUEUE_PAGE) }
            (result as? NetworkResult.Success)?.data?.let { page ->
                (page.counts?.placed ?: page.pendingOrdersCount)?.let { noteNewOrders(businessId, it) }
            }
            return result
        }

        private val _newOrders = MutableStateFlow<Map<String, Int>>(emptyMap())

        /**
         * New orders waiting, by business: the number on the Orders tab, the side menu and Today. Every read of a queue
         * keeps it, and the queue's screen as orders arrive and are answered there, so they never disagree.
         */
        open val newOrders: StateFlow<Map<String, Int>> = _newOrders.asStateFlow()

        open fun noteNewOrders(
            businessId: String,
            waiting: Int,
        ) = _newOrders.update { it + (businessId to waiting.coerceAtLeast(0)) }

        /** Signing out: the next person starts from nothing. */
        open fun clearNewOrders() {
            _newOrders.value = emptyMap()
        }

        open suspend fun businessOrder(
            businessId: String,
            orderId: String,
        ): NetworkResult<BusinessOrderResponse> = safeApiCall { api.businessOrder(businessId, orderId) }

        open suspend fun accept(
            businessId: String,
            orderId: String,
            prepMinutes: Int?,
        ): NetworkResult<BusinessOrderResponse> = safeApiCall { api.accept(businessId, orderId, AcceptOrderRequest(prepMinutes)) }

        open suspend fun setStatus(
            businessId: String,
            orderId: String,
            status: String,
        ): NetworkResult<BusinessOrderResponse> = safeApiCall { api.setStatus(businessId, orderId, OrderStatusRequest(status)) }

        /** The four digits the customer said; the server compares them and counts the tries. */
        open suspend fun handOver(
            businessId: String,
            orderId: String,
            code: String,
        ): NetworkResult<BusinessOrderResponse> = safeApiCall { api.handOver(businessId, orderId, HandOverRequest(code)) }

        /** Money taken at the counter, or taken off the order again. */
        open suspend fun counterPayment(
            businessId: String,
            orderId: String,
            paid: Boolean,
        ): NetworkResult<BusinessOrderResponse> = safeApiCall { api.counterPayment(businessId, orderId, CounterPaymentRequest(paid)) }

        open suspend fun decline(
            businessId: String,
            orderId: String,
            reason: String,
            note: String?,
            soldOutItemIds: List<String> = emptyList(),
        ): NetworkResult<BusinessOrderResponse> =
            safeApiCall {
                api.decline(businessId, orderId, DeclineOrderRequest(reason, note, soldOutItemIds.ifEmpty { null }))
            }

        open suspend fun refund(
            businessId: String,
            orderId: String,
            request: RefundOrderRequest,
        ): OrderAnswer<BusinessOrderDto> = safeApiCall { api.refund(businessId, orderId, request).order }.answer(businessAdapter)

        /** "We can't refund this", with an optional word the customer reads. The same no twice is one. */
        open suspend fun declineRefundAsk(
            businessId: String,
            orderId: String,
            note: String?,
        ): OrderAnswer<BusinessOrderDto> =
            safeApiCall { api.declineRefundAsk(businessId, orderId, DeclineRefundAskRequest(note)).order }.answer(businessAdapter)

        /** One tap for sold out, and one for back in stock; with [option], only that size or extra. */
        open suspend fun setInStock(
            businessId: String,
            itemId: String,
            inStock: Boolean,
            option: ItemOptionRef? = null,
            /** With [option]: how many of that size there are now, and how many it showed. */
            count: Int? = null,
            seen: Int? = null,
        ): NetworkResult<ItemStockDto> =
            safeApiCall {
                val body = ItemStockRequest(inStock, stockQuantity = count, option = option, seenQuantity = seen)
                api.setStock(businessId, itemId, body).item
            }

        /** How many there are, only if the count is still the number they [seen]. */
        open suspend fun keepCount(
            businessId: String,
            itemId: String,
            count: Int,
            seen: Int,
        ): NetworkResult<ItemStockDto> =
            safeApiCall { api.setStock(businessId, itemId, ItemStockRequest(count > 0, stockQuantity = count, seenQuantity = seen)).item }

        /** How an item's batch stands. */
        open suspend fun batch(
            businessId: String,
            itemId: String,
        ): NetworkResult<ItemBatchResponse> = safeApiCall { api.batch(businessId, itemId) }

        /** Offers a batch, changes it, offers it again, or only looks at one. */
        open suspend fun offerBatch(
            businessId: String,
            itemId: String,
            body: ItemBatchRequest,
        ): NetworkResult<ItemBatchResponse> = safeApiCall { api.offerBatch(businessId, itemId, body) }

        /** Stops a batch's orders; with [ordinary] the item is sold without a batch again. */
        open suspend fun stopBatch(
            businessId: String,
            itemId: String,
            ordinary: Boolean,
        ): NetworkResult<ItemBatchResponse> = safeApiCall { api.stopBatch(businessId, itemId, "1".takeIf { ordinary }) }

        /** Lets people order [itemIds]; answers how many changed, with the settings counted again. */
        open suspend fun makeOrderable(
            businessId: String,
            itemIds: List<String>,
        ): NetworkResult<MakeOrderableResponse> = safeApiCall { api.makeOrderable(businessId, MakeOrderableRequest(itemIds)) }

        open suspend fun settings(businessId: String): NetworkResult<CommerceSettingsDto> =
            safeApiCall { api.settings(businessId).commerceSettings }

        private val _savedSettings = MutableSharedFlow<Pair<String, CommerceSettingsDto>>(extraBufferCapacity = 4)

        /** By business id, as the server answered a change made on this phone: the side menu's line follows at once. */
        open val savedSettings: SharedFlow<Pair<String, CommerceSettingsDto>> = _savedSettings.asSharedFlow()

        /** A map within a change as an object of its own: put() alone writes it as text. */
        private fun asJson(value: Any?): Any =
            when (value) {
                null -> JSONObject.NULL
                is Map<*, *> -> JSONObject().also { into -> value.forEach { (key, one) -> into.put(key.toString(), asJson(one)) } }
                else -> value
            }

        /** Sends only the keys in [changes]; a null value goes as an explicit null, which clears it. */
        open suspend fun updateSettings(
            businessId: String,
            changes: Map<String, Any?>,
        ): NetworkResult<CommerceSettingsDto> {
            val result =
                safeApiCall {
                    val json = JSONObject()
                    changes.forEach { (key, value) -> json.put(key, asJson(value)) }
                    api.updateSettings(businessId, json.toString().toRequestBody(JSON)).commerceSettings
                }
            (result as? NetworkResult.Success)?.let { _savedSettings.tryEmit(businessId to it.data) }
            return result
        }

        // ---- the shop's own delivery ----

        open suspend fun deliverySettings(businessId: String): NetworkResult<DeliverySettingsOwnerDto> =
            safeApiCall { api.deliverySettings(businessId).commerceSettings }

        /** Sends only the keys in [changes], by the server's names; a null value goes as an explicit null, which is "none". */
        open suspend fun updateDeliverySettings(
            businessId: String,
            changes: Map<String, Any?>,
        ): NetworkResult<DeliverySettingsOwnerDto> =
            safeApiCall {
                val delivery = JSONObject()
                changes.forEach { (key, value) ->
                    val sent =
                        when (value) {
                            null -> JSONObject.NULL
                            is List<*> -> JSONArray(value.filterIsInstance<DeliveryHoursDto>().map(::hours))
                            else -> value
                        }
                    delivery.put(key, sent)
                }
                val body = JSONObject().put("delivery", delivery).toString().toRequestBody(JSON)
                api.updateDeliverySettings(businessId, body).commerceSettings
            }

        private fun hours(one: DeliveryHoursDto) = JSONObject().put("day", one.day).put("from", one.from).put("to", one.to)

        /** Null for [freeFromCents]: never free; for [minOrderCents]: no smallest order. */
        open suspend fun deliveryExample(
            businessId: String,
            feeCents: Int,
            freeFromCents: Int?,
            minOrderCents: Int?,
            withOffer: Boolean,
        ): NetworkResult<DeliveryExampleDto> =
            safeApiCall {
                val (line, least) = listOf(freeFromCents, minOrderCents).map { it?.toString() ?: "none" }
                api.deliveryExample(businessId, feeCents, line, least, if (withOffer) 1 else 0).example
            }

        /** The items the shop brings from now on, and those it doesn't any more; answers how many it brings then. */
        open suspend fun chooseBrought(
            businessId: String,
            add: List<String>,
            remove: List<String>,
        ): NetworkResult<BroughtItemsResponse> = safeApiCall { api.chooseBrought(businessId, BroughtItemsRequest(add, remove)) }

        // ---- shipping ----

        open suspend fun shippingSettings(businessId: String): NetworkResult<ShippingSettingsOwnerDto> =
            safeApiCall { api.shippingSettings(businessId).commerceSettings }

        /** As [updateDeliverySettings], for `shipping`: a null value goes as an explicit null, which is "never free". */
        open suspend fun updateShippingSettings(
            businessId: String,
            changes: Map<String, Any?>,
        ): NetworkResult<ShippingSettingsOwnerDto> =
            safeApiCall {
                val shipping = JSONObject()
                changes.forEach { (key, value) -> shipping.put(key, value ?: JSONObject.NULL) }
                val body = JSONObject().put("shipping", shipping).toString().toRequestBody(JSON)
                api.updateShippingSettings(businessId, body).commerceSettings
            }

        /** Null [freeFromCents]: never free. */
        open suspend fun shippingExample(
            businessId: String,
            feeCents: Int,
            freeFromCents: Int?,
            withOffer: Boolean,
        ): NetworkResult<DeliveryExampleDto> =
            safeApiCall {
                api.shippingExample(businessId, feeCents, freeFromCents?.toString() ?: "none", if (withOffer) 1 else 0).example
            }

        /** The items the shop ships from now on, and those it doesn't any more; answers how many it ships then. */
        open suspend fun chooseShipped(
            businessId: String,
            add: List<String>,
            remove: List<String>,
        ): NetworkResult<ShippedItemsResponse> = safeApiCall { api.chooseShipped(businessId, BroughtItemsRequest(add, remove)) }

        // ---- the business's live room ----

        open val connection: StateFlow<SocketManager.ConnectionState> get() = socket.connectionState

        /** Joins the business's orders room; asked again after every reconnect. True once the server lets this person in. */
        open suspend fun joinQueue(businessId: String): Boolean =
            socket.emitWithAck("business:orders:join", JSONObject().put("businessId", businessId))?.optBoolean("ok") == true

        open fun leaveQueue(businessId: String) = socket.emit("business:orders:leave", JSONObject().put("businessId", businessId))

        /** Orders arriving and changing in the rooms this phone has joined. */
        open fun queueEvents(): Flow<BusinessOrderEventDto> =
            merge(socket.eventsOf("business:order:new"), socket.eventsOf("business:order:updated"))
                .mapNotNull { json -> runCatching { eventAdapter.fromJson(json.toString()) }.getOrNull() }

        /** The businesses whose orders this person no longer handles, as the server says so to their open screens. */
        open fun queueEnded(): Flow<String> = socket.eventsOf("business:orders:ended").map { it.optString("business_id") }

        private companion object {
            const val PAGE = 20
            const val QUEUE_PAGE = 50
            val JSON = "application/json; charset=utf-8".toMediaType()
        }
    }
