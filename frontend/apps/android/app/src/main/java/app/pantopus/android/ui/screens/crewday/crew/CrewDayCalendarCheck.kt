@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayCalendarCheckDto
import app.pantopus.android.data.api.models.crewday.CrewDayConfirmOfferBody
import app.pantopus.android.data.api.models.crewday.CrewDayReadyGroupDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDayCrewRepository
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.screens.crewday.CrewDayBottomBar
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRefreshing
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.CrewDayStepsViewModel
import app.pantopus.android.ui.screens.crewday.loaded
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import javax.inject.Inject

/** The homes chose this crew: it looks at its calendar, then opens the day or says no. Nothing is open before that. */
@HiltViewModel
class CrewDayCalendarViewModel
    @Inject
    constructor(
        private val repository: CrewDayCrewRepository,
        kept: SavedStateHandle,
    ) : CrewDayStepsViewModel<CrewDayCalendarCheckDto>() {
        private val id: String = kept.get<String>(OFFER_ID_KEY).orEmpty()

        /** The day that opened; set right before [OPENED] is told. */
        var opened: String? = null
            private set

        override suspend fun read(): NetworkResult<CrewDayCalendarCheckDto> =
            repository.checkCalendar(id).also { if (it is NetworkResult.Success) it.data.noted() }

        private val _readGroup = MutableStateFlow<CrewDayReadyGroupDto?>(null)

        /** The group that was read: the yes and the no are for it, and for no other. */
        val readGroup: StateFlow<CrewDayReadyGroupDto?> = _readGroup.asStateFlow()

        private fun CrewDayCalendarCheckDto.noted() {
            if (_readGroup.value == null) _readGroup.value = offer.group
        }

        /** The one that stands there now was read too. */
        fun readAgain() {
            _readGroup.value = state.value.loaded?.offer?.group
            clearProblem()
        }

        /** Yes to the group that was read; [fewer]: for the homes that are left. */
        fun come(fewer: Boolean) {
            val group = _readGroup.value ?: return
            confirm(
                CrewDayConfirmOfferBody(
                    stops = group.stops,
                    totalCents = group.totalCents,
                    groupVersion = group.version,
                    guarantee = true.takeIf { fewer },
                ),
            )
        }

        fun confirm(yes: CrewDayConfirmOfferBody) =
            step(OPENED) {
                when (val day = repository.confirmOffer(id, yes)) {
                    is NetworkResult.Success -> {
                        opened = day.data
                        asShown()
                    }
                    is NetworkResult.Failure -> day
                }
            }

        fun decline(note: String) =
            step(DECLINED) {
                when (val said = repository.declineOffer(id, note.trim())) {
                    is NetworkResult.Success -> asShown()
                    is NetworkResult.Failure -> said
                }
            }

        private fun asShown() = NetworkResult.Success(state.value.loaded ?: CrewDayCalendarCheckDto())

        companion object {
            const val OFFER_ID_KEY = "offerId"
            const val OPENED = "opened"
            const val DECLINED = "declined"
        }
    }

@Composable
@Suppress("LongMethod")
fun CrewDayCalendarScreen(
    onBack: () -> Unit,
    onOpened: (dayId: String) -> Unit,
    viewModel: CrewDayCalendarViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    var discoverable by rememberSaveable { mutableStateOf(false) }
    var declining by rememberSaveable { mutableStateOf(false) }
    CrewDayRefreshing { viewModel.refresh(quiet = viewModel.state.value.loaded != null) }
    LaunchedEffect(Unit) {
        viewModel.done.collect { done ->
            val day = viewModel.opened
            if (done.key == CrewDayCalendarViewModel.OPENED && day != null) onOpened(day) else onBack()
        }
    }
    CrewDayPage("Check your calendar", onBack, state, viewModel::load, "crewDay.calendarCheck", toast, crew = true) { check ->
        val offer = check.offer
        val group = offer.group
        if (group != null) {
            GroupToAnswer(check, group, busy, problem.takeUnless { declining }, viewModel) {
                viewModel.clearProblem()
                declining = true
            }
            return@CrewDayPage
        }
        Column(modifier = Modifier.fillMaxSize()) {
            CrewDayColumn(modifier = Modifier.weight(1f)) {
                OfferState(check)
                CrewDayCard(title = "${offer.dateText}, ${offer.windowText}") {
                    if (check.jobs.isEmpty()) {
                        CrewDayQuiet("Nothing else is on your Pantopus calendar that day.")
                    } else {
                        CrewDayRows(check.jobs.map { CrewDayRowText(it.what, it.timeText) }, lined = true)
                    }
                }
                if (check.opens) {
                    CrewDayChoice(
                        discoverable,
                        { discoverable = !discoverable },
                        "Also show it to people nearby on Pantopus",
                        Modifier.testTag("crewDay.calendarCheck.found"),
                        detail = "Otherwise only the homes that asked and people with your link find it.",
                        multiple = true,
                    )
                }
                CrewDayQuiet(
                    if (offer.waitsForHomes) {
                        "Check your phone jobs too. Opening it books nobody: homes that said yes hear it now, and each one confirms the " +
                            "work and the total for itself."
                    } else {
                        "Opening it books nobody. Each home checks its own price and decides."
                    },
                )
            }
            CrewDayBottomBar {
                if (!declining) CrewDayProblem(problem)
                if (check.opens) {
                    CrewDayButton(
                        if (offer.waitsForHomes) "Open this day" else "We're free. Open the day",
                        { viewModel.confirm(CrewDayConfirmOfferBody(discoverable)) },
                        Modifier.testTag("crewDay.calendarCheck.open"),
                        busy = busy == CrewDayCalendarViewModel.OPENED,
                        enabled = busy == null || busy == CrewDayCalendarViewModel.OPENED,
                    )
                }
                if (offer.can.decline) {
                    CrewDayButton(
                        "We can't do it",
                        {
                            viewModel.clearProblem()
                            declining = true
                        },
                        Modifier.testTag("crewDay.calendarCheck.no"),
                        CrewDayButtonStyle.Secondary,
                    )
                }
            }
        }
    }
    if (declining && state.loaded != null) {
        CrewPane {
            var note by rememberSaveable { mutableStateOf("") }
            CrewDaySheet(
                "Tell them you can't?",
                { declining = false },
                "crewDay.calendarCheck.declineSheet",
                subhead = "They hear now, and other crews' offers still stand.",
            ) {
                CrewDayField("A short note (optional)", note, { note = it }, placeholder = "That day filled up.", lines = 2, max = 300)
                CrewDayProblem(problem)
                CrewDayButton(
                    "Tell them",
                    { viewModel.decline(note) },
                    Modifier.testTag("crewDay.calendarCheck.decline"),
                    busy = busy == CrewDayCalendarViewModel.DECLINED,
                )
            }
        }
    }
}
