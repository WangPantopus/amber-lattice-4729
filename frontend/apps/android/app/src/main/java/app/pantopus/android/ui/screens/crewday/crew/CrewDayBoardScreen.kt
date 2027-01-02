package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayDetailDto
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.data.api.models.crewday.CrewDayMoneyDto
import app.pantopus.android.data.api.models.crewday.CrewDayProgressDto
import app.pantopus.android.data.api.models.crewday.CrewDayRouteDto
import app.pantopus.android.data.api.models.crewday.CrewDayStateDto
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.screens.crewday.ABOUT_THIS_DAY
import app.pantopus.android.ui.screens.crewday.AskPantopus
import app.pantopus.android.ui.screens.crewday.CrewDayAskLine
import app.pantopus.android.ui.screens.crewday.CrewDayAskSurface
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChip
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayCredit
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayPaused
import app.pantopus.android.ui.screens.crewday.CrewDayPill
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayProgress
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRefreshing
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.CrewDayUiState
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.loaded
import app.pantopus.android.ui.screens.crewday.semibold
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBarAction
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

data class CrewDayBoardActions(
    val onBack: () -> Unit,
    /** A home's own page; [step]: opened on one of its steps. */
    val onOpenHome: (homeId: String, step: String?) -> Unit,
    /** The report of one home's finished work. */
    val onReport: (businessId: String, homeId: String) -> Unit,
    val onEdit: () -> Unit,
    val onRepeat: () -> Unit,
    /** The invitation as homes will see it, before the day opens. */
    val onPreview: () -> Unit,
    val onOpenInvitation: (code: String) -> Unit,
    /** Every dollar of this day, by home. */
    val onStatement: () -> Unit,
    /** Ask Pantopus; null: no way there from here. */
    val onAskPantopus: AskPantopus? = null,
)

enum class CrewDayBoardSheet { Share, Confirm, Move, Message, Late, Team, Past, Cancel }

private const val DAY_REFRESH_MS = 30_000L

/** The server's words, for one that sends none. */
internal const val NOT_ON_ROUTE = "Not on the route yet"
private val ASKABLE = setOf("open", "in_progress")

