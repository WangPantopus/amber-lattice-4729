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
import app.pantopus.android.data.api.models.crewday.CrewDayYesTermsDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDayPayNote
import app.pantopus.android.data.crewday.CrewDayPayNotes
import app.pantopus.android.data.crewday.CrewDaysRepository
import app.pantopus.android.data.crewday.crewDayCode
import app.pantopus.android.data.crewday.crewDayMessage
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
            val early = note != null && notes.mayBeOnItsWay(note)
            return readNow().also {
                if (it !is NetworkResult.Success) return@also
                known(it.data, note, early)
                if (!_payUnknown.value && cardTerms.follow(it.data, began)) clearProblem()
            }
        }

        // ── A tap that takes money, and whose answer got lost ──

        private val _payUnknown = MutableStateFlow(notes.of(id) != null)

        /**
         * Nobody knows whether the last tap that takes money went through, also after the app was closed. No button takes any until a read
         * of the visit has said it, however long that is. What goes out after it is a yes to what the server says then.
         */
        val payUnknown: StateFlow<Boolean> = _payUnknown.asStateFlow()

        private val _payChecked = MutableStateFlow(false)

        /** The person had it checked, and it is still unknown. */
        val payChecked: StateFlow<Boolean> = _payChecked.asStateFlow()

        private val _checking = MutableStateFlow(false)
        val checking: StateFlow<Boolean> = _checking.asStateFlow()

        private suspend fun unknown() {
            _payChecked.value = false
            _payUnknown.value = true
            refresh()
        }

        /**
         * What a read says about the tap in [note], which was there when the read began. Paid, declined or asked at the bank: known. That the
         * visit still waits says nothing while the request may be on its way ([early]).
         */
        private fun known(
            now: CrewDayVisitDto,
            note: CrewDayPayNote?,
            early: Boolean,
        ) {
            if (!_payUnknown.value || note == null || note != notes.of(id)) return
            val waits = CrewDayPayTap.entries.any { it.name == note.kind && it.waits(now) }
            if (waits && early) return
            notes.forget(id)
            _payUnknown.value = false
            if (waits) say(NOT_THROUGH) else clearProblem()
        }

        fun checkAgain() {
            if (_checking.value) return
            _checking.value = true
            viewModelScope.launch {
                refresh()
                _payChecked.value = _payUnknown.value
                _checking.value = false
            }
        }

        /** The [tap] is on the disk before its request goes out. Where that can't be, nothing goes out, and the page says so. */
        private suspend fun noted(tap: CrewDayPayTap): Boolean {
            if (notes.keep(id, tap.name) && notes.of(id) != null) return true
            working(null)
            say(NOT_STARTED)
            return false
        }

        /** One tap that takes money. Refused, it says why, as any step; without an answer the visit is read before anything else. */
        private fun paying(
            key: String,
            tap: CrewDayPayTap,
            call: suspend () -> NetworkResult<CrewDayVisitDto>,
        ) {
            if (busy.value != null || _payUnknown.value) return
            clearProblem()
            working(key)
            viewModelScope.launch {
                if (!noted(tap)) return@launch
                when (val result = call()) {
                    is NetworkResult.Success -> {
                        notes.forget(id)
                        show(result.data)
                        working(null)
                        finish(key)
                    }
                    is NetworkResult.Failure -> {
                        working(null)
                        if (result.error.gotNoAnswer) return@launch unknown()
                        notes.forget(id)
                        refused(result.error)
                    }
                }
            }
        }

        private val NetworkError.gotNoAnswer: Boolean get() = code.let { it == null || it >= SERVER_FAULT }

        private suspend fun readNow(): NetworkResult<CrewDayVisitDto> {
            // The app was closed while the bank's page was open: ask what Stripe says before anything else.
            if (kept.get<Boolean>(AT_BANK) == true && _cardAsk.value == null) {
                kept[AT_BANK] = false
                val checked = repository.checkCard(id)
                if (checked is NetworkResult.Success) return checked
            }
            return repository.visit(id)
        }

        override fun onCleared() {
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
            if (approve) approveExtra(body) else step("decline_extra") { repository.answerExtra(id, body).also(::extraAnswered) }
        }

        private fun approveExtra(body: CrewDayExtraAnswerBody) =
            paying(EXTRA_YES, CrewDayPayTap.Extra) { repository.answerExtra(id, body).also(::extraAnswered) }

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
        fun looksGood(shown: CrewDayPayDto?) = paying(LOOKS_GOOD, CrewDayPayTap.LooksGood) { repository.looksGood(id, shown?.yes()) }

        /** Pays what waits, for exactly the sum and the card in [shown]. */
        fun pay(shown: CrewDayPayDto) {
            if (busy.value != null) return
            if (_payUnknown.value) return
            clearProblem()
            working(PAY)
            viewModelScope.launch {
                if (!noted(CrewDayPayTap.Pay)) return@launch
                when (val result = repository.pay(id, shown.yes())) {
                    is NetworkResult.Success -> {
                        notes.forget(id)
                        result.data.booking?.let(::show)
                        working(null)
                        finish(PAY)
                        askBank(result.data.approve)
                    }
                    is NetworkResult.Failure -> {
                        working(null)
                        if (result.error.gotNoAnswer) return@launch unknown()
                        notes.forget(id)
                        say(result.error.crewDayMessage)
                        refresh()
                    }
                }
            }
        }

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

        private fun askBank(approve: CrewDayApproveDto?) {
            val asked = approve?.takeIf { it.clientSecret.isNotBlank() } ?: return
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
                paying("$SETTLE$answer", CrewDayPayTap.Settle) { repository.settleProblem(id, body) }
            } else {
                step("$SETTLE$answer") { repository.settleProblem(id, body) }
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
            if (busy.value != null || card == null) return
            val waited = visit?.waitsForCard == true
            clearProblem()
            working(CARD)
            val pays = cardTerms.read.value?.pays == true
            viewModelScope.launch {
                if (pays && !noted(CrewDayPayTap.Card)) return@launch
                cardTerms.sending()
                when (val result = repository.changeCard(id, CrewDayCardBody(card, yes = terms.yes()))) {
                    is NetworkResult.Success -> {
                        notes.forget(id)
                        cardTerms.drop()
                        result.data.booking?.let(::show)
                        working(null)
                        finish(CARD)
                        askBank(result.data.approve)
                    }
                    is NetworkResult.Failure -> yesRefused(result.error, waited)
                }
            }
        }

        /** Without an answer the same hold can be asked for again, card and terms as they are: the server knows one it has done already. */
        private suspend fun yesRefused(
            error: NetworkError,
            waited: Boolean,
        ) {
            val lost = error.code.let { it == null || it >= SERVER_FAULT }
            if (!lost) notes.forget(id)
            if (error.crewDayCode in CARD_REFUSED) cardTerms.drop()
            if (lost) cardTerms.unanswered() else cardTerms.refused(error.crewDayCode)
            if (cardTerms.unsure) {
                working(null)
                return unknown()
            }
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
            val lost = error.code.let { it == null || it >= SERVER_FAULT }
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
            if (result == CrewDayCardResult.Done) {
                step("card_check") { repository.checkCard(id) }
            } else {
                say((result as? CrewDayCardResult.Refused)?.message ?: "Your bank didn't approve this. Try another card.")
                viewModelScope.launch { refresh() }
            }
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

            private const val NOT_THROUGH = "This hasn't gone through. You can try again."
            private const val NOT_STARTED =
                "This couldn't start, because your phone couldn't save it first. Nothing was sent. Free up some space, then try again."
            private const val LOOKS_GOOD = "looks_good"
            private const val EXTRA_YES = "approve_extra"

            /** "This visit doesn't need a card now." */
            private const val NOT_NEEDED = "NOT_EDITABLE"
            private const val EXTRA_CARD_FAILED = "EXTRA_CARD_FAILED"

            /** Agreed, and not there yet: the server moves it by itself. */
            private const val ON_ITS_WAY = "moving"

            private const val AT_BANK = "crewDay.card.atBank"
            private const val QUOTE_CHANGED = "QUOTE_CHANGED"
            private const val SERVER_FAULT = 500
        }
    }
