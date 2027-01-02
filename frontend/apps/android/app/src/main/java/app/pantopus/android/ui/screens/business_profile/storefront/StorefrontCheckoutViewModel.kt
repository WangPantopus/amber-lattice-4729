@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.business_profile.storefront

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.orders.BuyerOrderDto
import app.pantopus.android.data.api.models.orders.CreateOrderRequest
import app.pantopus.android.data.api.models.orders.OrderLineRequest
import app.pantopus.android.data.api.models.orders.OrderPaymentMode
import app.pantopus.android.data.api.models.orders.OrderPaymentModesDto
import app.pantopus.android.data.api.models.orders.OrderPaymentSheetDto
import app.pantopus.android.data.api.models.orders.OrderPreviewDto
import app.pantopus.android.data.api.models.orders.OrderPreviewRequest
import app.pantopus.android.data.api.models.orders.OrderStatus
import app.pantopus.android.data.api.models.orders.OrderWarningDto
import app.pantopus.android.data.api.models.orders.PickupSlotDto
import app.pantopus.android.data.api.models.orders.SavedCouponDto
import app.pantopus.android.data.api.models.orders.StorefrontCommerceDto
import app.pantopus.android.data.api.models.rewards.GiftCardDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.homes.HomesRepository
import app.pantopus.android.data.orders.BagLine
import app.pantopus.android.data.orders.ChooseAgain
import app.pantopus.android.data.orders.CommerceCode
import app.pantopus.android.data.orders.SoldOutLine
import app.pantopus.android.data.orders.StorefrontBag
import app.pantopus.android.data.orders.StorefrontBagStore
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.data.orders.capWords
import app.pantopus.android.data.orders.closedWords
import app.pantopus.android.data.orders.commerceInstant
import app.pantopus.android.data.orders.commerceProblem
import app.pantopus.android.data.orders.commerceWords
import app.pantopus.android.data.orders.forLine
import app.pantopus.android.data.orders.soldOutLines
import app.pantopus.android.data.paylinks.PendingCheckout
import app.pantopus.android.data.paylinks.PendingCheckoutStore
import app.pantopus.android.data.rewards.Offered
import app.pantopus.android.data.rewards.RewardsRepository
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.orders.Became
import app.pantopus.android.ui.screens.orders.became
import app.pantopus.android.ui.screens.settings.payments.CheckoutOutcome
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject
import kotlin.math.roundToInt

/** What the person adds for the team; only with a card. */
sealed interface TipChoice {
    data object None : TipChoice

    data class Share(val percent: Int) : TipChoice

    data class Custom(val text: String) : TipChoice
}

