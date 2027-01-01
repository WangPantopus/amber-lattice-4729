package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.padding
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
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewDayListDto
import app.pantopus.android.data.api.models.crewday.CrewDayMyOfferDto
import app.pantopus.android.data.api.models.crewday.CrewDayRequestDto
import app.pantopus.android.data.api.models.crewday.CrewDayRowDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDayCrewRepository
import app.pantopus.android.data.crewday.CrewDayReports
import app.pantopus.android.data.crewday.CrewTeamsRepository
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChip
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayPaused
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayProgress
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.CrewDayStepsViewModel
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.loaded
import app.pantopus.android.ui.screens.crewday.mine.CrewDayRowCard
import app.pantopus.android.ui.screens.crewday.mine.Section
import app.pantopus.android.ui.screens.crewday.semibold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.time.YearMonth
import java.time.format.TextStyle
import java.util.Locale
import javax.inject.Inject

/** A business's Crew Days: what needs the crew first, then its days. */
@HiltViewModel
class CrewDaysTabViewModel
    @Inject
    constructor(
        private val repository: CrewDayCrewRepository,
        private val reports: CrewDayReports,
        private val teams: CrewTeamsRepository,
        kept: SavedStateHandle,
    ) : CrewDayStepsViewModel<CrewDayListDto>() {
        val businessId: String = kept.get<String>(BUSINESS_ID_KEY).orEmpty()
        private val reader = reports.beforeReading()
        private var edited = false
        private var visit: Any? = null

        private val _teamNames = MutableStateFlow<Map<String, String>?>(null)

        /** Null: teams aren't open here, or it isn't known yet. */
        val teamNames: StateFlow<Map<String, String>?> = _teamNames.asStateFlow()

        private var askedForTeams = false
        private val _calendars = MutableStateFlow(false)
        val calendars: StateFlow<Boolean> = _calendars.asStateFlow()
        private var checkingCalendars: Job? = null

        /** The signed-in person can have a calendar even without permission to edit teams. */
        private fun lookForCalendars() {
            checkingCalendars?.cancel()
            checkingCalendars =
                viewModelScope.launch {
                    val result = teams.calendars(businessId)
                    if (!current()) return@launch
                    _calendars.value = (result as? NetworkResult.Success)?.data?.on == true
                }
        }

        /**
         * Asked once: most businesses have one crew, and nothing else here waits for the answer. Where there are teams the
         * names are read again each time the list is, since one may have been made or renamed meanwhile.
         */
        private fun lookForTeams() {
            if (askedForTeams && _teamNames.value == null) return
            askedForTeams = true
            viewModelScope.launch {
                val result = teams.teams(businessId)
                if (!current()) return@launch
                when (result) {
                    is NetworkResult.Success -> _teamNames.value = result.data.takeIf { it.on }?.teams?.associate { it.id to it.name }
                    // Refused (a 404 from an older server): no teams here. No answer: what was read before stands, asked again.
                    is NetworkResult.Failure ->
                        if (result.error.code in REFUSALS) _teamNames.value = null else askedForTeams = _teamNames.value != null
                }
            }
        }

        private fun denied(error: NetworkError): NetworkResult.Failure {
            if (closeIfDenied(error)) {
                visit = null
                _teamNames.value = null
                _calendars.value = false
            }
            return NetworkResult.Failure(error)
        }

        private fun current(): Boolean {
            if (accessLost) return false
            val now = reports.beforeReading()
            if (now.account != null && reader.account == now.account && reader.session == now.session) return true
            denied(NetworkError.Forbidden)
            return false
        }

        override suspend fun read(): NetworkResult<CrewDayListDto> {
            if (!current()) return NetworkResult.Failure(NetworkError.Forbidden)
            val asked = reports.beforeReading()
            val result = repository.list(businessId)
            if (!current()) return NetworkResult.Failure(NetworkError.Forbidden)
            return when (result) {
                is NetworkResult.Success -> {
                    if (edited && !result.data.canEdit) return denied(NetworkError.Forbidden)
                    edited = result.data.canEdit
                    result.data.myStops?.let { reports.keepStops(businessId, it, asked) }
                    if (current()) {
                        if (edited) lookForTeams()
                        lookForCalendars()
                    }
                    result
                }
                is NetworkResult.Failure -> {
                    // Only a refusal of this person's own list can start a stop recheck.
                    denied(result.error)
                    if (result.error.code in REFUSED) reports.askStops(businessId)
                    result
                }
            }
        }

        fun arrive() {
            visit = Any()
            if (current()) viewModelScope.launch { refresh(quiet = false) }
        }

        fun leave() {
            visit = null
        }

        /** Each answer is for the editor, permission and street displayed on this visit only. */
        private fun answer(
            key: String,
            notice: String,
            same: (CrewDayListDto) -> Boolean,
            send: suspend () -> NetworkResult<*>,
        ) {
            val here = visit ?: return
            val list = state.value.loaded ?: return
            if (!list.canEdit || !same(list)) return
            step(key, notice) {
                val fresh = read()
                when {
                    fresh is NetworkResult.Failure -> fresh
                    !current() || here !== visit -> offerChanged()
                    fresh !is NetworkResult.Success || !fresh.data.canEdit -> denied(NetworkError.Forbidden)
                    !same(fresh.data) -> offerChanged()
                    else ->
                        when (val result = send()) {
                            is NetworkResult.Success -> read()
                            is NetworkResult.Failure -> denied(result.error)
                        }
                }
            }
        }

        fun decline(
            requestId: String,
            note: String,
            anyCrew: Boolean,
        ) {
            val request = state.value.loaded?.requests?.singleOrNull { it.id == requestId && it.anyCrew == anyCrew } ?: return
            answer(DECLINE, if (anyCrew) "It's off your list." else "Sent.", { request in it.requests }) {
                repository.declineRequest(requestId, businessId, note.trim())
            }
        }

        fun withdrawOffer(offerId: String) {
            val shown = state.value.loaded?.withdrawal(offerId) ?: return
            answer("$WITHDRAW$offerId", "Taken back.", { it.withdrawal(offerId) == shown }) {
                repository.withdrawOffer(offerId)
            }
        }

        fun deleteTemplate(service: String) {
            val template = state.value.loaded?.templates?.singleOrNull { it.service == service } ?: return
            answer("$TEMPLATE$service", "Deleted.", { template in it.templates.orEmpty() }) {
                repository.deleteTemplate(businessId, service)
            }
        }

        companion object {
            const val WITHDRAW = "withdraw_offer"
            const val TEMPLATE = "template"
            const val BUSINESS_ID_KEY = "businessId"
            const val DECLINE = "decline"
            private val REFUSED = setOf(403, 404)
        }
    }

