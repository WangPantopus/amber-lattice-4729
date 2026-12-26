@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.talk

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.TalkControlDto
import app.pantopus.android.data.api.models.deals.TalkDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.TalkStep
import app.pantopus.android.data.deals.TalkTap
import app.pantopus.android.data.deals.TalkWent
import app.pantopus.android.data.deals.TalksRepository
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.realtime.GigRooms
import app.pantopus.android.data.realtime.SocketManager
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.bid.otherClockName
import app.pantopus.android.ui.screens.gigs.gigInstant
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.Instant
import javax.inject.Inject

data class TalkUi(
    val talk: TalkDto? = null,
    val loading: Boolean = true,
    val failed: Boolean = false,
    /** Not theirs, or gone: the task's own page instead. */
    val leave: Boolean = false,
    /** "Pacific Time", when the phone is on another clock than the task. */
    val clock: String? = null,
    /** At the top, over the newest page: why a step didn't go, or that there is a newer offer. */
    val notice: String? = null,
    /** What stands in the way is how they get paid. */
    val payouts: Boolean = false,
    /** The control that is working. */
    val busy: String? = null,
    /** Right after a step no button answers: "Send $85 bid" stands where "I like these terms" was. */
    val held: Boolean = false,
    /** Counts one's own steps that went through: the page goes back to its top, where it says who is next. */
    val steps: Int = 0,
    /** This person's instructions have a page to go to. */
    val dealsOn: Boolean = false,
)

/**
 * One discussion, for one of its two people (docs/product/deal-agent/05-negotiation-contract.md, section 5). It is read when it
 * opens, when the app comes back, when the task moves, after every step and once the time to answer has passed. A step is
 * about the page that was on the screen; when that has moved on, the newest one is drawn and nothing is sent.
 */