@Composable
@Suppress("CyclomaticComplexMethod", "LongMethod")
fun CrewDayBoardScreen(
    actions: CrewDayBoardActions,
    /** What the page was opened for; null: the day itself. */
    first: CrewDayBoardSheet? = null,
    viewModel: CrewDayBoardViewModel = hiltViewModel(),
) {
    CrewCalendarPrompt(viewModel.calendarReview)
    val state by viewModel.state.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    var sheet by rememberSaveable { mutableStateOf(first) }
    var routeDate by rememberSaveable { mutableStateOf<String?>(null) }
    val day = state.loaded
    val guarded =
        actions.copy(
            onEdit = { if (viewModel.routeAvailable) actions.onEdit() },
            onRepeat = { if (viewModel.routeAvailable) actions.onRepeat() },
            onPreview = { if (viewModel.routeAvailable) actions.onPreview() },
            onStatement = { if (viewModel.routeAvailable) actions.onStatement() },
            onOpenInvitation = { if (viewModel.routeAvailable) actions.onOpenInvitation(it) },
            onOpenHome = { id, step -> if (viewModel.routeAvailable) actions.onOpenHome(id, step) },
            onReport = { business, id -> if (viewModel.routeAvailable) actions.onReport(business, id) },
        )
    LaunchedEffect(day) {
        if (!viewModel.routeAvailable) {
            sheet = null
            routeDate = null
        }
        // Sharing is all that is left to open for whoever only sees the money.
        if (day?.onlyMoney == true && sheet != CrewDayBoardSheet.Share) sheet = null
    }
    CrewDayRefreshing(DAY_REFRESH_MS) { viewModel.refresh(quiet = viewModel.state.value.loaded != null) }
    LaunchedEffect(Unit) {
        viewModel.done.collect { done ->
            if (!done.late || sheet == CrewDayBoardSheet.Late) sheet = null
            done.notice?.let(toast::success)
        }
    }

    fun open(next: CrewDayBoardSheet?) {
        if (!viewModel.routeAvailable) return
        viewModel.clearProblem()
        if (next == CrewDayBoardSheet.Team) viewModel.loadTeam()
        sheet = next
    }
    val route =
        day?.let {
            it.routes.firstOrNull {
                    r ->
                r.date == routeDate
            } ?: it.routes.firstOrNull { r -> r.done < r.total } ?: it.routes.firstOrNull()
        }
    CrewDayPage(
        title = "Crew Day",
        onBack = guarded.onBack,
        state = state,
        onRetry = viewModel::load,
        tag = "crewDay.board",
        toast = toast,
        crew = true,
        above = {
            if (viewModel.routeAvailable && (state as? CrewDayUiState.Error)?.closed != true) {
                CrewDayUnsentReports(guarded.onReport, viewModel.businessId)
                val unread by viewModel.unread.collectAsStateWithLifecycle()
                val offered = day?.routes.orEmpty().flatMap { it.stops }.filter { it.has(STOP) }.map { it.id }
                CrewDayWithoutSignal(unread, guarded.onReport, { it.dayId == viewModel.dayId && it.homeId !in offered })
            }
        },
        action =
            day?.takeIf { it.canEdit && it.editableFields.isNotEmpty() }?.let {
                ContentDetailTopBarAction(PantopusIcon.Pencil, "Edit this Crew Day", "crewDay.edit", onClick = guarded.onEdit)
            },
        secondaryAction =
            day?.takeIf { it.can.share && (it.canEdit || it.money != null) }?.let {
                ContentDetailTopBarAction(PantopusIcon.QrCode, "Share or print", "crewDay.sharePrint") { open(CrewDayBoardSheet.Share) }
            },
    ) { page ->
        // Whoever only works the route gets the route: no prices, no sharing, nothing to run.
        if (!page.canEdit && page.money == null) {
            CrewDayWorkerRoute(page, route, busy, problem, guarded, viewModel, onDate = { routeDate = it }) { open(CrewDayBoardSheet.Late) }
            return@CrewDayPage
        }
        CrewDayColumn(stands = page.state.key) {
            BoardHead(page)
            page.credits.forEach { CrewDayCredit(it) }
            page.couldGo?.text?.takeIf { it.isNotBlank() && page.rain == null }?.let {
                CrewDayCard(title = "Homes that need another day") { CrewDayQuiet(it) }
            }
            if (page.canEdit) CrewDayPaused(page.paidRoutes)
            if (sheet == null) CrewDayProblem(problem)
            OutOfReach(page, viewModel, guarded)
            BoardFirst(page, busy, guarded, viewModel, ::open)
            val onDay = page.onTheDay
            if (onDay && route != null && route.total + route.notYet.size > 0) {
                Route(page, route, busy, guarded, viewModel, onDate = { routeDate = it }, ::open)
            }
            // On the day, a stop is in the route above: listed once.
            val above = if (onDay && route != null) (route.stops + route.notYet).map { it.id }.toSet() else emptySet()
            val groups =
                page.groups.map {
                        group ->
                    group.copy(homes = group.homes.filter { it.id !in above })
                }.filter { it.homes.isNotEmpty() }
            groups.forEach { group ->
                Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    CrewDayHeading("${group.label} (${group.homes.size})")
                    group.homes.forEach { home -> HomeRow(home) { guarded.onOpenHome(home.id, null) } }
                }
            }
            // Whoever only sees the money isn't told of the homes, and so not that there are none.
            val empty = !page.onlyMoney && page.groups.all { it.homes.isEmpty() }
            if (empty && page.status == "open" && page.stands) {
                NoHomes(page) { open(CrewDayBoardSheet.Share) }
            }
            route?.let { RouteTime(it, severalDates = page.routes.size > 1) }
            // A day called off before any work has nothing to project.
            page.money?.takeUnless { page.calledOff && page.committed == 0 }?.let {
                Money(it, page.confirmed)
                if (it.homes > 0 || it.moved != null) {
                    CrewDayButton(
                        "See every dollar",
                        guarded.onStatement,
                        Modifier.testTag("crewDay.statement.open"),
                        CrewDayButtonStyle.Secondary,
                    )
                }
            }
            val picked = page.assignedUserIds.orEmpty()
            val team by viewModel.team.collectAsStateWithLifecycle()
            LaunchedEffect(picked) { if (page.canEdit && picked.isNotEmpty()) viewModel.loadTeam(asked = false) }
            val route =
                when {
                    !page.canEdit -> null
                    picked.isEmpty() -> "Nobody picked"
                    else -> team?.filter { it.id in picked }?.joinToString { it.name }?.ifEmpty { null }
                }
            ThisDay(page, route)
            if (page.status in ASKABLE) {
                // Whether it is worth it only for whoever sees money here.
                val question = if (page.money != null) "What's missing, and is it worth it?" else "What is this day waiting for?"
                CrewDayAskLine(CrewDayAskSurface.Day, page.id, ABOUT_THIS_DAY, question, guarded.onAskPantopus)
            }
            WalkUps(page, busy, problem, viewModel::setWalkUps)
            BoardMore(page, guarded, ::open)
        }
    }
    if (viewModel.routeAvailable && day != null && sheet != null) {
        CrewPane { CrewDayBoardSheets(sheet, day, route, viewModel, guarded, onClose = { open(null) }) }
    }
}

