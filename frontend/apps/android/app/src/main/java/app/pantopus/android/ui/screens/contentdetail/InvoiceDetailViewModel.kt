@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "TooManyFunctions")

package app.pantopus.android.ui.screens.contentdetail

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessInvoiceDto
import app.pantopus.android.data.api.models.businesses.InvoicePayQuoteDto
import app.pantopus.android.data.api.models.payments.PaymentIntentSheetParamsDto
import app.pantopus.android.data.api.models.reviews.ReviewEligibilityDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.displayMessage
import app.pantopus.android.data.businesses.BusinessInvoicesRepository
import app.pantopus.android.data.businesses.COUPON_NO_LONGER_AVAILABLE
import app.pantopus.android.data.businesses.confirmRefusal
import app.pantopus.android.data.businesses.mayPassLater
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.mailoffers.MailOffersRepository
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.data.money.MoneyRepository
import app.pantopus.android.data.reviews.REVIEW_ALREADY_REVIEWED
import app.pantopus.android.data.reviews.REVIEW_CLOSED_CODES
import app.pantopus.android.data.reviews.ReviewsRepository
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.settings.payments.CheckoutOutcome
import app.pantopus.android.ui.theme.PantopusIcon
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.text.NumberFormat
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import javax.inject.Inject

/**
 * A09.4 Invoice — the recipient's view of a business invoice, wired to the
 * real backend:
 * - `GET api/businesses/invoices/{id}` → the invoice we render
 * - `POST api/businesses/invoices/{id}/pay` → PaymentIntent client secret
 * - `POST api/businesses/invoices/{id}/confirm` → flip it to `paid`
 *
 * Pay presents the same Stripe PaymentSheet the gig / listing checkouts use,
 * then re-reads the invoice from the server — we never mark it paid locally,
 * and every figure on screen is the server's own `…_cents` value, only
 * formatted here. Mirrors iOS `InvoiceDetailViewModel`.
 */