data class StorefrontCheckoutUi(
    val bag: StorefrontBag = StorefrontBag(),
    /** Where this business's orders are picked up, and what isn't sold at all of them. */
    val places: StorefrontPlaces = StorefrontPlaces(),
    val businessName: String = "",
    /** The server's totals for the bag as it is; the last ones stay while new ones are on their way. */
    val preview: OrderPreviewDto? = null,
    val pricing: Boolean = false,
    val payMode: String = OrderPaymentMode.PREPAID,
    val tip: TipChoice = TipChoice.None,
    val coupons: List<SavedCouponDto> = emptyList(),
    /** What stands in the way of this order, in the registry's words. */
    val warning: String? = null,
    val warningCode: String? = null,
    /** Pricing failed: nothing can be ordered until it is asked again. */
    val failed: String? = null,
    /** With [failed]: the line whose options aren't what they were. */
    val chooseAgain: ChooseAgain? = null,
    val soldOut: List<SoldOutLine> = emptyList(),
    /** A quiet line: a price changed, a card wasn't charged. */
    val notice: String? = null,
    val placing: Boolean = false,
    /** The card went through, or may have, and the server hasn't said so: nothing is ordered twice meanwhile. */
    val unheard: Boolean = false,
    /** The card sheet to bring up; it waits here until the screen has shown it. */
    val sheet: OrderPaymentSheetDto? = null,
    /** Now or for later, where the store offers both. */
    val pickup: PickupTimeUi = PickupTimeUi(),
    /** The person's gift cards for this store; null while gift cards are off for them, which draws nothing. */
    val giftCards: List<GiftCardDto>? = null,
    /** A gift card's code, typed for this order only: in memory, never saved. */
    val giftCode: String? = null,
    /** Whether the shop brings orders out to the car (StorefrontCarSide.kt). */
    val car: CarSideUi = CarSideUi(),
    /** Brought instead of picked up, where the shop does that (BagDelivery.kt). */
    val delivery: BagDeliveryUi = BagDeliveryUi(),
) {
    /** When it is picked up; nothing of it while the bag is brought. What was chosen stands meanwhile. */
    val time: PickupTimeUi get() = if (delivery.isOn) NO_PICKUP else pickup

    /** A bag that is brought is paid by card; how they would pay at pickup stands meanwhile. */
    val mode: String get() = if (delivery.isOn) OrderPaymentMode.PREPAID else payMode

    /** The time the order is sent with, picked up or brought: its start and its end. A shipped one has none. */
    val sentFor: Pair<String?, String?>
        get() =
            when {
                delivery.isShipped -> null to null
                delivery.isOn -> delivery.time?.startAt to delivery.time?.endAt
                else -> pickup.chosen?.startAt to pickup.chosen?.endAt
            }

    /** Where this bag is picked up. */
    val place: StorefrontPlace? get() = places.placeFor(bag)

    /**
     * Sent only for a business with several; otherwise the server uses its one. A single one that isn't the main location is named too: the
     * server would take that, somebody's home for one, and the bag shows the other.
     */
    val placeId: String? get() = place?.takeIf { places.places.size > 1 || !it.isMain }?.id

    /** What is in the bag and isn't sold there: said on its line, and left out of the price. */
    val notHere: List<BagLine> get() = bag.lines.filterNot { places.isSold(it.itemId, place) }
    val here: List<BagLine> get() = bag.lines.filter { places.isSold(it.itemId, place) }

    /** Something in it can still be ordered. */
    val hasSomething: Boolean get() = here.any { line -> soldOut.forLine(line)?.let { (it.available ?: 0) > 0 } != false }

    val modes get() = preview?.paymentModesAvailable
    val takesCards: Boolean get() = modes?.prepaid == true
    val takesPickupPay: Boolean get() = modes?.payAtPickup == true
    val isPrepaid: Boolean get() = mode == OrderPaymentMode.PREPAID

    /** Why this person, or this bag, can't pay at the counter; null when it can. */
    val pickupRefusal: String?
        get() {
            val modes = modes ?: return null
            if (!modes.payAtPickup || modes.payAtPickupEligible != false) return null
            val code =
                when (modes.payAtPickupIneligibleReason) {
                    "guest_sign_in_required" -> CommerceCode.GUEST_REFUSED
                    "verification_required" -> CommerceCode.VERIFICATION_REQUIRED
                    "over_cap" -> CommerceCode.CAP_EXCEEDED
                    "open_order_limit" -> CommerceCode.LIMIT_REACHED
                    "prepaid_required" -> CommerceCode.PICKUP_RESTRICTED
                    else -> return "This store isn't taking pay at pickup right now."
                }
            if (code == CommerceCode.VERIFICATION_REQUIRED && VERIFY_PHONE in verifyWith) {
                return "To pay at pickup, verify your phone or your home first." + if (takesCards) " You can also pay by card." else ""
            }
            val cap = mapOf("cap_text" to modes.payAtPickupCapText)
            return if (takesCards) commerceWords(code, cap, "") else pickupOnlyWords(code, capWords(modes.payAtPickupCapText))
        }

    /** The ways into paying at pickup, best first: only a home from a server that doesn't say. */
    val verifyWith: List<String> get() = modes?.verifyWith?.filter { it == VERIFY_PHONE || it == VERIFY_HOME }.orEmpty()

    /** [notice], unless the sheet already says it where it belongs. */
    val noticeToShow: String?
        get() = notice?.takeIf { it != warning && (isPrepaid || pickupRefusal == null) }

    val needsVerifying: Boolean
        get() = modes?.payAtPickupIneligibleReason == "verification_required" || warningCode == CommerceCode.VERIFICATION_REQUIRED

    /** Beside a coupon, a reward or a gift card the server hasn't answered for; [failed] says why, lower down. */
    val unanswered: String get() = if (failed == null) "Checking…" else "Not applied yet"

    /** What the buyer's card pays: the total, less a gift card. */
    val dueText: String? get() = preview?.amountDueText?.takeIf { preview.giftCard?.applied == true } ?: preview?.totalText

    /** A gift card, or a reward, covers all of it: no card is asked for. */
    val nothingDue: Boolean get() = isPrepaid && preview?.amountDueCents == 0

    val tipWrong: Boolean
        get() =
            isPrepaid && !delivery.isShipped && tip is TipChoice.Custom && tip.text.isNotBlank() &&
                MoneyText.centsFromDollars(tip.text) == null

    /** What a card would be asked for now. */
    val dueCents: Int? get() = preview?.let { it.amountDueCents ?: it.totalCents }

    /**
     * The coupon they counted on doesn't come off: the total without it needs a yes first. The yes is for just what was on screen
     * ([asked]), and stands when the bag is opened again.
     */
    val couponOut: Boolean
        get() =
            isPrepaid && !pricing && preview != null && bag.expectsLess && preview.coupon?.applied != true && bag.agreedTo != asked &&
                // A total without its tax isn't one to say yes to.
                preview.fulfillment?.taxKnown != false

    /** What a yes is for: what a card and a gift card pay, and where and when it is picked up. Another coupon takes it back by itself. */
    val asked: String
        get() =
            listOf(
                dueCents,
                preview?.totalCents,
                preview?.giftCard?.appliedCents,
                placeId,
                // Which home it is, only by its number: this is kept with the bag.
                when {
                    delivery.isShipped -> "shipping ${delivery.version}"
                    delivery.isOn -> sentFor.first?.let { "delivery ${delivery.version} $it" }
                    else -> sentFor.first
                },
                sentFor.second,
            ).joinToString("|")

    val canPlace: Boolean
        get() =
            !couponOut && !carGone &&
                preview != null && !pricing && !placing && !unheard && failed == null && warning == null && !bag.isEmpty && !tipWrong &&
                !time.owesTime && !time.dropped && !time.apart && notHere.isEmpty() && delivery.isReady(preview) &&
                (if (isPrepaid) takesCards else takesPickupPay && pickupRefusal == null)
}

private val NO_PICKUP = PickupTimeUi()

/** The business has the order: nothing of its bag is left here. */
private fun StorefrontCheckoutUi.emptied(): StorefrontCheckoutUi =
    copy(bag = StorefrontBag(), preview = null, pickup = PickupTimeUi(), giftCode = null, delivery = BagDeliveryUi())

private fun linesOf(lines: List<BagLine>): List<OrderLineRequest> =
    lines.map { OrderLineRequest(it.itemId, it.quantity, it.optionIds, it.note) }

/** What is ordered with [requestId]: the bag at the price that is on screen. */
private fun StorefrontCheckoutUi.orderAs(
    requestId: String,
    preview: OrderPreviewDto,
): CreateOrderRequest =
    CreateOrderRequest(
        clientRequestId = requestId,
        expectedTotalCents = preview.totalCents,
        customerNote = bag.note.trim().ifEmpty { null },
        locationId = placeId,
        fulfillmentMode = fulfillmentMode,
        paymentMode = mode,
        items = linesOf(here),
        tipCents = preview.tipCents,
        // One that comes off nothing stays behind: the total on the button never had it.
        couponCode = bag.couponCode?.takeIf { preview.coupon?.applied == true },
        offerDeliveryId = bag.offerDeliveryId?.takeIf { preview.coupon?.applied == true },
        wayIn = bag.wayIn,
        originMarks = bag.originMarks,
        scheduledForAt = sentFor.first,
        pickupWindowEndAt = sentFor.second,
        applyLoyaltyReward = true.takeIf { preview.loyalty?.applied == true },
        giftCardId = bag.giftCardId?.takeIf { preview.giftCard?.applied == true },
        giftCardCode = giftCode?.takeIf { bag.giftCardId == null && preview.giftCard?.applied == true },
        expectedAmountDueCents = preview.amountDueCents?.takeIf { preview.giftCard?.applied == true },
        address = delivery.address.takeIf { delivery.isOn },
    )