private const val CALLED_OFF = "called_off"
private val UNSURE = setOf(CALLED_OFF, "unsure", "moving")

/** Off for good: by the crew, or by Pantopus, whose day keeps its status a little longer. */
internal val CrewDayDetailDto.calledOff: Boolean get() = status == "cancelled" || state.key == CALLED_OFF

/** Its date is sure: nothing beside the server's words says so while they say otherwise. */
private val CrewDayDetailDto.stands: Boolean get() = status != "cancelled" && status != "done" && state.key !in UNSURE

/** The route is up: on the day, and from the evening before, when the addresses open. */
private val CrewDayDetailDto.onTheDay: Boolean
    get() = status == "in_progress" || routes.any { route -> route.stops.any { it.address != null } }

/** Read before the first address is opened: whoever opens one leaves a note. */
@Composable
internal fun AddressNote(day: CrewDayDetailDto) {
    // Only for whoever can open one: its planners and the people on the route, not somebody who only sees its money.
    day.addressNoteText?.takeIf { day.canEdit || day.onRoute }?.let {
        CrewDayIconLine(PantopusIcon.Lock, it, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
    }
}

/** Only servers predating confirm_with used the number of occupied spots. */
internal val CrewDayDetailDto.confirmHomes: Int?
    get() {
        if (!canEdit || !can.confirmEarly || hasTripConditions) return null
        if (status != "open" || confirmed) return null
        val offer = confirmWith?.takeUnless { it.legacy && "worth" in editableFields } ?: return null
        return (if (offer.legacy) committed else offer.homes).takeIf { it > 0 }
    }

/** Only fall back to filled spots when an older server sends no count for the title. */
internal fun CrewDayStateDto.formingProgress(
    committed: Int,
    minimum: Int?,
): CrewDayProgressDto? {
    if (key != "forming") return null
    progress?.takeIf { it.of > 0 }?.let { return CrewDayProgressDto(it.done.coerceIn(0, it.of), it.of) }
    return minimum?.let { CrewDayProgressDto(minOf(committed, it), it) }
}

@Composable
private fun BoardHead(day: CrewDayDetailDto) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CrewDayHeading(day.title, style = PantopusTextStyle.h2)
        CrewDayIconLine(PantopusIcon.CalendarDays, "${day.dateText}, ${day.windowText}")
        CrewDayChip(day.state.label, day.state.tone)
        AddressNote(day)
    }
    val progress = if (day.hasTripConditions) null else day.state.formingProgress(day.confirmHomes ?: day.committed, day.publicMinimum)
    CrewDayStateCard(
        day.state.tone,
        day.state.title,
        day.state.body,
        deadline = day.state.deadlineLine,
        content = progress?.let { { CrewDayProgress(it, label = day.state.title) } },
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun BoardFirst(
    day: CrewDayDetailDto,
    busy: String?,
    actions: CrewDayBoardActions,
    viewModel: CrewDayBoardViewModel,
    onSheet: (CrewDayBoardSheet) -> Unit,
) {
    if (day.can.open) {
        CrewDayButton(
            if (day.status == "awaiting_crew") "Look it over and approve" else "Preview and open",
            actions.onPreview,
            Modifier.testTag("crewDay.preview"),
            enabled = busy == null,
        )
    }
    day.confirmHomes?.let { count ->
        val needsCount by viewModel.needsCount.collectAsStateWithLifecycle()
        if (needsCount) {
            CheckCountButton(viewModel, busy)
        } else {
            val words = day.confirmWith?.button?.takeIf(String::isNotBlank) ?: "Confirm with ${homes(count)}"
            CrewDayButton(words, { onSheet(CrewDayBoardSheet.Confirm) }, Modifier.testTag("crewDay.confirm"), enabled = busy == null)
            day.confirmWith?.fixingText?.takeUnless { it in day.state.body.orEmpty() }?.let { CrewDayQuiet(it) }
        }
    }
    day.rain?.let { rain ->
        CrewDayCard(title = "Answers to the new dates") {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                CrewDayChip("${rain.accepted} accepted", "good")
                CrewDayChip("${rain.waiting} waiting", "warn")
                CrewDayChip("${rain.declined} declined")
            }
            CrewDayQuiet("Homes answer by ${rain.deadlineText.orEmpty()}. No answer releases that spot, free.")
            day.couldGo?.text?.takeIf(String::isNotBlank)?.let { CrewDayQuiet(it) }
        }
    }
}

