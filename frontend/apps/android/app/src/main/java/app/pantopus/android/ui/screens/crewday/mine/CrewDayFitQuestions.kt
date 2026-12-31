@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.screens.crewday.mine

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.ui.Modifier
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewDayQuestionDto
import app.pantopus.android.data.api.models.crewday.CrewDayQuestionOptionDto
import app.pantopus.android.data.crewday.CrewDaysRepository
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayPill
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.YearMonth
import java.time.format.TextStyle
import java.util.Locale
import javax.inject.Inject

/**
 * A home's answers when it asks or joins. [said]: by the question's key; null is "Not sure", which is an answer too, and a
 * question nobody answered isn't there.
 */
data class CrewDayAnswers(
    val said: Map<String, Any?> = emptyMap(),
    val days: String = ANY,
    val months: List<String> = emptyList(),
) {
    fun fit(): Map<String, Any?> = said + (DAYS_KEY to days)

    fun monthsAsked(): List<String> = months.sorted().ifEmpty { listOf(ANY) }

    /** For another kind of work or another home: what was said held for the first one only. */
    fun askedAnew() = copy(said = emptyMap())

    companion object {
        const val ANY = "any"
        private const val DAYS_KEY = "days"

        fun of(
            fit: Map<String, Any?>?,
            months: List<String>,
        ) = CrewDayAnswers(
            said = fit.orEmpty().minus(DAYS_KEY).mapValues { it.value.answer() },
            days = fit?.get(DAYS_KEY) as? String ?: ANY,
            months = months - ANY,
        )

        /** Kept as JSON: an answer is a word, a number or true/false. */
        val SAVER: Saver<CrewDayAnswers, List<String>> =
            Saver(
                save = { now ->
                    val said = JSONObject().also { json -> now.said.forEach { (key, value) -> json.put(key, value ?: JSONObject.NULL) } }
                    listOf(said.toString(), now.days) + now.months
                },
                restore = { kept ->
                    val json = JSONObject(kept[0])
                    val said = mutableMapOf<String, Any?>()
                    for (name in json.keys()) {
                        val key = name.toString()
                        said[key] = if (json.isNull(key)) null else json.get(key)
                    }
                    CrewDayAnswers(said, kept[1], kept.drop(2))
                },
            )
    }
}

/** A whole number is read from the server as 2.0; it goes back as 2, and is the same answer. */
private fun Any?.answer(): Any? = (this as? Double)?.takeIf { it % 1 == 0.0 }?.toInt() ?: this

/** What each kind of work asks, read once for a page. */
@HiltViewModel
class CrewDayQuestionsViewModel
    @Inject
    constructor(
        private val repository: CrewDaysRepository,
    ) : ViewModel() {
        private val _asked = MutableStateFlow<((String) -> List<CrewDayQuestionDto>)?>(null)

        /** The questions for a service; null until they were read. */
        val asked: StateFlow<((String) -> List<CrewDayQuestionDto>)?> = _asked.asStateFlow()

        init {
            viewModelScope.launch {
                val read = repository.questions()
                _asked.value = { service -> if (read != null) read[service].orEmpty() else before(service) }
            }
        }

        /** What was asked before the server had its questions; it still takes these answers. */
        private fun before(service: String) = if (service == "gutter_cleaning") listOf(STORIES, GUARDS) else listOf(STORIES)
    }

private val STORIES = question("stories", "How many stories?", 1 to "One", 2 to "Two", 3 to "Three or more")
private val GUARDS = question("guards", "Gutter guards?", false to "No", true to "Yes")

private fun question(
    key: String,
    ask: String,
    vararg options: Pair<Any, String>,
) = CrewDayQuestionDto(key, ask, options.map { (value, label) -> CrewDayQuestionOptionDto(value, label) })

private const val MONTHS = 6L
private val DAYS = listOf("weekday" to "Weekdays", "weekend" to "Weekends", CrewDayAnswers.ANY to "Either")

/** The few questions a crew needs to say whether it can come: about the home, never which one it is. None has to be answered. */
@Composable
internal fun CrewDayFitQuestions(
    service: String,
    answers: CrewDayAnswers,
    onAnswers: (CrewDayAnswers) -> Unit,
    enabled: Boolean,
    questions: CrewDayQuestionsViewModel = hiltViewModel(),
) {
    val set: (CrewDayAnswers) -> Unit = { if (enabled) onAnswers(it) }
    val read by questions.asked.collectAsStateWithLifecycle()
    val asked = read?.invoke(service).orEmpty()
    if (asked.isNotEmpty()) CrewDayQuiet("Answer what you know, and skip the rest.")
    for (one in asked) {
        val options = one.options.map { it.value.answer() to it.label } + (null to "Not sure")
        Question(one.ask, options, { one.key in answers.said && answers.said[one.key] == it }) { value ->
            set(answers.copy(said = answers.said + (one.key to value)))
        }
    }
    Months(answers.months) { set(answers.copy(months = it)) }
    Question("Which days?", DAYS, { it == answers.days }) { set(answers.copy(days = it)) }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun <T> Question(
    title: String,
    options: List<Pair<T, String>>,
    picked: (T) -> Boolean,
    onPick: (T) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CrewDayHeading(title, style = smallBold)
        FlowRow(
            modifier = Modifier.selectableGroup(),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            options.forEach { (value, words) -> CrewDayPill(words, picked(value), { onPick(value) }) }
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
