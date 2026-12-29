@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.screens.crewday.mine

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.ui.Modifier
import app.pantopus.android.data.api.models.crewday.CrewDayFitBody
import app.pantopus.android.data.api.models.crewday.CrewDayFitDto
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayPill
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.Spacing
import java.time.YearMonth
import java.time.format.TextStyle
import java.util.Locale

/** A home's answers when it asks or joins; null is "Not sure", which is an answer too. */
internal data class CrewDayAnswers(
    val stories: Int? = null,
    val guards: Boolean? = null,
    val days: String = ANY,
    val months: List<String> = emptyList(),
) {
    fun fit() = CrewDayFitBody(stories, guards, days)

    fun monthsAsked(): List<String> = months.sorted().ifEmpty { listOf(ANY) }

    companion object {
        const val ANY = "any"

        fun of(
            fit: CrewDayFitDto?,
            months: List<String>,
        ) = CrewDayAnswers(fit?.stories, fit?.guards, fit?.days ?: ANY, months - ANY)

        val SAVER: Saver<CrewDayAnswers, List<String>> =
            Saver(
                save = { listOf(it.stories?.toString().orEmpty(), it.guards?.toString().orEmpty(), it.days) + it.months },
                restore = { kept ->
                    CrewDayAnswers(kept[0].toIntOrNull(), kept[1].toBooleanStrictOrNull(), kept[2], kept.drop(KEPT))
                },
            )
        private const val KEPT = 3
    }
}

private const val MONTHS = 6L
private val STORIES = listOf<Pair<Int?, String>>(1 to "One", 2 to "Two", 3 to "Three or more", null to "Not sure")
private val GUARDS = listOf<Pair<Boolean?, String>>(false to "No", true to "Yes", null to "Not sure")
private val DAYS = listOf("weekday" to "Weekdays", "weekend" to "Weekends", CrewDayAnswers.ANY to "Either")

/** The few questions a crew needs to say whether it can come: about the home, never which one it is. */
@Composable
internal fun CrewDayFitQuestions(
    answers: CrewDayAnswers,
    onAnswers: (CrewDayAnswers) -> Unit,
    enabled: Boolean,
    /** Gutter guards only matter for gutters. */
    gutters: Boolean,
) {
    val set: (CrewDayAnswers) -> Unit = { if (enabled) onAnswers(it) }
    Question("How many stories?", STORIES, answers.stories) { set(answers.copy(stories = it)) }
    if (gutters) Question("Gutter guards?", GUARDS, answers.guards) { set(answers.copy(guards = it)) }
    Months(answers.months) { set(answers.copy(months = it)) }
    Question("Which days?", DAYS, answers.days) { set(answers.copy(days = it)) }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun <T> Question(
    title: String,
    options: List<Pair<T, String>>,
    picked: T,
    onPick: (T) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CrewDayHeading(title, style = smallBold)
        FlowRow(
            modifier = Modifier.selectableGroup(),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            options.forEach { (value, words) -> CrewDayPill(words, picked == value, { onPick(value) }) }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Months(
    months: List<String>,
    onMonths: (List<String>) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CrewDayHeading("Which months?", style = smallBold)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            val first = remember { YearMonth.now() }
            for (month in (0 until MONTHS).map(first::plusMonths)) {
                val key = month.toString()
                val on = key in months
                CrewDayPill(
                    month.month.getDisplayName(TextStyle.FULL, Locale.US),
                    on,
                    { onMonths(if (on) months - key else months + key) },
                    multiple = true,
                )
            }
        }
        CrewDayQuiet("Leave empty for any month. We check with you again when it's close.")
    }
}