/** A home in a list: its street once it is open, where it stands, and its price once. */
@Composable
internal fun HomeRow(
    home: CrewDayHomeDto,
    modifier: Modifier = Modifier,
    at: Int? = null,
    onOpen: () -> Unit,
) {
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .heightIn(min = 56.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .clickable(role = Role.Button, onClick = onOpen)
                .padding(Spacing.s3)
                .testTag("crewDay.home.${home.id}"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        at?.let {
            Box(Modifier.size(28.dp).clip(CircleShape).background(PantopusColors.businessBg), contentAlignment = Alignment.Center) {
                Text("$it", style = PantopusTextStyle.small, color = PantopusColors.business)
            }
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(home.address?.line ?: home.label, style = semibold, color = PantopusColors.appText)
            val price = home.priceCents?.let(::crewDollars)
            val line = home.state.line.orEmpty()
            CrewDayQuiet(listOfNotNull(home.details, price?.takeUnless { it in line }).filter(String::isNotBlank).joinToString(", "))
            if (line.isNotEmpty()) Text(line, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong)
            home.movedText?.takeUnless { it == home.state.label }?.let { CrewDayQuiet(it) }
            home.aboutText?.let { about -> home.minutes?.let { CrewDayQuiet("$about, $it minutes") } }
            Row(modifier = Modifier.padding(top = Spacing.s1), horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                CrewDayChip(home.state.label, home.state.tone)
                if (home.unread) CrewDayChip("New message", "info")
            }
        }
        PantopusIconImage(PantopusIcon.ChevronRight, null, size = 18.dp, tint = PantopusColors.appTextMuted)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
@Suppress("LongParameterList")
private fun Route(
    day: CrewDayDetailDto,
    route: CrewDayRouteDto,
    busy: String?,
    actions: CrewDayBoardActions,
    viewModel: CrewDayBoardViewModel,
    onDate: (String) -> Unit,
    onSheet: (CrewDayBoardSheet) -> Unit,
) {
    val held by viewModel.held.collectAsStateWithLifecycle()
    val next = route.nextStop(held)
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        if (next != null) {
            StopCard(
                next.first,
                next.second,
                CrewDayStopPlace(route.stops.indexOf(next.first) + 1, route.stops.size),
                busy,
                onOpen = { actions.onOpenHome(next.first.id, null) },
                onStep = stopSteps(next.first, day, actions, viewModel),
            )
        }
        Column {
            CrewDayHeading("Route", style = PantopusTextStyle.h3)
            CrewDayQuiet("${route.done} of ${route.total} reported done")
        }
        if (day.routes.size > 1) {
            FlowRow(
                modifier = Modifier.selectableGroup(),
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                verticalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                day.routes.forEach { CrewDayPill("${it.dateText} (${it.total})", it.date == route.date, { onDate(it.date) }) }
            }
        }
        // Someone who isn't on the route gets its homes with nothing to do; once all are done there is nothing to order.
        val canOrder = route.stops.size > 1 && route.done < route.total && route.stops.any { it.actions.isNotEmpty() }
        route.stops.forEachIndexed { at, home ->
            Column {
                HomeRow(home, at = at + 1) { actions.onOpenHome(home.id, null) }
                if (canOrder) {
                    MoveStop(home, at, route.stops.size, enabled = busy == null) { to ->
                        val ids = route.stops.map { it.id }.toMutableList()
                        ids.add(to, ids.removeAt(at))
                        viewModel.setOrder(ids)
                    }
                }
            }
        }
        if (route.notYet.isNotEmpty()) {
            CrewDayHeading(route.notOnRouteText ?: NOT_ON_ROUTE)
            route.notYet.forEach { home -> HomeRow(home) { actions.onOpenHome(home.id, null) } }
        }
        if (route.done < route.total) {
            CrewDayButton(
                "Running late",
                { onSheet(CrewDayBoardSheet.Late) },
                style = CrewDayButtonStyle.Secondary,
                icon = PantopusIcon.Clock,
            )
        }
    }
}

/** Moves a stop earlier or later, one place at a time: no dragging needed. */
@Composable
internal fun MoveStop(
    home: CrewDayHomeDto,
    at: Int,
    count: Int,
    enabled: Boolean,
    onMove: (Int) -> Unit,
) {
    val name = home.address?.line ?: home.label
    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
        listOf(
            Triple(PantopusIcon.ArrowUp, "Move $name earlier", at - 1),
            Triple(PantopusIcon.ArrowDown, "Move $name later", at + 1),
        ).forEach {
                (icon, words, to) ->
            val can = enabled && to in 0 until count
            Box(
                modifier = Modifier.size(48.dp).alpha(if (can) 1f else FADED).clickable(enabled = can, role = Role.Button) { onMove(to) },
                contentAlignment = Alignment.Center,
            ) { PantopusIconImage(icon, words, size = 20.dp, tint = PantopusColors.appTextSecondary) }
        }
    }
}

private const val FADED = 0.3f

@Composable
private fun NoHomes(
    day: CrewDayDetailDto,
    onShare: () -> Unit,
) {
    CrewDayCard(title = "No homes yet") {
        val opened = day.invitationsOpened
        val seen = if (opened > 0) " The invitation was opened $opened ${if (opened == 1) "time" else "times"}." else ""
        CrewDayQuiet("Share the link or hang printed cards on the street.$seen")
        CrewDayButton("Share or print", onShare, icon = PantopusIcon.QrCode)
    }
}

/** The server's own words in the statement. */
internal const val TAX_WITHHELD = "Sales tax, collected by Pantopus"

/** A percent only where it is true for every home of the day; the amount is the server's own. */
private fun CrewDayMoneyDto.feeRows(): List<CrewDayRowText> {
    val rate = feePct?.takeIf { !feeMixed && it > 0 }?.let { " (${percent(it)} before tax)" }.orEmpty()
    val commission = commissionCents
    val card = cardFeeCents
    if (commission != null && card != null) {
        return listOfNotNull(
            CrewDayRowText("Pantopus fee$rate", crewDollars(-commission)),
            CrewDayRowText("Card fees", crewDollars(-card)).takeIf { card > 0 },
        )
    }
    // Added up by the server. Only from homes that Pantopus brought is all of it Pantopus's, which pays for the card there.
    val ours = feeCents == 0 || (rates.isNotEmpty() && rates.all { it.basis == "pantopus" })
    return listOf(CrewDayRowText(if (ours) "Pantopus fee$rate" else "Pantopus fee and card fees", crewDollars(-feeCents)))
}

/** Projected, collected and paid out are three different things, and are never shown as one. */
@Composable
private fun Money(
    money: CrewDayMoneyDto,
    confirmed: Boolean,
) {
    val real =
        listOf(
            "Collected from homes" to money.collectedCents,
            "On its way to you" to money.awaitingPayoutCents,
            "Paid out to you" to money.paidOutCents,
            "In review, not charged yet" to money.inReviewCents,
            "Paused with support" to money.pausedCents,
            NOT_ON_ROUTE to maxOf(money.offRouteCents, money.cardProblemCents),
            "Refunded" to money.refundedCents,
        )
    val ink = PantopusColors.appTextInverse
    // No "$0" for what nobody can say yet.
    val counted = money.homes - money.stoppedHomes - (money.waiting?.homes ?: 0)
    val known = money.working?.all != true && (money.waiting == null || counted > 0)
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.businessDark)
                .padding(Spacing.s4)
                .testTag("crewDay.money"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.semantics(mergeDescendants = true) {}) {
            Text("Projected for you", style = PantopusTextStyle.small, color = ink)
            if (known) Text(crewDollars(money.projectedNetCents), style = PantopusTextStyle.h1, color = ink)
            Text(
                "${homes(counted)} at agreed prices" + if (confirmed) "" else ", if the day goes ahead",
                style = PantopusTextStyle.small,
                color = ink,
            )
            if (money.stoppedHomes > 0) {
                Text(
                    "Without ${homes(money.stoppedHomes)} where work stopped, until a price is agreed.",
                    style = PantopusTextStyle.small,
                    color = ink,
                )
            }
        }
        HorizontalDivider(color = ink.copy(alpha = FADED))
        if (known) {
            CrewDayRows(
                listOf(CrewDayRowText("Homes pay", crewDollars(money.customerTotalCents))) + money.feeRows() +
                    listOfNotNull(money.taxWithheldCents.takeIf { it > 0 }?.let { CrewDayRowText(TAX_WITHHELD, crewDollars(-it)) }),
                ink = ink,
                quiet = ink,
            )
        }
        // Each rate in the server's words: who pays the card's fee goes with it.
        money.rates.filter { it.text.isNotBlank() }.forEach { Text(it.text, style = PantopusTextStyle.small, color = ink) }
        money.moved?.text?.let { Text(it, style = PantopusTextStyle.small, color = ink) }
        money.working?.text?.let { Text(it, style = PantopusTextStyle.small, color = ink) }
        money.waiting?.text?.takeIf(String::isNotBlank)?.let { Text(it, style = PantopusTextStyle.small, color = ink) }
        HorizontalDivider(color = ink.copy(alpha = FADED))
        if (real.any { it.second > 0 }) {
            CrewDayRows(
                real.filterIndexed { at, (_, cents) -> at == 0 || cents > 0 }.map { CrewDayRowText(it.first, crewDollars(it.second)) },
                ink = ink,
                quiet = ink,
            )
        } else {
            Text("Nothing is collected until the work is done and reviewed.", style = PantopusTextStyle.small, color = ink)
        }
    }
}