data class CrewDaysTabActions(
    val onBack: () -> Unit,
    val onOpenDay: (businessId: String, dayId: String) -> Unit,
    val onCreate: (businessId: String, requestId: String?, fill: Boolean) -> Unit,
    /** The business's page, to publish it. */
    val onPublish: (businessId: String) -> Unit,
    val onPayouts: (businessId: String) -> Unit,
    val onOffer: (businessId: String, requestId: String) -> Unit,
    /** The homes chose this crew's offer: it checks its calendar. */
    val onCalendar: (businessId: String, offerId: String) -> Unit,
    /** A report that is only on this phone. */
    val onReport: (businessId: String, homeId: String) -> Unit,
    /** How finished days went. */
    val onResults: (businessId: String) -> Unit,
    /** What can still be done for the coming ones. */
    val onGrow: (businessId: String) -> Unit,
    /** Who and what each team has; shown only where a business may run several. */
    val onTeams: (businessId: String) -> Unit,
    val onCalendars: (businessId: String) -> Unit,
)

@Composable
fun CrewDaysTab(
    actions: CrewDaysTabActions,
    viewModel: CrewDaysTabViewModel = hiltViewModel(),
) {
    val season: CrewSeasonViewModel = hiltViewModel()
    val actor by season.people.collectAsStateWithLifecycle(initialValue = null)
    var openSeason by remember(actor, viewModel.businessId) { mutableStateOf(false) }
    LifecycleResumeEffect(actor) {
        season.enter(actor)
        onPauseOrDispose { season.leave() }
    }
    if (openSeason) {
        val state by viewModel.state.collectAsStateWithLifecycle()
        CrewSeasonScreen(season, state) {
            openSeason = false
            season.enter(actor)
        }
    } else {
        CrewDaysList(actions, viewModel) { CrewSeasonDoor(season) { openSeason = true } }
    }
}

