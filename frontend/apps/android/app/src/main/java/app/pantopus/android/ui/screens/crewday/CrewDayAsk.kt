package app.pantopus.android.ui.screens.crewday

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.ai.AIScreenContext
import app.pantopus.android.data.crewday.CrewDaysRepository
import app.pantopus.android.data.ideas.AskWords
import app.pantopus.android.ui.theme.PantopusIcon
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Opens Ask Pantopus on what the context names, with the words that were handed over in its box. */
typealias AskPantopus = (AIScreenContext) -> Unit

internal const val ABOUT_THIS_DAY = "Ask about this Crew Day"

/** What Ask can read: one day, or the offers of one street. Nothing but its id goes along. */
internal enum class CrewDayAskSurface(
    val key: String,
    val label: String,
) {
    Day("crew_day", "A Crew Day"),
    Offers("crew_day_request", "Crew Day offers"),
}

@HiltViewModel
class CrewDayAskViewModel
    @Inject
    constructor(
        private val repository: CrewDaysRepository,
        private val words: AskWords,
    ) : ViewModel() {
        private val _knows = MutableStateFlow(false)

        /** The server's Ask can read Crew Days. An older one, or no answer, is a no: then only the line is missing. */
        val knows: StateFlow<Boolean> = _knows.asStateFlow()

        fun look() {
            viewModelScope.launch { _knows.value = repository.askReadsCrewDays() }
        }

        /** In memory, never in an address: the question stands in the box until the person sends it. */
        fun hand(question: String) = words.hand(question)
    }

/**
 * One quiet line that opens Ask Pantopus about this day, or about the offers of this street, with a [question] in our own
 * words. It isn't sent, and nothing a crew or a home typed goes along. [onAsk] null: no way to Ask from here.
 */
@Composable
internal fun CrewDayAskLine(
    surface: CrewDayAskSurface,
    id: String,
    label: String,
    question: String,
    onAsk: AskPantopus?,
    viewModel: CrewDayAskViewModel = hiltViewModel(),
) {
    if (onAsk == null || id.isBlank()) return
    LaunchedEffect(Unit) { viewModel.look() }
    val knows by viewModel.knows.collectAsStateWithLifecycle()
    if (!knows) return
    CrewDayButton(
        label,
        {
            viewModel.hand(question)
            onAsk(AIScreenContext(surface = surface.key, id = id, label = surface.label))
        },
        Modifier.testTag("crewDay.askPantopus"),
        CrewDayButtonStyle.Quiet,
        PantopusIcon.Sparkles,
    )
}
