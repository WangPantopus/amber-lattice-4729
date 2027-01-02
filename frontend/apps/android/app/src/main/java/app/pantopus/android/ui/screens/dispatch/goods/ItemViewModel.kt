package app.pantopus.android.ui.screens.dispatch.goods

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.PrivateStartDto
import app.pantopus.android.data.api.models.dispatch.AskPeopleDto
import app.pantopus.android.data.api.models.dispatch.DepositRequest
import app.pantopus.android.data.api.models.dispatch.DispatchWindowDto
import app.pantopus.android.data.api.models.dispatch.ItemCardDto
import app.pantopus.android.data.api.models.dispatch.ItemDispatchDto
import app.pantopus.android.data.api.models.dispatch.OfferDto
import app.pantopus.android.data.api.models.dispatch.PaymentSheetDto
import app.pantopus.android.data.api.models.dispatch.WatchOfferDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.isUnheard
import app.pantopus.android.data.dispatch.GoodsRepository
import app.pantopus.android.data.dispatch.dispatchMessage
import app.pantopus.android.data.dispatch.isOff
import app.pantopus.android.data.files.FilesRepository
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.bid.typedDollars
import app.pantopus.android.ui.screens.dispatch.DispatchPhotoUploads
import app.pantopus.android.ui.screens.settings.payments.CheckoutOutcome
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.UUID
import javax.inject.Inject

/** A handoff step that takes photos and a note (a rental's before and after, a problem, a deposit to keep). */
enum class ItemSheet {
    PickedUp,
    Returned,
    Problem,
    KeepDeposit,
    ;

    /** A rental's hand-over and return need a photo of how it looks (the server's PHOTOS_REQUIRED). */
    val needsPhoto: Boolean get() = this == PickedUp || this == Returned
}

/**
 * What an offer on a private match starts with, from the search it was found in (docs/product/deal-agent/08-private-matches-contract.md,
 * section 3). It is handed over once, never through an address.
 */
object ItemOfferPrefill {
    private var start: Triple<String, PrivateStartDto, Long>? = null

    fun handOver(
        itemId: String,
        from: PrivateStartDto,
    ) {
        start = Triple(itemId, from, System.currentTimeMillis())
    }

    internal fun take(itemId: String): PrivateStartDto? =
        start?.also { start = null }?.takeIf { it.first == itemId && System.currentTimeMillis() - it.third < SOON }?.second

    private const val SOON = 15_000L
}

/** "It changed while you wrote", with the server's sentence. What was typed stays. */
data class OfferProblem(
    val title: String,
    val line: String,
)

data class ItemUi(
    val loading: Boolean = true,
    val item: ItemDispatchDto? = null,
    val error: String? = null,
    val gone: Boolean = false,
    val busy: Boolean = false,
    // A prospect's offer.
    val slots: List<DispatchWindowDto> = emptyList(),
    val slot: DispatchWindowDto? = null,
    val amount: String = "",
    val days: Int = 1,
    /** The offer was started from a search: the page opens at its form. */
    val startsAtOffer: Boolean = false,
    /** Why an offer didn't go out, said over its button. */
    val offerProblem: OfferProblem? = null,
    val question: String = "",
    val answer: String? = null,
    // The owner approving an offer: how it's handed over and the note.
    val approving: OfferDto? = null,
    val accessKind: String = ACCESS_PORCH,
    val accessNote: String = "",
    // A step with photos.
    val sheet: ItemSheet? = null,
    /** Why the open step sheet couldn't be sent, shown in the sheet itself (a toast would sit behind it). */
    val sheetError: String? = null,
    val notes: String = "",
    val attentionKind: String = "other",
    val keep: String = "",
    // A want: what matched, or the calm watch sentence.
    val matches: List<ItemCardDto> = emptyList(),
    val watchOffer: WatchOfferDto? = null,
    /** A borrow want with nothing up: the words to ask people who lend, and how many could be asked. */
    val askPeople: AskPeopleDto? = null,
) {
    companion object {
        const val ACCESS_PORCH = "porch_pickup"
        const val ACCESS_PERSON = "person_present"
    }
}

