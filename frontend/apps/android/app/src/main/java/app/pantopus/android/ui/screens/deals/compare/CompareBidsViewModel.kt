@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.compare

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.CompareBidsResponse
import app.pantopus.android.data.api.models.deals.ComparedBidDto
import app.pantopus.android.data.api.models.deals.ReservationDto
import app.pantopus.android.data.api.models.deals.ReservationReceiptDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.deals.TalksRepository
import app.pantopus.android.data.gigs.GigOwnerActionsRepository
import app.pantopus.android.data.gigs.GigsRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.realtime.GigRooms
import app.pantopus.android.data.realtime.SocketManager
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.bid.otherClockName
import app.pantopus.android.ui.screens.deals.hold.HoursEnd
import app.pantopus.android.ui.screens.deals.hold.HoursSaid
import app.pantopus.android.ui.screens.deals.talk.TalkBeginner
import app.pantopus.android.ui.screens.gigs.checkout.GigBidCheckoutCoordinator
import app.pantopus.android.ui.screens.gigs.checkout.GigPaymentIdentitySource
import app.pantopus.android.ui.screens.gigs.stop.GigStopFactory
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.OffsetDateTime
import javax.inject.Inject

/** What Compare bids and one bid's own page show; both come from one answer. */
data class CompareUi(
    val page: CompareBidsResponse? = null,
    val loading: Boolean = true,
    val failed: Boolean = false,
    /** "Pacific Time", when the phone is on another clock than the task. */
    val clock: String? = null,
    /** The bid whose change is being taken back. */
    val takingBack: String? = null,
    /** The bid that is read once more before the payment step, as it was when it was chosen. */
    val reviewing: ComparedBidDto? = null,
    /** The switch is off, or this task isn't theirs to compare: the task's own page instead. */
    val leave: Boolean = false,
    /** Somebody was hired: the task's own page has the rest. */
    val hired: Boolean = false,
    /** The discussion that was just begun: its page opens. */
    val openTalk: String? = null,
    /** Reserved a moment ago, while this page was open, and not any more: what became of it stands in its place (56A). */
    val gone: ReservationDto? = null,
    /** What became of each reservation this page knows of, by bid. */
    val receipts: Map<String, ReservationReceiptDto> = emptyMap(),
    /** What became of changing the hours in which Pantopus may book. */
    val hoursEnd: HoursEnd? = null,
) {
    val recommended: ComparedBidDto? get() = page?.recommendation?.let { pick -> page.bids.firstOrNull { it.id == pick.bidId } }

    fun bid(id: String?): ComparedBidDto? = page?.bids?.firstOrNull { it.id == id }
}

/**
 * Compare bids and one bid's page (docs/product/deal-agent/02-pilot-contract.md, section 6). The answer is read when the page
 * opens, when the app comes back, when a bid moves and when a time in it has passed; the bids are never sorted here. Taking
 * a bid is the accept and payment step the app has, sent with the bid as it was on the screen.
 */