@Composable
@Suppress("LongMethod")
private fun CrewDaysList(
    actions: CrewDaysTabActions,
    viewModel: CrewDaysTabViewModel,
    season: @Composable () -> Unit,
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val teamNames by viewModel.teamNames.collectAsStateWithLifecycle()
    val calendars by viewModel.calendars.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    val streets = state.loaded?.editableStreets()
    var declining by remember(streets) { mutableStateOf<String?>(null) }
    var takingBack by remember(streets) { mutableStateOf<String?>(null) }
    // The street being declined asked for any crew: passing on it, with nobody to tell.
    var passing by rememberSaveable { mutableStateOf(false) }
    val businessId = viewModel.businessId
    LifecycleResumeEffect(Unit) {
        viewModel.arrive()
        onPauseOrDispose {
            viewModel.leave()
            takingBack = null
        }
    }
    LaunchedEffect(Unit) {
        viewModel.done.collect { done ->
            declining = null
            takingBack = null
            done.notice?.let(toast::success)
        }
    }
    CrewDayPage(
        "Crew Days",
        actions.onBack,
        state,
        viewModel::load,
        "crewDays.crew",
        toast,
        crew = true,
        above = {
            CrewDayUnsentReports(actions.onReport, businessId)
            val unread by viewModel.unread.collectAsStateWithLifecycle()
            CrewDayWithoutSignal(unread, actions.onReport, { it.businessId == businessId }, onAgain = viewModel::arrive)
        },
    ) { list ->
        val open: (CrewDayRowDto) -> Unit = { actions.onOpenDay(businessId, it.id) }
        val empty = (list.needsYou + list.active + list.drafts + list.past).isEmpty()
        CrewDayColumn {
            CrewDayQuiet(list.tripFees())
            Readiness(list, businessId, actions)
            if (list.canEdit) CrewDayPaused(list.paidRoutes)
            val canCreate = list.canEdit && list.readiness.ready
            if (canCreate && !empty) {
                FillButton(businessId, actions)
                CrewDayQuiet(GAP)
                CreateButton(businessId, actions)
            }
            val street: @Composable (CrewDayRequestDto) -> Unit = { request ->
                AskingStreet(
                    request,
                    offer = {
                        MyOffers(
                            request,
                            busy,
                            teamNames,
                            onOffer = { actions.onOffer(businessId, request.id) }.takeIf { list.mayOffer(request) },
                            onCalendar = { actions.onCalendar(businessId, it) },
                            onWithdraw = { id -> withdraw(request, id, { takingBack = it }, viewModel::withdrawOffer) },
                        )
                    },
                    onSetUp = { actions.onCreate(businessId, request.id, false) }.takeIf { list.maySetUp(request) },
                    onDecline = {
                        viewModel.clearProblem()
                        declining = request.id
                        passing = request.anyCrew
                    },
                )
            }
            // Enough homes said yes: they wait for this crew to open its day, before everything else.
            val (ready, looking) = streets.orEmpty().partition { it.needsAnswer }
            Section("Needs you", ready) { street(it) }
            if (ready.isNotEmpty()) list.needsYou.forEach { DayRow(it, open) }
            Section("Streets that want a crew", looking) { street(it) }
            OffersWait(list)
            list.requestsNote?.takeIf(String::isNotBlank)?.let { CrewDayCard { CrewDayQuiet(it) } }
            if (ready.isEmpty()) Section("Needs you", list.needsYou) { DayRow(it, open) }
            if (canCreate && empty) FirstDay(businessId, actions)
            OpenDays(list, open) { actions.onGrow(businessId) }
            Section("Drafts", list.drafts) { DayRow(it, open) }
            TeamsDoor(teamNames.takeIf { list.canEdit }) { actions.onTeams(businessId) }
            CalendarsDoor(calendars) { actions.onCalendars(businessId) }
            PastDays(list, open) { actions.onResults(businessId) }
            season()
            Templates(list, busy, viewModel::deleteTemplate)
            if (empty && !list.canEdit) CrewDayQuiet("No Crew Days yet.")
        }
    }
    TakeBack(takingBack, busy, problem, { takingBack = null }, viewModel::withdrawOffer)
    declining?.let { requestId ->
        CrewPane {
            var note by remember(requestId) { mutableStateOf("") }
            CrewDaySheet(
                if (passing) "Pass on this street?" else "Tell them you can't make it",
                { declining = null },
                "crewDays.decline",
                subhead = "It leaves your list for good. Other crews can still take it, and nobody is told you passed.".takeIf { passing },
            ) {
                if (!passing) {
                    CrewDayField(
                        "A short note (optional)",
                        note,
                        { note = it },
                        placeholder = "We're full until April.",
                        lines = 2,
                        max = 300,
                    )
                }
                CrewDayProblem(problem)
                CrewDayButton(
                    if (passing) "Pass" else "Send",
                    { viewModel.decline(requestId, note, passing) },
                    busy = busy == CrewDaysTabViewModel.DECLINE,
                )
            }
        }
    }
}

