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
import app.pantopus.android.data.api.models.crewday.CrewDayInsteadConsentBody
import app.pantopus.android.data.api.models.crewday.CrewDayInsteadDto
import app.pantopus.android.data.api.models.crewday.CrewDayNamedDateBody
import app.pantopus.android.data.api.models.crewday.CrewDayPayDto
import app.pantopus.android.data.api.models.crewday.CrewDayReportBody
import app.pantopus.android.data.api.models.crewday.CrewDaySettleBody
import app.pantopus.android.data.api.models.crewday.CrewDayTermsDto
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.data.api.models.crewday.CrewDayVisitResponse
import app.pantopus.android.data.api.models.crewday.CrewDayYesTermsDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDayPayNote
import app.pantopus.android.data.crewday.CrewDayPayNotes
import app.pantopus.android.data.crewday.CrewDaysRepository
import app.pantopus.android.data.crewday.crewDayCode
import app.pantopus.android.data.crewday.crewDayMessage
import app.pantopus.android.data.crewday.visitAlone
import app.pantopus.android.ui.screens.crewday.CrewDayHomeDetails
import app.pantopus.android.ui.screens.crewday.CrewDayHomeDraft
import app.pantopus.android.ui.screens.crewday.CrewDayPhotoTray
import app.pantopus.android.ui.screens.crewday.CrewDayStepsViewModel
import app.pantopus.android.ui.screens.crewday.CrewDayWritingState
import app.pantopus.android.ui.screens.crewday.loaded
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
import javax.inject.Inject

