@file:Suppress("TooManyFunctions")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessMoneyHubDto
import app.pantopus.android.data.api.models.businesses.PayInvoiceResponse
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteCardDto
import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteDetailDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessInvoicesRepository
import app.pantopus.android.data.businesses.BusinessMoneyRepository
import app.pantopus.android.data.businesses.BusinessQuotesRepository
import app.pantopus.android.data.businesses.BusinessTeamRepository
import app.pantopus.android.data.businesses.bodyObject
import app.pantopus.android.data.businesses.confirmRefusal
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.businesses.refusalCode
import app.pantopus.android.data.businesses.supportUrl
import app.pantopus.android.ui.screens.businesses.quotes.zoneOf
import app.pantopus.android.ui.screens.settings.payments.CheckoutOutcome
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.LocalDateTime
import java.util.UUID
import javax.inject.Inject

/** The full quote over the chat: what the card already says, and every line once read. */
data class ChatQuoteDetail(
    val card: BusinessQuoteCardDto,
    val detail: BusinessQuoteDetailDto? = null,
    val error: String? = null,
    /** How the last tap here went; the chat's own line would be behind the sheet. */
    val notice: String? = null,
    /** What "Contact Pantopus support" in [notice] opens. */
    val noticeSupportUrl: String? = null,
    /** A refund the server hasn't heard back about: "Try again" under [notice] sends the same request. */
    val noticeRetry: (() -> Unit)? = null,
)

/** What a chat's quotes ask the screen to do, once. */
sealed interface ChatQuoteEvent {
    /**
     * A line for the snackbar; one that says "Contact Pantopus support" with [supportUrl] is asked in a dialog instead.
     * [retry]: a refund the server hasn't heard back about yet; "Try again" sends the same request.
     */
    data class Notice(val message: String, val supportUrl: String? = null, val retry: (() -> Unit)? = null) : ChatQuoteEvent

    /** The yes to a quote without a deposit, asked once its terms were on screen or it has none. */
    data class AskToAccept(val card: BusinessQuoteCardDto) : ChatQuoteEvent

    /** The card sheet for a deposit. */
    data class PresentCheckout(val payment: PayInvoiceResponse) : ChatQuoteEvent
}

/**
 * The quotes in one chat (Wave C): accepting (with its deposit through the existing invoice payment), declining,
 * withdrawing, marking done and the full quote. The cards themselves are drawn from what the server answers
 * ([BusinessQuotesRepository.cards]); nothing here decides a state or an amount. Which deposit is being paid is kept
 * across the app being stopped while the card sheet is up.
 */