/** Coming days, and the way to what can still be done for them. */
@Composable
private fun OpenDays(
    list: CrewDayListDto,
    onOpen: (CrewDayRowDto) -> Unit,
    onGrow: () -> Unit,
) {
    if (list.active.isEmpty()) return
    Section("Open", list.active) { DayRow(it, onOpen) }
    CrewDayButton("Grow my Crew Day", onGrow, Modifier.testTag("crewDays.grow"), CrewDayButtonStyle.Secondary, PantopusIcon.TrendingUp)
}

/** Finished days, and the way to how they went. */
@Composable
private fun TeamsDoor(
    teamNames: Map<String, String>?,
    onOpen: () -> Unit,
) {
    if (teamNames == null) return
    CrewDayButton("Teams", onOpen, Modifier.testTag("crewDay.teams.enter"), CrewDayButtonStyle.Secondary, PantopusIcon.Users)
}

@Composable
private fun CalendarsDoor(
    available: Boolean,
    onOpen: () -> Unit,
) {
    if (!available) return
    CrewDayButton("Calendars", onOpen, Modifier.testTag("crewDay.calendars.enter"), CrewDayButtonStyle.Secondary, PantopusIcon.Calendar)
}

@Composable
private fun OfferTeam(
    offer: CrewDayMyOfferDto,
    teamNames: Map<String, String>?,
) {
    val team = offer.teamId?.let { teamNames?.get(it) } ?: return
    CrewDayQuiet("${offer.dateText}, ${offer.windowText}, $team")
}

@Composable
private fun PastDays(
    list: CrewDayListDto,
    onOpen: (CrewDayRowDto) -> Unit,
    onResults: () -> Unit,
) {
    if (list.past.isEmpty()) return
    Section("Past", list.past) { DayRow(it, onOpen) }
    CrewDayButton("Results", onResults, Modifier.testTag("crewDays.results"), CrewDayButtonStyle.Secondary, PantopusIcon.BarChart3)
}

/** "15%", "2.5%". */
internal fun percent(value: Double): String = (if (value % 1.0 == 0.0) value.toInt().toString() else value.toString()) + "%"

@Composable
private fun Readiness(
    list: CrewDayListDto,
    businessId: String,
    actions: CrewDaysTabActions,
) {
    if (list.readiness.ready || !list.canEdit) return
    CrewDayStateCard("warn", "Before you open a Crew Day", "Homes reserve with a card, so your page and payouts have to be ready first.") {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            if ("publish_page" in list.readiness.missing) {
                CrewDayButton("Publish your page", { actions.onPublish(businessId) }, style = CrewDayButtonStyle.Secondary)
            }
            if ("set_up_payouts" in list.readiness.missing) {
                CrewDayButton("Set up payouts", { actions.onPayouts(businessId) }, style = CrewDayButtonStyle.Secondary)
            }
        }
    }
}

/** With an offer out, its answer is the way to a day; a second way beside it would open another one. */
internal fun CrewDayListDto.maySetUp(request: CrewDayRequestDto): Boolean = readiness.ready && !request.hasLiveOffer

/** The server takes an offer only from a crew whose documents were checked. */
internal fun CrewDayListDto.mayOffer(): Boolean = readiness.canOffer ?: (readiness.ready && readiness.documentsVerified != false)

@Composable
private fun OffersWait(list: CrewDayListDto) {
    if (list.requests.isEmpty() || !list.readiness.ready || list.mayOffer()) return
    CrewDayQuiet(list.readiness.offerText ?: "You can send offers once your business documents are checked.")
}

