@file:Suppress("PackageNaming", "TooManyFunctions", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.work

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.ai.AICareControlDto
import app.pantopus.android.data.api.models.deals.DealLevelDto
import app.pantopus.android.data.api.models.deals.DealMatchDto
import app.pantopus.android.data.api.models.deals.DealPageResponse
import app.pantopus.android.data.api.models.deals.DealYesDto
import app.pantopus.android.data.api.models.deals.LabeledValueDto
import app.pantopus.android.data.deals.IdentityBack
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionFact
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealBadge
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealFooter
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealProgressCard
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealTrail
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.WhatYouAllow
import app.pantopus.android.ui.screens.deals.WhatYouGet
import app.pantopus.android.ui.screens.deals.bid.otherClockName
import app.pantopus.android.ui.screens.deals.compare.BeforeBooking
import app.pantopus.android.ui.screens.deals.compare.BookingRoutes
import app.pantopus.android.ui.screens.deals.hold.HoursEnded
import app.pantopus.android.ui.screens.deals.hold.SearchPermission
import app.pantopus.android.ui.screens.deals.learning.StartedByRepeat
import app.pantopus.android.ui.screens.deals.learning.WeekendSchedule
import app.pantopus.android.ui.screens.deals.talk.TalkWriterSheets
import app.pantopus.android.ui.screens.deals.verified.BothVerified
import app.pantopus.android.ui.screens.deals.verified.VerifyWays
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.screens.settings.rules.CareQuestion
import app.pantopus.android.ui.screens.settings.rules.rememberCarePull
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon

class DealRoutes(
    val onBack: () -> Unit,
    /** A task, or Compare bids. */
    val onOpenLink: (String) -> Unit,
    val onEditSearch: (dealId: String) -> Unit,
    /** The one sheet, for a poster's task. */
    val onEditInstructions: (gigId: String) -> Unit,
    val verify: VerifyWays,
    /** A discussion about a task, by the task and its own id. */
    val onTalk: (gigId: String, talkId: String) -> Unit,
    val onPayouts: () -> Unit,
    /** "Plan my weekend", with what is saved. */
    val onEditPlan: (dealId: String) -> Unit,
    /** What Pantopus may book by itself for a poster's task, and in which hours. */
    val booking: BookingRoutes,
)

/** A deal's own page: the jobs that fit a search (15), a search with none yet (16), or a comparison of bids. */
@Composable
@Suppress("CyclomaticComplexMethod")
fun DealScreen(
    routes: DealRoutes,
    viewModel: DealViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    var asksKind by rememberSaveable { mutableStateOf<String?>(null) }
    val page = ui.page
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.shown() }
    LifecycleStartEffect(Unit) {
        viewModel.follow()
        onStopOrDispose { viewModel.unfollow() }
    }
    LaunchedEffect(ui.closed) { if (ui.closed) routes.onBack() }
    val edit: () -> Unit = {
        if (page != null) {
            when {
                page.terms.plan != null -> routes.onEditPlan(page.id)
                page.isHelper -> routes.onEditSearch(page.id)
                else -> page.terms.gigId?.let(routes.onEditInstructions)
            }
        }
    }
    val press: (AICareControlDto) -> Unit = { control ->
        when {
            control.kind == DealControls.OPEN || control.kind == DealControls.TALK -> control.link?.let(routes.onOpenLink)
            control.kind == DealControls.EDIT -> edit()
            control.kind == DealControls.RESUME -> viewModel.reviewAgain()
            control.confirm != null -> asksKind = control.kind
            else -> viewModel.run(control)
        }
    }
    CarePage(
        title = page?.title ?: "Your search".takeIf { ui.loading }.orEmpty(),
        onBack = routes.onBack,
        modifier = Modifier.testTag("deal.page"),
        pull = rememberCarePull(ui.loading, viewModel::load),
        footer = { page?.let { DealBar(it, ui, online, press) } },
    ) {
        ui.said?.let { DealSaid(it, Modifier.testTag("deal.said")) }
        page?.blocked?.takeIf { it.needs.isNotEmpty() }?.let {
            BothVerified(it.line, it.needs, IdentityBack.Deal(page.id), routes.verify, online, onRead = viewModel::load)
        }
        when {
            page != null -> DealBody(page, ui, online, routes, press, viewModel)
            ui.gone ->
                DealGroup {
                    DealCard("This is no longer here", "It was deleted, or it has finished.", Modifier.testTag("deal.gone"))
                    CareButton("Back", routes.onBack, Modifier.fillMaxWidth(), kind = CareButtonKind.Outlined)
                }
            ui.failed -> DealCouldntLoad(viewModel::load, busy = ui.loading)
            else -> CareRowsPlaceholder(rows = 4)
        }
    }
    val asked = page?.offered?.firstOrNull { it.kind == asksKind }
    asked?.confirm?.let { words ->
        CareQuestion(
            words,
            onYes = {
                asksKind = null
                viewModel.run(asked)
            },
            onNo = { asksKind = null },
            destructive = asked.style == "destructive",
        )
    }
    LaunchedEffect(ui.openTalk) {
        ui.openTalk?.let {
            viewModel.talkOpened()
            page?.terms?.gigId?.let { gigId -> routes.onTalk(gigId, it) }
        }
    }
    TalkWriterSheets(viewModel.beginner.writer, online, onPayouts = routes.onPayouts)
    ui.review?.let { ReviewAgainSheet(it, online, onStart = viewModel::startAgain, onEdit = edit, onClose = viewModel::closeReview) }
}

