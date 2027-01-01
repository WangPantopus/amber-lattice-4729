package app.pantopus.android.data.api.models.dispatch

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// Sub-Wave 2C (Track A): "Snap & Forget" selling with a private floor, peer rentals with a deposit, lending and giving
// away, chained pickup and Demand Watch, under `/api/dispatch/goods`. Contract addendum, `ta-goods` 2C.0–2C.14 (2C.13
// and 2C.14 win where they differ). Every key is optional; what is absent is not drawn. The owner's name, the floor,
// the comps and other offers never reach a buyer; nothing is ever counted to anyone.

/** One choice the server offers (a mode, a category, a condition, a reason). */
@JsonClass(generateAdapter = true)
data class GoodsChoiceDto(
    val key: String? = null,
    val label: String? = null,
)

/** `GET /api/dispatch/goods/options`. */
@JsonClass(generateAdapter = true)
data class GoodsOptionsDto(
    val modes: List<GoodsChoiceDto>? = null,
    val categories: List<GoodsChoiceDto>? = null,
    val conditions: List<GoodsChoiceDto>? = null,
    /** The kinds of problem one can report, as keys (`not_as_described`, …). */
    @Json(name = "attention_kinds") val attentionKinds: List<String>? = null,
    @Json(name = "paid_goods") val paidGoods: Boolean? = null,
)

/** A fact the assistant may answer from ("Tire type · air-filled"). */
@JsonClass(generateAdapter = true)
data class ItemFactDto(
    val label: String? = null,
    val value: String? = null,
)

/** Local comparable prices (never a national number); the owner only. */
@JsonClass(generateAdapter = true)
data class ItemCompsDto(
    @Json(name = "low_cents") val lowCents: Int? = null,
    @Json(name = "median_cents") val medianCents: Int? = null,
    @Json(name = "high_cents") val highCents: Int? = null,
    @Json(name = "comparable_count") val comparableCount: Int? = null,
    val basis: String? = null,
)

/** What the item is. */
@JsonClass(generateAdapter = true)
data class ItemSpecsDto(
    val title: String? = null,
    val category: String? = null,
    val condition: String? = null,
    val description: String? = null,
    val brand: String? = null,
    val model: String? = null,
    val facts: List<ItemFactDto>? = null,
    val photos: List<DispatchPhotoDto>? = null,
    val comps: ItemCompsDto? = null,
)

/** A weekly pickup window on the home's clock (1 Monday … 7 Sunday). */
@JsonClass(generateAdapter = true)
data class PickupWindowDto(
    val weekday: Int? = null,
    @Json(name = "start_local") val startLocal: String? = null,
    @Json(name = "end_local") val endLocal: String? = null,
)

/** The terms: asking price, rent and deposit, days, how it's handed over. */
@JsonClass(generateAdapter = true)
data class ItemTermsDto(
    @Json(name = "ask_cents") val askCents: Int? = null,
    @Json(name = "rent_day_cents") val rentDayCents: Int? = null,
    @Json(name = "deposit_cents") val depositCents: Int? = null,
    @Json(name = "max_days") val maxDays: Int? = null,
    @Json(name = "allow_runner") val allowRunner: Boolean? = null,
    @Json(name = "access_kind") val accessKind: String? = null,
    @Json(name = "pickup_windows") val pickupWindows: List<PickupWindowDto>? = null,
    val version: Int? = null,
)

/** A person's ask for an item: becomes a Demand Watch. */
@JsonClass(generateAdapter = true)
data class ItemWantDto(
    val query: String? = null,
    val category: String? = null,
    @Json(name = "max_price_cents") val maxPriceCents: Int? = null,
    val modes: List<String>? = null,
    @Json(name = "radius_miles") val radiusMiles: Double? = null,
)

/** An item's scope: `side` `offer` (an item) or `want` (an ask). */
@JsonClass(generateAdapter = true)
data class ItemScopeDto(
    val side: String? = null,
    @Json(name = "item_specs") val itemSpecs: ItemSpecsDto? = null,
    val terms: ItemTermsDto? = null,
    @Json(name = "item_want") val itemWant: ItemWantDto? = null,
)

/** What an offer may still do. */
@JsonClass(generateAdapter = true)
data class OfferCanDto(
    val withdraw: Boolean? = null,
    val pay: Boolean? = null,
    @Json(name = "offer_again_at") val offerAgainAt: String? = null,
    val approve: Boolean? = null,
    val decline: Boolean? = null,
)