/** A day that is over, called off or not sure doesn't say that it goes ahead or when booking closes. */
@Composable
private fun ThisDay(
    day: CrewDayDetailDto,
    route: String?,
) {
    val ahead =
        when {
            day.confirmed -> "Yes"
            day.hasTripConditions -> day.publicCondition
            day.commitment == "guaranteed" -> "Guaranteed"
            else ->
                day.publicMinimum?.let {
                    "With $it homes" +
                        day.decideByText?.let {
                                by ->
                            ", by $by"
                        }.orEmpty()
                } ?: day.publicCondition
        }
    CrewDayCard(title = "This day") {
        CrewDayRows(
            listOfNotNull(
                CrewDayRowText("Spots", "${day.committed} of ${day.capacity} filled").takeUnless { day.calledOff },
                CrewDayRowText("Goes ahead", ahead).takeIf { day.stands },
                CrewDayRowText("Booking closes", day.bookingClosesText.orEmpty()).takeIf { day.stands },
                day.rainDate?.let { CrewDayRowText("Rain date", "${it.dateText}, ${it.windowText}") }.takeIf { day.stands },
                CrewDayRowText("Found by", if (day.discoverable) "Link and people nearby" else "Link only"),
                CrewDayRowText("Invitation opened", "${day.invitationsOpened} ${if (day.invitationsOpened == 1) "time" else "times"}"),
                route?.let { CrewDayRowText("Works the route", it) },
            ),
        )
        day.taxText?.takeIf { day.canEdit }?.let { CrewDayQuiet(it) }
        day.places?.text?.takeIf(String::isNotBlank)?.let { CrewDayQuiet(it) }
        day.mix?.text?.takeIf(String::isNotBlank)?.let { CrewDayQuiet(it) }
        SavingsWaiting(day.priceOptions.orEmpty())
    }
    day.team?.let { CrewDayDayTeam(it) }
}

