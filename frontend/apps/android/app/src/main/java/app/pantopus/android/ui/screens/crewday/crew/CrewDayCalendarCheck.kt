@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.selection.selectableGroup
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
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewDayCalendarCheckDto
import app.pantopus.android.data.api.models.crewday.CrewDayConfirmOfferBody
import app.pantopus.android.data.api.models.crewday.CrewDayMyOfferDto
import app.pantopus.android.data.api.models.crewday.CrewDayReadyGroupDto
import app.pantopus.android.data.api.models.crewday.CrewTeamDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDayCrewRepository
import app.pantopus.android.data.crewday.CrewTeamsRepository
import app.pantopus.android.data.crewday.crewDayCode
import app.pantopus.android.data.crewday.crewDayMessage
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
import app.pantopus.android.ui.screens.crewday.CrewDayWhenClosed
import app.pantopus.android.ui.screens.crewday.loaded
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** The homes chose this crew: it looks at its calendar, then opens the day or says no. Nothing is open before that. */
@HiltViewModel
class CrewDayCalendarViewModel
    @Inject
    constructor(
        private val repository: CrewDayCrewRepository,
        private val crews: CrewTeamsRepository,
        private val kept: SavedStateHandle,
    ) : CrewDayStepsViewModel<CrewDayCalendarCheckDto>() {
        internal val calendarReview = CrewCalendarReview { state.value.loaded != null }

        private val id: String = kept.get<String>(OFFER_ID_KEY).orEmpty()
        private val businessId: String = kept.get<String>(CrewDaysTabViewModel.BUSINESS_ID_KEY).orEmpty()

        private val _teams = MutableStateFlow<List<CrewTeamDto>>(emptyList())

        /** Where there is more than one team: who could go. */
        val teams: StateFlow<List<CrewTeamDto>> = _teams.asStateFlow()

        /** Another team than the offer named; null until picked. */
        val picked: StateFlow<String?> = kept.getStateFlow(PICKED_KEY, null)

        private var askedForTeams = false
        private var askingForTeams: Job? = null

        fun pick(teamId: String) {
            kept[PICKED_KEY] = teamId
        }

        private fun lookForTeams() {
            if (askedForTeams) return
            askedForTeams = true
            askingForTeams =
                viewModelScope.launch {
                    when (val result = crews.teams(businessId)) {
                        is NetworkResult.Success -> _teams.value = result.data.takeIf { it.on && it.teams.size > 1 }?.teams.orEmpty()
                        // Refused (a 404 from an older server): no teams here. No answer: asked again.
                        is NetworkResult.Failure -> askedForTeams = result.error.code in REFUSALS
                    }
                }
        }

        /** The day that opened; set right before [OPENED] is told. */
        var opened: String? = null
            private set

        /** The offer itself is gone, or isn't this person's to answer. A team that is missing closes nothing. */
        override val leavesWhenClosed: Boolean get() = true

        override fun hasLeft() {
            askingForTeams?.cancel()
            askedForTeams = false
            _teams.value = emptyList()
            kept[PICKED_KEY] = null
            _heard.value = null
            calendarReview.drop()
            clearProblem()
        }

        override suspend fun read(): NetworkResult<CrewDayCalendarCheckDto> {
            lookForTeams()
            return repository.checkCalendar(id).also { if (it is NetworkResult.Success) it.data.noted() }
        }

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
            val yes =
                CrewDayConfirmOfferBody(
                    stops = group.stops,
                    totalCents = group.totalCents,
                    version = group.version,
                    guarantee = true.takeIf { fewer },
                )
            open { repository.confirmOffer(id, yes.copy(calendarChecked = it)) }
        }

        private val _heard = MutableStateFlow<String?>(null)

        /** The yes was heard, but nobody at Pantopus is on duty that day yet: the server's words for it. */
        val heard: StateFlow<String?> = _heard.asStateFlow()

        fun confirm(discoverable: Boolean) {
            val other = picked.value.takeIf { it != state.value.loaded?.offer?.teamId }
            open { repository.confirmOffer(id, CrewDayConfirmOfferBody(discoverable, other, it)) }
        }

        /** [yes] gets what the crew said to the question about its own calendar. */
        private fun open(yes: suspend (calendarChecked: Boolean?) -> NetworkResult<String>) {
            if (busy.value != null) return
            working(OPENED)
            clearProblem()
            _heard.value = null
            viewModelScope.launch {
                val day = calendarReview.submit(send = yes)
                working(null)
                when (day) {
                    is NetworkResult.Success -> {
                        opened = day.data
                        finish(OPENED)
                    }
                    is NetworkResult.Failure ->
                        if (day.error.crewDayCode == NEEDS_DUTY) {
                            _heard.value = day.error.crewDayMessage
                            refresh()
                        } else {
                            refused(day.error)
                        }
                }
            }
        }

        fun decline(note: String) =
            step(DECLINED) {
                when (val said = repository.declineOffer(id, note.trim())) {
                    is NetworkResult.Success -> asShown()
                    is NetworkResult.Failure -> said
                }
            }

        fun withdraw() =
            step(WITHDRAWN) {
                when (val back = repository.withdrawOffer(id)) {
                    is NetworkResult.Success -> asShown()
                    is NetworkResult.Failure -> back
                }
            }

        private fun asShown() = NetworkResult.Success(state.value.loaded ?: CrewDayCalendarCheckDto())

        companion object {
            private const val PICKED_KEY = "crewDay.calendar.team"
            const val OFFER_ID_KEY = "offerId"
            const val OPENED = "opened"
            const val DECLINED = "declined"
            const val WITHDRAWN = "withdrawn"
            private const val NEEDS_DUTY = "NEEDS_DUTY"
        }
    }

