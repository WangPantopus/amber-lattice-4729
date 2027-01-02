package app.pantopus.android.ui.screens.crewday.visit

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewDayApproveDto
import app.pantopus.android.data.api.models.crewday.CrewDayAskAnswerBody
import app.pantopus.android.data.api.models.crewday.CrewDayAskDateBody
import app.pantopus.android.data.api.models.crewday.CrewDayAskDto
import app.pantopus.android.data.api.models.crewday.CrewDayCardBody
import app.pantopus.android.data.api.models.crewday.CrewDayCardSetupDto
import app.pantopus.android.data.api.models.crewday.CrewDayChargeOkDto
import app.pantopus.android.data.api.models.crewday.CrewDayExtraAnswerBody
import app.pantopus.android.data.api.models.crewday.CrewDayHomeSaveDto
import app.pantopus.android.data.api.models.crewday.CrewDayInsteadBody
import app.pantopus.android.data.api.models.crewday.CrewDayInsteadDto
import app.pantopus.android.data.api.models.crewday.CrewDayNamedDateBody
import app.pantopus.android.data.api.models.crewday.CrewDayNewDateBody
import app.pantopus.android.data.api.models.crewday.CrewDayPayDto
import app.pantopus.android.data.api.models.crewday.CrewDayReportBody
import app.pantopus.android.data.api.models.crewday.CrewDaySettleBody
import app.pantopus.android.data.api.models.crewday.CrewDayTryDto
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.data.api.models.crewday.CrewDayVisitResponse
import app.pantopus.android.data.api.models.crewday.CrewDayYesTermsDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDayBankWord
import app.pantopus.android.data.crewday.CrewDayPayNote
import app.pantopus.android.data.crewday.CrewDayPayNotes
import app.pantopus.android.data.crewday.CrewDaysRepository
import app.pantopus.android.data.crewday.crewDayCode
import app.pantopus.android.data.crewday.crewDayFirstPayment
import app.pantopus.android.data.crewday.crewDayMessage
import app.pantopus.android.data.crewday.refusedCrewWallet
import app.pantopus.android.data.crewday.visitAlone
import app.pantopus.android.ui.screens.crewday.CrewDayHomeDetails
import app.pantopus.android.ui.screens.crewday.CrewDayHomeDraft
import app.pantopus.android.ui.screens.crewday.CrewDayOnce
import app.pantopus.android.ui.screens.crewday.CrewDayPhotoTray
import app.pantopus.android.ui.screens.crewday.CrewDayPriceTrouble
import app.pantopus.android.ui.screens.crewday.CrewDayStepsViewModel
import app.pantopus.android.ui.screens.crewday.CrewDayUiState
import app.pantopus.android.ui.screens.crewday.CrewDayWritingState
import app.pantopus.android.ui.screens.crewday.endsReading
import app.pantopus.android.ui.screens.crewday.loaded
import app.pantopus.android.ui.screens.crewday.timesAppealed
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import javax.inject.Inject

/** What Stripe is asked for next: the card form, or the bank's own approval of one payment. */
sealed interface CrewDayCardAsk {
    class Form internal constructor(
        val setup: CrewDayCardSetupDto,
        internal val ready: CrewWalletReady?,
        val button: String,
    ) : CrewDayCardAsk

    data class Bank(
        val approve: CrewDayApproveDto,
    ) : CrewDayCardAsk
}

/** How Stripe's form or the bank's page ended. */
sealed interface CrewDayCardResult {
    data object Done : CrewDayCardResult

    data object Left : CrewDayCardResult

    data class Refused(
        val message: String?,
    ) : CrewDayCardResult
}

/** A package from an older server may have a quote but no binding revision yet. A price with its tax on top has one too, and is no package. */
internal val CrewDayVisitDto.packagePrice: Boolean
    get() = (quote?.packageRevision != null && quote?.taxAdded != true) || pack != null || day.priceOptions.any { it.pack != null }

/** The yes goes out with the revision of exactly the price that was read. */
internal val CrewDayVisitDto.revised: Boolean get() = packagePrice || quote?.taxAdded == true

/**
 * One household's visit: the agreement as it stands, what happens next, and the private conversation. A card is saved with
 * Stripe's own form, then sent for exactly the quote that was on screen; the server decides what it is needed for.
 */