@Composable
private fun BoardMore(
    day: CrewDayDetailDto,
    actions: CrewDayBoardActions,
    onSheet: (CrewDayBoardSheet) -> Unit,
) {
    val can = day.can
    val second = CrewDayButtonStyle.Secondary
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        if (can.messageAll) {
            CrewDayButton("Message every home", { onSheet(CrewDayBoardSheet.Message) }, style = second, icon = PantopusIcon.MessageSquare)
        }
        if (can.move) {
            CrewDayButton(
                day.onlyRainDate?.let { "Move to ${it.dateText}" } ?: "Move for rain",
                { onSheet(CrewDayBoardSheet.Move) },
                Modifier.testTag("crewDay.move"),
                second,
                PantopusIcon.CloudRain,
            )
        }
        if (day.canEdit) {
            CrewDayButton(
                "Who works this route",
                { onSheet(CrewDayBoardSheet.Team) },
                style = second,
                icon = PantopusIcon.Users,
            )
        }
        if (day.pastCustomers > 0) {
            CrewDayButton(
                "Invite past customers nearby (${day.pastCustomers})",
                { onSheet(CrewDayBoardSheet.Past) },
                Modifier.testTag("crewDay.past.open"),
                second,
                PantopusIcon.UserPlus,
            )
        }
        if (can.repeat) {
            CrewDayButton(
                "Repeat this route",
                actions.onRepeat,
                Modifier.testTag("crewDay.repeat"),
                second,
                PantopusIcon.ArrowsRepeat,
            )
        }
        if (can.cancel) {
            CrewDayButton(
                "Call off this day",
                { onSheet(CrewDayBoardSheet.Cancel) },
                Modifier.testTag("crewDay.callOff"),
                CrewDayButtonStyle.Quiet,
            )
        }
    }
}