@HiltViewModel
@Suppress("TooManyFunctions")
class TalkViewModel
    @Inject
    constructor(
        private val talks: TalksRepository,
        private val switches: DealSwitches,
        private val socket: SocketManager,
        private val rooms: GigRooms,
        network: NetworkMonitor,
        saved: SavedStateHandle,
    ) : ViewModel() {
        val gigId: String = checkNotNull(saved[GIG_KEY])
        private val talkId: String = checkNotNull(saved[TALK_KEY])

        val online: StateFlow<Boolean> = network.isOnline

        private val _ui = MutableStateFlow(TalkUi())
        val ui: StateFlow<TalkUi> = _ui.asStateFlow()

        private val _toast = MutableStateFlow<ToastMessage?>(null)
        val toast: StateFlow<ToastMessage?> = _toast.asStateFlow()

        private var reading: Job? = null
        private var timer: Job? = null
        private var holding: Job? = null
        private var live: Job? = null
        private val tap = TalkTap()

        /** The revision a sheet was opened on: a newer page closes it. */
        private var openedOn = 0

        internal val writer =
            TalkWriter(
                { gigId },
                talks,
                saved,
                viewModelScope,
                send = { _, step -> outdatedSheet()?.let { TalkWent(TalkWent.Outcome.NotSent, words = it, stale = true) } ?: go(step) },
                onSent = { _, went -> say("Sent to ${went.talk?.with?.firstName ?: "them"}.") },
                onStale = { words -> notice(words) },
                outdated = ::outdatedSheet,
            )

        init {
            viewModelScope.launch { switches.dealsOn.collect { on -> _ui.update { it.copy(dealsOn = on) } } }
        }

        fun load() {
            reading?.cancel()
            _ui.update { it.copy(loading = true) }
            reading =
                viewModelScope.launch {
                    when (val result = talks.page(gigId, talkId)) {
                        is NetworkResult.Success -> draw(result.data)
                        is NetworkResult.Failure -> {
                            val gone = result.error is NetworkError.Forbidden || result.error == NetworkError.NotFound
                            _ui.update { it.copy(loading = false, failed = !gone, leave = gone) }
                        }
                    }
                }
        }

        private fun draw(talk: TalkDto) {
            val before = _ui.value.talk?.revision
            _ui.update { it.copy(talk = talk, loading = false, failed = false, clock = talk.timeZone.otherClockName()) }
            if (before != null && before != talk.revision) hold()
            followTime(talk)
            val waiting = writer.waiting
            when {
                // While a sheet is being read back or sent, it notices by itself when that comes back.
                writer.ui.value.writing != null ->
                    if (!writer.ui.value.working) {
                        outdatedSheet()?.let { words ->
                            writer.close()
                            notice(words)
                        }
                    }
                // The app was put away with a sheet open: it opens again, on the same page only.
                waiting != null -> if (!reopen(talk, waiting)) writer.close()
            }
        }

        /**
         * A step from a sheet is about the page the sheet was opened on, and never about a newer one that nobody has read: why it
         * can't go any more, or null while the page is still the same.
         */
        private fun outdatedSheet(): String? {
            val now = _ui.value.talk ?: return null
            return when {
                now.revision == openedOn -> null
                now.isLive -> "There’s a newer answer. Look at it first."
                else -> "Nothing was sent: this has ended."
            }
        }

        /** No button answers for a moment, so a second press on a yes never sends a bid. */
        private fun hold() {
            holding?.cancel()
            _ui.update { it.copy(held = true) }
            holding =
                viewModelScope.launch {
                    delay(HOLD)
                    _ui.update { it.copy(held = false) }
                }
        }

        private fun followTime(talk: TalkDto) {
            timer?.cancel()
            val wait = gigInstant(talk.answerBy)?.let { it.toEpochMilli() - Instant.now().toEpochMilli() } ?: return
            if (wait !in 1..LONGEST_WAIT) return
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
                                // The answer to one's own step brings the newest page itself.
                                val ours = json.optString("gigId").let { it.isEmpty() || it == gigId }
                                if (ours && _ui.value.busy == null && !writer.ui.value.working) load()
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

        // ---- The buttons ----

        private val isFree: Boolean get() = _ui.value.let { it.busy == null && !it.held } && online.value

        /** A control was tapped, and its question (if it has one) was answered with yes. One that opens a page isn't for here. */
        fun press(control: TalkControlDto) {
            val talk = _ui.value.talk ?: return
            if (!control.enabled || !isFree) return
            _ui.update { it.copy(notice = null, payouts = false) }
            when (control.kind) {
                AGREE -> step(control.kind, TalkStep.Agree)
                PASS -> step(control.kind, TalkStep.Pass)
                TAKE_OVER -> takeOver(talk)
                SEND_BID -> sendBid(talk)
                EDIT, ASK, ANSWER -> {
                    openedOn = talk.revision
                    reopen(talk, "${control.kind}:${talk.revision}")
                }
            }
        }

        /** Opens the sheet [key] names, when this page still has it. */
        private fun reopen(
            talk: TalkDto,
            key: String,
        ): Boolean {
            val (kind, revision) = key.split(":").takeIf { it.size == 2 } ?: return false
            if (revision != "${talk.revision}") return false
            val name = talk.with.firstName
            val offer = talk.table?.offer
            val price = offer?.priceLine?.removeSuffix(" total") ?: "This offer"
            val writing =
                when (kind) {
                    EDIT ->
                        talk.form?.let { form ->
                            val table = listOfNotNull(price.takeIf { offer != null }, offer?.timeLine?.substringAfter(" · "))
                            Writing.Offer(
                                key,
                                "Suggest a change to $name",
                                form,
                                poster = !talk.isHelper,
                                talkId = talk.id,
                                table = table.joinToString(" · ").ifEmpty { null },
                            )
                        }
                    ASK ->
                        talk.canAsk.takeIf { it.isNotEmpty() }?.let { items ->
                            val them = if (items.size == 1) "this" else "these"
                            Writing.Ask(key, name, "$name’s $price offer doesn’t say $them yet.", items)
                        }
                    ANSWER -> talk.question?.let { Writing.Answer(key, it, price, TaskWindow.of(talk.form?.window, talk.timeZone)) }
                    else -> null
                } ?: return false
            openedOn = talk.revision
            writer.open(writing)
            return true
        }

        private suspend fun go(step: TalkStep): TalkWent {
            val talk = _ui.value.talk ?: return TalkWent(TalkWent.Outcome.NotSent)
            // Whoever leaves the page meanwhile has still sent it.
            val went = withContext(NonCancellable) { talks.step(tap, talk, step) }
            if (went.sent) stepped()
            went.talk?.let { newest ->
                // One's own step makes the page newer, too: that closes nothing.
                openedOn = newest.revision
                reading?.cancel()
                draw(newest)
            }
            return went
        }

        private fun stepped() = _ui.update { it.copy(steps = it.steps + 1) }

        /** A step without a sheet: what came of it is said at the top. */
        private fun step(
            kind: String,
            step: TalkStep,
        ) = working(kind) {
            val went = go(step)
            if (!went.sent) notice(went.said, went.code in PAYOUTS_FIRST)
        }

        private fun takeOver(talk: TalkDto) =
            working(TAKE_OVER) {
                val result = talks.takeOver(talk)
                val now = (result as? NetworkResult.Success)?.data ?: (talks.page(gigId, talkId) as? NetworkResult.Success)?.data
                now?.let(::draw)
                when {
                    now != null && now.agent?.on != true -> say("It’s yours now. Pantopus sends nothing more here.")
                    else -> notice((result as? NetworkResult.Failure)?.error?.takeIf { it.code != null }?.message ?: DealWords.UNHEARD)
                }
            }

        /** The terms both like, sent exactly as the server wrote them down. Then the page is read again. */
        private fun sendBid(talk: TalkDto) {
            val send = talk.send ?: return
            working(SEND_BID) {
                val result = talks.sendBid(send)
                val now = (talks.page(gigId, talkId) as? NetworkResult.Success)?.data
                now?.let(::draw)
                val error = (result as? NetworkResult.Failure)?.error
                val refused = error?.code in REFUSED
                when {
                    error == null -> {
                        stepped()
                        say("Bid sent.")
                    }
                    // Settled, and nothing left to send: the bid is there, and only the answer was lost.
                    !refused && now != null && now.state == TalkDto.AGREED && now.send == null -> say("Bid sent.")
                    refused -> notice(error.message, error.serverCode in PAYOUTS_FIRST)
                    else -> notice(if (now != null) DealWords.NOT_SENT else DealWords.UNHEARD)
                }
            }
        }

        private fun working(
            kind: String,
            block: suspend () -> Unit,
        ) {
            _ui.update { it.copy(busy = kind) }
            viewModelScope.launch {
                try {
                    withContext(NonCancellable) { block() }
                } finally {
                    _ui.update { it.copy(busy = null) }
                }
            }
        }

        private fun notice(
            words: String,
            payouts: Boolean = false,
        ) = _ui.update { it.copy(notice = words, payouts = payouts) }

        private fun say(words: String) {
            _toast.value = ToastMessage(words, ToastKind.Success)
        }

        fun toastShown() {
            _toast.value = null
        }

        override fun onCleared() {
            unfollow()
        }

        companion object {
            const val GIG_KEY = "gigId"
            const val TALK_KEY = "talkId"
            const val AGREE = "talk_agree"
            const val PASS = "talk_pass"
            const val EDIT = "talk_edit"
            const val ASK = "talk_ask"
            const val ANSWER = "talk_answer"
            const val SEND_BID = "talk_send_bid"
            const val BOOK = "talk_book"
            const val TAKE_OVER = "talk_take_over"

            /** A button this build doesn't know is left out. */
            val KNOWN = setOf(AGREE, PASS, EDIT, ASK, ANSWER, SEND_BID, BOOK, TAKE_OVER)
            private const val HOLD = 1_500L
            private const val A_MOMENT = 1_000L
            private const val LONGEST_WAIT = 8L * 24 * 60 * 60 * 1000
            private val REFUSED = 400..499
            private val ROOM_EVENTS = listOf("gig:bid-update", "gig:bid-accepted", "gig:status-change")
        }
    }