/** What Stripe is asked for next: the card form, or the bank's own approval of one payment. */
sealed interface CrewDayCardAsk {
    data class Form(
        val setup: CrewDayCardSetupDto,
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

/**
 * One household's visit: the agreement as it stands, what happens next, and the private conversation. A card is saved with
 * Stripe's own form, then sent for exactly the quote that was on screen; the server decides what it is needed for.
 */
@HiltViewModel
@Suppress("TooManyFunctions")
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

        private val visit: CrewDayVisitDto? get() = state.value.loaded

        override val mayRefresh: Boolean get() = busy.value == null && _cardAsk.value == null

        override suspend fun read(): NetworkResult<CrewDayVisitDto> {
            val began = cardTerms.reading()
            val note = notes.of(id)
            val answer = askedFirst(note)
            // Only where the page can take it now: else what stands there from before would have its buttons back.
            if (note != null && answer != null) {
                _payNote.value = note
                if (mayRefresh) judged(note, answer)
            }
            val result = answer?.visitAlone()?.takeIf { it is NetworkResult.Success } ?: quietly(note, repository.visit(id))
            if (result is NetworkResult.Success) {
                paidMeanwhile(result.data, note)
                // Nothing was noted any more when this read began: another page of this visit has seen the end of it.
                if (note == null && mayRefresh) _payNote.value = notes.of(id)
                if (_payNote.value == null && cardTerms.follow(result.data, began)) clearProblem()
            }
            return result
        }

        /**
         * The visit offers nothing that takes money, so the page says nothing of a tap nobody knows the end of, and has no "Check again". It is
         * asked about here, or that question would come up days later, beside the next payment.
         */
        private suspend fun quietly(
            note: CrewDayPayNote?,
            visit: NetworkResult<CrewDayVisitDto>,
        ): NetworkResult<CrewDayVisitDto> {
            val number = note?.takeIf { !it.known && !notes.isUnderWay(it) }?.tryId
            val quiet = visit is NetworkResult.Success && !visit.data.offersPaying && !visit.data.isPaid
            if (number == null || !quiet) return visit
            val answer = repository.settleTry(id, number)
            if (mayRefresh) judged(note, answer)
            return answer.visitAlone().takeIf { it is NetworkResult.Success } ?: visit
        }

        /** What a read asks before the visit itself, where the tap in [note] or the bank's page left something open; null for nothing. */
        private suspend fun askedFirst(note: CrewDayPayNote?): NetworkResult<CrewDayVisitResponse>? {
            // The app was closed while the bank's page was open: ask what Stripe says before anything else.
            val fromBank = kept.get<Boolean>(AT_BANK) == true && _cardAsk.value == null
            if (fromBank) kept[AT_BANK] = false
            if (fromBank && note == null) return repository.checkCard(id)
            if (fromBank && note?.kind == CrewDayPayTap.Check.name) return sending(note) { repository.checkCard(id, note.tryId) }
            // Over, but something else was still open: what may be tapped now and the visit come in one answer.
            return note?.takeIf { it.known }?.tryId?.let { repository.settleTry(id, it) }
        }

        // ── A tap that takes money, and whose answer got lost ──

        private val _payNote = MutableStateFlow(notes.of(id))

        /**
         * The last tap that takes money, also after the app was closed, for as long as no other may follow it: nobody knows how it ended, or
         * something of the visit is still open. No button takes any meanwhile, however long that is, and what goes out after it is a yes to
         * what the server says then.
         */
        val payNote: StateFlow<CrewDayPayNote?> = _payNote.asStateFlow()

        private val _payChecked = MutableStateFlow(false)

        /** The person had it checked, and it is still unknown. */
        val payChecked: StateFlow<Boolean> = _payChecked.asStateFlow()

        private val _checking = MutableStateFlow(false)
        val checking: StateFlow<Boolean> = _checking.asStateFlow()

        private suspend fun unknown() {
            _payChecked.value = false
            refresh()
        }

        /**
         * What [answer] says of the tap in [note]. True: it is over. The note goes only when a new tap may follow or the visit is paid, and
         * only with the visit in the same answer: a page from before can't offer the same again, nor with the terms from before.
         */
        private suspend fun judged(
            note: CrewDayPayNote,
            answer: NetworkResult<CrewDayVisitResponse>,
        ): Boolean {
            val over = note.isOver(answer)
            val now = (answer as? NetworkResult.Success)?.data?.booking
            val free = over && (note.tryId == null || (now != null && (now.isPaid || note.ofMine(answer)?.again == true)))
            when {
                free -> notes.forget(id, note)
                over && !note.known -> notes.known(id, note)
            }
            // Another page of this visit may have noted a newer tap meanwhile: then that one stands here.
            _payNote.value = notes.of(id)
            return over
        }

        /**
         * What a read says about the tap in [note], which was there when the read began: only that the visit is paid. That it still waits,
         * or that a button is gone, says nothing about that tap, and neither does the time.
         */
        private fun paidMeanwhile(
            now: CrewDayVisitDto,
            note: CrewDayPayNote?,
        ) {
            if (note == null || !now.isPaid || !note.isSame(notes.of(id))) return
            notes.forget(id, note)
            _payNote.value = notes.of(id)
            clearProblem()
        }

        /** Asks what became of that very tap; from a server without its number the visit is only read again. */
        fun checkAgain() {
            if (_checking.value) return
            _checking.value = true
            viewModelScope.launch {
                val note = notes.of(id)
                // One that another page of this app has just sent is about to be answered there: here the visit is only read.
                val mayAsk = note != null && !notes.isUnderWay(note)
                val answer = note?.tryId?.takeIf { mayAsk }?.let { repository.settleTry(id, it) }
                if (note != null && mayAsk && note.tryId == null) setAside(note)
                if (note == null || answer == null || !settled(note, answer)) refresh()
                _payChecked.value = _payNote.value?.known == false
                _checking.value = false
                // The visit still asks for the payment, though the bank may have approved it: that word goes once more, as a new one.
                val again = note != null && answer != null && note.neverChecked(answer)
                if (again && _payNote.value == null && visit?.offersPaying == true) approved(noted(CrewDayPayTap.Check))
            }
        }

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
            now?.let(::show)
            if (!over) return now != null
            if (now == null) refresh()
            if (now != null && _payNote.value == null) cardTerms.follow(now, cardTerms.reading())
            clearProblem()
            note.ofMine(answer)?.let { if (it.outcome in WENT_THROUGH) finish(CHECKED, it.text) else say(it.text) }
            return true
        }

        /** The last tap this page has noted. */
        private var mine: CrewDayPayNote? = null

