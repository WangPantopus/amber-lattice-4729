package app.pantopus.android.ui.screens.autopilot.week

import android.os.SystemClock
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.week.WeekActionDto
import app.pantopus.android.data.api.models.week.WeekDto
import app.pantopus.android.data.api.models.week.WeekPersonDto
import app.pantopus.android.data.api.models.week.WeekQuestionDto
import app.pantopus.android.data.api.models.week.WeekRowDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.plans.PlansRepository
import app.pantopus.android.data.store.Stored
import app.pantopus.android.data.takencare.YourWeekFeature
import app.pantopus.android.data.week.YourWeekRepository
import app.pantopus.android.ui.screens.place.today.NeedsNow
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Instant
import javax.inject.Inject

/** Where something that didn't work is said: beside what was pressed. */
enum class WeekPlace { House, Added, Question }

data class WeekProblem(
    val at: WeekPlace,
    val words: String,
    /** The question it was said to, which may be gone once the page has been read again. */
    val about: WeekQuestionDto? = null,
    /** The tap it is about, while nobody knows whether it went through: the next page that comes tells. */
    val unknown: String? = null,
)

data class YourWeekState(
    val page: Stored<WeekDto> = Stored(),
    /** What the person ticked or unticked, over how the server starts each row. */
    val changed: Map<String, Boolean> = emptyMap(),
    /** What is being sent: "add", "undo", or a question's button. */
    val busy: String? = null,
    val problem: WeekProblem? = null,
    /** Who was just asked. */
    val asked: String? = null,
    /** What only partly worked. The server says it once, in the answer to the tap: kept until the next one. */
    val partly: String? = null,
    /** The question opened from the list, on a phone. */
    val asking: String? = null,
    /** Whom to ask, by question. */
    val chosen: Map<String, String> = emptyMap(),
    /** Questions answered that the page still has, because it couldn't be read since. */
    val answered: Set<String> = emptySet(),
    /** `closes_at` has passed: also a kept copy isn't shown any more. */
    val over: Boolean = false,
    /** Either switch is off: the page goes. */
    val off: Boolean = false,
    /** The switches couldn't be read, so the page wasn't asked for. */
    val unread: Boolean = false,
    /** Moves when the page should be seen from its top. */
    val toTop: Int = 0,
) {
    val week: WeekDto? get() = page.data

    /** One left unticked when the others were added is set aside, until Undo. */
    val rows: List<WeekRowDto> get() = week?.house?.rows.orEmpty().filter { it.state != "left_out" }
    val open: List<WeekRowDto> get() = rows.filter { it.state == "open" }
    val picked: Set<String> get() = open.filter { changed[it.id] ?: it.ticked }.map { it.id }.toSet()
    val questions: List<WeekQuestionDto> get() = week?.questions.orEmpty().filterNot { it.id in answered }
    val question: WeekQuestionDto? get() = questions.firstOrNull { it.id == asking } ?: questions.firstOrNull()

    fun personFor(question: WeekQuestionDto): WeekPersonDto? =
        question.people.firstOrNull { it.userId == chosen[question.id] } ?: question.people.firstOrNull()

    /** What stands under the finger: when it changes, a tap that was already on its way was for the one before. */
    val step: List<Any?>
        get() {
            val added = week?.house?.added
            return listOf(week?.state, added?.id, added?.line, open.map { it.id }, question?.id, question?.title, asking, asked, over)
        }
}

/**
 * Your week (`your_week`; docs/product/autopilot-v2/12-your-week-contract.md): the jobs for the house, added with one tap
 * and undone with another, then what sends a message, one at a time.
 *
 * - **One tap is one answer.** While something is sent nothing else can be, and for half a second after the page changes
 *   a tap does nothing ([justChanged]).
 * - **An older read never puts the page back** to before a tap: the tap's answer retires it.
 * - **A refusal is said with its own question,** also when that question is gone.
 */
