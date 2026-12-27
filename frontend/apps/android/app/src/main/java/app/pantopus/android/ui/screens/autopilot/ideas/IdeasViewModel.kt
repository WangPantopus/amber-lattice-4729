package app.pantopus.android.ui.screens.autopilot.ideas

import android.os.SystemClock
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.ideas.IdeaActionDto
import app.pantopus.android.data.api.models.ideas.IdeaAnswerDto
import app.pantopus.android.data.api.models.ideas.IdeaAskedDto
import app.pantopus.android.data.api.models.ideas.IdeaDto
import app.pantopus.android.data.api.models.ideas.IdeaMessageDto
import app.pantopus.android.data.api.models.ideas.IdeaWhereDto
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.ideas.AskWords
import app.pantopus.android.data.ideas.IdeaResult
import app.pantopus.android.data.ideas.IdeasRepository
import app.pantopus.android.data.location.LocationProvider
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.takencare.FindingThingsFeature
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import javax.inject.Inject

/** The last request got no answer (contract, sections 4.4 and 9). */
sealed interface IdeaTrouble {
    data object Offline : IdeaTrouble

    data object Unavailable : IdeaTrouble

    /** Not before [until] (ms). */
    data class Limited(
        val until: Long,
    ) : IdeaTrouble
}

data class IdeasState(
    /** What the person asked for; null: nothing is open. */
    val want: String? = null,
    /** On the screen: an idea, or why there is none. */
    val answer: IdeaAnswerDto? = null,
    /** When it came (ms); for a card among the news, when it was last asked for, whatever came of it. */
    val readAt: Long = 0L,
    /** What was on the screen isn't true any more, and was taken away. */
    val over: Boolean = false,
    /** "Where are you?" or "Which Springfield?", over whatever is on the screen. */
    val question: IdeaAnswerDto? = null,
    /** The town being typed, while the question is open (null: not typing); kept here so turning the phone keeps it. */
    val typed: String? = null,
    val trouble: IdeaTrouble? = null,
    val busy: Boolean = false,
    /** Busy for more than a moment: "Looking nearby…", with Stop. */
    val slow: Boolean = false,
    /** Reading the location the person just offered. */
    val locating: Boolean = false,
    /** The phone said no, or couldn't. */
    val denied: Boolean = false,
    val canAnother: Boolean = false,
    /** For an order: the answer it was asked from. */
    val under: IdeaAnswerDto? = null,
    /** It needs the person's own words and has nothing to show first: Ask Pantopus opens, once. */
    val asksPantopus: Boolean = false,
) {
    /** Without the words typed: a place is never in a log. */
    override fun toString(): String = "IdeasState(want=$want, answer=$answer, busy=$busy)"
}

/** True once [IdeaDto.hideAfter] has passed: a place closes, the sun goes down, a plan starts. */
internal fun IdeaDto.isOver(now: Long = System.currentTimeMillis()): Boolean = endsAt()?.let { it <= now } == true

private val IdeaAnswerDto.ideas: List<IdeaDto> get() = listOfNotNull(idea, nearest)

/** What an answer says has stopped being true. */
private fun IdeaAnswerDto.isOver(): Boolean = ideas.any { it.isOver() }

private fun IdeaDto.endsAt(): Long? = hideAfter?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() }

/**
 * One idea at a time (`finding_things`; docs/product/autopilot-v2/11-finding-things-contract.md), for the screen that
 * shows it: the first visit, the card "Right now" on Around you, and a card in Ask Pantopus each have their own.
 *
 * Where the person said they are is held here, in memory, for "Another idea", and goes when the answer is closed. It is
 * never saved, logged or put in an address.
 */