@Composable
private fun AskingStreet(
    request: CrewDayRequestDto,
    offer: @Composable () -> Unit,
    onSetUp: (() -> Unit)?,
    onDecline: () -> Unit,
) {
    CrewDayCard {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            Text("${request.serviceLabel} on ${request.streetLabel}, ${request.city}", style = semibold, color = PantopusColors.appText)
            CrewDayQuiet(listOfNotNull(request.months.joinToString(", ", transform = ::monthName) + ".", request.detail).joinToString(" "))
            request.note?.takeIf(
                String::isNotBlank,
            )?.let { Text("“$it”", style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
        }
        request.homesText?.let { CrewDayIconLine(PantopusIcon.Home, "$it want this", style = PantopusTextStyle.small) }
        request.fitText?.takeIf(String::isNotBlank)?.let { CrewDayQuiet(it) }
        offer()
        onSetUp?.let { CrewDayButton("Set up a day", it, style = CrewDayButtonStyle.Secondary) }
        CrewDayButton(if (request.anyCrew) "Not for us" else "Can't make it", onDecline, style = CrewDayButtonStyle.Quiet)
    }
}

private fun CrewDayListDto.editableStreets(): List<CrewDayRequestDto> =
    if (!canEdit) {
        emptyList()
    } else {
        requests.filter { street ->
            street.ownOffers.all { listsOffer(it.id, it.requestId.orEmpty()) }
        }
    }

private val CrewDayMyOfferDto.forReview get() = can.confirm || group != null

/** Every distinct date this crew offered, followed by the one way to make a new offer. */
@Composable
private fun MyOffers(
    request: CrewDayRequestDto,
    busy: String?,
    /** Where there is more than one crew, the team an offer was made for is named. */
    teamNames: Map<String, String>?,
    onOffer: (() -> Unit)?,
    onCalendar: (String) -> Unit,
    onWithdraw: (String) -> Unit,
) {
    val offers = request.ownOffers
    if (request.askedAgain) CrewDayChip("They ask if you're still free", "warn")
    offers.forEach { offer ->
        OfferDate(offer, offers.size > 1)
        // Enough homes said yes: that is the news, not that it was sent.
        val news = offer.worksText?.takeIf { offer.ready }
        // An offer that is over has no end left to tell.
        val ends = offer.expiresText.takeIf { offer.status == "pending" }
        CrewDayStateCard(
            if (offer.can.confirm) "warn" else "info",
            news ?: offer.title ?: "Your offer for ${offer.dateText}",
            offer.text.takeUnless { offer.waitsForHomes },
            deadline = if (offer.can.confirm) offer.confirmByText?.let { "Answer by $it" } else ends,
        )
        offer.needsText?.takeIf(String::isNotBlank)?.let { CrewDayQuiet(it) }
        OfferTeam(offer, teamNames)
        if (offer.waitsForHomes) WhatHomesSay(offer, saidAbove = news != null) { onCalendar(offer.id) }
        // Where homes answer for themselves it would be read as their yeses.
        offer.fitsText?.takeUnless { offer.waitsForHomes }?.let { CrewDayQuiet(it) }
        if (offer.forReview) {
            CrewDayButton("Check your calendar", { onCalendar(offer.id) }, Modifier.testTag("crewDays.offer.calendar.${offer.id}"))
        }
        // Its time to answer doesn't run yet, but it can look at its calendar, and say no there.
        if (offer.waitsForPantopus && !offer.forReview) {
            CrewDayButton(
                "Check your calendar",
                { onCalendar(offer.id) },
                Modifier.testTag("crewDays.offer.calendar.${offer.id}"),
                CrewDayButtonStyle.Secondary,
            )
        }
        if (offer.can.withdraw) {
            CrewDayButton(
                "Take back my offer",
                { onWithdraw(offer.id) },
                Modifier.testTag("crewDays.offer.withdraw.${offer.id}"),
                CrewDayButtonStyle.Quiet,
                busy = busy == CrewDaysTabViewModel.WITHDRAW + offer.id,
            )
        }
    }
    onOffer?.let {
        CrewDayButton(
            if (offers.isEmpty()) "Make an offer" else "Make a new offer",
            it,
            Modifier.testTag("crewDays.offer.make"),
        )
    }
}

/** The crew's usual prices, by service. They change by saving them again from a new day's form. */
@Composable
private fun Templates(
    list: CrewDayListDto,
    busy: String?,
    onDelete: (String) -> Unit,
) {
    val templates = list.templates.orEmpty()
    if (templates.isEmpty() || !list.canEdit) return
    CrewDayCard(title = "Your usual prices", modifier = Modifier.testTag("crewDays.templates")) {
        templates.forEach { template ->
            val name = list.services.firstOrNull { it.key == template.service }?.label ?: template.service
            CrewDayHeading(name, style = semibold)
            CrewDayRows(
                template.priceOptions.map { CrewDayRowText(it.label, it.priceCents?.let(::crewDollars) ?: "Private quote") },
                lined = true,
            )
            CrewDayButton(
                "Delete these",
                { onDelete(template.service) },
                Modifier.testTag("crewDays.template.delete.${template.service}"),
                CrewDayButtonStyle.Quiet,
                busy = busy == CrewDaysTabViewModel.TEMPLATE + template.service,
            )
        }
        CrewDayQuiet("Use or replace them in the prices of a new day.")
    }
}

private fun monthName(key: String): String =
    if (key == "any") "Any time" else runCatching { YearMonth.parse(key).month.getDisplayName(TextStyle.FULL, Locale.US) }.getOrDefault(key)

@Composable
private fun CreateButton(
    businessId: String,
    actions: CrewDaysTabActions,
) = CrewDayButton(
    "Create a Crew Day",
    { actions.onCreate(businessId, null, false) },
    Modifier.testTag("crewDays.create"),
    CrewDayButtonStyle.Secondary,
    PantopusIcon.Plus,
)

/** What the first action is for, the same in every app. */
private const val GAP = "Offer guaranteed visits around the jobs you have. One home is enough."

@Composable
private fun FillButton(
    businessId: String,
    actions: CrewDaysTabActions,
) = CrewDayButton(
    "Fill a gap",
    { actions.onCreate(businessId, null, true) },
    Modifier.testTag("crewDays.fill"),
    icon = PantopusIcon.Clock,
)

/** While there is nothing yet: offering what is left of a day, and what a whole day is. */
@Composable
private fun FirstDay(
    businessId: String,
    actions: CrewDaysTabActions,
) {
    CrewDayCard(title = "Fill a gap") {
        CrewDayQuiet("$GAP Your other customers stay private.")
        FillButton(businessId, actions)
    }
    CrewDayCard(title = "Create a Crew Day") {
        CrewDayQuiet("Pick a street and a date, set your prices, then share one link or a card with a QR code.")
        CreateButton(businessId, actions)
    }
}

/** A day in the list: the date and the street first, then how many homes. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DayRow(
    day: CrewDayRowDto,
    onOpen: (CrewDayRowDto) -> Unit,
) {
    CrewDayRowCard({ onOpen(day) }, Modifier.testTag("crewDays.day.${day.id}")) {
        Text("${day.dateText}, ${day.streetLabel}", style = semibold, color = PantopusColors.appText)
        CrewDayQuiet(listOfNotNull(day.title, day.windowText, day.teamName).joinToString(", "))
        Text(
            if (day.state.key == "open") "${day.committed} of ${day.capacity} homes reserved" else day.state.title,
            style = PantopusTextStyle.small,
            color = PantopusColors.appTextStrong,
        )
        FlowRow(
            modifier = Modifier.padding(top = Spacing.s1),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            CrewDayChip(day.state.label, day.state.tone)
            if (day.needsReply > 0) CrewDayChip("${day.needsReply} ${if (day.needsReply == 1) "needs" else "need"} a reply", "warn")
        }
        day.state.formingProgress(day.committed, day.minHomes)?.let {
            CrewDayProgress(it, Modifier.padding(top = Spacing.s2), label = day.state.title)
        }
    }
}

/** The question before an offer is taken back that homes have answered. */
@Composable
private fun TakeBack(
    offerId: String?,
    busy: String?,
    problem: String?,
    onClose: () -> Unit,
    onTake: (String) -> Unit,
) {
    offerId ?: return
    WithdrawSheet(busy == CrewDaysTabViewModel.WITHDRAW + offerId, problem, onClose) { onTake(offerId) }
}

/** Where homes answer for themselves every yes goes with the offer, so taking it back asks first. */
private fun withdraw(
    request: CrewDayRequestDto,
    offerId: String,
    ask: (String) -> Unit,
    now: (String) -> Unit,
) {
    val offer = request.ownOffers.singleOrNull { it.id == offerId } ?: return
    if (offer.waitsForHomes) ask(offerId) else now(offerId)
}

private fun CrewDayListDto.tripFees(): String {
    val fee = feePct?.takeIf { canEdit } ?: return "Serve several homes on one trip."
    return "Serve several homes on one trip. For a customer new to you, Pantopus keeps ${percent(fee)} of the price before tax, " +
        "card processing included. One who paid you before has another rate."
}
