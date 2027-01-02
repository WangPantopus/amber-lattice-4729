@file:Suppress("MatchingDeclarationName")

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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayNearbyRequestDto
import app.pantopus.android.data.api.models.crewday.CrewDayRequestDto
import app.pantopus.android.data.api.models.crewday.CrewDayRequestPageDto
import app.pantopus.android.data.api.models.crewday.CrewDayWorksBody
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDayInterestBody
import app.pantopus.android.data.crewday.CrewDayRequestChangeBody
import app.pantopus.android.data.crewday.CrewDaysRepository
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.screens.crewday.AskPantopus
import app.pantopus.android.ui.screens.crewday.CrewDayAskLine
import app.pantopus.android.ui.screens.crewday.CrewDayAskSurface
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayPaused
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRefreshing
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.CrewDayStepsViewModel
import app.pantopus.android.ui.screens.crewday.CrewDayTimeline
import app.pantopus.android.ui.screens.crewday.CrewDayUiState
import app.pantopus.android.ui.screens.crewday.loaded
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import javax.inject.Inject

/**
 * One request for a day: as the home that asked, as one that joined, or as a home nearby that may. The crews' offers are
 * compared here. Asking, joining and choosing book nobody and hold nothing.
 */
@HiltViewModel
class CrewDayRequestViewModel
    @Inject
    constructor(
        private val repository: CrewDaysRepository,
        kept: SavedStateHandle,
    ) : CrewDayStepsViewModel<CrewDayRequestPageDto>() {
        private val id: String = kept.get<String>(REQUEST_ID_KEY).orEmpty()

        override suspend fun read(): NetworkResult<CrewDayRequestPageDto> = repository.request(id)

        private val _saidTo = MutableStateFlow<String?>(null)

        /** The offer that was answered last: what goes wrong with that is said there. Null: the last step was about the page. */
        val saidTo: StateFlow<String?> = _saidTo.asStateFlow()

        /** That offer in words: a refusal said at the top names it, since it may be gone from the page. */
        var saidWhich: String? = null
            private set

        /** A request that ended isn't left standing as if it could still be answered. */
        override val leavesWhenClosed: Boolean get() = true

        /** What this home says to one offer of a street where each answers for itself. */
        fun sayWorks(
            offerId: String,
            body: CrewDayWorksBody,
        ) {
            if (busy.value != null) return
            saidWhich =
                state.value.loaded?.request?.offers?.firstOrNull { it.id == offerId }
                    ?.let { "${it.crew?.name ?: "This crew"}, ${it.dateText}" }
            _saidTo.value = offerId
            val done =
                when {
                    body.on == false -> "Taken back."
                    body.first == true -> "Saved as your first choice. Nothing is booked."
                    else -> "Saved. Nothing is booked."
                }
            step("works$offerId", done) { repository.sayWorks(offerId, body) }
        }

        /** A step whose refusal is said at the top of the page, or in the sheet it came from. */
        private fun page(
            key: String,
            notice: String? = null,
            call: suspend () -> NetworkResult<CrewDayRequestPageDto>,
        ) {
            if (busy.value != null) return
            _saidTo.value = null
            step(key, notice, call)
        }

        fun change(
            key: String,
            notice: String?,
            body: CrewDayRequestChangeBody,
        ) = page(key, notice) { repository.changeRequest(id, body) }

        fun answer(answers: CrewDayAnswers) =
            change(ANSWERS, "Saved.", CrewDayRequestChangeBody(fit = answers.fit(), months = answers.monthsAsked()))

        fun choose(offerId: String) = page(CHOOSE) { repository.answerOffer(offerId, "choose") }

        fun changeMind(offerId: String) = page("change_mind$offerId") { repository.answerOffer(offerId, "change-mind") }

        fun askAgain(offerId: String) = page("ask_again$offerId", "We asked them.") { repository.answerOffer(offerId, "ask-again") }

        fun recommend(
            offerId: String,
            on: Boolean,
        ) = page("recommend$offerId") { repository.recommend(offerId, on) }

        fun join(
            homeId: String?,
            answers: CrewDayAnswers,
        ) = page(JOIN, "You're counted in. Nothing is booked.") {
            thenRead(repository.join(id, CrewDayInterestBody(homeId, answers.monthsAsked(), answers.fit())))
        }

        /** Taken back, left or not wanted: it leaves this person's list, and the page closes. */
        fun withdraw() = page(GONE) { thenPage(repository.withdrawRequest(id)) }

        fun leave() = page(GONE) { thenPage(repository.unjoin(id)) }

        fun notInterested() = page(GONE) { thenPage(repository.notInterested(id)) }

        private suspend fun thenRead(result: NetworkResult<Unit>): NetworkResult<CrewDayRequestPageDto> =
            when (result) {
                is NetworkResult.Success -> repository.request(id)
                is NetworkResult.Failure -> result
            }

        /** The page as it was, since the request may not be this person's to read any more. */
        private fun thenPage(result: NetworkResult<Unit>): NetworkResult<CrewDayRequestPageDto> =
            when (result) {
                is NetworkResult.Success -> NetworkResult.Success(state.value.loaded ?: CrewDayRequestPageDto())
                is NetworkResult.Failure -> result
            }

        companion object {
            const val REQUEST_ID_KEY = "requestId"
            const val CHOOSE = "choose"
            const val JOIN = "join"
            const val ANSWERS = "answers"
            const val GONE = "gone"
        }
    }