/** Who an offer is from, as the owner may know it: never a name before a booking. */
@JsonClass(generateAdapter = true)
data class OfferFromDto(
    @Json(name = "verified_resident") val verifiedResident: Boolean? = null,
    @Json(name = "distance_text") val distanceText: String? = null,
)

/** One offer: the offerer's own (with its state), or one standing offer as the owner sees it. */
@JsonClass(generateAdapter = true)
data class OfferDto(
    val id: String? = null,
    /** Offerer: waiting, approved_pay_now, yours, not_accepted, withdrawn, expired. Owner: waiting, approved_waiting_payment, accepted. */
    val state: String? = null,
    @Json(name = "state_text") val stateText: String? = null,
    @Json(name = "amount_cents") val amountCents: Int? = null,
    @Json(name = "amount_text") val amountText: String? = null,
    @Json(name = "deposit_cents") val depositCents: Int? = null,
    @Json(name = "deposit_text") val depositText: String? = null,
    val window: DispatchWindowDto? = null,
    @Json(name = "terms_digest") val termsDigest: String? = null,
    @Json(name = "pay_by") val payBy: String? = null,
    @Json(name = "made_at") val madeAt: String? = null,
    /** Under the floor: the kind sentence the buyer reads. */
    val message: String? = null,
    val from: OfferFromDto? = null,
    @Json(name = "you_get_text") val youGetText: String? = null,
    val can: OfferCanDto? = null,
)

/** A match: what a person looking for something sees of an item (no owner, no home, no point). */
@JsonClass(generateAdapter = true)
data class ItemCardDto(
    @Json(name = "dispatch_id") val dispatchId: String? = null,
    @Json(name = "route_mode") val routeMode: String? = null,
    val title: String? = null,
    val condition: String? = null,
    val photos: List<DispatchPhotoDto>? = null,
    @Json(name = "price_text") val priceText: String? = null,
    @Json(name = "deposit_text") val depositText: String? = null,
    @Json(name = "max_days") val maxDays: Int? = null,
    @Json(name = "area_label") val areaLabel: String? = null,
    @Json(name = "distance_text") val distanceText: String? = null,
)

/** Nothing matched: one calm sentence and one button (D2-INV-4), never "0 results". */
@JsonClass(generateAdapter = true)
data class WatchOfferDto(
    @Json(name = "can_watch") val canWatch: Boolean? = null,
    val sentence: String? = null,
)

/** A want's watch: off, watching, found, ended. */
@JsonClass(generateAdapter = true)
data class WatchDto(
    val state: String? = null,
    @Json(name = "expires_at") val expiresAt: String? = null,
)

/** The pickup: its window, when the address opens, whether the handoff happened. */
@JsonClass(generateAdapter = true)
data class ItemPickupDto(
    val window: DispatchWindowDto? = null,
    @Json(name = "unlocks_at") val unlocksAt: String? = null,
    @Json(name = "handoff_recorded") val handoffRecorded: Boolean? = null,
)

/** A deposit proposal: what the owner would keep, with photos. */
@JsonClass(generateAdapter = true)
data class DepositProposalDto(
    @Json(name = "kept_text") val keptText: String? = null,
    @Json(name = "back_text") val backText: String? = null,
    val notes: String? = null,
    @Json(name = "terms_digest") val termsDigest: String? = null,
    val media: List<DispatchPhotoDto>? = null,
)

@JsonClass(generateAdapter = true)
data class RentalDepositDto(
    val text: String? = null,
    val proposal: DepositProposalDto? = null,
    val declined: Boolean? = null,
)

/** A rental's or loan's state: ready, out, return_reported, returned, attention. */
@JsonClass(generateAdapter = true)
data class RentalDto(
    val state: String? = null,
    val days: Int? = null,
    @Json(name = "pickup_at") val pickupAt: String? = null,
    @Json(name = "return_due_at") val returnDueAt: String? = null,
    @Json(name = "before_photos") val beforePhotos: Boolean? = null,
    @Json(name = "after_photos") val afterPhotos: Boolean? = null,
    val deposit: RentalDepositDto? = null,
)

