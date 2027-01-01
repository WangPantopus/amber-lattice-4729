package app.pantopus.android.data.dispatch

import app.pantopus.android.data.api.models.dispatch.ApproveOfferRequest
import app.pantopus.android.data.api.models.dispatch.CreateItemRequest
import app.pantopus.android.data.api.models.dispatch.CreateWantRequest
import app.pantopus.android.data.api.models.dispatch.DepositRequest
import app.pantopus.android.data.api.models.dispatch.DispatchWindowDto
import app.pantopus.android.data.api.models.dispatch.DraftFromPhotosRequest
import app.pantopus.android.data.api.models.dispatch.DraftFromPhotosResponse
import app.pantopus.android.data.api.models.dispatch.GoodsOptionsDto
import app.pantopus.android.data.api.models.dispatch.HandoffRequest
import app.pantopus.android.data.api.models.dispatch.ItemAnswerDto
import app.pantopus.android.data.api.models.dispatch.ItemAttentionRequest
import app.pantopus.android.data.api.models.dispatch.ItemCancelRequest
import app.pantopus.android.data.api.models.dispatch.ItemDispatchDto
import app.pantopus.android.data.api.models.dispatch.ItemEnvelope
import app.pantopus.android.data.api.models.dispatch.ItemPageDto
import app.pantopus.android.data.api.models.dispatch.ItemPayRequest
import app.pantopus.android.data.api.models.dispatch.ItemPayResponse
import app.pantopus.android.data.api.models.dispatch.ItemQuestionRequest
import app.pantopus.android.data.api.models.dispatch.ItemResolveRequest
import app.pantopus.android.data.api.models.dispatch.MakeOfferRequest
import app.pantopus.android.data.api.models.dispatch.PickupRunRequest
import app.pantopus.android.data.api.models.dispatch.PickupRunResponse
import app.pantopus.android.data.api.models.dispatch.PickupRunViewDto
import app.pantopus.android.data.api.models.dispatch.PublishItemRequest
import app.pantopus.android.data.api.models.dispatch.SellingDefaultsDto
import app.pantopus.android.data.api.models.dispatch.WantResponse
import app.pantopus.android.data.api.models.dispatch.WatchRequest
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.GoodsApi
import app.pantopus.android.data.gigs.GigAdultAsk
import com.squareup.moshi.Moshi
import org.json.JSONObject
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Goods on the dispatch engine (Track A 2C, `/api/dispatch/goods`): an owner's item from 1–3 photos, its floor and
 * publish, offers and one-tap approval, the buyer's holds, the handoff and return, the deposit, the chained pickup and
 * Demand Watch. Every call answers the item as the server now serializes it for the caller.
 */