@Composable
@Suppress("CyclomaticComplexMethod", "LongMethod")
fun CrewDayRequestScreen(
    onBack: () -> Unit,
    onOpenInvitation: (code: String) -> Unit,
    onOpenVisit: (bookingId: String) -> Unit,
    onReserve: (requestId: String, offerId: String?, homeId: String?) -> Unit,
    onAskPantopus: AskPantopus? = null,
    viewModel: CrewDayRequestViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    val saidTo by viewModel.saidTo.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    var choosing by rememberSaveable { mutableStateOf<String?>(null) }
    var answering by rememberSaveable { mutableStateOf(false) }
    var leaving by rememberSaveable { mutableStateOf(false) }
    // The order of the offers this home tapped. It isn't sent or kept.
    var order by rememberSaveable { mutableStateOf<String?>(null) }
    CrewDayRefreshing { viewModel.refresh(quiet = viewModel.state.value.loaded != null) }
    LaunchedEffect(Unit) {
        viewModel.done.collect { done ->
            choosing = null
            answering = false
            if (done.key == CrewDayRequestViewModel.GONE) onBack() else done.notice?.let(toast::success)
        }
    }
    val role = state.loaded?.role
    CrewDayPage(
        title =
            when (role) {
                "nearby" -> "Interested nearby"
                "joined" -> "You're counted in"
                else -> "Your request"
            },
        onBack = onBack,
        state = if ((state as? CrewDayUiState.Error)?.closed == true) CrewDayUiState.Error(OVER, closed = true) else state,
        onRetry = viewModel::load,
        tag = "crewDays.request",
        toast = toast,
    ) { page ->
        val request = page.request
        val ordering = CrewDayOfferOrdering(request.fitOrder, order) { order = it }
        val can = request.can
        val reserved = request.liveReservation
        // The offer whose sheet was open ran out or was taken back, before or with the tap: its sheet is gone, and the page says so.
        val lost = choosing != null && request.offers.none { it.id == choosing }
        // The offer that was just answered went with the refusal, or nobody answers for themselves here any more: said at the top.
        val at = saidTo?.takeIf(request::asks)
        val astray = saidTo != null && at == null && problem != null
        CrewDayColumn(stands = "${request.status}${page.role}$lost$astray") {
            request.reservation?.let { ReservationLine(it) { onReserve(request.id, null, it.homeId) } }
            RequestHead(request)
            request.lastNo?.takeIf { it.text.isNotBlank() }?.let { no ->
                CrewDayStateCard("neutral", no.text, no.note?.takeIf(String::isNotBlank)?.let { "\u201C$it\u201D" })
            }
            val covered = answering || (choosing != null && !lost)
            if (!covered && at == null) {
                // A refusal of one offer is named: that offer may be gone, and another day may stand open right below.
                val named = viewModel.saidWhich?.takeIf { saidTo != null }
                val said = problem?.let { words -> named?.let { "$it: $words" } ?: words }
                CrewDayProblem(said ?: "This offer isn't open any more.".takeIf { lost })
            }
            request.offer?.let { opened ->
                // Once this home has reserved, the way on is its own visit, not a price.
                val visit = opened.bookingId
                if (visit != null) {
                    CrewDayButton("Open my visit", { onOpenVisit(visit) }, Modifier.testTag("crewDays.request.visit"))
                } else {
                    val look = Modifier.testTag("crewDays.request.day")
                    CrewDayButton("See the day and check my price", { onOpenInvitation(opened.code) }, look)
                }
            }
            if (can?.stillRight == true) {
                CrewDayCard(title = "Is this still right?") {
                    CrewDayQuiet("Your month is close. Crews hear once you say yes.")
                    CrewDayButton(
                        "Yes, still right",
                        { viewModel.change("still_right", "Thanks. Crews hear now.", CrewDayRequestChangeBody(stillRight = true)) },
                        Modifier.testTag("crewDays.request.right"),
                        busy = busy == "still_right",
                    )
                    CrewDayButton("Change my answers", { answering = true }, style = CrewDayButtonStyle.Secondary)
                }
            }
            val otherWays = page.otherWays()
            if (can?.askOthers == true && otherWays.none { it.key == "ask_others" }) {
                CrewDayButton(
                    "Ask other local crews too",
                    { viewModel.change("ask_others", "We're asking them.", CrewDayRequestChangeBody(askOthers = true)) },
                    Modifier.testTag("crewDays.request.others"),
                    busy = busy == "ask_others",
                )
            }
            if (request.pool != null) {
                val wrong = at?.let { id -> problem?.let { id to it } }
                val ways = CrewDayWays(onOpenInvitation, onOpenVisit) { onReserve(request.id, it, null) }
                EachAnswers(request, ordering, busy, wrong, viewModel::sayWorks, ways)
            } else if (request.offers.isNotEmpty()) {
                CrewDayPaused(page.paidRoutes)
                // One that ran out stays readable, but nobody comes for it.
                val live = request.offers.count { it.status != "expired" }
                CrewDayHeading(
                    when (live) {
                        0 -> "No offer is open now"
                        1 -> "One crew can come"
                        else -> "$live crews can come"
                    },
                )
                if (live > 0) CrewDayQuiet("Choosing a crew doesn't book your visit or anyone else's.")
                ordering.Choices()
                OffersBeside(ordering.sorted(request.beside))
                val taking = page.paidRoutes?.open != false
                ordering.sorted(request.offers) { it.id }.forEach { offer ->
                    OfferToChoose(offer, taking, busy, viewModel, ordering.reason(offer.id)) { choosing = offer.id }
                }
            }
            // Where a street chooses and where each home answers for itself.
            val running = request.offers.count { it.status in RUNNING }
            if (running > 0) AskAboutOffers(request.id, running, onAskPantopus)
            OtherWays(otherWays, request.offers.isNotEmpty(), busy, viewModel, onOpenInvitation)
            request.nextWord?.text?.takeIf(String::isNotBlank)?.let {
                CrewDayIconLine(PantopusIcon.Clock, it, style = PantopusTextStyle.small)
            }
            if (reserved == null) CrewDayTimeline("What happened", request.steps)
            if (page.role == "nearby") Join(request, busy, viewModel)
            if (page.role == "starter") Yours(request, busy, viewModel) { answering = true }
            Promises(reserved = reserved != null)
            if (reserved?.waits == true && (can?.withdraw == true || can?.leave == true)) {
                CrewDayQuiet("To take back your request, leave your reservation first.")
            } else if (can?.withdraw == true || can?.leave == true) {
                CrewDayButton(
                    if (can.leave) "Don't count me in any more" else "Take back my request",
                    { leaving = true },
                    Modifier.testTag("crewDays.request.leave"),
                    CrewDayButtonStyle.Quiet,
                )
            }
        }
    }
    val request = state.loaded?.request ?: return
    request.offers.firstOrNull { it.id == choosing }?.let { offer ->
        ChooseSheet(offer, busy == CrewDayRequestViewModel.CHOOSE, problem, { choosing = null }) { viewModel.choose(offer.id) }
    }
    if (answering) AnswersSheet(request, busy == CrewDayRequestViewModel.ANSWERS, problem, { answering = false }, viewModel::answer)
    if (leaving) {
        val joined = request.can?.leave == true
        CrewDaySheet(
            if (joined) "Leave this request?" else "Take back this request?",
            { leaving = false },
            "crewDays.request.leaveSheet",
            subhead =
                if (joined) {
                    "Nothing was booked, so nothing changes for anyone."
                } else {
                    "It leaves your list. If neighbors joined, theirs goes on."
                },
        ) {
            CrewDayButton(
                if (joined) "Leave it" else "Take it back",
                {
                    leaving = false
                    if (joined) viewModel.leave() else viewModel.withdraw()
                },
                Modifier.testTag("crewDays.request.leaveSheet.button"),
            )
            CrewDayButton("Keep it", { leaving = false }, style = CrewDayButtonStyle.Secondary)
        }
    }
}