/** A weekend plan says it in its own line, beside what is booked. */
private val DealPageResponse.nothingYet: Boolean get() = none != null && matches.isEmpty() && schedule == null

/** What stands in the bar: with jobs, "Pause this search"; with none yet, "Change search" and "Stop" (15, 16). */
@Composable
private fun DealBar(
    page: DealPageResponse,
    ui: DealUi,
    online: Boolean,
    press: (AICareControlDto) -> Unit,
) {
    val (first, second) = page.barControls()
    val action: (AICareControlDto, String) -> DealAction = { control, label ->
        val opens = control.kind == DealControls.OPEN
        DealAction(label, {
            press(control)
        }, enabled = ui.working == null && (online || opens), busy = ui.working == control.kind, tag = "deal.${control.kind}")
    }
    DealFooter(
        primary = first?.let { action(it, it.label) },
        quiet = second?.let { action(it, if (page.nothingYet && it.kind == DealControls.END) "Stop" else it.label) },
        why = "You’re offline. This can’t be changed right now.".takeIf { !online && first != null },
    )
}

private fun DealPageResponse.barControls(): Pair<AICareControlDto?, AICareControlDto?> {
    val by = offered.associateBy { it.kind }
    return when {
        state == DealPageResponse.OVER -> null to by[DealControls.DELETE]
        // The one filled button of a weekend is the job to look at; pausing stands with the others at the end.
        schedule != null -> null to by[DealControls.EDIT]
        !isKnown -> null to null
        by[DealControls.RESUME] != null -> by[DealControls.RESUME] to by[DealControls.EDIT]
        nothingYet -> by[DealControls.EDIT] to by[DealControls.END]
        isHelper -> (by[DealControls.PAUSE] ?: by[DealControls.EDIT]) to by[DealControls.EDIT].takeIf { DealControls.PAUSE in by }
        // What speaks for them can be stopped at once; what only compares leads to the bids first (25).
        level == DealLevelDto.NEGOTIATE && DealControls.PAUSE in by -> by[DealControls.PAUSE] to by[DealControls.EDIT]
        else -> by[DealControls.OPEN] to (by[DealControls.PAUSE] ?: by[DealControls.EDIT])
    }
}

@Composable
@Suppress("CyclomaticComplexMethod")
private fun DealBody(
    page: DealPageResponse,
    ui: DealUi,
    online: Boolean,
    routes: DealRoutes,
    press: (AICareControlDto) -> Unit,
    viewModel: DealViewModel,
) {
    val (fits, ask) = page.matches.partition { it.fit != "ask" }
    val none = page.none
    page.repeat?.let { StartedByRepeat(it, routes.onOpenLink) }
    if (page.isHelper && page.state == DealPageResponse.ON) {
        DealProgressCard(page.progress, Modifier.testTag("deal.progress"))
        SaidYes(page.yeses, routes.onOpenLink)
        DealTalks(page, routes.onOpenLink)
    }
    page.schedule?.let { WeekendSchedule(it, page.statusLine, routes.onOpenLink) }
    when {
        page.state != DealPageResponse.ON || !page.isHelper -> Standing(page, ui, online, routes, viewModel)
        page.nothingYet && none != null -> {
            DealGroup {
                DealHeading(none.title, Modifier.testTag("deal.none"))
                if ("home" in none.title) {
                    DealCard(
                        "Add your home",
                        "I measure how far a job is from there.",
                        tone = DealTone.Warn,
                        onClick = { routes.verify.onAddHome(false) },
                    )
                } else {
                    DealCard(none.line.orEmpty(), ONCE_A_DAY, tone = DealTone.Info)
                }
            }
            YourSearch(page)
        }
        else -> {
            if (fits.isNotEmpty()) {
                DealGroup(Modifier.testTag("deal.matches")) {
                    DealHeading(if (page.schedule != null) "Everything that fits" else page.matchesLine.orEmpty())
                    fits.forEach { MatchCard(it, routes.onOpenLink) }
                }
            }
            if (ask.isNotEmpty()) {
                DealGroup(Modifier.testTag("deal.askFirst")) {
                    if (fits.isEmpty()) none?.let { DealHeading(it.title) }
                    DealLabel("Ask first")
                    ask.forEach { MatchCard(it, routes.onOpenLink) }
                }
            }
            (page.matchesNote ?: page.promise)?.let { DealNote(it, Modifier.testTag("deal.until")) }
            YourSearch(page)
        }
    }
    WhoseClock(page)
    DealTrail(page.history, Modifier.testTag("deal.history"))
    MoreControls(page, ui, online, press)
}

