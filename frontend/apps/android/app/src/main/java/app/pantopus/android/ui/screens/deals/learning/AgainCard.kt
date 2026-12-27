@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.deals.learning

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.deals.AgainDto
import app.pantopus.android.data.api.models.deals.AgainRepeatDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.LearningRepository
import app.pantopus.android.data.deals.dealCode
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.screens.deals.ChoiceKind
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.theme.PantopusColors
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

data class AgainUi(
    /** As the server has it. */
    val again: AgainDto? = null,
    val busy: Boolean = false,
    val problem: String? = null,
    /** Nothing can be asked about it any more. */
    val gone: Boolean = false,
) {
    override fun toString(): String = "Again"
}

/** One finished thing's question and its answer. */
@HiltViewModel
class AgainViewModel
    @Inject
    constructor(
        private val learning: LearningRepository,
        network: NetworkMonitor,
    ) : ViewModel() {
        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(AgainUi())
        val ui: StateFlow<AgainUi> = _ui.asStateFlow()

        /** The page was read again; what is being saved is newer. */
        fun show(again: AgainDto) = _ui.update { if (it.busy) it else it.copy(again = again, gone = false) }

        /** A tap on Yes or No is the answer; each reason after it is saved by itself. */
        fun answer(
            answer: String,
            reasons: List<String>,
        ) = change { again -> learning.answerAgain(again, answer, reasons) }

        fun takeBack() =
            change { again ->
                when (val result = learning.takeBackAgain(again)) {
                    is NetworkResult.Success -> NetworkResult.Success(again.copy(answer = null, repeat = null))
                    is NetworkResult.Failure -> result
                }
            }

        private fun change(send: suspend (AgainDto) -> NetworkResult<AgainDto>) {
            val again = _ui.value.again ?: return
            if (_ui.value.busy) return
            _ui.update { it.copy(busy = true, problem = null) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    when (val result = send(again)) {
                        is NetworkResult.Success -> _ui.update { it.copy(again = result.data, busy = false) }
                        is NetworkResult.Failure ->
                            _ui.update {
                                if (result.error.dealCode == NOTHING) {
                                    it.copy(busy = false, gone = true)
                                } else {
                                    it.copy(busy = false, problem = result.error.said(DealWords.UNHEARD))
                                }
                            }
                    }
                }
            }
        }

        private companion object {
            const val NOTHING = "NOTHING_TO_ANSWER"
        }
    }

/**
 * "Would you choose this again?" (66), once after something is finished. The reasons are extra, no answer means nothing, and
 * something that went wrong has a way of its own.
 */
@Composable
fun AgainCard(
    asked: AgainDto,
    onOpenLink: (String) -> Unit,
    /** What opens the sheet with these terms, and starts nothing; null: it can't be repeated here now. */
    onRepeat: (AgainRepeatDto) -> (() -> Unit)?,
    viewModel: AgainViewModel = hiltViewModel(key = "again:${asked.type}:${asked.id}"),
) {
    LaunchedEffect(asked) { viewModel.show(asked) }
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    if (ui.gone) return
    val again = ui.again ?: asked
    val waits = ui.busy || !online
    CareCard(Modifier.testTag("again")) {
        Column(modifier = Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    again.title,
                    fontSize = 17.sp,
                    lineHeight = 22.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.appText,
                    modifier = Modifier.semantics { heading() },
                )
                Text(again.about, fontSize = 15.sp, lineHeight = 21.sp, color = PantopusColors.appTextSecondary)
            }
            val said = again.answer
            DealGroup {
                again.answers.forEach { one ->
                    DealChoice(
                        one.label,
                        null,
                        chosen = said?.answer == one.answer,
                        onChoose = { viewModel.answer(one.answer, said?.reasons?.takeIf { said.answer == one.answer }.orEmpty()) },
                        modifier = Modifier.testTag("again.${one.answer}"),
                        enabled = !waits,
                    )
                }
            }
            if (said != null) AgainReasons(again, enabled = !waits) { viewModel.answer(said.answer, it) }
            ui.problem?.let { DealSaid(it, Modifier.testTag("again.problem")) }
            if (!online) DealCard(LearningWords.OFFLINE, null, tone = DealTone.Warn, live = true)
            DealNote(again.line)
            AgainWays(again, waits, onOpenLink, onRepeat, viewModel::takeBack)
        }
    }
}

@Composable
private fun AgainReasons(
    again: AgainDto,
    enabled: Boolean,
    onReasons: (List<String>) -> Unit,
) {
    val said = again.answer ?: return
    val yes = said.answer == AgainDto.YES
    val reasons = if (yes) again.reasons.yes else again.reasons.no
    if (reasons.isEmpty()) return
    DealGroup(Modifier.testTag("again.reasons")) {
        Text(
            if (yes) again.reasonsTitle.yes else again.reasonsTitle.no,
            fontSize = 15.sp,
            lineHeight = 21.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
            modifier = Modifier.padding(horizontal = 2.dp),
        )
        DealNote("You don’t have to say.")
        reasons.forEach { reason ->
            val on = reason.id in said.reasons
            DealChoice(
                reason.label,
                null,
                chosen = on,
                onChoose = { onReasons(if (on) said.reasons - reason.id else said.reasons + reason.id) },
                modifier = Modifier.testTag("again.reason.${reason.id}"),
                kind = ChoiceKind.Toggle,
                enabled = enabled,
            )
        }
    }
}

/** "Repeat this · Take my answer back · Something went wrong?" */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AgainWays(
    again: AgainDto,
    waits: Boolean,
    onOpenLink: (String) -> Unit,
    onRepeat: (AgainRepeatDto) -> (() -> Unit)?,
    onTakeBack: () -> Unit,
) = FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
    val repeat = again.repeat
    if (repeat != null) onRepeat(repeat)?.let { open -> CareTextAction(repeat.label, open, Modifier.testTag("again.repeat")) }
    if (again.answer != null) {
        CareTextAction("Take my answer back", onTakeBack, Modifier.testTag("again.takeBack"), enabled = !waits)
    }
    again.problem?.let { problem ->
        problem.link?.takeIf(DeepLinkRouter::canRoute)?.let { link ->
            CareTextAction(problem.label, { onOpenLink(link) }, Modifier.testTag("again.trouble"))
        }
    }
}