@HiltViewModel
@OptIn(ExperimentalCoroutinesApi::class)
@Suppress("TooManyFunctions") // one for each thing the person can do
class YourWeekViewModel
    @Inject
    constructor(
        private val repo: YourWeekRepository,
        private val plans: PlansRepository,
        private val feature: YourWeekFeature,
        needs: NeedsNow,
        network: NetworkMonitor,
    ) : ViewModel() {
        val online: StateFlow<Boolean> = network.isOnline

        /** The home Today shows; null before Today has said, and the server then takes the person's own first one. */
        private val homeId: String? = needs.shownHome

        private val _state = MutableStateFlow(YourWeekState())
        val state: StateFlow<YourWeekState> = _state.asStateFlow()

        /** Moves when the page is read, so it follows the entry the store holds now. */
        private val looks = MutableStateFlow(0)
        private var changedAt = 0L
        private var closing: Job? = null

        /** The closing time the page was read again for. */
        private var readAfter: String? = null

        init {
            viewModelScope.launch { looks.flatMapLatest { repo.pageState(homeId) }.collect(::show) }
            viewModelScope.launch {
                var seen = false
                feature.on.collect { on ->
                    if (on && _state.value.unread) load()
                    if (!on && seen) change { it.copy(off = true) }
                    seen = seen || on
                }
            }
        }

        fun justChanged(): Boolean = SystemClock.uptimeMillis() - changedAt < NeedsNow.REST_MS

        private fun change(to: (YourWeekState) -> YourWeekState) {
            val before = _state.value.step
            _state.update(to)
            if (before != _state.value.step) changedAt = SystemClock.uptimeMillis()
        }

        private fun show(page: Stored<WeekDto>) {
            change { old ->
                val newer = page.fetchedAt != old.page.fetchedAt
                val next =
                    old.copy(
                        page = page,
                        // Answered questions are left out until a newer page has come.
                        answered = if (newer) emptySet() else old.answered,
                        // Asked for again: it was taken back, or refused, since.
                        asked = old.asked.takeIf { page.data?.questions.orEmpty().none { it.type == ASK_HOME } },
                    )
                val open = old.problem?.takeIf { newer && old.busy == null && page.data != null }
                val tap = open?.unknown
                if (tap == null) next else next.copy(problem = next.problemFor(Refused(FAILED, unclear = true), open.at, open.about, tap))
            }
            watchTheClock()
        }

        // ---- reading ----

        /** The page has come into sight, or was pulled. */
        fun load() {
            checkTheClock()
            viewModelScope.launch {
                // Needs you led here, so the switch may be on without this phone having heard of it.
                when (feature.checkAgain()) {
                    false -> change { it.copy(off = true) }
                    null -> change { it.copy(unread = true) }
                    true -> {
                        change { it.copy(unread = false) }
                        if (_state.value.busy == null) read(force = true)
                    }
                }
            }
        }

        /** Something changed while it is on show. During a tap the tap's own answer says how it is. */
        fun recheck() {
            if (_state.value.busy == null && !_state.value.unread) viewModelScope.launch { read(force = false) }
        }

        private suspend fun read(force: Boolean): Boolean {
            looks.update { it + 1 }
            val stored = repo.page(homeId, force)
            if (stored.failure == NetworkError.NotFound) feature.serverSaysOff()
            return stored.data != null && stored.failure == null
        }

        /** From `closes_at` on it isn't shown; the server then says when the next one comes. */
        private fun watchTheClock() {
            closing?.cancel()
            checkTheClock()
            if (_state.value.over || closesAt() == null) return
            closing =
                viewModelScope.launch {
                    // In short steps: a wait stands still while the phone sleeps, and the time does not.
                    while (true) {
                        val left = (closesAt() ?: return@launch) - System.currentTimeMillis()
                        if (left <= 0) break
                        delay((left + 1).coerceAtMost(CLOCK_STEP_MS))
                    }
                    checkTheClock()
                }
        }

        private fun checkTheClock() {
            val closes = _state.value.week?.closesAt
            val over = closesAt()?.let { it <= System.currentTimeMillis() } == true
            if (over != _state.value.over) change { it.copy(over = over) }
            // Once for each closing time: a phone whose clock is ahead would otherwise ask without end.
            if (over && readAfter != closes && _state.value.busy == null) {
                readAfter = closes
                viewModelScope.launch { read(force = true) }
            }
        }

        private fun closesAt(): Long? = _state.value.week?.closesAt?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() }

        // ---- what the person does ----

        fun tick(id: String) {
            val now = _state.value
            if (now.busy == null && now.open.any { it.id == id }) change { it.copy(changed = it.changed + (id to (id !in it.picked))) }
        }

        /** A question from the list, in its place. */
        fun openQuestion(id: String) {
            if (_state.value.busy == null && !justChanged()) change { it.copy(asking = id, problem = null) }
        }

        /** Back from a question to the list. */
        fun closeQuestion() = change { it.copy(asking = null, problem = null) }

        fun choose(
            question: String,
            person: String,
        ) {
            if (_state.value.busy == null) change { it.copy(chosen = it.chosen + (question to person)) }
        }

        fun add() {
            val week = _state.value.week?.id ?: return
            val rows = _state.value.picked.toList().ifEmpty { return }
            tap("add", WeekPlace.House) { repo.add(homeId, week, rows).toAnswer() }
        }

        fun undo() {
            val week = _state.value.week?.id ?: return
            val added = _state.value.week?.house?.added?.id ?: return
            tap("undo", WeekPlace.Added) { repo.undo(homeId, week, added).toAnswer() }
        }

        /** A button on [question], as both were on the screen. */
        fun answer(
            question: WeekQuestionDto,
            action: WeekActionDto,
        ) {
            val week = _state.value.week?.id
            val name = busyKey(question, action)
            when (action.kind) {
                ASK -> {
                    val person = _state.value.personFor(question) ?: return
                    week ?: return
                    tap(name, WeekPlace.Question, question, asks = person.name) {
                        repo.ask(homeId, week, question.id, person.userId).toAnswer()
                    }
                }
                MINE -> {
                    week ?: return
                    tap(name, WeekPlace.Question, question) { repo.mine(homeId, week, question.id).toAnswer() }
                }
                ACCEPT, DECLINE -> tap(name, WeekPlace.Question, question) { answerPlan(action) }
            }
        }

        /** One tap answers everyone it named, one request each. */
        private suspend fun answerPlan(action: WeekActionDto): Answer {
            val plan = action.planId ?: return Answer(refused = Refused(FAILED))
            action.requestIds.forEachIndexed { through, request ->
                val result =
                    if (action.kind == ACCEPT) {
                        plans.accept(plan, request, confirmSharesAddress = false)
                    } else {
                        plans.decline(plan, request)
                    }
                if (result is NetworkResult.Failure) {
                    if (through == 0) return Answer(refused = result.error.refused())
                    return Answer(refused = Refused("$through of ${action.requestIds.size} answers went through. Try again for the rest."))
                }
            }
            return Answer()
        }

        /** What came of a tap: the page as it is now, nothing (it has to be read), or why not. */
        private class Answer(
            val page: WeekDto? = null,
            val refused: Refused? = null,
        )

        private class Refused(
            val words: String,
            /** It may have reached the server all the same. */
            val unclear: Boolean = false,
        )

        private fun NetworkResult<WeekDto>.toAnswer(): Answer =
            when (this) {
                is NetworkResult.Success -> Answer(page = data)
                is NetworkResult.Failure -> Answer(refused = error.refused())
            }

        /** The server's own sentence for a refusal; anything else is a try that may not have reached it. */
        private fun NetworkError.refused(): Refused {
            val said = code in REFUSALS
            return Refused(message.takeIf { said && it.isNotBlank() } ?: FAILED, unclear = !said)
        }

        private fun tap(
            name: String,
            at: WeekPlace,
            about: WeekQuestionDto? = null,
            asks: String? = null,
            send: suspend () -> Answer,
        ) {
            if (_state.value.busy != null || !online.value || justChanged()) return
            change { it.copy(busy = name, problem = null, partly = null, asked = null) }
            viewModelScope.launch {
                val answer = send()
                val refused = answer.refused
                val page = answer.page
                when {
                    refused != null -> {
                        // It changed since, or part of it went through: the page as it is now.
                        val known = withTimeoutOrNull(LOOK_AGAIN_MS) { read(force = true) } == true
                        change {
                            val problem =
                                if (refused.unclear && !known) {
                                    WeekProblem(at, UNKNOWN, about, unknown = name)
                                } else {
                                    it.problemFor(refused, at, about, name)
                                }
                            it.copy(busy = null, problem = problem)
                        }
                    }
                    page != null ->
                        change {
                            it.copy(
                                busy = null,
                                page = Stored(page, fetchedAt = System.currentTimeMillis()),
                                partly = page.house?.added?.problem,
                                asked = asks,
                                asking = null,
                                toTop = it.toTop + 1,
                            )
                        }
                    else -> {
                        val known = read(force = true)
                        // Not read again: what was answered is at least not asked twice.
                        val done = setOfNotNull(about?.id.takeUnless { known })
                        change { it.copy(busy = null, asking = null, answered = it.answered + done) }
                    }
                }
                watchTheClock()
            }
        }

        private fun YourWeekState.problemFor(
            refused: Refused,
            at: WeekPlace,
            about: WeekQuestionDto?,
            name: String,
        ): WeekProblem? {
            val added = week?.house?.added?.line != null
            // The connection went, but the page shows that it worked after all.
            val worked =
                refused.unclear &&
                    when (at) {
                        WeekPlace.House -> added
                        WeekPlace.Added -> !added
                        WeekPlace.Question -> about != null && questions.none { it.id == about.id }
                    }
            return when {
                !worked -> WeekProblem(at, refused.words, about)
                at != WeekPlace.Question || name.endsWith(MINE) -> null
                else -> WeekProblem(at, MAYBE, about)
            }
        }

        companion object {
            const val ASK = "week_ask"
            const val MINE = "week_mine"
            const val ACCEPT = "plan_requests_accept"
            const val DECLINE = "plan_requests_decline"
            const val OPEN = "open"

            /** A question about someone at home, not about a plan. */
            const val ASK_HOME = "ask_home"

            fun busyKey(
                question: WeekQuestionDto,
                action: WeekActionDto,
            ): String = "${question.id}|${action.kind}"

            private const val FAILED = "That didn't work. Please try again."

            /** No answer came, and the page can't be read either. Trying again never adds or asks twice. */
            private const val UNKNOWN = "We don't know if that went through. You can try again."

            /** Said when the answer to a tap was lost and its question is gone. */
            private const val MAYBE = "The connection went, but this may have gone through."
            private val REFUSALS = 400..499
            private const val CLOCK_STEP_MS = 30_000L

            /** How long a button stays at work for the page after its answer was lost. */
            private const val LOOK_AGAIN_MS = 10_000L
        }
    }