sealed interface ItemEvent {
    data class Notice(val message: String) : ItemEvent

    data class PresentHold(val sheet: PaymentSheetDto) : ItemEvent
}

/**
 * One item on the dispatch engine (Track A 2C), as the server serializes it for whoever opens it (addendum `ta-goods`
 * 2C.10, 2C.13, 2C.14): the owner approves offers in one tap and records the handoff or the return; a person nearby asks
 * a question and offers on one of the owner's times; the approved buyer holds the money on their card (one hold, or a
 * rental's two in turn); the person collecting reads the address only inside its window. Buttons come from `actions`.
 */
@HiltViewModel
@Suppress("TooManyFunctions")
class ItemViewModel
    @Inject
    constructor(
        private val goods: GoodsRepository,
        files: FilesRepository,
        private val savedState: SavedStateHandle,
    ) : ViewModel() {
        val itemId: String = savedState.get<String>(ITEM_ID_KEY).orEmpty()

        private val _ui = MutableStateFlow(ItemUi())
        val ui: StateFlow<ItemUi> = _ui.asStateFlow()

        private val _events = Channel<ItemEvent>(Channel.BUFFERED)
        val events: Flow<ItemEvent> = _events.receiveAsFlow()

        val photos = DispatchPhotoUploads(files, viewModelScope)

        /** Set by a page that draws [ItemUi.offerProblem]; else a refusal is said as it always was. */
        internal var saysRefusalsInPlace = false
        private var start: PrivateStartDto? = ItemOfferPrefill.take(itemId)

        private var loadJob: Job? = null
        private var offerRequest = UUID.randomUUID().toString()

        fun load() {
            loadJob?.cancel()
            loadJob = viewModelScope.launch { read() }
        }

        private suspend fun read() {
            when (val result = goods.item(itemId)) {
                is NetworkResult.Success -> {
                    val item = result.data ?: return _ui.update { it.copy(loading = false, gone = true) }
                    _ui.update { it.copy(loading = false, item = item, error = null, days = it.days.coerceAtMost(item.maxDays ?: it.days)) }
                    if (item.actions?.offer == true && _ui.value.slots.isEmpty()) readSlots()
                    if (item.scope?.side == SIDE_WANT) readMatches()
                }
                is NetworkResult.Failure ->
                    _ui.update {
                        when {
                            result.error.isOff -> it.copy(loading = false, gone = true)
                            it.item != null -> it.copy(loading = false)
                            else -> it.copy(loading = false, error = result.error.dispatchMessage("Couldn't load this."))
                        }
                    }
            }
        }

        private suspend fun readSlots() {
            (goods.slots(itemId) as? NetworkResult.Success)?.data?.let { slots -> _ui.update { it.copy(slots = slots) } }
            begin()
        }

        /** The owner's price and one of the owner's times, from the search it was found in. Nothing is sent by it. */
        private fun begin() {
            val from = start ?: return
            start = null
            _ui.update { now ->
                now.copy(
                    startsAtOffer = true,
                    amount = now.amount.ifBlank { from.amountCents.takeIf { it > 0 }?.let { typedDollars(it / CENTS) }.orEmpty() },
                    slot = now.slot ?: now.slots.firstOrNull { it.startAt == from.window?.startAt },
                )
            }
        }

        fun atOffer() = _ui.update { it.copy(startsAtOffer = false) }

        /** Two answers of an offer that aren't the end of it: true when [error] is one of them, and it stands on the page now. */
        private suspend fun saidInPlace(error: NetworkError): Boolean {
            if (!saysRefusalsInPlace) return false
            val line = error.dispatchMessage("")
            val problem =
                when (error.serverCode) {
                    TERMS_CHANGED -> OfferProblem("It changed while you wrote", line)
                    TOO_SOON ->
                        OfferProblem(
                            "Too soon after another one",
                            listOfNotNull(line, error.retryAt?.let { "From $it." }).joinToString(" "),
                        )
                    NOT_AN_HOUR -> OfferProblem("That time isn’t offered any more", line)
                    else -> return false
                }
            read()
            if (error.serverCode != TOO_SOON) freshSlots()
            _ui.update { it.copy(offerProblem = problem) }
            return true
        }

        /**
         * Only the answer to an offer was lost: whether the owner has it is looked up. [before]: the one there was until then; one
         * that is made again keeps its id.
         */
        private suspend fun isThereAfterAll(
            error: NetworkError,
            before: OfferDto?,
        ): Boolean {
            if (!saysRefusalsInPlace || !error.isUnheard) return false
            read()
            val mine = _ui.value.item?.myOffer?.takeIf { it.state in STANDING } ?: return false
            return mine.id != before?.id || mine.state != before?.state || mine.madeAt != before?.madeAt
        }

        /** The owner's hours as they are now; one that was chosen and is gone has to be chosen again. */
        private suspend fun freshSlots() {
            val slots = (goods.slots(itemId) as? NetworkResult.Success)?.data ?: return
            _ui.update { it.copy(slots = slots, slot = it.slot?.takeIf(slots::contains)) }
        }

        private suspend fun readMatches() {
            (goods.matches(itemId) as? NetworkResult.Success)?.data?.let { answer ->
                _ui.update {
                    it.copy(matches = answer.matches.orEmpty(), watchOffer = answer.watchOffer, askPeople = answer.askPeople)
                }
            }
        }

        // ─── A person nearby ─────────────────────────────────────────

        fun setQuestion(value: String) = _ui.update { it.copy(question = value.take(MAX_QUESTION)) }

        /** Answered from what the owner wrote only; nothing is stored or sent to the owner. */
        fun ask() {
            val question = _ui.value.question.trim().takeIf { it.isNotEmpty() } ?: return
            act {
                when (val result = goods.question(itemId, question)) {
                    is NetworkResult.Success -> _ui.update { it.copy(answer = result.data.answer, question = "") }
                    is NetworkResult.Failure -> notice(result.error.dispatchMessage("Couldn't answer that. Try again."))
                }
            }
        }

        fun setSlot(slot: DispatchWindowDto) = _ui.update { it.copy(slot = slot) }

        fun setAmount(value: String) = _ui.update { it.copy(amount = value.filter { c -> c.isDigit() || c == '.' }.take(MAX_MONEY)) }

        fun setDays(value: Int) = _ui.update { it.copy(days = value) }

        fun offer() {
            val ui = _ui.value
            val item = ui.item ?: return
            val slot = ui.slot ?: return later("Choose a pickup time.")
            val sale = item.routeMode == GoodsRepository.MODE_SALE
            val amount = if (sale) cents(ui.amount) ?: return later("Enter your offer.") else null
            val days = ui.days.takeIf { item.routeMode == GoodsRepository.MODE_RENT || item.routeMode == GoodsRepository.MODE_BORROW }
            _ui.update { it.copy(offerProblem = null) }
            act {
                when (val result = goods.offer(itemId, amount, slot, days, offerRequest)) {
                    is NetworkResult.Success -> {
                        offerRequest = UUID.randomUUID().toString()
                        result.data.dispatch?.let { shown -> _ui.update { it.copy(item = shown) } }
                        val mine = result.data.offer
                        notice(
                            mine?.message
                                ?: if (mine?.state == "not_accepted") {
                                    "The owner isn't taking that offer."
                                } else {
                                    "Offer sent. You'll hear if it's approved."
                                },
                        )
                        read()
                    }
                    is NetworkResult.Failure ->
                        when {
                            isThereAfterAll(result.error, item.myOffer) -> {
                                offerRequest = UUID.randomUUID().toString()
                                notice("Offer sent. You'll hear if it's approved.")
                            }
                            !saidInPlace(result.error) -> refused(result.error, "Couldn't send your offer. Try again.")
                        }
                }
            }
        }

        fun withdraw() =
            itemCall(
                "Your offer is withdrawn.",
                "Couldn't take it back. Try again.",
                isDone = { it.myOffer?.state == "withdrawn" },
            ) { goods.withdraw(itemId) }

        /** The approved buyer: each hold in turn with the card sheet, until every hold is up and the pickup is booked. */
        fun pay() {
            // The terms the buyer agreed to; kept for the next hold, whose page may no longer carry them.
            val digest = _ui.value.item?.myOffer?.termsDigest ?: _ui.value.item?.termsDigest ?: savedState.get<String>(PAY_DIGEST)
            digest?.let { savedState[PAY_DIGEST] = it }
            act {
                when (val result = goods.pay(itemId, digest)) {
                    is NetworkResult.Success -> {
                        result.data.dispatch?.let { shown -> _ui.update { it.copy(item = shown) } }
                        val sheet = result.data.pay?.takeIf { !it.clientSecret.isNullOrBlank() }
                        if (sheet != null) {
                            savedState[PAYING] = true
                            _events.send(ItemEvent.PresentHold(sheet))
                        } else {
                            notice("Booked. The address shows here shortly before the pickup.")
                            read()
                        }
                    }
                    is NetworkResult.Failure -> {
                        refused(result.error, "Couldn't start this payment. Try again.")
                        read()
                    }
                }
            }
        }

        fun onCheckoutOutcome(outcome: CheckoutOutcome) {
            if (savedState.remove<Boolean>(PAYING) != true) return
            when (outcome) {
                // The next hold (a rental's deposit), or none: /pay again says which.
                CheckoutOutcome.Paid ->
                    viewModelScope.launch {
                        goods.payConfirm(itemId)
                        pay()
                    }
                CheckoutOutcome.Canceled -> load()
                is CheckoutOutcome.Declined ->
                    viewModelScope.launch {
                        notice(outcome.message ?: "Your card was declined.")
                        read()
                    }
            }
        }

        // ─── The owner ───────────────────────────────────────────────

        fun openApprove(offer: OfferDto) = _ui.update { it.copy(approving = offer) }

        fun closeApprove() = _ui.update { it.copy(approving = null) }

        fun setAccessKind(kind: String) = _ui.update { it.copy(accessKind = kind) }

        fun setAccessNote(value: String) = _ui.update { it.copy(accessNote = value.take(MAX_NOTE)) }

        /** One tap: a paid item then waits for the buyer's card; a free or lent one is booked at once. */
        fun approve() {
            val ui = _ui.value
            val offer = ui.approving ?: return
            val offerId = offer.id ?: return
            val digest = offer.termsDigest ?: return
            act {
                val note = ui.accessNote.trim().ifEmpty { null }
                when (val result = goods.approveOffer(itemId, offerId, digest, ui.accessKind, note)) {
                    is NetworkResult.Success -> {
                        result.data?.let { shown -> _ui.update { it.copy(item = shown, approving = null, accessNote = "") } }
                        notice("Approved.")
                        read()
                    }
                    is NetworkResult.Failure -> {
                        _ui.update { it.copy(approving = null) }
                        refused(result.error, "Couldn't approve this offer. Try again.", "Approved.") { shown ->
                            shown.offers.orEmpty().any { it.id == offerId && it.state in SAID_YES }
                        }
                    }
                }
            }
        }

        /** Passing is private: the person is told kindly, never why. */
        fun decline(offer: OfferDto) {
            val offerId = offer.id ?: return
            itemCall("Passed.", "Couldn't pass on this offer. Try again.") { goods.declineOffer(itemId, offerId) }
        }

        fun handedOff() =
            itemCall("Noted. They'll confirm they have it.", "Couldn't save that. Try again.") {
                goods.handoff(itemId, GoodsRepository.STEP_HANDED_OFF)
            }

        /** A sale or a giveaway: the buyer has it (the hold is taken now). */
        fun pickedUp() =
            itemCall("Enjoy it.", "Couldn't save that. Try again.") {
                goods.handoff(itemId, GoodsRepository.STEP_PICKED_UP)
            }

        fun returnConfirmed() =
            itemCall("Thanks. The deposit goes back to them.", "Couldn't save that. Try again.") {
                goods.handoff(itemId, GoodsRepository.STEP_RETURN_CONFIRMED)
            }

        fun takeDown() = itemCall("Taken down.", "Couldn't take it down. Try again.") { goods.unpublish(itemId) }

        fun refund() = itemCall("The refund was sent to the bank.", "Couldn't refund. Try again.") { goods.refund(itemId) }

        fun cancel(relist: Boolean) =
            itemCall("Called off.", "Couldn't call it off. Try again.") { goods.cancel(itemId, relist.takeIf { it }) }

        fun resolve(outcome: String) = itemCall("Done.", "Couldn't save that. Try again.") { goods.resolve(itemId, outcome) }

        fun answerDeposit(accept: Boolean) {
            val digest = _ui.value.item?.rental?.deposit?.proposal?.termsDigest
            itemCall(if (accept) "Agreed." else "The Pantopus team will look at it.", "Couldn't save that. Try again.") {
                goods.deposit(itemId, DepositRequest(accept = accept, termsDigest = digest.takeIf { accept }))
            }
        }

        fun watch() = itemCall("We'll let you know quietly.", "Couldn't start watching. Try again.") { goods.watch(itemId) }

        fun unwatch() = itemCall("Stopped.", "Couldn't stop. Try again.") { goods.unwatch(itemId) }

        fun pickupRun() {
            act {
                when (val result = goods.pickupRun(itemId)) {
                    is NetworkResult.Success -> {
                        result.data.dispatch?.let { shown -> _ui.update { it.copy(item = shown) } }
                        notice("We're asking a helper nearby privately. You'll hear when someone takes it.")
                    }
                    is NetworkResult.Failure -> refused(result.error, "Couldn't ask for a pickup. Try again.")
                }
            }
        }

        // ─── Steps with photos ───────────────────────────────────────

        fun openSheet(sheet: ItemSheet) {
            photos.clear()
            _ui.update { it.copy(sheet = sheet, sheetError = null, notes = "", keep = "") }
        }

        fun closeSheet() = _ui.update { it.copy(sheet = null) }

        fun setNotes(value: String) = _ui.update { it.copy(notes = value.take(MAX_NOTE)) }

        fun setAttentionKind(value: String) = _ui.update { it.copy(attentionKind = value) }

        fun setKeep(value: String) = _ui.update { it.copy(keep = value.filter { c -> c.isDigit() || c == '.' }.take(MAX_MONEY)) }

        fun sendSheet() {
            val ui = _ui.value
            val sheet = ui.sheet ?: return
            if (photos.busy) return later("Wait a moment while your photos upload.")
            val ids = photos.fileIds
            if (sheet.needsPhoto && ids.isEmpty()) return _ui.update { it.copy(sheetError = PHOTO_NEEDED) }
            val notes = ui.notes.trim().ifEmpty { null }
            _ui.update { it.copy(sheetError = null) }
            act {
                val result =
                    when (sheet) {
                        ItemSheet.PickedUp -> goods.handoff(itemId, GoodsRepository.STEP_PICKED_UP, ids, notes)
                        ItemSheet.Returned -> goods.handoff(itemId, GoodsRepository.STEP_RETURNED, ids, notes)
                        ItemSheet.Problem -> goods.attention(itemId, ui.attentionKind, notes)
                        ItemSheet.KeepDeposit ->
                            goods.deposit(
                                itemId,
                                DepositRequest(keptCents = cents(ui.keep), mediaFileIds = ids.ifEmpty { null }, notes = notes),
                            )
                    }
                when (result) {
                    is NetworkResult.Success -> {
                        result.data?.let { shown -> _ui.update { it.copy(item = shown) } }
                        _ui.update { it.copy(sheet = null) }
                        photos.clear()
                        notice("Saved.")
                        read()
                    }
                    is NetworkResult.Failure -> {
                        goods.refusedItem(result.error)?.let { shown -> _ui.update { it.copy(item = shown) } }
                        _ui.update { it.copy(sheetError = result.error.dispatchMessage("Couldn't save that. Try again.")) }
                    }
                }
            }
        }

        // ─── Helpers ─────────────────────────────────────────────────

        private fun itemCall(
            success: String,
            failure: String,
            /** Whether the thing, read again, shows that it happened: only then an unanswered step counts as done. */
            isDone: (ItemDispatchDto) -> Boolean = { false },
            call: suspend () -> NetworkResult<ItemDispatchDto?>,
        ) = act {
            when (val result = call()) {
                is NetworkResult.Success -> {
                    result.data?.let { shown -> _ui.update { it.copy(item = shown) } }
                    notice(success)
                    read()
                }
                is NetworkResult.Failure -> refused(result.error, failure, success, isDone)
            }
        }

        private suspend fun refused(
            error: NetworkError,
            failure: String,
            success: String? = null,
            isDone: (ItemDispatchDto) -> Boolean = { false },
        ) {
            if (saysRefusalsInPlace && error.isUnheard) {
                // It may have happened, and only the answer was lost: the page shows how it stands now.
                read()
                val done = _ui.value.item?.let(isDone) == true
                return notice(success?.takeIf { done } ?: DealWords.UNHEARD)
            }
            goods.refusedItem(error)?.let { shown -> _ui.update { it.copy(item = shown) } }
            notice(error.dispatchMessage(failure))
            if (error.isOff) _ui.update { it.copy(gone = true) }
        }

        private fun act(block: suspend () -> Unit) {
            if (_ui.value.busy) return
            _ui.update { it.copy(busy = true) }
            viewModelScope.launch {
                try {
                    block()
                } finally {
                    _ui.update { it.copy(busy = false) }
                }
            }
        }

        private suspend fun notice(message: String) = _events.send(ItemEvent.Notice(message))

        private fun later(message: String) {
            viewModelScope.launch { notice(message) }
        }

        private fun cents(dollars: String): Int? =
            dollars.trim().toDoubleOrNull()?.let { Math.round(it * CENTS).toInt() }?.takeIf { it > 0 }

        companion object {
            const val ITEM_ID_KEY = "dispatchId"
            const val SIDE_WANT = "want"
            const val OUTCOME_SORTED = "sorted"
            const val OUTCOME_GIVE_BACK = "give_back"
            private val STANDING = setOf("waiting", "approved_pay_now", "yours")
            private const val PAYING = "item.paying"
            private const val PAY_DIGEST = "item.payDigest"
            private const val PHOTO_NEEDED = "Add at least one photo of how it looks."
            private const val TERMS_CHANGED = "TERMS_CHANGED"
            private const val TOO_SOON = "OFFER_TOO_SOON"
            private const val NOT_AN_HOUR = "WINDOW_NOT_OFFERED"
            private val SAID_YES = setOf("approved_waiting_payment", "accepted")
            private const val MAX_QUESTION = 300
            private const val MAX_NOTE = 500
            private const val MAX_MONEY = 8
            private const val CENTS = 100.0
        }
    }

/** "4:15 PM", or "Saturday at 11:15 AM" on another day, on the phone's clock, where a refusal says when it can be tried again. */
private val NetworkError.retryAt: String?
    get() =
        runCatching {
            val at = JSONObject((this as NetworkError.ClientError).body.orEmpty()).getJSONObject("details").getString("retry_at")
            val then = OffsetDateTime.parse(at).atZoneSameInstant(ZoneId.systemDefault())
            val isToday = then.toLocalDate() == LocalDate.now()
            then.format(DateTimeFormatter.ofPattern(if (isToday) "h:mm a" else "EEEE 'at' h:mm a", Locale.US))
        }.getOrNull()
