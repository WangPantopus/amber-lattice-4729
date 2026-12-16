@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.pay

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.CheckoutSheetDto
import app.pantopus.android.data.api.models.businesses.CounterPayRequest
import app.pantopus.android.data.api.models.businesses.InvoicePayQuoteDto
import app.pantopus.android.data.api.models.businesses.PaidScreenDto
import app.pantopus.android.data.api.models.businesses.PayLinkItemDto
import app.pantopus.android.data.api.models.businesses.PayLinkTipRequest
import app.pantopus.android.data.api.models.businesses.PayeeBusinessDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.businesses.BusinessInvoicesRepository
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.data.businesses.COUPON_NO_LONGER_AVAILABLE
import app.pantopus.android.data.businesses.confirmRefusal
import app.pantopus.android.data.businesses.mayPassLater
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.mailoffers.MailOffersRepository
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.data.paylinks.PayLinksRepository
import app.pantopus.android.data.paylinks.PendingCheckout
import app.pantopus.android.data.paylinks.PendingCheckoutStore
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.contentdetail.GigOpenChatEvent
import app.pantopus.android.ui.screens.contentdetail.InvoiceTipSelection
import app.pantopus.android.ui.screens.contentdetail.InvoiceTipState
import app.pantopus.android.ui.screens.settings.payments.CheckoutOutcome
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

data class PayCheckoutUi(
    val loading: Boolean = true,
    /** The page can't be paid: why, in the server's words. [canRetry] when asking again may answer otherwise. */
    val closed: String? = null,
    val canRetry: Boolean = false,
    val business: PayeeBusinessDto? = null,
    /** At the counter the payer types the amount; a link brings its own lines. */
    val isCounter: Boolean = true,
    val amountText: String = "",
    val memo: String = "",
    val items: List<PayLinkItemDto> = emptyList(),
    val linkMemo: String? = null,
    val quote: InvoicePayQuoteDto? = null,
    val quoting: Boolean = false,
    val tip: InvoiceTipState? = null,
    val paying: Boolean = false,
    /** The card went through, or may have, and the server hasn't said so yet: nothing can be paid again meanwhile. */
    val unheard: Boolean = false,
    val checking: Boolean = false,
    val error: String? = null,
    val paid: PaidScreenDto? = null,
) {
    /** The tip and total Pay would send; null until there is a server total for what is chosen. */
    val chosen: Pair<Int, Int>?
        get() {
            val priced = quote ?: return null
            return if (tip != null) tip.chosen else priced.tipCents to priced.totalCents
        }

    val totalText: String? get() = tip?.takeIf { it.chosen != null }?.totalText ?: quote?.totalText

    val canPay: Boolean get() = chosen != null && !paying && !unheard && !checking && !quoting && paid == null
}

/**
 * Paying a business at its counter (`/pay/b/<username>`) or by its payment link (`/pay/<token>`), in the app.
 *
 * Every amount is the server's. What is being paid is written on the phone before the server is asked for it
 * ([PendingCheckoutStore]), under an id that answers the same invoice however often it is sent: two taps, a retry or an
 * app that is killed while paying come back to one payment. Opening the page again asks the server what became of it
 * before anything else can be paid.
 */
