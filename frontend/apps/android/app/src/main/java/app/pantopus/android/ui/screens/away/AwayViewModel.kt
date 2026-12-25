package app.pantopus.android.ui.screens.away

import android.os.SystemClock
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.ai.AITakenCareRepository
import app.pantopus.android.data.api.models.ai.AICareRowDto
import app.pantopus.android.data.api.models.away.AwayActionDto
import app.pantopus.android.data.api.models.away.AwayPageDto
import app.pantopus.android.data.api.models.away.AwayPersonDto
import app.pantopus.android.data.api.models.away.AwayRowDto
import app.pantopus.android.data.api.models.homes.UpdateHomeTaskRequest
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.away.AwayRepository
import app.pantopus.android.data.chats.ChatItemRepository
import app.pantopus.android.data.homes.HomeTasksRepository
import app.pantopus.android.data.network.NetworkMonitor
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

/** What a sheet is open about. Only its names: the row, its words and the people are always the page's, as they are now. */
data class AwayAsking(
    val rowId: String,
    val kind: String,
    val personId: String? = null,
)

data class AwayUi(
    val page: AwayPageDto? = null,
    val fetchedAt: Long = 0L,
    val reading: Boolean = false,
    val failed: Boolean = false,
    /** The switch is off, or there is no such page: it goes. */
    val off: Boolean = false,
    /** The button that is at work. */
    val busy: String? = null,
    val asking: AwayAsking? = null,
    /** Said in the sheet. */
    val problem: String? = null,
    /** The last tap may have gone through, and the page couldn't be read to see. */
    val unsure: Boolean = false,
    /** Said over the page. */
    val said: Pair<String, Boolean>? = null,
) {
    val row: AwayRowDto? get() = page?.rows?.firstOrNull { it.id == asking?.rowId }

    /** What the sheet is about, while it can still be done. */
    val action: AwayActionDto? get() = row?.takeIf { it.state == "open" }?.actions?.firstOrNull { it.kind == asking?.kind }

    /** Whom they chose, or the first; null once the one they chose can't be asked any more. */
    val person: AwayPersonDto?
        get() = action?.people?.let { all -> all.firstOrNull { asking?.personId == null || it.userId == asking.personId } }
}

/** Its name doesn't say that anybody is away: addresses end up in logs. */
const val AWAY_TRIP_KEY = "which"

/**
 * Home while you're away (`home_while_away`; docs/product/autopilot-v2/16-home-while-away-contract.md): what falls in
 * those days at home, who has it, and what nobody has yet. Nobody who is asked learns that the person is away.
 *
 * The page lives here and nowhere else, for as long as it is open.
 */
