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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewDayCalendarCheckDto
import app.pantopus.android.data.api.models.crewday.CrewDayListDto
import app.pantopus.android.data.api.models.crewday.CrewDayMyOfferDto
import app.pantopus.android.data.api.models.crewday.CrewDayRequestDto
import app.pantopus.android.data.api.models.crewday.CrewDayServiceDto
import app.pantopus.android.data.api.models.crewday.CrewTeamDto
import app.pantopus.android.data.api.models.crewday.CrewTeamsDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDayCrewRepository
import app.pantopus.android.data.crewday.CrewDayReports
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
import app.pantopus.android.ui.screens.crewday.loaded
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Private offer and assignment as read together. No choice is carried to a different revision. */
data class CrewDayOfferPage(
    val check: CrewDayCalendarCheckDto,
    val roster: CrewTeamsDto,
    val request: CrewDayRequestDto?,
    val service: CrewDayServiceDto?,
    val holdText: String?,
    // Structural equality alone cannot distinguish omitted terms from explicit empty objects or lists.
    val protectedTrip: Boolean = check.offer.hasTripConditions,
) {
    val offer get() = check.offer

    val teams get() = roster.teams.takeIf { roster.on }.orEmpty()
    val choosesTeam get() = offer.group == null && (teams.size > 1 || offer.teamId != null)
    val mayWithdraw get() = offer.waitsForHomes && offer.can.withdraw

    fun canOpen(picked: String?): Boolean {
        val team = picked ?: offer.teamId
        val assigned = if (team == null) teams.size < 2 else teams.any { it.id == team }
        return check.opens && assigned && (picked == null || offer.group == null)
    }
}

/** Several pooled requests may share one street. Only the nested offer identifies its own request. */
private fun CrewDayRequestDto.offersWithId(id: String) = (listOfNotNull(myOffer) + myOffers.orEmpty()).filter { it.id == id }

internal fun CrewDayListDto.listsOffer(
    id: String,
    requestId: String,
    allowArchived: Boolean = false,
): Boolean {
    val listed = requests.flatMap { it.offersWithId(id) }
    val matches = listed.all { it.requestId == requestId } && (allowArchived || listed.isNotEmpty())
    return canEdit && requestId.isNotBlank() && id.isNotBlank() && matches
}

/** The same offer can occur both as the primary offer and inside a pooled street. */
internal fun CrewDayListDto.withdrawal(id: String): List<CrewDayRequestDto>? {
    val streets = requests.filter { it.offersWithId(id).isNotEmpty() }
    val offers = streets.flatMap { it.offersWithId(id) }
    val request = offers.firstOrNull()?.requestId ?: return null
    if (!listsOffer(id, request)) return null
    return streets.takeIf { offers.all { it.can.withdraw && it.status == "pending" } }
}

private fun CrewDayCalendarCheckDto.forEditor(
    business: String,
    id: String,
    list: CrewDayListDto,
): Boolean {
    if (business.isBlank() || offer.id != id || !offer.hasPermissions) return false
    if (namesBusiness && businessUserId != business) return false
    return list.listsOffer(id, offer.requestId.orEmpty(), allowArchived = namesBusiness)
}

private const val CHANGED_OFFER = 409

internal fun offerChanged() =
    NetworkResult.Failure(NetworkError.ClientError(CHANGED_OFFER, "The offer changed. Check it again before answering."))