/** One step of the handoff record. */
@JsonClass(generateAdapter = true)
data class HandoffStepDto(
    val by: String? = null,
    val at: String? = null,
    val notes: String? = null,
    val media: List<DispatchPhotoDto>? = null,
)

@JsonClass(generateAdapter = true)
data class ItemProofDto(
    val handoff: HandoffStepDto? = null,
    val received: HandoffStepDto? = null,
    val before: HandoffStepDto? = null,
    val after: HandoffStepDto? = null,
)

/** What the approved person will be asked to hold. */
@JsonClass(generateAdapter = true)
data class ToPayDto(
    val role: String? = null,
    @Json(name = "amount_text") val amountText: String? = null,
)

@JsonClass(generateAdapter = true)
data class ItemPendingDto(
    @Json(name = "invite_id") val inviteId: String? = null,
    @Json(name = "pay_by") val payBy: String? = null,
)

@JsonClass(generateAdapter = true)
data class OtherPartyDto(
    val name: String? = null,
)

/** What this viewer may do now with an item: buttons come from these only. */
@JsonClass(generateAdapter = true)
data class ItemActionsDto(
    val publish: Boolean? = null,
    val edit: Boolean? = null,
    val unpublish: Boolean? = null,
    val offer: Boolean? = null,
    val withdraw: Boolean? = null,
    @Json(name = "approve_offer") val approveOffer: Boolean? = null,
    val pay: Boolean? = null,
    @Json(name = "handed_off") val handedOff: Boolean? = null,
    @Json(name = "picked_up") val pickedUp: Boolean? = null,
    val returned: Boolean? = null,
    @Json(name = "confirm_return") val confirmReturn: Boolean? = null,
    val refund: Boolean? = null,
    @Json(name = "ask_window") val askWindow: Boolean? = null,
    @Json(name = "answer_window") val answerWindow: Boolean? = null,
    @Json(name = "pickup_run") val pickupRun: Boolean? = null,
    val watch: Boolean? = null,
    val unwatch: Boolean? = null,
    val cancel: Boolean? = null,
    val attention: Boolean? = null,
    @Json(name = "resolve_sorted") val resolveSorted: Boolean? = null,
    @Json(name = "resolve_give_back") val resolveGiveBack: Boolean? = null,
    @Json(name = "propose_deposit") val proposeDeposit: Boolean? = null,
    @Json(name = "answer_deposit") val answerDeposit: Boolean? = null,
)

/** An item (or a want) as the server serializes it for this viewer (2C.10, 2C.13, 2C.14). */
@JsonClass(generateAdapter = true)
data class ItemDispatchDto(
    val id: String = "",
    /** `requester` (the owner), `invited` (a prospect or offerer), `released`, `fulfiller` (the accepted person). */
    @Json(name = "viewer_role") val viewerRole: String? = null,
    @Json(name = "route_mode") val routeMode: String? = null,
    @Json(name = "area_label") val areaLabel: String? = null,
    val scope: ItemScopeDto? = null,
    val status: String? = null,
    @Json(name = "status_text") val statusText: String? = null,
    /** A prospect's view: still taking offers. */
    val open: Boolean? = null,
    @Json(name = "price_text") val priceText: String? = null,
    @Json(name = "deposit_text") val depositText: String? = null,
    @Json(name = "max_days") val maxDays: Int? = null,
    @Json(name = "floor_cents") val floorCents: Int? = null,
    val offers: List<OfferDto>? = null,
    @Json(name = "my_offer") val myOffer: OfferDto? = null,
    val slots: List<DispatchWindowDto>? = null,
    @Json(name = "distance_text") val distanceText: String? = null,
    @Json(name = "pending_approval") val pendingApproval: ItemPendingDto? = null,
    @Json(name = "other_party") val otherParty: OtherPartyDto? = null,
    /** What "Call it off" does to the money, for the question before it. */
    @Json(name = "cancel_note") val cancelNote: String? = null,
    @Json(name = "scheduled_window") val scheduledWindow: DispatchWindowDto? = null,
    val pickup: ItemPickupDto? = null,
    val rental: RentalDto? = null,
    @Json(name = "completion_proof") val completionProof: ItemProofDto? = null,
    val attention: DispatchAttentionDto? = null,
    @Json(name = "terms_digest") val termsDigest: String? = null,
    val address: DispatchAddressDto? = null,
    val access: DispatchAccessDto? = null,
    val payments: List<DispatchPaymentDto>? = null,
    @Json(name = "to_pay") val toPay: List<ToPayDto>? = null,
    val watch: WatchDto? = null,
    val actions: ItemActionsDto? = null,
)