private const val ONCE_A_DAY = "You hear of new jobs at most once a day, and only when something new fits."
private const val NEVER_WIDER = "I never widen the distance or lower your minimum by myself."

/** A comparison's times are at the task, a search's at the helper's own home. */
@Composable
private fun WhoseClock(page: DealPageResponse) {
    val clock = page.terms.zone.takeIf { page.isKnown }.otherClockName() ?: return
    DealNote(if (page.isHelper) "Times are at your home: $clock." else DealWords.atTheTask(clock), Modifier.testTag("deal.clock"))
}

/** Paused or over, and every comparison: where it stands, in the server's words. */
@Composable
private fun Standing(
    page: DealPageResponse,
    ui: DealUi,
    online: Boolean,
    routes: DealRoutes,
    viewModel: DealViewModel,
) {
    DealGroup {
        page.statusLine?.let { DealLabel(it.lowercase().replaceFirstChar { c -> c.uppercase() }, Modifier.testTag("deal.status")) }
        page.sentence?.let { DealHeading(it) }
        DealProgressCard(page.progress, Modifier.testTag("deal.progress"))
        page.line?.let {
            DealCard(
                it,
                null,
                Modifier.testTag("deal.line"),
                tone = if (page.state == DealPageResponse.ON) DealTone.Info else DealTone.Plain,
            )
        }
    }
    BookingAllowed(page, ui, online, routes, viewModel)
    WouldOffer(page.wouldOffer, ui.opening, viewModel::look)
    if (page.isHelper) SaidYes(page.yeses, routes.onOpenLink)
    DealTalks(page, routes.onOpenLink)
    val rows = page.summary.ifEmpty { page.rows }
    if (page.state != DealPageResponse.OVER) DealRows(rows, Modifier.testTag("deal.summary"))
    // Its line can end with the same words.
    page.promise?.takeIf { page.state == DealPageResponse.ON && it !in page.line.orEmpty() }?.let { DealNote(it) }
}

/** A poster's: what Pantopus may book by itself, what that waits for, or that it can be allowed (21-hiring-hold-contract.md). */
@Composable
private fun BookingAllowed(
    page: DealPageResponse,
    ui: DealUi,
    online: Boolean,
    routes: DealRoutes,
    viewModel: DealViewModel,
) {
    page.beforeBooking?.let { BeforeBooking(it, routes.booking.onHours) }
    val permission = page.permission
    if (permission == null) {
        ui.hoursEnd?.let { HoursEnded(it) }
        return
    }
    SearchPermission(
        permission,
        ui.permissionSaid,
        ui.hoursEnd,
        onOpen = { routes.booking.onPermission(page.id, page.terms.gigId) },
        onHours = { routes.booking.onHours(page.id) },
        onTakeBack = viewModel::takeBack.takeIf { online && ui.working == null },
    )
    if (permission.hours == null) ui.hoursEnd?.let { HoursEnded(it) }
}

/** What Pantopus said yes to for a helper, also while the search is paused or over. The poster still picks, and each can be withdrawn. */
@Composable
private fun SaidYes(
    yeses: List<DealYesDto>,
    onOpen: (String) -> Unit,
) {
    // The poster still picks; what they picked was accepted.
    val (accepted, waiting) = yeses.partition { it.state == BOOKED }
    Yeses("Offers I’ve accepted for you", accepted, onOpen)
    Yeses("I said yes. The poster picks.", waiting, onOpen)
}

