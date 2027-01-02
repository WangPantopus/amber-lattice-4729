@file:Suppress("PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.money

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.search.searchFailure
import app.pantopus.android.data.api.models.businesses.BusinessMoneyHubDto
import app.pantopus.android.data.api.models.businesses.CounterQrDto
import app.pantopus.android.data.api.models.businesses.CreateBusinessInvoiceLineItem
import app.pantopus.android.data.api.models.businesses.CreateBusinessInvoiceRequest
import app.pantopus.android.data.api.models.businesses.CreatePayLinkRequest
import app.pantopus.android.data.api.models.businesses.InvoiceRecipientDto
import app.pantopus.android.data.api.models.money.BusinessInvoiceQuoteRequest
import app.pantopus.android.data.api.models.money.SenderQuoteDto
import app.pantopus.android.data.api.models.money.SenderQuoteLineItem
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessFinanceRepository
import app.pantopus.android.data.businesses.BusinessMoneyRepository
import app.pantopus.android.data.businesses.BusinessTeamRepository
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.money.MoneyRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.util.UUID
import javax.inject.Inject

/** Nav arg every Money route carries: the business User UUID. */
const val SEND_MONEY_BUSINESS_ID_KEY = "businessId"

/** The send sheet's three ways to ask for money. */
enum class SendTab(val label: String) {
    Named("Named customer"),
    PayLink("Pay-link"),
    Counter("Counter QR"),
}

/**
 * One editable line item in the send sheet — strings, because the fields
 * are free text until submit.
 */
data class InvoiceLineItemDraft(
    val key: Long,
    val description: String = "",
    /** Dollars as typed, e.g. "125.50". */
    val amount: String = "",
    val quantity: String = "1",
)

/** What the sheet shows about the Money switches while they load. */
sealed interface SendHubState {
    data object Loading : SendHubState

    data class Ready(val hub: BusinessMoneyHubDto) : SendHubState

    data class Failed(val message: String) : SendHubState
}

/** The send sheet's fee block: the server's last quote, whether a newer one is on its way, or why none came. */
data class SendQuoteUi(
    val quote: SenderQuoteDto? = null,
    val loading: Boolean = false,
    val error: String? = null,
)

/** What a pay-link for a guest's booking starts with (Wave C). */
data class BookingPayLink(
    val bookingId: String,
    val label: String,
    val amountCents: Int,
    val guestName: String? = null,
    val guestEmail: String? = null,
    /** A walk-in: the code is scanned at the shop, and nothing offers to send it. */
    val atShop: Boolean = false,
)

/** A pay-link the business just made, to copy, share or show as a QR. */
data class MadePayLink(
    val url: String,
    val totalText: String,
    /** "Emailed to …", or the server's reason it wasn't. */
    val emailLine: String?,
    val emailSent: Boolean,
)

/**
 * The send sheet (Wave A): a named invoice to someone the business knows, a single-use pay-link (optionally emailed
 * once), or the business's counter QR. Hosted by the Money hub, the Invoices list and People you know, each with its
 * own copy. The server prices everything; the sheet sends line items in whole cents, an optional tax line and whether
 * a tip is offered. One `client_request_id` per draft, kept across retries, so a lost reply never sends twice.
 */
@HiltViewModel
class SendMoneyViewModel
    @Inject
    constructor(
        private val finance: BusinessFinanceRepository,
        private val money: BusinessMoneyRepository,
        private val team: BusinessTeamRepository,
        private val quotes: MoneyRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        /** The route's business; a host outside the business's screens (its chat with a customer) [bind]s one instead. */
        private var businessId: String = savedStateHandle.get<String>(SEND_MONEY_BUSINESS_ID_KEY).orEmpty()

        /**
         * Whether "Set up payouts" may open the payout screen, for a host that [bind]s the business: only its owner may
         * (`requirePrimaryOwner`). Hosts inside the business's screens pass their own access instead.
         */
        private val _boundCanOpenPayouts = MutableStateFlow(false)
        val boundCanOpenPayouts: StateFlow<Boolean> = _boundCanOpenPayouts.asStateFlow()

        /**
         * Points the sheet at [id] when the host has no business route (a business's chat with a customer, money loop
         * Dec 3). A different business starts from an empty draft.
         */
        fun bind(id: String) {
            if (id.isBlank() || id == businessId) return
            businessId = id
            resetDraft()
            _hub.value = SendHubState.Loading
            _boundCanOpenPayouts.value = false
            viewModelScope.launch {
                val access = team.access(id)
                if (id == businessId) {
                    _boundCanOpenPayouts.value = (access as? NetworkResult.Success)?.data?.let { it.hasAccess && it.isOwner } == true
                }
            }
        }

        private val _hub = MutableStateFlow<SendHubState>(SendHubState.Loading)
        val hub: StateFlow<SendHubState> = _hub.asStateFlow()

        private val _tab = MutableStateFlow(SendTab.Named)
        val tab: StateFlow<SendTab> = _tab.asStateFlow()

        // ─── Named customer ───────────────────────────────────────────
        private val _recipient = MutableStateFlow<InvoiceRecipientDto?>(null)
        val recipient: StateFlow<InvoiceRecipientDto?> = _recipient.asStateFlow()

        private val _recipientQuery = MutableStateFlow("")
        val recipientQuery: StateFlow<String> = _recipientQuery.asStateFlow()

        private val _recipientOptions = MutableStateFlow<List<InvoiceRecipientDto>>(emptyList())
        val recipientOptions: StateFlow<List<InvoiceRecipientDto>> = _recipientOptions.asStateFlow()

        private val _isSearchingRecipients = MutableStateFlow(false)
        val isSearchingRecipients: StateFlow<Boolean> = _isSearchingRecipients.asStateFlow()

        private val _recipientSearchError = MutableStateFlow<String?>(null)
        val recipientSearchError: StateFlow<String?> = _recipientSearchError.asStateFlow()

        // ─── The bill (named invoice and pay-link) ────────────────────
        private val _lineItems = MutableStateFlow(listOf(InvoiceLineItemDraft(key = 0)))
        val lineItems: StateFlow<List<InvoiceLineItemDraft>> = _lineItems.asStateFlow()

        private val _tax = MutableStateFlow("")
        val tax: StateFlow<String> = _tax.asStateFlow()

        private val _tipsOn = MutableStateFlow(false)
        val tipsOn: StateFlow<Boolean> = _tipsOn.asStateFlow()

        private val _dueDate = MutableStateFlow<LocalDate?>(null)
        val dueDate: StateFlow<LocalDate?> = _dueDate.asStateFlow()

        private val _memo = MutableStateFlow("")
        val memo: StateFlow<String> = _memo.asStateFlow()

        // ─── Pay-link ─────────────────────────────────────────────────
        private val _customerLabel = MutableStateFlow("")
        val customerLabel: StateFlow<String> = _customerLabel.asStateFlow()

        private val _recipientEmail = MutableStateFlow("")
        val recipientEmail: StateFlow<String> = _recipientEmail.asStateFlow()

        private val _bookingId = MutableStateFlow<String?>(null)

        /** The booking a pay-link is being made for (Wave C): that link is its bill, so the sheet offers nothing else. */
        val bookingId: StateFlow<String?> = _bookingId.asStateFlow()

        private val _atShop = MutableStateFlow(false)

        /** That booking is a walk-in's. */
        val atShop: StateFlow<Boolean> = _atShop.asStateFlow()

        private val _madeLink = MutableStateFlow<MadePayLink?>(null)
        val madeLink: StateFlow<MadePayLink?> = _madeLink.asStateFlow()

        // ─── Counter QR ───────────────────────────────────────────────
        private val _counter = MutableStateFlow<CounterQrDto?>(null)
        val counter: StateFlow<CounterQrDto?> = _counter.asStateFlow()

        private val _counterError = MutableStateFlow<String?>(null)
        val counterError: StateFlow<String?> = _counterError.asStateFlow()

        private val _counterSaving = MutableStateFlow(false)
        val counterSaving: StateFlow<Boolean> = _counterSaving.asStateFlow()

        // ─── What the money comes to (money loop, Dec 3) ──────────────
        private val _quote = MutableStateFlow(SendQuoteUi())

        /** The server's fee lines for the bill as it stands, asked again about 300 ms after each change. */
        val quote: StateFlow<SendQuoteUi> = _quote.asStateFlow()

        private var quoteJob: Job? = null

        // ─── Sending ──────────────────────────────────────────────────
        private val _isSending = MutableStateFlow(false)
        val isSending: StateFlow<Boolean> = _isSending.asStateFlow()

        private val _sendError = MutableStateFlow<String?>(null)
        val sendError: StateFlow<String?> = _sendError.asStateFlow()

        init {
            watchQuote()
        }

        private fun watchQuote() {
            viewModelScope.launch {
                combine(_lineItems, _tax, _recipient, _tab, _hub) { _, _, _, _, _ -> Unit }
                    .combine(_bookingId) { _, _ -> Unit }
                    .collect { requote() }
            }
        }

        /**
         * Asks the server what the bill comes to: what the customer pays, what Pantopus keeps and why, the card fee and
         * what reaches the business. Never worked out here. Only complete lines count; with none there is nothing to say.
         */
        private fun requote() {
            quoteJob?.cancel()
            val hub = (_hub.value as? SendHubState.Ready)?.hub?.takeIf { it.canManage && businessId.isNotBlank() }
            val items = quotableLineItems()
            if (hub == null || _tab.value == SendTab.Counter || items.isEmpty()) {
                _quote.value = SendQuoteUi()
                return
            }
            val taxCents = if (hub.switches.invoiceTips) MoneyText.centsFromDollars(_tax.value.trim())?.takeIf { it > 0 } ?: 0 else 0
            val request =
                BusinessInvoiceQuoteRequest(
                    recipientUserId = if (_tab.value == SendTab.Named) _recipient.value?.id else null,
                    lineItems = items,
                    taxCents = taxCents,
                    payLink = _tab.value != SendTab.Named,
                    bookingId = _bookingId.value,
                )
            val forBusiness = businessId
            _quote.value = if (request.bookingId != null) SendQuoteUi(loading = true) else _quote.value.copy(loading = true, error = null)
            quoteJob =
                viewModelScope.launch {
                    delay(QUOTE_DEBOUNCE_MILLIS)
                    val result = quotes.quoteBusinessInvoice(forBusiness, request)
                    if (!isActive || forBusiness != businessId || request.bookingId != _bookingId.value) return@launch
                    _quote.value =
                        when (result) {
                            is NetworkResult.Success ->
                                if (request.bookingId != null && result.data.bookingId != request.bookingId) {
                                    SendQuoteUi(error = "Couldn’t confirm the booking balance. Reload the booking.")
                                } else {
                                    SendQuoteUi(quote = result.data)
                                }
                            is NetworkResult.Failure ->
                                SendQuoteUi(
                                    error = result.error.moneyMessage("Couldn't work out the fees. They'll show again in a moment."),
                                )
                        }
                }
        }

        /** The lines that are complete and readable, as the quote takes them; incomplete ones are left out quietly. */
        private fun quotableLineItems(): List<SenderQuoteLineItem> =
            _lineItems.value.mapNotNull { item ->
                val cents = MoneyText.centsFromDollars(item.amount.trim())?.takeIf { it > 0 } ?: return@mapNotNull null
                val quantity = item.quantity.trim().toIntOrNull()?.takeIf { it in 1..MAX_INVOICE_QUANTITY } ?: return@mapNotNull null
                SenderQuoteLineItem(description = item.description.trim().ifEmpty { "Item" }, amountCents = cents, quantity = quantity)
            }

        /** "Invoice sent." and the like, once per send, for the host's toast and list refresh. */
        private val _sent = MutableSharedFlow<String>(extraBufferCapacity = 2)
        val sent: SharedFlow<String> = _sent.asSharedFlow()

        private var nextLineItemKey = 1L
        private var recipientSearch: Job? = null

        /** The draft a request id belongs to: a retry of the same draft keeps it; any edit gets a new one. */
        private var pendingRequest: Pair<Any, String>? = null

        /**
         * Opens the sheet on [tab]. An unsent draft is kept for the next opening, as the invoice sheet always did; a
         * finished pay-link or a [prefill] (People you know's "Send invoice") starts a fresh one.
         */
        fun open(
            tab: SendTab = SendTab.Named,
            prefill: InvoiceRecipientDto? = null,
        ) {
            if (!_isSending.value && (prefill != null || _madeLink.value != null)) resetDraft()
            val known = (_hub.value as? SendHubState.Ready)?.hub
            _tab.value = allowedTab(tab, known)
            _sendError.value = null
            if (prefill != null) selectRecipient(prefill)
            // The switches and permissions may have changed since the last opening: ask again every time.
            loadHub()
            // The counter's link is read once the switches say it exists (now, or when the hub answers).
            if (_tab.value == SendTab.Counter && known?.switches?.payLinks == true) loadCounter()
        }

        /** Opens the sheet on a pay-link for a guest's booking, filled in and theirs to change. */
        fun openForBooking(prefill: BookingPayLink) {
            if (_isSending.value) return
            resetDraft()
            _bookingId.value = prefill.bookingId
            _atShop.value = prefill.atShop
            _lineItems.value =
                listOf(
                    InvoiceLineItemDraft(
                        key = nextLineItemKey++,
                        description = prefill.label,
                        amount = MoneyText.dollarsField(prefill.amountCents),
                    ),
                )
            _customerLabel.value = prefill.guestName.orEmpty()
            _recipientEmail.value = prefill.guestEmail.orEmpty()
            open(SendTab.PayLink)
        }

        fun retryHub() = loadHub()

        /**
         * Reads `GET /money` again. A previous answer stays on screen while the new one loads (and if it fails), so the
         * sheet never flashes back to a skeleton; the tab moves to one the new answer allows.
         */
        private fun loadHub() {
            val previous = _hub.value as? SendHubState.Ready
            if (previous == null) _hub.value = SendHubState.Loading
            viewModelScope.launch {
                when (val result = money.hub(businessId)) {
                    is NetworkResult.Success -> {
                        _hub.value = SendHubState.Ready(result.data)
                        val before = _tab.value
                        _tab.value = allowedTab(before, result.data)
                        // A sheet opened on the counter before the first answer reads its link now.
                        if (_tab.value == SendTab.Counter && (previous == null || _counter.value == null)) loadCounter()
                    }
                    is NetworkResult.Failure ->
                        if (previous == null) {
                            _hub.value = SendHubState.Failed(result.error.moneyMessage("Couldn't load this business's money settings."))
                        }
                }
            }
        }

        /**
         * Pay-link and Counter QR only while the business's pay-links switch is on, Named otherwise. Before the first
         * answer the asked-for tab is kept (the sheet shows its loading state) and the answer decides.
         */
        private fun allowedTab(
            tab: SendTab,
            hub: BusinessMoneyHubDto?,
        ): SendTab = if (tab == SendTab.Named || hub == null || hub.switches.payLinks) tab else SendTab.Named

        fun selectTab(next: SendTab) {
            _tab.value = allowedTab(next, (_hub.value as? SendHubState.Ready)?.hub)
            _sendError.value = null
            if (_tab.value == SendTab.Counter) loadCounter()
            if (next == SendTab.Named && _recipient.value == null && _recipientOptions.value.isEmpty()) searchRecipients(immediately = true)
        }

        // ─── Recipient search ─────────────────────────────────────────

        /** Suggestions as the sheet opens, then matches as the owner types (250 ms). */
        fun searchRecipients(immediately: Boolean = false) {
            recipientSearch?.cancel()
            if (_recipient.value != null) return
            val query = _recipientQuery.value.trim()
            _recipientSearchError.value = null
            // The people for the letters before stay until the new ones come, so the list doesn't blink.
            _isSearchingRecipients.value = true
            recipientSearch =
                viewModelScope.launch {
                    if (!immediately) delay(RECIPIENT_SEARCH_DEBOUNCE_MS)
                    val result = finance.invoiceRecipients(businessId, query)
                    // A newer search (or a pick) cancelled this one.
                    if (!isActive) return@launch
                    when (result) {
                        is NetworkResult.Success -> _recipientOptions.value = result.data.people
                        is NetworkResult.Failure -> {
                            _recipientOptions.value = emptyList()
                            _recipientSearchError.value = result.error.searchFailure("Couldn't load recipients. Please try again.")
                        }
                    }
                    _isSearchingRecipients.value = false
                }
        }

        fun setRecipientQuery(value: String) {
            _recipientQuery.value = value
            searchRecipients()
        }

        fun selectRecipient(person: InvoiceRecipientDto) {
            recipientSearch?.cancel()
            _recipient.value = person
            _isSearchingRecipients.value = false
            _recipientSearchError.value = null
            _sendError.value = null
        }

        fun clearRecipient() {
            _recipient.value = null
            searchRecipients(immediately = true)
        }

        // ─── Draft fields ─────────────────────────────────────────────

        fun updateLineItem(
            key: Long,
            description: String? = null,
            amount: String? = null,
            quantity: String? = null,
        ) {
            _lineItems.value =
                _lineItems.value.map { item ->
                    if (item.key != key) {
                        item
                    } else {
                        item.copy(
                            description = description ?: item.description,
                            amount = amount ?: item.amount,
                            quantity = quantity ?: item.quantity,
                        )
                    }
                }
        }

        fun addLineItem() {
            _lineItems.value = _lineItems.value + InvoiceLineItemDraft(key = nextLineItemKey++)
        }

        fun removeLineItem(key: Long) {
            if (_lineItems.value.size <= 1) return
            _lineItems.value = _lineItems.value.filterNot { it.key == key }
        }

        fun setTax(value: String) {
            _tax.value = value
        }

        fun setTipsOn(value: Boolean) {
            _tipsOn.value = value
        }

        fun setDueDate(value: LocalDate?) {
            _dueDate.value = value
        }

        fun setMemo(value: String) {
            _memo.value = value
        }

        fun setCustomerLabel(value: String) {
            _customerLabel.value = value
        }

        fun setRecipientEmail(value: String) {
            _recipientEmail.value = value
        }

        fun resetDraft() {
            recipientSearch?.cancel()
            _recipient.value = null
            _recipientQuery.value = ""
            _recipientOptions.value = emptyList()
            _recipientSearchError.value = null
            _isSearchingRecipients.value = false
            _lineItems.value = listOf(InvoiceLineItemDraft(key = nextLineItemKey++))
            _tax.value = ""
            _tipsOn.value = false
            _dueDate.value = null
            _memo.value = ""
            _customerLabel.value = ""
            _recipientEmail.value = ""
            _bookingId.value = null
            _atShop.value = false
            _madeLink.value = null
            _sendError.value = null
            pendingRequest = null
        }

        /** After a pay-link: start another one. */
        fun startAnotherLink() {
            resetDraft()
            _tab.value = SendTab.PayLink
        }

        // ─── Counter QR ───────────────────────────────────────────────

        fun loadCounter() {
            _counterError.value = null
            viewModelScope.launch {
                when (val result = money.counterQr(businessId)) {
                    is NetworkResult.Success -> _counter.value = result.data
                    is NetworkResult.Failure -> _counterError.value = result.error.moneyMessage("Couldn't load the counter QR.")
                }
            }
        }

        /** Whether the counter asks for a tip: the server's answer is what shows. */
        fun setCounterTips(on: Boolean) {
            val current = _counter.value ?: return
            if (_counterSaving.value) return
            _counterSaving.value = true
            _counterError.value = null
            viewModelScope.launch {
                when (val result = money.setCounterQrTips(businessId, on)) {
                    // The answer has the GET's shape; the link already on screen stays if it leaves the link out.
                    is NetworkResult.Success -> _counter.value = result.data.copy(url = result.data.url ?: current.url)
                    is NetworkResult.Failure -> _counterError.value = result.error.moneyMessage("Couldn't change the counter QR.")
                }
                _counterSaving.value = false
            }
        }

        // ─── Send ─────────────────────────────────────────────────────

        /** Sends the named invoice or makes the pay-link, by tab. [onSent] closes the sheet after a named invoice. */
        fun send(onSent: () -> Unit) {
            if (_isSending.value) return
            _sendError.value = null
            val hub = (_hub.value as? SendHubState.Ready)?.hub
            if (hub == null) {
                _sendError.value = "Still loading. Try again in a moment."
                return
            }
            when {
                !hub.canManage -> _sendError.value = "Only someone who can manage this business's money can ask for a payment."
                !hub.payoutsReady -> _sendError.value = "Set up payouts first."
                _tab.value == SendTab.Named -> sendNamed(hub, onSent)
                _tab.value == SendTab.PayLink && hub.switches.payLinks -> makePayLink(hub)
                _tab.value == SendTab.PayLink -> _sendError.value = "Pay-links aren't on for this business."
                else -> _sendError.value = "The counter QR isn't sent: customers scan it at your counter."
            }
        }

        private fun sendNamed(
            hub: BusinessMoneyHubDto,
            onSent: () -> Unit,
        ) {
            val recipient = _recipient.value?.id
            if (recipient == null) {
                _sendError.value = "Choose who to invoice"
                return
            }
            val bill = validatedBill(hub) ?: return
            val draft =
                CreateBusinessInvoiceRequest(
                    recipientUserId = recipient,
                    lineItems = bill.lineItems,
                    dueDate = bill.dueDate,
                    memo = bill.memo,
                    tipsOn = bill.tipsOn,
                    taxCents = bill.taxCents,
                )
            val requestId = requestIdFor(draft)
            _isSending.value = true
            viewModelScope.launch {
                val result = finance.createInvoice(businessId, draft.copy(clientRequestId = requestId))
                _isSending.value = false
                when (result) {
                    is NetworkResult.Success -> {
                        resetDraft()
                        _sent.emit("Invoice sent.")
                        onSent()
                    }
                    is NetworkResult.Failure -> _sendError.value = result.error.moneyMessage("Couldn't send the invoice. Please try again.")
                }
            }
        }

        private fun makePayLink(hub: BusinessMoneyHubDto) {
            val bill = validatedBill(hub) ?: return
            val preview = _quote.value
            if (_bookingId.value != null && (preview.quote?.bookingId != _bookingId.value || preview.quote?.payoutsReady != true)) {
                _sendError.value = preview.error ?: "Check the booking balance before making a link."
                if (!preview.loading) requote()
                return
            }
            val email = _recipientEmail.value.trim()
            if (email.isNotEmpty() && !EMAIL.matches(email)) {
                _sendError.value = "Enter a valid email address, or leave it blank."
                return
            }
            val draft =
                CreatePayLinkRequest(
                    lineItems = bill.lineItems,
                    taxCents = bill.taxCents,
                    tipsOn = bill.tipsOn,
                    memo = bill.memo,
                    dueDate = bill.dueDate,
                    customerLabel = _customerLabel.value.trim().ifEmpty { null },
                    recipientEmail = email.ifEmpty { null },
                    bookingId = _bookingId.value,
                )
            val requestId = requestIdFor(draft)
            _isSending.value = true
            viewModelScope.launch {
                val result = money.createPayLink(businessId, draft.copy(clientRequestId = requestId))
                _isSending.value = false
                when (result) {
                    is NetworkResult.Success -> {
                        pendingRequest = null
                        val invoice = result.data.invoice
                        val url = invoice.payLinkUrl
                        if (url == null) {
                            _sendError.value = "The link was made, but it can't be paid any more. See it in your invoices."
                        } else {
                            val sentEmail = result.data.email?.sent == true
                            _madeLink.value =
                                MadePayLink(
                                    url = url,
                                    totalText = MoneyText.money(invoice.totalCents),
                                    emailLine =
                                        when {
                                            sentEmail -> invoice.recipientEmail?.let { "Emailed to $it." } ?: "Emailed."
                                            else -> result.data.email?.text
                                        },
                                    emailSent = sentEmail,
                                )
                        }
                        _sent.emit("Pay-link ready.")
                    }
                    is NetworkResult.Failure ->
                        _sendError.value = result.error.moneyMessage("Couldn't make the pay-link. Please try again.")
                }
            }
        }

        private fun requestIdFor(draft: Any): String {
            val pending = pendingRequest
            if (pending != null && pending.first == draft) return pending.second
            return UUID.randomUUID().toString().also { pendingRequest = draft to it }
        }

        /** The bill's fields, checked; null (with [sendError] set) when something needs fixing. */
        private fun validatedBill(hub: BusinessMoneyHubDto): Bill? {
            val items = validatedLineItems() ?: return null
            val tipsAvailable = hub.switches.invoiceTips
            val taxText = _tax.value.trim()
            val taxCents =
                if (!tipsAvailable || taxText.isEmpty()) {
                    null
                } else {
                    MoneyText.centsFromDollars(taxText) ?: run {
                        _sendError.value = "Enter the sales tax in dollars, like 4.30, or leave it blank."
                        return null
                    }
                }
            return Bill(
                lineItems = items,
                taxCents = taxCents?.takeIf { it > 0 },
                tipsOn = if (tipsAvailable && _tipsOn.value) true else null,
                dueDate = _dueDate.value?.toString(),
                memo = _memo.value.trim().ifEmpty { null },
            )
        }

        private fun validatedLineItems(): List<CreateBusinessInvoiceLineItem>? {
            val parsed = mutableListOf<CreateBusinessInvoiceLineItem>()
            for ((index, item) in _lineItems.value.withIndex()) {
                val description = item.description.trim()
                val amount = item.amount.trim()
                if (description.isEmpty() && amount.isEmpty()) continue
                if (description.isEmpty() || amount.isEmpty()) {
                    _sendError.value = "Complete the description and amount for line item ${index + 1}."
                    return null
                }
                val cents = MoneyText.centsFromDollars(amount)
                if (cents == null || cents <= 0) {
                    _sendError.value = "Invalid amount: ${item.amount}"
                    return null
                }
                val quantity = item.quantity.trim().toIntOrNull()
                if (quantity == null || quantity !in 1..MAX_INVOICE_QUANTITY) {
                    _sendError.value = "Quantity for line item ${index + 1} must be a whole number from 1 to 10,000."
                    return null
                }
                parsed += CreateBusinessInvoiceLineItem(description = description, amountCents = cents, quantity = quantity)
            }
            if (parsed.isEmpty()) _sendError.value = "At least one line item is required"
            return parsed.takeIf { it.isNotEmpty() }
        }

        private data class Bill(
            val lineItems: List<CreateBusinessInvoiceLineItem>,
            val taxCents: Int?,
            val tipsOn: Boolean?,
            val dueDate: String?,
            val memo: String?,
        )

        private companion object {
            const val RECIPIENT_SEARCH_DEBOUNCE_MS = 250L
            const val MAX_INVOICE_QUANTITY = 10_000

            /** How long the sheet waits after a change before asking for the fees again. */
            const val QUOTE_DEBOUNCE_MILLIS = 300L
            val EMAIL = Regex("""^[^@\s]+@[^@\s]+\.[^@\s]+$""")
        }
    }
