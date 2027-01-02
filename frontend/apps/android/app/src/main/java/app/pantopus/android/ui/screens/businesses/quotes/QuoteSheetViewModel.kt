@file:Suppress("TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.quotes

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.MoneyLineDto
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteCardDto
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteDepositChoiceDto
import app.pantopus.android.data.api.models.businessquotes.BusinessQuotePreviewRequest
import app.pantopus.android.data.api.models.businessquotes.SendBusinessQuoteRequest
import app.pantopus.android.data.api.models.dispatch.DispatchInvitePreviewRequest
import app.pantopus.android.data.api.models.dispatch.DispatchWindowDto
import app.pantopus.android.data.api.models.dispatch.RespondDispatchInviteRequest
import app.pantopus.android.data.api.models.localrequests.LocalRequestDto
import app.pantopus.android.data.api.models.localrequests.LocalRequestQuote
import app.pantopus.android.data.api.models.localrequests.LocalRequestQuotePreview
import app.pantopus.android.data.api.models.money.SenderQuoteDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessQuotesRepository
import app.pantopus.android.data.businesses.LocalRequestsRepository
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.businesses.refusalCode
import app.pantopus.android.data.businesses.refusedField
import app.pantopus.android.data.dispatch.DispatchRepository
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.businesses.money.SendQuoteUi
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.LocalDateTime
import java.util.UUID
import javax.inject.Inject

/** The quote sheet as it draws. */
data class QuoteSheetUi(
    val customerName: String = "",
    /** A change to a quote already sent. */
    val changing: Boolean = false,
    /** Reading the quote being changed. */
    val loading: Boolean = false,
    val loadError: String? = null,
    val draft: QuoteDraft = QuoteDraft(),
    /** The server's lines: what the customer pays, what reaches the business. */
    val money: SendQuoteUi = SendQuoteUi(),
    val payoutsReady: Boolean = true,
    /** Why the deposit typed can't be sent as it is. */
    val depositError: String? = null,
    /** Deposits to pick with one tap. */
    val depositChoices: List<BusinessQuoteDepositChoiceDto> = emptyList(),
    /** The business's: the When picker's times are there. */
    val timeZone: String? = null,
    val sending: Boolean = false,
    val error: String? = null,
    /** The local request it answers: a public task, whose poster the server knows and doesn't name. */
    val asked: LocalRequestDto? = null,
    /** Who brought that customer, as the last price said it; it goes back with the quote. */
    val feeBasis: String? = null,
    /** Nothing can be sent for that request any more, and why: the sheet closes. */
    val over: String? = null,
) {
    /** Why a local request's quote can't go out yet: what the business gets for it isn't on the sheet. */
    val unpriced: String?
        get() = if (asked == null || (!money.loading && feeBasis != null)) null else money.error ?: NOT_PRICED

    /** A deposit needs a payout account first; a quote without one doesn't. */
    val needsPayouts: Boolean
        get() = !payoutsReady && QuoteExtra.Deposit in draft.shown && draft.deposit.isNotBlank()
}

private const val NOT_PRICED = "We’re still working out what you get. Try again in a moment."

/**
 * The quote sheet in a business's chat with a customer (Wave C): one line and Send, the rest a tap away. The server
 * prices the draft about 300 ms after each change. One `client_request_id` per draft, kept across retries, so a lost
 * reply never sends twice. An unsent draft waits for the next opening in the same chat. The same sheet answers a
 * private quote request ("What do you need?", Track A 2A) when opened with [openForInvite]: the quote goes out through
 * the request, which sends it as a real Wave C quote to a customer the business doesn't know yet.
 */
@HiltViewModel
class QuoteSheetViewModel
    @Inject
    constructor(
        private val quotes: BusinessQuotesRepository,
        private val dispatch: DispatchRepository,
        private val local: LocalRequestsRepository,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(QuoteSheetUi())
        val ui: StateFlow<QuoteSheetUi> = _ui.asStateFlow()

        private var businessId = ""
        private var customerId = ""
        private var replaces: BusinessQuoteCardDto? = null

        /** The private quote request this sheet answers, or null in a chat. */
        private var inviteId: String? = null
        private var opened: Any? = null
        private var nextKey = FIRST_NEW_KEY
        private var previewJob: Job? = null
        private var loadJob: Job? = null
        private var pendingRequest: Pair<SendBusinessQuoteRequest, String>? = null

        fun open(
            businessId: String,
            customerId: String,
            customerName: String,
            change: BusinessQuoteCardDto?,
        ) {
            val target = listOf(businessId, customerId, change?.id)
            if (target == opened) {
                _ui.update { it.copy(customerName = customerName, error = null) }
                if (_ui.value.loadError != null) retryLoad()
                return
            }
            opened = target
            this.businessId = businessId
            this.customerId = customerId
            inviteId = null
            replaces = change
            pendingRequest = null
            previewJob?.cancel()
            // A quote still being read for "Change quote" belongs to the sheet that asked for it, not to this one.
            loadJob?.cancel()
            _ui.value = QuoteSheetUi(customerName = customerName, changing = change != null)
            if (change != null) retryLoad()
        }

        /**
         * Answers a private quote request: [about] names the job ("Gutter cleaning in Camas, WA"); [changing] when the
         * business already quoted it (the new quote takes the old one's place).
         */
        fun openForInvite(
            businessId: String,
            inviteId: String,
            about: String,
            changing: Boolean,
        ) {
            val target = listOf(businessId, INVITE, inviteId)
            if (target == opened) {
                _ui.update { it.copy(customerName = about, error = null) }
                return
            }
            opened = target
            this.businessId = businessId
            customerId = ""
            this.inviteId = inviteId
            replaces = null
            pendingRequest = null
            previewJob?.cancel()
            loadJob?.cancel()
            _ui.value = QuoteSheetUi(customerName = about, changing = changing)
        }

        /** Answers a local request of this business; what was typed for it stays while its page is open. */
        fun openForLocal(
            businessId: String,
            lead: LocalRequestDto,
        ) {
            val target = listOf(businessId, LOCAL, lead.id)
            if (target == opened) {
                _ui.update { it.copy(error = null) }
                return
            }
            opened = target
            this.businessId = businessId
            customerId = ""
            inviteId = null
            replaces = null
            pendingRequest = null
            previewJob?.cancel()
            loadJob?.cancel()
            _ui.value = QuoteSheetUi(customerName = lead.title, asked = lead)
        }

        /** Reads the quote being changed into the sheet. */
        fun retryLoad() {
            val quote = replaces ?: return
            _ui.update { it.copy(loading = true, loadError = null) }
            loadJob?.cancel()
            loadJob =
                viewModelScope.launch {
                    when (val result = quotes.quote(quote.id)) {
                        is NetworkResult.Success -> {
                            _ui.update {
                                it.copy(loading = false, draft = QuoteDraft.from(result.data), timeZone = result.data.card.timeZone)
                            }
                            preview(wait = false)
                        }
                        is NetworkResult.Failure ->
                            _ui.update { it.copy(loading = false, loadError = result.error.moneyMessage("Couldn't load this quote.")) }
                    }
                }
        }

        // ─── The draft ────────────────────────────────────────────────

        fun setDescription(
            key: Long,
            value: String,
        ) = editLine(key) { it.copy(description = value.take(MAX_DESCRIPTION)) }

        fun setAmount(
            key: Long,
            value: String,
        ) = editLine(key) { it.copy(amount = value) }

        fun addLine() = edit { it.copy(lines = it.lines + QuoteLineDraft(key = nextKey++)) }

        fun removeLine(key: Long) = edit { draft -> draft.copy(lines = draft.lines.filterNot { it.key == key }) }

        private fun editLine(
            key: Long,
            change: (QuoteLineDraft) -> QuoteLineDraft,
        ) = edit { draft -> draft.copy(lines = draft.lines.map { if (it.key == key) change(it).withoutServiceWhenBlank() else it }) }

        fun show(extra: QuoteExtra) =
            edit { draft ->
                // The day is one where the business is, as the server reads it.
                val today = LocalDate.now(zoneOf(_ui.value.timeZone))
                val until = if (extra == QuoteExtra.GoodUntil) today.plusDays(GOOD_FOR_DAYS) else draft.goodUntil
                draft.copy(shown = draft.shown + extra, goodUntil = until)
            }

        /** Puts an extra away again, with what was in it. */
        fun hide(extra: QuoteExtra) =
            edit { draft ->
                val without = draft.copy(shown = draft.shown - extra)
                when (extra) {
                    QuoteExtra.Deposit -> without.copy(deposit = "")
                    QuoteExtra.When -> without.copy(startAt = null, durationMin = null)
                    QuoteExtra.Note -> without.copy(note = "")
                    QuoteExtra.GoodUntil -> without.copy(goodUntil = null)
                    QuoteExtra.Tax -> without.copy(tax = "")
                }
            }

        fun setDeposit(value: String) = edit { it.copy(deposit = value) }

        fun chooseDeposit(cents: Int) = setDeposit(MoneyText.dollarsField(cents))

        fun setTax(value: String) = edit { it.copy(tax = value) }

        fun setNote(value: String) = edit { it.copy(note = value) }

        fun setVisits(terms: QuoteVisitTerms?) = edit { it.copy(visits = terms) }

        fun setStart(value: LocalDateTime) = edit { it.copy(startAt = value, shown = it.shown + QuoteExtra.When) }

        fun setDuration(minutes: Int?) = edit { it.copy(durationMin = minutes) }

        fun setGoodUntil(value: LocalDate) = edit { it.copy(goodUntil = value) }

        private fun edit(change: (QuoteDraft) -> QuoteDraft) {
            val before = _ui.value.draft
            _ui.update { it.copy(draft = change(it.draft), error = null) }
            val after = _ui.value.draft
            val priceMoved = before.lines != after.lines || before.deposit != after.deposit || before.tax != after.tax
            if (!priceMoved) return
            // What the last price said about the deposit was about the old numbers; the next one says it again.
            _ui.update { it.copy(depositError = null) }
            preview(wait = true)
        }

        // ─── The price ────────────────────────────────────────────────

        private fun preview(wait: Boolean) {
            previewJob?.cancel()
            val draft = _ui.value.draft
            val items = draft.lines.priceable()
            if (items.isEmpty()) {
                _ui.update { it.copy(money = SendQuoteUi(), depositError = null) }
                return
            }
            _ui.update { it.copy(money = it.money.copy(loading = true, error = null)) }
            previewJob =
                viewModelScope.launch {
                    if (wait) delay(PREVIEW_WAIT_MILLIS)
                    val invite = inviteId
                    val asked = _ui.value.asked
                    val result =
                        if (asked != null) {
                            local.preview(businessId, asked.id, LocalRequestQuotePreview(items, cents(draft.tax), cents(draft.deposit)))
                        } else if (invite != null) {
                            // A private quote request: priced for the requester it would go to (2A.Q), nobody named.
                            dispatch.previewInvite(
                                invite,
                                DispatchInvitePreviewRequest(
                                    businessId = businessId,
                                    quoteCents = items.sumOf { it.amountCents * it.quantity } + (cents(draft.tax) ?: 0),
                                    depositCents = cents(draft.deposit),
                                    taxCents = cents(draft.tax),
                                    lineItems = items,
                                ),
                            )
                        } else {
                            quotes.preview(
                                businessId,
                                BusinessQuotePreviewRequest(
                                    customerUserId = customerId.ifEmpty { null },
                                    lineItems = items,
                                    taxCents = cents(draft.tax),
                                    depositCents = cents(draft.deposit),
                                ),
                            )
                        }
                    _ui.update { ui ->
                        when (result) {
                            is NetworkResult.Success ->
                                ui.copy(
                                    money = SendQuoteUi(quote = result.data.quote.withLines()),
                                    payoutsReady = result.data.payoutsReady,
                                    depositError = result.data.depositError?.takeIf { it.isNotBlank() },
                                    depositChoices = result.data.depositChoices.filter { (it.cents ?: 0) > 0 },
                                    timeZone = result.data.timeZone ?: ui.timeZone,
                                    feeBasis = result.data.feeBasis,
                                )
                            is NetworkResult.Failure ->
                                ui.copy(money = SendQuoteUi(error = result.error.moneyMessage(NO_PRICE)), feeBasis = null)
                        }
                    }
                }
        }

        private fun cents(dollars: String): Int? = MoneyText.centsFromDollars(dollars.trim())?.takeIf { it > 0 }

        // ─── Send ─────────────────────────────────────────────────────

        fun send(onSent: () -> Unit) {
            if (_ui.value.sending || _ui.value.needsPayouts) return
            val request = checkedRequest() ?: return
            _ui.value.asked?.let { asked ->
                answerLocal(asked, request, onSent)
                return
            }
            val requestId = requestIdFor(request)
            _ui.update { it.copy(sending = true, error = null) }
            inviteId?.let { invite ->
                answerInvite(invite, request.copy(clientRequestId = requestId), onSent)
                return
            }
            viewModelScope.launch {
                when (val result = quotes.send(businessId, request.copy(clientRequestId = requestId))) {
                    is NetworkResult.Success -> {
                        opened = null
                        pendingRequest = null
                        _ui.value = QuoteSheetUi()
                        onSent()
                    }
                    is NetworkResult.Failure -> {
                        // A service since deleted has no field to take it out of: the next send goes without it.
                        val serviceGone = result.error.refusedField() == "catalog_item_id"
                        _ui.update {
                            it.copy(
                                sending = false,
                                error = result.error.moneyMessage("Couldn't send the quote. Try again."),
                                draft = if (serviceGone) it.draft.withoutService() else it.draft,
                            )
                        }
                    }
                }
            }
        }

        /** The quote, sent through the local request, with the fee that was shown. */
        private fun answerLocal(
            asked: LocalRequestDto,
            request: SendBusinessQuoteRequest,
            onSent: () -> Unit,
        ) {
            val basis = _ui.value.feeBasis ?: return
            val body =
                LocalRequestQuote(
                    feeBasis = basis,
                    title = request.title,
                    lineItems = request.lineItems,
                    taxCents = request.taxCents,
                    depositCents = request.depositCents,
                    startAt = request.startAt,
                    durationMin = request.durationMin,
                    note = request.note,
                    expiresAt = request.expiresAt,
                )
            _ui.update { it.copy(sending = true, error = null) }
            viewModelScope.launch {
                when (val result = local.quote(businessId, asked.id, body)) {
                    is NetworkResult.Success -> {
                        opened = null
                        _ui.value = QuoteSheetUi()
                        onSent()
                    }
                    is NetworkResult.Failure -> {
                        val words = result.error.moneyMessage("Couldn't send the quote. Try again.")
                        val code = result.error.refusalCode()
                        _ui.update { it.copy(sending = false, error = words, over = words.takeIf { code in REQUEST_OVER }) }
                        // What the business gets changed: shown again before it is sent.
                        if (code == TERMS_CHANGED) preview(wait = false)
                    }
                }
            }
        }

        /**
         * The quote, sent through the private request (contract addendum, `ta-core` D.12): the Wave C form's own keys,
         * with the whole price (the lines and tax together, as the server checks) and the time as a window.
         */
        private fun answerInvite(
            invite: String,
            request: SendBusinessQuoteRequest,
            onSent: () -> Unit,
        ) {
            val total = request.lineItems.sumOf { it.amountCents * it.quantity } + (request.taxCents ?: 0)
            val window =
                request.startAt?.let { start ->
                    val minutes = (request.durationMin ?: DEFAULT_WINDOW_MINUTES).toLong()
                    DispatchWindowDto(startAt = start, endAt = java.time.Instant.parse(start).plusSeconds(minutes * SECONDS).toString())
                }
            viewModelScope.launch {
                val body =
                    RespondDispatchInviteRequest(
                        action = DispatchRepository.ACTION_QUOTE,
                        quoteCents = total,
                        depositCents = request.depositCents,
                        quoteScopeNotes = request.note,
                        proposedWindow = window,
                        businessId = businessId,
                        title = request.title,
                        lineItems = request.lineItems,
                        taxCents = request.taxCents,
                        expiresAt = request.expiresAt,
                        clientRequestId = request.clientRequestId,
                    )
                when (val result = dispatch.quote(invite, body)) {
                    is NetworkResult.Success -> {
                        opened = null
                        pendingRequest = null
                        _ui.value = QuoteSheetUi()
                        onSent()
                    }
                    is NetworkResult.Failure ->
                        _ui.update {
                            it.copy(sending = false, error = result.error.moneyMessage("Couldn't send the quote. Try again."))
                        }
                }
            }
        }

        private fun checkedRequest(): SendBusinessQuoteRequest? {
            val draft = _ui.value.draft
            val problem = problemWith(draft)
            if (problem != null) {
                _ui.update { it.copy(error = problem) }
                return null
            }
            // The time is the business's own clock time. Where that is comes with the price: until it has, the phone's
            // own zone would be sent in its place, so the price is asked for again and Send waits for it.
            if (draft.startAt != null && _ui.value.timeZone == null) {
                _ui.update { it.copy(error = ZONE_NOT_KNOWN) }
                preview(wait = false)
                return null
            }
            val items = (draft.lines.checked() as? CheckedLines.Ready)?.items.orEmpty()
            return SendBusinessQuoteRequest(
                customerUserId = customerId,
                title = draft.title,
                lineItems = items,
                taxCents = cents(draft.tax),
                depositCents = cents(draft.deposit),
                startAt = draft.startAt?.atZone(zoneOf(_ui.value.timeZone))?.toInstant()?.toString(),
                durationMin = draft.durationMin.takeIf { draft.startAt != null },
                note = draft.customerNote.ifEmpty { null },
                expiresAt = draft.goodUntil?.toString(),
                catalogItemId = draft.catalogItemId,
                replacesQuoteId = replaces?.id,
            )
        }

        /** The first thing to fix before sending, in a sentence, or null. */
        private fun problemWith(draft: QuoteDraft): String? {
            val lines = draft.lines.checked()
            return when {
                lines is CheckedLines.Fix -> lines.message
                lines is CheckedLines.Ready && lines.items.isEmpty() -> "Say what it's for and the price."
                draft.deposit.isNotBlank() && cents(draft.deposit) == null -> "Enter the deposit in dollars, like 50.00, or remove it."
                draft.tax.isNotBlank() && MoneyText.centsFromDollars(draft.tax.trim()) == null ->
                    "Enter the sales tax in dollars, like 4.30, or remove it."
                draft.startAt?.isBefore(LocalDateTime.now(zoneOf(_ui.value.timeZone))) == true -> "Pick a time that hasn't passed."
                else -> draft.noteProblem(MAX_NOTE) ?: _ui.value.depositError ?: _ui.value.unpriced
            }
        }

        private fun requestIdFor(request: SendBusinessQuoteRequest): String {
            val pending = pendingRequest
            if (pending != null && pending.first == request) return pending.second
            return UUID.randomUUID().toString().also { pendingRequest = request to it }
        }

        private companion object {
            const val PREVIEW_WAIT_MILLIS = 300L
            const val NO_PRICE = "Couldn't work out the fees. They'll show again in a moment."
            const val ZONE_NOT_KNOWN = "Couldn't check this quote's time yet. Try again in a moment."
            const val GOOD_FOR_DAYS = 14L
            const val INVITE = "invite"
            const val LOCAL = "local"

            /** Nobody can quote for it any more, or this business already did. */
            val REQUEST_OVER = setOf("REQUEST_CLOSED", "QUOTE_REQUEST_REUSED")
            const val TERMS_CHANGED = "QUOTE_TERMS_CHANGED"

            /** A time with no length set is offered as an hour's window. */
            const val DEFAULT_WINDOW_MINUTES = 60
            const val SECONDS = 60L
            const val MAX_DESCRIPTION = 255
            const val MAX_NOTE = 1000

            /** Above any key a changed quote's lines are read in with. */
            const val FIRST_NEW_KEY = 1_000L
        }
    }

/**
 * A Crew Day invite's preview answers the short form (2A.Q: who pays, the fee, the card fee and what the crew gets,
 * no `lines`): the same lines are written from the server's own texts, so the form shows them as for any quote.
 */
private fun SenderQuoteDto.withLines(): SenderQuoteDto {
    if (lines.isNotEmpty()) return this
    val pct = feePct?.let { if (it % 1.0 == 0.0) "${it.toInt()}%" else "$it%" }
    val written =
        listOf(
            MoneyLineDto("customer_pays", "Customer pays", customerPaysCents, customerPaysText),
            MoneyLineDto(
                "pantopus_fee",
                pct?.let { "Pantopus keeps ($it)" } ?: "Pantopus keeps",
                -pantopusFeeCents,
                "\u2212$pantopusFeeText",
            ),
            MoneyLineDto("card_fee", cardFeeNote?.takeIf { it.isNotBlank() } ?: "Card fee", -cardFeeCents, "\u2212$cardFeeText"),
            MoneyLineDto("you_get", "You get", youGetCents, youGetText),
        ).filter { it.text.trim('\u2212').isNotBlank() }
    return copy(lines = written)
}