/** The bag as it is now, to be priced with [tipCents]. */
private fun StorefrontCheckoutUi.previewWith(tipCents: Int): OrderPreviewRequest =
    OrderPreviewRequest(
        locationId = placeId,
        fulfillmentMode = fulfillmentMode,
        paymentMode = mode,
        items = linesOf(here),
        tipCents = tipCents,
        couponCode = bag.couponCode,
        offerDeliveryId = bag.offerDeliveryId,
        wayIn = bag.wayIn,
        scheduledForAt = sentFor.first,
        pickupWindowEndAt = sentFor.second,
        applyLoyaltyReward = true.takeIf { bag.useReward },
        giftCardId = bag.giftCardId,
        giftCardCode = giftCode.takeIf { bag.giftCardId == null },
        // Never with only a part of it: the price was for all of it, picked up.
        seenTotalCents = bag.seenCents?.takeIf { bag.wayIn == StorefrontBag.SUGGESTED && notHere.isEmpty() && !delivery.isOn },
        address = delivery.address.takeIf { delivery.isOn },
    )

// Nobody hands a parcel over: no tip is asked for one.
private fun StorefrontCheckoutUi.tipFor(preview: OrderPreviewDto?): Int {
    if (!isPrepaid || delivery.isShipped) return 0
    return when (tip) {
        TipChoice.None -> 0
        is TipChoice.Share -> {
            val base = (preview?.let { it.subtotalCents - it.discountCents } ?: bag.subtotalCents).coerceAtLeast(0)
            (base * tip.percent / PERCENT).roundToInt()
        }
        is TipChoice.Custom -> MoneyText.centsFromDollars(tip.text) ?: 0
    }
}

private const val PERCENT = 100.0

/** As the server just priced it: [way] to pay instead of the one chosen, what stands in the way, and a gift card that is none any more. */
private fun StorefrontCheckoutUi.pricedBy(
    preview: OrderPreviewDto,
    way: String?,
    warning: OrderWarningDto?,
    lostCard: String?,
): StorefrontCheckoutUi =
    copy(
        preview = preview,
        pricing = false,
        failed = null,
        payMode = way ?: payMode,
        warning =
            warning?.let {
                closedWords(soldOutLines(it.details)) ?: commerceWords(it.code.orEmpty(), it.details, it.message ?: CANT_ORDER)
            },
        warningCode = warning?.code,
        car = car.after(preview),
        soldOut = preview.warnings.orEmpty().filter { it.code == CommerceCode.OUT_OF_STOCK }.flatMap { soldOutLines(it.details) },
        giftCards = if (lostCard == null) giftCards else giftCards?.filterNot { it.id == lostCard },
    )

/** What stands in the way: what is wrong with the bag itself before the store's being closed, which a later time gets around. */
private fun PickupTimeUi.inTheWay(
    preview: OrderPreviewDto,
    mode: String,
    brought: Boolean,
): OrderWarningDto? {
    // A delivery time that went is said where the next one is chosen.
    val said = if (brought) setOf(CommerceCode.SLOT_FULL, CommerceCode.SLOT_UNAVAILABLE) else emptySet()
    val all = preview.warnings.orEmpty().filter { it.code != null && it.code !in said && blocks(it, mode) }
    return all.firstOrNull { it.code == CommerceCode.NO_SHARED_TIME || it.code == CommerceCode.OUT_OF_STOCK } ?: all.firstOrNull()
}

/** Pay at pickup's own refusals are drawn beside that choice, and don't stop a card. */
private fun PickupTimeUi.blocks(
    warning: OrderWarningDto,
    mode: String,
): Boolean =
    when (warning.code) {
        in CommerceCode.PICKUP_ONLY -> false
        // Said where the car or the delivery was chosen, with what to do about it.
        CommerceCode.CAR_SIDE_OFF, in CommerceCode.OF_DELIVERY -> false
        CommerceCode.CANNOT_RECEIVE -> mode == OrderPaymentMode.PREPAID
        // Closed now is no matter to an order for later; its window is still to be chosen.
        CommerceCode.STORE_CLOSED -> !owesTime && !apart
        // A time in a batch's window is still to be chosen: the button says so.
        CommerceCode.PICKUP_TIME_NEEDED -> !owesTime
        else -> true
    }

/** The store takes only the other way: the bag moves over to it, and is priced that way. */
private fun otherWay(
    prepaid: Boolean,
    modes: OrderPaymentModesDto,
): String? =
    when {
        prepaid && !modes.prepaid && modes.payAtPickup -> OrderPaymentMode.PAY_AT_PICKUP
        !prepaid && !modes.payAtPickup && modes.prepaid -> OrderPaymentMode.PREPAID
        else -> null
    }

/** Refusals of the order that the price says better, where they belong in the bag. */
private val SAID_BY_THE_PRICE = setOf(CommerceCode.NO_SHARED_TIME, CommerceCode.CAR_SIDE_OFF)

private const val CANT_ORDER = "This can't be ordered right now."

/** The ways of verifying, as the server names them. */
internal const val VERIFY_PHONE = "phone"
internal const val VERIFY_HOME = "home"

/** The same refusals at a store that takes no cards online, where "pay by card" would be no way out. */
private fun pickupOnlyWords(
    code: String,
    cap: String?,
): String =
    when (code) {
        CommerceCode.VERIFICATION_REQUIRED -> "To pay at pickup, verify your home in Pantopus first."
        CommerceCode.CAP_EXCEEDED -> "Pay at pickup is up to ${cap ?: "the store's limit"}. Take something out of your bag."
        CommerceCode.LIMIT_REACHED -> "You already have 2 pickup orders to pay for. Pick one up first, then order here."
        else -> "This store can't take your order right now."
    }

private const val NO_LATER = "This store isn't taking orders for a later time right now."

/**
 * A link's time at a store that takes none for later: said, not dropped unseen. A bag with a batch has times of its own, so
 * what was said before the server named the batch is taken back.
 */
private fun noticeAfterTimes(
    notice: String?,
    off: Boolean,
    asked: String?,
): String? =
    when {
        off && asked != null -> NO_LATER
        !off && notice == NO_LATER -> null
        else -> notice
    }

/** An order this bag made before that reached nobody: its card never started, its time ran out, or it was let go. */
private fun cameToNothing(order: BuyerOrderDto): Boolean = order.became != Became.In && order.became != Became.Open

/** What the store says while it can't take cards. */
private fun noCardsYet(takesPickupPay: Boolean): String =
    if (takesPickupPay) {
        "Card payments aren't ready here yet. You can pay at pickup instead."
    } else {
        "This store's payouts aren't ready yet, so it can't take cards."
    }

/**
 * The bag's checkout. Every total is the server's, asked again after each change. An order is one `client_request_id`
 * kept on the phone before it is sent, so a lost answer, a closed card sheet or a killed app comes back to the same order
 * and never makes a second one. A card is only authorized here; the business charges it by accepting.
 */
