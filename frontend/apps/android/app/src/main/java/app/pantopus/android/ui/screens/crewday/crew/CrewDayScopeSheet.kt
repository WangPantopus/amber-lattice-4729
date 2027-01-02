package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuestion
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard

/**
 * The crew finds something else than the home said: the same questions, filled in with its answers. Asking writes
 * nothing and takes nothing off; a dearer package goes on as extra work, which the household approves.
 */
@Composable
internal fun ScopeSheet(
    home: CrewDayHomeDto,
    viewModel: CrewDayHomeViewModel,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
    onExtra: () -> Unit,
) {
    val pack = home.pack ?: return
    val found by viewModel.found.collectAsStateWithLifecycle()
    // A HashMap, so what is picked is still there when the phone turns.
    var answers by rememberSaveable { mutableStateOf(HashMap(pack.answers.associate { it.key to it.value })) }
    CrewDaySheet(
        "Check what's here",
        onClose,
        "crewDay.scope",
        subhead = "Change what's different. Checking saves and charges nothing.",
        foot = {
            CrewDayProblem(problem)
            val more = (found?.moreCents ?: 0) > 0 && home.has("extra")
            if (more) CrewDayButton("Propose extra work", onExtra, Modifier.testTag("crewDay.scope.extra"))
            CrewDayButton(
                "Check",
                { viewModel.checkScope(answers) },
                Modifier.testTag("crewDay.scope.check"),
                if (more) CrewDayButtonStyle.Secondary else CrewDayButtonStyle.Primary,
                busy = working,
            )
        },
    ) {
        pack.questions.forEach { question ->
            CrewDayQuestion(question, answers, !working, "crewDay.scope.question.${question.key}") { value ->
                answers = HashMap(answers).apply { put(question.key, value) }
                viewModel.clearFound()
            }
        }
        found?.let { result ->
            val tone = if (result.same) "info" else "warn"
            CrewDayStateCard(tone, result.label ?: "About this home", result.text, Modifier.testTag("crewDay.scope.result"))
            result.reasons.orEmpty().forEach { CrewDayQuiet(it) }
        }
    }
}
