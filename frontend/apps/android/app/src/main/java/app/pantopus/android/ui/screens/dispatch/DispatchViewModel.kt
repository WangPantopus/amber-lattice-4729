package app.pantopus.android.ui.screens.dispatch

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.PayInvoiceResponse
import app.pantopus.android.data.api.models.dispatch.ApproveDispatchRequest
import app.pantopus.android.data.api.models.dispatch.DispatchCancelReason
import app.pantopus.android.data.api.models.dispatch.DispatchDto
import app.pantopus.android.data.api.models.dispatch.DispatchQuoteDto
import app.pantopus.android.data.api.models.dispatch.PaymentSheetDto
import app.pantopus.android.data.api.models.dispatch.PickupRunViewDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessInvoicesRepository
import app.pantopus.android.data.businesses.confirmRefusal
import app.pantopus.android.data.dispatch.DispatchRepository
import app.pantopus.android.data.dispatch.GoodsRepository
import app.pantopus.android.data.dispatch.accessNoteRefused
import app.pantopus.android.data.dispatch.dispatchCode
import app.pantopus.android.data.dispatch.dispatchMessage
import app.pantopus.android.data.dispatch.isOff
import app.pantopus.android.data.dispatch.termsChanged
import app.pantopus.android.data.files.FilesRepository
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
import org.json.JSONObject
import java.util.UUID
import javax.inject.Inject

/** The approve sheet: the quote picked, and the access note being written (time-bound; never sent to the model). */
data class DispatchApproveUi(
    val quote: DispatchQuoteDto,
    val accessKind: String? = null,
    val accessNote: String = "",
    /** The server can't seal a note right now (503): approving without it is offered. */
    val noteRefused: Boolean = false,
    val error: String? = null,
)

/** A requester's cancel refused because the deposit is paid (409 `DEPOSIT_PAID`): the server's words and both doors. */
data class DispatchDepositPaidUi(
    val message: String,
    val roomId: String?,
)

data class DispatchPageUi(
    val loading: Boolean = true,
    val dispatch: DispatchDto? = null,
    val loadError: String? = null,
    /** 404: off for this person, not theirs, or a request this business passed on. Nothing of it is drawn. */
    val gone: Boolean = false,
    /** The action running now, by name; every button waits meanwhile. */
    val busy: String? = null,
    val approving: DispatchApproveUi? = null,
    /** The access note sheet while scheduled: change it, or take it back. */
    val editingAccess: DispatchApproveUi? = null,
    /** The business doing the job is marking it done: notes and photos as proof. */
    val reporting: Boolean = false,
    val reportNotes: String = "",
    val depositPaid: DispatchDepositPaidUi? = null,
    /** The business's quote sheet is open on this request. */
    val quoting: Boolean = false,
    /** 2C: the helper on a chained pickup reads where and when to collect the item. */
    val run: PickupRunViewDto? = null,
)

/** What the page asks the screen to do, once. */
sealed interface DispatchEvent {
    data class Notice(val message: String) : DispatchEvent

    /** The card sheet for a Wave C deposit. */
    data class PresentCheckout(val payment: PayInvoiceResponse) : DispatchEvent

    data class OpenUrl(val url: String) : DispatchEvent

    /** 2B: the card sheet for a hold on the `dispatch` rail (paid help, a Crew Day home). */
    data class PresentHold(val sheet: PaymentSheetDto) : DispatchEvent
}

/**
 * One "What do you need?" request (Track A 2A), as the server serializes it for whoever asks (D2-INV-2): the
 * requester's quotes side by side and its approval (Wave C's deposit by card, the time-bound access note), status,
 * proof, "Confirm complete", "Something's wrong" and cancel; a business's private request to quote or pass, the kind
 * line once it went to someone else, and the job it got ("On my way", "Mark done" with proof). Buttons come from the
 * server's `actions`, never from the status. One `client_request_id` per approval, kept across retries.
 */