@Composable
private fun RequestHead(request: CrewDayRequestDto) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        CrewDayHeading(listOfNotNull(request.serviceLabel, request.monthsText).joinToString(", "), style = PantopusTextStyle.h2)
        val where = listOf(request.streetLabel, request.city).filter(String::isNotBlank).distinct().joinToString(", ")
        val further = request.openDays.isNotEmpty() || request.liveReservation != null
        CrewDayQuiet(listOf(where, if (further) "" else "Interested, not booked.").filter(String::isNotBlank).joinToString(". "))
        request.homesText?.let { CrewDayQuiet("$it nearby. Each decides alone.") }
    }
    // Its reservation says above where it stands.
    if (request.liveReservation != null) return
    val openDays = request.openDays
    if (openDays.isNotEmpty()) return OpenDayState(openDays)
    request.statusText?.let { status ->
        CrewDayStateCard(
            if (request.offer != null || request.offers.any { it.can.choose || it.can.works }) "good" else "info",
            status,
            if (request.offers.any { it.can.works }) "Say which days work for you, as many as you like." else request.answerNote,
            deadline = request.endsText,
        )
    }
}

private const val OVER = "This request isn't open to you any more. It may have ended, or been taken back."

/** Offers a home can still answer; not one that ran out, was taken back or has its day by now. */
private val RUNNING = setOf("pending", "chosen")

