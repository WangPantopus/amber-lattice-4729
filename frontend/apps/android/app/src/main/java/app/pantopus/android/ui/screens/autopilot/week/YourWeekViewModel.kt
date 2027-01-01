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
import app.pantopus.android.data.homes.HomesRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.plans.PlansRepository
import app.pantopus.android.data.store.Stored
import app.pantopus.android.data.takencare.YourWeekFeature
import app.pantopus.android.data.week.YourWeekRepository
import app.pantopus.android.ui.screens.place.today.NeedsNow
import app.pantopus.android.ui.screens.place.today.primaryHomeId
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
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
    /** The tap, when no answer came to it: it may still have been on its way, and a later page can show that it worked. */
    val late: WeekTap? = null,
)

/** One tap, and what was so when it was made: compared with the page after it when no answer came. */
class WeekTap(
    /** "add", "undo", or a question's button. */
    val name: String,
    val at: WeekPlace,
    val about: WeekQuestionDto? = null,
    /** The rows it added, or was to take away again. */
    val rows: Set<String> = emptySet(),
    /** Whom it asked. */
    val asks: String? = null,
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
    /** Nobody knows whether this one went through: nothing else is pressed until a page tells ("Check again"). */
    val unsure: WeekTap? = null,
    /** Somebody else at home had added them first. */
    val others: Boolean = false,
    /** Passed over with "Skip for now": asked after the rest. Nobody is told. */
    val skipped: Set<String> = emptySet(),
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
    val question: WeekQuestionDto?
        get() =
            questions.firstOrNull { it.id == asking }
                ?: questions.firstOrNull { it.id !in skipped }
                ?: questions.firstOrNull()

    /** Something is being sent, or may have been: no other tap counts. */
    val holds: Boolean get() = busy != null || unsure != null

    fun personFor(question: WeekQuestionDto): WeekPersonDto? =
        question.people.firstOrNull { it.userId == chosen[question.id] } ?: question.people.firstOrNull()

    /** What stands under the finger: when it changes, a tap that was already on its way was for the one before. */
    val step: List<Any?>
        get() {
            val added = week?.house?.added
            val asks = question?.let { listOf(it.id, it.title, personFor(it)?.userId) }
            return listOf(week?.state, added?.id, added?.line, open.map { it.id }, asks, asking, asked, over, unsure, others)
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
        private val needs: NeedsNow,
        private val homes: HomesRepository,
        network: NetworkMonitor,
    ) : ViewModel() {
        val online: StateFlow<Boolean> = network.isOnline

        /** The home Today shows; opened by a link before Today has said, the one it will show ([load]). */
        private var homeId: String? = needs.shownHome

        private val _state = MutableStateFlow(YourWeekState())
        val state: StateFlow<YourWeekState> = _state.asStateFlow()

        /** Moves when the page is read, so it follows the entry the store holds now. */
        private val looks = MutableStateFlow(0)
        private var changedAt = 0L
        private var closing: Job? = null
        private var lookedFor: WeekTap? = null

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
                // A tap no answer came to: this page shows whether it went through.
                val open = (old.unsure ?: old.problem?.late)?.takeIf { newer && old.busy == null }
                if (open == null || page.data == null) next else next.settled(open, old.problem?.words ?: FAILED)
            }
            watchTheClock()
            lookOnceMore()
        }

        /** "That didn't go through" after a lost answer: it may only have been late, so the page is read once more. */
        private fun lookOnceMore() {
            val tap = _state.value.problem?.late ?: return
            if (tap === lookedFor) return
            lookedFor = tap
            viewModelScope.launch {
                delay(LATE_MS)
                if (!_state.value.holds) read(force = true)
            }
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
                        if (homeId == null) homeId = needs.shownHome ?: homes.myHomesStored().data?.let(::primaryHomeId)
                        change { it.copy(unread = false) }
                        if (_state.value.busy == null) read(force = true)
                    }
                }
            }
        }

        /** Something changed while it is on show. During a tap the tap's own answer says how it is. */
        fun recheck() {
            when {
                _state.value.unread -> load()
                _state.value.busy == null -> viewModelScope.launch { read(force = false) }
            }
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
            if (!now.holds && now.open.any { it.id == id }) change { it.copy(changed = it.changed + (id to (id !in it.picked))) }
        }

        /** A question from the list, in its place. */
        fun openQuestion(id: String) {
            if (!_state.value.holds && !justChanged()) change { it.copy(asking = id, problem = null) }
        }

        /** "Skip for now": the next question, and this one after the rest. Nobody is told. */
        fun skip() {
            val from = _state.value.question?.id ?: return
            if (_state.value.holds || justChanged()) return
            change { old ->
                val passed = old.skipped + from
                // All of them passed over: round again, from the one after this.
                val left = if (old.questions.all { it.id in passed }) setOf(from) else passed
                val next = old.questions.firstOrNull { it.id !in left }?.id
                old.copy(skipped = left, asking = next.takeIf { old.asking != null }, problem = null)
            }
        }

        /** "Check again": did the last tap go through? Only asked, never sent again. */
        fun checkAgain() {
            if (_state.value.unsure == null || _state.value.busy != null) return
            change { it.copy(busy = CHECK) }
            viewModelScope.launch {
                val known = read(force = true)
                change { old -> old.copy(busy = null).run { unsure?.takeIf { known }?.let { settled(it) } ?: this } }
            }
        }

        /** Back from a question to the list. */
        fun closeQuestion() = change { it.copy(asking = null, problem = null) }

        fun choose(
            question: String,
            person: String,
        ) {
            // Not a change that came by itself: "Ask Dana" can be pressed at once.
            if (!_state.value.holds) _state.update { it.copy(chosen = it.chosen + (question to person)) }
        }

        fun add() {
            val week = _state.value.week?.id ?: return
            val rows = _state.value.picked.toList().ifEmpty { return }
            tap(WeekTap(ADD, WeekPlace.House, rows = rows.toSet())) { repo.add(homeId, week, rows).toAnswer() }
        }

        fun undo() {
            val week = _state.value.week?.id ?: return
            val added = _state.value.week?.house?.added?.id ?: return
            val rows = _state.value.rows.filter { it.state == "added" }.map { it.id }.toSet()
            tap(WeekTap("undo", WeekPlace.Added, rows = rows)) { repo.undo(homeId, week, added).toAnswer() }
        }

        /** A button on [question], as both were on the screen. */
        fun answer(
            question: WeekQuestionDto,
            action: WeekActionDto,
        ) {
            val week = _state.value.week?.id
            val pressed = WeekTap(busyKey(question, action), WeekPlace.Question, question)
            when (action.kind) {
                ASK -> {
                    val person = _state.value.personFor(question) ?: return
                    week ?: return
                    tap(WeekTap(pressed.name, pressed.at, question, asks = person.name)) {
                        repo.ask(homeId, week, question.id, person.userId).toAnswer()
                    }
                }
                MINE -> {
                    week ?: return
                    tap(pressed) { repo.mine(homeId, week, question.id).toAnswer() }
                }
                ACCEPT, DECLINE -> tap(pressed) { answerPlan(action) }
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
                    val why = result.error.refused()
                    if (through == 0) return Answer(refused = why)
                    val some = "$through of ${action.requestIds.size} answers went through. Try again for the rest."
                    return Answer(refused = Refused(some, why.unclear))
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
            tap: WeekTap,
            send: suspend () -> Answer,
        ) {
            if (_state.value.holds || !online.value || justChanged()) return
            change { it.copy(busy = tap.name, problem = null, partly = null, asked = null, others = false) }
            viewModelScope.launch {
                // Once pressed it is sent, also when the page is left meanwhile: never half of it.
                val answer = withContext(NonCancellable) { send() }
                val refused = answer.refused
                val page = answer.page
                when {
                    refused != null -> {
                        // It changed since, or only the answer was lost: what the page says now decides, before a word
                        // about failing.
                        val known = withTimeoutOrNull(LOOK_AGAIN_MS) { read(force = true) } == true
                        change { old ->
                            val now = old.copy(busy = null)
                            when {
                                !refused.unclear -> now.copy(problem = WeekProblem(tap.at, refused.words, tap.about))
                                known -> now.settled(tap, refused.words)
                                else -> now.copy(unsure = tap)
                            }
                        }
                    }
                    page != null ->
                        change {
                            it.copy(
                                busy = null,
                                page = Stored(page, fetchedAt = System.currentTimeMillis()),
                                partly = page.house?.added?.problem,
                                asked = tap.asks,
                                others = tap.name == ADD && page.addedByOthers(tap.rows),
                                asking = null,
                                toTop = it.toTop + 1,
                            )
                        }
                    else -> {
                        val known = withTimeoutOrNull(LOOK_AGAIN_MS) { read(force = true) } == true
                        // Not read again: what was answered is at least not asked twice.
                        val done = setOfNotNull(tap.about?.id.takeUnless { known })
                        change { it.copy(busy = null, asking = null, answered = it.answered + done) }
                    }
                }
                watchTheClock()
                lookOnceMore()
            }
        }

        /** No answer came to [tap], and this page is newer: it shows whether it went through. */
        private fun YourWeekState.settled(
            tap: WeekTap,
            words: String = FAILED,
        ): YourWeekState {
            val worked =
                when (tap.at) {
                    WeekPlace.House -> rows.none { it.id in tap.rows && it.state == "open" }
                    WeekPlace.Added -> rows.any { it.id in tap.rows && it.state == "open" }
                    WeekPlace.Question -> questions.none { it.id == tap.about?.id }
                }
            if (!worked) return copy(unsure = null, problem = WeekProblem(tap.at, words, tap.about, late = tap))
            return copy(
                unsure = null,
                problem = null,
                asked = tap.asks,
                others = tap.name == ADD && week?.addedByOthers(tap.rows) == true,
                asking = null,
                toTop = toTop + 1,
            )
        }

        /** Nothing was left to add: somebody else at home had just added every one of [ids]. */
        private fun WeekDto.addedByOthers(ids: Set<String>): Boolean =
            house?.added == null && house?.rows.orEmpty().none { it.id in ids && it.state == "open" }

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

            private const val FAILED = "That didn't go through. Please try again."

            private const val ADD = "add"
            const val CHECK = "check"
            private val REFUSALS = 400..499
            private const val CLOCK_STEP_MS = 30_000L

            /** How long a button stays at work for the page after its answer was lost. */
            private const val LOOK_AGAIN_MS = 10_000L
            private const val LATE_MS = 4_000L
        }
    }
