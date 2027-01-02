package app.pantopus.android.ui.screens.crewday.mine

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewDayMyReservationDto
import app.pantopus.android.data.api.models.crewday.CrewDayReservationDto
import app.pantopus.android.data.api.models.crewday.CrewDayReservationResponse
import app.pantopus.android.data.api.models.crewday.CrewDayReserveChoiceBody
import app.pantopus.android.data.api.models.crewday.CrewDayReserveOfferDto
import app.pantopus.android.data.api.models.crewday.CrewDayReservePickBody
import app.pantopus.android.data.api.models.crewday.CrewDayReservePreviewDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDayPayNote
import app.pantopus.android.data.crewday.CrewDayPayNotes
import app.pantopus.android.data.crewday.CrewDaysRepository
import app.pantopus.android.data.crewday.crewDayCode
import app.pantopus.android.data.crewday.crewDayMessage
import app.pantopus.android.data.crewday.reservationTry
import app.pantopus.android.ui.screens.crewday.CrewDayStepsViewModel
import app.pantopus.android.ui.screens.crewday.CrewDayUiState
import app.pantopus.android.ui.screens.crewday.loaded
import app.pantopus.android.ui.screens.crewday.taxWords
import app.pantopus.android.ui.screens.crewday.visit.CrewDayCardAsk
import app.pantopus.android.ui.screens.crewday.visit.CrewDayCardResult
import app.pantopus.android.ui.screens.crewday.visit.CrewDayStripeErrors
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

internal const val THIS_CREW = "this_crew"
internal const val MATCH_ME = "match_me"
private const val FEWEST_TO_MATCH = 2

/** One day that is picked: with which of its prices, and what else. */
data class CrewDayPick(
    val offerId: String,
    /** Empty until the home says what fits it: a price is never filled in for one it had picked before. */
    val optionId: String,
    val addOns: List<String> = emptyList(),
)

/** What the home picks, before it read the words for it. */
data class CrewDayPicks(
    val mode: String,
    val homeId: String?,
    val days: List<CrewDayPick> = emptyList(),
    val first: String? = null,
)

/**
 * Reserving once, before a crew has said yes: choosing, reading the exact words, one yes and one card. Nothing is held by it. The
 * words that are agreed to are the server's preview, and the yes carries its version.
 */
