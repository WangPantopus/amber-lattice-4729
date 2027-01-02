package app.pantopus.android.ui.screens.gigs.alerts

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.gigs.GigSavedSearchDto
import app.pantopus.android.data.api.models.gigs.SeveralTaskSearches
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.gigs.GigSavedSearchesRepository
import app.pantopus.android.ui.screens.discoverbusinesses.ShopArea
import app.pantopus.android.ui.screens.discoverbusinesses.ShopAreas
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject
import javax.inject.Inject

internal enum class TaskAlertsPhase { Loading, Failed, Loaded }

/** The center of the search. */
internal data class AlertCenter(
    val latitude: Double,
    val longitude: Double,
    val name: String,
)

/** What is saved already and would change: read by the person before it does. */
internal data class AlertQuestion(
    val title: String,
    val lines: List<String>,
    val now: List<GigSavedSearchDto>,
)

/** A sentence about what was done. */
data class TaskAlertSaid(
    val text: String,
    val isError: Boolean = false,
)

internal data class TaskAlertsUi(
    val phase: TaskAlertsPhase = TaskAlertsPhase.Loading,
    val alerts: List<TaskAlert> = emptyList(),
    /** The alert being changed, as it was when it was opened. */
    val opened: List<GigSavedSearchDto> = emptyList(),
    val kinds: List<String> = emptyList(),
    val isAny: Boolean = false,
    val miles: Double = START_MILES,
    val tells: Boolean = true,
    val center: AlertCenter? = null,
    val busy: Boolean = false,
    val saving: Boolean = false,
    val problem: String? = null,
    val question: AlertQuestion? = null,
    val toast: TaskAlertSaid? = null,
    /** Saved: the page closes with this. */
    val done: TaskAlertSaid? = null,
) {
    val isNew: Boolean get() = opened.isEmpty()

    val isFull: Boolean get() = kinds.size >= MOST

    /** Those offered, and one of this alert that was saved elsewhere. */
    val offered: List<String> get() = (TaskAlertKind.offered + opened.mapNotNull { it.category }).distinct()

    val offeredMiles: List<Double> get() = (DISTANCES + miles).distinct().sorted()

    val others: List<TaskAlert>
        get() {
            val mine = opened.map { it.id }
            return alerts.filter { alert -> alert.searches.none { it.id in mine } }
        }

    val canSave: Boolean get() = !busy && center != null && (isAny || kinds.isNotEmpty())

    val wanted: SeveralTaskSearches?
        get() = center?.let { SeveralTaskSearches(kinds.takeUnless { isAny }, it.latitude, it.longitude, miles, tells) }

    companion object {
        const val MOST = 8
        private const val START_MILES = 10.0
        private val DISTANCES = listOf(5.0, 10.0, 25.0, 50.0)
    }
}

/**
 * "Task alerts": up to eight kinds of work, or any task, with one area and one distance. Each kind is a saved search of its own
 * (the list in Saved shows them), and they are saved together or not at all. Nothing that is saved already moves, or starts again
 * after a pause, before the person has read what changes. Mirrors iOS `TaskAlertsModel`.
 */