@HiltViewModel
class StorefrontCheckoutViewModel
    @Inject
    constructor(
        private val orders: StorefrontOrdersRepository,
        private val bags: StorefrontBagStore,
        private val pending: PendingCheckoutStore,
        private val auth: AuthRepository,
        private val rewards: RewardsRepository,
        homes: HomesRepository,
        private val savedState: SavedStateHandle,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(StorefrontCheckoutUi())
        val ui: StateFlow<StorefrontCheckoutUi> = _ui.asStateFlow()

        private val _placed = MutableSharedFlow<String>(extraBufferCapacity = 1)

        /** An order reached the business: its tracker opens. */
        val placed: SharedFlow<String> = _placed.asSharedFlow()

        private val _soldOut = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

        /** Something in the bag is gone: the page under the bag reads its items again. */
        val soldOut: SharedFlow<Unit> = _soldOut.asSharedFlow()

        private var businessId = ""
        private var watch: Job? = null
        private var priceJob: Job? = null
        private var timesJob: Job? = null

        /** The location the pickup windows were last read for. */
        private var timesAt: String? = null

        /** The page says that the store takes orders for later; a batch in the bag has its window all the same. */
        private var storeOffersLater = false

        /** The window a link asked for, or that was chosen before, until it is looked for among the store's windows. */
        private var askedPickupAt: String? = null
        private var heardPickupAt: String? = null

        private val accountId: String get() = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id.orEmpty()
        private val subject: String get() = "order:$businessId"

        /** Whose bag came up: another person signing in meanwhile keeps theirs. */
        private var owner = ""

        /**
         * The order the card sheet is up for: what comes of the sheet is about that one, whatever is on file by then. Kept for when
         * Android ends the app behind the sheet.
         */
        private var sheetOrder: String?
            get() = savedState[SHEET_ORDER]
            set(value) {
                savedState[SHEET_ORDER] = value
            }
        private val last = LastOrder(orders, pending, { owner }, { subject })

        /** Picked up, or brought by the shop. */
        val delivery =
            BagDelivery(
                ui = _ui,
                homes = homes,
                scope = viewModelScope,
                name = { (auth.state.value as? AuthRepository.State.SignedIn)?.user?.displayName?.trim().orEmpty() },
                keep = { edit -> viewModelScope.launch { bags.update(businessId, edit) } },
                ask = { price() },
            )

        /** The bag came up: price it, offer the person's coupons, and finish what was started here before. */
        fun open(
            businessId: String,
            businessName: String,
            commerce: StorefrontCommerceDto?,
            places: StorefrontPlaces = StorefrontPlaces(),
            pickupAt: String? = null,
        ) {
            // What was chosen here before is kept for the same store only: two stores can share a name.
            val sameBusiness = this.businessId == businessId
            this.businessId = businessId
            owner = accountId
            // A link asks once: the phone turned later doesn't bring its window back over the person's own choice.
            askedPickupAt = pickupAt?.takeIf { it != heardPickupAt && commerceInstant(it) != null }
            heardPickupAt = pickupAt
            val linked = askedPickupAt
            watch?.cancel()
            val mode = if (commerce?.prepaidAvailable == false) OrderPaymentMode.PAY_AT_PICKUP else OrderPaymentMode.PREPAID
            _ui.update {
                val kept = it.takeIf { sameBusiness }
                val fresh = pickupTimeOf(commerce)
                storeOffersLater = fresh.offered || commerce == null
                StorefrontCheckoutUi(
                    businessName = businessName,
                    places = places,
                    payMode = kept?.payMode ?: mode,
                    tip = kept?.tip ?: TipChoice.None,
                    // The page's word that the store takes no orders for later now (switched off, or paused) wins over
                    // what was read before.
                    pickup =
                        (kept?.pickup?.takeIf { time -> time.stands(commerce == null || fresh.offered) } ?: fresh)
                            // Until its window is read, a link that asked for one isn't an order for now.
                            .let { time -> if (linked != null) time.owing(storeOffersLater) else time },
                    giftCode = kept?.giftCode,
                    car = CarSideUi.of(commerce),
                    delivery = kept?.delivery ?: BagDeliveryUi(),
                )
            }
            timesAt = _ui.value.placeId
            // The windows are read when they are wanted, or to learn whether there are any where the page didn't say.
            if (_ui.value.pickup.later || commerce == null || askedPickupAt != null) readPickupTimes()
            watch =
                viewModelScope.launch {
                    if (finishStarted()) return@launch
                    launch {
                        val saved = orders.savedCoupons(businessId)
                        _ui.update { it.copy(coupons = saved) }
                    }
                    launch { readGiftCards() }
                    followBag(businessId, linked)
                }
        }

        /** Each change of the bag, from here or from the page: what is asked for changes the price. */
        private suspend fun followBag(
            businessId: String,
            linked: String?,
        ) {
            var first = true
            bags.bag(businessId).collect { bag ->
                val before = _ui.value.bag
                val inBag = bag.lines.map { it.itemId }.toSet()
                _ui.update { ui ->
                    // The note is the one on screen: what comes back from the phone may be a letter behind the typing.
                    val note = if (first) bag.note else ui.bag.note
                    // A link that names a pickup time is for a pickup; what was said of a delivery stands when the phone is turned.
                    val how = ui.delivery.how ?: bag.sentHow?.takeIf { heardPickupAt == null && ui.delivery.not == null }
                    ui.copy(
                        bag = bag.copy(note = note),
                        soldOut = ui.soldOut.filter { it.itemId in inBag },
                        delivery = if (first) ui.delivery.copy(how = how) else ui.delivery,
                    )
                }
                if (first) rememberTime(bag.pickupAt, linked)
                placeMoved()
                if (first || !bag.asksTheSame(before)) {
                    price(wait = !first)
                }
                first = false
            }
        }

        /** The time chosen before the app was closed is looked for again, unless a link brought another one. */
        private fun rememberTime(
            kept: String?,
            linked: String?,
        ) {
            if (linked != null) return keepTime(linked)
            val time = _ui.value.pickup
            if (kept == null || commerceInstant(kept) == null || time.chosen?.startAt == kept) return
            askedPickupAt = kept
            _ui.update { it.copy(pickup = time.owing(storeOffersLater)) }
            readPickupTimes()
        }

        /** Null is their own choice to have it as soon as possible. */
        private fun keepTime(startAt: String?) = change { it.copy(pickupAt = startAt) }

        fun close() {
            watch?.cancel()
            priceJob?.cancel()
            // Where it goes is forgotten with the bag closed.
            _ui.update { it.copy(delivery = BagDeliveryUi()) }
        }

        // ---- where it is picked up ----

        /** The page was read again while the bag is up. */
        fun know(places: StorefrontPlaces) {
            if (places == _ui.value.places) return
            _ui.update { it.copy(places = places) }
            placeMoved()
            price()
        }

        fun pickUpAt(place: StorefrontPlace) {
            if (place.id == _ui.value.place?.id) return
            _ui.update { it.copy(notice = null) }
            change { it.copy(locationId = place.id, seenCents = null, priceMove = null) }
        }

        /** Another location has its own hours, so its windows are read and one is chosen again. */
        private fun placeMoved() {
            val now = _ui.value.placeId
            if (now == timesAt) return
            timesAt = now
            val wanted = _ui.value.pickup.later || askedPickupAt != null
            timesJob?.cancel()
            _ui.update {
                it.copy(pickup = it.pickup.copy(days = emptyList(), slot = null, gone = null, lost = emptyMap(), loading = false))
            }
            if (wanted) readPickupTimes()
        }

        // ---- when it is picked up ----

        fun pickUpLater(later: Boolean) {
            val ui = _ui.value
            if (ui.placing || ui.pickup.later == later) return
            askedPickupAt = null
            _ui.update { it.copy(pickup = it.pickup.copy(later = later, gone = null), notice = null) }
            keepTime(ui.pickup.slot?.startAt?.takeIf { later })
            if (later && ui.pickup.days.isEmpty()) readPickupTimes()
            price()
        }

        fun showPickupDay(date: String) = _ui.update { it.copy(pickup = it.pickup.copy(day = date)) }

        /** A window to pick it up in; null to choose again. */
        fun pickSlot(slot: PickupSlotDto?) {
            if (_ui.value.placing) return
            askedPickupAt = null
            _ui.update { it.copy(pickup = it.pickup.copy(slot = slot, gone = null), notice = null) }
            if (slot == null) readPickupTimes() else keepTime(slot.startAt)
            price()
        }

        fun readPickupTimes() = readPickupTimes(fresh = false)

        private fun readPickupTimes(fresh: Boolean) {
            timesJob?.cancel()
            _ui.update { it.copy(pickup = it.pickup.copy(loading = true, failed = false)) }
            timesJob =
                viewModelScope.launch {
                    val before = _ui.value.pickup
                    when (val result = orders.pickupSlots(businessId, fresh, timesAt, items = before.batchBag)) {
                        is NetworkResult.Success -> {
                            // A batch has times of its own, also at a store that takes no other orders for later.
                            val off = result.data.enabled != true && before.batchBag.isEmpty()
                            val asked = askedPickupAt
                            _ui.update {
                                val read = it.pickup.reading(result.data.days.orEmpty(), result.data.timezone)
                                it.copy(
                                    // A time that was chosen or came with a link, and a store that takes none for later: only a yes makes it for now.
                                    pickup =
                                        if (off) {
                                            PickupTimeUi(dropped = before.chosen != null || asked != null)
                                        } else {
                                            read.copy(offered = true).asking(asked, WINDOW_GONE)
                                        },
                                    notice = noticeAfterTimes(it.notice, off, asked),
                                )
                            }
                            // Where no time can be chosen it is still theirs: a batch in the bag, or another place, may have it.
                            if (!off) askedPickupAt = null
                            if (off) storeOffersLater = false
                            // The window chosen changed with them, or the store stopped taking orders for later.
                            val sameWindow = before.chosen?.startAt == _ui.value.pickup.chosen?.startAt
                            if (!sameWindow || (before.later && off)) price()
                        }
                        is NetworkResult.Failure ->
                            _ui.update {
                                // A link that asked for a pickup window stays on Schedule if the read fails: never ASAP unasked.
                                val wantsLater = askedPickupAt != null
                                val offered = it.pickup.offered || wantsLater
                                val later = it.pickup.later || wantsLater
                                it.copy(pickup = it.pickup.copy(offered = offered, later = later, loading = false, failed = offered))
                            }
                    }
                }
        }

        /**
         * The server says whether a batch is in the bag, and when it can be picked up: its window's times are read, for this very bag.
         * One that was in it and isn't any more leaves the store's own times, or none.
         */
        private fun knowWindow(preview: OrderPreviewDto) {
            val window = preview.pickupWindow
            val time = _ui.value.pickup
            val apart = preview.warnings.orEmpty().any { it.code == CommerceCode.NO_SHARED_TIME }
            val items = if (window == null) emptyList() else _ui.value.here.map { it.itemId }.distinct().sorted()
            _ui.update { it.copy(pickup = time.within(window, items, offered = storeOffersLater || items.isNotEmpty(), apart = apart)) }
            val now = _ui.value.pickup
            if (now.later && (items != time.batchBag || !time.later)) readPickupTimes()
        }

        /** Yes to picking it up as soon as it is ready, instead of at the time that is gone. */
        fun takeItNow() {
            if (_ui.value.placing) return
            askedPickupAt = null
            _ui.update { it.copy(pickup = it.pickup.copy(dropped = false), notice = null) }
            keepTime(null)
            price()
        }

        /** The chosen window filled up, or went: the others come up to choose from, and the sentence says why. */
        private fun windowGone(
            message: String,
            full: Boolean,
        ) {
            // The windows are kept for half a minute on their way here and would offer this one again: it is drawn full
            // (or left out) for that long whatever they say.
            val until = System.currentTimeMillis() + LOST_MS
            _ui.update {
                val lost = it.pickup.losing(it.pickup.slot?.startAt, full = full, until = until)
                it.copy(placing = false, sheet = null, pickup = lost.copy(slot = null, gone = message))
            }
            readPickupTimes(fresh = true)
            price()
        }

        // ---- the bag ----

        fun step(
            key: String,
            delta: Int,
        ) = change { it.stepping(key, delta) }

        fun setNote(text: String) {
            _ui.update { it.copy(bag = it.bag.copy(note = text.take(MAX_NOTE))) }
            change { it.copy(note = text.take(MAX_NOTE)) }
        }

        fun bringToCar(on: Boolean) {
            // What was said when it was refused isn't so any more.
            _ui.update { it.copy(notice = null) }
            change { it.copy(toCar = on) }
        }

        fun useCoupon(deliveryId: String?) = change { it.withCoupon(deliveryId = deliveryId) }

        fun useCode(code: String) = change { it.withCoupon(code = code.trim().ifEmpty { null }) }

        /** Yes to the total on screen, without the coupon, for the pickup time that is chosen. */
        fun agreeToTotal() {
            val ui = _ui.value
            if (ui.couponOut) change { it.copy(agreedTo = ui.asked) }
        }

        /** The punch card's reward, on or off this bag. An order takes one discount, so a coupon makes way for it. */
        fun useReward(on: Boolean) {
            val ui = _ui.value
            if (ui.placing) return
            if (on && ui.modes != null && !ui.takesCards) return
            // A reward comes off a card order: using it moves the bag to paying by card where the store takes cards.
            if (on && !ui.isPrepaid && ui.takesCards) _ui.update { it.copy(payMode = OrderPaymentMode.PREPAID, notice = null) }
            change { if (on) it.withCoupon().copy(useReward = true) else it.copy(useReward = false) }
        }

        // ---- a gift card ----

        private suspend fun readGiftCards() {
            val cards = (rewards.myGiftCards() as? Offered.Yes)?.value ?: return
            _ui.update { ui -> ui.copy(giftCards = cards.filter { it.business?.id == businessId && it.balanceCents > 0 }) }
        }

        /** One the person holds pays for this bag; null takes it, or a typed code, off again. */
        fun useGiftCard(id: String?) {
            if (_ui.value.placing) return
            val hadCode = _ui.value.giftCode != null
            // What was said about the card before (no balance left) isn't about this one.
            _ui.update { it.copy(giftCode = null, notice = null) }
            if (id == null && _ui.value.bag.giftCardId == null) {
                if (hadCode) price()
            } else {
                change { it.copy(giftCardId = id) }
            }
        }

        /** The code of a gift card, for this order only. */
        fun useGiftCode(code: String) {
            if (_ui.value.placing || code.isBlank()) return
            _ui.update { it.copy(giftCode = code.trim(), notice = null) }
            if (_ui.value.bag.giftCardId != null) change { it.copy(giftCardId = null) } else price()
        }

        private fun change(edit: (StorefrontBag) -> StorefrontBag) {
            if (_ui.value.placing) return
            viewModelScope.launch { bags.update(businessId, edit) }
        }

        fun payWith(mode: String) {
            if (_ui.value.placing || mode == _ui.value.payMode) return
            _ui.update { it.copy(payMode = mode, notice = null) }
            price()
        }

        fun tip(choice: TipChoice) {
            if (_ui.value.placing) return
            _ui.update { it.copy(tip = choice, notice = null) }
            if (!_ui.value.tipWrong) price(wait = choice is TipChoice.Custom)
        }

        // ---- the price ----

        fun priceAgain() = price()

        private fun price(wait: Boolean = false) {
            priceJob?.cancel()
            // Nothing in the bag is sold at this location: its lines say so, and there is nothing to price.
            if (_ui.value.here.isEmpty()) {
                _ui.update {
                    it.copy(preview = null, pricing = false, warning = null, warningCode = null, failed = null, chooseAgain = null)
                }
                return
            }
            _ui.update { it.copy(pricing = true, failed = null, chooseAgain = null) }
            priceJob =
                viewModelScope.launch {
                    if (wait) delay(SETTLE_MS)
                    ask()
                }
        }

        private suspend fun ask() {
            var tip = _ui.value.tipFor(_ui.value.preview)
            repeat(TIP_ROUNDS) {
                when (val result = orders.preview(businessId, _ui.value.previewWith(tip))) {
                    is NetworkResult.Success -> {
                        show(result.data)
                        // A share is of the bag as the server just priced it: ask once more when that moved it.
                        val wanted = _ui.value.tipFor(result.data)
                        if (wanted == tip) return
                        tip = wanted
                    }
                    is NetworkResult.Failure -> return priceFailed(result.error)
                }
            }
        }

        private fun show(preview: OrderPreviewDto) {
            // It can't be brought after all, or is asked about anew.
            if (!delivery.take(preview)) return
            val sent = _ui.value.time.chosen
            if (!_ui.value.delivery.isOn) knowWindow(preview)
            val current = _ui.value
            val gone = preview.warnings.orEmpty().firstOrNull { it.code in CommerceCode.WINDOW_GONE }
            if (gone != null && sent != null && current.time.chosen != null) {
                return windowGone(gone.message ?: WINDOW_GONE, full = gone.code == CommerceCode.SLOT_FULL)
            }
            val other = preview.paymentModesAvailable?.takeUnless { current.delivery.isOn }?.let { otherWay(current.isPrepaid, it) }
            val warning = current.time.inTheWay(preview, other ?: current.mode, brought = current.delivery.isOn)
            val cardGone = preview.giftCard?.applied == false && preview.giftCard.reason in GONE_GIFT_CARD_REASONS
            val rejectedCardId = current.bag.giftCardId?.takeIf { cardGone }
            val refreshCards = rejectedCardId != null && current.giftCards?.any { it.id == rejectedCardId } == true
            _ui.update { it.pricedBy(preview, other, warning, lostCard = rejectedCardId.takeIf { refreshCards }) }
            if (refreshCards) viewModelScope.launch { readGiftCards() }
            countOn(preview)
            if (other != null) price()
            viewModelScope.launch {
                val bag = _ui.value.bag
                if (bag.pricedAs(preview.items.orEmpty()) != bag) bags.update(businessId) { it.pricedAs(preview.items.orEmpty()) }
            }
        }

        /** Their coupon came off: from here on they count on it. */
        private fun countOn(preview: OrderPreviewDto) {
            if (preview.coupon?.applied == true && !_ui.value.bag.expectsLess) change { it.copy(expectsLess = true) }
        }

        /** The phone is verified: the bag goes straight on with paying at pickup. */
        fun phoneVerified() {
            _ui.update {
                val modes = it.modes?.copy(payAtPickupEligible = true, payAtPickupIneligibleReason = null)
                it.copy(
                    payMode = OrderPaymentMode.PAY_AT_PICKUP,
                    preview = it.preview?.copy(paymentModesAvailable = modes),
                    notice = null,
                    warning = null,
                    warningCode = null,
                )
            }
            price()
        }

        private fun priceFailed(error: NetworkError) {
            val problem = error.commerceProblem("Couldn't price your bag. Check your connection and try again.")
            if (problem.field == "tip_cents" && _ui.value.tip != TipChoice.None) {
                // Only the tip was too much: the bag is priced without it, and the sentence says why.
                _ui.update { it.copy(tip = TipChoice.None, notice = problem.message) }
                return price()
            }
            if (delivery.takes(problem)) return
            _ui.update { it.copy(pricing = false, failed = problem.message, chooseAgain = problem.chooseAgain) }
        }

        // ---- placing it ----

        /** One order at a time: the button is off from the first tap until the server has answered. */
        fun place() {
            val ui = _ui.value
            val preview = ui.preview
            if (!ui.canPlace || preview == null) return
            sheetOrder = null
            _ui.update { it.copy(placing = true, notice = null) }
            viewModelScope.launch {
                // Null: what was ordered here before stands in the way, and they were told why.
                val earlier = last.read()?.requestId
                var started = withContext(Dispatchers.IO) { record(ui, preview.totalCents) } ?: return@launch
                val body = ui.orderAs(started.requestId, preview)
                var sent = orders.create(businessId, body)
                // The same request answers the order it made before, even one that came to nothing since (its time ran
                // out, it was let go): this tap is then an order of its own, unless that one still has their card.
                val before = (sent as? NetworkResult.Success)?.data?.order?.takeIf(::cameToNothing)
                if (before != null) {
                    last.made(before.id, started.requestId)
                    last.whyNotAfter(before)?.let { return@launch refusedWith(it) }
                    started = PendingCheckout(amountCents = started.amountCents, memo = started.memo)
                    withContext(Dispatchers.IO) { pending.save(owner, subject, started) }
                    sent = orders.create(businessId, body.copy(clientRequestId = started.requestId))
                }
                when (val result = sent) {
                    is NetworkResult.Failure -> refused(result.error, started.requestId, firstTry = started.requestId != earlier)
                    is NetworkResult.Success -> {
                        val order = result.data.order
                        val payment = result.data.payment
                        if (cameToNothing(order)) {
                            last.whyNotAfter(order)
                            return@launch refusedWith("Couldn't start your order. Try again.")
                        }
                        val memo = started.memo.substringBefore(LastOrder.CONTENTS) + LastOrder.CONTENTS + ui.bag.contents
                        withContext(Dispatchers.IO) { pending.save(owner, subject, started.copy(invoiceId = order.id, memo = memo)) }
                        when {
                            order.status != OrderStatus.PENDING_PAYMENT -> finish(order)
                            payment?.clientSecret != null -> {
                                sheetOrder = order.id
                                _ui.update { it.copy(sheet = payment) }
                            }
                            // Nothing to hold on a card, and not sent yet: the same tap goes on with it.
                            payment == null -> refusedWith(LastOrder.MAYBE_PLACED)
                            else -> refusedWith("Couldn't open the card form. Try again.")
                        }
                    }
                }
            }
        }

        /**
         * The order as it is kept: the one already started while the bag, the way of paying and the total are the same,
         * else a new one. Only an order nobody authorized a card for is given up for it, and only once the server said so: null while
         * nobody knows.
         */
        private suspend fun record(
            ui: StorefrontCheckoutUi,
            totalCents: Int,
        ): PendingCheckout? {
            // What the bag was suggested with, or found by, doesn't make it another order.
            // This is kept on the phone, so nothing of where it goes is in it, not even in the hash: only that it is another address.
            val asked = ui.previewWith(ui.preview?.tipCents ?: 0).copy(seenTotalCents = null, wayIn = null, address = null)
            val where = if (ui.delivery.isOn) "@${ui.delivery.version}" else ""
            val cart = asked.hashCode().toString() + ui.bag.note.trim().hashCode() + where + LastOrder.CONTENTS + ui.bag.contents
            val (request, why) = last.requestFor(cart, totalCents)
            why?.let { refusedWith(it) }
            return request
        }

        private suspend fun refused(
            error: NetworkError,
            requestId: String,
            firstTry: Boolean,
        ) {
            val problem = error.commerceProblem("That didn't go through. Try again.")
            val unheard = last.unheard(error, problem, requestId, firstTry)
            if (delivery.takes(problem)) return
            when (problem.code) {
                CommerceCode.PRICE_CHANGED -> refusedWith(problem.message, repriced = true)
                CommerceCode.OUT_OF_STOCK -> {
                    _ui.update { it.copy(soldOut = problem.soldOut) }
                    _soldOut.emit(Unit)
                    refusedWith(problem.message, repriced = true)
                }
                in CommerceCode.WINDOW_GONE -> windowGone(problem.message, full = problem.code == CommerceCode.SLOT_FULL)
                CommerceCode.COUPON_INVALID -> {
                    // The price they saw had the coupon in it: the one without it needs a yes.
                    bags.update(businessId) { it.losingCoupon() }
                    refusedWith(problem.message, repriced = true)
                }
                CommerceCode.REWARD_UNAVAILABLE -> {
                    bags.update(businessId) { it.copy(useReward = false) }
                    refusedWith(problem.message, repriced = true)
                }
                CommerceCode.GIFT_CARD_INVALID -> {
                    // The card is used up or void: it goes from the ones offered at once, and they are read again.
                    val spent = _ui.value.bag.giftCardId
                    _ui.update { it.copy(giftCode = null, giftCards = it.giftCards?.filter { card -> card.id != spent }) }
                    bags.update(businessId) { it.copy(giftCardId = null) }
                    refusedWith(problem.message, repriced = true)
                    viewModelScope.launch { readGiftCards() }
                }
                CommerceCode.GIFT_CARD_CHANGED -> {
                    refusedWith(problem.message, repriced = true)
                    // Its balance moved somewhere else: what is offered says the new one.
                    viewModelScope.launch { readGiftCards() }
                }
                CommerceCode.REQUEST_REUSED -> reused(problem.orderId, requestId)
                CommerceCode.CANNOT_RECEIVE -> refusedWith(noCardsYet(_ui.value.takesPickupPay), repriced = true)
                // Paused, closed, not eligible, over the limit: the price says it, beside what can be done about it.
                CommerceCode.STORE_PAUSED, CommerceCode.STORE_CLOSED, in CommerceCode.PICKUP_ONLY ->
                    refusedWith(problem.message, repriced = true)
                // No answer at all: it may have been placed. The same tap again finds that order, it never makes a second.
                null -> refusedWith(if (unheard) LastOrder.MAYBE_PLACED else problem.message)
                // Its options changed while the bag was up: the price says which line it is.
                else -> refusedWith(problem.message, repriced = problem.chooseAgain != null || problem.code in SAID_BY_THE_PRICE)
            }
        }

        /** An order was made with another bag under this request: what became of that one comes first. */
        private suspend fun reused(
            orderId: String?,
            requestId: String,
        ) {
            // Without a word on which one, nobody knows: it stays on file.
            val made =
                orderId ?: last.read()?.takeIf { it.requestId == requestId }?.invoiceId ?: return refusedWith(LastOrder.MAYBE_PLACED)
            last.made(made, requestId)
            val why = last.inTheWay(made)
            refusedWith(why ?: "Your bag changed while the last order was starting. Place your order again.")
        }

        private fun refusedWith(
            message: String,
            repriced: Boolean = false,
        ) {
            _ui.update { it.copy(placing = false, sheet = null, notice = message) }
            if (repriced) price()
        }

        // ---- the card ----

        /** The card sheet is up, and needn't come up again when the phone is turned. */
        fun sheetShown() = _ui.update { it.copy(sheet = null) }

        fun onOutcome(outcome: CheckoutOutcome) {
            when (outcome) {
                CheckoutOutcome.Paid -> viewModelScope.launch { settle(sure = true) }
                CheckoutOutcome.Canceled -> letGo("Your bag is still here.", askFirst = false)
                is CheckoutOutcome.Declined -> letGo(outcome.message ?: "Your card was declined. Try another one.", askFirst = true)
            }
        }

        /**
         * The card sheet closed with nothing held: the order it was for is called off at once, so its items and its
         * coupon are free again, and the bag is priced as it now stands. [askFirst]: the sheet ended badly, which can
         * also be a lost answer to a hold that went through, so the server is asked before anything is called off.
         */
        private fun letGo(
            message: String,
            askFirst: Boolean,
        ) {
            viewModelScope.launch {
                // Not known which order that sheet was for: nothing is called off, and the next tap finds the one on file.
                val orderId = sheetOrder
                if (orderId != null && askFirst) {
                    (orders.confirmAuth(orderId) as? NetworkResult.Success)?.let {
                        finish(it.data)
                        return@launch
                    }
                }
                // Only once the server says that the hold is gone is it said that nothing was charged. The order stays on file
                // until the server has said what became of it: the next tap then finds it, and never makes a second one.
                val order = orderId?.let { last.callOff(it) }
                if (order?.became == Became.In) {
                    finish(order)
                    return@launch
                }
                refusedWith(if (order?.paymentState == "released") last.notCharged(message) else message, repriced = true)
            }
        }

        /** Asks the server whether the card went through; [sure] when the card sheet said it did. */
        private suspend fun settle(sure: Boolean) {
            val orderId =
                sheetOrder ?: last.read()?.invoiceId
                    ?: return refusedWith("Place your order again.")
            repeat(CONFIRM_TRIES) { attempt ->
                when (val result = orders.confirmAuth(orderId)) {
                    is NetworkResult.Success -> {
                        finish(result.data)
                        return
                    }
                    is NetworkResult.Failure -> {
                        val problem = result.error.commerceProblem("")
                        if (problem.code == CommerceCode.ALREADY_CLOSED || result.error == NetworkError.NotFound) return ended(orderId)
                        if (!sure && problem.code == CommerceCode.NOT_AUTHORIZED) {
                            return refusedWith(
                                "Your card wasn't charged. Your bag is still here.",
                            )
                        }
                    }
                }
                delay(CONFIRM_WAIT_MS * (attempt + 1))
            }
            _ui.update { it.copy(placing = false, unheard = true) }
        }

        /** It isn't waiting for a card any more: the business has it, or it ended before it was sent. */
        private suspend fun ended(orderId: String) {
            val order = last.asItIs(orderId)
            when (order?.became) {
                null -> refusedWith(LastOrder.MAYBE_PLACED)
                Became.In -> finish(order)
                else -> refusedWith(last.endedWords(order))
            }
        }

        fun checkAgain() {
            _ui.update { it.copy(unheard = false, placing = true) }
            viewModelScope.launch { settle(sure = true) }
        }

        /**
         * True when what was started here last reached the business after all: its tracker opens instead of the bag. A bag that holds
         * something else by now stays, and hears that the last order went through.
         */
        private suspend fun finishStarted(): Boolean {
            val started = last.read() ?: return false
            val orderId = started.invoiceId ?: return false
            return when (val result = orders.confirmAuth(orderId)) {
                is NetworkResult.Success -> finish(result.data)
                is NetworkResult.Failure -> {
                    val code = result.error.commerceProblem("").code
                    val over = code == CommerceCode.ALREADY_CLOSED || result.error == NetworkError.NotFound
                    val order = if (over) last.asItIs(orderId) else null
                    if (order?.became == Became.In) finish(order) else false
                }
            }
        }

        /**
         * The business has it: the bag it came from is done with, and its tracker opens. False for a bag that holds something else by
         * now: that one stays, and hears that the last order went through.
         */
        private suspend fun finish(order: BuyerOrderDto): Boolean =
            withContext(NonCancellable) {
                // Another store's bag, or another person's, came up here meanwhile: this is nothing to them.
                if (accountId != owner || order.business?.id?.let { it != businessId } == true) return@withContext false
                val started = last.read()?.takeIf { it.invoiceId == order.id }
                val sent = started?.memo?.substringAfter(LastOrder.CONTENTS, "").orEmpty()
                // An app from before this kept no word of what was in it: a bag that may have changed since stays.
                val now = bags.bag(businessId).first()
                val itsBag = started != null && (now.isEmpty || sent == now.contents)
                last.forget(order.id)
                if (started != null && !itsBag) {
                    refusedWith(LastOrder.WENT_THROUGH)
                    return@withContext false
                }
                if (itsBag) {
                    watch?.cancel()
                    bags.clear(businessId)
                }
                _ui.update {
                    val done = it.copy(placing = false, sheet = null, unheard = false)
                    if (itsBag) done.emptied() else done
                }
                _placed.emit(order.id)
                true
            }

        private companion object {
            const val SHEET_ORDER = "sheet_order"
            const val SETTLE_MS = 350L
            const val TIP_ROUNDS = 2
            const val MAX_NOTE = 300
            const val CONFIRM_TRIES = 4
            const val CONFIRM_WAIT_MS = 900L
            const val WINDOW_GONE = "That pickup time is no longer available. Choose another time."

            /** Longer than the half minute the windows are kept for on their way here. */
            const val LOST_MS = 45_000L
            val GONE_GIFT_CARD_REASONS = setOf("not_found", "no_balance")
        }
    }