@Composable
private fun AskAboutOffers(
    requestId: String,
    /** How many still run. */
    live: Int,
    onAsk: AskPantopus?,
) = CrewDayAskLine(
    CrewDayAskSurface.Offers,
    requestId,
    if (live > 1) "Ask about these offers" else "Ask about this offer",
    if (live > 1) "How do these offers differ?" else "What does this offer include?",
    onAsk,
)

/** What stays true whatever happens here. */
@Composable
private fun Promises(reserved: Boolean) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CrewDayIconLine(
            PantopusIcon.EyeOff,
            "You never see which homes, and they never see yours.",
            style = PantopusTextStyle.small,
            color = PantopusColors.appTextSecondary,
        )
        if (!reserved) {
            CrewDayIconLine(
                PantopusIcon.Ban,
                "Interest isn't a reservation. No card is asked for.",
                style = PantopusTextStyle.small,
                color = PantopusColors.appTextSecondary,
            )
        }
    }
}

/** What the home that asked may still change. */
@Composable
private fun Yours(
    request: CrewDayRequestDto,
    busy: String?,
    viewModel: CrewDayRequestViewModel,
    onAnswers: () -> Unit,
) {
    val can = request.can ?: return
    if (request.status == "requested" && !can.stillRight) {
        CrewDayButton("Change my answers", onAnswers, Modifier.testTag("crewDays.request.answers"), CrewDayButtonStyle.Secondary)
    }
    if (can.renew) {
        CrewDayButton(
            "Keep looking",
            { viewModel.change("renew", "We keep looking.", CrewDayRequestChangeBody(renew = true)) },
            Modifier.testTag("crewDays.request.renew"),
            CrewDayButtonStyle.Secondary,
            busy = busy == "renew",
        )
    }
    if (can.showNeighbors) {
        CrewDayChoice(
            request.neighbors,
            { viewModel.change("neighbors", null, CrewDayRequestChangeBody(neighbors = !request.neighbors)) },
            "Let neighbors see that a home nearby is interested",
            Modifier.testTag("crewDays.request.neighbors"),
            detail = "Never your name, address or number.",
            multiple = true,
            enabled = busy == null,
        )
    }
}