@Composable
@Suppress("LongMethod")
fun CrewDayCalendarScreen(
    onBack: () -> Unit,
    onOpened: (dayId: String) -> Unit,
    viewModel: CrewDayCalendarViewModel = hiltViewModel(),
) {
    CrewCalendarPrompt(viewModel.calendarReview)
    val state by viewModel.state.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    val heard by viewModel.heard.collectAsStateWithLifecycle()
    val teams by viewModel.teams.collectAsStateWithLifecycle()
    val picked by viewModel.picked.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    var discoverable by rememberSaveable { mutableStateOf(false) }
    var declining by rememberSaveable { mutableStateOf(false) }
    var withdrawing by rememberSaveable { mutableStateOf(false) }
    CrewDayWhenClosed(state) {
        declining = false
        withdrawing = false
        discoverable = false
    }
    CrewDayRefreshing { viewModel.refresh(quiet = viewModel.state.value.loaded != null) }
    LaunchedEffect(Unit) {
        viewModel.done.collect { done ->
            val day = viewModel.opened
            if (done.key == CrewDayCalendarViewModel.OPENED && day != null) onOpened(day) else onBack()
        }
    }
    val title = if (state.loaded?.offer?.waitsForHomes == true) "Your offer" else "Check your calendar"
    CrewDayPage(title, onBack, state, viewModel::load, "crewDay.calendarCheck", toast, crew = true) { check ->
        val offer = check.offer
        // Another team's time may be free where the offer's isn't: the server has the last word.
        val other = picked?.takeIf { it != offer.teamId }
        val group = offer.group
        if (group != null) {
            GroupToAnswer(check, group, busy, problem.takeUnless { declining }, heard, viewModel) {
                viewModel.clearProblem()
                declining = true
            }
            return@CrewDayPage
        }
        Column(modifier = Modifier.fillMaxSize()) {
            CrewDayColumn(modifier = Modifier.weight(1f)) {
                OfferState(check)
                WhichTeam(teams, offer, other, viewModel::pick)
                CrewDayCard(title = "${offer.dateText}, ${offer.windowText}") {
                    if (check.jobs.isEmpty()) {
                        CrewDayQuiet("Nothing else is on your Pantopus calendar that day.")
                    } else {
                        CrewDayRows(check.jobs.map { CrewDayRowText(it.what, it.timeText) }, lined = true)
                    }
                    // What the server says of that calendar; where the day can't be opened the reason stands above.
                    if (offer.waitsForHomes && check.opens) check.text?.let { CrewDayQuiet(it) }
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
                CrewDayQuiet(offer.whatOpeningDoes())
            }
            // A sheet closes with an offer that ended: then its refusal is said here.
            val covered = declining || (withdrawing && offer.waitsForHomes)
            CrewDayBottomBar {
                CalendarFoot(
                    // With another team picked, the button shows: the server checks that team's time.
                    if (other == null) check else check.copy(canConfirm = true),
                    busy,
                    problem.takeUnless { covered },
                    heard,
                    onConfirm = { viewModel.confirm(discoverable) },
                    onWithdraw = {
                        viewModel.clearProblem()
                        withdrawing = true
                    },
                    onDecline = {
                        viewModel.clearProblem()
                        declining = true
                    },
                )
            }
        }
    }
    if (withdrawing && state.loaded?.offer?.waitsForHomes == true) {
        WithdrawSheet(busy == CrewDayCalendarViewModel.WITHDRAWN, problem, { withdrawing = false }, viewModel::withdraw)
    }
    if (declining && state.loaded != null) {
        DeclineSheet(busy == CrewDayCalendarViewModel.DECLINED, problem, { declining = false }, viewModel::decline)
    }
}

/** What can be said to the offer now. */
@Composable
private fun CalendarFoot(
    check: CrewDayCalendarCheckDto,
    busy: String?,
    problem: String?,
    heard: String?,
    onConfirm: () -> Unit,
    onWithdraw: () -> Unit,
    onDecline: () -> Unit,
) {
    val offer = check.offer
    CrewDayProblem(problem)
    DutyNotice(heard)
    if (check.opens) {
        CrewDayButton(
            if (offer.waitsForHomes) "Open this day" else "We're free. Open the day",
            onConfirm,
            Modifier.testTag("crewDay.calendarCheck.open"),
            if (offer.waitsForHomes && !offer.enough) CrewDayButtonStyle.Secondary else CrewDayButtonStyle.Primary,
            busy = busy == CrewDayCalendarViewModel.OPENED,
            enabled = busy == null || busy == CrewDayCalendarViewModel.OPENED,
        )
    }
    if (offer.waitsForHomes && offer.can.withdraw) {
        CrewDayButton("Take it back", onWithdraw, Modifier.testTag("crewDay.calendarCheck.withdraw"), CrewDayButtonStyle.Quiet)
    }
    if (offer.can.decline) {
        CrewDayButton("We can't do it", onDecline, Modifier.testTag("crewDay.calendarCheck.no"), CrewDayButtonStyle.Secondary)
    }
}

@Composable
private fun WhichTeam(
    teams: List<CrewTeamDto>,
    offer: CrewDayMyOfferDto,
    other: String?,
    onPick: (teamId: String) -> Unit,
) {
    if (teams.isEmpty() || (offer.status != "chosen" && !offer.waitsForHomes)) return
    CrewDayCard(title = "Which team goes", modifier = Modifier.testTag("crewDay.calendarCheck.team")) {
        Column(modifier = Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            teams.forEach { team -> CrewDayChoice((other ?: offer.teamId) == team.id, { onPick(team.id) }, team.name) }
        }
        teams.firstOrNull { it.id == other }?.let { CrewDayQuiet("We check ${it.name}'s time when you open the day.") }
    }
}

@Composable
private fun DeclineSheet(
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
    onDecline: (note: String) -> Unit,
) = CrewPane {
    var note by rememberSaveable { mutableStateOf("") }
    CrewDaySheet(
        "Tell them you can't?",
        onClose,
        "crewDay.calendarCheck.declineSheet",
        subhead = "They hear now, and other crews' offers still stand.",
    ) {
        CrewDayField("A short note (optional)", note, { note = it }, placeholder = "That day filled up.", lines = 2, max = 300)
        CrewDayProblem(problem)
        CrewDayButton("Tell them", { onDecline(note) }, Modifier.testTag("crewDay.calendarCheck.decline"), busy = working)
    }
}

/** Asked first: beside "Open this day" a slip would cost every yes it has. */
@Composable
internal fun WithdrawSheet(
    working: Boolean,
    problem: String?,
    onKeep: () -> Unit,
    onWithdraw: () -> Unit,
) = CrewPane {
    CrewDaySheet(
        "Take this offer back?",
        onKeep,
        "crewDay.calendarCheck.withdrawSheet",
        subhead = "The homes stop seeing it. You can send another one while the street is still looking.",
    ) {
        CrewDayProblem(problem)
        CrewDayButton("Take it back", onWithdraw, Modifier.testTag("crewDay.calendarCheck.withdrawSheet.button"), busy = working)
        CrewDayButton("Keep it", onKeep, style = CrewDayButtonStyle.Secondary)
    }
}