@JsonClass(generateAdapter = true)
data class ItemEnvelope(
    val dispatch: ItemDispatchDto? = null,
    val offer: OfferDto? = null,
)

@JsonClass(generateAdapter = true)
data class ItemPageDto(
    val dispatches: List<ItemDispatchDto>? = null,
    val items: List<ItemDispatchDto>? = null,
    @Json(name = "next_cursor") val nextCursor: String? = null,
)

// ─── Requests ─────────────────────────────────────────────────────

/** `POST /goods/items/draft-from-photos`: 1–3 photos and a hint; nothing is saved. */
@JsonClass(generateAdapter = true)
data class DraftFromPhotosRequest(
    @Json(name = "photo_file_ids") val photoFileIds: List<String>,
    val hint: String? = null,
    @Json(name = "home_id") val homeId: String? = null,
)

/** The suggestion: what the photos look like, local comps, and whether the model helped. */
@JsonClass(generateAdapter = true)
data class DraftFromPhotosResponse(
    val suggested: ItemSpecsDto? = null,
    val comps: ItemCompsDto? = null,
    val ai: String? = null,
)

/** Item specs as written by the owner (photos as upload ids). */
@JsonClass(generateAdapter = true)
data class ItemSpecsRequest(
    val title: String,
    val category: String?,
    val condition: String?,
    val description: String? = null,
    val brand: String? = null,
    val model: String? = null,
    @Json(name = "photo_file_ids") val photoFileIds: List<String>,
)

@JsonClass(generateAdapter = true)
data class ItemTermsRequest(
    @Json(name = "ask_cents") val askCents: Int? = null,
    @Json(name = "rent_day_cents") val rentDayCents: Int? = null,
    @Json(name = "deposit_cents") val depositCents: Int? = null,
    @Json(name = "max_days") val maxDays: Int? = null,
    @Json(name = "allow_runner") val allowRunner: Boolean? = null,
    @Json(name = "access_kind") val accessKind: String? = null,
    @Json(name = "pickup_windows") val pickupWindows: List<PickupWindowDto>? = null,
)

/** `POST /goods/items`: a draft item at the owner's home. */
@JsonClass(generateAdapter = true)
data class CreateItemRequest(
    @Json(name = "route_mode") val routeMode: String,
    @Json(name = "home_id") val homeId: String?,
    @Json(name = "item_specs") val itemSpecs: ItemSpecsRequest,
    val terms: ItemTermsRequest?,
    @Json(name = "client_request_id") val clientRequestId: String,
)

@JsonClass(generateAdapter = true)
data class PublishItemRequest(
    @Json(name = "floor_cents") val floorCents: Int? = null,
)

/** `POST /goods/wants`: the words alone are enough. */
@JsonClass(generateAdapter = true)
data class CreateWantRequest(
    val prompt: String,
    @Json(name = "home_id") val homeId: String? = null,
    @Json(name = "client_request_id") val clientRequestId: String,
)

/** Ask people who lend (a borrow want with nothing up): the prompt goes through the frozen draft and route. */
@JsonClass(generateAdapter = true)
data class AskPeopleDto(
    val prompt: String? = null,
    @Json(name = "eligible_count") val eligibleCount: Int? = null,
    @Json(name = "route_mode") val routeMode: String? = null,
)

@JsonClass(generateAdapter = true)
data class WantResponse(
    val dispatch: ItemDispatchDto? = null,
    val matches: List<ItemCardDto>? = null,
    @Json(name = "watch_offer") val watchOffer: WatchOfferDto? = null,
    @Json(name = "ask_people") val askPeople: AskPeopleDto? = null,
)

@JsonClass(generateAdapter = true)
data class WatchRequest(
    @Json(name = "max_price_cents") val maxPriceCents: Int? = null,
)

@JsonClass(generateAdapter = true)
data class ItemQuestionRequest(
    val question: String,
)

@JsonClass(generateAdapter = true)
data class ItemAnswerDto(
    val answer: String? = null,
    @Json(name = "answered_from") val answeredFrom: String? = null,
)