        /** The [tap]'s note, on the disk before its request goes out. Where that can't be, nothing goes out, and the page says so. */
        private suspend fun noted(tap: CrewDayPayTap): CrewDayPayNote? {
            val note = notes.keep(id, tap.name, numbered = visit?.numbers(tap) == true)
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
            call: suspend (tryId: String?) -> NetworkResult<CrewDayVisitResponse>,
        ) {
            if (busy.value != null || _payNote.value != null) return
            clearProblem()
            working(key)
            viewModelScope.launch {
                val note = noted(tap) ?: return@launch
                ended(key, note, sending(note) { call(note.tryId) })
            }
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
        ) {
            val over = judged(note, answer)
            (answer as? NetworkResult.Success)?.data?.booking?.let(::show)
            working(null)
            when {
                !over -> unknown()
                answer is NetworkResult.Success -> went(key, answer.data)
                answer is NetworkResult.Failure -> {
                    say(answer.error.crewDayMessage)
                    refresh()
                }
            }
        }

        private suspend fun went(
            key: String,
            answer: CrewDayVisitResponse,
        ) {
            finish(key)
            if (answer.approve == null && answer.tried?.again == true) say(answer.tried?.text)
            if (answer.booking == null) refresh()
            askBank(answer.approve)
        }

        override fun onCleared() {
            mine?.let(notes::landed)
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
                ),
            )
        }

        fun sendDetails() {
            if (details.ready()) step(DETAILS) { repository.setDetails(id, details.body()) }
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

        fun leave() = step(LEAVE) { repository.leave(id) }

        fun setAccess(note: String) =
            step(ACCESS, if (note.isBlank()) "Removed." else "Saved for the crew.") {
                repository.setAccess(id, note.trim())
            }

        fun gateReady() = step("gate_ready", "We told the crew.") { repository.gateReady(id) }

        fun pickDate(date: String) {
            val proposal = visit?.proposal ?: return
            step(DATES, "New date saved at the same price.") { repository.pickDate(id, proposal.id, date) }
        }

        fun cancelDates() {
            val proposal = visit?.proposal ?: return
            step(NO_DATE) { repository.pickDate(id, proposal.id, "cancel") }
        }

        // ── What was asked as a step of its own ──

        /** One more photo for the crew's price; it goes with the answer, not before. */
        val askPhotos = CrewDayPhotoTray(viewModelScope, kept, "crewDay.ask.photos", PRICE_PHOTOS) { repository.uploadPhoto(id, it, false) }

        private val _askCard = MutableStateFlow(false)

        /** The card wasn't good for the new day; another one can be, and the same answer after it. */
        val askCard: StateFlow<Boolean> = _askCard.asStateFlow()

        /** [answer]: `share`, `no`, or `yes` for exactly the sum and the card that stood beside it. */
        fun answerAsk(
            ask: CrewDayAskDto,
            answer: String,
        ) = step("$ASK$answer") {
            val body = CrewDayAskAnswerBody(ask.id, answer, cardOk = ask.card?.takeIf { answer == "yes" }?.yes())
            repository.answerAsk(id, body).also {
                _askCard.value = (it as? NetworkResult.Failure)?.error?.crewDayCode == CARD_DECLINED
            }
        }

        /** [keep]: the photos already there that stay; the server wants the whole list. */
        fun sendAskedPhoto(
            ask: CrewDayAskDto,
            keep: List<String>,
        ) = step(ASK_PHOTO, "Sent to the crew.") {
            repository.answerAsk(id, CrewDayAskAnswerBody(ask.id, "photo", keep + askPhotos.paths)).also {
                if (it is NetworkResult.Success) askPhotos.clear()
            }
        }

        fun askDate(
            dates: List<CrewDayNamedDateBody>,
            note: String,
        ) {
            val shown = visit?.canAskDate ?: return
            val yes = CrewDayChargeOkDto(shown.totalCents, shown.cardLast4).takeIf { shown.cardText.isNotBlank() }
            step(ASK_DATE, "Sent. Your visit stays until they agree.") {
                repository.askDate(id, CrewDayAskDateBody(dates, note.trim().ifEmpty { null }, yes))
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
            step("decline_extra") { repository.answerExtra(id, body).also(::extraAnswered).visitAlone() }
        }

        private fun approveExtra(body: CrewDayExtraAnswerBody) =
            paying(EXTRA_YES, CrewDayPayTap.Extra) { repository.answerExtra(id, body.copy(tryId = it)).also(::extraAnswered) }

        private fun extraAnswered(result: NetworkResult<*>) {
            _extraCard.value = (result as? NetworkResult.Failure)?.error?.crewDayCode == EXTRA_CARD_FAILED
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
        fun looksGood(shown: CrewDayPayDto?) = paying(LOOKS_GOOD, CrewDayPayTap.LooksGood) { repository.looksGood(id, shown?.yes(), it) }

        /** Pays what waits, for exactly the sum and the card in [shown]. */
        fun pay(shown: CrewDayPayDto) = paying(PAY, CrewDayPayTap.Pay) { repository.pay(id, shown.yes(), it) }

        private val _moving = MutableStateFlow<String?>(null)

        /** What became of the last yes to another day, or that it is still being looked up. It goes once the visit is on another day. */
        val moving: StateFlow<String?> = _moving.asStateFlow()

        /** The home's yes to another of this crew's days, for exactly what stood there. Its visit stays until that worked. */
        fun moveTo(day: CrewDayInsteadDto) {
            if (busy.value != null) return
            clearProblem()
            _moving.value = null
            working(MOVE)
            viewModelScope.launch {
                val consent = CrewDayInsteadConsentBody(day.date, day.windowStart, day.windowEnd, day.totalCents)
                val yes = CrewDayInsteadBody(day.code, consent, day.cardOk, day.hold, day.cardText)
                when (val moved = repository.moveVisit(id, yes)) {
                    is NetworkResult.Success -> {
                        moved.data.booking?.let(::show)
                        onItsNewDay(day, moved.data.booking?.visit?.date)
                        // Said first: the visit is there already, whatever the bank still wants.
                        askBank(moved.data.approve)
                    }
                    is NetworkResult.Failure -> notMoved(day, moved.error)
                }
            }
        }

        /** [on]: the visit's own date now. While the bank isn't done it still is the old one, and the page says so itself. */
        private fun onItsNewDay(
            day: CrewDayInsteadDto,
            on: String?,
        ) {
            _moving.value = null
            working(null)
            if (on == day.date) finish(MOVE, "Your visit is on ${day.dateText} now.") else finish(MOVE)
        }

        private suspend fun notMoved(
            day: CrewDayInsteadDto,
            error: NetworkError,
        ) {
            val answered = error.code.let { it != null && it < SERVER_FAULT } || error.crewDayCode == "HOLD_UNSURE"
            if (!answered) return lookWhetherItMoved(day)
            _moving.value =
                if (error.crewDayCode == "CARD_YES_NEEDED") {
                    "${day.dateText}: the words about your card changed, so nothing moved. Look at that day again."
                } else {
                    "${day.dateText}. ${error.crewDayMessage}"
                }
            working(null)
            finish(MOVE)
            refresh()
        }

        /** No answer isn't a no: the first request may still be at work. */
        private suspend fun lookWhetherItMoved(day: CrewDayInsteadDto) {
            _moving.value = "We didn't get an answer. We're checking whether your visit moved."
            var read = false
            for (wait in LOOKS_AFTER) {
                delay(wait)
                val now = repository.visit(id)
                if (now is NetworkResult.Success) {
                    read = true
                    show(now.data)
                    val at = now.data.visit.date
                    if (at == day.date || now.data.asks.any { it.state == ON_ITS_WAY }) return onItsNewDay(day, at)
                }
            }
            _moving.value =
                if (read) {
                    "We still have no answer, and your visit shows its old day. Look at this page again in a minute before you try " +
                        "once more."
                } else {
                    "We don't know whether your visit moved. Check your connection and look at this page again before you try once more."
                }
            working(null)
            finish(MOVE)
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
            // Something else of the visit is still open: no approval beside it.
            if (_payNote.value != null) return
            if (visit?.numbers(CrewDayPayTap.Check) == true && noted(CrewDayPayTap.Check) == null) return
            kept[AT_BANK] = true
            _cardAsk.value = CrewDayCardAsk.Bank(asked)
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
            val refused = error.code?.let { it < SERVER_FAULT } == true
            say(if (refused) error.crewDayMessage else "We couldn't confirm that the payment is paused. Sending this pauses it.")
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
            if (offer == null && answer != HELP) return
            val body = CrewDaySettleBody(answer, offer?.id, offer?.totalCents.takeIf { answer == ACCEPT }, shown?.yes())
            if (answer == ACCEPT) {
                // A yes to a lower price or to the work put right lets the payment go on.
                paying("$SETTLE$answer", CrewDayPayTap.Settle) { repository.settleProblem(id, body.copy(tryId = it)) }
            } else {
                step("$SETTLE$answer") { repository.settleProblem(id, body).visitAlone() }
            }
        }

        /** Opened with one press, by mistake: the payment goes on as before. */
        fun unpause() = step(UNPAUSE, "Unpaused. Nothing was reported.") { repository.withdrawProblem(id) }

        fun appeal(note: String) = step(APPEAL, "Pantopus support looks again.") { repository.appealProblem(id, note.trim()) }

        private val _homeSave = MutableStateFlow<CrewDayHomeSaveDto?>(null)

        /** What saving this visit to the home would keep; null until read, and from a server that can't. */
        val homeSave: StateFlow<CrewDayHomeSaveDto?> = _homeSave.asStateFlow()

        fun readHomeSave() {
            viewModelScope.launch { (repository.homeSave(id) as? NetworkResult.Success)?.let { _homeSave.value = it.data } }
        }

        /** [read]: what stood on the sheet. When somebody else can read it by now, or the price changed, it is read again first. */
        fun saveToHome(
            read: CrewDayHomeSaveDto,
            showPrice: Boolean,
        ) = step(HOME_SAVE, "Saved to your home.") {
            when (val saved = repository.saveToHome(id, showPrice, read.shown)) {
                is NetworkResult.Success -> {
                    _homeSave.value = saved.data
                    repository.visit(id)
                }
                is NetworkResult.Failure -> saved.also { readHomeSave() }
            }
        }

        fun remind(on: Boolean) = step("remind") { repository.remindNextSeason(id, on) }

        fun setReminder(
            on: Boolean,
            months: Int?,
        ) = step("remind") { repository.setReminder(id, on, months) }

        fun setHearAgain(on: Boolean) = step("hear_again") { repository.setHearAgain(id, on) }

        // ── Another card, with a yes to the terms beside the button ──

        private var wantsForm = false

        /** Stripe's form only saves the card: it covers the terms, so the yes is a tap of its own after it. */
        fun takeCard() {
            if (busy.value != null) return
            clearProblem()
            working(CARD)
            wantsForm = true
            viewModelScope.launch {
                val setup = repository.cardSetup(id)
                if (!wantsForm) return@launch
                wantsForm = false
                when (setup) {
                    is NetworkResult.Success -> {
                        cardTerms.formOpened(setup.data.setupIntentId)
                        _cardAsk.value = CrewDayCardAsk.Form(setup.data, "Save this card")
                    }
                    is NetworkResult.Failure -> {
                        working(null)
                        refused(setup.error)
                    }
                }
            }
        }

        /** The sheet was closed: a form that hasn't come up yet stays away. A yes that is on its way goes on, and the page shows it. */
        fun leaveCard() {
            if (!wantsForm) return
            wantsForm = false
            working(null)
        }

        private fun cardTaken(result: CrewDayCardResult) {
            if (result == CrewDayCardResult.Done) cardTerms.taken() else cardTerms.formLeft()
            working(null)
            if (result is CrewDayCardResult.Refused) say(result.message ?: "Your card couldn't be saved. Try another card.")
        }

        /** The yes, to exactly the [terms] that stood beside the button, with the card that was typed. */
        fun sayYes(terms: CrewDayYesTermsDto) {
            val card = cardTerms.chosen.value
            if (busy.value != null || _payNote.value != null || card == null) return
            val waited = visit?.waitsForCard == true
            clearProblem()
            working(CARD)
            val once = cardTerms.read.value?.pays == true || visit?.numbers(CrewDayPayTap.Card) == true
            viewModelScope.launch {
                val note = if (once) noted(CrewDayPayTap.Card) ?: return@launch else null
                cardTerms.sending(once)
                val body = CrewDayCardBody(card, yes = terms.yes(), tryId = note?.tryId)
                val answer = if (note == null) repository.changeCard(id, body) else sending(note) { repository.changeCard(id, body) }
                if (note != null && !judged(note, answer)) {
                    (answer as? NetworkResult.Success)?.data?.booking?.let(::show)
                    cardTerms.unanswered()
                    working(null)
                    return@launch unknown()
                }
                when (answer) {
                    is NetworkResult.Success -> {
                        cardTerms.drop()
                        answer.data.booking?.let(::show)
                        working(null)
                        went(CARD, answer.data)
                    }
                    is NetworkResult.Failure -> yesRefused(answer.error, waited)
                }
            }
        }

        /** From an older server a hold without an answer can be asked for again, card and terms as they are: it knows one it has done. */
        private suspend fun yesRefused(
            error: NetworkError,
            waited: Boolean,
        ) {
            val lost = error.gotNoAnswer
            if (error.crewDayCode in CARD_REFUSED) cardTerms.drop()
            if (!lost) cardTerms.refused(error.crewDayCode)
            working(null)
            say(error.crewDayMessage)
            refresh()
            // It waited for a card and doesn't any more: this one went through before the answer was lost, now or at the tap before this one.
            val unknown = lost || error.crewDayCode == NOT_NEEDED
            if (unknown && waited && visit?.waitsForCard == false) {
                cardTerms.drop()
                clearProblem()
                finish(CARD)
            }
        }

        // ── The card ──

        /** Opens Stripe's form for the quote on screen ([quote]) or for another card; one already saved is only sent again. */
        fun useCard(
            quote: CrewDayTermsDto?,
            button: String,
            /** They ticked that they may arrange this work; null where it wasn't asked. */
            mayArrange: Boolean? = null,
        ) {
            if (busy.value != null) return
            kept[MAY_ARRANGE] = mayArrange
            kept[QUOTE_NO] = quote?.no
            kept[TOTAL] = quote?.totalCents
            openForm(button)
        }

        private fun openForm(button: String) {
            cardTerms.formLeft()
            clearProblem()
            working(CARD)
            viewModelScope.launch {
                if (kept.get<Boolean>(SAVED) == true) return@launch sendCard()
                when (val setup = repository.cardSetup(id)) {
                    is NetworkResult.Success -> {
                        kept[SETUP] = setup.data.setupIntentId
                        _cardAsk.value = CrewDayCardAsk.Form(setup.data, button)
                    }
                    is NetworkResult.Failure -> {
                        working(null)
                        refused(setup.error)
                    }
                }
            }
        }

        fun cardAskShown() {
            _cardAsk.value = null
        }

        fun cardFormEnded(result: CrewDayCardResult) {
            if (cardTerms.formOpen) return cardTaken(result)
            when (result) {
                CrewDayCardResult.Done -> {
                    kept[SAVED] = true
                    working(CARD)
                    viewModelScope.launch { sendCard() }
                }
                CrewDayCardResult.Left -> working(null)
                is CrewDayCardResult.Refused -> {
                    working(null)
                    say(result.message ?: "Your card couldn't be saved. Try another card.")
                }
            }
        }

        private suspend fun sendCard() {
            val setup = kept.get<String>(SETUP) ?: return working(null)
            val extra = kept.get<String>(EXTRA)
            if (extra != null) {
                val answer = CrewDayExtraAnswerBody(extra, approve = true, kept.get<Int>(TOTAL) ?: 0, setup)
                forgetCard()
                working(null)
                return approveExtra(answer)
            }
            val quoteNo = kept.get<Int>(QUOTE_NO)
            if (quoteNo == null && visit?.numbers(CrewDayPayTap.Card) == true) {
                forgetCard()
                working(null)
                return paying(CARD, CrewDayPayTap.Card) { repository.changeCard(id, CrewDayCardBody(setup, tryId = it)) }
            }
            val result =
                if (quoteNo != null) {
                    repository.reserve(id, CrewDayCardBody(setup, quoteNo, kept[TOTAL], consent = true, mayArrange = kept[MAY_ARRANGE]))
                } else {
                    repository.changeCard(id, CrewDayCardBody(setup))
                }
            when (result) {
                is NetworkResult.Success -> {
                    forgetCard()
                    result.data.booking?.let(::show)
                    working(null)
                    finish(CARD)
                    askBank(result.data.approve)
                }
                is NetworkResult.Failure -> {
                    // A card already saved is sent again only when no answer came, or for a new price; else the form opens again.
                    val answered = result.error.code != null
                    if (answered && result.error.crewDayCode != QUOTE_CHANGED) forgetCard()
                    working(null)
                    cardRefused(result.error, reserving = quoteNo != null)
                }
            }
        }

        /** Says why and reads the visit again, whatever went wrong: the server may have booked it before the answer was lost. */
        private suspend fun cardRefused(
            error: NetworkError,
            reserving: Boolean,
        ) {
            val gone = error.crewDayCode == TIME_TAKEN
            say(error.crewDayMessage + if (gone) " If your bank still shows a hold, it's being let go." else "")
            refresh()
            val lost = error.gotNoAnswer
            val now = visit ?: return
            // On the day itself the last opening can go while the card is asked: nothing is left to hold, and the page says so.
            if (reserving && now.agreement == null && !now.canReserve()) return finish(CARD)
            val wentThrough = if (reserving) now.agreement != null else now.actions.none { it.key == "fix_card" }
            if (lost && wentThrough) {
                forgetCard()
                clearProblem()
                finish(CARD)
            }
        }

        fun bankEnded(result: CrewDayCardResult) {
            kept[AT_BANK] = false
            val note = notes.of(id)?.takeIf { it.kind == CrewDayPayTap.Check.name }
            if (result == CrewDayCardResult.Done) {
                if (note == null) step(CHECK) { repository.checkCard(id).visitAlone() } else viewModelScope.launch { approved(note) }
                return
            }
            note?.let(notes::landed)
            val said = (result as? CrewDayCardResult.Refused)?.message ?: "Your bank didn't approve this. Try another card."
            say(said)
            viewModelScope.launch {
                // Its word never goes out: the number is closed, so that a new tap may follow.
                val closed = note?.tryId?.let { settled(note, repository.settleTry(id, it)) } == true
                if (!closed) refresh()
                if (visit?.isPaid != true) say(said)
            }
        }

        /** The bank's page has closed with a yes. What that means for the visit only the server says, by this very number. */
        private suspend fun approved(note: CrewDayPayNote?) {
            if (note == null) return
            if (busy.value != null) {
                notes.landed(note)
                _payNote.value = note
                return
            }
            clearProblem()
            working(CHECK)
            ended(CHECK, note, sending(note) { repository.checkCard(id, note.tryId) })
        }

        /** A sheet opened anew starts with a new card: one saved for an earlier try is not used without being shown. */
        fun forgetCard() {
            listOf(SETUP, SAVED, QUOTE_NO, TOTAL, EXTRA, MAY_ARRANGE).forEach { kept.remove<Any>(it) }
        }

        companion object {
            private const val TIME_TAKEN = "TIME_TAKEN"
            const val BOOKING_ID_KEY = "bookingId"
            const val REVIEW_KEY = "review"
            const val DETAILS = "details"
            const val MOVE = "instead"
            private const val UNDO_MS = 15_000L

            /** At once, then 4 and 12 seconds after the yes. */
            private val LOOKS_AFTER = listOf(0L, 4_000L, 8_000L)
            const val CARD = "card"
            const val ACCESS = "access"
            const val DATES = "dates"
            const val REPORT = "report"
            const val LEAVE = "leave"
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
            const val PRICE_PHOTOS = 3
            private const val SETUP = "crewDay.card.setup"
            private const val SAVED = "crewDay.card.saved"
            private const val QUOTE_NO = "crewDay.card.quote"
            private const val TOTAL = "crewDay.card.total"
            private const val EXTRA = "crewDay.card.extra"
            private const val MAY_ARRANGE = "crewDay.card.mayArrange"
            private const val CARD_DECLINED = "CARD_DECLINED"
            private val CARD_REFUSED = setOf(CARD_DECLINED, "PAYMENT_METHOD_INVALID")

            private const val NOT_STARTED =
                "This couldn't start, because your phone couldn't save it first. Nothing was sent. Free up some space, then try again."
            private const val CHECKED = "checked"
            private const val CHECK = "card_check"

            /** Ends of a tap that are good news; anything else is said where a refusal is. */
            private val WENT_THROUGH = setOf("paid", "held", "done")
            private const val LOOKS_GOOD = "looks_good"
            private const val EXTRA_YES = "approve_extra"

            /** "This visit doesn't need a card now." */
            private const val NOT_NEEDED = "NOT_EDITABLE"
            private const val EXTRA_CARD_FAILED = "EXTRA_CARD_FAILED"

            /** Agreed, and not there yet: the server moves it by itself. */
            private const val ON_ITS_WAY = "moving"

            private const val AT_BANK = "crewDay.card.atBank"
            private const val QUOTE_CHANGED = "QUOTE_CHANGED"
        }
    }