@HiltViewModel
@Suppress("TooManyFunctions", "LongParameterList")
class CompareBidsViewModel
    @Inject
    constructor(
        private val deals: DealsRepository,
        private val gigs: GigsRepository,
        private val owner: GigOwnerActionsRepository,
        talks: TalksRepository,
        private val switches: DealSwitches,
        private val socket: SocketManager,
        private val rooms: GigRooms,
        identities: GigPaymentIdentitySource,
        network: NetworkMonitor,
        private val savedState: SavedStateHandle,
        stopFactory: GigStopFactory,
    ) : ViewModel() {
        val gigId: String = checkNotNull(savedState[GIG_KEY])

        /** One bid's own page; null on the list. */
        val bidId: String? = savedState[BID_KEY]

        val online: StateFlow<Boolean> = network.isOnline

        private val _ui = MutableStateFlow(CompareUi())
        val ui: StateFlow<CompareUi> = _ui.asStateFlow()

        private val _toast = MutableStateFlow<ToastMessage?>(null)
        val toast: StateFlow<ToastMessage?> = _toast.asStateFlow()

        private var reading: Job? = null
        private var timer: Job? = null
        private var live: Job? = null
        private var accepted = false
        private var resumed = false
        private var clockRead = false
        private val askedOnce = mutableSetOf<String>()

        val checkout =
            GigBidCheckoutCoordinator(
                gigs,
                viewModelScope,
                identities::checkoutIdentity,
                identities::scopeMarker,
                identities::permitsAnonymousRead,
                onAccepted = { _, _ ->
                    accepted = true
                    load()
                },
                onCanceled = { load() },
                onRefused = { words ->
                    say(words, ToastKind.Error)
                    load()
                },
            )

        /** "Suggest a change" and "Ask what's missing", on a bid that waits (contract 05, section 6). */
        internal val beginner =
            TalkBeginner(
                { gigId },
                talks,
                savedState,
                viewModelScope,
                find = ::talkOn,
                onOpen = { id -> _ui.update { it.copy(openTalk = id) } },
                onStale = { words ->
                    say(words, ToastKind.Error)
                    load()
                },
            )

        private suspend fun talkOn(bidId: String?): NetworkResult<String?> =
            when (val result = deals.compare(gigId)) {
                is NetworkResult.Success -> NetworkResult.Success(result.data.bids.firstOrNull { it.id == bidId }?.talk?.id)
                is NetworkResult.Failure -> result
            }

        fun suggestChange(bid: ComparedBidDto) {
            val form = bid.propose?.form ?: return
            val said = listOfNotNull(bid.totalLine.substringBefore(" total"), bid.timeLine?.substringAfterLast(" · "))
            beginner.offer(bid.id, bid.person.firstName, form, table = said.joinToString(" · "))
        }

        fun askMissing(bid: ComparedBidDto) {
            val open = bid.propose?.canAsk.orEmpty().ifEmpty { return }
            beginner.ask(bid.id, bid.person.firstName, bid.totalLine.substringBefore(" total"), open)
        }

        /** The app was put away with one of the sheets open. */
        private fun writeOn(page: CompareBidsResponse) {
            val waiting = beginner.writer.waiting ?: return
            if (beginner.writer.ui.value.writing != null) return
            val bid = page.bids.firstOrNull { waiting.endsWith(it.id) }
            when {
                bid == null -> beginner.writer.close()
                waiting.startsWith(TalkBeginner.OFFER) -> suggestChange(bid)
                else -> askMissing(bid)
            }
        }

        fun talkOpened() = _ui.update { it.copy(openTalk = null) }

        /** "Cancel this booking": the sheet that the task itself has. */
        val taskStop = stopFactory.create(viewModelScope) { load() }

        private var sayingSeen = false

        /** The card of a booking that Pantopus made stood on the screen. When it couldn't be said, it is said the next time it does. */
        fun bookingSeen() {
            if (sayingSeen) return
            sayingSeen = true
            viewModelScope.launch {
                if (gigs.bookingSeen(gigId) is NetworkResult.Failure) sayingSeen = false
            }
        }

        /** The page is in front, also after the hours' sheet over it. */
        fun shown() {
            _ui.update { it.copy(hoursEnd = HoursSaid.take()) }
            load()
        }

        fun load() {
            reading?.cancel()
            _ui.update { it.copy(loading = true) }
            reading = viewModelScope.launch { read() }
        }

        private suspend fun read() {
            when (val result = deals.compare(gigId)) {
                is NetworkResult.Success -> {
                    val page = result.data
                    _ui.update {
                        val gone = (it.page?.reservation ?: it.gone).takeIf { page.reservation == null }
                        it.copy(page = page, loading = false, failed = false, gone = gone)
                    }
                    readReceipts(page)
                    keepReview(page)
                    writeOn(page)
                    followTimes(page)
                    resumePayment(page)
                    readClock()
                }
                is NetworkResult.Failure -> {
                    val error = result.error
                    val gone = error is NetworkError.Forbidden || error == NetworkError.NotFound || error.code == CONFLICT
                    // Not theirs, off, or a task where the first to accept has it: the task's own page says what is so.
                    if (gone) switches.refresh()
                    _ui.update { it.copy(loading = false, failed = !gone, leave = gone) }
                }
            }
        }

        /** What became of what was reserved: of the one that is, that was a moment ago, or that this page is about. */
        private fun readReceipts(page: CompareBidsResponse) {
            val known = setOfNotNull(page.reservation?.bidId, _ui.value.gone?.bidId)
            // The page doesn't say of these whether they were ever reserved: asked once.
            val maybe = setOfNotNull(page.booked?.bidId, bidId).filter { askedOnce.add(it) }
            (known + maybe).forEach { id ->
                viewModelScope.launch {
                    val receipt = deals.reservationReceipt(gigId, id) ?: return@launch
                    _ui.update { it.copy(receipts = it.receipts + (id to receipt)) }
                }
            }
        }

        /** Whose clock the times are on: read once, from the task itself. */
        private suspend fun readClock() {
            if (clockRead) return
            val zone = (gigs.detail(gigId) as? NetworkResult.Success)?.data?.gig?.timeZone ?: return
            clockRead = true
            _ui.update { it.copy(clock = zone.otherClockName()) }
        }

        /** A payment that was begun and not finished ("Finish $85 booking") comes up again by itself, once. */
        private suspend fun resumePayment(page: CompareBidsResponse) {
            // Pantopus is paying for that one, not they.
            if (resumed || page.beforeBooking?.asking == true || page.bids.none { it.isBegun }) return
            resumed = true
            val bids = (gigs.bids(gigId) as? NetworkResult.Success)?.data?.bids ?: return
            checkout.restore(gigId, bids)
        }

        /** "Review by Friday at 4 PM" has passed, or a reservation is over: the page says something else now. */
        private fun followTimes(page: CompareBidsResponse) {
            timer?.cancel()
            val wait =
                listOf(page.reviewBy, page.reservation?.until)
                    .mapNotNull { at -> at?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() } }
                    .map { it.toEpochMilli() - Instant.now().toEpochMilli() }
                    .filter { it in 1..LONGEST_WAIT }
                    .minOrNull() ?: return
            timer =
                viewModelScope.launch {
                    delay(wait + A_MOMENT)
                    load()
                }
        }

        fun follow() {
            if (live?.isActive == true) return
            rooms.enter(gigId)
            live =
                viewModelScope.launch {
                    launch {
                        socket.connectionState.collect { state ->
                            if (state == SocketManager.ConnectionState.Connected) rooms.join(gigId)
                        }
                    }
                    ROOM_EVENTS.forEach { event ->
                        launch {
                            socket.eventsOf(event).collect { json ->
                                if (json.optString("gigId").let { it.isEmpty() || it == gigId }) load()
                            }
                        }
                    }
                }
        }

        fun unfollow() {
            if (live == null) return
            live?.cancel()
            live = null
            rooms.leave(gigId)
        }

        /** Who, when, what and how much, once more; a booking that was begun goes on where it was. */
        fun review(bid: ComparedBidDto) {
            if (!bid.review.enabled) return
            if (bid.isBegun) {
                checkout.start(gigId, bid.id, bid.expected)
            } else {
                savedState[REVIEW_KEY] = arrayListOf(bid.id, "${bid.amountCents}", bid.updatedAt.orEmpty())
                _ui.update { it.copy(reviewing = bid) }
            }
        }

        /** "Pay $85 and book": the reserved bid, as it is now. */
        fun payReserved(bidId: String) {
            val bid = _ui.value.page?.bids?.firstOrNull { it.id == bidId } ?: return
            checkout.start(gigId, bid.id, bid.expected)
        }

        fun release(bidId: String) {
            if (_ui.value.takingBack != null) return
            _ui.update { it.copy(takingBack = bidId) }
            viewModelScope.launch {
                val failed = (deals.release(gigId, bidId) as? NetworkResult.Failure)?.error
                read()
                // Only the answer may have got lost: the page as it is now says whether it went.
                val went = failed == null || (failed.code == null && _ui.value.let { !it.failed && it.page?.reservation == null })
                if (went) say("Released. Nothing was charged.", ToastKind.Success) else failed?.let { say(wordsFor(it), ToastKind.Error) }
                _ui.update { it.copy(takingBack = null) }
            }
        }

        fun closeReview() {
            savedState.remove<ArrayList<String>>(REVIEW_KEY)
            _ui.update { it.copy(reviewing = null) }
        }

        /** The accept and payment step the app has, for the bid as it was read. */
        fun pay() {
            val bid = _ui.value.reviewing ?: return
            closeReview()
            checkout.start(gigId, bid.id, bid.expected)
        }

        /** A choice is for one bid as it was read: when that has moved, the sheet closes and says so. */
        private fun keepReview(page: CompareBidsResponse) {
            val (id, cents, at) = savedState.get<ArrayList<String>>(REVIEW_KEY)?.takeIf { it.size == REVIEW_PARTS } ?: return
            val bid = page.bids.firstOrNull { it.id == id && it.review.enabled }
            if (bid != null && "${bid.amountCents}" == cents && bid.updatedAt.orEmpty() == at) {
                _ui.update { it.copy(reviewing = bid) }
            } else {
                closeReview()
                say("That ${if (page.isOffers) "offer" else "bid"} just changed. Look at it again.", ToastKind.Error)
            }
        }

        /** The payment step was closed: when it went through, the task's own page takes over. */
        fun checkoutClosed() {
            if (accepted) _ui.update { it.copy(hired = true) }
        }

        /** The change that was asked for isn't wanted any more: the bid stands as its helper sent it. */
        fun takeBack(id: String) {
            if (_ui.value.takingBack != null) return
            _ui.update { it.copy(takingBack = id) }
            viewModelScope.launch {
                when (val result = owner.withdrawCounterOffer(gigId, id)) {
                    is NetworkResult.Success -> say("Withdrawn.", ToastKind.Success)
                    is NetworkResult.Failure -> say(wordsFor(result.error), ToastKind.Error)
                }
                read()
                _ui.update { it.copy(takingBack = null) }
            }
        }

        private fun wordsFor(error: NetworkError): String = if (error.code == null) DealWords.UNHEARD else error.message

        fun say(
            words: String,
            kind: ToastKind,
        ) {
            _toast.value = ToastMessage(words, kind)
        }

        fun toastShown() {
            _toast.value = null
        }

        override fun onCleared() {
            unfollow()
        }

        companion object {
            const val GIG_KEY = "gigId"
            const val BID_KEY = "bidId"
            private const val REVIEW_KEY = "reviewingBid"
            private const val REVIEW_PARTS = 3
            private const val CONFLICT = 409
            private const val A_MOMENT = 1_500L
            private const val LONGEST_WAIT = 24L * 60 * 60 * 1000
            private val ROOM_EVENTS = listOf("gig:bid-update", "gig:bid-accepted", "gig:status-change")
        }
    }