@HiltViewModel
@Suppress("TooManyFunctions")
class CrewDayReserveViewModel
    @Inject
    constructor(
        private val repository: CrewDaysRepository,
        private val notes: CrewDayPayNotes,
        private val kept: SavedStateHandle,
    ) : CrewDayStepsViewModel<CrewDayReservationDto>() {
        private val id: String = kept.get<String>(CrewDayRequestViewModel.REQUEST_ID_KEY).orEmpty()

        /** The offer the page was opened from. */
        private val opened: String? = kept.get<String>(OFFER_KEY)?.takeIf(String::isNotBlank)

        private val _picks = MutableStateFlow(kept.get<String>(PICKS)?.let(::picksOf))

        /** Null until the page was read. */
        val picks: StateFlow<CrewDayPicks?> = _picks.asStateFlow()

        private val _preview = MutableStateFlow<CrewDayReservePreviewDto?>(null)

        /** The words that are being read; null while days are chosen. */
        val preview: StateFlow<CrewDayReservePreviewDto?> = _preview.asStateFlow()

        private val _agreed = MutableStateFlow(false)

        /** Never ticked beforehand, and gone with every other wording. */
        val agreed: StateFlow<Boolean> = _agreed.asStateFlow()

        /** An earlier reservation is being changed. */
        val changing: StateFlow<Boolean> = kept.getStateFlow(CHANGING, false)

        private val _cardAsk = MutableStateFlow<CrewDayCardAsk?>(null)
        val cardAsk: StateFlow<CrewDayCardAsk?> = _cardAsk.asStateFlow()

        /** The reservation isn't this person's to see any more: what was picked, the words and the card's last digits go with it. */
        override val leavesWhenClosed: Boolean get() = true

        override fun hasLeft() {
            // A form that hasn't come up yet stays away, and nothing waits for it.
            if (_cardAsk.value != null) working(null)
            _cardAsk.value = null
            over()
        }

        /** The home the page is asked for; null leaves it to the server. */
        private fun homeAsked(): String? = kept.get<String>(HOME)?.takeIf(String::isNotBlank)

        override suspend fun read(): NetworkResult<CrewDayReservationDto> {
            val home = homeAsked()
            val answer = repository.reservation(id, home)
            // Another home was picked meanwhile: an answer about the one before fills in nothing, and closes nothing.
            if (home != homeAsked()) return read()
            val page = (answer as? NetworkResult.Success)?.data ?: return answer
            val now = lookedUp(page)
            if (home != homeAsked()) return read()
            arrived(now)
            return NetworkResult.Success(now)
        }

        // ── A yes whose answer got lost ──

        private val _unsure = MutableStateFlow(false)

        /** A yes went out, and nobody knows yet what became of it: until that is known no other one does. */
        val unsure: StateFlow<Boolean> = _unsure.asStateFlow()

        /** Where that yes is noted, on the disk before it goes out. */
        private fun place(homeId: String?) = "reserve-$id-${homeId.orEmpty()}"

        /** Also after the app was closed: what is noted for this home is asked about by its very number. */
        private suspend fun lookedUp(page: CrewDayReservationDto): CrewDayReservationDto {
            val note = notes.of(place(page.homeId))
            if (note != null && !notes.isUnderWay(note)) return settled(page.homeId, note) ?: page
            _unsure.value = (note != null && busy.value != YES) || lost?.let { it.homeId == page.homeId } == true
            return page
        }

        /** A yes without a number that got no answer: its home, and the reservation that stood there before it. */
        private class Lost(
            val homeId: String?,
            val before: CrewDayMyReservationDto?,
        )

        private var lost: Lost? = null

        /** Without a number only what stands on the page by now is an answer. One home has one reservation: another yes makes no second. */
        private suspend fun lookFor(was: Lost) {
            when (val answer = repository.reservation(id, was.homeId)) {
                is NetworkResult.Success -> {
                    lost = null
                    _unsure.value = false
                    val mine = answer.data.mine
                    if (mine != null && mine != was.before && mine.status != RESERVATION_ENDED) {
                        over()
                    } else {
                        backToChoosing()
                        say("We don't see it here. Look at your request before you try again.")
                    }
                    show(answer.data)
                }
                is NetworkResult.Failure -> {
                    say(UNSURE)
                    // Not this person's any more: the page closes as with every other read.
                    if (CrewDayUiState.Error(answer.error).closed) {
                        working(null)
                        refresh()
                    }
                }
            }
        }

        /** Asking closes a yes that never arrived. No card is charged or held by any of it. Null: no answer to that either. */
        private suspend fun settled(
            homeId: String?,
            note: CrewDayPayNote,
        ): CrewDayReservationDto? {
            val number = note.tryId
            val answer = number?.let { repository.settleReservation(id, homeId, it) }
            val said = answer?.reservationTry?.takeIf { it.id == number }
            // A note that can't be read has no number: the page that was just read says how it stands.
            val known = number == null || said?.known == true
            if (known) notes.forget(place(homeId), note)
            _unsure.value = !known
            when {
                !known -> say(UNSURE)
                said?.outcome == DONE -> over()
                else -> say(said?.text)
            }
            return (answer as? NetworkResult.Success)?.data?.reservation
        }

        fun checkAgain() {
            val home = state.value.loaded?.homeId
            if (busy.value != null) return
            working(CHECK)
            viewModelScope.launch {
                val note = notes.of(place(home))
                val was = lost?.takeIf { note == null && it.homeId == home }
                if (was != null) {
                    lookFor(was)
                    return@launch working(null)
                }
                // Asked about while it is still on its way, its number would be closed under it.
                val open = note != null && notes.isUnderWay(note)
                if (open) say(UNSURE)
                val now = note?.takeUnless { open }?.let { settled(home, it) }
                now?.let(::show)
                working(null)
                if (now == null && notes.of(place(home)) == null) refresh()
            }
        }

        private fun arrived(page: CrewDayReservationDto) {
            // A yes whose answer got lost did work: nothing waits to be sent again, now or after this home leaves.
            val stands = page.mine?.let { it.status != RESERVATION_ENDED } == true
            val waits = kept.get<Boolean>(CARD_SAVED) == true && !changing.value
            val quiet = busy.value == null && !_unsure.value
            if (stands && waits && quiet) over()
            begin(page)
        }

        private fun begin(page: CrewDayReservationDto) {
            if (_picks.value != null) return
            val mode = if (opened == null && page.can.match) MATCH_ME else THIS_CREW
            val some = page.offers.filter { it.can.reserve }
            val only = some.firstOrNull { it.offerId == opened } ?: some.singleOrNull()
            val liked = some.filter { it.works?.yes == true }
            val days = if (mode == MATCH_ME) liked.take(page.most) else listOfNotNull(only)
            val first = liked.firstOrNull { it.works?.first == true }?.offerId
            put(CrewDayPicks(mode, page.homeId ?: page.homes.firstOrNull()?.homeId, days.map { it.pick() }, first))
        }

        private fun put(next: CrewDayPicks) {
            _picks.value = next
            kept[PICKS] = next.keep()
            clearProblem()
        }

        fun pickMode(mode: String) {
            val now = _picks.value ?: return
            put(now.copy(mode = mode).fewer())
        }

        /** Another home has its own prices, and maybe its own reservation: the page is read for it. */
        fun pickHome(homeId: String) {
            if (busy.value != null || _picks.value?.homeId == homeId) return
            kept[HOME] = homeId
            forgetPicks()
            clearProblem()
            viewModelScope.launch { refresh() }
        }

        /** Several days can be named. While a reservation stands, the page's own word for it is no. */
        fun mayMatch(page: CrewDayReservationDto): Boolean =
            page.can.match || (changing.value && page.mine?.mode == MATCH_ME && page.offers.count { it.can.reserve } >= FEWEST_TO_MATCH)

        fun pickDay(offer: CrewDayReserveOfferDto) {
            val now = _picks.value ?: return
            val had = now.days.any { it.offerId == offer.offerId }
            val most = state.value.loaded?.most ?: 1
            when {
                // The one that is picked already keeps its price and extras.
                now.mode == THIS_CREW -> if (!had) put(now.copy(days = listOf(offer.pick())))
                had -> {
                    val left = now.days.filter { it.offerId != offer.offerId }
                    put(now.copy(days = left, first = now.first.takeIf { it != offer.offerId }))
                }
                now.days.size >= most -> say("Pick $most at most.")
                else -> put(now.copy(days = now.days + offer.pick()))
            }
        }

        fun changeDay(day: CrewDayPick) {
            _picks.value?.let { now -> put(now.copy(days = now.days.map { if (it.offerId == day.offerId) day else it })) }
        }

        fun pickFirst(offerId: String) {
            _picks.value?.let { put(it.copy(first = offerId.takeIf { one -> one != it.first })) }
        }

        /** On to the exact words of what is picked. */
        fun readWords() {
            val now = _picks.value ?: return
            if (busy.value != null) return
            missing(now)?.let { return say(it) }
            clearProblem()
            working(WORDS)
            viewModelScope.launch {
                freshWords(null)
                working(null)
            }
        }

        /** What still has to be picked, or null. */
        private fun missing(now: CrewDayPicks): String? {
            val open = now.days.firstOrNull { it.optionId.isEmpty() }
            val crew = state.value.loaded?.offers?.firstOrNull { it.offerId == open?.offerId }?.crew?.name ?: "this crew"
            return when {
                now.mode == MATCH_ME && now.days.size < FEWEST_TO_MATCH -> "Pick at least two days, or reserve one crew."
                now.days.isEmpty() -> "Pick a crew and day first."
                open != null -> "Pick what fits your home at $crew."
                else -> null
            }
        }

        private suspend fun freshWords(why: String?) {
            _agreed.value = false
            when (val words = repository.previewReservation(id, choice() ?: return)) {
                is NetworkResult.Success -> {
                    _preview.value = words.data
                    say(why)
                }
                is NetworkResult.Failure -> {
                    _preview.value = null
                    refused(words.error)
                    words.error.taxWords?.let(::say)
                }
            }
        }

        private fun choice(): CrewDayReserveChoiceBody? =
            _picks.value?.let { now ->
                val first = now.first.takeIf { now.mode == MATCH_ME }
                val days = now.days.map { CrewDayReservePickBody(it.offerId, it.optionId, it.addOns, first = it.offerId == first) }
                CrewDayReserveChoiceBody(now.mode, now.homeId, days)
            }

        fun backToChoosing() {
            _preview.value = null
            _agreed.value = false
            clearProblem()
        }

        fun agree(on: Boolean) {
            _agreed.value = on
            clearProblem()
        }

        /** The yes: with a new card, or, for a change, with the one that is there. */
        fun reserve(newCard: Boolean) {
            if (busy.value != null || _unsure.value || _preview.value?.priced != true) return
            if (!_agreed.value) return say(TICK_FIRST)
            clearProblem()
            working(YES)
            viewModelScope.launch {
                // A card that was just saved goes along again when no answer came: the same yes twice is one reservation.
                if (!newCard || kept.get<Boolean>(CARD_SAVED) == true) return@launch send()
                when (val setup = repository.reservationCardSetup(id)) {
                    is NetworkResult.Success -> {
                        kept[SETUP] = setup.data.setupIntentId
                        _cardAsk.value = CrewDayCardAsk.Form(setup.data, ready = null, "Reserve")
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
            when (result) {
                CrewDayCardResult.Done -> {
                    kept[CARD_SAVED] = true
                    working(YES)
                    viewModelScope.launch { send() }
                }
                // A form that saved nothing isn't sent with a later yes to the card that is there.
                CrewDayCardResult.Left -> {
                    forgetCard()
                    working(null)
                }
                is CrewDayCardResult.Refused -> {
                    forgetCard()
                    working(null)
                    say(result.message ?: CrewDayStripeErrors.CARD_NOT_SAVED)
                }
            }
        }

        private suspend fun send() {
            val words = _preview.value
            val yes = choice()?.copy(version = words?.version, consent = true, setupIntentId = kept.get<String>(SETUP))
            if (words == null || yes == null) {
                // The app was closed behind the card's form: the words are read once more before any yes goes out.
                freshWords("Read it once more before you reserve. Your card is saved.")
                return working(null)
            }
            val way = if (changing.value) "change" else "make"
            // A number belongs to one home, and the server asks for that home with it.
            val numbered = yes.homeId != null && way in state.value.loaded?.tries.orEmpty()
            val note = if (numbered) notes.keep(place(yes.homeId), way, numbered = true) ?: return notSent() else null
            val done =
                try {
                    repository.reserve(id, yes.copy(tryId = note?.tryId), change = changing.value)
                } finally {
                    note?.let(notes::landed)
                }
            // The server doesn't take the card from this form, whatever else it says: the next press opens a new one.
            if ((done as? NetworkResult.Failure)?.error?.crewDayCode in FORM_REFUSED) forgetCard()
            val said = done.reservationTry?.takeIf { it.id == note?.tryId }
            when {
                // With a number only what the server says of that very number ends it.
                note != null && said?.known != true -> settled(yes.homeId, note)?.let(::show)
                else -> {
                    note?.let { notes.forget(place(yes.homeId), it) }
                    answered(done, went = note == null || said?.outcome == DONE, said?.text)
                }
            }
            working(null)
        }

        private suspend fun answered(
            done: NetworkResult<CrewDayReservationResponse>,
            went: Boolean,
            text: String?,
        ) {
            when (done) {
                is NetworkResult.Success -> {
                    if (went) over() else say(text)
                    show(done.data.reservation)
                }
                is NetworkResult.Failure -> notReserved(done.error)
            }
        }

        /** It couldn't be noted, or another one is noted already: then nothing goes out, and the page looks how that one stands. */
        private suspend fun notSent() {
            working(null)
            say("Nothing was sent. Try again in a moment.")
            refresh()
        }

        private suspend fun notReserved(error: NetworkError) {
            if (error.leavesOpen) {
                val page = state.value.loaded
                val was = Lost(page?.homeId, page?.mine)
                lost = was
                _unsure.value = true
                _agreed.value = false
                return lookFor(was)
            }
            when (error.crewDayCode) {
                "CHANGED" -> freshWords("A price or a day just changed. Read it again before you reserve.")
                else -> {
                    forgetCard()
                    working(null)
                    refresh()
                    if (error.crewDayCode == "OFFER_ENDED") {
                        backToChoosing()
                        dropEnded()
                    }
                    say(error.taxWords ?: error.crewDayMessage)
                }
            }
        }

        /** What else was picked stays picked. */
        private fun dropEnded() {
            val now = _picks.value ?: return
            val page = state.value.loaded ?: return
            val left = now.days.filter { day -> page.offers.any { it.offerId == day.offerId && it.can.reserve } }
            put(now.copy(mode = if (mayMatch(page)) now.mode else THIS_CREW, days = left).fewer())
        }

        /** Picks what stands in the reservation, to change it. */
        fun change(mine: CrewDayMyReservationDto) {
            val page = state.value.loaded ?: return
            val days =
                mine.alternatives.filter { it.state != "over" }.mapNotNull { one ->
                    val offer = page.offers.firstOrNull { it.offerId == one.offerId && it.can.reserve } ?: return@mapNotNull null
                    // Where the server doesn't say what was picked nothing is: another price must not slip in.
                    val option = one.optionId?.takeIf { id -> offer.options.any { it.optionId == id } }
                    CrewDayPick(offer.offerId, option.orEmpty(), if (option == null) emptyList() else one.addOnIds.orEmpty())
                }
            kept[CHANGING] = true
            val first = mine.alternatives.firstOrNull { it.first }?.offerId
            put(CrewDayPicks(if (mayMatch(page)) mine.mode else THIS_CREW, mine.homeId, days, first).fewer())
        }

        fun keepAsItIs() = over()

        private fun over() {
            backToChoosing()
            forgetCard()
            kept[CHANGING] = false
            forgetPicks()
        }

        private fun forgetPicks() {
            _picks.value = null
            kept.remove<String>(PICKS)
        }

        private fun forgetCard() {
            listOf(SETUP, CARD_SAVED).forEach { kept.remove<Any>(it) }
        }

        fun leave() {
            if (_unsure.value) return say(UNSURE)
            step(LEAVE) {
                val home = state.value.loaded?.mine?.homeId
                val answer = repository.leaveReservation(id, home)
                val error = (answer as? NetworkResult.Failure)?.error
                // It may have arrived with only its answer lost: the page says so then, and only one that still stands is a fault.
                val mayBeOut = error != null && (error.leavesOpen || error.crewDayCode == "NO_RESERVATION")
                val now = if (mayBeOut) repository.reservation(id, home) as? NetworkResult.Success else null
                val left = now?.takeIf { (it.data.mine?.status ?: RESERVATION_ENDED) == RESERVATION_ENDED }
                // The same yes sent after this would be a new reservation: none may be left waiting.
                (left ?: answer).also { if (it is NetworkResult.Success) over() }
            }
        }

        companion object {
            const val OFFER_KEY = "reserveOffer"
            const val WORDS = "words"
            const val YES = "yes"
            const val LEAVE = "leave"
            const val CHECK = "check"

            /** Said beside the tick itself. */
            const val TICK_FIRST = "Tick this first, so that we know you read it."
            private const val PICKS = "crewDay.reserve.picks"
            const val HOME = "reserveHome"
            private const val CHANGING = "crewDay.reserve.changing"
            private const val SETUP = "crewDay.reserve.setup"
            private val FORM_REFUSED = setOf("WALLET_NOT_HERE", "WALLET_FORM_OLD")
            private const val CARD_SAVED = "crewDay.reserve.cardSaved"
            private const val DONE = "done"
            private const val UNSURE = "We don't know yet whether that worked. Check again in a moment."
        }
    }

private val NO_ANSWER = setOf(408, 429)
private val REFUSED = 400..499

/** Nobody knows whether it arrived: no answer at all, a server fault, or one that only says to wait. */
private val NetworkError.leavesOpen: Boolean get() = code.let { it == null || it !in REFUSED || it in NO_ANSWER }

private fun CrewDayReserveOfferDto.pick(): CrewDayPick =
    CrewDayPick(offerId, (options.firstOrNull { it.suggested } ?: options.singleOrNull())?.optionId.orEmpty())

/** One crew means one day: the one it likes best, or the first. */
private fun CrewDayPicks.fewer(): CrewDayPicks =
    if (mode == MATCH_ME) this else copy(days = listOfNotNull(days.firstOrNull { it.offerId == first } ?: days.firstOrNull()))

private const val PART = "|"

/** To come back to after the app was closed behind it: ids only. */
private fun CrewDayPicks.keep(): String {
    val picked = days.map { (listOf(it.offerId, it.optionId) + it.addOns).joinToString(",") }
    return (listOf(mode, homeId.orEmpty(), first.orEmpty()) + picked).joinToString(PART)
}

private fun picksOf(kept: String): CrewDayPicks? =
    runCatching {
        val parts = kept.split(PART)
        val days = parts.drop(DAYS_AT).map { day -> day.split(",").let { CrewDayPick(it[0], it[1], it.drop(2)) } }
        CrewDayPicks(parts[0], parts[1].ifEmpty { null }, days, parts[2].ifEmpty { null })
    }.getOrNull()

private const val DAYS_AT = 3
