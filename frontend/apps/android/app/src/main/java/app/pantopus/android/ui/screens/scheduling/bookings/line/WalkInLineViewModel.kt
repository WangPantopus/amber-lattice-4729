package app.pantopus.android.ui.screens.scheduling.bookings.line

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.scheduling.LinePersonDto
import app.pantopus.android.data.api.models.scheduling.WalkInLineDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.scheduling.WalkInLineRepository
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

internal enum class LinePhase { Loading, Unavailable, NotMine, Failed, Loaded }

/** What was pressed: what went wrong is said beside it. */
internal enum class LinePart {
    /** The buttons under the page. */
    Calling,

    /** The wait, the switch, the place. */
    Settings,

    /** A sheet over the page. */
    Sheet,
}

internal data class LineProblem(
    val text: String,
    val part: LinePart,
)

internal data class WalkInLineUi(
    val phase: LinePhase = LinePhase.Loading,
    val line: WalkInLineDto? = null,
    /** Why it couldn't be read. */
    val failure: String? = null,
    val busy: Boolean = false,
    val problem: LineProblem? = null,
    val toast: String? = null,
) {
    /** Null while it is worked out. */
    val chosenWait: Int? get() = line?.wait?.takeIf { it.setByShop }?.minutes

    /** The waits to choose from; the shop's own may have been set elsewhere, to one that isn't among them. */
    val offeredWaits: List<Int> get() = (WAITS + listOfNotNull(chosenWait)).distinct().sorted()

    fun problemAt(part: LinePart): String? = problem?.takeIf { it.part == part }?.text

    /** Before it closes: who waits is still served. */
    val closingWords: String
        get() {
            val waiting = line?.waiting ?: 0
            val kept =
                when (waiting) {
                    0 -> ""
                    1 -> " The person waiting keeps their place."
                    else -> " The $waiting people waiting keep their place."
                }
            return "Nobody new can join today.$kept"
        }

    companion object {
        const val LONGEST_NAME = 60
        private val WAITS = listOf(15, 25, 40)
    }
}

/**
 * The walk-in line of a shop: who waits and in which order, who is being served, the wait, and closing for today. Calling
 * somebody books them from now. The words, the order and every refusal are the server's, and every change answers the whole
 * line, so nothing is added up here. Mirrors iOS `WalkInLineModel`.
 */
@HiltViewModel
internal class WalkInLineViewModel
    @Inject
    constructor(
        private val repo: WalkInLineRepository,
        private val saved: SavedStateHandle,
    ) : ViewModel() {
        val businessId: String = saved.get<String>(SchedulingRoutes.ARG_OWNER_ID).orEmpty()

        private val _ui = MutableStateFlow(WalkInLineUi())
        val ui: StateFlow<WalkInLineUi> = _ui.asStateFlow()

        private var reading: Job? = null

        /** Somebody else at the shop changes it too: read again while the page is open, never under a change of one's own. */
        fun read() {
            if (_ui.value.busy) return
            reading?.cancel()
            reading =
                viewModelScope.launch {
                    val answer = repo.line(businessId, saved[PLACE])
                    _ui.update { it.read(answer) }
                }
        }

        fun retry() {
            _ui.update { it.copy(phase = LinePhase.Loading, failure = null) }
            read()
        }

        private fun WalkInLineUi.read(answer: NetworkResult<WalkInLineDto>): WalkInLineUi =
            when (answer) {
                is NetworkResult.Success -> copy(phase = LinePhase.Loaded, line = answer.data, failure = null)
                is NetworkResult.Failure ->
                    when {
                        answer.error == NetworkError.NotFound -> copy(phase = LinePhase.Unavailable, line = null)
                        answer.error.code == FORBIDDEN -> copy(phase = LinePhase.NotMine, line = null)
                        // What was read stays on the page.
                        line != null -> this
                        else -> copy(phase = LinePhase.Failed, failure = answer.error.message)
                    }
            }

        fun show(placeId: String) {
            if (_ui.value.busy || placeId == _ui.value.line?.place?.id) return
            reading?.cancel()
            _ui.update { it.copy(busy = true, problem = null) }
            viewModelScope.launch {
                when (val answer = repo.line(businessId, placeId)) {
                    is NetworkResult.Success -> {
                        saved[PLACE] = placeId
                        _ui.update { it.read(answer).copy(busy = false) }
                    }
                    is NetworkResult.Failure ->
                        _ui.update { it.copy(busy = false, problem = LineProblem(answer.error.message, LinePart.Settings)) }
                }
            }
        }

        // ─── Changing ─────────────────────────────────────────────────────────

        /** One change; its answer is the whole line. Refused: the sentence, and the line as it is now. */
        private fun change(
            part: LinePart,
            done: String? = null,
            onDone: () -> Unit = {},
            act: suspend (WalkInLineDto) -> NetworkResult<WalkInLineDto>,
        ) {
            val line = _ui.value.line ?: return
            if (_ui.value.busy) return
            reading?.cancel()
            _ui.update { it.copy(busy = true, problem = null) }
            viewModelScope.launch {
                when (val answer = act(line)) {
                    is NetworkResult.Success -> {
                        _ui.update { it.copy(busy = false, line = answer.data, toast = done) }
                        onDone()
                    }
                    is NetworkResult.Failure -> {
                        // The app keeps no words of a 404; here it is somebody who left the line, or was taken off it.
                        val words = if (answer.error == NetworkError.NotFound) NOT_IN_LINE else answer.error.message
                        _ui.update { it.copy(busy = false, problem = LineProblem(words, part)) }
                        read()
                    }
                }
            }
        }

        fun call(
            person: LinePersonDto,
            part: LinePart = LinePart.Calling,
            onDone: () -> Unit = {},
        ) = change(part, "${person.name} is next.", onDone) { repo.call(businessId, person) }

        fun skipPerson(
            person: LinePersonDto,
            part: LinePart = LinePart.Calling,
            onDone: () -> Unit = {},
        ) = change(part, onDone = onDone) { repo.skipPerson(businessId, person) }

        fun remove(
            person: LinePersonDto,
            onDone: () -> Unit,
        ) = change(LinePart.Sheet, onDone = onDone) { repo.remove(businessId, person) }

        fun add(
            name: String,
            serviceId: String,
            onDone: () -> Unit,
        ) = change(LinePart.Sheet, "$name is in line.", onDone) { repo.add(businessId, it.place.id, name, serviceId) }

        fun setOpen(
            open: Boolean,
            part: LinePart = LinePart.Settings,
        ) = change(part) { repo.setOpen(businessId, it.place.id, open) }

        fun setWait(minutes: Int?) {
            if (minutes != _ui.value.chosenWait) change(LinePart.Settings) { repo.setWait(businessId, it.place.id, minutes) }
        }

        fun forgetProblem() = _ui.update { it.copy(problem = null) }

        fun dismissToast() = _ui.update { it.copy(toast = null) }

        private companion object {
            const val PLACE = "walkInLinePlace"
            const val FORBIDDEN = 403
            const val NOT_IN_LINE = "They aren’t in the line any more."
        }
    }