@HiltViewModel
internal class TaskAlertsViewModel
    @Inject
    constructor(
        private val searches: GigSavedSearchesRepository,
        private val areas: ShopAreas,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(TaskAlertsUi())
        val ui: StateFlow<TaskAlertsUi> = _ui.asStateFlow()

        /** An older search for the area says nothing once another area, or another alert, is chosen. */
        private var finding: Job? = null

        init {
            load()
            findCenter()
        }

        fun load() {
            _ui.update { if (it.phase == TaskAlertsPhase.Loaded) it else it.copy(phase = TaskAlertsPhase.Loading) }
            viewModelScope.launch {
                val isRead = read()
                _ui.update {
                    when {
                        isRead -> it.copy(phase = TaskAlertsPhase.Loaded)
                        it.phase == TaskAlertsPhase.Loaded -> it
                        else -> it.copy(phase = TaskAlertsPhase.Failed)
                    }
                }
            }
        }

        private suspend fun read(): Boolean {
            val answer = searches.list() as? NetworkResult.Success ?: return false
            _ui.update { it.copy(alerts = TaskAlert.allIn(answer.data.searches)) }
            return true
        }

        /** The area the person chose for the app, else an address they saved, else where the phone is; it asks nobody. */
        fun findCenter() {
            finding?.cancel()
            finding =
                viewModelScope.launch {
                    val area = areas.find() ?: return@launch
                    // Only "Camas, WA" is a name; the others are said in a sentence.
                    val name = if (area.name == ShopArea.HERE) "Your area" else area.name.replaceFirstChar { it.uppercaseChar() }
                    change { it.copy(center = AlertCenter(area.point.latitude, area.point.longitude, name)) }
                }
        }

        // ─── Choosing ─────────────────────────────────────────────────────────

        private fun change(edit: (TaskAlertsUi) -> TaskAlertsUi) = _ui.update { edit(it).copy(problem = null) }

        fun toggleAny() = change { it.copy(isAny = !it.isAny, kinds = emptyList()) }

        fun toggle(kind: String) =
            change {
                when {
                    kind in it.kinds -> it.copy(kinds = it.kinds - kind)
                    it.isFull -> it
                    else -> it.copy(isAny = false, kinds = it.kinds + kind)
                }
            }

        fun choose(miles: Double) = change { it.copy(miles = miles) }

        fun setTells(on: Boolean) = change { it.copy(tells = on) }

        /** Puts a saved alert in the form. */
        fun edit(alert: TaskAlert) {
            val first = alert.searches.first()
            val latitude = first.latitude ?: return
            val longitude = first.longitude ?: return
            finding?.cancel()
            change {
                it.copy(
                    opened = alert.searches,
                    kinds = alert.searches.mapNotNull { one -> one.category },
                    isAny = alert.searches.any { one -> one.category == null },
                    miles = first.miles,
                    tells = first.tells,
                    center = AlertCenter(latitude, longitude, "The area you saved"),
                )
            }
        }

        // ─── Saving ───────────────────────────────────────────────────────────

        fun save() =
            whileSaving { ui, wanted ->
                when (val answer = searches.reviewSeveral(wanted)) {
                    is NetworkResult.Failure -> fail(answer.error)
                    is NetworkResult.Success -> {
                        val now = answer.data.searches.filterNotNull()
                        val changes = now.filter { it.wouldChange(ui, wanted) }
                        if (changes.isEmpty()) apply(ui, wanted, now) else _ui.update { it.copy(question = ask(changes, now, wanted)) }
                    }
                }
            }

        /** The person read what changes, and wants it. */
        fun changeAndSave(question: AlertQuestion) {
            closeQuestion()
            whileSaving { ui, wanted -> apply(ui, wanted, question.now) }
        }

        fun closeQuestion() = _ui.update { it.copy(question = null) }

        private fun whileSaving(work: suspend (TaskAlertsUi, SeveralTaskSearches) -> Unit) {
            val ui = _ui.value
            val wanted = ui.wanted?.takeIf { ui.canSave } ?: return
            finding?.cancel()
            _ui.update { it.copy(busy = true, saving = true, problem = null) }
            viewModelScope.launch {
                work(ui, wanted)
                _ui.update { it.copy(busy = false, saving = false) }
            }
        }

        /** Saved with other settings, and not as part of the alert this page opened just as it is. */
        private fun GigSavedSearchDto.wouldChange(
            ui: TaskAlertsUi,
            wanted: SeveralTaskSearches,
        ): Boolean {
            val isAsChosen = isNear(wanted.latitude, wanted.longitude) && miles == wanted.radiusMiles && tells == wanted.notify
            return !isAsChosen && ui.opened.none { it.id == id && it.isWith(this) }
        }

        private suspend fun apply(
            ui: TaskAlertsUi,
            wanted: SeveralTaskSearches,
            now: List<GigSavedSearchDto>,
        ) {
            when (val answer = searches.saveSeveral(wanted, now)) {
                is NetworkResult.Failure -> fail(answer.error)
                is NetworkResult.Success -> {
                    // The kinds taken out of this alert go once the rest is safe.
                    val kinds = wanted.categories ?: listOf(null)
                    val kept = ui.opened.filter { it.category !in kinds }.count { searches.delete(it.id) is NetworkResult.Failure }
                    val said =
                        when {
                            kept > 0 ->
                                TaskAlertSaid("Saved, but a kind you took out is still on. You can delete it in Saved.", isError = true)
                            wanted.notify -> TaskAlertSaid("Alert saved. We’ll tell you when a match is posted.")
                            else -> TaskAlertSaid("Saved, without notifications.")
                        }
                    _ui.update { it.copy(done = said) }
                }
            }
        }

        private fun ask(
            changes: List<GigSavedSearchDto>,
            now: List<GigSavedSearchDto>,
            wanted: SeveralTaskSearches,
        ): AlertQuestion {
            val one = changes.size == 1
            val lines =
                changes.map { search ->
                    listOfNotNull(
                        TaskAlertKind.label(search.category),
                        milesLabel(search.miles),
                        "another area".takeIf { !search.isNear(wanted.latitude, wanted.longitude) },
                        "paused".takeIf { !search.tells },
                    ).joinToString(" · ")
                }
            val starts = wanted.notify && changes.any { !it.tells }
            val effect =
                "Saving changes ${if (one) "it" else "them"} to what you chose here" +
                    if (starts) ", and turns notifications on again." else "."
            return AlertQuestion("You have ${if (one) "an alert" else "alerts"} for this already", lines + effect, now)
        }

        private suspend fun fail(error: NetworkError) {
            val code = (error as? NetworkError.ClientError)?.body?.let { runCatching { JSONObject(it).optString("code") }.getOrNull() }
            val status = error.code
            val words =
                when {
                    // No answer, or a fault of the server's own: what was asked may have been done.
                    status == null || status == TIMED_OUT || status !in REFUSED -> LOST
                    code == "TASK_SEARCH_CHANGED" -> "Your alerts changed somewhere else. Look at them on this page, then save again."
                    code == "TASK_SEARCH_LIMIT" ->
                        "Nothing was saved. You can keep up to 20 saved searches, and these would be more. " +
                            "Choose fewer, or delete some in Saved."
                    // A server from before this page: one kind at a time, as until now.
                    error == NetworkError.NotFound ->
                        "You can’t save several kinds at once yet. Save one at a time from the filters in Tasks."
                    else -> error.message
                }
            _ui.update { it.copy(problem = words) }
            if (code == "TASK_SEARCH_CHANGED") read()
        }

        // ─── Pausing ──────────────────────────────────────────────────────────

        fun setNotify(
            alert: TaskAlert,
            on: Boolean,
        ) {
            if (_ui.value.busy) return
            _ui.update { it.copy(busy = true) }
            viewModelScope.launch {
                val failed = alert.searches.count { searches.update(it.id, notify = on) is NetworkResult.Failure }
                read()
                val said =
                    when {
                        failed == 0 -> TaskAlertSaid(if (on) "On again." else "Paused.")
                        on -> TaskAlertSaid("We couldn’t start all of it again. Try once more.", isError = true)
                        else -> TaskAlertSaid("We couldn’t pause all of it. Try once more.", isError = true)
                    }
                _ui.update { it.copy(busy = false, toast = said) }
            }
        }

        fun dismissToast() = _ui.update { it.copy(toast = null) }

        private companion object {
            const val LOST = "We couldn’t save your alert. Your choices are still here."
            const val TIMED_OUT = 408
            val REFUSED = 400..499
        }
    }