@HiltViewModel
@Suppress("TooManyFunctions") // one for each thing the person can do
class AwayViewModel
    @Inject
    constructor(
        private val repo: AwayRepository,
        private val tasks: HomeTasksRepository,
        private val chatItems: ChatItemRepository,
        private val care: AITakenCareRepository,
        network: NetworkMonitor,
        auth: AuthRepository,
        saved: SavedStateHandle,
    ) : ViewModel() {
        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(AwayUi())
        val ui: StateFlow<AwayUi> = _ui.asStateFlow()
        private var reading: Job? = null
        private var changedAt = 0L

        /** The trip a link named; null: the one they are on, else the next. */
        private val tripId: String? = saved.get<String>(AWAY_TRIP_KEY)?.takeIf { it.isNotBlank() }

        init {
            viewModelScope.launch {
                auth.state.map { (it as? AuthRepository.State.SignedIn)?.user?.id }.distinctUntilChanged().drop(1).collect {
                    reading?.cancel()
                    _ui.value = AwayUi(off = true)
                }
            }
        }

        /** The page changed under the finger: a tap that was on its way was for what stood there before. */
        fun justChanged(): Boolean = SystemClock.uptimeMillis() - changedAt < REST_MS

        fun load() {
            if (_ui.value.busy != null || reading?.isActive == true) return
            _ui.update { it.copy(reading = true) }
            reading = viewModelScope.launch { read() }
        }

        /** The page as it is now; null when it couldn't be read. */
        private suspend fun read(): AwayPageDto? {
            val result = repo.page(tripId)
            val page = (result as? NetworkResult.Success)?.data
            if (page != null) show(page)
            _ui.update {
                it.copy(reading = false, failed = page == null, off = it.off || (result as? NetworkResult.Failure)?.error.isMissing)
            }
            return page
        }

        private fun show(page: AwayPageDto) {
            val before = _ui.value.page
            if (before != null && before.stands() != page.stands()) changedAt = SystemClock.uptimeMillis()
            _ui.update { it.copy(page = page, fetchedAt = System.currentTimeMillis(), failed = false) }
            closeIfStale()
        }

        private fun AwayPageDto.stands(): List<Any?> =
            listOf(
                rows.map { row -> listOf(row.id, row.state, row.actions.map { it.kind to it.people }) },
                turnOn?.rows?.map { it.id },
                goesOn.map { it.id to it.state },
            )

        /** Someone else took it, or it is over, while its sheet was open: nothing is left to ask. */
        private fun closeIfStale() {
            val ui = _ui.value
            val gone = ui.action == null || (ui.asking?.personId != null && ui.person == null)
            if (ui.asking != null && gone && ui.busy == null) {
                _ui.update { it.copy(asking = null, unsure = false, said = CHANGED to false) }
            }
        }

        // ---- one row ----

        fun open(
            row: AwayRowDto,
            action: AwayActionDto,
        ) {
            if (_ui.value.busy != null) return
            _ui.update { it.copy(asking = AwayAsking(row.id, action.kind), problem = null, unsure = false) }
        }

        fun choose(personId: String) {
            if (_ui.value.busy == null) _ui.update { it.copy(asking = it.asking?.copy(personId = personId), problem = null) }
        }

        fun close() {
            if (_ui.value.busy == null) _ui.update { it.copy(asking = null, problem = null, unsure = false) }
        }

        /** Asks one person, or gives them the task: with exactly the words that are on the screen. */
        fun send() {
            val ui = _ui.value
            val row = ui.row ?: return
            val action = ui.action ?: return
            val person = ui.person?.takeIf { it.says != null } ?: return
            val id = ui.page?.id.orEmpty()
            val asks = action.kind == ASK
            // Whether Sam does it, nobody knows yet: the row's own words, and no more.
            val done = if (asks) "${person.name} has been asked" else "It's on ${person.name}'s list"
            run(SEND, inSheet = row.id, done = done) {
                if (asks) {
                    repo.ask(id, row.id, person.userId).answer()
                } else {
                    tasks
                        .updateHomeTask(action.homeId.orEmpty(), action.taskId.orEmpty(), UpdateHomeTaskRequest(assignedTo = person.userId))
                        .answer()
                }
            }
        }

        /** After a tap nobody knows the end of: the page first, and only then another try. */
        fun checkAgain() {
            if (_ui.value.busy != null) return
            val rowId = _ui.value.asking?.rowId
            _ui.update { it.copy(busy = CHECK) }
            viewModelScope.launch {
                val page = read()
                val open = page?.rows?.firstOrNull { it.id == rowId }?.state == "open"
                _ui.update {
                    when {
                        page == null -> it.copy(busy = null)
                        open -> it.copy(busy = null, unsure = false, problem = NOT_SAVED)
                        else -> it.copy(busy = null, unsure = false, asking = null)
                    }
                }
            }
        }

        /** "It can wait", its undo, or "Take it back". */
        fun press(
            row: AwayRowDto,
            action: AwayActionDto,
        ) {
            val id = _ui.value.page?.id.orEmpty()
            // The row says how it stands: a tap that worked has moved it on.
            run(key(row, action), worked = { page -> page.rows.firstOrNull { it.id == row.id }?.state != row.state }) {
                when (action.kind) {
                    HIDE -> repo.hide(id, row.id).answer()
                    SHOW -> repo.show(id, row.id).answer()
                    else -> chatItems.act(action.messageId.orEmpty(), "cancel", emptyMap(), base = null).answer()
                }
            }
        }

        // ---- what Pantopus goes on with ----

        /** The page says first that it stays paused until it is turned on again. */
        fun pause(ruleId: String) =
            run("pause:$ruleId", worked = { !it.isOn(ruleId) }) { repo.pause(_ui.value.page?.id.orEmpty(), ruleId).answer() }

        fun turnOn(ruleId: String) = run("on:$ruleId", worked = { it.isOn(ruleId) }) { care.setRuleOn(ruleId, on = true).answer() }

        fun leaveOff() {
            val id = _ui.value.page?.turnOn?.id ?: _ui.value.page?.id ?: return
            run(DONE, worked = { it.turnOn == null }) { repo.leaveOff(id).answer() }
        }

        fun saidShown() = _ui.update { it.copy(said = null) }

        /** What came of a tap: the page as it is now, or that it has to be read; or why not. */
        private class Answer(
            val page: AwayPageDto? = null,
            val error: NetworkError? = null,
        )

        private fun <T> NetworkResult<T>.answer(): Answer =
            when (this) {
                is NetworkResult.Success -> Answer(page = data as? AwayPageDto)
                is NetworkResult.Failure -> Answer(error = error)
            }

        private fun AICareRowDto.has(ruleId: String): Boolean = controls.any { it.id == ruleId }

        /** Whether a rule is on, by the page as it is now: listed as on, or no longer among what is still off. */
        private fun AwayPageDto.isOn(ruleId: String): Boolean {
            val listed = goesOn.firstOrNull { it.has(ruleId) }
            return if (listed != null) listed.state == "on" else turnOn?.rows.orEmpty().none { it.has(ruleId) }
        }

        /** One tap, and the page as it is afterwards. [inSheet]: the row a sheet is open about. */
        private fun run(
            name: String,
            inSheet: String? = null,
            done: String? = null,
            /** After a lost answer: whether the page as it is now shows that it went through. */
            worked: (AwayPageDto) -> Boolean = { true },
            act: suspend () -> Answer,
        ) {
            if (_ui.value.busy != null || !online.value || justChanged()) return
            reading?.cancel()
            _ui.update { it.copy(busy = name, problem = null, reading = false) }
            viewModelScope.launch {
                // Once pressed it is sent, also when the page is left meanwhile.
                val answer = withContext(NonCancellable) { act() }
                val error = answer.error
                if (error == null) {
                    val page = answer.page
                    if (page != null) show(page) else read()
                    _ui.update {
                        it.copy(
                            busy = null,
                            asking = if (inSheet != null) null else it.asking,
                            said = done?.let { words -> words to false } ?: it.said,
                        )
                    }
                } else {
                    didNot(error, inSheet, worked)
                }
            }
        }

        private suspend fun didNot(
            error: NetworkError,
            inSheet: String?,
            worked: (AwayPageDto) -> Boolean,
        ) {
            val words = error.message.takeIf { error.isRefusal && it.isNotBlank() } ?: NOT_SAVED
            val changed = error.code in CHANGED_SINCE
            if (error.isRefusal && !changed) {
                _ui.update {
                    if (inSheet == null) it.copy(busy = null, said = words to true) else it.copy(busy = null, problem = words)
                }
                return
            }
            // Something changed since, or only the answer was lost: what is so now decides.
            val page = read()
            _ui.update {
                val state = page?.rows?.firstOrNull { row -> row.id == inSheet }?.state
                when {
                    changed -> it.copy(busy = null, asking = null, said = words to true)
                    page == null && inSheet != null -> it.copy(busy = null, unsure = true)
                    page == null -> it.copy(busy = null, said = UNSURE to true)
                    inSheet != null && state != "open" -> it.copy(busy = null, asking = null)
                    inSheet != null -> it.copy(busy = null, problem = NOT_SAVED)
                    page != null && !worked(page) -> it.copy(busy = null, said = NOT_SAVED to true)
                    // The page itself says how it is now.
                    else -> it.copy(busy = null)
                }
            }
        }

        private val NetworkError?.isMissing: Boolean get() = this?.code == NOT_FOUND
        private val NetworkError.isRefusal: Boolean get() = (code ?: 0) in REFUSALS && code != TIMED_OUT

        companion object {
            const val ASK = "away_ask"
            const val GIVE = "task_give"
            const val HIDE = "away_hide"
            const val SHOW = "away_show"
            const val TAKE_BACK = "take_back_ask"
            const val OPEN = "open"
            const val SEND = "send"
            const val CHECK = "check"
            const val DONE = "done"
            private const val NOT_SAVED = "That didn't save. Try again."
            private const val UNSURE = "We don't know yet if that went through."
            private const val CHANGED = "That has changed. This is how it stands now."
            private const val REST_MS = 500L
            private const val NOT_FOUND = 404
            private const val TIMED_OUT = 408
            private val REFUSALS = 400..499
            private val CHANGED_SINCE = setOf(404, 409)

            fun key(
                row: AwayRowDto,
                action: AwayActionDto,
            ): String = "${row.id}:${action.kind}"
        }
    }