/** `POST /goods/:id/offers`: the amount (a sale), the window (one of `slots`), the days (rent / borrow). */
@JsonClass(generateAdapter = true)
data class MakeOfferRequest(
    @Json(name = "amount_cents") val amountCents: Int? = null,
    val window: DispatchWindowDto,
    val days: Int? = null,
    @Json(name = "client_request_id") val clientRequestId: String,
)

@JsonClass(generateAdapter = true)
data class ApproveOfferRequest(
    @Json(name = "terms_digest") val termsDigest: String,
    @Json(name = "access_kind") val accessKind: String? = null,
    @Json(name = "access_instructions") val accessInstructions: String? = null,
    @Json(name = "client_request_id") val clientRequestId: String,
)

@JsonClass(generateAdapter = true)
data class ItemPayRequest(
    @Json(name = "terms_digest") val termsDigest: String?,
)

/** `{ dispatch, pay }`: the sheet of the next hold that still wants its card, or null once every hold is up. */
@JsonClass(generateAdapter = true)
data class ItemPayResponse(
    val dispatch: ItemDispatchDto? = null,
    val pay: PaymentSheetDto? = null,
)

@JsonClass(generateAdapter = true)
data class HandoffRequest(
    val step: String,
    @Json(name = "media_file_ids") val mediaFileIds: List<String>? = null,
    val notes: String? = null,
    @Json(name = "client_request_id") val clientRequestId: String,
)

@JsonClass(generateAdapter = true)
data class ItemCancelRequest(
    val relist: Boolean? = null,
    @Json(name = "client_request_id") val clientRequestId: String,
)

@JsonClass(generateAdapter = true)
data class ItemAttentionRequest(
    val kind: String,
    val notes: String? = null,
    @Json(name = "media_file_ids") val mediaFileIds: List<String>? = null,
)

@JsonClass(generateAdapter = true)
data class ItemResolveRequest(
    val outcome: String,
)

/** The owner proposes to keep part of a deposit; the renter answers. */
@JsonClass(generateAdapter = true)
data class DepositRequest(
    @Json(name = "kept_cents") val keptCents: Int? = null,
    @Json(name = "media_file_ids") val mediaFileIds: List<String>? = null,
    val notes: String? = null,
    val accept: Boolean? = null,
    @Json(name = "terms_digest") val termsDigest: String? = null,
)

@JsonClass(generateAdapter = true)
data class PickupRunRequest(
    @Json(name = "client_request_id") val clientRequestId: String,
)

/**
 * The runner's view of a chained pickup (`GET /goods/pickup-run/:runId`): the item, when, and the porch's address and
 * note only inside the window. Never a price, an offer or anyone's name.
 */
@JsonClass(generateAdapter = true)
data class PickupRunViewDto(
    val id: String? = null,
    @Json(name = "run_id") val runId: String? = null,
    @Json(name = "area_label") val areaLabel: String? = null,
    val scope: ItemScopeDto? = null,
    val status: String? = null,
    val pickup: ItemPickupDto? = null,
    val address: DispatchAddressDto? = null,
    val access: DispatchAccessDto? = null,
    val actions: PickupRunActionsDto? = null,
)

@JsonClass(generateAdapter = true)
data class PickupRunActionsDto(
    val collected: Boolean? = null,
)

@JsonClass(generateAdapter = true)
data class PickupRunViewEnvelope(
    val pickup: PickupRunViewDto? = null,
)

@JsonClass(generateAdapter = true)
data class PickupRunResponse(
    val run: DispatchDto? = null,
    val dispatch: ItemDispatchDto? = null,
)

/** What the owner set once for everything they put up (pickup times, how it's handed over, a runner allowed). */
@JsonClass(generateAdapter = true)
data class SellingDefaultsDto(
    @Json(name = "allow_runner") val allowRunner: Boolean? = null,
    @Json(name = "access_kind") val accessKind: String? = null,
    @Json(name = "pickup_windows") val pickupWindows: List<PickupWindowDto>? = null,
)

@JsonClass(generateAdapter = true)
data class SellingDefaultsEnvelope(
    @Json(name = "selling_defaults") val sellingDefaults: SellingDefaultsDto? = null,
)

@JsonClass(generateAdapter = true)
data class SlotsDto(
    val slots: List<DispatchWindowDto>? = null,
)