private const val BOOKED = "booked"

@Composable
private fun Yeses(
    heading: String,
    yeses: List<DealYesDto>,
    onOpen: (String) -> Unit,
) {
    if (yeses.isEmpty()) return
    DealGroup(Modifier.testTag("deal.yeses")) {
        DealLabel(heading)
        yeses.forEach { yes ->
            DealCard(
                yes.title,
                yes.line,
                Modifier.testTag("deal.yes.${yes.bidId}"),
                onClick = yes.link?.let { link -> { onOpen(link) } },
            ) {
                DealBadge(yes.badge)
                DealNote(yes.stateLine)
            }
        }
    }
}

@Composable
private fun YourSearch(page: DealPageResponse) =
    DealGroup {
        DealLabel(if (page.schedule != null) "Your plan" else "Your search")
        DealRows(page.summary, Modifier.testTag("deal.summary"))
        DealNote(NEVER_WIDER)
    }

/** One open task that fits. A tap opens the task; nothing is sent from here. */
@Composable
private fun MatchCard(
    match: DealMatchDto,
    onOpen: (String) -> Unit,
) = DealCard(
    match.title,
    listOfNotNull(match.whenLine, match.placeLine).joinToString(" · "),
    Modifier.testTag("deal.match"),
    onClick = match.link?.let { link -> { onOpen(link) } },
) {
    val why = match.why
    val said =
        buildAnnotatedString {
            if (why != null) {
                append(why)
            } else {
                match.priceLine?.let { append("$it. ") }
                match.payLine?.let {
                    // Green is for pay that is known; what a bid would have to be is only said.
                    val known = SpanStyle(color = PantopusColors.success, fontWeight = FontWeight.SemiBold)
                    if (it.startsWith("About")) withStyle(known) { append(it) } else append(it)
                }
            }
        }
    if (said.isNotBlank()) Text(said, fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary)
}

/** The buttons that aren't in the bar. */
@Composable
private fun MoreControls(
    page: DealPageResponse,
    ui: DealUi,
    online: Boolean,
    press: (AICareControlDto) -> Unit,
) {
    val (first, second) = page.barControls()
    // "See matching jobs" leads to this page itself.
    val rest = page.offered.filter { it != first && it != second && (it.kind != DealControls.OPEN || !page.isHelper) }
    if (rest.isEmpty()) return
    DealGroup {
        rest.forEach { control ->
            CareButton(
                control.label,
                { press(control) },
                Modifier.fillMaxWidth().testTag("deal.${control.kind}"),
                kind = if (control.style == "destructive") CareButtonKind.Destructive else CareButtonKind.Outlined,
                enabled = ui.working == null && (online || control.kind in setOf(DealControls.OPEN, DealControls.TALK)),
                busy = ui.working == control.kind,
            )
        }
    }
}

/** What it would do once it starts again: nothing runs before the button (contract section 11). */
@Composable
private fun ReviewAgainSheet(
    review: ReviewAgainUi,
    online: Boolean,
    onStart: () -> Unit,
    onEdit: () -> Unit,
    onClose: () -> Unit,
) {
    val shown = review.preview
    val warning = review.failed ?: "You’re offline, so it can’t start right now.".takeIf { !online }
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.Sparkles,
                tone = CareTone.Sky,
                title = "Review and start again",
                subtitle = shown?.title ?: "One moment…".takeIf { review.busy },
                warning = warning?.let { DecisionFact(PantopusIcon.AlertCircle, it) },
                primary =
                    DecisionButton(
                        "Start again",
                        "start",
                        busy = review.busy && shown != null,
                        enabled = shown?.cardId != null && online && !review.busy,
                    ),
                quiet = listOf(DecisionButton("Change it first", "edit", enabled = !review.busy)),
            ),
        onButton = {
            if (it.key == "start") {
                onStart()
            } else {
                onClose()
                onEdit()
            }
        },
        onClose = onClose,
        picture = {
            if (shown != null) {
                DealGroup {
                    DealRows(shown.summary.map { LabeledValueDto(it.label, it.value) }, Modifier.testTag("deal.review.summary"))
                    review.problems.forEach { DealProblem(it.line) }
                    // Whole and word for word before the button, as when it was first given.
                    WhatYouGet(shown.get, settled = true)
                    WhatYouAllow(shown, settled = true, ends = shown.endsLine)
                }
            } else if (review.busy) {
                CareRowsPlaceholder(rows = 2)
            }
        },
    )
}