@Singleton
@Suppress("TooManyFunctions")
class GoodsRepository
    @Inject
    constructor(
        private val api: GoodsApi,
        private val moshi: Moshi,
        private val adultAsk: GigAdultAsk,
    ) {
        suspend fun options(): NetworkResult<GoodsOptionsDto> = safeApiCall { api.options() }

        suspend fun sellingDefaults(): NetworkResult<SellingDefaultsDto?> = safeApiCall { api.sellingDefaults().sellingDefaults }

        suspend fun saveSellingDefaults(defaults: SellingDefaultsDto): NetworkResult<SellingDefaultsDto?> =
            safeApiCall { api.saveSellingDefaults(defaults).sellingDefaults }

        suspend fun draftFromPhotos(request: DraftFromPhotosRequest): NetworkResult<DraftFromPhotosResponse> =
            adultAsk.asking { safeApiCall { api.draftFromPhotos(request) } }

        suspend fun createItem(request: CreateItemRequest): NetworkResult<ItemDispatchDto?> =
            adultAsk.asking { safeApiCall { api.createItem(request).dispatch } }

        suspend fun publish(
            id: String,
            floorCents: Int?,
        ): NetworkResult<ItemDispatchDto?> = adultAsk.asking { safeApiCall { api.publish(id, PublishItemRequest(floorCents)).dispatch } }

        suspend fun unpublish(id: String): NetworkResult<ItemDispatchDto?> = safeApiCall { api.unpublish(id).dispatch }

        suspend fun createWant(
            prompt: String,
            homeId: String?,
            requestId: String,
        ): NetworkResult<WantResponse> = adultAsk.asking { safeApiCall { api.createWant(CreateWantRequest(prompt, homeId, requestId)) } }

        suspend fun watch(id: String): NetworkResult<ItemDispatchDto?> =
            adultAsk.asking { safeApiCall { api.watch(id, WatchRequest()).dispatch } }

        suspend fun unwatch(id: String): NetworkResult<ItemDispatchDto?> = safeApiCall { api.unwatch(id).dispatch }

        suspend fun matches(wantId: String): NetworkResult<WantResponse> = safeApiCall { api.matches(wantId) }

        suspend fun mine(
            side: String,
            status: String? = STATUS_ACTIVE,
        ): NetworkResult<ItemPageDto> = safeApiCall { api.mine(side, status) }

        suspend fun item(id: String): NetworkResult<ItemDispatchDto?> = safeApiCall { api.item(id).dispatch }

        suspend fun slots(id: String): NetworkResult<List<DispatchWindowDto>> = safeApiCall { api.slots(id).slots.orEmpty() }

        suspend fun question(
            id: String,
            question: String,
        ): NetworkResult<ItemAnswerDto> = safeApiCall { api.question(id, ItemQuestionRequest(question)) }

        suspend fun offer(
            id: String,
            amountCents: Int?,
            window: DispatchWindowDto,
            days: Int?,
            requestId: String,
        ): NetworkResult<ItemEnvelope> =
            adultAsk.asking { safeApiCall { api.offer(id, MakeOfferRequest(amountCents, window, days, requestId)) } }

        suspend fun withdraw(id: String): NetworkResult<ItemDispatchDto?> = safeApiCall { api.withdraw(id).dispatch }

        suspend fun approveOffer(
            id: String,
            offerId: String,
            termsDigest: String,
            accessKind: String?,
            accessInstructions: String?,
        ): NetworkResult<ItemDispatchDto?> =
            safeApiCall {
                api
                    .approveOffer(
                        id,
                        offerId,
                        ApproveOfferRequest(termsDigest, accessKind, accessInstructions, UUID.randomUUID().toString()),
                    )
                    .dispatch
            }

        suspend fun declineOffer(
            id: String,
            offerId: String,
        ): NetworkResult<ItemDispatchDto?> = safeApiCall { api.declineOffer(id, offerId).dispatch }

        /** The next hold that still wants its card (`pay`), or none once every hold is up (then the item is booked). */
        suspend fun pay(
            id: String,
            termsDigest: String?,
        ): NetworkResult<ItemPayResponse> = safeApiCall { api.pay(id, ItemPayRequest(termsDigest)) }

        suspend fun payConfirm(id: String): NetworkResult<ItemDispatchDto?> = safeApiCall { api.payConfirm(id).dispatch }

        suspend fun handoff(
            id: String,
            step: String,
            mediaFileIds: List<String> = emptyList(),
            notes: String? = null,
        ): NetworkResult<ItemDispatchDto?> =
            safeApiCall {
                api.handoff(id, HandoffRequest(step, mediaFileIds.ifEmpty { null }, notes, UUID.randomUUID().toString())).dispatch
            }

        suspend fun cancel(
            id: String,
            relist: Boolean?,
        ): NetworkResult<ItemDispatchDto?> =
            safeApiCall {
                api.cancel(id, ItemCancelRequest(relist, UUID.randomUUID().toString())).dispatch
            }

        suspend fun attention(
            id: String,
            kind: String,
            notes: String?,
        ): NetworkResult<ItemDispatchDto?> = safeApiCall { api.attention(id, ItemAttentionRequest(kind, notes)).dispatch }

        suspend fun resolve(
            id: String,
            outcome: String,
        ): NetworkResult<ItemDispatchDto?> = safeApiCall { api.resolve(id, ItemResolveRequest(outcome)).dispatch }

        suspend fun refund(id: String): NetworkResult<ItemDispatchDto?> = safeApiCall { api.refund(id).dispatch }

        suspend fun deposit(
            id: String,
            request: DepositRequest,
        ): NetworkResult<ItemDispatchDto?> = safeApiCall { api.deposit(id, request).dispatch }

        /** The runner's pickup view for a run (404 when this dispatch isn't one, or isn't theirs). */
        suspend fun pickupRunView(runId: String): NetworkResult<PickupRunViewDto?> = safeApiCall { api.pickupRunView(runId).pickup }

        suspend fun collected(runId: String): NetworkResult<PickupRunViewDto?> = safeApiCall { api.collected(runId).pickup }

        suspend fun pickupRun(id: String): NetworkResult<PickupRunResponse> =
            safeApiCall { api.pickupRun(id, PickupRunRequest(UUID.randomUUID().toString())) }

        /** The item a `409` carries when it moved on under the caller. */
        fun refusedItem(error: NetworkError): ItemDispatchDto? {
            val body = (error as? NetworkError.ClientError)?.body ?: return null
            val json = runCatching { JSONObject(body).optJSONObject("dispatch") }.getOrNull() ?: return null
            return runCatching { moshi.adapter(ItemDispatchDto::class.java).fromJson(json.toString()) }.getOrNull()?.takeIf {
                it.id.isNotBlank()
            }
        }

        companion object {
            const val STATUS_ACTIVE = "active"
            const val SIDE_OFFER = "offer"
            const val SIDE_WANT = "want"
            const val SIDE_OFFERS = "offers"
            const val MODE_SALE = "item_sale"
            const val MODE_RENT = "item_rent"
            const val MODE_BORROW = "item_borrow"
            const val MODE_FREE = "item_free"
            const val STEP_HANDED_OFF = "handed_off"
            const val STEP_PICKED_UP = "picked_up"
            const val STEP_RETURNED = "returned"
            const val STEP_RETURN_CONFIRMED = "return_confirmed"
        }
    }
