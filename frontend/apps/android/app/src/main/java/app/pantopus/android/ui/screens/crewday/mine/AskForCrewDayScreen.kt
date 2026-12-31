package app.pantopus.android.ui.screens.crewday.mine

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.data.crewday.CrewDayAskBody
import app.pantopus.android.data.crewday.CrewDaysRepository
import app.pantopus.android.data.crewday.crewDayMessage
import app.pantopus.android.data.homes.HomesRepository
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayOwnHome
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayUiState
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class AskForCrewDayUi(
    val sending: Boolean = false,
    val problem: String? = null,
)

/** "Ask for a day": of one crew, or of any. The crew sees the street and the note, never who asked or from which house. */
@HiltViewModel
class AskForCrewDayViewModel
    @Inject
    constructor(
        private val repository: CrewDaysRepository,
        private val homes: HomesRepository,
        private val businesses: BusinessesRepository,
        kept: SavedStateHandle,
    ) : ViewModel() {
        private val crewId: String? = kept.get<String>(CREW_ID_KEY)?.takeIf { it.isNotBlank() }

        private val _asked = MutableStateFlow(kept.get<String>(CREW_NAME_KEY)?.takeIf { it.isNotBlank() } ?: unnamed())

        /** Who is asked: the crew's name, which a link doesn't carry, or any local crew. */
        val asked: StateFlow<String> = _asked.asStateFlow()

        init {
            if (crewId != null && asked.value == unnamed()) {
                viewModelScope.launch {
                    val named = (businesses.business(crewId) as? NetworkResult.Success)?.data?.business?.name
                    if (!named.isNullOrBlank()) _asked.value = named
                }
            }
        }

        /** Asked of any local crew, not of one by name. */
        val isOpen: Boolean = crewId == null

        private fun unnamed() = if (crewId == null) "a local crew" else "this crew"

        private val _state = MutableStateFlow<CrewDayUiState<List<CrewDayOwnHome>>>(CrewDayUiState.Loading)

        /** The person's homes: a request is about a street of theirs. */
        val state: StateFlow<CrewDayUiState<List<CrewDayOwnHome>>> = _state.asStateFlow()

        private val _ui = MutableStateFlow(AskForCrewDayUi())
        val ui: StateFlow<AskForCrewDayUi> = _ui.asStateFlow()

        private val _sent = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
        val sent: SharedFlow<Unit> = _sent.asSharedFlow()

        fun load() {
            viewModelScope.launch {
                when (val result = homes.myHomes()) {
                    is NetworkResult.Success ->
                        _state.value =
                            CrewDayUiState.Loaded(
                                result.data.homes
                                    .sortedByDescending { it.isDefault == true }
                                    .mapNotNull { home -> home.address?.takeIf(String::isNotBlank)?.let { CrewDayOwnHome(home.id, it) } },
                            )
                    is NetworkResult.Failure ->
                        if (_state.value !is CrewDayUiState.Loaded) _state.value = CrewDayUiState.Error(result.error)
                }
            }
        }

        fun send(
            service: String,
            homeId: String,
            answers: CrewDayAnswers,
            neighbors: Boolean,
            note: String,
        ) {
            if (_ui.value.sending) return
            _ui.value = AskForCrewDayUi(sending = true)
            viewModelScope.launch {
                val body =
                    CrewDayAskBody(
                        service,
                        crewId,
                        homeId,
                        answers.monthsAsked(),
                        note.trim().ifEmpty { null },
                        neighbors,
                        answers.fit(),
                    )
                when (val result = repository.askForDay(body)) {
                    is NetworkResult.Success -> _sent.emit(Unit)
                    is NetworkResult.Failure -> _ui.update { it.copy(problem = result.error.crewDayMessage) }
                }
                _ui.update { it.copy(sending = false) }
            }
        }

        companion object {
            const val CREW_ID_KEY = "crew"
            const val CREW_NAME_KEY = "crewName"
        }
    }

private val SERVICES =
    listOf(
        "gutter_cleaning" to "Gutter cleaning",
        "leaf_cleanup" to "Leaf cleanup",
        "roof_moss" to "Roof moss",
        "window_washing" to "Window washing",
        "pressure_washing" to "Pressure washing",
        "holiday_lights" to "Holiday lights",
        OTHER to "Something else",
    )

private const val OTHER = "other"