@HiltViewModel
@Suppress("TooManyFunctions", "LargeClass")
class CrewDayVisitViewModel
    @Inject
    constructor(
        private val repository: CrewDaysRepository,
        private val kept: SavedStateHandle,
        private val notes: CrewDayPayNotes,
    ) : CrewDayStepsViewModel<CrewDayVisitDto>() {
        private val id: String = kept.get<String>(BOOKING_ID_KEY).orEmpty()

        val details = CrewDayHomeDetails(viewModelScope, repository, kept)

        /** Photos for a report. */
        val reportPhotos =
            CrewDayPhotoTray(viewModelScope, kept, "crewDay.report.photos", max = 4) { repository.uploadPhoto(id, it, forProblem = true) }

        /** Photos that help the crew price the home; each is on the visit as soon as it is up. */
        val pricePhotos =
            CrewDayPhotoTray(viewModelScope, kept, "crewDay.price.photos", PRICE_PHOTOS, keepsSent = false, send = ::addPricePhoto)

        /** Two photos picked together are put on the visit one after the other, so neither drops the other. */
        private val photosTurn = Mutex()

        private val _writing = MutableStateFlow(CrewDayWritingState())
        val writing: StateFlow<CrewDayWritingState> = _writing.asStateFlow()

        private val _cardAsk = MutableStateFlow<CrewDayCardAsk?>(null)

        /** What to open now; [cardAskShown] once it is. */
        val cardAsk: StateFlow<CrewDayCardAsk?> = _cardAsk.asStateFlow()

        /** Another card where the visit says what a tap agrees to. A reservation and extra work keep their own way below. */
        val cardTerms = CrewDayCardTerms(kept)

        private val bank = CrewDayBankPage(notes, id)

        /** What the bank said yes to, while nobody knows what came of it; see [finishApproved]. */
        internal val approved: StateFlow<CrewDayApproved?> get() = bank.approved
        internal val wallet = CrewDayWallet()
        internal val debit = CrewDayDebit(this, repository, notes, id)

        internal val mayStartDebit: Boolean get() = front && mayRefresh && payNote.value == null && !unread.value

        internal fun doingDebit(on: Boolean) {
            if (on) clearProblem()
            working(if (on) "debit" else null)
        }

        internal fun showDebit(fresh: CrewDayVisitDto) = show(fresh)

        internal fun checkDebitAgain(message: String?) {
            say(message)
            load()
        }

        private val visit: CrewDayVisitDto? get() = state.value.loaded

        override val mayRefresh: Boolean get() = busy.value == null && _cardAsk.value == null

        /** Whether this page is in front; only then may the bank's page open by itself. */
        private var front = false

        /** How often it stopped being in front; where that stood, and who was signed in, when the last money step went out. */
        private var departures = 0
        private var sentAt = 0
        private var sentBy: String? = null

        /** An approval that waits for that, and the one on its way to the screen. */
        private var late: CrewDayBankPage.Ask? = null
        private var ready: CrewDayBankPage.Ask? = null

        /** This visit isn't this person's any more: the page says so instead of showing what stood there. */
        override val leavesWhenClosed: Boolean get() = true

        override fun hasLeft() {
            homeSaveRead++
            _homeSave.value = null
            unsureLeft = false
            leaveCard()
            discardChange()
            // The page went, not a card change. One that is really open has its note, and that says so.
            cardTerms.clearStatus()
        }

        override suspend fun read(): NetworkResult<CrewDayVisitDto> {
            val payer = notes.person()
            val review = replacement
            val began = cardTerms.reading()
            val refusals = datesRefused
            val bankWas = bank.approved.value
            val note = notes.of(id)
            // A visit read while the tap was still on its way may be from before it.
            val wasOut = note?.let(notes::isUnderWay) == true
            val answer = askedFirst(note)
            // Only where the page can take it now: else what stands there from before would have its buttons back.
            if (note != null && answer != null) {
                _payNote.value = notes.of(id)
                if (mayRefresh) judged(note, answer)
            }
            val result = answer?.visitAlone()?.takeIf { it is NetworkResult.Success } ?: quietly(note, repository.visit(id))
            checkReplacement(review, result)
            if (note?.strictCard == true || cardTerms.statusOnly.value) cardReadDenied(payer, result)?.let { return it }
            if (result is NetworkResult.Success) {
                if (mayRefresh) {
                    debit.read(payer, result.data)
                    bank.follow(result.data)
                    bank.endedBy(result.data, bankWas)
                }
                val ended = endedByVisit(result.data, note, wasOut)
                if (refusals == datesRefused && mayRefresh) _termsOld.value = false
                if (result.data.isPaid) unsay(paid = true)
                sayLeft(result.data)
                // Nothing was noted any more when this read began: another page of this visit has seen the end of it.
                if (note == null && mayRefresh) _payNote.value = notes.of(id)
                if (_payNote.value == null && cardTerms.follow(result.data, began)) clearProblem()
                sayNotThrough(result.data, ended)
            }
            return result
        }

        /** Canceled after all: that it couldn't be reached says nothing any more. */
        private fun sayLeft(now: CrewDayVisitDto) {
            if (!unsureLeft || now.status != CANCELLED) return
            unsureLeft = false
            clearProblem()
        }

        /** The visit itself says that nothing is open of the payment whose answer got lost. */
        private fun sayNotThrough(
            now: CrewDayVisitDto,
            ended: CrewDayPayNote?,
        ) {
            if (ended?.isPlainPay != true || now.isPaid || now.noPaymentOpen != true) return
            sayOf(null, NONE_OPEN + if (now.offersPaying) " You can try again." else "")
        }

        private fun cardReadDenied(
            payer: String?,
            result: NetworkResult<CrewDayVisitDto>,
        ): NetworkResult.Failure? {
            val wrongVisit = result is NetworkResult.Success && result.data.id != id
            val error =
                if (payer == null || payer != notes.person() || wrongVisit) {
                    NetworkError.Forbidden
                } else {
                    (result as? NetworkResult.Failure)?.error ?: return null
                }
            return if (closeIfDenied(error)) NetworkResult.Failure(error) else null
        }

        /**
         * The visit offers nothing that takes money, so the page says nothing of a tap nobody knows the end of, and has no "Check again". It is
         * asked about here, or that question would come up days later, beside the next payment.
         */
        private suspend fun quietly(
            note: CrewDayPayNote?,
            visit: NetworkResult<CrewDayVisitDto>,
        ): NetworkResult<CrewDayVisitDto> {
            // A numbered card change was checked first, even for a paid visit.
            if (note?.strictCard == true) return visit
            val number = note?.takeIf { !it.known && !notes.isUnderWay(it) }?.tryId
            val quiet = visit is NetworkResult.Success && !visit.data.offersPaying && !visit.data.isPaid
            // Read meanwhile: another view may have closed that one and begun another.
            if (number == null || !quiet || !note.isSame(notes.of(id))) return visit
            val answer = repository.settleTry(id, number)
            if (mayRefresh) judged(note, answer)
            return answer.visitAlone().takeIf { it is NetworkResult.Success } ?: visit
        }

        /**
         * What a read asks before the visit itself, where the tap in [note] or the bank's page left something open; null for nothing. It only asks
         * what became of a number, and never sends the bank's word: that can take the payment, so it waits for a press that says so.
         */
        private suspend fun askedFirst(note: CrewDayPayNote?): NetworkResult<CrewDayVisitResponse>? {
            bank.catchUp()
            // The app was closed while the bank's page was open.
            val own = if (bank.cutOff()) bank.own else null
            return when {
                own != null && !notes.isUnderWay(own) -> own.tryId?.let { repository.settleTry(id, it) }
                note?.strictCard == true && !notes.isUnderWay(note) -> note.tryId?.let { repository.settleTry(id, it) }
                // Over, but something else was still open: what may be tapped now and the visit come in one answer.
                note?.known == true -> note.tryId?.let { repository.settleTry(id, it) }
                else -> null
            }
        }

        /**
         * The bank's page has closed with a yes, on a server that takes no number. Another card may have been given since: then that yes isn't for
         * it, and nothing is sent. Null: the visit couldn't be read, or [stands] says that by now it isn't about what stands here any more.
         */
        private suspend fun wordOfBank(
            about: String?,
            stands: () -> Boolean,
        ): NetworkResult<CrewDayVisitResponse>? {
            val now = (repository.visit(id) as? NetworkResult.Success)?.data ?: return null
            if (!stands()) return null
            val asked = about != null && now.asksFor(about)
            return if (asked) repository.checkCard(id, about) else NetworkResult.Success(CrewDayVisitResponse(now))
        }

        // ── A tap that takes money, and whose answer got lost ──

        private val _payNote = MutableStateFlow(notes.of(id))

        /**
         * The last tap that takes money, also after the app was closed, for as long as no other may follow it: nobody knows how it ended, or
         * something of the visit is still open. No button takes any meanwhile, however long that is, and what goes out after it is a yes to
         * what the server says then.
         */
        val payNote: StateFlow<CrewDayPayNote?> = _payNote.asStateFlow()

        private val _bankAnswered = MutableStateFlow<String?>(null)

        /** The number of a tap that hasn't ended, and whose bank has said that it took nothing for it. Only the server's word about that very tap. */
        val bankAnswered: StateFlow<String?> = _bankAnswered.asStateFlow()

        private val _payChecked = MutableStateFlow(false)

        /** The person had it checked, and it is still unknown. */
        val payChecked: StateFlow<Boolean> = _payChecked.asStateFlow()

        private val _checking = MutableStateFlow(false)
        val checking: StateFlow<Boolean> = _checking.asStateFlow()

        /** The server's own sentence where it was the one that couldn't tell. */
        private suspend fun unknown(answer: NetworkResult<*>? = null) {
            _payChecked.value = false
            refresh()
            val error = (answer as? NetworkResult.Failure)?.error
            val said = error?.takeIf { it.code == NOT_NOW }?.crewDayMessage
            if (said != null && said != error.message && _payNote.value != null) sayOf(null, said)
        }

        /** A duplicate can be closed while the original remains uncertain. Keep its number for status checks only. */
        private suspend fun canUseCardReply(
            note: CrewDayPayNote,
            answer: NetworkResult<CrewDayVisitResponse>,
        ): Boolean {
            if (note.accountId != notes.person()) {
                closeIfDenied(NetworkError.Forbidden)
                return false
            }
            if (!note.isSame(notes.of(id))) return false
            val now = (answer as? NetworkResult.Success)?.data?.booking
            if (!note.onlyCardStatus(answer) && (now == null || now.id == id)) {
                cardTerms.clearStatus()
                return true
            }
            if (!cardTerms.statusOnly.value) discardChange()
            if (note.tryId != null && !note.known && note.isOver(answer)) notes.known(id, note)
            _payNote.value = notes.of(id)
            return false
        }

        /**
         * What [answer] says of the tap in [note]. True: it is over. The note goes only when a new tap may follow or the visit is paid, and
         * only with the visit in the same answer: a page from before can't offer the same again, nor with the terms from before.
         * For a card change with a number the server must first have said how that very number ended: on a paid visit it says `again` of none.
         */
        private suspend fun judged(
            note: CrewDayPayNote,
            answer: NetworkResult<CrewDayVisitResponse>,
        ): Boolean {
            val over = note.isOver(answer)
            val now = (answer as? NetworkResult.Success)?.data?.booking
            // An answer that says nothing of that tap changes nothing of this either.
            note.ofMine(answer)?.let { mine -> _bankAnswered.value = mine.id.takeIf { !mine.known && mine.bankAnswered == true } }
            if (note.strictCard && !canUseCardReply(note, answer)) return false
            val free = over && (note.tryId == null || (now != null && (now.isPaid || note.ofMine(answer)?.again == true)))
            if (free) unsay(paid = now?.isPaid == true)
            if (over && note.kind == CrewDayPayTap.Check.name) {
                if (note.neverChecked(answer)) bank.neverArrived(note) else bank.settled()
            }
            when {
                free -> notes.forget(id, note)
                over && !note.known -> notes.known(id, note)
            }
            // Another page of this visit may have noted a newer tap meanwhile: then that one stands here.
            _payNote.value = notes.of(id)
            return over
        }

        /**
         * What a read says about the tap in [note], which was there when the read began: that the visit is paid, and of one without a number
         * what [endsPlain] says. That the visit still waits says nothing about that tap, and neither does the time. The note, where that ended it.
         */
        private fun endedByVisit(
            now: CrewDayVisitDto,
            note: CrewDayPayNote?,
            wasOut: Boolean,
        ): CrewDayPayNote? {
            // Only the server's word about its number ends a card change.
            if (note == null || note.strictCard || !note.isSame(notes.of(id))) return null
            val tells = now.isPaid || (!wasOut && mayRefresh && now.endsPlain(note))
            if (!tells) return null
            // Another tap has paid. This one is still on its way from another page, and only its own answer ends it.
            if (notes.isUnderWay(note)) return null
            notes.forget(id, note)
            _payNote.value = notes.of(id)
            clearProblem()
            return note
        }

        /** Asks what became of that very tap; from a server without its number the visit is only read again. It sends nothing that takes money. */
        fun checkAgain() {
            if (_checking.value) return
            _checking.value = true
            viewModelScope.launch {
                val note = notes.of(id)
                // One that another page of this app has just sent is about to be answered there: here the visit is only read.
                val mayAsk = note != null && !notes.isUnderWay(note)
                val answer = note?.tryId?.takeIf { mayAsk }?.let { repository.settleTry(id, it) }
                note?.takeIf { mayAsk && it.tryId == null && !it.waitsForWord }?.let { setAside(it) }
                if (note == null && bank.approved.value?.seen == false) {
                    lookForBank()
                } else if (note == null || answer == null || !settled(note, answer)) {
                    refresh()
                }
                _payChecked.value = _payNote.value?.known == false || bank.approved.value?.seen == false
                _checking.value = false
            }
        }

        /** Nobody heard what the bank said. Where the visit, read anew, still asks for that very card and sum, both ways on stand there. */
        private suspend fun lookForBank() {
            val was = bank.approved.value
            val now = (repository.visit(id) as? NetworkResult.Success)?.data ?: return refresh()
            if (!bank.nothingStands || busy.value != null) return refresh()
            bank.follow(now)
            bank.endedBy(now, was)
            bank.lookedAt()
            show(now)
            clearProblem()
        }

        /** What a closed number says of itself isn't so where the bank's yes can still be finished. */
        private fun bankStillWaits(
            note: CrewDayPayNote,
            answer: NetworkResult<CrewDayVisitResponse>,
        ): Boolean = note.neverChecked(answer) && bank.approved.value?.let { visit?.waitsOn(it) } == true

        /**
         * A tap without a number, or a note that can't be read: nobody can ask for that very one. Once the visit has been read anew, the note
         * goes and the buttons follow that visit; on the person's tap, never by itself. Only where the server takes numbers: it lets no
         * other tap through while one is under way.
         */
        private suspend fun setAside(note: CrewDayPayNote) {
            val now = (repository.visit(id) as? NetworkResult.Success)?.data ?: return
            if (now.tries == null || !note.isSame(notes.of(id))) return
            notes.forget(id, note)
            _payNote.value = notes.of(id)
            show(now)
            clearProblem()
        }

        /** True: the answer had the visit in it, or nothing is left to ask. */
        private suspend fun settled(
            note: CrewDayPayNote,
            answer: NetworkResult<CrewDayVisitResponse>,
        ): Boolean {
            // Signed out, paid by what a read said meanwhile, or another tap from another page: this answer says nothing here any more.
            if (!note.isSame(notes.of(id))) {
                _payNote.value = notes.of(id)
                return false
            }
            val now = (answer as? NetworkResult.Success)?.data?.booking
            val over = judged(note, answer)
            if (note.strictCard && (now?.id != id || note.accountId != notes.person())) return false
            now?.let(::show)
            // Asked after any refusal, so this is the visit with what changed.
            if (now != null) _termsOld.value = false
            if (!over) return now != null
            if (now == null) refresh()
            if (now != null && _payNote.value == null) cardTerms.follow(now, cardTerms.reading())
            clearProblem()
            val mine = note.ofMine(answer)
            when {
                bankStillWaits(note, answer) -> Unit
                mine != null && mine.outcome in WENT_THROUGH -> finish(CHECKED, mine.text)
                now?.isPaid != true -> sayOf(mine, mine?.text)
            }
            return true
        }

        /** What was last said about a tap, and whether it only holds while something else of the visit is still open. */
        private var saidOfTap: Pair<String, Boolean>? = null

        private fun sayOf(
            tried: CrewDayTryDto?,
            text: String?,
        ) {
            saidOfTap = text?.let { it to (tried?.known == true && tried.again != true) }
            say(text)
        }

        /** Beside a visit that is [paid] nothing says that a tap didn't go through. Else a refusal of the card itself stays. */
        private fun unsay(paid: Boolean) {
            val (text, meanwhile) = saidOfTap ?: return
            if ((paid || meanwhile) && problem.value == text) clearProblem()
        }

        /** The last tap this page has noted. */
        private var mine: CrewDayPayNote? = null

        /** The [tap]'s note, on the disk before its request goes out. Where that can't be, nothing goes out, and the page says so. */
        private suspend fun noted(
            tap: CrewDayPayTap,
            about: String? = null,
            numbered: Boolean = visit?.numbers(tap) == true,
            inPlaceOf: CrewDayPayNote? = null,
        ): CrewDayPayNote? {
            val note = notes.keep(id, tap.name, numbered, about, inPlaceOf)
            if (note != null && note == notes.of(id)) return note.also { mine = it }
            note?.let(notes::landed)
            working(null)
            // Another page of this visit sent one, and it isn't over: that one stands here too.
            _payNote.value = notes.of(id)
            if (_payNote.value == null) say(NOT_STARTED) else refresh()
            return null
        }

        /** One tap that takes money. Refused, it says why, as any step; while nobody knows how it ended, no button takes any. */
        private fun paying(
            key: String,
            tap: CrewDayPayTap,
            notice: String? = null,
            numbered: Boolean = visit?.numbers(tap) == true,
            /** The offer or the extra work it says yes to. */
            to: String? = null,
            /** A silent tap that this one may follow. */
            inPlaceOf: CrewDayPayNote? = null,
            call: suspend (tryId: String?) -> NetworkResult<CrewDayVisitResponse>,
        ) {
            val stands = _payNote.value
            if (busy.value != null || (stands != null && !stands.isSame(inPlaceOf))) return
            clearProblem()
            working(key)
            goesOut(CrewDayAsked(tap.name, to))
            viewModelScope.launch {
                val note = noted(tap, about = to, numbered = numbered, inPlaceOf = inPlaceOf) ?: return@launch
                // The card change that stood there had its own words; this yes is the tap to ask about now.
                if (inPlaceOf?.strictCard == true) cardTerms.clearStatus()
                ended(key, note, sending(note) { call(note.tryId) }, notice)
            }
        }

        /** Which tap that was; null where it can't be the one the page asks about later. */
        private var sentAs: CrewDayAsked? = null

        /** The last tap that takes money and has no end yet, also where only its bank is still to answer; null where nobody can say which. */
        internal fun lastAsked(): CrewDayAsked? {
            val note = _payNote.value?.takeIf { it.kind != CrewDayPayTap.Check.name } ?: return bank.asked
            return CrewDayAsked(note.kind, note.about)
        }

        /** A step goes to the server whose answer may ask the bank. */
        private fun goesOut(by: CrewDayAsked? = null) {
            sentAs = by
            sentAt = departures
            sentBy = notes.person()
        }

        /** The request of the tap in [note]. It is under way until it is answered, or this page is gone. */
        private suspend fun <T> sending(
            note: CrewDayPayNote,
            call: suspend () -> T,
        ): T {
            notes.leaves(note)
            try {
                return call()
            } finally {
                notes.landed(note)
            }
        }

        private suspend fun ended(
            key: String,
            note: CrewDayPayNote,
            answer: NetworkResult<CrewDayVisitResponse>,
            notice: String? = null,
        ) {
            if (answer is NetworkResult.Failure) wallet.refused(answer.error.crewDayCode)
            val over = judged(note, answer)
            if (note.strictCard && !over) {
                working(null)
                return unknown(answer)
            }
            (answer as? NetworkResult.Success)?.data?.booking?.let(::show)
            working(null)
            when {
                !over -> unknown(answer)
                bankStillWaits(note, answer) -> refresh()
                answer is NetworkResult.Success -> went(key, answer.data, notice)
                answer is NetworkResult.Failure -> {
                    val waits = answer.error.crewDayCode == BANK_SILENT
                    if (waits) finish(key, answer.error.crewDayMessage) else sayOf(note.ofMine(answer), answer.error.crewDayMessage)
                    refresh()
                }
            }
        }

        private suspend fun went(
            key: String,
            answer: CrewDayVisitResponse,
            notice: String? = null,
        ) {
            // The server's own sentence says more than ours.
            finish(key, notice.takeIf { answer.tried?.text == null })
            if (answer.approve == null && answer.tried?.again == true) say(answer.tried?.text)
            if (answer.booking == null) refresh()
            askBank(answer.approve)
        }

        override fun onCleared() {
            mine?.let(notes::landed)
            bank.gone()
            reportPhotos.clear()
            pricePhotos.clear()
            askPhotos.clear()
            super.onCleared()
        }

        // ── Details and photos ──

        fun beginDetails() {
            val now = visit ?: return
            val address = now.address
            details.begin(
                now.day.code,
                now.day.priceOptions,
                CrewDayHomeDraft(
                    address = address?.takeIf { it.latitude != null && it.longitude != null },
                    savedAddress = address?.let { a -> listOfNotNull(a.line, a.city).filter(String::isNotBlank).joinToString(", ") },
                    optionId = now.request?.optionId,
                    addOnIds = now.request?.addOnIds.orEmpty(),
                    note = now.request?.note.orEmpty(),
                    shares = now.addressShared,
                    answers = now.pack?.answers.orEmpty().associate { it.key to it.value },
                ),
            )
            // A visit's page doesn't carry the crew's questions; the invitation does.
            if (now.pack == null && now.day.priceOptions.none { it.pack != null }) return
            viewModelScope.launch {
                (repository.invitation(now.day.code) as? NetworkResult.Success)?.data?.packages?.let(details::questions)
            }
        }

        fun sendDetails() {
            if (busy.value != null || !details.ready()) return
            val body = details.body()
            if (visit?.packagePrice != true) return step(DETAILS) { repository.setDetails(id, body) }
            if (body.answers == null) return say("Reopen your details to load the package questions.")
            forgetCard()
            clearProblem()
            working(DETAILS)
            viewModelScope.launch {
                val result = repository.setDetails(id, body)
                working(null)
                if (body != details.body()) return@launch
                when (result) {
                    is NetworkResult.Success -> {
                        show(result.data)
                        finish(DETAILS)
                    }
                    is NetworkResult.Failure -> refused(result.error)
                }
            }
        }

        private suspend fun addPricePhoto(jpeg: ByteArray): NetworkResult<String> {
            val sent = repository.uploadPhoto(id, jpeg, forProblem = false)
            if (sent !is NetworkResult.Success) return sent
            // One sent again as the app comes back waits for the visit: the photos it already has are kept.
            state.first { it.loaded != null }
            return photosTurn.withLock {
                val paths = visit?.request?.photos.orEmpty().map { it.path } + sent.data
                when (val saved = repository.setPhotos(id, paths)) {
                    is NetworkResult.Success -> sent.also { show(saved.data) }
                    is NetworkResult.Failure -> saved
                }
            }
        }

        fun shareAddress(on: Boolean) =
            step("share_address", if (on) "The crew can see your address." else "The crew can't see your address now.") {
                repository.shareAddress(id, on)
            }

        fun removePricePhoto(path: String) {
            val paths = visit?.request?.photos.orEmpty().map { it.path } - path
            step("photos") { repository.setPhotos(id, paths) }
        }

        // ── The conversation ──

        fun send(text: String) {
            if (_writing.value.sending || text.isBlank()) return
            _writing.update { it.copy(sending = true, problem = null) }
            viewModelScope.launch {
                when (val result = repository.sendMessage(id, text)) {
                    is NetworkResult.Success -> {
                        show(result.data)
                        _writing.update { it.copy(sending = false, sent = it.sent + 1) }
                    }
                    is NetworkResult.Failure -> _writing.update { it.copy(sending = false, problem = result.error.crewDayMessage) }
                }
            }
        }

        // ── Steps ──

        fun leave() = step(LEAVE) { asLeft(repository.leave(id)) }

        /** Canceling went out and got no answer: once a read shows it, nothing says any more that it didn't work. */
        private var unsureLeft = false

        /** The very answer that said nothing about it. */
        private var leftUnheard: NetworkError? = null

        /** Canceling without an answer is said as that, and the visit is read: only its own status says that it has ended. */
        override suspend fun refused(error: NetworkError) {
            super.refused(error)
            if (error !== leftUnheard) return
            leftUnheard = null
            if (!unsureLeft) return
            say(LEFT_UNHEARD)
            refresh()
        }

        /** Where only the answer got lost the visit says so at once. One that still stands keeps the question open, with why. */
        private suspend fun asLeft(answer: NetworkResult<CrewDayVisitDto>): NetworkResult<CrewDayVisitDto> {
            leftUnheard = (answer as? NetworkResult.Failure)?.error?.takeIf { it.missingCardReply }
            unsureLeft = leftUnheard != null
            if (!unsureLeft) return answer
            val now = repository.visit(id) as? NetworkResult.Success
            return now?.takeIf { it.data.status == CANCELLED }?.also { unsureLeft = false } ?: answer
        }

        fun setAccess(note: String) =
            step(ACCESS, if (note.isBlank()) "Removed." else "Saved for the crew.") {
                repository.setAccess(id, note.trim())
            }

        fun gateReady() = step("gate_ready", "We told the crew.") { repository.gateReady(id) }

        fun priceAgain() = step("price_again") { repository.priceAgain(id) }

        /** One of the crew's dates, for exactly the [terms] that stood beside it. */
        fun pickDate(
            date: String,
            terms: CrewDayYesTermsDto?,
        ) {
            val proposal = visit?.proposal ?: return
            dateYes(DATES, CrewDayPayTap.NewDate, "New date saved at the same price.") {
                repository.pickDate(id, CrewDayNewDateBody(proposal.id, date, terms?.yes(), it))
            }
        }

        // ── A yes to a date ──

        private val _termsOld = MutableStateFlow(false)

        /**
         * A yes to a date was refused because something had changed, and what stands now hasn't been read yet: nobody can agree to the terms
         * from before.
         */
        val termsOld: StateFlow<Boolean> = _termsOld.asStateFlow()

        /** So a read that began before the refusal doesn't count as having seen what changed. */
        private var datesRefused = 0

        private fun <T> refusedDate(answer: NetworkResult<T>) {
            if ((answer as? NetworkResult.Failure)?.error?.code != CHANGED) return
            datesRefused += 1
            _termsOld.value = true
        }

        /** It can hold the card anew. With a number it is noted as every such tap; a server without one for it is asked as before. */
        private fun dateYes(
            key: String,
            tap: CrewDayPayTap,
            notice: String?,
            call: suspend (tryId: String?) -> NetworkResult<CrewDayVisitResponse>,
        ) {
            if (visit?.numbers(tap) == true) {
                paying(key, tap, notice) { number -> call(number).also(::refusedDate) }
            } else {
                step(key, notice) { call(null).also(::refusedDate).visitAlone() }
            }
        }

        fun cancelDates() {
            val proposal = visit?.proposal ?: return
            step(NO_DATE) { asLeft(repository.pickDate(id, CrewDayNewDateBody(proposal.id, "cancel")).visitAlone()) }
        }

        // ── What was asked as a step of its own ──

        /** One more photo for the crew's price; it goes with the answer, not before. */
        val askPhotos = CrewDayPhotoTray(viewModelScope, kept, "crewDay.ask.photos", PRICE_PHOTOS) { repository.uploadPhoto(id, it, false) }

        private val _askCard = MutableStateFlow(false)

        /** The card wasn't good for the new day; another one can be, and the same answer after it. */
        val askCard: StateFlow<Boolean> = _askCard.asStateFlow()

        /** [answer]: `share`, `no`, or `yes` for exactly the sum and the card, or the [terms], that stood beside it. */
        fun answerAsk(
            ask: CrewDayAskDto,
            answer: String,
            terms: CrewDayYesTermsDto? = null,
        ) {
            if (answer != "yes" || !ask.holdsCard) {
                step("$ASK$answer") { repository.answerAsk(id, CrewDayAskAnswerBody(ask.id, answer)).visitAlone() }
                return
            }
            dateYes("$ASK$answer", CrewDayPayTap.AskAnswer, null) { number ->
                val body = CrewDayAskAnswerBody(ask.id, answer, cardOk = ask.card?.yes(), yes = terms?.yes(), tryId = number)
                repository.answerAsk(id, body).also {
                    _askCard.value = (it as? NetworkResult.Failure)?.error?.crewDayCode == CARD_DECLINED
                }
            }
        }

        /** [keep]: the photos already there that stay; the server wants the whole list. */
        fun sendAskedPhoto(
            ask: CrewDayAskDto,
            keep: List<String>,
        ) = step(ASK_PHOTO, "Sent to the crew.") {
            repository.answerAsk(id, CrewDayAskAnswerBody(ask.id, "photo", keep + askPhotos.paths)).visitAlone().also {
                if (it is NetworkResult.Success) askPhotos.clear()
            }
        }

        fun askDate(
            dates: List<CrewDayNamedDateBody>,
            note: String,
            terms: CrewDayYesTermsDto?,
        ) {
            val shown = visit?.canAskDate ?: return
            val yes = CrewDayChargeOkDto(shown.totalCents, shown.cardLast4).takeIf { shown.cardText.isNotBlank() }
            step(ASK_DATE, "Sent. Your visit stays until they agree.") {
                repository.askDate(id, CrewDayAskDateBody(dates, note.trim().ifEmpty { null }, yes, terms?.yes())).also(::refusedDate)
            }
        }

        fun endAsk(ask: CrewDayAskDto) = step("${ASK}end") { repository.endAsk(id, ask.id) }

        private val _extraCard = MutableStateFlow(false)

        /** The card wasn't good for the extra; while there is time, another one can be. */
        val extraCard: StateFlow<Boolean> = _extraCard.asStateFlow()

        fun answerExtra(approve: Boolean) {
            val extra = visit?.extra ?: return
            val body = CrewDayExtraAnswerBody(extra.id, approve, extra.totalCents)
            if (approve) return approveExtra(body)
            sayFree(DECLINE_EXTRA) { repository.answerExtra(id, body).also(::extraAnswered).visitAlone() }
        }

        /**
         * An answer that asks no card. Where the bank is still to answer the yes to the same thing it can't be given: the server's sentence says so once,
         * and the visit read anew shows what can.
         */
        private fun sayFree(
            key: String,
            call: suspend () -> NetworkResult<CrewDayVisitDto>,
        ) {
            var said: String? = null
            stepSaying(key, { said }) {
                val answer = call()
                val error = (answer as? NetworkResult.Failure)?.error
                if (error?.crewDayCode != BANK_SILENT) return@stepSaying answer
                said = error.crewDayMessage
                (repository.visit(id) as? NetworkResult.Success) ?: visit?.let { NetworkResult.Success(it) } ?: answer
            }
        }

        private fun approveExtra(body: CrewDayExtraAnswerBody) =
            paying(EXTRA_YES, CrewDayPayTap.Extra, to = body.id) { repository.answerExtra(id, body.copy(tryId = it)).also(::extraAnswered) }

        private fun extraAnswered(result: NetworkResult<*>) {
            val code = (result as? NetworkResult.Failure)?.error?.crewDayCode
            _extraCard.value = code == EXTRA_CARD_FAILED || code == FORM_OLD || wallet.refused(code)
        }

        /** Stripe's form for another card, for this extra alone and exactly the total on screen. */
        fun useCardForExtra() {
            val extra = visit?.extra ?: return
            if (busy.value != null) return
            forgetCard()
            kept[EXTRA] = extra.id
            kept[TOTAL] = extra.totalCents
            openForm("Use this card")
        }

        /** [shown]: the sum and the card that stood beside the button, or null where nothing did. */
        fun looksGood(shown: CrewDayPayDto?) {
            if (visit?.bankWaiting == true) return
            paying(LOOKS_GOOD, CrewDayPayTap.LooksGood) { repository.looksGood(id, shown?.yes(), it) }
        }

        /** Pays what waits, for exactly the sum and the card in [shown]. */
        fun pay(shown: CrewDayPayDto) {
            val page = visit?.takeIf { it.bankWaiting != true } ?: return
            if (page.paymentNeedsApproval == true) return payAnew(page, shown)
            paying(PAY, CrewDayPayTap.Pay) { repository.pay(id, shown.yes(), it) }
        }

        /**
         * The bank still waits for an approval, and this yes ends that payment and makes a new one. So the visit is read first, and the yes only
         * goes out where it says the same right now, with the card and the sum that stood beside the button. Else the page shows how it stands.
         */
        private fun payAnew(
            page: CrewDayVisitDto,
            shown: CrewDayPayDto,
        ) {
            if (busy.value != null || _payNote.value != null) return
            clearProblem()
            working(PAY)
            goesOut()
            viewModelScope.launch {
                val now = (repository.visit(id) as? NetworkResult.Success)?.data
                val same = now?.stillAsks(page, shown) == true && sentBy == notes.person()
                if (now != null && same) {
                    val numbered = now.numbers(CrewDayPayTap.Pay)
                    val note = noted(CrewDayPayTap.Pay, numbered = numbered) ?: return@launch
                    goesOut(CrewDayAsked(CrewDayPayTap.Pay.name))
                    return@launch ended(PAY, note, sending(note) { repository.pay(id, shown.yes(), note.tryId) })
                }
                now?.let(::show)
                look()
                if (visit?.isPaid != true) say(if (now == null) NOT_SENT else CHANGED_SINCE)
            }
        }

        /**
         * The home's yes to another of this crew's days, for exactly what stood there. Its visit stays until that worked. It can hold the
         * card anew, so it goes by its number as every such yes, and a lost answer is asked about, never guessed.
         */
        fun moveTo(day: CrewDayInsteadDto) =
            dateYes(MOVE, CrewDayPayTap.Instead, null) { number ->
                repository.moveVisit(id, CrewDayInsteadBody(day.code, day.yes?.yes(), tryId = number))
            }

        private val _hiding = MutableStateFlow<CrewDayInsteadDto?>(null)

        /** A day that is put away, as long as that can be taken back: the server has no way back. */
        val hiding: StateFlow<CrewDayInsteadDto?> = _hiding.asStateFlow()
        private var undoable: Job? = null
        private val _putAway = MutableStateFlow(emptySet<String>())

        /** Days whose "no" is on its way or there: they stay out of the list, and nothing takes that back. */
        val putAway: StateFlow<Set<String>> = _putAway.asStateFlow()

        fun hideDay(day: CrewDayInsteadDto) {
            undoable?.cancel()
            // Another one still waits: it is put away now.
            _hiding.value?.let { before -> viewModelScope.launch { putAway(before) } }
            _hiding.value = day
            undoable =
                viewModelScope.launch {
                    delay(UNDO_MS)
                    // From here on it can't be undone, so nothing offers that.
                    _putAway.update { it + day.code }
                    _hiding.value = null
                    viewModelScope.launch { putAway(day) }
                }
        }

        private suspend fun putAway(day: CrewDayInsteadDto) {
            _putAway.update { it + day.code }
            val done = repository.hideInstead(id, day.code)
            if (done is NetworkResult.Success && busy.value == null) show(done.data)
            if (done is NetworkResult.Failure) _putAway.update { it - day.code }
        }

        fun keepShowing() {
            undoable?.cancel()
            _hiding.value = null
        }

        /** The bank's own page. Where the word after it takes a number, that is on the disk first; else the page doesn't open. */
        private suspend fun askBank(approve: CrewDayApproveDto?) {
            val asked = approve?.takeIf { it.clientSecret.isNotBlank() } ?: return
            late = null
            // Another person than the one whose step went out: this approval is none of theirs, and nothing is noted for them.
            val who = sentBy?.takeIf { it == notes.person() }
            // Something else of the visit is still open: no approval beside it.
            if (who == null || _payNote.value != null || visit?.bankWaiting == true) return
            val came = visit
            val about = came?.cardTerms?.shown
            val numbers = came?.numbers(CrewDayPayTap.Check) == true
            val note = if (numbers) noted(CrewDayPayTap.Check, about) ?: return else null
            val ask = CrewDayBankPage.Ask(asked, note, about, came?.approvalTerms(), who, sentAs)
            // Also one that came back to the front before the answer did: the visit is read anew first.
            if (front && departures == sentAt) return openBank(ask)
            hold(ask)
            openLateBankPage()
        }

        private fun openBank(ask: CrewDayBankPage.Ask) {
            // Under way again from here to the bank's answer, so that nothing asks what became of it meanwhile.
            ask.note?.let(notes::leaves)
            if (!bank.opened(ask.note, ask.about, visit?.cardTerms?.totalCents, ask.by)) {
                // Nothing was sent for it yet.
                ask.note?.let {
                    notes.landed(it)
                    notes.forget(id, it)
                }
                _payNote.value = notes.of(id)
                return say(NOT_STARTED)
            }
            ready = ask
            _cardAsk.value = CrewDayCardAsk.Bank(ask.approve)
        }

        /** Nothing travels for it while it waits: "Check again" may ask about its tap, and no button beside it takes money. */
        private fun hold(ask: CrewDayBankPage.Ask) {
            late = ask
            ask.note?.let(notes::landed)
            _payNote.value = notes.of(id)
        }

        fun pageInFront(shown: Boolean) {
            if (front && !shown) departures++
            front = shown
            if (!shown) leaveCard()
            // Asked but not on the screen yet: it waits like one that came late.
            if (shown || _cardAsk.value !is CrewDayCardAsk.Bank) return
            _cardAsk.value = null
            bank.closed()
            bank.settled()
            ready?.let(::hold)
        }

        /**
         * An approval that came while the page wasn't in front, or after it had left since its step went out. The visit is read anew first,
         * and only where the tap is still the current one and everything is as it was, the bank's page opens. Else the approval is dropped and the visit needs a new yes. Without an
         * answer it waits on.
         */
        fun openLateBankPage() {
            val ask = late ?: return
            if (!front || busy.value != null) return
            late = null
            working(CHECK)
            val left = departures
            viewModelScope.launch {
                val answer = repository.visit(id)
                working(null)
                val now = (answer as? NetworkResult.Success)?.data
                val closed = (answer as? NetworkResult.Failure)?.let { CrewDayUiState.Error(it.error).closed } == true
                when {
                    !bank.isCurrent(ask) -> _payNote.value = notes.of(id)
                    closed -> refresh(quiet = false)
                    now == null -> {
                        hold(ask)
                        say(NOT_ASKED)
                    }
                    // Left again during the read: it says what stood before that. Once more, when in front.
                    !front || departures != left -> {
                        hold(ask)
                        openLateBankPage()
                    }
                    !now.bankWaiting && ask.terms != null && now.approvalTerms() == ask.terms -> {
                        show(now)
                        clearProblem()
                        openBank(ask)
                    }
                    else -> {
                        ask.note?.let { notAbout(it, now) } ?: show(now)
                        say(TERMS_CHANGED)
                    }
                }
            }
        }

        /** One press pauses the payment; what is wrong is asked after it. [then]: the form, also when the press didn't get through. */
        fun pauseAndReport(then: () -> Unit) {
            if (busy.value != null) return
            working("report")
            viewModelScope.launch {
                val opened = repository.reportProblem(id, CrewDayReportBody())
                if (opened is NetworkResult.Success) show(opened.data)
                working(null)
                then()
                if (opened is NetworkResult.Failure) notPaused(opened.error)
            }
        }

        /** Only the server's yes is a pause: without one the form says so, unless the visit shows it went through after all. */
        private suspend fun notPaused(error: NetworkError) {
            val refused = !error.missingCardReply
            say(if (refused) error.crewDayMessage else "We don't know whether your report got through. You can send it here.")
            refresh()
            if (visit?.problem?.isOpen == true) clearProblem()
        }

        fun report(
            kind: String,
            note: String,
        ) = step(REPORT) { repository.reportProblem(id, CrewDayReportBody(kind, note.trim(), reportPhotos.paths)) }

        /** Yes or no to the crew's offer, for exactly the total on screen and the card in [shown]; or `help` from Pantopus. */
        fun settle(
            answer: String,
            shown: CrewDayPayDto? = null,
        ) {
            val offer = visit?.problem?.offer
            if (answer == HELP) {
                val asked: (CrewDayVisitDto) -> Boolean = { it.problem?.let { case -> case.isOpen && !case.can.help } == true }
                val help = CrewDaySettleBody(HELP, offer?.id)
                return stepOnce(CrewDayOnce("$SETTLE$HELP", HELP, { null }, asked)) { repository.settleProblem(id, help).visitAlone() }
            }
            if (offer == null) return
            val body = CrewDaySettleBody(answer, offer.id, offer.totalCents.takeIf { answer == ACCEPT }, shown?.yes())
            // A yes to coming back asks no card: a payment nobody knows the end of doesn't keep it waiting.
            val free = offer.isOpen && offer.kind == COME_BACK && (_payNote.value != null || bank.approved.value != null)
            if (answer == ACCEPT && !free) {
                val passed =
                    _payNote.value?.takeIf {
                        offer.isOpen && offer.canAccept == true && it.tryId != null && it.tryId == _bankAnswered.value &&
                            visit?.numbers(CrewDayPayTap.Settle) == true && bank.approved.value == null
                    }
                // A yes to a lower price or to the work put right lets the payment go on.
                paying("$SETTLE$answer", CrewDayPayTap.Settle, to = offer.id, inPlaceOf = passed) {
                    repository.settleProblem(id, body.copy(tryId = it))
                }
            } else {
                sayFree("$SETTLE$answer") { repository.settleProblem(id, body).visitAlone() }
            }
        }

        /** Opened with one press, by mistake: the payment goes on as before. */
        fun unpause() = step(UNPAUSE, "Unpaused. Nothing was reported.") { repository.withdrawProblem(id) }

        fun appeal(note: String) {
            val words = note.trim()
            val before = visit?.problem?.history.orEmpty().timesAppealed(words)
            val arrived: (CrewDayVisitDto) -> Boolean = {
                it.problem?.let { case -> case.myAppeal || case.history.timesAppealed(words) > before } == true
            }
            stepOnce(CrewDayOnce(APPEAL, words, { "Pantopus support looks again." }, arrived)) { repository.appealProblem(id, words) }
        }

        /** A step that Pantopus support is told of. Where only its answer got lost the visit says so, and it isn't sent twice. */
        private fun stepOnce(
            step: CrewDayOnce<CrewDayVisitDto>,
            call: suspend () -> NetworkResult<CrewDayVisitDto>,
        ) = stepSaying(step.key, step.notice) { unheard.send(step, call) {} }

        private val _homeSave = MutableStateFlow<CrewDayHomeSaveDto?>(null)

        /** What saving this visit to the home would keep; null until read, and from a server that can't. */
        val homeSave: StateFlow<CrewDayHomeSaveDto?> = _homeSave.asStateFlow()

        private var homeSaveRead = 0

        /** Without an answer it stays. A refusal takes it away, and with it the names of who lives there. */
        fun readHomeSave() {
            val turn = ++homeSaveRead
            viewModelScope.launch {
                val answer = repository.homeSave(id)
                when (answer) {
                    is NetworkResult.Success -> if (turn == homeSaveRead) _homeSave.value = answer.data
                    // Also where another read has begun since: the names go now, and only that one's answer can bring them back.
                    is NetworkResult.Failure -> if (answer.error.endsReading) _homeSave.value = null
                }
            }
        }

        /** [read]: what stood on the sheet. When somebody else can read it by now, or the price changed, it is read again first. */
        fun saveToHome(
            read: CrewDayHomeSaveDto,
            showPrice: Boolean,
        ) = step(HOME_SAVE, "Saved to your home.") {
            when (val saved = repository.saveToHome(id, showPrice, read.shown)) {
                is NetworkResult.Success -> {
                    homeSaveRead++
                    _homeSave.value = saved.data
                    repository.visit(id)
                }
                is NetworkResult.Failure -> {
                    // Not theirs to save any more: the names go now, whether or not the next read gets an answer.
                    if (saved.error.endsReading) _homeSave.value = null
                    readHomeSave()
                    saved
                }
            }
        }

        fun remind(on: Boolean) = step("remind") { repository.remindNextSeason(id, on) }

        fun setReminder(
            on: Boolean,
            months: Int?,
        ) = step("remind") { repository.setReminder(id, on, months) }

        fun setHearAgain(on: Boolean) = step("hear_again") { repository.setHearAgain(id, on) }

        // ── Another card, with a yes to the terms beside the button ──

        /** This visit's refused setup stays retired in memory across sheet dismissal and failed reads. */
        private class RefusedWallet(
            val payer: String,
            val retired: String,
        ) {
            fun allows(setup: CrewDayCardSetupDto): Boolean =
                setup.setupIntentId.isNotBlank() && setup.setupIntentId != retired && setup.clientSecret.isNotBlank()
        }

        /** Each review has its own lifetime and must check the terms on that sheet again. */
        private class Replacement(
            val refusal: RefusedWallet,
            val visit: CrewDayVisitDto,
        ) {
            val payer: String get() = refusal.payer
        }

        private var reviewVersion = 0
        private var refusedWallet: RefusedWallet? = null
        private var replacement: Replacement? = null

        private fun startReview(): Boolean {
            val refusal = refusedWallet ?: return true
            val seen = visit ?: return false
            // A new sheet or another choice after a decline. This only binds the review, never authorizes a setup or a send.
            if (replacement == null) replacement = Replacement(refusal, seen)
            if (cardTerms.chosen.value == refusal.retired) {
                discardChange()
                return false
            }
            return reviewStillOpen()
        }

        /** Stripe's form only saves the card: it covers the terms, so the yes is a tap of its own after it. */
        fun takeCard() {
            if (busy.value != null || cardTerms.read.value == null || cardTerms.statusOnly.value) return
            if (startReview()) openForm("Save this card", forTerms = true)
        }

        private fun checkReplacement(
            review: Replacement?,
            result: NetworkResult<CrewDayVisitDto>,
        ) {
            if (review == null || review !== replacement) return
            val now = (result as? NetworkResult.Success)?.data
            if (now?.canReplaceCardFrom(review.visit) == true && review.payer == notes.person() && notes.of(id) == null) return
            leaveCard()
            discardChange()
            _payNote.value = notes.of(id)
        }

        private fun reviewStillOpen(): Boolean {
            val review = replacement ?: return refusedWallet == null
            val samePayer = review.payer == notes.person()
            val sameTerms = visit?.canReplaceCardFrom(review.visit) == true && cardTerms.read.value?.terms == review.visit.cardTerms
            val current = front && !accessLost && !unread.value && notes.of(id) == null
            if (samePayer && sameTerms && current) return true
            discardChange()
            _payNote.value = notes.of(id)
            if (!samePayer) closeIfDenied(NetworkError.Forbidden)
            return false
        }

        /** A resume read can still be in flight. Each replacement tap needs its own read, including after the card sheet. */
        private suspend fun confirmReplacement(
            review: Replacement?,
            version: Int,
            consent: CrewDayYesTermsDto? = null,
        ): Boolean {
            if (review == null) return refusedWallet == null
            if (consent != null && consent != review.visit.cardTerms) return false
            val result = repository.visit(id)
            return when {
                review !== replacement -> false
                cardReadDenied(review.payer, result) != null -> {
                    discardChange()
                    false
                }
                !front || version != reviewVersion -> false
                else -> {
                    checkReplacement(review, result)
                    if (review !== replacement && result is NetworkResult.Success) show(result.data)
                    review === replacement && reviewStillOpen()
                }
            }
        }

        private fun cardTaken(result: CrewDayCardResult) {
            if (result == CrewDayCardResult.Done) cardTerms.taken() else cardTerms.formLeft()
            working(null)
            if (result is CrewDayCardResult.Refused) say(result.message ?: CrewDayStripeErrors.CARD_NOT_SAVED)
        }

        /** Writing the new number can suspend while the person leaves or another read closes the review. */
        private fun stillReviewed(
            typed: Replacement?,
            version: Int,
            note: CrewDayPayNote,
        ): Boolean {
            if (typed == null) return true
            val current = typed === replacement && version == reviewVersion && front && !accessLost
            if (current && typed.payer == note.accountId && typed.payer == notes.person()) return true
            notes.landed(note)
            notes.forget(id, note)
            discardChange()
            _payNote.value = notes.of(id)
            working(null)
            return false
        }

        /** The yes, to exactly the [terms] that stood beside the button, with the card that was typed. */
        fun sayYes(terms: CrewDayYesTermsDto) {
            val card = cardTerms.chosen.value ?: return
            val free = busy.value == null && _payNote.value == null
            if (visit == null || !free || !startReview()) return
            val typed = replacement
            val version = reviewVersion
            clearProblem()
            working(CARD)
            goesOut()
            viewModelScope.launch {
                if (!confirmReplacement(typed, version, terms)) return@launch working(null)
                val finishing = bank.approved.value
                if ((cardTerms.plain != null || finishing != null) && !standsAsSent(card, terms, finishing)) return@launch
                // This card takes its place. What was open about the one before can't block it any more.
                bank.settled()
                val seen = visit ?: return@launch working(null)
                sentAs = CrewDayAsked(CrewDayPayTap.Card.name, HOLD.takeUnless { cardTerms.read.value?.pays == true })
                if (cardTerms.plain == card || !seen.numbers(CrewDayPayTap.Card)) {
                    sayPlainYes(card, terms)
                } else {
                    sayNumberedYes(card, terms, seen, typed, version)
                }
            }
        }

        private suspend fun sayNumberedYes(
            card: String,
            terms: CrewDayYesTermsDto,
            seen: CrewDayVisitDto,
            typed: Replacement?,
            version: Int,
        ) {
            val note = noted(CrewDayPayTap.Card, numbered = true)?.takeIf { stillReviewed(typed, version, it) } ?: return
            replacement = null
            cardTerms.plainAnswered()
            cardTerms.sending(numbered = true)
            val body = CrewDayCardBody(card, yes = terms.yes(), tryId = note.tryId)
            val answer =
                sending(note) {
                    val result = repository.changeCard(id, body)
                    val refusal = (result as? NetworkResult.Failure)?.error
                    if (typed == null && refusal?.refusedCrewWallet(note.tryId) == true) {
                        offerReplacement(note, seen, terms, version, refusal, card)
                        null
                    } else {
                        result
                    }
                } ?: return
            if (!sameCardPayer()) return
            if (!judged(note, answer)) {
                if (cardTerms.chosen.value == card) discardChange()
                working(null)
                return unknown(answer)
            }
            when (answer) {
                is NetworkResult.Success -> yesTaken(answer.data)
                is NetworkResult.Failure -> yesRefused(answer.error, note.ofMine(answer))
            }
        }

        private suspend fun yesTaken(answer: CrewDayVisitResponse) {
            cardTerms.drop()
            cardTerms.plainAnswered()
            answer.booking?.let(::show)
            working(null)
            went(CARD, answer)
        }

        /**
         * The same where the server takes no number, or took none when this card went out first. A payment is noted, and after a lost answer no
         * button pays until the visit says more. A hold without an answer can be asked for again, card and terms as they are, on a new press.
         */
        private suspend fun sayPlainYes(
            card: String,
            terms: CrewDayYesTermsDto,
        ) {
            val before = cardTerms.plain == card
            val waited = visit?.waitsForCard == true
            val pays = cardTerms.read.value?.pays == true
            val note = if (pays) noted(CrewDayPayTap.Card, numbered = false) ?: return else null
            cardTerms.goesPlain(card, terms)
            cardTerms.sending(numbered = false, once = pays)
            val body = CrewDayCardBody(card, yes = terms.yes())
            val answer = if (note == null) repository.changeCard(id, body) else sending(note) { repository.changeCard(id, body) }
            if (!sameCardPayer()) return
            if (note != null && !judged(note, answer)) {
                (answer as? NetworkResult.Success)?.data?.booking?.let(::show)
                cardTerms.unanswered()
                working(null)
                return unknown(answer)
            }
            when (answer) {
                is NetworkResult.Success -> yesTaken(answer.data)
                is NetworkResult.Failure -> {
                    if (!before && !answer.error.missingCardReply) cardTerms.plainAnswered()
                    yesRefused(answer.error, tried = null, waited)
                }
            }
        }

        /**
         * A card went out before without a number, and its answer was lost. Nobody can ask for that very tap, so the visit is read before the
         * next yes goes out. Where that can't be read nothing is sent; where anything stands otherwise, the page shows it for a yes of its own.
         */
        private suspend fun standsAsSent(
            card: String,
            terms: CrewDayYesTermsDto?,
            /** The bank approved another card before this one. If that hold stands by now, this one isn't sent: there are never two. */
            finishing: CrewDayApproved? = null,
        ): Boolean {
            val seen = visit
            val answer = repository.visit(id)
            if (cardReadDenied(sentBy, answer) != null) return false
            val now = (answer as? NetworkResult.Success)?.data
            if (now == null) {
                working(null)
                say(NOT_SENT)
                return false
            }
            val unchanged = cardTerms.plain != card || cardTerms.plainShown == now.cardTerms?.shown
            val waits = finishing == null || now.waitsOn(finishing)
            val same = seen != null && unchanged && waits && now.standsAs(seen) && now.cardTerms == terms
            show(now)
            if (same) return true
            forgetCard()
            cardTerms.plainAnswered()
            cardTerms.begin(now)
            working(null)
            finish(CARD)
            say(LOOK_FIRST.takeUnless { now.isPaid })
            return false
        }

        /** Keep the number in flight during this read. Asking for its history would lose the one direct answer. */
        private suspend fun offerReplacement(
            note: CrewDayPayNote,
            seen: CrewDayVisitDto,
            terms: CrewDayYesTermsDto,
            version: Int,
            error: NetworkError,
            retired: String,
        ) {
            cardTerms.drop()
            if (!sameCardPayer()) return
            wallet.refused(error.crewDayCode)
            val result = repository.visit(id)
            if (cardReadDenied(note.accountId, result) != null) return discardChange()
            val now = (result as? NetworkResult.Success)?.data
            val current = front && !accessLost && version == reviewVersion && visit === seen && note == notes.of(id)
            val reviewed =
                note.accountId == sentBy && retired.isNotBlank() && terms == cardTerms.read.value?.terms && terms == seen.cardTerms
            if (now != null) show(now)
            if (current && reviewed && now?.canReplaceCardFrom(seen) == true) {
                notes.forget(id, note)
                if (notes.of(id) == null && sameCardPayer()) {
                    _payNote.value = null
                    val refusal = RefusedWallet(note.accountId, retired)
                    refusedWallet = refusal
                    replacement = Replacement(refusal, now)
                    cardTerms.beginReplacement(now)
                    say(error.crewDayMessage)
                    working(null)
                    return
                }
            }
            discardChange()
            _payNote.value = notes.of(id)
            working(null)
        }

        private fun discardChange() {
            forgetCard()
            cardTerms.discardChange()
            saidOfTap = null
            clearProblem()
        }

        private fun sameCardPayer(): Boolean {
            if (sentBy != null && sentBy == notes.person()) return true
            discardChange()
            closeIfDenied(NetworkError.Forbidden)
            return false
        }

        private suspend fun yesRefused(
            error: NetworkError,
            tried: CrewDayTryDto?,
            /** Without a number: the visit waited for a card when this one went out. */
            waited: Boolean = false,
        ) {
            val code = error.crewDayCode
            val lost = error.missingCardReply
            if (wallet.refused(code) || code in CARD_REFUSED) cardTerms.drop()
            if (!lost) cardTerms.refused(code)
            working(null)
            error.crewDayFirstPayment?.let { _firstPaid.value = it }
            sayOf(tried, error.crewDayMessage)
            refresh()
            // Neither a yes nor a no: the sheet goes, and the page shows the visit with the server's words.
            if (code == STATUS_ONLY) return finish(CARD)
            // It waited for a card and doesn't any more: this one went through before the answer was lost, now or at the tap before this one.
            val unknown = lost || code == NOT_NEEDED
            if (unknown && waited && visit?.waitsForCard == false) {
                cardTerms.drop()
                clearProblem()
                finish(CARD)
            }
        }

        private val _firstPaid = MutableStateFlow<String?>(null)

        /** The same words as the visit's own `first_payment`, from the refusal of a card that came after it was paid. */
        val firstPaid: StateFlow<String?> = _firstPaid.asStateFlow()

        private val _priceTrouble = MutableStateFlow<CrewDayPriceTrouble?>(null)

        /** Why the last yes to a price was refused, where its total isn't known or became another one. */
        val priceTrouble: StateFlow<CrewDayPriceTrouble?> = _priceTrouble.asStateFlow()

        fun totalAgain() {
            _priceTrouble.value = null
            viewModelScope.launch { refresh() }
        }

        // ── The card ──

        /** Use exactly the household's review. Another card without a reservation has no quote. */
        fun useCard(
            review: CrewDayVisitDto?,
            button: String,
            /** They ticked that they may arrange this work; null where it wasn't asked. */
            mayArrange: Boolean? = null,
        ) {
            if (busy.value != null || visit?.bankWaiting == true) return
            // An older card action without consent terms cannot bypass the typed review.
            if (review?.quote == null && refusedWallet != null) return
            val quote = review?.quote
            val revision = quote?.packageRevision
            if (review?.revised == true) {
                val current = visit
                val hold = review.walkUp?.takeIf { it.state == "price" }?.consentText ?: quote?.consentText
                if (hold.isNullOrBlank()) return reviewPackage(quote?.total)
                val changed = current?.quote != quote || current?.address != review.address || current?.pack != review.pack
                if (revision.isNullOrBlank() || changed || current?.canReserve() != true) return reviewPackage(quote?.total)
                if (kept.get<String>(PACKAGE_REVISION) != revision) forgetCard()
            }
            _priceTrouble.value = null
            kept[PACKAGE_REVISION] = revision
            kept[MAY_ARRANGE] = mayArrange
            kept[QUOTE_NO] = quote?.no
            kept[TOTAL] = quote?.totalCents
            openForm(button)
        }

        /** Nothing went out. [was]: the total they said yes to; where it is another one now the page names both. */
        private fun reviewPackage(was: Int? = kept[TOTAL]) {
            forgetCard()
            working(null)
            val changed = was?.let { visit?.totalChanged(it) }
            _priceTrouble.value = changed
            val what = if (visit?.packagePrice == false) "price" else "package and its price"
            if (changed == null) say("Check the $what again before reserving.")
            finish(CARD)
            load()
        }

        private class CardRequest(
            val payer: String,
            val visit: CrewDayVisitDto,
            val forTerms: Boolean,
        ) {
            var setup: Job? = null
            var payerChanged = false
        }

        private var pendingForm: CardRequest? = null
        private var presentedForm: CardRequest? = null

        init {
            viewModelScope.launch {
                notes.people().collect { payer ->
                    bank.followPerson(payer)
                    if (sentBy != payer) reviewVersion++
                    if (refusedWallet?.let { it.payer != payer } == true) {
                        refusedWallet = null
                        discardChange()
                        closeIfDenied(NetworkError.Forbidden)
                    }
                    pendingForm?.let { if (it.payer != payer) leaveCard() }
                    presentedForm?.let { if (it.payer != payer) it.payerChanged = true }
                }
            }
        }

        private fun openForm(
            button: String,
            forTerms: Boolean = false,
        ) {
            val payer = notes.person() ?: return
            val seen = visit?.takeIf { it.id == id && !it.bankWaiting } ?: return
            if (!front || !mayRefresh || _payNote.value != null) return
            cardTerms.clearStatus()
            if (!forTerms) cardTerms.formLeft()
            clearProblem()
            working(CARD)
            if (!forTerms && kept.get<Boolean>(SAVED) == true) {
                viewModelScope.launch { sendCard() }
                return
            }
            val request = CardRequest(payer, seen, forTerms)
            val typed = replacement.takeIf { forTerms }
            val version = reviewVersion
            pendingForm = request
            request.setup =
                viewModelScope.launch {
                    if (forTerms && !confirmReplacement(typed, version)) {
                        if (pendingForm === request) leaveCard()
                        return@launch
                    }
                    val ready = wallet.ready()
                    if (!stillAsking(request)) return@launch
                    val setup = repository.cardSetup(id, ready != null, request.revision())
                    if (!stillAsking(request)) return@launch
                    when (setup) {
                        is NetworkResult.Success -> offerForm(typed, CrewDayCardAsk.Form(setup.data, ready, button))
                        is NetworkResult.Failure -> {
                            pendingForm = null
                            working(null)
                            noForm(setup.error, forTerms)
                        }
                    }
                }
        }

        /** Only a price with its tax on top is named before its card. */
        private fun CardRequest.revision(): String? =
            kept.get<String>(PACKAGE_REVISION).takeIf { !forTerms && visit.quote?.taxAdded == true }

        private suspend fun noForm(
            error: NetworkError,
            forTerms: Boolean,
        ) {
            val agreed = kept.get<Int>(TOTAL).takeIf { !forTerms }
            refused(error)
            if (agreed != null && priceRefused(error, agreed)) finish(CARD)
        }

        private fun offerForm(
            typed: Replacement?,
            form: CrewDayCardAsk.Form,
        ) {
            if (typed?.refusal?.allows(form.setup) == false) {
                leaveCard()
                discardChange()
            } else {
                _cardAsk.value = form
            }
        }

        private fun sameVisit(request: CardRequest): Boolean =
            !request.payerChanged && request.payer == notes.person() && request.visit === visit

        private fun stillAsking(request: CardRequest): Boolean {
            if (pendingForm !== request) return false
            val current = front && sameVisit(request)
            if (current && (!request.forTerms || reviewStillOpen())) return true
            leaveCard()
            return false
        }

        /** The page or its review closed while waiting for readiness, setup or a wallet notice. */
        fun leaveCard() {
            reviewVersion++
            val request = pendingForm ?: return
            pendingForm = null
            request.setup?.cancel()
            if (_cardAsk.value is CrewDayCardAsk.Form) _cardAsk.value = null
            working(null)
        }

        /** Claim this exact request once, only after the final readiness check. */
        internal fun presentForm(form: CrewDayCardAsk.Form): Boolean {
            val request = pendingForm ?: return false
            if (_cardAsk.value !== form || !stillAsking(request)) return false
            pendingForm = null
            presentedForm = request
            if (request.forTerms) cardTerms.formOpened(form.setup.setupIntentId) else kept[SETUP] = form.setup.setupIntentId
            cardAskShown()
            return true
        }

        fun cardAskShown() {
            _cardAsk.value = null
        }

        fun cardFormEnded(result: CrewDayCardResult) {
            val request = presentedForm ?: return restoredForm(result)
            presentedForm = null
            if (!sameVisit(request) || request.forTerms != cardTerms.formOpen) {
                if (request.forTerms) cardTerms.formLeft() else forgetCard()
                working(null)
                return
            }
            if (request.forTerms) return cardTaken(result)
            when (result) {
                CrewDayCardResult.Done -> {
                    kept[SAVED] = true
                    working(CARD)
                    viewModelScope.launch { sendCard() }
                }
                CrewDayCardResult.Left -> working(null)
                is CrewDayCardResult.Refused -> {
                    working(null)
                    say(result.message ?: CrewDayStripeErrors.CARD_NOT_SAVED)
                }
            }
        }

        /** Android ended the app behind Stripe's form: the card that was typed stays. Nothing goes out without a new press. */
        private fun restoredForm(result: CrewDayCardResult) {
            if (cardTerms.formOpen) return cardTaken(result)
            if (result is CrewDayCardResult.Refused) say(result.message ?: CrewDayStripeErrors.CARD_NOT_SAVED)
            if (result == CrewDayCardResult.Done && kept.get<String>(SETUP) != null && kept.get<String>(EXTRA) == null) kept[SAVED] = true
        }

        private fun currentPrice(
            quoteNo: Int,
            revision: String?,
        ): Boolean {
            val current = visit
            if (revision == null && current?.revised != true) return true
            val price = current?.quote ?: return false
            val same = price.no == quoteNo && price.totalCents == kept.get<Int>(TOTAL)
            return same && current.canReserve() && !revision.isNullOrBlank() && price.packageRevision == revision
        }

        private suspend fun sendCard() {
            val setup = kept.get<String>(SETUP) ?: return working(null)
            goesOut()
            val extra = kept.get<String>(EXTRA)
            if (extra != null) {
                val answer = CrewDayExtraAnswerBody(extra, approve = true, kept.get<Int>(TOTAL) ?: 0, setup)
                forgetCard()
                working(null)
                return approveExtra(answer)
            }
            val quoteNo = kept.get<Int>(QUOTE_NO)
            if (quoteNo == null) return sendChange(setup)
            val revision = kept.get<String>(PACKAGE_REVISION)
            if (!currentPrice(quoteNo, revision)) return reviewPackage()
            val body =
                CrewDayCardBody(
                    setup,
                    quoteNo,
                    kept[TOTAL],
                    consent = true,
                    mayArrange = kept[MAY_ARRANGE],
                    packageRevision = revision,
                )
            when (val result = repository.reserve(id, body)) {
                is NetworkResult.Success -> {
                    forgetCard()
                    result.data.booking?.let(::show)
                    working(null)
                    finish(CARD)
                    askBank(result.data.approve)
                }
                is NetworkResult.Failure -> {
                    val agreed = kept.get<Int>(TOTAL)
                    if (revision != null && result.error.crewDayCode == QUOTE_CHANGED) {
                        // Clear both ticks, even if the quote number and total stayed the same.
                        forgetCard()
                        finish(CARD)
                    }
                    // Silence, 408, 429 or a fault of the server is no refusal: the card that is saved goes out again on the next press.
                    if (!result.error.missingCardReply && result.error.crewDayCode != QUOTE_CHANGED) forgetCard()
                    working(null)
                    reservationRefused(result.error, agreed)
                }
            }
        }

        /** Another card, where the visit doesn't say what a tap agrees to. One that is saved already is only sent again when no answer came. */
        private suspend fun sendChange(setup: String) {
            if (cardTerms.plain != null && !standsAsSent(setup, terms = null)) return
            if (cardTerms.plain != setup && visit?.numbers(CrewDayPayTap.Card) == true) {
                cardTerms.plainAnswered()
                forgetCard()
                working(null)
                return paying(CARD, CrewDayPayTap.Card) { repository.changeCard(id, CrewDayCardBody(setup, tryId = it)) }
            }
            // A payment that failed is paid with it now: noted, and after a lost answer only the server's word on the visit ends it.
            if (visit?.status == "payment_failed") {
                forgetCard()
                working(null)
                return paying(CARD, CrewDayPayTap.Card, numbered = false) { repository.changeCard(id, CrewDayCardBody(setup)) }
            }
            sentAs = CrewDayAsked(CrewDayPayTap.Card.name, HOLD)
            cardTerms.goesPlain(setup, terms = null)
            when (val result = repository.changeCard(id, CrewDayCardBody(setup))) {
                is NetworkResult.Success -> {
                    forgetCard()
                    cardTerms.plainAnswered()
                    result.data.booking?.let(::show)
                    working(null)
                    finish(CARD)
                    askBank(result.data.approve)
                }
                is NetworkResult.Failure -> {
                    if (!result.error.missingCardReply) {
                        forgetCard()
                        cardTerms.plainAnswered()
                    }
                    working(null)
                    wallet.refused(result.error.crewDayCode)
                    say(result.error.crewDayMessage)
                    refresh()
                    val wentThrough = visit?.let { now -> now.actions.none { it.key == "fix_card" } } == true
                    if (result.error.missingCardReply && wentThrough) {
                        forgetCard()
                        clearProblem()
                        finish(CARD)
                    }
                }
            }
        }

        /** Says why and reads the visit again, whatever went wrong: the server may have booked it before the answer was lost. */
        private suspend fun reservationRefused(
            error: NetworkError,
            /** The total they said yes to. */
            agreed: Int?,
        ) {
            wallet.refused(error.crewDayCode)
            val gone = error.crewDayCode == TIME_TAKEN
            say(error.crewDayMessage + if (gone) " If your bank still shows a hold, it's being let go." else "")
            refresh()
            val lost = error.missingCardReply
            val now = visit ?: return
            if (priceRefused(error, agreed)) {
                // With another price the sheet has closed already.
                if (error.crewDayCode != QUOTE_CHANGED) finish(CARD)
                return
            }
            // On the day itself the last opening can go while the card is asked: nothing is left to hold, and the page says so.
            if (now.agreement == null && !now.canReserve()) return finish(CARD)
            if (lost && now.agreement != null) {
                forgetCard()
                clearProblem()
                finish(CARD)
            }
        }

        /** The page says it under the visit's state, and the card that was given for that price is let go. */
        private fun priceRefused(
            error: NetworkError,
            agreed: Int?,
        ): Boolean {
            val trouble = visit?.priceTrouble(error, agreed) ?: return false
            forgetCard()
            clearProblem()
            _priceTrouble.value = trouble
            return true
        }

        /** [isClosed]: whether the payment that was asked about is canceled by now; asked where the page ended without a yes. */
        fun bankEnded(
            result: CrewDayCardResult,
            isClosed: suspend (CrewDayApproveDto) -> Boolean,
        ) {
            bank.closed()
            val own = bank.own
            // What stands here is another tap, or another person's: what the bank says is none of theirs, and nothing of it is touched.
            if (own == null && !bank.nothingStands) {
                viewModelScope.launch { look() }
                return
            }
            if (result == CrewDayCardResult.Done) {
                val before = bank.opening
                // From here on it can be finished, also after the app was closed.
                bank.said(CrewDayBankWord.Yes)
                viewModelScope.launch {
                    when {
                        own != null -> approved(own)
                        before != null -> closedMeanwhile(before)
                        else -> approvedUnnumbered()
                    }
                }
                return
            }
            bank.settled()
            own?.let(notes::landed)
            val asked = ready?.approve
            val free = busy.value == null
            if (free) working(CHECK)
            viewModelScope.launch {
                // A press on another phone ends the payment this page was open for. That isn't the bank's no.
                val cut = asked != null && withTimeoutOrNull(CLOSED_MS) { isClosed(asked) } == true
                if (free) working(null)
                // Who closed the bank's page themselves got no answer from it: then nothing is said of the bank.
                val no = result as? CrewDayCardResult.Refused
                // That nothing was taken, or that another card may follow, is only said once the visit was asked.
                if (!cut) sayOf(null, CHECKING_VISIT)
                val known = knownWithoutYes(own) ?: return@launch
                sayEnd(own, if (cut) CLOSED_BEFORE else no?.let { if (known) it.message else CrewDayStripeErrors.UNSEEN })
            }
        }

        /** Null: the visit itself says enough, as it does where the bank gave its approval all the same. */
        private fun sayEnd(
            own: CrewDayPayNote?,
            said: String?,
        ) {
            val approved = bank.approved.value?.let { visit?.waitsOn(it) } == true
            if (said == null || approved) {
                if (problem.value == CHECKING_VISIT) clearProblem()
            } else if (visit?.isPaid != true && own.isLast()) {
                sayOf(null, said)
            }
        }

        /**
         * The bank's page closed without a yes. Its word never goes out: the number in [own] is closed, so that a new tap may follow. Whether the
         * visit says by now how that ended; null where it went through all the same, approved elsewhere: then the page has said so.
         */
        private suspend fun knownWithoutYes(own: CrewDayPayNote?): Boolean? {
            val answer = own?.tryId?.let { repository.settleTry(id, it) }
            val before = reads
            val closed = own != null && answer != null && settled(own, answer)
            if (!closed) refresh()
            if (answer != null && own?.ofMine(answer)?.outcome in WENT_THROUGH) return null
            return (closed || reads != before) && _payNote.value?.known != false
        }

        /**
         * Only a refusal with a code is an answer: a visit that still asks for that card then offers another one beside it. After silence, 408,
         * 429 or a fault of the server the payment may be through, or the hold stand, already.
         */
        private suspend fun bankRefused(error: NetworkError) {
            if (error.missingCardReply) return refresh()
            if (error.crewDayCode != null) bank.heard(error.crewDayMessage)
            refresh()
            if (bank.approved.value?.text == null) say(error.crewDayMessage)
        }

        /** No other tap was begun since. */
        private fun CrewDayPayNote?.isLast(): Boolean = notes.of(id).let { it == null || it.isSame(this) }

        /** Only what stands there now, and nothing sent. */
        private suspend fun look() {
            working(null)
            _payNote.value = notes.of(id)
            refresh()
        }

        /** The bank's page has closed with a yes. What that means for the visit only the server says, by this very number. */
        private suspend fun approved(note: CrewDayPayNote) {
            if (busy.value != null) {
                notes.landed(note)
                _payNote.value = notes.of(id)
                return
            }
            clearProblem()
            working(CHECK)
            goesOut()
            val now = (repository.visit(id) as? NetworkResult.Success)?.data
            // Asked again right before it goes out: that read took its time.
            if (!note.isSame(notes.of(id))) return look()
            val about = note.about
            if (now == null || about == null || !now.asksFor(about)) return notAbout(note, now)
            val answer = sending(note) { repository.checkCard(id, about, note.tryId) }
            ended(CHECK, note, answer)
        }

        /**
         * Its number is closed by now, and nothing else was begun. Where the server closed it before any word arrived, the bank's yes can still be
         * finished, on a press: nothing is sent here. Without an answer that stays open too, and the press reads the visit first.
         */
        private suspend fun closedMeanwhile(before: CrewDayPayNote) {
            val answer = before.tryId?.let { repository.settleTry(id, it) }
            if (!bank.nothingStands || busy.value != null) return look()
            if (answer is NetworkResult.Success) {
                if (!before.neverChecked(answer)) bank.settled()
                answer.data.booking?.let(::show)
            }
            look()
        }

        /** The same on a server that takes no number for it. While its answer is lost the page offers [finishApproved], and sends nothing itself. */
        private suspend fun approvedUnnumbered() {
            if (busy.value != null) return
            clearProblem()
            working(CHECK)
            heardOfBank(wordOfBank(bank.about) { bank.nothingStands })
        }

        /**
         * The bank said yes, or may have, and its word got lost or never went out. It can take the payment or hold the card. So it goes out again
         * only on a press, once for each, and only where the visit, read anew, still waits for that very card and for the sum in [cents], which
         * stood beside the button.
         */
        fun finishApproved(cents: Int) {
            val again = bank.approved.value?.takeIf { it.seen } ?: return
            if (busy.value != null || _payNote.value != null) return
            clearProblem()
            working(CHECK)
            goesOut()
            viewModelScope.launch {
                val now = (repository.visit(id) as? NetworkResult.Success)?.data
                // Another person, another tap or another approval by now.
                if (!bank.nothingStands || bank.approved.value?.about != again.about) return@launch look()
                if (now?.waitsOn(again) == true && now.sumToFinish(again) == cents) {
                    if (!now.numbers(CrewDayPayTap.Check)) {
                        bank.sent(null)
                        return@launch heardOfBank(repository.checkCard(id, again.about))
                    }
                    val note = noted(CrewDayPayTap.Check, again.about, numbered = true) ?: return@launch
                    bank.sent(note)
                    return@launch ended(CHECK, note, sending(note) { repository.checkCard(id, again.about, note.tryId) })
                }
                now?.let(::show)
                now?.let(bank::follow)
                working(null)
                when {
                    now == null -> say(NOT_ASKED)
                    bank.approved.value == null -> finish(CHECK)
                    else -> say(SUM_CHANGED)
                }
            }
        }

        private suspend fun heardOfBank(answer: NetworkResult<CrewDayVisitResponse>?) {
            working(null)
            when (answer) {
                is NetworkResult.Success -> {
                    answer.data.booking?.let(::show)
                    // Still asked for: that isn't a no. It is being checked.
                    val open = bank.approved.value?.let { visit?.waitsOn(it) } == true
                    if (open) bank.heard() else bank.settled()
                    if (!open) finish(CHECK)
                }
                is NetworkResult.Failure -> bankRefused(answer.error)
                null -> look()
            }
        }

        /**
         * The bank's yes was for a card the visit doesn't wait for any more: it isn't sent as the word for another one. Its number is closed,
         * and the page shows how the visit stands. [now] null: that couldn't be read, so the note stays as an open one.
         */
        private suspend fun notAbout(
            note: CrewDayPayNote,
            now: CrewDayVisitDto?,
        ) {
            notes.landed(note)
            if (now != null) bank.settled()
            now?.let(::show)
            val number = note.tryId
            if (now == null || number == null) {
                _payNote.value = notes.of(id)
            } else {
                val answer = repository.settleTry(id, number)
                judged(note, answer)
                (answer as? NetworkResult.Success)?.data?.booking?.let(::show)
            }
            working(null)
            if (_payNote.value != null) refresh()
        }

        /** A sheet opened anew starts with a new card: one saved for an earlier try is not used without being shown. */
        fun forgetCard() {
            replacement = null
            listOf(SETUP, SAVED, QUOTE_NO, TOTAL, EXTRA, MAY_ARRANGE, PACKAGE_REVISION).forEach { kept.remove<Any>(it) }
        }

        companion object {
            private const val TIME_TAKEN = "TIME_TAKEN"
            const val BOOKING_ID_KEY = "bookingId"
            const val REVIEW_KEY = "review"
            const val DETAILS = "details"
            const val MOVE = "instead"
            private const val UNDO_MS = 15_000L
            const val CARD = "card"
            const val ACCESS = "access"
            const val DATES = "dates"
            const val REPORT = "report"
            const val LEAVE = "leave"
            private const val CANCELLED = "cancelled"
            private const val LEFT_UNHEARD = "We got no answer, so your visit may not be canceled. Its page says how it stands."
            const val NO_DATE = "cancel_dates"
            const val APPEAL = "appeal"
            const val UNPAUSE = "unpause"
            const val HOME_SAVE = "home_save"
            const val SETTLE = "settle_"
            const val PAY = "pay"
            const val ASK = "ask_"
            const val ASK_PHOTO = "ask_photo"
            const val ASK_DATE = "ask_date"
            const val ACCEPT = "accept"
            const val HELP = "help"

            /** Not now: the bank is still to answer an earlier yes. */
            private const val BANK_SILENT = "BANK_SILENT"
            const val PRICE_PHOTOS = 3
            private const val SETUP = "crewDay.card.setup"
            private const val SAVED = "crewDay.card.saved"
            private const val QUOTE_NO = "crewDay.card.quote"
            private const val PACKAGE_REVISION = "crewDay.card.packageRevision"
            private const val TOTAL = "crewDay.card.total"
            private const val EXTRA = "crewDay.card.extra"
            private const val MAY_ARRANGE = "crewDay.card.mayArrange"
            private const val CARD_DECLINED = "CARD_DECLINED"
            private const val STATUS_ONLY = "CARD_STATUS_ONLY"

            /** Google Pay's form stood open too long. The next press opens a new one, with the same ways to pay. */
            private const val FORM_OLD = "WALLET_FORM_OLD"
            private val CARD_REFUSED = setOf(CARD_DECLINED, "PAYMENT_METHOD_INVALID", FORM_OLD, STATUS_ONLY)

            /** The server's word when the visit waits for no card any more. */
            private const val NOT_NEEDED = "NOT_EDITABLE"
            private const val SUM_CHANGED = "The amount changed, so nothing was sent. Look at it before you go on."
            private const val CHANGED_SINCE = "Your visit changed since you looked, so nothing was sent. Look at it before you pay."
            private const val CLOSED_BEFORE = "That approval was closed before it was finished, so nothing was taken with it."
            private const val CLOSED_MS = 5_000L
            private const val CHECKING_VISIT = "We're checking your visit."
            private const val NOT_SENT = "We couldn't read your visit, so nothing was sent. Please try again."

            /** The website's words for the same. */
            private const val LOOK_FIRST =
                "Your visit changed since you pressed, so nothing was sent again. Look at it before you use a card."

            private const val NONE_OPEN = "We see no open payment for this visit."

            /** The server couldn't say, and wrote nothing down. */
            private const val NOT_NOW = 503
            private const val NOT_STARTED =
                "This couldn't start, because your phone couldn't save it first. Nothing was sent. Free up some space, then try again."
            private const val CHANGED = 409
            private const val CHECKED = "checked"
            const val CHECK = "card_check"

            /** The website's words for the same. */
            private const val NOT_ASKED = "We couldn't read your visit, so your bank wasn't asked. Please try again."
            private const val TERMS_CHANGED =
                "The amount, the card or something else about this visit changed, so your bank wasn't asked. Please read it again."

            /** Ends of a tap that are good news; anything else is said where a refusal is. */
            private val WENT_THROUGH = setOf("paid", "held", "done")
            private const val LOOKS_GOOD = "looks_good"
            private const val EXTRA_YES = "approve_extra"

            private const val EXTRA_CARD_FAILED = "EXTRA_CARD_FAILED"
            private const val QUOTE_CHANGED = "QUOTE_CHANGED"
        }
    }