@HiltViewModel
@Suppress("TooManyFunctions") // one for each thing the person can do
class IdeasViewModel
    @Inject
    constructor(
        private val repo: IdeasRepository,
        private val location: LocationProvider,
        private val words: AskWords,
        feature: FindingThingsFeature,
        network: NetworkMonitor,
        auth: AuthRepository,
    ) : ViewModel() {
        val online: StateFlow<Boolean> = network.isOnline

        /** Both switches are on for the person. */
        val on: StateFlow<Boolean> = feature.on

        private val _state = MutableStateFlow(IdeasState())
        val state: StateFlow<IdeasState> = _state.asStateFlow()

        /** Only an idea is shown, among other things (Around you): with none, the card isn't there. */
        private var card = false

        /** One request: [shown] are the ideas it asks to leave out. */
        private class Ask(
            val where: IdeaWhereDto?,
            val shown: List<String>,
            /** With `order`: what it looks for, as the last answer said it. */
            val order: IdeaAskedDto? = null,
        ) {
            override fun toString(): String = "Ask"
        }

        /** What the answer on the screen came from, for "Another idea". */
        private var asked = Ask(null, emptyList())

        /** The last request, for "Try again". */
        private var last = Ask(null, emptyList())
        private var running: Job? = null
        private var over: Job? = null
        private var settledAt = 0L

        /** The place Around you showed when its card was asked for. */
        private var aroundPlace: Any? = null

        init {
            viewModelScope.launch {
                auth.state.map { (it as? AuthRepository.State.SignedIn)?.user?.id }.distinctUntilChanged().drop(1).collect {
                    close()
                }
            }
        }

        /** A card in Ask Pantopus begins with the assistant's own answer. */
        fun begin(first: IdeaAnswerDto) {
            if (_state.value.want != null) return
            val asks = first.asks
            // From an old conversation: the café has closed since.
            val passed = !asks && first.isOver()
            asked = Ask(null, listOfNotNull(first.idea?.id), first.asked)
            // "Look again" after its time: the same order may still be had, at the price it has now.
            last = if (first.want == IdeasRepository.ORDER) Ask(null, emptyList(), first.asked) else asked
            _state.value =
                IdeasState(
                    want = first.want,
                    answer = first.takeUnless { asks || passed },
                    readAt = first.asOf?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() } ?: System.currentTimeMillis(),
                    over = passed,
                    question = first.takeIf { asks },
                    canAnother = first.another,
                )
            watchTheClock()
        }

        /** One of the four choices. A second tap on it while it opens changes nothing. */
        fun ask(want: String) {
            if (_state.value.want == want && _state.value.busy) return
            asked = Ask(null, emptyList())
            _state.value = IdeasState(want = want)
            send(asked)
        }

        /** "Order something to pick up", under an answer of [from]: looked for at the same place. */
        fun orderInstead(from: IdeasViewModel) {
            if (_state.value.busy) return
            asked = Ask(from.asked.where, emptyList())
            _state.value = IdeasState(want = IdeasRepository.ORDER, under = from._state.value.answer)
            send(asked)
        }

        /**
         * Around you has come into sight: its card is asked for, and again once the last answer, or the last try, is over
         * half an hour old, and never before the server's own time to wait. Another [place] starts from nothing.
         */
        fun appearedAround(place: Any?) {
            card = true
            if (place != aroundPlace) close()
            aroundPlace = place
            checkTheClock()
            val now = System.currentTimeMillis()
            if (_state.value.busy || now - _state.value.readAt < CARD_FRESH_MS || now < repo.waitsUntil()) return
            asked = Ask(null, emptyList())
            _state.update { it.copy(want = AROUND) }
            send(asked)
        }

        fun another() {
            if (_state.value.busy || SystemClock.uptimeMillis() - settledAt < REST_MS) return
            send(asked)
        }

        /** "Try again", for whatever was asked last. */
        fun again() {
            if (!_state.value.busy) send(last)
        }

        /** The person tapped "Use my location" and the phone allows it: read once, rounded, and sent with this answer only. */
        fun locate() {
            stop()
            _state.update { it.copy(locating = true, denied = false, trouble = null) }
            running =
                viewModelScope.launch {
                    val fix = location.requestCurrent(LOCATE_TIMEOUT_MS)
                    _state.update { it.copy(locating = false, denied = fix == null) }
                    if (fix != null) lookIn(IdeasRepository.point(fix.latitude, fix.longitude))
                }
        }

        fun locationRefused() = _state.update { it.copy(locating = false, denied = true) }

        /** The town's letters as they are typed; "" once the field opens. */
        fun typing(words: String) {
            // They would rather say it: a location still being read must not answer over their words.
            if (_state.value.locating) stop()
            _state.update { it.copy(typed = words.take(MOST_TYPED)) }
        }

        fun lookInTyped() {
            _state.value.typed?.let { lookIn(IdeasRepository.typed(it)) }
        }

        fun picked(id: String) = lookIn(IdeasRepository.picked(id))

        /** Another place starts its own list of ideas; until its answer is here, the one on the screen keeps its own. */
        private fun lookIn(where: IdeaWhereDto) = send(Ask(where, emptyList(), last.order))

        /** "Use another place": the server's own question, for when the first answer didn't need to ask it. */
        fun askWhere() {
            // A slow "Another idea" would otherwise answer over the question.
            stop()
            _state.update { it.copy(question = whereQuestion(it.want, it.answer), typed = null, trouble = null, denied = false) }
        }

        /** Leaves the question; what was on the screen stays. */
        fun closeQuestion() {
            stop()
            _state.update { it.copy(question = null, typed = null, denied = false, trouble = null) }
        }

        fun stop() {
            running?.cancel()
            running = null
            _state.update { it.copy(busy = false, slow = false, locating = false) }
        }

        /** Forgets everything, the place included. */
        fun close() {
            stop()
            over?.cancel()
            asked = Ask(null, emptyList())
            last = asked
            _state.value = IdeasState()
        }

        fun askOpened() = _state.update { it.copy(asksPantopus = false) }

        /** The words an idea's "Ask Pantopus" puts in its box, not sent. */
        fun handWords(text: String?) = words.hand(text)

        private fun send(ask: Ask) {
            val want = _state.value.want ?: return
            running?.cancel()
            last = ask
            // It may have replaced a slow reading of the location: "Finding you…" goes with it.
            _state.update { it.copy(busy = true, slow = false, locating = false) }
            running =
                viewModelScope.launch {
                    val slow =
                        launch {
                            delay(SLOW_MS)
                            _state.update { it.copy(slow = true) }
                        }
                    val result = repo.find(want, ask.where, ask.shown, ask.order)
                    slow.cancel()
                    _state.update { it.copy(busy = false, slow = false) }
                    when (result) {
                        is IdeaResult.Answer -> take(result.answer, ask)
                        // The screens that follow the switch go back by themselves.
                        IdeaResult.Off -> if (want == IdeasRepository.ORDER) refused(IdeaTrouble.Unavailable) else close()
                        is IdeaResult.Limited -> refused(IdeaTrouble.Limited(result.until))
                        IdeaResult.Offline -> _state.update { it.copy(trouble = IdeaTrouble.Offline) }
                        IdeaResult.Unavailable -> refused(IdeaTrouble.Unavailable)
                    }
                }
        }

        /** A card is asked for by itself, so after a refusal that waits its time too; offline it may try once there is a connection. */
        private fun refused(why: IdeaTrouble) =
            _state.update { it.copy(trouble = why, readAt = if (card) System.currentTimeMillis() else it.readAt) }

        private fun take(
            got: IdeaAnswerDto,
            ask: Ask,
        ) {
            val now = System.currentTimeMillis()
            if (card && got.state != IDEA) {
                // Among the news there is an idea or nothing; without another one, the one on the screen stays.
                _state.update {
                    if (ask.shown.isEmpty()) IdeasState(readAt = now) else it.copy(readAt = now, canAnother = false, trouble = null)
                }
                return
            }
            if (got.asks) {
                _state.update { it.copy(question = got, trouble = null) }
                return
            }
            if (got.state == "ask" && got.atOnce) {
                words.hand(null, got.message?.title, got.message?.line)
                close()
                _state.update { it.copy(asksPantopus = true) }
                return
            }
            asked = Ask(ask.where, ask.shown + listOfNotNull(got.idea?.id), got.asked ?: ask.order)
            settledAt = SystemClock.uptimeMillis()
            _state.update {
                it.copy(
                    answer = got,
                    readAt = now,
                    over = false,
                    question = null,
                    typed = null,
                    trouble = null,
                    denied = false,
                    canAnother = got.another && asked.shown.size < IdeasRepository.MOST_SHOWN,
                )
            }
            watchTheClock()
        }

        /** What it says stops being true at its own time: then it goes, and the page says why. */
        private fun watchTheClock() {
            over?.cancel()
            if (endsAt() == null) return
            over =
                viewModelScope.launch {
                    // In short steps: a wait stands still while the phone sleeps, and the time does not.
                    while (true) {
                        val left = (endsAt() ?: return@launch) - System.currentTimeMillis()
                        if (left < 0) break
                        delay((left + 1).coerceAtMost(CLOCK_STEP_MS))
                    }
                    expire()
                }
        }

        /** The page is on show again, perhaps hours later: what has passed goes before it is read. */
        fun checkTheClock() {
            if (endsAt()?.let { it <= System.currentTimeMillis() } != true) return
            over?.cancel()
            expire()
        }

        private fun endsAt(): Long? = _state.value.answer?.ideas.orEmpty().mapNotNull { it.endsAt() }.minOrNull()

        /** Among the news it only goes; Around you may ask for another when it next comes into sight. */
        private fun expire() {
            if (card) _state.value = IdeasState() else _state.update { it.copy(answer = null, over = true) }
        }

        private companion object {
            const val AROUND = "around"
            const val IDEA = "idea"
            const val SLOW_MS = 1_000L
            const val CLOCK_STEP_MS = 30_000L

            /** A second tap right after an idea came was meant for the one before it. */
            const val REST_MS = 500L
            const val LOCATE_TIMEOUT_MS = 10_000L
            const val CARD_FRESH_MS = 30 * 60_000L

            /** The most the server takes for a town. */
            const val MOST_TYPED = 80
        }
    }

/** The answer is a question: where they are, or which town of that name. */
private val IdeaAnswerDto.asks: Boolean get() = state == "where" || state == "which"

private fun whereQuestion(
    want: String?,
    from: IdeaAnswerDto?,
): IdeaAnswerDto =
    IdeaAnswerDto(
        want = want,
        state = "where",
        heading = from?.heading,
        message = IdeaMessageDto("Where are you?", "So we can find something close.", "Used for this answer, then forgotten."),
        // Plans need a real location: for See friends a typed town would always say "nothing" (section 5).
        actions =
            listOf(IdeaActionDto("use_location", "Use my location", "filled")) +
                listOf(IdeaActionDto("type_place", "Type a place", "plain")).filter { want != "friends" },
    )
