package app.pantopus.android.ui.screens.crewday

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.crewday.CrewDayAnswerDto
import app.pantopus.android.data.api.models.crewday.CrewDayHomeQuestionDto
import app.pantopus.android.data.api.models.crewday.CrewDayQuestionsDto
import app.pantopus.android.ui.theme.Spacing

/** The crew's questions about the home, one after the other. The server says what the answers come to. */
@Composable
internal fun CrewDayHomeQuestions(
    form: CrewDayHomeDetails,
    ui: CrewDayHomeDetailsUi,
    questions: CrewDayQuestionsDto,
    enabled: Boolean,
) {
    CrewDayHeading("About your home", style = smallBold)
    CrewDayQuiet(questions.text)
    if (ui.pointed == CrewDayMissing.Option) CrewDayProblem("Answer the questions about your home. \"Not sure\" is fine.")
    val answers = ui.draft.answers
    // Up to the first one still open; after a "no" nothing more is asked.
    val next = questions.questions.indexOfFirst { it.key !in answers }
    val shown =
        when {
            next < 0 -> questions.questions
            ui.cant -> questions.questions.take(next)
            else -> questions.questions.take(next + 1)
        }
    shown.forEach { question ->
        CrewDayQuestion(question, answers, enabled, "crewDay.details.question.${question.key}") { value ->
            form.change { it.copy(answers = it.answers + (question.key to value)) }
        }
    }
    val fit = ui.answer?.fit
    if (ui.cant) CrewDayStateCard("warn", "This crew can't do it at your home", fit?.reasons.orEmpty().joinToString(" "))
}

/** One of the server's questions, with "Not sure" under it: the home answers it, and the crew checks it at the door. */
@Composable
internal fun CrewDayQuestion(
    question: CrewDayHomeQuestionDto,
    answers: Map<String, Any?>,
    enabled: Boolean,
    tag: String,
    onPick: (Any?) -> Unit,
) {
    Column(
        modifier = Modifier.selectableGroup().testTag(tag),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        CrewDayHeading(question.ask, style = smallBold)
        (question.options + CrewDayAnswerDto(null, "Not sure")).forEach { option ->
            CrewDayChoice(
                checked = question.key in answers && sameAnswer(answers[question.key], option.value),
                onPick = { onPick(option.value) },
                title = option.label,
                enabled = enabled,
            )
        }
    }
}

/** A number read back from the phone's own store is a whole one, the server's is not. */
private fun sameAnswer(
    said: Any?,
    option: Any?,
): Boolean = if (said is Number && option is Number) said.toDouble() == option.toDouble() else said == option