@HiltViewModel
class InvoiceDetailViewModel
    @Inject
    constructor(
        savedStateHandle: SavedStateHandle,
        private val invoicesRepository: BusinessInvoicesRepository,
        /** A person's request (money loop, Dec 3): Decline, and the side menu's To pay number after a payment. */
        private val money: MoneyRepository? = null,
        /** Growth G2.3: what the payer can review at the business once the invoice is paid. */
        private val reviews: ReviewsRepository? = null,
        /** Wave E: lets go of a mail coupon when the payer backs out of the card sheet. */
        private val offers: MailOffersRepository? = null,
    ) : ViewModel() {
        companion object {
            const val INVOICE_ID_KEY = "invoiceId"

            /** Wave E: a clipped mail coupon's redemption id, when "Order with N% off" opened this invoice. */
            const val COUPON_KEY = "coupon"

            /** The offer ([COUPON_KEY]'s delivery) the coupon came from. */
            const val COUPON_OFFER_KEY = "couponOffer"
            private const val COUPON_UNCHECKED = "We couldn't check your coupon, so it isn't off the total yet. Pay checks it again first."
            private const val ADULT_CONFIRM_NEEDED = "ADULT_CONFIRM_NEEDED"

            /** The server's own sentence for it, for an answer that came without one. */
            private const val ADULT_CONFIRM_WORDS = "Confirm you're 18 or older to send or pay money."
            private const val HTTP_BAD_REQUEST = 400
            private const val HTTP_CONFLICT = 409
            private const val MAX_STARS = 5
            private const val MAX_REVIEW_COMMENT = 2000
        }

        private val invoiceId: String = savedStateHandle.get<String>(INVOICE_ID_KEY).orEmpty()

        /** The mail coupon to take off this payment; null (always, outside Wave E) leaves every request as it was. */
        private var couponId: String? = savedStateHandle.get<String>(COUPON_KEY)?.takeIf { it.isNotBlank() }
        private val couponOfferId: String? = savedStateHandle.get<String>(COUPON_OFFER_KEY)?.takeIf { it.isNotBlank() }

        /** The coupon's price check got no answer, so the total is without it: Pay asks again before anything is charged. */
        private var couponUnpriced = false

        private val _state = MutableStateFlow<ContentDetailUiState>(ContentDetailUiState.Loading)
        val state: StateFlow<ContentDetailUiState> = _state.asStateFlow()

        private val _paymentStatus = MutableStateFlow<InvoicePaymentStatus>(InvoicePaymentStatus.Idle)
        val paymentStatus: StateFlow<InvoicePaymentStatus> = _paymentStatus.asStateFlow()

        private val _events = Channel<InvoiceDetailEvent>(Channel.BUFFERED)

        /** Each waits for the screen, so a card sheet asked for as the phone turns still opens, and Pay isn't left waiting. */
        val events: Flow<InvoiceDetailEvent> = _events.receiveAsFlow()

        /** The last invoice read from the server — the source of truth. */
        private var invoice: BusinessInvoiceDto? = null

        /** The server's quote that came with [invoice] (Wave A); null on a plan's check. */
        private var quote: InvoicePayQuoteDto? = null

        /** The tip selector, for a payable invoice that offers a tip; null otherwise. */
        private val _tip = MutableStateFlow<InvoiceTipState?>(null)
        val tip: StateFlow<InvoiceTipState?> = _tip.asStateFlow()

        private var customQuote: Job? = null

        /** The review card under a paid invoice (Growth G2.3); null while there is nothing to ask or to say. */
        private val _review = MutableStateFlow<InvoiceReviewState?>(null)
        val review: StateFlow<InvoiceReviewState?> = _review.asStateFlow()

        private var reviewCheck: Job? = null

        fun load() {
            fetch(showLoading = true)
        }

        /** "Couldn't decline…" and the like, once, for the screen's toast. */
        private val _notice = MutableSharedFlow<String>(extraBufferCapacity = 2)
        val notice: SharedFlow<String> = _notice.asSharedFlow()

        private val _declining = MutableStateFlow(false)
        val declining: StateFlow<Boolean> = _declining.asStateFlow()

        /** The bank sent a refund of it back: nothing to pay here, so the page's one button shares it. */
        fun onlyShares(): Boolean = invoice?.let { it.refundNote != null && it.refund != null } == true

        /** Decline shows for an unpaid request from a person; a business's invoice is never declined here. */
        fun canDecline(): Boolean = invoice?.let { it.isPersonRequest && Projection.isPayable(it.status) } == true

        /** Declines a person's request (`POST /api/money/requests/{id}/decline`), then reads it again. */
        fun decline() {
            val repo = money ?: return
            if (_declining.value || !canDecline()) return
            _declining.value = true
            _adultAsk.value = null
            viewModelScope.launch {
                when (val result = repo.decline(invoiceId)) {
                    is NetworkResult.Success -> _notice.emit("Request declined.")
                    is NetworkResult.Failure -> _notice.emit(result.error.moneyMessage("Couldn't decline. Try again."))
                }
                _declining.value = false
                repo.refreshToPayCount()
                fetch(showLoading = false)
            }
        }

        fun refresh() {
            fetch(showLoading = true)
        }

        /** "I'm 18 or older", over Pay on a person's request, once the server asked for it; null otherwise. */
        private val _adultAsk = MutableStateFlow<InvoiceAdultAsk?>(null)
        val adultAsk: StateFlow<InvoiceAdultAsk?> = _adultAsk.asStateFlow()

        /** The refusal that asks for it keeps its sentence on screen with the button; any other clears it. */
        private fun asksAdult(error: NetworkError): Boolean {
            val asked = money != null && error.serverCode == ADULT_CONFIRM_NEEDED
            _adultAsk.value = if (asked) InvoiceAdultAsk(error.moneyMessage(ADULT_CONFIRM_WORDS)) else null
            if (asked) _paymentStatus.value = InvoicePaymentStatus.Idle
            return asked
        }

        /** Says so to the server (`POST api/money/adult-confirm`, as the chat's money sheet does), then pays again. */
        fun confirmAdult() {
            val repo = money ?: return
            val ask = _adultAsk.value?.takeIf { !it.confirming } ?: return
            _adultAsk.value = ask.copy(confirming = true)
            viewModelScope.launch {
                when (val result = repo.adultConfirm()) {
                    is NetworkResult.Success -> {
                        _adultAsk.value = null
                        pay()
                    }
                    is NetworkResult.Failure -> {
                        _adultAsk.value = ask
                        _notice.emit(result.error.moneyMessage("Couldn't confirm. Try again."))
                    }
                }
            }
        }

        /**
         * Short summary handed to the paid dock's Share action. Mirrors the
         * iOS string exactly and quotes the server's own total, so the shared
         * text can never disagree with the screen.
         */
        fun shareSummary(): String {
            val reference = Projection.reference(invoiceId)
            val current = invoice ?: return "Invoice $reference via Pantopus"
            val total = Projection.money(current.totalCents)
            return when {
                current.refundNote != null -> "Invoice $reference · Paid $total via Pantopus"
                current.isRefunded -> "Invoice $reference · $total refunded in full via Pantopus"
                current.refund != null ->
                    "Invoice $reference · Paid $total, ${Projection.money(current.refundedCents)} refunded via Pantopus"
                current.status == "paid" -> "Invoice $reference · Paid $total via Pantopus"
                else -> "Invoice $reference · $total due via Pantopus"
            }
        }

        // ─── Tips (Wave A) ────────────────────────────────────────────

        /** A preset, no tip or Custom. A preset or no tip has its server total at once; Custom waits for [quoteCustomTip]. */
        fun selectTip(selection: InvoiceTipSelection) {
            val current = _tip.value ?: return
            customQuote?.cancel()
            _tip.value =
                current.copy(
                    selection = selection,
                    customQuote = if (selection == InvoiceTipSelection.Custom) current.customQuote else null,
                    quoting = false,
                    error = null,
                )
            publish()
        }

        fun setCustomTip(text: String) {
            val current = _tip.value ?: return
            customQuote?.cancel()
            _tip.value = current.copy(customText = text, customQuote = null, quoting = false, error = null)
            publish()
        }

        /** Prices the typed tip on the server (`POST …/quote`); its total is what Pay then sends. */
        fun quoteCustomTip() {
            val current = _tip.value ?: return
            val cents = MoneyText.centsFromDollars(current.customText)
            if (cents == null) {
                _tip.value = current.copy(error = "Enter a tip in dollars, like 12.50.")
                return
            }
            customQuote?.cancel()
            _tip.value = current.copy(quoting = true, error = null)
            customQuote =
                viewModelScope.launch {
                    val result = invoicesRepository.quoteInvoice(invoiceId, cents, couponId)
                    val latest = _tip.value ?: return@launch
                    _tip.value =
                        when (result) {
                            is NetworkResult.Success -> latest.copy(customQuote = result.data.pay, quoting = false)
                            is NetworkResult.Failure ->
                                latest.copy(
                                    quoting = false,
                                    error = result.error.moneyMessage("Couldn't price that tip. Please try again."),
                                )
                        }
                    publish()
                }
        }

        /** Tapped "Pay" — create the PaymentIntent, then ask the screen to present the sheet. */
        fun pay() {
            // One payment at a time: another tap while one is being made, or waits for the server's answer, does nothing.
            // While "I'm 18 or older" is being saved, the payment it asked for starts when that is done.
            if (_paymentStatus.value == InvoicePaymentStatus.Paying || _adultAsk.value?.confirming == true) return
            val current = invoice
            if (current == null || !Projection.isPayable(current.status)) {
                _paymentStatus.value = InvoicePaymentStatus.Declined(unpayableMessage(current))
                return
            }
            if (couponUnpriced) return priceCouponFirst(current)
            val tip = _tip.value
            // With tips on, Pay sends the choice and the total the payer saw; it stays off until there is one.
            val chosen = tip?.chosen
            if (tip != null && chosen == null) return
            // The total the payer saw goes with every payment the server quoted, tips or not.
            val expectedTotal = chosen?.second ?: quote?.totalCents
            _paymentStatus.value = InvoicePaymentStatus.Paying
            viewModelScope.launch {
                when (val result = invoicesRepository.payInvoice(invoiceId, chosen?.first, expectedTotal, couponId)) {
                    is NetworkResult.Success -> {
                        _adultAsk.value = null
                        _events.send(
                            InvoiceDetailEvent.PresentCheckout(
                                // The payer's saved cards come along, as in a chat and on a pay link.
                                PaymentIntentSheetParamsDto(
                                    clientSecret = result.data.clientSecret,
                                    paymentIntentId = result.data.paymentIntentId,
                                    customer = result.data.customerId,
                                    ephemeralKey = result.data.ephemeralKey,
                                    publishableKey = result.data.publishableKey,
                                ),
                            ),
                        )
                    }
                    is NetworkResult.Failure -> {
                        val fresh = if (expectedTotal != null) invoicesRepository.changedQuote(result.error) else null
                        if (fresh != null) {
                            // The total moved: show the server's new quote, with its words, and ask again.
                            showChangedQuote(fresh, tip, result.error.moneyMessage("The total changed. Check it and pay again."))
                            return@launch
                        }
                        if (asksAdult(result.error)) return@launch
                        _paymentStatus.value =
                            InvoicePaymentStatus.Declined(
                                result.error.displayMessage("Couldn't start this payment. Please try again."),
                            )
                        // A refused Pay (say, the invoice turned out to be paid already) re-reads the invoice.
                        if (result.error.code == HTTP_BAD_REQUEST || result.error.code == HTTP_CONFLICT) {
                            fetch(showLoading = false)
                        }
                    }
                }
            }
        }

        /** Asks for the coupon's price again; the payer sees the total with it off, and presses Pay again for that one. */
        private fun priceCouponFirst(current: BusinessInvoiceDto) {
            val tip = _tip.value
            _paymentStatus.value = InvoicePaymentStatus.Paying
            viewModelScope.launch {
                val priced = couponQuote(current)
                if (priced != null) {
                    showChangedQuote(priced, tip, "Your coupon is off the total now. Check it and pay again.")
                } else {
                    _paymentStatus.value =
                        if (couponUnpriced) InvoicePaymentStatus.Declined(COUPON_UNCHECKED) else InvoicePaymentStatus.Idle
                }
            }
        }

        /**
         * After 409 `QUOTE_CHANGED`: the server's fresh quote replaces the old one. The payer's choice stays (a preset
         * takes the fresh quote's own amounts for it, no tip its no-tip total) and a custom tip is priced again, so the
         * lines and the total always agree. Pay waits for the payer to press it again.
         */
        private fun showChangedQuote(
            fresh: InvoicePayQuoteDto,
            tip: InvoiceTipState?,
            message: String,
        ) {
            quote = fresh
            if (fresh.tipsOn && tip != null) {
                val selection = tip.selection?.takeIf { it !is InvoiceTipSelection.Preset || fresh.hasChoice(it.key) }
                _tip.value = InvoiceTipState(fresh, selection = selection, customText = tip.customText, error = message)
                _paymentStatus.value = InvoicePaymentStatus.Idle
                if (selection == InvoiceTipSelection.Custom) quoteCustomTip()
            } else {
                _tip.value = if (fresh.tipsOn) InvoiceTipState(fresh, error = message) else null
                _paymentStatus.value = if (fresh.tipsOn) InvoicePaymentStatus.Idle else InvoicePaymentStatus.Declined(message)
            }
            publish()
        }

        private fun InvoicePayQuoteDto.hasChoice(key: String): Boolean = tipChoices.any { it.key == key }

        /** Result of presenting PaymentSheet, mapped from Stripe in the screen. */
        fun onCheckoutOutcome(outcome: CheckoutOutcome) {
            when (outcome) {
                CheckoutOutcome.Paid -> {
                    _paymentStatus.value = InvoicePaymentStatus.Paying
                    viewModelScope.launch {
                        // The card was accepted — tell the server so the invoice
                        // flips to `paid`. The server may refuse at this moment
                        // (a total for money between people would be passed, the
                        // request was cancelled, the coupon was used elsewhere):
                        // nothing was taken then, and its sentence says so. Any
                        // other failure leaves the answer open (the Stripe webhook
                        // also reconciles): it reads as paid only if the re-read
                        // says `paid`.
                        val confirmed = invoicesRepository.confirmInvoicePayment(invoiceId)
                        val error = (confirmed as? NetworkResult.Failure)?.error
                        val refusal = error?.confirmRefusal()
                        // A coupon used on another purchase is gone: the invoice is read again without it.
                        if (error?.serverCode == COUPON_NO_LONGER_AVAILABLE) couponId = null
                        if (error == null) _paymentStatus.value = InvoicePaymentStatus.Paid
                        if (refusal != null) _paymentStatus.value = InvoicePaymentStatus.Declined(refusal)
                        fetch(showLoading = false).join()
                        if (error != null && refusal == null) {
                            _paymentStatus.value =
                                if (invoice?.status == "paid") InvoicePaymentStatus.Paid else InvoicePaymentStatus.Unconfirmed
                        }
                        money?.refreshToPayCount()
                    }
                }
                CheckoutOutcome.Canceled -> {
                    _paymentStatus.value = InvoicePaymentStatus.Canceled
                    // The payer backed out: the coupon the payment held is free again at once, not in ten minutes.
                    val offer = couponOfferId
                    if (couponId != null && offer != null) viewModelScope.launch { offers?.release(offer) }
                }
                is CheckoutOutcome.Declined ->
                    _paymentStatus.value =
                        InvoicePaymentStatus.Declined(outcome.message ?: "Your card was declined.")
            }
        }

        // ─── The verified review (Growth G2.3) ────────────────────────

        fun setReviewRating(value: Int) = _review.update { it?.copy(rating = value, error = null) }

        fun setReviewComment(value: String) = _review.update { it?.copy(comment = value.take(MAX_REVIEW_COMMENT), error = null) }

        /** Posts the stars and words with what the server said to send back; the card then says thanks in place. */
        fun postReview() {
            val repo = reviews ?: return
            val draft = _review.value ?: return
            val post = draft.post ?: return
            if (draft.posting || draft.reviewed || draft.rating !in 1..MAX_STARS) return
            _review.value = draft.copy(posting = true, error = null)
            viewModelScope.launch {
                val result = repo.reviewBusiness(post, draft.rating, draft.comment.trim().ifEmpty { null })
                val refusal = (result as? NetworkResult.Failure)?.error
                if (refusal == null) {
                    _review.value = draft.copy(posting = false, reviewed = true)
                } else {
                    reviewRefused(draft, refusal.serverCode, refusal.moneyMessage("Couldn't post your review. Try again."))
                }
            }
        }

        private fun reviewRefused(
            draft: InvoiceReviewState,
            code: String?,
            said: String,
        ) {
            if (code == REVIEW_ALREADY_REVIEWED) {
                // Their review is in already (posted from the chat or the business's page).
                _review.value = draft.copy(posting = false, reviewed = true)
            } else if (code != null && code in REVIEW_CLOSED_CODES) {
                // It can't be reviewed any more (refunded, closed): the card goes, with the server's words.
                _review.value = null
                _notice.tryEmit(said)
            } else {
                _review.value = draft.copy(posting = false, error = said)
            }
        }

        /**
         * Asks the server what this person can review at the business, once the invoice is paid and not refunded: this
         * invoice (or the quote it bills) listed draws the card, a review already there draws the thanks, and anything
         * else, an older server or a failed ask included, draws nothing.
         */
        private fun checkReview(current: BusinessInvoiceDto) {
            val repo = reviews ?: return
            val businessId = current.businessUserId?.takeIf { it.isNotBlank() && current.asksForReview }
            if (businessId == null) {
                reviewCheck?.cancel()
                _review.value = null
                return
            }
            if (reviewInHand()) return
            reviewCheck?.cancel()
            reviewCheck =
                viewModelScope.launch {
                    val answer = (repo.eligible(businessId) as? NetworkResult.Success)?.data ?: return@launch
                    if (!reviewInHand()) _review.value = reviewState(current, answer)
                }
        }

        /** What is being written, or was just posted, stays as it is. */
        private fun reviewInHand(): Boolean = _review.value?.let { it.posting || it.reviewed || it.rating > 0 } == true

        /** A business's invoice, paid and not refunded in full. */
        private val BusinessInvoiceDto.asksForReview: Boolean
            get() = status == "paid" && !isPersonRequest && state != "refunded"

        private fun reviewState(
            current: BusinessInvoiceDto,
            answer: ReviewEligibilityDto,
        ): InvoiceReviewState? {
            val opening =
                answer.eligible.firstOrNull { it.post?.get("invoice_id") == current.id }
                    ?: current.quoteId?.let { quoteId -> answer.eligible.firstOrNull { it.post?.get("quote_id") == quoteId } }
            val post = opening?.post
            return when {
                opening != null && post != null ->
                    InvoiceReviewState(
                        businessName = current.askerName,
                        post = post,
                        prompt = opening.prompt?.takeIf { it.isNotBlank() },
                        paidCustomer = opening.paidCustomer,
                    )
                // The card says "verified paying-customer review": only for one that is marked so.
                answer.myReview?.paidCustomer == true -> InvoiceReviewState(businessName = current.askerName, reviewed = true)
                else -> null
            }
        }

        /** Clear a result toast once the screen has shown it. */
        fun clearPaymentStatus() {
            _paymentStatus.value = InvoicePaymentStatus.Idle
        }

        private fun fetch(showLoading: Boolean): Job {
            if (showLoading) _state.value = ContentDetailUiState.Loading
            return viewModelScope.launch {
                when (val result = invoicesRepository.invoice(invoiceId)) {
                    is NetworkResult.Success -> {
                        invoice = result.data.invoice
                        val pay = couponQuote(result.data.invoice) ?: result.data.pay
                        if (couponUnpriced) _notice.tryEmit(COUPON_UNCHECKED)
                        quote = pay
                        _tip.value =
                            if (pay != null && pay.tipsOn && Projection.isPayable(result.data.invoice.status)) {
                                // A re-read keeps the payer's choice while the server's choices are the same.
                                _tip.value?.takeIf { it.quote == pay }?.copy(quoting = false) ?: InvoiceTipState(pay)
                            } else {
                                null
                            }
                        publish()
                        checkReview(result.data.invoice)
                    }
                    is NetworkResult.Failure ->
                        _state.value =
                            ContentDetailUiState.Error(
                                result.error.displayMessage("Couldn't load this invoice."),
                            )
                }
            }
        }

        /**
         * Wave E: the server's quote with the mail coupon taken off (a `coupon` line, the net total and tip choices
         * worked out from it), for an invoice that can still be paid. A coupon the server won't take here (a minimum
         * not met, another business's) is said once and dropped, and the invoice is as it would be without one. A check
         * that got no answer keeps the coupon ([couponUnpriced]).
         */
        private suspend fun couponQuote(current: BusinessInvoiceDto): InvoicePayQuoteDto? {
            couponUnpriced = false
            val coupon = couponId ?: return null
            if (!Projection.isPayable(current.status)) return null
            return when (val priced = invoicesRepository.quoteInvoice(invoiceId, 0, coupon)) {
                is NetworkResult.Success -> priced.data.pay
                is NetworkResult.Failure -> {
                    couponUnpriced = priced.error.mayPassLater
                    if (!couponUnpriced) {
                        couponId = null
                        _notice.tryEmit(priced.error.moneyMessage("That coupon can't be used on this invoice."))
                    }
                    null
                }
            }
        }

        private fun publish() {
            val current = invoice ?: return
            _state.value = ContentDetailUiState.Loaded(Projection.from(current, quote, _tip.value))
        }

        private fun unpayableMessage(invoice: BusinessInvoiceDto?): String =
            when {
                invoice == null -> "Couldn't load this invoice."
                invoice.refundNote != null -> "This invoice was paid. ${invoice.refundNote}"
                invoice.isRefunded -> "This invoice was refunded in full."
                invoice.status == "paid" -> "This invoice has already been paid."
                invoice.status == "void" -> "This invoice has been voided."
                else -> "This invoice isn't payable yet."
            }

        /**
         * Pure projection of a server invoice onto the A09.4 frame. Every
         * amount comes straight from the invoice's `…_cents` columns.
         */
        object Projection {
            /** Payable statuses, mirroring `backend/routes/businesses.js:4661`. */
            fun isPayable(status: String): Boolean = status in setOf("sent", "viewed", "overdue")

            /**
             * [pay] is the server's quote (Wave A) and [tip] the payer's tip choice; with neither, the invoice shows
             * exactly as it did before tips. The total, the lines and the Pay label then come from the quote.
             */
            fun from(
                invoice: BusinessInvoiceDto,
                pay: InvoicePayQuoteDto? = null,
                tip: InvoiceTipState? = null,
            ): ContentDetailContent {
                val isPaid = invoice.status == "paid" && !invoice.isRefunded
                val isVoid = invoice.status == "void"
                // The server's quote is the total whenever there is one (a fresh one after QUOTE_CHANGED included).
                val total = tip?.totalText ?: pay?.totalText?.takeIf { it.isNotBlank() } ?: money(invoice.totalCents)
                val businessName = invoice.askerName
                val fromPerson = invoice.isPersonRequest

                val modules = mutableListOf<ContentDetailModule>()
                modules +=
                    ContentDetailModule.FromTo(
                        id = "fromto",
                        from =
                            ContentDetailParty(
                                label = "From",
                                name = businessName,
                                sub = fromSub(fromPerson),
                                accent = fromAccent(fromPerson),
                            ),
                        to =
                            ContentDetailParty(
                                label = "To",
                                name = "You",
                                sub = "Personal",
                                accent = ContentDetailParty.Accent.Personal,
                            ),
                    )
                if (isPaid) {
                    modules += paidCallout(invoice)
                } else if (invoice.isRefunded) {
                    modules += refundedCallout(invoice)
                } else if (isVoid) {
                    modules +=
                        ContentDetailModule.Callout(
                            id = "invoice-void",
                            style = ContentDetailModule.Callout.Style.Banner,
                            tone = ContentDetailModule.Callout.Tone.Neutral,
                            icon = PantopusIcon.XCircle,
                            iconTone = ContentDetailModule.Callout.IconTone.Primary,
                            title = voidTitle(invoice),
                        )
                }
                // Money loop (Dec 3): the payer is told, in the server's words, that nothing is added to what they pay.
                noFeeCallout(isPayable(invoice.status), pay, tip)?.let { modules += it }
                modules += lineItems(invoice, isPaid, pay, tip)
                invoice.memo?.trim()?.takeIf { it.isNotEmpty() }?.let { memo ->
                    modules +=
                        ContentDetailModule.Description(
                            id = "note",
                            title = "Note from sender",
                            icon = null,
                            body = memo,
                        )
                }

                return ContentDetailContent(
                    kind = ContentDetailKind.Invoice,
                    statusPill = statusPill(invoice),
                    hero =
                        ContentDetailHero(
                            title = heroTitle(invoice, businessName),
                            monoId = monoId(invoice),
                            priceLine = total,
                            priceCaption = if (isPaid) null else "total · ${currencyCode(invoice)}",
                            priceTone =
                                if (isPaid) {
                                    ContentDetailHero.PriceTone.Success
                                } else {
                                    ContentDetailHero.PriceTone.Auto
                                },
                            priceTrailingLabel = if (isPaid) paidLabel(invoice) else null,
                            priceCheckDisc = isPaid,
                        ),
                    modules = modules,
                    dock = dock(invoice, total, isPaid, isVoid, tip),
                )
            }

            /** A person's request can be declined beside Pay; a business's invoice cannot. */
            private fun declineButton(invoice: BusinessInvoiceDto): ContentDetailDockButton? =
                ContentDetailDockButton(label = "Decline", icon = PantopusIcon.X).takeIf { invoice.isPersonRequest }

            private fun fromSub(person: Boolean): String = if (person) "Person" else "Business"

            private fun fromAccent(person: Boolean): ContentDetailParty.Accent =
                if (person) ContentDetailParty.Accent.Personal else ContentDetailParty.Accent.Business

            /** Paid, and how much of it was refunded since, if some was. */
            private fun paidCallout(invoice: BusinessInvoiceDto): ContentDetailModule.Callout {
                val refunded =
                    "${money(invoice.refundedCents)} of ${money(invoice.totalCents)} was refunded"
                        .takeIf { invoice.refund != null && invoice.refundedCents > 0 }
                val paidOn = shortDate(invoice.paidAt)?.let { "Paid on $it" }
                // Green and a check mark would say all is well while the bank has the money.
                val cameBack = invoice.refundNote != null
                return ContentDetailModule.Callout(
                    id = "invoice-paid",
                    style = ContentDetailModule.Callout.Style.Banner,
                    tone = if (cameBack) ContentDetailModule.Callout.Tone.Neutral else ContentDetailModule.Callout.Tone.Success,
                    icon = if (cameBack) PantopusIcon.Undo else PantopusIcon.CheckCircle,
                    iconTone =
                        if (cameBack) {
                            ContentDetailModule.Callout.IconTone.Primary
                        } else {
                            ContentDetailModule.Callout.IconTone.SuccessOutline
                        },
                    title = invoice.refundLabel ?: if (invoice.isPersonRequest) "Request paid" else "Invoice paid",
                    subtitle = listOfNotNull(refunded, paidOn).joinToString(" · ").withNote(invoice),
                )
            }

            private fun paidLabel(invoice: BusinessInvoiceDto): String = if (invoice.refund == null) "paid in full" else "paid"

            /** Paid, then refunded in full: what went back, and when it was paid. */
            private fun refundedCallout(invoice: BusinessInvoiceDto): ContentDetailModule.Callout =
                ContentDetailModule.Callout(
                    id = "invoice-refunded",
                    style = ContentDetailModule.Callout.Style.Banner,
                    tone = ContentDetailModule.Callout.Tone.Neutral,
                    icon = PantopusIcon.Undo,
                    iconTone = ContentDetailModule.Callout.IconTone.Primary,
                    title =
                        if (invoice.refundNote == null) {
                            "${money(invoice.totalCents)} was refunded in full"
                        } else {
                            invoice.refundLabel.orEmpty()
                        },
                    subtitle = shortDate(invoice.paidAt)?.let { "Paid on $it" }.orEmpty().withNote(invoice),
                )

            /** Refunded, all or in part. Once the bank sent it back the banner says how it stands: no button repeats it. */
            private fun refundedDock(invoice: BusinessInvoiceDto): ContentDetailDock =
                if (invoice.refundNote != null) {
                    ContentDetailDock(primary = ContentDetailDockButton("Share", PantopusIcon.Share, outlined = true))
                } else {
                    ContentDetailDock(
                        secondary = ContentDetailDockButton(label = "Share", icon = PantopusIcon.Share),
                        primary = ContentDetailDockButton(invoice.refundLabel.orEmpty(), PantopusIcon.Undo, enabled = false),
                    )
                }

            /** The bank's part of a refund stands first: it is what the payer has to know. */
            private fun String.withNote(invoice: BusinessInvoiceDto): String? =
                listOfNotNull(invoice.refundNote, ifEmpty { null }).joinToString("\n").ifEmpty { null }

            /** A closed invoice's banner: voided, or a person's request the payer declined or the asker cancelled. */
            private fun voidTitle(invoice: BusinessInvoiceDto): String =
                when {
                    !invoice.isPersonRequest -> "This invoice has been voided"
                    invoice.state == "declined" -> "You declined this request"
                    else -> "This request was cancelled"
                }

            /** The closed dock's words: "Invoice voided", or the server's word for a closed request. */
            private fun closedLabel(invoice: BusinessInvoiceDto): String =
                if (invoice.isPersonRequest) invoice.label?.takeIf { it.isNotBlank() } ?: "Closed" else "Invoice voided"

            /** The "No fee is added" callout while the invoice can still be paid; null otherwise or from an older server. */
            private fun noFeeCallout(
                payable: Boolean,
                pay: InvoicePayQuoteDto?,
                tip: InvoiceTipState?,
            ): ContentDetailModule.Callout? {
                if (!payable) return null
                val note = noFeeNote(pay, tip) ?: return null
                return ContentDetailModule.Callout(
                    id = "invoice-no-fee",
                    style = ContentDetailModule.Callout.Style.Banner,
                    tone = ContentDetailModule.Callout.Tone.Neutral,
                    icon = PantopusIcon.CheckCircle,
                    iconTone = ContentDetailModule.Callout.IconTone.Primary,
                    title = note,
                )
            }

            /**
             * The payer's "No fee is added. You pay $160.00." in the server's words (money loop, Dec 3): its sentence for
             * the total before a tip, a custom tip's own quote, or the chosen preset's server total "with your tip".
             */
            fun noFeeNote(
                pay: InvoicePayQuoteDto?,
                tip: InvoiceTipState?,
            ): String? {
                val base = pay?.noFeeText?.takeIf { it.isNotBlank() } ?: return null
                return when (tip?.selection) {
                    is InvoiceTipSelection.Preset ->
                        if ((tip.chosen?.first ?: 0) > 0) "No fee is added. You pay ${tip.totalText} with your tip." else base
                    InvoiceTipSelection.Custom -> tip.customQuote?.noFeeText?.takeIf { it.isNotBlank() } ?: base
                    else -> base
                }
            }

            private fun heroTitle(
                invoice: BusinessInvoiceDto,
                businessName: String,
            ): String {
                val named = invoice.lineItems.map { it.description.trim() }.filter { it.isNotEmpty() }
                return when {
                    named.size == 1 -> named.first()
                    invoice.isPersonRequest -> "Request from $businessName"
                    else -> "Invoice from $businessName"
                }
            }

            private fun monoId(invoice: BusinessInvoiceDto): String {
                val parts = mutableListOf(reference(invoice.id))
                shortDate(invoice.createdAt)?.let { parts += "issued $it" }
                if (invoice.status == "paid" || invoice.isRefunded) {
                    shortDate(invoice.paidAt)?.let { parts += "paid $it" }
                } else {
                    shortDate(invoice.dueDate, preservingDay = true)?.let { parts += "due $it" }
                }
                return parts.joinToString(" · ")
            }

            private fun partlyRefundedTone(invoice: BusinessInvoiceDto): ContentDetailPill.Tone =
                if (invoice.refundNote == null) ContentDetailPill.Tone.Info else ContentDetailPill.Tone.Neutral

            private fun statusPill(invoice: BusinessInvoiceDto): ContentDetailPill =
                when (invoice.refund?.wire ?: invoice.status) {
                    "refunded" ->
                        ContentDetailPill(
                            id = "status",
                            label = invoice.refundLabel ?: "Refunded",
                            icon = PantopusIcon.Undo,
                            tone = ContentDetailPill.Tone.Neutral,
                        )
                    "partly_refunded" ->
                        ContentDetailPill(
                            id = "status",
                            label = invoice.refundLabel ?: "Partly refunded",
                            icon = PantopusIcon.Undo,
                            tone = partlyRefundedTone(invoice),
                        )
                    "paid" ->
                        ContentDetailPill(
                            id = "status",
                            label = "Paid" + (shortDate(invoice.paidAt)?.let { " · $it" } ?: ""),
                            icon = PantopusIcon.CheckCircle,
                            tone = ContentDetailPill.Tone.Success,
                        )
                    "void" ->
                        ContentDetailPill(
                            id = "status",
                            label = "Voided",
                            icon = PantopusIcon.XCircle,
                            tone = ContentDetailPill.Tone.Error,
                        )
                    "overdue" ->
                        ContentDetailPill(
                            id = "status",
                            label = "Overdue" + (shortDate(invoice.dueDate, preservingDay = true)?.let { " · due $it" } ?: ""),
                            icon = PantopusIcon.AlertCircle,
                            tone = ContentDetailPill.Tone.Warning,
                        )
                    "viewed", "sent" ->
                        ContentDetailPill(
                            id = "status",
                            label = shortDate(invoice.dueDate, preservingDay = true)?.let { "Due $it" } ?: "Payment requested",
                            icon = PantopusIcon.Clock,
                            tone = ContentDetailPill.Tone.Info,
                        )
                    else ->
                        ContentDetailPill(
                            id = "status",
                            label = invoice.status.replaceFirstChar(Char::uppercase),
                            icon = PantopusIcon.Clock,
                            tone = ContentDetailPill.Tone.Neutral,
                        )
                }

            /**
             * Line-item table. The server stores a unit `amount_cents` +
             * `quantity` per row (no per-row total column), so the row total is
             * the same multiplication RN does — the invoice's own subtotal /
             * total are never recomputed here.
             */
            private fun lineItems(
                invoice: BusinessInvoiceDto,
                isPaid: Boolean,
                pay: InvoicePayQuoteDto?,
                tip: InvoiceTipState?,
            ): ContentDetailModule.LineItems {
                if (pay != null && pay.hasQuotedLines()) return quotedLineItems(invoice, isPaid, pay, tip)
                val rows =
                    invoice.lineItems.mapIndexed { index, item ->
                        ContentDetailLineItem(
                            id = "line-$index",
                            item = item.description,
                            qty = "${item.quantity}",
                            unit = money(item.amountCents),
                            total = money(item.amountCents * maxOf(item.quantity, 1)),
                        )
                    }
                // The platform fee is deducted from the business's payout, not
                // added to what the recipient owes (`businesses.js:4796`), so it
                // is never shown as a charge here. Subtotal only appears when it
                // differs from the total the server is billing.
                val fees =
                    if (invoice.subtotalCents != invoice.totalCents) {
                        listOf(ContentDetailSummaryRow("subtotal", "Subtotal", money(invoice.subtotalCents)))
                    } else {
                        emptyList()
                    }
                return ContentDetailModule.LineItems(
                    id = "items",
                    title = "Line items",
                    icon = PantopusIcon.File,
                    rows = rows,
                    fees = fees,
                    totalLabel = if (isPaid || invoice.isRefunded) "Paid" else "Total",
                    totalValue = pay?.totalText?.takeIf { it.isNotBlank() } ?: money(invoice.totalCents),
                    totalTone =
                        if (isPaid) {
                            ContentDetailModule.LineItems.TotalTone.Success
                        } else {
                            ContentDetailModule.LineItems.TotalTone.Primary
                        },
                )
            }

            /** A quote with a tax line, a tip offered or a tip paid draws its own lines; otherwise the table is as before. */
            private fun InvoicePayQuoteDto.hasQuotedLines(): Boolean = tipsOn || taxCents > 0 || tipCents > 0 || coupon != null

            /** The line table with the server's quote lines (subtotal, tax, the chosen tip) and its total. */
            private fun quotedLineItems(
                invoice: BusinessInvoiceDto,
                isPaid: Boolean,
                pay: InvoicePayQuoteDto,
                tip: InvoiceTipState?,
            ): ContentDetailModule.LineItems {
                val rows =
                    invoice.lineItems.mapIndexed { index, item ->
                        ContentDetailLineItem(
                            id = "line-$index",
                            item = item.description,
                            qty = "${item.quantity}",
                            unit = money(item.amountCents),
                            total = money(item.amountCents * maxOf(item.quantity, 1)),
                        )
                    }
                val shown = tip?.customQuote?.takeIf { tip.selection == InvoiceTipSelection.Custom } ?: pay
                val fees =
                    shown.lines
                        // While the payer chooses, the tip line is the chosen one, drawn once below.
                        .filter { it.key != "total" && (tip == null || it.key != "tip") }
                        .map { ContentDetailSummaryRow(it.key, it.label, it.text) }
                        .toMutableList()
                // The chosen tip in the server's words: a preset's label and amount, or the custom quote's own tip line.
                tip?.tipText?.let { fees += ContentDetailSummaryRow("tip", "Tip", it) }
                val totalLine = shown.lines.firstOrNull { it.key == "total" }
                return ContentDetailModule.LineItems(
                    id = "items",
                    title = "Line items",
                    icon = PantopusIcon.File,
                    rows = rows,
                    fees = fees,
                    totalLabel = totalLine?.label ?: if (isPaid || invoice.isRefunded) "Paid" else "Total",
                    totalValue = tip?.totalText ?: shown.totalText,
                    totalTone =
                        if (isPaid) {
                            ContentDetailModule.LineItems.TotalTone.Success
                        } else {
                            ContentDetailModule.LineItems.TotalTone.Primary
                        },
                )
            }

            private fun dock(
                invoice: BusinessInvoiceDto,
                total: String,
                isPaid: Boolean,
                isVoid: Boolean,
                tip: InvoiceTipState?,
            ): ContentDetailDock =
                when {
                    // With tips on, Pay waits for a choice and then says the server's total for it.
                    tip != null && isPayable(invoice.status) && tip.chosen == null ->
                        ContentDetailDock(
                            secondary = null,
                            primary =
                                ContentDetailDockButton(label = "Choose a tip to pay", icon = PantopusIcon.CreditCard, enabled = false),
                        )
                    isPaid && invoice.refund != null -> refundedDock(invoice)
                    isPaid ->
                        ContentDetailDock(
                            secondary = ContentDetailDockButton(label = "Share", icon = PantopusIcon.Share),
                            primary =
                                ContentDetailDockButton(
                                    label = "Paid in full",
                                    icon = PantopusIcon.CheckCircle,
                                    enabled = false,
                                ),
                        )
                    invoice.isRefunded -> refundedDock(invoice)
                    isVoid ->
                        ContentDetailDock(
                            secondary = null,
                            primary =
                                ContentDetailDockButton(
                                    label = closedLabel(invoice),
                                    icon = PantopusIcon.XCircle,
                                    enabled = false,
                                ),
                        )
                    isPayable(invoice.status) ->
                        ContentDetailDock(
                            // A person's request can be declined beside Pay (money loop, Dec 3).
                            secondary = declineButton(invoice),
                            primary = ContentDetailDockButton(label = "Pay $total", icon = PantopusIcon.CreditCard),
                        )
                    else ->
                        ContentDetailDock(
                            secondary = null,
                            primary =
                                ContentDetailDockButton(
                                    label = "Not payable yet",
                                    icon = PantopusIcon.Clock,
                                    enabled = false,
                                ),
                        )
                }

            /** Short, human reference for an invoice UUID — first block, upper-cased. */
            fun reference(invoiceId: String): String = invoiceId.substringBefore('-').take(8).uppercase(Locale.US)

            fun currencyCode(invoice: BusinessInvoiceDto): String =
                invoice.currency?.trim()?.takeIf { it.isNotEmpty() }?.uppercase(Locale.US) ?: "USD"

            private val centsFormat: NumberFormat =
                NumberFormat.getNumberInstance(Locale.US).apply {
                    minimumFractionDigits = 2
                    maximumFractionDigits = 2
                    isGroupingUsed = true
                }

            /**
             * Integer cents → `"$1,284.50"`. Formatting only — no rounding or
             * re-derivation of the server's amount.
             */
            fun money(cents: Int): String = "$" + centsFormat.format(cents / 100.0)

            private val shortDateFormat: DateTimeFormatter =
                DateTimeFormatter.ofPattern("MMM d", Locale.US)

            /**
             * ISO-8601 timestamp → `"Dec 14"`; null when absent or unparseable
             * (the caller then omits that clause entirely). A due date is a calendar day stored as midnight UTC, so
             * [preservingDay] reads it in UTC to keep its day (as iOS does); in US time zones it showed the day before.
             */
            fun shortDate(
                raw: String?,
                preservingDay: Boolean = false,
            ): String? {
                if (raw.isNullOrEmpty()) return null
                val instant =
                    runCatching { Instant.parse(raw) }.getOrNull()
                        ?: runCatching { OffsetDateTime.parse(raw).toInstant() }.getOrNull()
                        ?: return null
                return shortDateFormat.format(instant.atZone(if (preservingDay) ZoneOffset.UTC else ZoneId.systemDefault()))
            }
        }
    }