@HiltViewModel
class ChatQuotesViewModel
    @Inject
    constructor(
        private val quotes: BusinessQuotesRepository,
        private val invoices: BusinessInvoicesRepository,
        private val money: BusinessMoneyRepository,
        private val team: BusinessTeamRepository,
        private val savedState: SavedStateHandle,
    ) : ViewModel() {
        private val _busy = MutableStateFlow<Set<String>>(emptySet())

        /** Quotes with something going through; their buttons wait. */
        val busy: StateFlow<Set<String>> = _busy.asStateFlow()

        private val _events = Channel<ChatQuoteEvent>(Channel.BUFFERED)

        /** Each waits for the screen, so a card sheet asked for as the phone turns still opens. */
        val events: Flow<ChatQuoteEvent> = _events.receiveAsFlow()

        private val _detail = MutableStateFlow<ChatQuoteDetail?>(null)
        val detail: StateFlow<ChatQuoteDetail?> = _detail.asStateFlow()

        private val _hub = MutableStateFlow<BusinessMoneyHubDto?>(null)

        /** What this team member may do with the business's money, for the chat's + menu; null until known. */
        val hub: StateFlow<BusinessMoneyHubDto?> = _hub.asStateFlow()

        private val _canOpenPayouts = MutableStateFlow(false)

        /** Only the business's owner may open its payout screen. */
        val canOpenPayouts: StateFlow<Boolean> = _canOpenPayouts.asStateFlow()

        private var boundBusiness: String? = null
        private var hubJob: Job? = null
        private var detailJob: Job? = null

        init {
            viewModelScope.launch {
                quotes.cards.collect { card ->
                    val open = _detail.value ?: return@collect
                    if (open.card.id != card.id || open.card == card) return@collect
                    _detail.value = open.copy(card = card)
                    // The rows under its lines moved on with it ("Deposit now" is "Deposit paid").
                    readDetail(card.id)
                }
            }
        }

        /**
         * A business's chat with a customer: reads what this person may send from it. Asked again (the + menu opening),
         * it reads only while it still doesn't know, so one failed read doesn't hide "Send quote" for the whole visit.
         */
        fun bindBusiness(businessId: String) {
            if (boundBusiness == businessId && (_hub.value != null || hubJob?.isActive == true)) return
            boundBusiness = businessId
            hubJob?.cancel()
            hubJob =
                viewModelScope.launch {
                    val result = money.hub(businessId)
                    if (boundBusiness == businessId && result is NetworkResult.Success) _hub.value = result.data
                }
            viewModelScope.launch {
                val access = (team.access(businessId) as? NetworkResult.Success)?.data
                if (boundBusiness == businessId) _canOpenPayouts.value = access?.let { it.hasAccess && it.isOwner } == true
            }
        }

        // ─── The full quote ───────────────────────────────────────────

        fun openDetail(card: BusinessQuoteCardDto) {
            _detail.value = ChatQuoteDetail(card)
            readDetail(card.id)
        }

        fun retryDetail() {
            val open = _detail.value ?: return
            _detail.value = open.copy(error = null, notice = null)
            readDetail(open.card.id)
        }

        fun closeDetail() {
            detailJob?.cancel()
            _detail.value = null
        }

        private fun readDetail(quoteId: String) {
            detailJob?.cancel()
            detailJob =
                viewModelScope.launch {
                    val result = quotes.quote(quoteId)
                    _detail.update { open -> if (open == null || open.card.id != quoteId) open else open.read(result) }
                }
        }

        private fun ChatQuoteDetail.read(result: NetworkResult<BusinessQuoteDetailDto>): ChatQuoteDetail =
            when (result) {
                is NetworkResult.Success -> copy(card = result.data.card, detail = result.data, error = null)
                is NetworkResult.Failure -> copy(error = result.error.moneyMessage("Couldn't load this quote."))
            }

        // ─── The customer ─────────────────────────────────────────────

        /**
         * Accept, tapped. A note can hold what the price leaves out: the first visit only, what's excluded, how to
         * cancel. The chat's card doesn't have it, so it is read before agreeing or paying, and a quote with one opens
         * instead. One that can't be read opens too, which says so and offers to try again.
         */
        fun startAccepting(card: BusinessQuoteCardDto) {
            if (card.id in _busy.value) return
            _busy.update { it + card.id }
            viewModelScope.launch {
                val ready =
                    try {
                        termsSeen(card)
                    } finally {
                        _busy.update { it - card.id }
                    }
                if (!ready) return@launch
                // A deposit's card sheet is its own question; a plain yes asks first.
                if (card.actions?.payDeposit == true) accept(card) else _events.send(ChatQuoteEvent.AskToAccept(card))
            }
        }

        /** Whether the quote's note is on screen, or it has none; otherwise the quote opens. */
        private suspend fun termsSeen(card: BusinessQuoteCardDto): Boolean {
            if (_detail.value?.takeIf { it.card.id == card.id }?.detail != null) return true
            val result = quotes.quote(card.id)
            val open = _detail.value
            // Another quote was opened meanwhile: this tap is over.
            if (open != null && open.card.id != card.id) return false
            if (result is NetworkResult.Success && result.data.note.isNullOrBlank()) return true
            _detail.value = (open ?: ChatQuoteDetail(card)).read(result)
            return false
        }

        /** Accepts for the total on the card. With a deposit, the card sheet comes up and paying it is the yes. */
        fun accept(card: BusinessQuoteCardDto) =
            act(card.id) {
                when (val result = quotes.accept(card.id, card.totalCents)) {
                    is NetworkResult.Success -> {
                        val invoiceId = result.data.pay?.invoiceId?.takeIf { it.isNotBlank() }
                        if (invoiceId == null) {
                            notice(ACCEPTED)
                        } else {
                            payDeposit(card.id, invoiceId, result.data.pay?.amountCents ?: card.depositCents)
                        }
                    }
                    is NetworkResult.Failure ->
                        refused(card.id, result.error, "accepted", ACCEPTED, "Couldn't accept the quote. Try again.")
                }
            }

        private suspend fun payDeposit(
            quoteId: String,
            invoiceId: String,
            amountCents: Int?,
        ) {
            when (val result = invoices.payInvoice(invoiceId, tipCents = 0, expectedTotalCents = amountCents)) {
                is NetworkResult.Success ->
                    if (result.data.clientSecret.isNullOrBlank()) {
                        notice("Couldn't start this payment. Try again.")
                    } else {
                        savedState[PAYING_QUOTE] = quoteId
                        savedState[PAYING_INVOICE] = invoiceId
                        _events.send(ChatQuoteEvent.PresentCheckout(result.data))
                    }
                is NetworkResult.Failure -> refused(quoteId, result.error, "accepted", ACCEPTED, "Couldn't start this payment. Try again.")
            }
        }

        /** How the card sheet ended, for the deposit it was opened for. */
        fun onCheckoutOutcome(outcome: CheckoutOutcome) {
            val quoteId = savedState.remove<String>(PAYING_QUOTE) ?: return
            val invoiceId = savedState.remove<String>(PAYING_INVOICE) ?: return
            _busy.update { it - quoteId }
            when (outcome) {
                CheckoutOutcome.Paid -> act(quoteId) { confirmDeposit(quoteId, invoiceId) }
                CheckoutOutcome.Canceled -> viewModelScope.launch { quotes.quote(quoteId) }
                is CheckoutOutcome.Declined ->
                    viewModelScope.launch {
                        notice(outcome.message ?: "Your card was declined.")
                        quotes.quote(quoteId)
                    }
            }
        }

        /**
         * The card was accepted: the server is told, and the quote read until it says so too. A refusal means nothing
         * was taken. Any other failure isn't the payment's: the server is told again with each read (telling it twice
         * is safe), and Stripe tells it as well, so the card catches up.
         */
        private suspend fun confirmDeposit(
            quoteId: String,
            invoiceId: String,
        ) {
            var told = false
            repeat(CONFIRM_READS) { attempt ->
                if (attempt > 0) delay(CONFIRM_PAUSE_MILLIS)
                if (!told) {
                    val confirmed = invoices.confirmInvoicePayment(invoiceId)
                    val refusal = (confirmed as? NetworkResult.Failure)?.error?.confirmRefusal()
                    if (refusal != null) {
                        notice(refusal)
                        quotes.quote(quoteId)
                        return
                    }
                    told = confirmed is NetworkResult.Success
                }
                val state = quotes.quote(quoteId).cardState()
                if (state == "accepted" || state == "done") {
                    notice(ACCEPTED)
                    return
                }
            }
            notice("Payment sent. This quote will update in a moment.")
        }

        /** The customer's "Cancel job", on a job whose visit was unscheduled: the deposit comes back in full first. */
        fun cancelJob(card: BusinessQuoteCardDto) {
            act(card.id) {
                when (val result = quotes.cancelJob(card.id)) {
                    is NetworkResult.Success -> notice(JOB_CANCELLED)
                    is NetworkResult.Failure ->
                        refused(card.id, result.error, "withdrawn", JOB_CANCELLED, "That didn't go through. Try again.") { cancelJob(card) }
                }
            }
        }

        fun decline(
            card: BusinessQuoteCardDto,
            reason: String,
        ) = act(card.id) {
            when (val result = quotes.decline(card.id, reason.trim().ifEmpty { null })) {
                is NetworkResult.Success -> notice("Quote declined.")
                is NetworkResult.Failure ->
                    refused(card.id, result.error, "declined", "Quote declined.", "Couldn't decline the quote. Try again.")
            }
        }

        // ─── The business ─────────────────────────────────────────────

        fun withdraw(card: BusinessQuoteCardDto) {
            act(card.id) {
                val done = if (card.cancelsTheJob) JOB_CANCELLED else "Quote withdrawn."
                when (val result = quotes.withdraw(businessOf(card), card.id, card.state)) {
                    is NetworkResult.Success -> notice(done)
                    is NetworkResult.Failure ->
                        refused(card.id, result.error, "withdrawn", done, "That didn't go through. Try again.") { withdraw(card) }
                }
            }
        }

        fun done(card: BusinessQuoteCardDto) =
            act(card.id) {
                when (val result = quotes.done(businessOf(card), card.id)) {
                    is NetworkResult.Success -> notice("Marked as done.")
                    is NetworkResult.Failure ->
                        refused(card.id, result.error, "done", "Marked as done.", "Couldn't mark it as done. Try again.")
                }
            }

        /** The visit asked for per quote, with its id: the same time asked again is the same request. */
        private val visitRequests = mutableMapOf<String, Pair<String, String>>()

        private val _pickingVisitTime = MutableStateFlow<BusinessQuoteCardDto?>(null)

        /** "Book a visit" is choosing a day and time for this job. */
        val pickingVisitTime: StateFlow<BusinessQuoteCardDto?> = _pickingVisitTime.asStateFlow()

        fun pickVisitTime(card: BusinessQuoteCardDto) {
            _pickingVisitTime.value = card
        }

        fun closeVisitPicker() {
            _pickingVisitTime.value = null
        }

        /**
         * "Book a visit" (Wave C follow-up 1): the job's visit at the time the business picked, in its own time zone. The card
         * then shows it; a time that's taken, or a job that has one already, says so in the server's words.
         */
        fun bookVisit(
            card: BusinessQuoteCardDto,
            at: LocalDateTime,
        ) {
            // The picker closes whatever happens next, even when another tap on this quote is still going through.
            _pickingVisitTime.value = null
            act(card.id) {
                val start = at.atZone(zoneOf(card.timeZone)).toInstant().toString()
                val id = visitRequests[card.id]?.takeIf { it.first == start }?.second ?: UUID.randomUUID().toString()
                visitRequests[card.id] = start to id
                when (val result = quotes.bookVisit(businessOf(card), card.id, start, id)) {
                    is NetworkResult.Success -> visitRequests.remove(card.id)
                    is NetworkResult.Failure -> {
                        // Asked again, a lost answer is the same visit; a refusal with a reason starts the next pick afresh.
                        if ((result.error.code ?: HTTP_SERVER_ERROR) < HTTP_SERVER_ERROR) visitRequests.remove(card.id)
                        notice(result.error.moneyMessage("Couldn't book this visit. Try again."), result.error.supportUrl())
                    }
                }
            }
        }

        private fun businessOf(card: BusinessQuoteCardDto): String = card.business?.id ?: boundBusiness.orEmpty()

        // ─── Shared ───────────────────────────────────────────────────

        /** One thing at a time per quote: a second tap while the first goes through does nothing. */
        private fun act(
            quoteId: String,
            work: suspend () -> Unit,
        ) {
            if (quoteId in _busy.value) return
            _busy.update { it + quoteId }
            _detail.update { it?.copy(notice = null, noticeSupportUrl = null, noticeRetry = null) }
            viewModelScope.launch {
                try {
                    work()
                } finally {
                    // Its buttons wait until the card sheet has closed, too.
                    if (savedState.get<String>(PAYING_QUOTE) != quoteId) _busy.update { it - quoteId }
                }
            }
        }

        /**
         * The server's sentence. Its answer carried the quote as it is now when it could; otherwise it's read again, and a
         * quote that is already in the [wanted] state means the answer was lost on its way back, not the tap.
         */
        private suspend fun refused(
            quoteId: String,
            error: NetworkError,
            wanted: String,
            done: String,
            fallback: String,
            again: (() -> Unit)? = null,
        ) {
            val state = if (error.bodyObject("card") == null) quotes.quote(quoteId).cardState() else null
            // A refund the server hasn't heard back about: the job is still on, and asking again never refunds twice.
            val retry = again?.takeIf { error.refusalCode() == REFUND_PENDING }
            if (state == wanted) notice(done) else notice(error.moneyMessage(fallback), error.supportUrl(), retry)
        }

        private fun NetworkResult<BusinessQuoteDetailDto>.cardState(): String? = (this as? NetworkResult.Success)?.data?.card?.state

        /** Said where the person is looking: in the full quote while it's open, else in the chat. */
        private suspend fun notice(
            message: String,
            supportUrl: String? = null,
            retry: (() -> Unit)? = null,
        ) {
            if (_detail.value == null) {
                _events.send(ChatQuoteEvent.Notice(message, supportUrl, retry))
            } else {
                _detail.update { it?.copy(notice = message, noticeSupportUrl = supportUrl, noticeRetry = retry) }
            }
        }

        private companion object {
            const val PAYING_QUOTE = "chatQuotes.payingQuote"
            const val PAYING_INVOICE = "chatQuotes.payingInvoice"
            const val ACCEPTED = "Quote accepted."
            const val JOB_CANCELLED = "Job cancelled."
            const val REFUND_PENDING = "refund_pending"
            const val HTTP_SERVER_ERROR = 500
            const val CONFIRM_READS = 3
            const val CONFIRM_PAUSE_MILLIS = 1_500L
        }
    }
