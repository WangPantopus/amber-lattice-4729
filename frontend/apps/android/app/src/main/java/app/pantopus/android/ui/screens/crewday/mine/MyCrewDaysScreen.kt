package app.pantopus.android.ui.screens.crewday.mine

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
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
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewDayRequestDto
import app.pantopus.android.data.api.models.crewday.CrewDayVia
import app.pantopus.android.data.api.models.crewday.MyCrewDaysResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDaysRepository
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChip
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.CrewDayStepsViewModel
import app.pantopus.android.ui.screens.crewday.crew.CrewDayUnsentReports
import app.pantopus.android.ui.screens.crewday.crew.CrewDayWithoutSignal
import app.pantopus.android.ui.screens.crewday.semibold
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Your Crew Days: the person's visits, the days they asked for, and days near their home that a crew chose to show. */
@HiltViewModel
class MyCrewDaysViewModel
    @Inject
    constructor(
        private val repository: CrewDaysRepository,
    ) : CrewDayStepsViewModel<MyCrewDaysResponse>() {
        override suspend fun read(): NetworkResult<MyCrewDaysResponse> = repository.mine()

        override val leavesWhenClosed: Boolean get() = true

        fun withdraw(request: CrewDayRequestDto) =
            step(request.id, if (request.isWaiting) "Taken back." else "Removed.") {
                when (val result = repository.withdrawRequest(request.id)) {
                    is NetworkResult.Success -> repository.mine()
                    is NetworkResult.Failure -> result
                }
            }

        fun arrive() {
            viewModelScope.launch { refresh(quiet = false) }
        }
    }

data class MyCrewDaysActions(
    val onBack: () -> Unit,
    val onOpenVisit: (bookingId: String) -> Unit,
    /** `via`: whether it is a day nearby or the one this person asked for. */
    val onOpenInvitation: (code: String, via: String) -> Unit,
    val onAsk: () -> Unit,
    /** A request's own page: where it stands, the crews' offers, or joining one nearby. */
    val onOpenRequest: (requestId: String) -> Unit,
    /** For whoever works a route: a report of finished work, on this phone. */
    val onReport: (businessId: String, homeId: String) -> Unit,
)

@Composable
fun MyCrewDaysScreen(
    actions: MyCrewDaysActions,
    viewModel: MyCrewDaysViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    // Being taken back or removed: asked first, since it can't be undone.
    var leaving by rememberSaveable { mutableStateOf<String?>(null) }
    LifecycleResumeEffect(Unit) {
        viewModel.arrive()
        onPauseOrDispose { }
    }
    LaunchedEffect(Unit) { viewModel.done.collect { done -> done.notice?.let(toast::success) } }
    LaunchedEffect(problem) { problem?.let(toast::error) }
    CrewDayPage(
        title = "Your Crew Days",
        onBack = actions.onBack,
        state = state,
        onRetry = viewModel::load,
        tag = "crewDays.mine",
        toast = toast,
        above = {
            // The page everybody can reach from the menu, also when the app was opened without signal.
            CrewDayUnsentReports(actions.onReport)
            val unread by viewModel.unread.collectAsStateWithLifecycle()
            CrewDayWithoutSignal(unread, actions.onReport, onAgain = viewModel::arrive)
        },
    ) { list ->
        CrewDayColumn {
            val empty = list.upcoming.isEmpty() && list.requests.isEmpty() && list.past.isEmpty()
            if (empty) {
                EmptyState(
                    icon = PantopusIcon.CalendarDays,
                    headline = "One crew, several homes, one trip",
                    subcopy =
                        "Ask a crew you like to spend a day on your street. Each home gets its own price and pays only for " +
                            "its own work.",
                    ctaTitle = "Ask for a day",
                    onCta = actions.onAsk,
                )
            } else {
                CrewDayButton(
                    "Ask for a day",
                    actions.onAsk,
                    Modifier.testTag("crewDays.ask"),
                    CrewDayButtonStyle.Secondary,
                    PantopusIcon.Plus,
                )
            }
            Section("Coming up", list.upcoming) { CrewDayVisitRow(it, { actions.onOpenVisit(it.id) }) }
            Section("Days you asked for", list.requests) { request ->
                // A request with a page of its own is followed there; one from an older server stays whole in the list.
                if (request.can != null) {
                    RequestRow(request) { actions.onOpenRequest(request.id) }
                } else {
                    RequestCard(request, withdrawing = busy == request.id, actions) { leaving = request.id }
                }
            }
            Section("You're counted in", list.joinedRequests) { request -> RequestRow(request) { actions.onOpenRequest(request.id) } }
            Section("Homes nearby want the same", list.nearbyRequests.filterNot { it.joined }) { near ->
                CrewDayRowCard({ actions.onOpenRequest(near.id) }, Modifier.testTag("crewDays.nearRequest.${near.id}")) {
                    Text(near.title, style = semibold, color = PantopusColors.appText)
                    CrewDayQuiet(listOfNotNull(near.areaText, near.homesText).filter(String::isNotBlank).joinToString(", "))
                    near.line?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
                }
            }
            Section("Coming near your home", list.nearby) { CrewDayNearbyRow(it, { actions.onOpenInvitation(it.code, CrewDayVia.NEARBY) }) }
            Section("Past", list.past) { CrewDayVisitRow(it, { actions.onOpenVisit(it.id) }) }
        }
        list.requests.firstOrNull { it.id == leaving }?.let { request ->
            LeaveSheet(request, onKeep = { leaving = null }) {
                leaving = null
                viewModel.withdraw(request)
            }
        }
    }
}