private val MORE = mapOf("add_ons" to "Extras were booked too", "extra_work" to "Extra work was approved")
private const val MORE_UNKNOWN = "More agreed. Open this stop with a signal to read it."

/** What was agreed beyond the kind of work, in the app's words; one sentence for whatever it doesn't know. */
internal fun crewDayMore(keys: List<String>): List<String> = keys.map { MORE[it] ?: MORE_UNKNOWN }.distinct()

/** The app's own words for a kind of work, by Pantopus's key; null for "something else" and for one this app doesn't know. */
internal fun crewDayWork(service: String?): String? = SERVICES.firstOrNull { it.first == service && service != OTHER }?.second

private const val ANY_CREW_WORDS = " Local crews that do this work hear about your street and can send you offers to compare."

@Composable
fun AskForCrewDayScreen(
    onBack: () -> Unit,
    onSent: () -> Unit,
    onAddHome: () -> Unit,
    viewModel: AskForCrewDayViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val asked by viewModel.asked.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    LifecycleResumeEffect(Unit) {
        viewModel.load()
        onPauseOrDispose { }
    }
    LaunchedEffect(Unit) { viewModel.sent.collect { onSent() } }
    CrewDayPage(
        title = "Ask for a day",
        onBack = onBack,
        state = state,
        onRetry = viewModel::load,
        tag = "crewDays.askPage",
        toast = toast,
    ) { homes ->
        CrewDayColumn {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                CrewDayHeading("Ask $asked for a day", style = PantopusTextStyle.h2)
                CrewDayQuiet(
                    "One crew does several homes on one trip. If they say yes, you get an invitation to share. You don't chase replies " +
                        "or collect money, and nothing is booked until you accept a price." +
                        if (viewModel.isOpen) ANY_CREW_WORDS else "",
                )
            }
            if (homes.isEmpty()) {
                CrewDayCard {
                    Text(
                        "Add your home first, so the crew knows which street.",
                        style = PantopusTextStyle.body,
                        color = PantopusColors.appTextStrong,
                    )
                    CrewDayButton("Add my home", onAddHome)
                }
            } else {
                AskForm(homes, viewModel)
            }
        }
    }
}

@Composable
private fun AskForm(
    homes: List<CrewDayOwnHome>,
    viewModel: AskForCrewDayViewModel,
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    var service by rememberSaveable { mutableStateOf(SERVICES.first().first) }
    var homeId by rememberSaveable { mutableStateOf(homes.first().id) }
    var answers by rememberSaveable(stateSaver = CrewDayAnswers.SAVER) { mutableStateOf(CrewDayAnswers()) }
    var neighbors by rememberSaveable { mutableStateOf(false) }
    var note by rememberSaveable { mutableStateOf("") }
    Column(modifier = Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CrewDayHeading("What kind of work?", style = smallBold)
        SERVICES.forEach { (key, label) ->
            val pick = {
                if (key != service) answers = answers.askedAnew()
                service = key
            }
            CrewDayChoice(service == key, pick, label, enabled = !ui.sending)
        }
    }
    if (homes.size > 1) {
        Column(modifier = Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            CrewDayHeading("Which street?", style = smallBold)
            homes.forEach { home ->
                val pick = {
                    if (home.id != homeId) answers = answers.askedAnew()
                    homeId = home.id
                }
                CrewDayChoice(homeId == home.id, pick, home.line, enabled = !ui.sending)
            }
        }
    }
    CrewDayFitQuestions(service, answers, { answers = it }, enabled = !ui.sending)
    CrewDayField(
        // "Something else" says nothing by itself: the right crews hear by these words.
        label = if (service == "other") "What work do you need?" else "Anything they should know? (optional)",
        value = note,
        onValue = { note = it },
        hint = "They see your street and this note, not your name or house.",
        lines = 3,
        enabled = !ui.sending,
        testTag = "crewDays.ask.note",
    )
    CrewDayChoice(
        neighbors,
        { neighbors = !neighbors },
        "Let neighbors see that a home nearby is interested",
        Modifier.testTag("crewDays.ask.neighbors"),
        detail = "Never your name, address or number.",
        multiple = true,
        enabled = !ui.sending,
    )
    CrewDayProblem(ui.problem)
    CrewDayQuiet("No card, no booking, no fee.")
    CrewDayButton(
        "Ask for a day",
        { viewModel.send(service, homeId, answers, neighbors, note) },
        Modifier.testTag("crewDays.ask.send"),
        busy = ui.sending,
    )
}