@HiltViewModel
class PayCheckoutViewModel
    @Inject
    constructor(
        savedStateHandle: SavedStateHandle,
        private val payLinks: PayLinksRepository,
        private val invoices: BusinessInvoicesRepository,
        private val businesses: BusinessesRepository,
        private val offers: MailOffersRepository,
        private val pending: PendingCheckoutStore,
        auth: AuthRepository,
    ) : ViewModel() {
        private val username: String? = savedStateHandle.get<String>(PayRoutes.ARG_USERNAME)?.takeIf { it.isNotBlank() }
        private val token: String? = savedStateHandle.get<String>(PayRoutes.ARG_TOKEN)?.takeIf { it.isNotBlank() }
        private var couponId: String? = savedStateHandle.get<String>(PayRoutes.ARG_COUPON)?.takeIf { it.isNotBlank() }
        private val offerId: String? = savedStateHandle.get<String>(PayRoutes.ARG_OFFER)?.takeIf { it.isNotBlank() }

        private val accountId: String = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id.orEmpty()
        private val subject: String = token?.let { "link:$it" } ?: "counter:${username.orEmpty().lowercase()}"

        private val _ui = MutableStateFlow(PayCheckoutUi(isCounter = token == null))
        val ui: StateFlow<PayCheckoutUi> = _ui.asStateFlow()

        private val _sheet = MutableStateFlow<CheckoutSheetDto?>(null)

        /** The payment sheet to bring up. It waits here until the screen has shown it, so turning the phone doesn't lose it. */
        val sheet: StateFlow<CheckoutSheetDto?> = _sheet.asStateFlow()

        private val _chats = MutableSharedFlow<GigOpenChatEvent>(extraBufferCapacity = 1)
        val chats: SharedFlow<GigOpenChatEvent> = _chats.asSharedFlow()

        private var businessId: String? = null
        private var quoteJob: Job? = null
        private var loadJob: Job? = null

        /** The sheet said the card went through: only the server's word is missing, and "not complete yet" isn't a no. */
        private var cardTaken = false

        /** A coupon is held for a payment that was started here. */
        private var couponHeld = false

        init {
            load()
        }

        fun load() {
            loadJob?.cancel()
            _ui.update { it.copy(loading = true, closed = null, error = null) }
            loadJob =
                viewModelScope.launch {
                    val started = withContext(Dispatchers.IO) { pending.read(accountId, subject) }
                    if (token != null) loadLink(token, started) else loadCounter(started)
                }
        }

        private suspend fun loadCounter(started: PendingCheckout?) {
            when (val result = payLinks.counter(username.orEmpty())) {
                is NetworkResult.Failure -> close(result.error, "This business isn't on Pantopus.")
                is NetworkResult.Success -> {
                    val page = result.data
                    businessId = page.business.id
                    _ui.update { it.copy(business = page.business) }
                    // What was started here last comes first: it may have gone through.
                    if (started?.invoiceId != null && settled(started)) return
                    if (!page.takesPayment) {
                        val why = page.checkout?.text ?: "${page.business.name ?: "This business"} isn't taking payments here right now."
                        _ui.update { it.copy(loading = false, closed = why, canRetry = page.checkout == null) }
                        return
                    }
                    _ui.update { it.copy(loading = false) }
                    if (started != null && started.amountCents > 0) {
                        _ui.update { it.copy(amountText = MoneyText.dollarsField(started.amountCents), memo = started.memo) }
                        requote(wait = false)
                    }
                }
            }
        }

        private suspend fun loadLink(
            token: String,
            started: PendingCheckout?,
        ) {
            when (val result = payLinks.link(token)) {
                is NetworkResult.Failure -> close(result.error, "This payment link isn't available.")
                is NetworkResult.Success -> {
                    val page = result.data
                    _ui.update {
                        it.copy(
                            business = page.business,
                            items = page.lineItems,
                            linkMemo = page.memo?.takeIf(String::isNotBlank),
                        )
                    }
                    if (page.paidScreen != null) return showPaid(page.paidScreen)
                    if (page.status == "open" && started != null && settled(started)) return
                    val quote = page.pay
                    val refused = page.checkout?.takeIf { it.state != null && it.state != "available" }
                    val why =
                        when {
                            page.status == "paid" -> "This has already been paid."
                            page.status == "void" -> "This payment request was cancelled by the business."
                            page.status != "open" || quote == null -> "This payment link isn't available."
                            else -> refused?.text
                        }
                    if (why != null || quote == null) {
                        _ui.update { it.copy(loading = false, closed = why, canRetry = refused?.state == "held_by_someone_else") }
                        return
                    }
                    showQuote(quote)
                    _ui.update { it.copy(loading = false) }
                    if (couponId != null) requote(wait = false)
                }
            }
        }

        private fun close(
            error: NetworkError,
            notFound: String,
        ) {
            val missing = error is NetworkError.NotFound || error.serverCode == "unavailable"
            _ui.update {
                it.copy(
                    loading = false,
                    closed = if (missing) notFound else error.moneyMessage("Couldn't load this page. Check your connection and try again."),
                    canRetry = !missing,
                )
            }
        }

        /**
         * Asks what became of a payment started earlier. True when that is all there is to show: it went through, or the
         * server can't say yet. False when it never did: the same payment can be finished from here.
         */
        private suspend fun settled(started: PendingCheckout): Boolean =
            when (val result = confirm(started.invoiceId)) {
                is NetworkResult.Success -> {
                    showPaid(result.data)
                    true
                }
                is NetworkResult.Failure ->
                    when {
                        result.error.confirmRefusal() != null -> {
                            withContext(Dispatchers.IO) { pending.clear(accountId, subject) }
                            false
                        }
                        result.error.mayPassLater -> {
                            _ui.update { it.copy(loading = false, unheard = true) }
                            true
                        }
                        else -> false
                    }
            }

        private suspend fun confirm(invoiceId: String?): NetworkResult<PaidScreenDto> =
            if (token != null) payLinks.confirmLink(token) else payLinks.confirmCounter(invoiceId.orEmpty())

        // ---- the amount, the note and the tip ----

        /** A comma stays as typed: [MoneyText.centsFromDollars] reads "12,50" as 12.50, never as 1250. */
        fun setAmount(text: String) {
            if (_ui.value.paying) return
            val typed = text.filter { c -> c.isDigit() || c == '.' || c == ',' }.take(MAX_AMOUNT_TEXT)
            _ui.update { it.copy(amountText = typed, error = null) }
            requote(wait = true)
        }

        fun setMemo(text: String) = _ui.update { if (it.paying) it else it.copy(memo = text.take(MAX_MEMO)) }

        fun selectTip(selection: InvoiceTipSelection) =
            _ui.update { ui ->
                val tip = ui.tip ?: return@update ui
                ui.copy(
                    tip =
                        tip.copy(
                            selection = selection,
                            customQuote = tip.customQuote.takeIf { selection == InvoiceTipSelection.Custom },
                            quoting = false,
                            error = null,
                        ),
                    error = null,
                )
            }

        fun setCustomTip(text: String) =
            _ui.update { ui ->
                ui.copy(
                    tip = ui.tip?.copy(customText = text, customQuote = null, error = null),
                )
            }

        /** Prices the typed tip on the server; its total is what Pay then sends. */
        fun quoteCustomTip() {
            val tip = _ui.value.tip ?: return
            val cents = MoneyText.centsFromDollars(tip.customText)
            if (cents == null) {
                _ui.update { it.copy(tip = tip.copy(error = "Enter a tip in dollars, like 12.50.")) }
                return
            }
            _ui.update { it.copy(tip = tip.copy(quoting = true, error = null)) }
            viewModelScope.launch {
                val result = quote(cents)
                _ui.update { ui ->
                    val now = ui.tip?.takeIf { it.customText == tip.customText } ?: return@update ui
                    ui.copy(
                        tip =
                            when (result) {
                                is NetworkResult.Success -> now.copy(customQuote = result.data, quoting = false)
                                is NetworkResult.Failure ->
                                    now.copy(
                                        quoting = false,
                                        error = result.error.moneyMessage("Couldn't price that tip. Please try again."),
                                    )
                            },
                    )
                }
            }
        }

        private suspend fun quote(tipCents: Int): NetworkResult<InvoicePayQuoteDto> {
            val link = token
            return if (link != null) {
                payLinks.quoteLink(link, PayLinkTipRequest(tipCents, offerRedemptionId = couponId))
            } else {
                payLinks.quoteCounter(
                    businessId.orEmpty(),
                    CounterPayRequest(amountCents = amountCents() ?: 0, tipCents = tipCents, offerRedemptionId = couponId),
                )
            }
        }

        private fun amountCents(): Int? = MoneyText.centsFromDollars(_ui.value.amountText)?.takeIf { it > 0 }

        /** Prices what is typed, a moment after the typing stops. */
        private fun requote(wait: Boolean) {
            quoteJob?.cancel()
            if (token == null && amountCents() == null) {
                _ui.update { it.copy(quote = null, tip = null, quoting = false) }
                return
            }
            _ui.update { it.copy(quoting = true) }
            quoteJob =
                viewModelScope.launch {
                    if (wait) delay(TYPING_MS)
                    when (val result = quote(0)) {
                        is NetworkResult.Success -> showQuote(result.data)
                        is NetworkResult.Failure -> quoteRefused(result.error)
                    }
                }
        }

        /** "Try again", after the price couldn't be had. */
        fun priceAgain() {
            _ui.update { it.copy(error = null) }
            requote(wait = false)
        }

        private fun quoteRefused(error: NetworkError) {
            if (couponId != null && !error.mayPassLater && error.serverCode != "VALIDATION") {
                // The coupon isn't for this payment: the amount is priced without it, and why is said once.
                couponId = null
                requote(wait = false)
                _ui.update { it.copy(error = error.moneyMessage("That coupon can't be used here.")) }
                return
            }
            _ui.update {
                it.copy(
                    quote = null,
                    tip = null,
                    quoting = false,
                    error = error.moneyMessage("Couldn't price this. Check your connection and try again."),
                )
            }
        }

        private fun showQuote(
            fresh: InvoicePayQuoteDto,
            message: String? = null,
        ) = _ui.update { ui ->
            val before = ui.tip
            val kept =
                before?.selection?.takeIf {
                        picked ->
                    picked !is InvoiceTipSelection.Preset || fresh.tipChoices.any { it.key == picked.key }
                }
            ui.copy(
                quote = fresh,
                quoting = false,
                // A custom tip was priced for the old amount: it is asked again.
                tip =
                    InvoiceTipState(
                        fresh,
                        selection = kept.takeIf { it != InvoiceTipSelection.Custom },
                        customText = before?.customText.orEmpty(),
                    )
                        .takeIf { fresh.tipsOn },
                error = message ?: ui.error,
            )
        }

        // ---- paying ----

        /** One payment at a time: the button is off from the first tap until it is settled. */
        fun pay() {
            val ui = _ui.value
            val chosen = ui.chosen
            if (!ui.canPay || chosen == null) return
            _ui.update { it.copy(paying = true, error = null) }
            viewModelScope.launch {
                val checkout = withContext(Dispatchers.IO) { record(ui) }
                when (val result = start(checkout, chosen)) {
                    is NetworkResult.Success -> {
                        val invoiceId = result.data.invoiceId
                        if (invoiceId != null) {
                            withContext(Dispatchers.IO) { pending.save(accountId, subject, checkout.copy(invoiceId = invoiceId)) }
                        }
                        couponHeld = couponId != null
                        _sheet.value = result.data
                    }
                    is NetworkResult.Failure -> startRefused(result.error, checkout)
                }
            }
        }

        /** The payment as it is kept: the one already started while its amount and note are the same, else a new one. */
        private fun record(ui: PayCheckoutUi): PendingCheckout {
            val amount = if (ui.isCounter) MoneyText.centsFromDollars(ui.amountText) ?: 0 else 0
            val memo = if (ui.isCounter) ui.memo.trim() else ""
            val before = pending.read(accountId, subject)?.takeIf { !it.paid && it.amountCents == amount && it.memo == memo }
            return (before ?: PendingCheckout(amountCents = amount, memo = memo)).also { pending.save(accountId, subject, it) }
        }

        private suspend fun start(
            checkout: PendingCheckout,
            chosen: Pair<Int, Int>,
        ): NetworkResult<CheckoutSheetDto> {
            val (tip, total) = chosen
            offerId?.takeIf { couponId != null }?.let { offers.awaitRelease(it) }
            val link = token
            return if (link != null) {
                payLinks.payLink(link, PayLinkTipRequest(tip, total, couponId))
            } else {
                payLinks.payCounter(
                    businessId.orEmpty(),
                    CounterPayRequest(
                        amountCents = checkout.amountCents,
                        tipCents = tip,
                        memo = checkout.memo.ifEmpty { null },
                        expectedTotalCents = total,
                        offerRedemptionId = couponId,
                        clientRequestId = checkout.requestId,
                    ),
                )
            }
        }

        private suspend fun startRefused(
            error: NetworkError,
            checkout: PendingCheckout,
        ) {
            val fresh = invoices.changedQuote(error)
            when {
                fresh != null -> {
                    _ui.update { it.copy(paying = false) }
                    showQuote(fresh, error.moneyMessage("The total changed. Check it and pay again."))
                }
                // An earlier try went through after all: its green screen, never a second payment.
                error.serverCode.equals("already_paid", ignoreCase = true) -> {
                    if (token != null || checkout.invoiceId != null) settle(checkout.invoiceId) else refuse(error)
                }
                error.serverCode == "COUNTER_REQUEST_REUSED" -> {
                    withContext(Dispatchers.IO) { pending.clear(accountId, subject) }
                    _ui.update { it.copy(paying = false, error = "That didn't start. Tap Pay again.") }
                }
                else -> refuse(error)
            }
        }

        private fun refuse(error: NetworkError) {
            if (error.serverCode == COUPON_NO_LONGER_AVAILABLE) {
                couponId = null
                requote(wait = false)
            }
            _ui.update { it.copy(paying = false, error = error.moneyMessage("Couldn't start this payment. Please try again.")) }
        }

        fun sheetShown() {
            _sheet.value = null
        }

        /** What the payment sheet said. Only the server's answer makes it paid. */
        fun onOutcome(outcome: CheckoutOutcome) {
            when (outcome) {
                CheckoutOutcome.Paid ->
                    viewModelScope.launch {
                        cardTaken = true
                        val invoiceId = withContext(Dispatchers.IO) { pending.read(accountId, subject)?.invoiceId }
                        settle(invoiceId)
                    }
                CheckoutOutcome.Canceled -> {
                    _ui.update { it.copy(paying = false) }
                    letCouponGo()
                }
                is CheckoutOutcome.Declined -> viewModelScope.launch { sheetFailed(outcome.message) }
            }
        }

        /**
         * The sheet ended with an error. The card may have gone through all the same (a lost answer reads as an error), so
         * the server says before anything else can be paid here.
         */
        private suspend fun sheetFailed(message: String?) {
            _ui.update { it.copy(checking = true) }
            val invoiceId = withContext(Dispatchers.IO) { pending.read(accountId, subject)?.invoiceId }
            when (val result = confirm(invoiceId)) {
                is NetworkResult.Success -> showPaid(result.data)
                is NetworkResult.Failure -> {
                    if (refusedToConfirm(result.error)) return
                    val unheard = result.error.mayPassLater
                    _ui.update {
                        it.copy(
                            paying = false,
                            checking = false,
                            unheard = unheard,
                            error = if (unheard) null else message ?: "Your card was declined. Nothing was taken.",
                        )
                    }
                }
            }
        }

        private fun letCouponGo() {
            val offer = offerId?.takeIf { couponHeld } ?: return
            couponHeld = false
            offers.releaseDetached(offer)
        }

        /** Asks the server until it says the payment went through, a few times; then the payer can ask again. */
        private suspend fun settle(invoiceId: String?) {
            _ui.update { it.copy(checking = true, error = null) }
            for (attempt in 0 until CONFIRM_TRIES) {
                if (attempt > 0) delay(CONFIRM_EVERY_MS)
                when (val result = confirm(invoiceId)) {
                    is NetworkResult.Success -> return showPaid(result.data)
                    is NetworkResult.Failure -> if (refusedToConfirm(result.error)) return
                }
            }
            _ui.update { it.copy(paying = false, checking = false, unheard = true) }
        }

        /** True when the server refused this payment: nothing was taken and it is over, so the next one is a new one. */
        private suspend fun refusedToConfirm(error: NetworkError): Boolean {
            val refusal = error.confirmRefusal() ?: return false
            if (error.serverCode == COUPON_NO_LONGER_AVAILABLE) couponId = null
            withContext(Dispatchers.IO) { pending.clear(accountId, subject) }
            _ui.update { it.copy(paying = false, checking = false, unheard = false, error = refusal) }
            requote(wait = false)
            return true
        }

        /** "Check again", while the server hasn't said. */
        fun checkAgain() {
            if (_ui.value.checking) return
            viewModelScope.launch {
                val started = withContext(Dispatchers.IO) { pending.read(accountId, subject) }
                _ui.update { it.copy(checking = true) }
                when (val result = confirm(started?.invoiceId)) {
                    is NetworkResult.Success -> showPaid(result.data)
                    is NetworkResult.Failure -> {
                        val refusal = result.error.confirmRefusal()
                        if (refusal != null) withContext(Dispatchers.IO) { pending.clear(accountId, subject) }
                        // It never went through: the same payment can be finished from the page.
                        val over = refusal != null || (!cardTaken && !result.error.mayPassLater)
                        _ui.update { it.copy(checking = false, unheard = !over) }
                        if (over) load()
                        refusal?.let { words -> _ui.update { it.copy(error = words) } }
                    }
                }
            }
        }

        private suspend fun showPaid(screen: PaidScreenDto) {
            couponHeld = false
            couponId = null
            cardTaken = false
            withContext(Dispatchers.IO) {
                val started = pending.read(accountId, subject) ?: PendingCheckout()
                pending.save(
                    accountId,
                    subject,
                    started.copy(paid = true, invoiceId = screen.invoiceId ?: started.invoiceId, at = System.currentTimeMillis()),
                )
            }
            _ui.update {
                it.copy(loading = false, closed = null, paying = false, checking = false, unheard = false, error = null, paid = screen)
            }
        }

        /** The payer is done with the green screen; the receipt stays in their account. */
        fun done() = pending.clear(accountId, subject)

        /** Pays the same counter again: a new payment, from an empty page. */
        fun payAgain() {
            pending.clear(accountId, subject)
            _ui.value = PayCheckoutUi(business = _ui.value.business, loading = false)
            load()
        }

        /** "Something's wrong with this payment": the chat with the business, the server's words in its box. */
        fun reportProblem() {
            val problem = _ui.value.paid?.problem ?: return
            val id = problem.businessUserId ?: businessId ?: return
            val name = _ui.value.business?.name ?: _ui.value.paid?.businessName ?: "Business"
            viewModelScope.launch {
                when (val result = businesses.startInquiry(id, source = "business_page")) {
                    is NetworkResult.Success ->
                        _chats.emit(
                            GigOpenChatEvent(
                                roomId = result.data.roomId,
                                displayName = name,
                                initials = name.split(" ").take(2).mapNotNull { it.firstOrNull()?.toString() }.joinToString("").uppercase(),
                                verified = _ui.value.business?.verified == true,
                                draftText = problem.prefill,
                            ),
                        )
                    is NetworkResult.Failure ->
                        _ui.update {
                            it.copy(
                                error = result.error.moneyMessage("Couldn't open the chat. Try again."),
                            )
                        }
                }
            }
        }

        override fun onCleared() {
            // Left without paying: the coupon is free again at once, not in ten minutes.
            if (_ui.value.paid == null && !_ui.value.unheard) letCouponGo()
        }

        private companion object {
            const val MAX_AMOUNT_TEXT = 9
            const val MAX_MEMO = 60
            const val TYPING_MS = 500L
            const val CONFIRM_TRIES = 3
            const val CONFIRM_EVERY_MS = 2_000L
        }
    }