/** "Count me in": for one of their homes, or another one near it later. */
@Composable
private fun Join(
    request: CrewDayRequestDto,
    busy: String?,
    viewModel: CrewDayRequestViewModel,
    lists: MyCrewDaysViewModel = hiltViewModel(),
) {
    val mine by lists.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { lists.arrive() }
    val near: CrewDayNearbyRequestDto? = mine.loaded?.nearbyRequests?.firstOrNull { it.id == request.id }
    val homes = near?.myHomes.orEmpty().filterNot { it.joined }
    var homeId by rememberSaveable { mutableStateOf<String?>(null) }
    var answers by rememberSaveable(stateSaver = CrewDayAnswers.SAVER) { mutableStateOf(CrewDayAnswers()) }
    if (homes.size > 1) {
        Column(modifier = Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            CrewDayHeading("Which home?", style = smallBold)
            homes.forEach { home ->
                val pick = {
                    if (homeId != null && home.id != homeId) answers = answers.askedAnew()
                    homeId = home.id
                }
                CrewDayChoice(homeId == home.id, pick, home.line, enabled = busy == null)
            }
        }
    }
    CrewDayFitQuestions(request.service, answers, { answers = it }, enabled = busy == null)
    val home = homeId ?: homes.singleOrNull()?.id
    if (homes.size > 1 && home == null) CrewDayQuiet("Pick the home first.")
    CrewDayButton(
        "Count me in",
        { viewModel.join(home, answers) },
        Modifier.testTag("crewDays.request.join"),
        busy = busy == CrewDayRequestViewModel.JOIN,
        enabled = homes.size < 2 || home != null,
    )
    CrewDayButton("Not interested", viewModel::notInterested, Modifier.testTag("crewDays.request.no"), CrewDayButtonStyle.Quiet)
}

@Composable
private fun AnswersSheet(
    request: CrewDayRequestDto,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
    onSave: (CrewDayAnswers) -> Unit,
) {
    var answers by rememberSaveable(stateSaver = CrewDayAnswers.SAVER) { mutableStateOf(CrewDayAnswers.of(request.fit, request.months)) }
    CrewDaySheet(
        "Change my answers",
        onClose,
        "crewDays.request.answersSheet",
        foot = {
            CrewDayProblem(problem)
            CrewDayButton("Save", { onSave(answers) }, Modifier.testTag("crewDays.request.answers.save"), busy = working)
        },
    ) {
        CrewDayFitQuestions(request.service, answers, { answers = it }, enabled = !working)
        Text("Crews see these, never which home gave them.", style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
    }
}