/** The homes chose this crew: it looks at its calendar, then opens the day or says no. Nothing is open before that. */
@HiltViewModel
class CrewDayCalendarViewModel
    @Inject
    constructor(
        private val repository: CrewDayCrewRepository,
        private val crews: CrewTeamsRepository,
        private val reports: CrewDayReports,
        kept: SavedStateHandle,
    ) : CrewDayStepsViewModel<CrewDayOfferPage>() {
        internal val calendarReview = CrewCalendarReview()
        private val reader = reports.beforeReading()
        private val id: String = kept.get<String>(OFFER_ID_KEY).orEmpty()
        private val businessId: String = kept.get<String>(CrewDaysTabViewModel.BUSINESS_ID_KEY).orEmpty()

        /** The day that opened; set right before [OPENED] is told. */
        var opened: String? = null
            private set

        private fun current(): Boolean {
            val now = reports.beforeReading()
            val signedIn = now.account != null && reader.account == now.account && reader.session == now.session
            if (!accessLost && signedIn) return true
            denied(NetworkError.Forbidden)
            return false
        }

        private fun denied(error: NetworkError): NetworkResult.Failure {
            if (closeIfDenied(error)) {
                opened = null
                _heard.value = null
                calendarReview.leave()
            }
            return NetworkResult.Failure(error)
        }

        override suspend fun read(): NetworkResult<CrewDayOfferPage> {
            if (!current()) return NetworkResult.Failure(NetworkError.Forbidden)
            return when (val list = repository.list(businessId)) {
                is NetworkResult.Failure -> denied(list.error)
                is NetworkResult.Success ->
                    if (current() && list.data.canEdit) calendar(list.data) else denied(NetworkError.Forbidden)
            }
        }

        private suspend fun calendar(crew: CrewDayListDto): NetworkResult<CrewDayOfferPage> {
            val reply = repository.checkCalendar(id)
            if (reply is NetworkResult.Failure) return denied(reply.error)
            val check = (reply as NetworkResult.Success).data
            if (!current() || !check.forEditor(businessId, id, crew)) return denied(NetworkError.Forbidden)
            val request = crew.requests.firstOrNull { it.offersWithId(id).isNotEmpty() }
            val service = crew.services.firstOrNull { it.key == request?.service }
            val holdText =
                when (check.offer.commitment) {
                    "guaranteed" -> crew.holdTexts?.guaranteed
                    "conditional" -> crew.holdTexts?.conditional
                    else -> null
                }
            val roster = crews.teams(businessId)
            if (!current()) return NetworkResult.Failure(NetworkError.Forbidden)
            return when {
                roster is NetworkResult.Success -> NetworkResult.Success(CrewDayOfferPage(check, roster.data, request, service, holdText))
                roster is NetworkResult.Failure && roster.error == NetworkError.NotFound ->
                    NetworkResult.Success(CrewDayOfferPage(check, CrewTeamsDto(), request, service, holdText))
                else -> denied((roster as NetworkResult.Failure).error)
            }
        }

        /** Run before every answer, including the second send after the one-use calendar prompt. */
        private suspend fun <T : Any> reviewed(
            page: CrewDayOfferPage,
            here: () -> Boolean,
            send: suspend () -> NetworkResult<T>,
        ): NetworkResult<T> {
            if (state.value.loaded != page || !here()) return offerChanged()
            val fresh = read()
            if (fresh is NetworkResult.Failure) return fresh
            val currentPage = (fresh as NetworkResult.Success).data
            if (!here() || page != currentPage || page != state.value.loaded) {
                show(currentPage)
                return offerChanged()
            }
            val reply = send()
            return when {
                !current() -> NetworkResult.Failure(NetworkError.Forbidden)
                reply is NetworkResult.Failure -> denied(reply.error)
                else -> reply
            }
        }

        private val _heard = MutableStateFlow<String?>(null)
        val heard: StateFlow<String?> = _heard.asStateFlow()

        fun confirm(
            page: CrewDayOfferPage,
            discoverable: Boolean,
            other: String?,
        ) {
            if (!current() || busy.value != null || !page.canOpen(other)) return
            val here = calendarReview.thisVisit()
            working(OPENED)
            clearProblem()
            _heard.value = null
            viewModelScope.launch {
                val day =
                    calendarReview.submit({ current() && state.value.loaded == page }) { checked ->
                        reviewed(page, here) { repository.confirmOffer(id, discoverable, other, checked, page.offer.group) }
                    }
                if (!current()) return@launch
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

        fun decline(
            page: CrewDayOfferPage,
            note: String,
        ) {
            if (!page.offer.mayDecline) return
            val here = calendarReview.thisVisit()
            step(DECLINED) {
                when (val said = reviewed(page, here) { repository.declineOffer(id, note.trim()) }) {
                    is NetworkResult.Success -> NetworkResult.Success(page)
                    is NetworkResult.Failure -> said
                }
            }
        }

        fun withdraw(page: CrewDayOfferPage) {
            if (!page.mayWithdraw) return
            val here = calendarReview.thisVisit()
            step(WITHDRAWN) {
                when (val back = reviewed(page, here) { repository.withdrawOffer(id) }) {
                    is NetworkResult.Success -> NetworkResult.Success(page)
                    is NetworkResult.Failure -> back
                }
            }
        }

        companion object {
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
    val loaded = state.loaded
    var picked by remember(loaded) { mutableStateOf<String?>(null) }
    val toast = remember { ToastController() }
    var discoverable by remember(loaded) { mutableStateOf(false) }
    var declining by remember(loaded) { mutableStateOf(false) }
    var withdrawing by remember(loaded) { mutableStateOf(false) }
    CrewDayRefreshing { viewModel.refresh(quiet = viewModel.state.value.loaded != null) }
    LaunchedEffect(Unit) {
        viewModel.done.collect { done ->
            val day = viewModel.opened
            if (done.key == CrewDayCalendarViewModel.OPENED && day != null) onOpened(day) else onBack()
        }
    }
    val title = if (state.loaded?.offer?.waitsForHomes == true) "Your offer" else "Check your calendar"
    CrewDayPage(title, onBack, state, viewModel::load, "crewDay.calendarCheck", toast, crew = true) { page ->
        val check = page.check
        val offer = page.offer
        val other = picked?.takeIf { it != offer.teamId }
        val mayOpen = page.canOpen(other)
        Column(modifier = Modifier.fillMaxSize()) {
            CrewDayColumn(modifier = Modifier.weight(1f)) {
                OfferState(check)
                page.holdText?.let { CrewDayQuiet(it) }
                if (page.choosesTeam) {
                    WhichTeam(page.teams, offer, other) { if (busy == null) picked = it }
                }
                CalendarJobs(check, mayOpen)
                if (mayOpen) {
                    CrewDayChoice(
                        discoverable,
                        { if (busy == null) discoverable = !discoverable },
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
                    check,
                    busy,
                    problem.takeUnless { covered },
                    heard,
                    onConfirm = { viewModel.confirm(page, discoverable, other) }.takeIf { mayOpen },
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
    if (withdrawing && loaded != null && loaded.mayWithdraw) {
        WithdrawSheet(busy == CrewDayCalendarViewModel.WITHDRAWN, problem, { withdrawing = false }) { viewModel.withdraw(loaded) }
    }
    if (declining && loaded != null && loaded.offer.mayDecline) {
        DeclineSheet(busy == CrewDayCalendarViewModel.DECLINED, problem, { declining = false }) { viewModel.decline(loaded, it) }
    }
}

@Composable
private fun CalendarJobs(
    check: CrewDayCalendarCheckDto,
    mayOpen: Boolean,
) {
    val offer = check.offer
    if (check.opens && !mayOpen) CrewDayQuiet("Check which team goes before opening this day.")
    CrewDayCard(title = "${offer.dateText}, ${offer.windowText}") {
        if (check.jobs.isEmpty()) {
            CrewDayQuiet("Nothing else is on your Pantopus calendar that day.")
        } else {
            CrewDayRows(check.jobs.map { CrewDayRowText(it.what, it.timeText) }, lined = true)
        }
        if (offer.waitsForHomes) check.text?.let { CrewDayQuiet(it) }
    }
}

/** What can be said to the offer now. */
@Composable
private fun CalendarFoot(
    check: CrewDayCalendarCheckDto,
    busy: String?,
    problem: String?,
    heard: String?,
    onConfirm: (() -> Unit)?,
    onWithdraw: () -> Unit,
    onDecline: () -> Unit,
) {
    val offer = check.offer
    CrewDayProblem(problem)
    DutyNotice(heard)
    if (onConfirm != null) {
        CrewDayButton(
            when {
                offer.group != null -> "Confirm this group"
                offer.waitsForHomes -> "Open this day"
                else -> "We're free. Open the day"
            },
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
    if (offer.mayDecline) {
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
    var note by remember { mutableStateOf("") }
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