@Composable
internal fun <T> Section(
    title: String,
    items: List<T>,
    row: @Composable (T) -> Unit,
) {
    if (items.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CrewDayHeading(title)
        items.forEach { row(it) }
    }
}

@Composable
private fun RequestRow(
    request: CrewDayRequestDto,
    onOpen: () -> Unit,
) {
    CrewDayRowCard(onOpen, Modifier.testTag("crewDays.request.${request.id}")) {
        Text("${request.serviceLabel} on ${request.streetLabel}", style = semibold, color = PantopusColors.appText)
        CrewDayQuiet(listOfNotNull(request.monthsText, request.homesText).joinToString(", "))
        val offers = request.offers.count { it.can.choose }
        // What this home reserved there says more than how the street is doing.
        val stands = request.liveReservation?.title ?: request.statusText
        stands?.let { Text(it, style = smallBold, color = PantopusColors.appTextStrong) }
        request.nextWord?.text?.takeIf(String::isNotBlank)?.let { CrewDayQuiet(it) }
        if (offers > 0) CrewDayChip(if (offers == 1) "One crew can come" else "$offers crews can come", "good")
    }
}

@Composable
private fun RequestCard(
    request: CrewDayRequestDto,
    withdrawing: Boolean,
    actions: MyCrewDaysActions,
    onWithdraw: () -> Unit,
) {
    val offer = request.offer
    CrewDayCard {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            Text("${request.serviceLabel} on ${request.streetLabel}", style = semibold, color = PantopusColors.appText)
            CrewDayQuiet(request.crew?.name ?: "Any local crew")
        }
        request.statusText?.let {
            CrewDayChip(
                it,
                when {
                    offer != null -> "good"
                    request.status == "no_crew" -> "neutral"
                    else -> "info"
                },
            )
        }
        request.answerNote?.takeIf(
            String::isNotBlank,
        )?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
        if (offer != null) {
            CrewDayButton("Check my price and share", { actions.onOpenInvitation(offer.code, CrewDayVia.REQUEST) })
        } else {
            if (request.status == "no_crew") CrewDayButton("Ask again", actions.onAsk, style = CrewDayButtonStyle.Secondary)
            CrewDayButton(
                if (request.isWaiting) "Take back this request" else "Remove",
                onWithdraw,
                style = CrewDayButtonStyle.Quiet,
                busy = withdrawing,
            )
        }
    }
}

private val CrewDayRequestDto.isWaiting get() = status == "requested"

@Composable
private fun LeaveSheet(
    request: CrewDayRequestDto,
    onKeep: () -> Unit,
    onLeave: () -> Unit,
) {
    CrewDaySheet(
        if (request.isWaiting) "Take back this request?" else "Remove this from your list?",
        onKeep,
        "crewDays.leaveRequest",
        subhead =
            if (request.isWaiting) {
                "It leaves your list, and crews stop seeing your street. You can ask again any time."
            } else {
                "You can ask for a day again any time."
            },
    ) {
        CrewDayButton(if (request.isWaiting) "Take it back" else "Remove", onLeave)
        CrewDayButton("Keep it", onKeep, style = CrewDayButtonStyle.Secondary)
    }
}
