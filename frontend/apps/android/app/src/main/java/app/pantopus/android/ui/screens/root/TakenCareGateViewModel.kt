package app.pantopus.android.ui.screens.root

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.ai.AITakenCareRepository
import app.pantopus.android.data.api.models.ai.AICareConfirmDto
import app.pantopus.android.data.api.models.ai.AITakingCareLineDto
import app.pantopus.android.data.api.models.tables.TableActionDto
import app.pantopus.android.data.api.models.tables.TableQuestionDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.away.HomeWhileAwayFeature
import app.pantopus.android.data.tables.TableRequestsRepository
import app.pantopus.android.data.takencare.PausedAsk
import app.pantopus.android.data.takencare.TakenCareFeature
import app.pantopus.android.ui.screens.place.today.NeedsNow
import app.pantopus.android.ui.screens.settings.rules.CareQuestion
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * Whether the simpler Today is on for the person (`taken_care_of`): Today, the side menu and the Settings row's page ask
 * here, so all of them change together and go back together. Also the menu row's number, and the one question that can
 * come up over any screen.
 */
@HiltViewModel
class TakenCareGateViewModel
    @Inject
    constructor(
        feature: TakenCareFeature,
        private val needs: NeedsNow,
        private val repo: AITakenCareRepository,
        private val pausedAsk: PausedAsk,
        private val tables: TableRequestsRepository,
        away: HomeWhileAwayFeature,
        val firstVisit: FirstVisitHold,
    ) : ViewModel() {
        val homeWhileAway: StateFlow<Boolean> = away.on

        val on: StateFlow<Boolean> = feature.on

        /** What Pantopus takes care of, as Needs you's last answer said it. */
        val takingCare: StateFlow<AITakingCareLineDto?> =
            needs.state.map { it.takingCare }.stateIn(viewModelScope, SharingStarted.Eagerly, needs.state.value.takingCare)

        /** "Let the table go too?", after a plan with a table moved or was canceled. */
        val tableQuestion: StateFlow<TableQuestionDto?> = tables.question

        private val _tableProblem = MutableStateFlow<String?>(null)

        /** Letting it go didn't get through: the question stays and says so. */
        val tableProblem: StateFlow<String?> = _tableProblem.asStateFlow()
        private val _lettingGo = MutableStateFlow(false)

        /** It is on its way: the question waits for what becomes of it. */
        val lettingGo: StateFlow<Boolean> = _lettingGo.asStateFlow()

        /** Closed without an answer: it stands in Needs you until there is one. */
        fun keepTable() {
            if (!_lettingGo.value) nextTable()
        }

        /** "Keep it" is an answer: sent, so nobody is asked twice. If it doesn't arrive, Needs you asks again. */
        fun keepTable(action: TableActionDto?) {
            if (_lettingGo.value) return
            val id = action?.requestId
            val change = action?.change
            if (id != null && change != null) viewModelScope.launch { tables.keep(id, change) }
            nextTable()
        }

        private fun nextTable() {
            _tableProblem.value = null
            tables.questionAnswered()
        }

        fun letTableGo(action: TableActionDto) {
            val id = action.requestId ?: return keepTable()
            if (_lettingGo.value) return
            _lettingGo.value = true
            viewModelScope.launch {
                val moved = tables.move(id, action.kind)
                _lettingGo.value = false
                // Over already, by the café or by its time: there is nothing left to let go.
                val over = moved.request?.let { !it.waits && it.state != "taken" } == true
                if (moved.asks) {
                    // The café said yes meanwhile: its own question has taken this one's place.
                    _tableProblem.value = null
                    return@launch
                }
                if (moved.problem == null || over) nextTable() else _tableProblem.value = moved.problem
            }
        }

        /** Something was turned on while everything is paused. */
        val asksToResume: StateFlow<Boolean> = pausedAsk.open

        /** The menu opened: its number follows what changed since. */
        fun menuOpened() = needs.recheck()

        private val _resumeFailed = MutableStateFlow(false)

        /** "Resume everything" didn't get through: the question stays and says so. */
        val resumeFailed: StateFlow<Boolean> = _resumeFailed.asStateFlow()

        private var resuming = false

        fun notNow() {
            _resumeFailed.value = false
            pausedAsk.close()
        }

        fun resumeEverything() {
            if (resuming) return
            resuming = true
            viewModelScope.launch {
                val saved = repo.resume() is NetworkResult.Success
                resuming = false
                if (saved) notNow() else _resumeFailed.value = true
            }
        }
    }

/** Asked once, over whatever is on show, after something was turned on during a pause (contract section 5). */
@Composable
internal fun EverythingPausedQuestion(gate: TakenCareGateViewModel) {
    val asks by gate.asksToResume.collectAsStateWithLifecycle()
    val failed by gate.resumeFailed.collectAsStateWithLifecycle()
    if (!asks) return
    CareQuestion(
        AICareConfirmDto(
            "Everything is paused",
            if (failed) "That didn't save. Try again." else "This is on, but it won't start until you resume.",
            "Resume everything",
            "Not now",
        ),
        onYes = gate::resumeEverything,
        onNo = gate::notNow,
    )
}

/** Pantopus never lets a table go by itself: closing the question keeps it. */
@Composable
internal fun LetTheTableGoQuestion(gate: TakenCareGateViewModel) {
    val question by gate.tableQuestion.collectAsStateWithLifecycle()
    val problem by gate.tableProblem.collectAsStateWithLifecycle()
    val working by gate.lettingGo.collectAsStateWithLifecycle()
    val asked = question ?: return
    val go = asked.actions.firstOrNull { TableRequestsRepository.isMove(it.kind) }
    if (go == null) {
        LaunchedEffect(asked) { gate.keepTable() }
        return
    }
    val keep = asked.actions.firstOrNull { it.kind == "keep" }
    CareQuestion(
        AICareConfirmDto(asked.title, problem ?: asked.line, if (working) "Saving…" else go.label, keep?.label ?: "Keep it"),
        onYes = { gate.letTableGo(go) },
        onNo = { gate.keepTable(keep) },
        onDismiss = { gate.keepTable() },
    )
}