@HiltViewModel
@Suppress("TooManyFunctions")
class DispatchViewModel
    @Inject
    constructor(
        private val repo: DispatchRepository,
        private val goods: GoodsRepository,
        private val invoices: BusinessInvoicesRepository,
        files: FilesRepository,
        private val savedState: SavedStateHandle,
    ) : ViewModel() {
        val dispatchId: String = savedState.get<String>(DISPATCH_ID_KEY).orEmpty()

        /** The business this page acts for (a team member's), from the link; the business account itself may leave it out. */
        val businessId: String? = savedState.get<String>(BUSINESS_ID_KEY)?.takeIf { it.isNotBlank() }

        private val _ui = MutableStateFlow(DispatchPageUi())
        val ui: StateFlow<DispatchPageUi> = _ui.asStateFlow()

        private val _events = Channel<DispatchEvent>(Channel.BUFFERED)
        val events: Flow<DispatchEvent> = _events.receiveAsFlow()

        val proofPhotos = DispatchPhotoUploads(files, viewModelScope)

        private var loadJob: Job? = null
        private var approveRequest: Pair<String, String>? = null

        /** The business acting: the link's, else the invite's own. */
        val actingBusinessId: String?
            get() = businessId ?: _ui.value.dispatch?.invite?.businessId

        fun load() {
            loadJob?.cancel()
            loadJob = viewModelScope.launch { read() }
        }

        private suspend fun read() {
            when (val result = repo.dispatch(dispatchId, businessId)) {
                is NetworkResult.Success -> {
                    val dispatch = result.data
                    _ui.update {
                        if (dispatch == null) {
                            it.copy(loading = false, gone = true)
                        } else {
                            it.copy(loading = false, dispatch = dispatch, loadError = null)
                        }
                    }
                    dispatch?.let { readRun(it) }
                }
                is NetworkResult.Failure ->
                    _ui.update {
                        when {
                            result.error.isOff -> it.copy(loading = false, gone = true)
                            it.dispatch != null -> it.copy(loading = false)
                            else -> it.copy(loading = false, loadError = result.error.dispatchMessage("Couldn't load this request."))
                        }
                    }
            }
        }

        /** A favor to carry an item (2C chained pickup): the runner also reads the item's pickup. */
        private suspend fun readRun(dispatch: DispatchDto) {
            val carries = dispatch.viewerRole == ROLE_FULFILLER && dispatch.scope?.category in RUN_CATEGORIES
            if (!carries) return
            (goods.pickupRunView(dispatchId) as? NetworkResult.Success)?.data?.let { run -> _ui.update { it.copy(run = run) } }
        }

        /** The runner has the item: its address locks for everyone, and the run is under way. */
        fun collected() =
            act(BUSY_COLLECTED) {
                when (val result = goods.collected(dispatchId)) {
                    is NetworkResult.Success -> {
                        _ui.update { it.copy(run = result.data ?: it.run) }
                        notice("Collected. Bring it to them, then mark it done.")
                        read()
                    }
                    is NetworkResult.Failure -> notice(result.error.dispatchMessage("Couldn't save that. Try again."))
                }
            }

        // ─── The requester: approve ────────────────────────────────────

        fun openApprove(quote: DispatchQuoteDto) {
            val current = _ui.value.dispatch?.access
            _ui.update { it.copy(approving = DispatchApproveUi(quote, accessKind = current?.kind)) }
        }

        fun closeApprove() = _ui.update { it.copy(approving = null) }

        fun setAccessKind(kind: String?) = changeNote { it.copy(accessKind = kind, error = null) }

        fun setAccessNote(value: String) = changeNote { it.copy(accessNote = value.take(MAX_ACCESS_NOTE), error = null) }

        private fun changeNote(change: (DispatchApproveUi) -> DispatchApproveUi) =
            _ui.update { ui -> ui.copy(approving = ui.approving?.let(change), editingAccess = ui.editingAccess?.let(change)) }

        /** Approves the quote in the sheet; [withoutNote] after the server said it can't keep a note right now. */
        fun approve(withoutNote: Boolean = false) {
            val sheet = _ui.value.approving ?: return
            val inviteId = sheet.quote.inviteId ?: return
            val digest = sheet.quote.termsDigest ?: return
            if (_ui.value.busy != null) return
            val note = sheet.accessNote.trim().takeIf { it.isNotEmpty() && !withoutNote }
            val kind = sheet.accessKind.takeIf { note != null || (sheet.accessKind != null && !withoutNote) }
            val requestId = approveRequest?.takeIf { it.first == inviteId + digest + note + kind }?.second ?: UUID.randomUUID().toString()
            approveRequest = (inviteId + digest + note + kind) to requestId
            act(BUSY_APPROVE) {
                val request = ApproveDispatchRequest(inviteId, digest, kind, note, requestId)
                when (val result = repo.approve(dispatchId, request)) {
                    is NetworkResult.Success -> {
                        result.data.dispatch?.let { shown -> _ui.update { it.copy(dispatch = shown) } }
                        _ui.update { it.copy(approving = null) }
                        val pay = result.data.pay
                        val invoiceId = pay?.invoiceId?.takeIf { it.isNotBlank() }
                        val hold = pay?.clientSecret?.takeIf { it.isNotBlank() }
                        when {
                            hold != null ->
                                presentHold(
                                    PaymentSheetDto(
                                        clientSecret = hold,
                                        customerId = pay.customerId,
                                        ephemeralKey = pay.ephemeralKey,
                                        publishableKey = pay.publishableKey,
                                    ),
                                )
                            invoiceId != null -> payDeposit(invoiceId, pay.amountCents)
                            else -> notice(BOOKED)
                        }
                    }
                    is NetworkResult.Failure -> approveRefused(result.error)
                }
            }
        }

        private suspend fun approveRefused(error: NetworkError) {
            repo.refusedDispatch(error)?.let { shown -> _ui.update { it.copy(dispatch = shown) } }
            when {
                error.termsChanged -> {
                    _ui.update { it.copy(approving = null) }
                    notice("This quote changed since you saw it. Check the new terms.")
                }
                error.accessNoteRefused ->
                    _ui.update {
                        it.copy(
                            approving =
                                it.approving?.copy(
                                    noteRefused = true,
                                    error = "We can't keep an access note safe right now. Approve without it, or try again later.",
                                ),
                        )
                    }
                else -> {
                    val message = error.dispatchMessage("Couldn't approve this quote. Try again.")
                    if (error.isOff || error.dispatchCode() == "ALREADY_APPROVED") {
                        _ui.update { it.copy(approving = null) }
                        notice(message)
                        read()
                    } else {
                        _ui.update { it.copy(approving = it.approving?.copy(error = message)) }
                    }
                }
            }
        }

        /** An approval still waiting for its deposit: the same invoice, by card again ("Try the card again"). */
        fun payPendingDeposit() {
            val pay = _ui.value.dispatch?.pendingApproval?.pay ?: return
            val invoiceId = pay.invoiceId?.takeIf { it.isNotBlank() } ?: return
            act(BUSY_APPROVE) { payDeposit(invoiceId, pay.amountCents) }
        }

        private suspend fun payDeposit(
            invoiceId: String,
            amountCents: Int?,
        ) {
            when (val result = invoices.payInvoice(invoiceId, tipCents = 0, expectedTotalCents = amountCents)) {
                is NetworkResult.Success ->
                    if (result.data.clientSecret.isNullOrBlank()) {
                        notice(NO_PAYMENT)
                    } else {
                        savedState[PAYING_INVOICE] = invoiceId
                        _events.send(DispatchEvent.PresentCheckout(result.data))
                    }
                is NetworkResult.Failure -> {
                    notice(result.error.dispatchMessage(NO_PAYMENT))
                    read()
                }
            }
        }

        /** How the card sheet ended, for the deposit (or, 2B, the hold) it was opened for. */
        fun onCheckoutOutcome(outcome: CheckoutOutcome) {
            if (savedState.remove<Boolean>(PAYING_HOLD) == true) return holdOutcome(outcome)
            val invoiceId = savedState.remove<String>(PAYING_INVOICE) ?: return
            when (outcome) {
                CheckoutOutcome.Paid -> act(BUSY_APPROVE) { confirmDeposit(invoiceId) }
                CheckoutOutcome.Canceled -> load()
                is CheckoutOutcome.Declined ->
                    viewModelScope.launch {
                        notice(outcome.message ?: "Your card was declined.")
                        read()
                    }
            }
        }

        /**
         * The card went through: the server is told (telling it twice is safe; Stripe tells it too), and the request is
         * read until it says it is booked. The approval stays on the same quote meanwhile.
         */
        private suspend fun confirmDeposit(invoiceId: String) {
            var told = false
            repeat(CONFIRM_READS) { attempt ->
                if (attempt > 0) delay(CONFIRM_PAUSE_MILLIS)
                if (!told) {
                    val confirmed = invoices.confirmInvoicePayment(invoiceId)
                    val refusal = (confirmed as? NetworkResult.Failure)?.error?.confirmRefusal()
                    if (refusal != null) {
                        notice(refusal)
                        read()
                        return
                    }
                    told = confirmed is NetworkResult.Success
                }
                read()
                if (_ui.value.dispatch?.pendingApproval == null && _ui.value.dispatch?.status != STATUS_OFFERS_READY) {
                    notice(BOOKED)
                    return
                }
            }
            notice("Payment sent. This request will update in a moment.")
        }

        // ─── The requester: the access note while booked ─────────────────

        fun openAccess() {
            val access = _ui.value.dispatch?.access
            val sheet =
                DispatchApproveUi(
                    quote = DispatchQuoteDto(),
                    accessKind = access?.kind,
                    accessNote = access?.instructions.orEmpty(),
                )
            _ui.update { it.copy(editingAccess = sheet) }
        }

        fun closeAccess() = _ui.update { it.copy(editingAccess = null) }

        fun saveAccess() {
            val sheet = _ui.value.editingAccess ?: return
            val kind = sheet.accessKind ?: return _ui.update { it.copy(editingAccess = sheet.copy(error = "Choose how they get in.")) }
            act(BUSY_ACCESS) {
                when (val result = repo.setAccess(dispatchId, kind, sheet.accessNote.trim().ifEmpty { null })) {
                    is NetworkResult.Success -> {
                        result.data?.let { shown -> _ui.update { it.copy(dispatch = shown) } }
                        _ui.update { it.copy(editingAccess = null) }
                        notice("Access note saved.")
                    }
                    is NetworkResult.Failure -> {
                        val message =
                            if (result.error.accessNoteRefused) {
                                "We can't keep an access note safe right now. Try again later."
                            } else {
                                result.error.dispatchMessage("Couldn't save the access note. Try again.")
                            }
                        _ui.update { it.copy(editingAccess = it.editingAccess?.copy(error = message)) }
                    }
                }
            }
        }

        /** Takes the note back at once, without calling the job off (the home locks again now). */
        fun removeAccessNote() {
            act(BUSY_ACCESS) {
                when (val result = repo.revokeAccess(dispatchId)) {
                    is NetworkResult.Success -> {
                        result.data?.let { shown -> _ui.update { it.copy(dispatch = shown) } }
                        _ui.update { it.copy(editingAccess = null) }
                        notice("Access note removed.")
                    }
                    is NetworkResult.Failure -> notice(result.error.dispatchMessage("Couldn't remove the access note. Try again."))
                }
            }
        }

        // ─── The requester: done, something's wrong, cancel ──────────────

        fun confirm() =
            simple(BUSY_CONFIRM, "Couldn't confirm it. Try again.", "Work confirmed.") {
                repo.confirm(dispatchId)
            }

        /** "Something's wrong": one tap; then the page offers the team's mail link for the words. */
        fun attention() =
            simple(BUSY_ATTENTION, "Couldn't send that. Try again.", "We've told the Pantopus team and paused this job.") {
                repo.attention(dispatchId, actingBusinessId.takeIf { isBusiness })
            }

        fun cancel(reason: DispatchCancelReason? = null) {
            act(BUSY_CANCEL) {
                when (val result = repo.cancel(dispatchId, actingBusinessId.takeIf { isBusiness }, reason)) {
                    is NetworkResult.Success -> {
                        result.data?.let { shown -> _ui.update { it.copy(dispatch = shown) } }
                        notice("Request cancelled.")
                    }
                    is NetworkResult.Failure -> {
                        repo.refusedDispatch(result.error)?.let { shown -> _ui.update { it.copy(dispatch = shown) } }
                        if (result.error.dispatchCode() == "DEPOSIT_PAID") {
                            val room = (result.error as? NetworkError.ClientError)?.body?.let { body -> roomIdOf(body) }
                            val message =
                                result.error.dispatchMessage(
                                    "Your deposit is paid, so the business refunds it if the job is called off.",
                                )
                            _ui.update { it.copy(depositPaid = DispatchDepositPaidUi(message, room ?: it.dispatch?.roomId)) }
                        } else {
                            notice(result.error.dispatchMessage("Couldn't cancel. Try again."))
                        }
                    }
                }
            }
        }

        fun closeDepositPaid() = _ui.update { it.copy(depositPaid = null) }

        fun openSupport() {
            val url = _ui.value.dispatch?.attention?.supportUrl?.takeIf { it.isNotBlank() } ?: return
            viewModelScope.launch { _events.send(DispatchEvent.OpenUrl(url)) }
        }

        // ─── 2B: people, the rail, Crew Days ───────────────────────────

        /** A person asked for a favor or paid help takes it: the first accept wins. */
        fun accept() {
            val inviteId = _ui.value.dispatch?.invite?.id ?: return
            act(BUSY_ACCEPT) {
                when (val result = repo.accept(inviteId)) {
                    is NetworkResult.Success -> {
                        result.data.dispatch?.let { shown -> _ui.update { it.copy(dispatch = shown) } }
                        notice("Thank you. They'll see you're helping.")
                        read()
                    }
                    is NetworkResult.Failure -> {
                        notice(result.error.dispatchMessage("Couldn't take it. Try again."))
                        read()
                    }
                }
            }
        }

        /** A hold of the caller's still wants its card: the sheet, then the server is asked again. */
        fun pay() {
            act(BUSY_PAY) {
                when (val result = repo.pay(dispatchId)) {
                    is NetworkResult.Success -> {
                        result.data.dispatch?.let { shown -> _ui.update { it.copy(dispatch = shown) } }
                        val sheet = result.data.pay?.takeIf { !it.clientSecret.isNullOrBlank() }
                        if (sheet != null) presentHold(sheet) else read()
                    }
                    is NetworkResult.Failure -> notice(result.error.dispatchMessage(NO_PAYMENT))
                }
            }
        }

        private suspend fun presentHold(sheet: PaymentSheetDto) {
            savedState[PAYING_HOLD] = true
            _events.send(DispatchEvent.PresentHold(sheet))
        }

        private fun holdOutcome(outcome: CheckoutOutcome) {
            when (outcome) {
                CheckoutOutcome.Paid ->
                    act(BUSY_PAY) {
                        repo.payConfirm(dispatchId)
                        read()
                        notice("Held on your card. It's charged when you confirm the work.")
                    }
                CheckoutOutcome.Canceled -> load()
                is CheckoutOutcome.Declined ->
                    viewModelScope.launch {
                        notice(outcome.message ?: "Your card was declined.")
                        read()
                    }
            }
        }

        /** The one who was paid gives it all back before payout. */
        fun refund() =
            simple(BUSY_REFUND, "Couldn't refund it. Try again.", "The refund was sent to the bank.") {
                repo.refund(dispatchId, actingBusinessId.takeIf { isBusiness && _ui.value.dispatch?.fulfillerPerson == null })
            }

        /** A Crew Day moved by the crew (weather): the home approves the new day, with the hold kept or a new one. */
        fun approveChange() {
            val digest = _ui.value.dispatch?.termsDigest ?: return
            act(BUSY_APPROVE) {
                val request = ApproveDispatchRequest(inviteId = null, termsDigest = digest, clientRequestId = UUID.randomUUID().toString())
                when (val result = repo.approve(dispatchId, request)) {
                    is NetworkResult.Success -> {
                        result.data.dispatch?.let { shown -> _ui.update { it.copy(dispatch = shown) } }
                        val hold = result.data.pay?.clientSecret?.takeIf { it.isNotBlank() }
                        val pay = result.data.pay
                        if (hold != null && pay != null) {
                            presentHold(
                                PaymentSheetDto(
                                    clientSecret = hold,
                                    customerId = pay.customerId,
                                    ephemeralKey = pay.ephemeralKey,
                                    publishableKey = pay.publishableKey,
                                ),
                            )
                        } else {
                            notice("The new day is set.")
                        }
                    }
                    is NetworkResult.Failure -> approveRefused(result.error)
                }
            }
        }

        // ─── A business ──────────────────────────────────────────────

        /** "Pass": one tap, nothing asked; the requester never learns of it. The request then leaves this business's lists. */
        fun decline(onDone: () -> Unit) {
            val inviteId = _ui.value.dispatch?.invite?.id ?: return
            act(BUSY_DECLINE) {
                val forBusiness = actingBusinessId.takeIf { _ui.value.dispatch?.invite?.pool == null }
                when (val result = repo.decline(inviteId, forBusiness)) {
                    is NetworkResult.Success -> onDone()
                    is NetworkResult.Failure -> notice(result.error.dispatchMessage("Couldn't pass on it. Try again."))
                }
            }
        }

        fun openQuote() = _ui.update { it.copy(quoting = true) }

        fun closeQuote() = _ui.update { it.copy(quoting = false) }

        fun quoteSent() {
            _ui.update { it.copy(quoting = false) }
            viewModelScope.launch {
                notice("Quote sent.")
                read()
            }
        }

        fun onTheWay() =
            simple(BUSY_STATUS, "Couldn't update the job. Try again.", "They'll see you're on your way.") {
                repo.onTheWay(dispatchId, actingBusinessId)
            }

        fun openReport() = _ui.update { it.copy(reporting = true) }

        fun closeReport() = _ui.update { it.copy(reporting = false) }

        fun setReportNotes(value: String) = _ui.update { it.copy(reportNotes = value.take(MAX_PROOF_NOTES)) }

        fun reportDone() {
            if (proofPhotos.busy) {
                viewModelScope.launch { notice("Wait a moment while your photos upload.") }
                return
            }
            val notes = _ui.value.reportNotes.trim().ifEmpty { null }
            simple(BUSY_STATUS, "Couldn't mark it done. Try again.", "Marked done. They'll confirm when they've looked.") {
                repo.reportDone(dispatchId, actingBusinessId, proofPhotos.fileIds, notes).also { result ->
                    if (result is NetworkResult.Success) {
                        _ui.update { it.copy(reporting = false, reportNotes = "") }
                        proofPhotos.clear()
                    }
                }
            }
        }

        // ─── Helpers ─────────────────────────────────────────────────

        private val isBusiness: Boolean
            get() = _ui.value.dispatch?.viewerRole.let { it == ROLE_FULFILLER || it == ROLE_INVITED || it == ROLE_RELEASED }

        private fun simple(
            busy: String,
            failure: String,
            success: String,
            call: suspend () -> NetworkResult<DispatchDto?>,
        ) = act(busy) {
            when (val result = call()) {
                is NetworkResult.Success -> {
                    result.data?.let { shown -> _ui.update { it.copy(dispatch = shown) } }
                    notice(success)
                }
                is NetworkResult.Failure -> {
                    repo.refusedDispatch(result.error)?.let { shown -> _ui.update { it.copy(dispatch = shown) } }
                    notice(result.error.dispatchMessage(failure))
                }
            }
        }

        private fun act(
            name: String,
            block: suspend () -> Unit,
        ) {
            if (_ui.value.busy != null) return
            _ui.update { it.copy(busy = name) }
            viewModelScope.launch {
                try {
                    block()
                } finally {
                    _ui.update { it.copy(busy = null) }
                }
            }
        }

        private suspend fun notice(message: String) = _events.send(DispatchEvent.Notice(message))

        private fun roomIdOf(body: String): String? =
            runCatching { JSONObject(body).optString("room_id") }.getOrNull()?.takeIf { it.isNotBlank() }

        companion object {
            const val DISPATCH_ID_KEY = "dispatchId"
            const val BUSINESS_ID_KEY = "businessId"
            const val ROLE_REQUESTER = "requester"
            const val ROLE_INVITED = "invited"
            const val ROLE_FULFILLER = "fulfiller"
            const val ROLE_RELEASED = "released"
            const val STATUS_OFFERS_READY = "offers_ready"
            const val BUSY_APPROVE = "approve"
            const val BUSY_ACCESS = "access"
            const val BUSY_CONFIRM = "confirm"
            const val BUSY_ATTENTION = "attention"
            const val BUSY_CANCEL = "cancel"
            const val BUSY_DECLINE = "decline"
            const val BUSY_STATUS = "status"
            const val BUSY_ACCEPT = "accept"
            const val BUSY_PAY = "pay"
            const val BUSY_REFUND = "refund"
            const val BUSY_COLLECTED = "collected"

            /** The favor kinds a chained pickup is made as (addendum 2C.8, 2C.14). */
            private val RUN_CATEGORIES = setOf("package_pickup", "errands")
            const val MAX_ACCESS_NOTE = 500
            const val MAX_PROOF_NOTES = 1000
            private const val PAYING_INVOICE = "dispatch.payingInvoice"
            private const val PAYING_HOLD = "dispatch.payingHold"
            private const val CONFIRM_READS = 5
            private const val CONFIRM_PAUSE_MILLIS = 1_500L
            private const val BOOKED = "Booked. The business will see your address when the job is near."
            private const val NO_PAYMENT = "Couldn't start this payment. Try again."
        }
    }
