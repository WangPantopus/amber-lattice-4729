package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayActionDto
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayCaution
import app.pantopus.android.ui.screens.crewday.CrewDayChip
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayDamageNoted
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayPackageCard
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayPhotoOut
import app.pantopus.android.ui.screens.crewday.CrewDayPhotos
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRefreshing
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDayShownPhotos
import app.pantopus.android.ui.screens.crewday.CrewDayThread
import app.pantopus.android.ui.screens.crewday.CrewDayUiState
import app.pantopus.android.ui.screens.crewday.LocalCrewDayPhotoOut
import app.pantopus.android.ui.screens.crewday.crewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.loaded
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.launch

@OptIn(ExperimentalFoundationApi::class)
@Composable
@Suppress("CyclomaticComplexMethod", "LongMethod")
fun CrewDayHomeScreen(
    onBack: () -> Unit,
    /** The step it was opened for, by a notice or an older link. */
    step: String?,
    /** The report of the finished work, a page of its own. */
    onReport: (businessId: String, homeId: String) -> Unit,
    viewModel: CrewDayHomeViewModel = hiltViewModel(),
) {
    CrewCalendarPrompt(viewModel.calendarReview)
    val state by viewModel.state.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val held by viewModel.held.collectAsStateWithLifecycle()
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    val scope = rememberCoroutineScope()
    var sheet by rememberSaveable { mutableStateOf(step?.takeIf { it in CREW_SHEETS }) }
    var reporting by rememberSaveable { mutableStateOf(step == CrewDayHomeViewModel.DONE) }

    fun openReport(
        business: String,
        id: String,
    ) {
        if (viewModel.mayOpenReport()) onReport(business, id)
    }

    fun report(home: CrewDayHomeDto) {
        scope.launch {
            if (viewModel.beginReport(home)) onReport(viewModel.businessId, home.id)
        }
    }
    val thread = remember { BringIntoViewRequester() }
    var talking by rememberSaveable { mutableStateOf(step == CrewDayHomeViewModel.MESSAGE) }
    val opened = state.loaded
    LaunchedEffect(opened?.id) {
        if (reporting && opened != null) {
            reporting = false
            if (opened.has(CrewDayHomeViewModel.DONE)) report(opened)
        }
        if (talking && opened != null) {
            talking = false
            // Once the page has its height.
            withFrameNanos { }
            thread.bringIntoView()
        }
    }
    CrewDayRefreshing { viewModel.refresh(quiet = viewModel.state.value.loaded != null) }
    LaunchedEffect(Unit) {
        viewModel.done.collect { done ->
            val theirs = !done.late || sheet == done.key
            if (theirs) {
                sheet = null
                viewModel.cancelPhotoCheck()
                if (done.late) viewModel.answerPhotos.clear()
            }
            done.notice?.let(toast::success)
        }
    }

    fun open(key: String?) {
        viewModel.clearProblem()
        // Photos of one thing never go out with another.
        if (key in STOP_SHEETS) viewModel.answerPhotos.clear()
        if (key == null || key == CrewDayHomeViewModel.SCOPE) viewModel.clearFound()
        sheet = key
    }
    CrewDayPage(
        state.loaded?.label ?: "Home",
        onBack,
        state,
        viewModel::load,
        "crewDay.home",
        toast,
        crew = true,
        above = {
            val closed = (state as? CrewDayUiState.Error)?.closed == true
            // A closed page still says what became of this person's own stop, and nothing of the home.
            CrewDayUnsentReports(::openReport, homeId = viewModel.id, withReports = !closed, named = !closed)
            if (!closed) {
                val unread by viewModel.unread.collectAsStateWithLifecycle()
                CrewDayWithoutSignal(unread, ::openReport, { it.homeId == viewModel.id && opened?.has(STOP) != true })
            }
        },
    ) { home ->
        CrewDayColumn(stands = home.state.key) {
            HomeHead(home)
            if (sheet == null) CrewDayProblem(problem)
            StoppedWork(home)
            HowToGetIn(home)
            home.timeText?.let { CrewDayCaution(it, icon = PantopusIcon.Clock) }
            if (home.state.group in AGREED_GROUPS) ExtraNow(home) { open("extra") }
            HomeAsks(home, busy, viewModel::endAsk) { open(it) }
            // Stopped on this phone and not sent yet: nothing here asks to go on.
            if (home.id !in held) {
                HomeSteps(home, busy, viewModel::onTheWay) { key ->
                    when (key) {
                        "start" -> viewModel.startWork()
                        CrewDayHomeViewModel.DONE -> report(home)
                        "withdraw_extra" -> viewModel.withdrawExtra()
                        ASK_ADDRESS -> viewModel.askHome(ASK_ADDRESS)
                        in SIMPLE_STEPS -> viewModel.simple(key)
                        else -> open(key)
                    }
                }
            }
            if (home.state.group in AGREED_GROUPS) AgreedWork("What they agreed", home.agreedWork(home.included))
            CrewDayPackageCard(home.pack) { open(CrewDayHomeViewModel.SCOPE) }

            fun takeable(returning: Boolean): CrewDayPhotoOut? =
                viewModel.photoReport(home, returning)?.let { report ->
                    CrewDayPhotoOut(report.shown) { path ->
                        open(null)
                        viewModel.reviewPhoto(report, path)
                    }
                }
            HomeFacts(home, takeable(false), takeable(true)) { open(it) }
            val writing by viewModel.writing.collectAsStateWithLifecycle()
            CrewDayCard(title = "Messages with ${home.label}", modifier = Modifier.bringIntoViewRequester(thread)) {
                CrewDayThread(home.thread, "the household", crewSide = true, writing, onSend = viewModel::send.takeIf { home.canMessage })
            }
        }
    }
    val home = state.loaded
    val shown = sheet
    if (home != null && shown != null) {
        CrewPane { CrewDayHomeSheet(shown, home, viewModel, busy, problem, onClose = { open(null) }, onStep = ::open) }
    }
    val review = viewModel.taking
    if (review != null && home != null && review.report == viewModel.photoReport(home, review.report.returning)) {
        DisposableEffect(viewModel, review) { onDispose { viewModel.cancelPhotoCheck(review) } }
        CrewPane {
            CrewDayPhotoOutSheet(review, busy != null, problem, {
                viewModel.cancelPhotoCheck(review)
            }) { viewModel.takePhotoOut(review) }
        }
    }
}

@Composable
private fun HomeHead(home: CrewDayHomeDto) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CrewDayHeading(home.address?.line ?: home.label, style = PantopusTextStyle.h2)
        CrewDayQuiet(
            listOfNotNull(
                home.label.takeIf {
                    home.address != null
                },
                home.details,
                home.visitText,
            ).filter(String::isNotBlank).joinToString(", "),
        )
        CrewDayChip(home.state.label, home.state.tone)
        home.state.line?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
        home.movedText?.takeUnless { it == home.state.label }?.let { CrewDayQuiet(it) }
        home.startedText?.let { CrewDayQuiet(it) }
        ReportBy(home)
    }
}

/** The steps this build knows; a new one from the server is left out. */
internal val CREW_SHEETS =
    setOf("quote", "decline", "release", "extra", "extra_note", "new_time", "on_the_way", "cant_get_in") +
        CASE_SHEETS + STOP_SHEETS + ASK_SHEETS
private val AGREED_GROUPS = setOf("ready", "reserved", "reported")
private const val BEFORE_PHOTO = "before"
private val CREW_STEPS = CREW_SHEETS + SIMPLE_STEPS.keys + setOf("start", "withdraw_extra", "done", ASK_ADDRESS)

/** They stand with the way there, not in the list. */
private val TOOLS = setOf(BLOCKED, STOP)

/**
 * What can be done now. On the day it is one step at a time, large, with the way there beside it; what is only for when
 * something goes otherwise stands apart, so it is never the first thing under a thumb.
 */
@Composable
private fun HomeSteps(
    home: CrewDayHomeDto,
    busy: String?,
    onArriving: (Int) -> Unit,
    onStep: (String) -> Unit,
) {
    val known = home.actions.filter { it.key in CREW_STEPS }
    val now = known.firstOrNull { it.key in DAY_STEPS && it.style == "primary" }
    if (home.has("start") && home.proofNeeded.any { it.key == BEFORE_PHOTO }) {
        CrewDayCaution("Take the before photo first: it can't be taken later. Add it to your report.", icon = PantopusIcon.Camera)
    }
    if (now == null) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            known.filter { it.key !in TOOLS }.forEach { StepButton(it, busy, onStep = onStep) }
            StopTools(home, onStep)
        }
        return
    }
    var minutes by rememberSaveable(home.id) { mutableIntStateOf(USUAL_ARRIVAL) }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        if (now.key == "on_the_way") ArrivalPicker(minutes, home.agreedUntilText) { minutes = it }
        StepButton(now, busy, Modifier.heightIn(min = 56.dp)) { if (it == "on_the_way") onArriving(minutes) else onStep(it) }
        StopTools(home, onStep)
    }
    val others = known.filter { it.key != now.key && it.key !in TOOLS }
    if (others.isEmpty()) return
    CrewDayCard(title = "If something's off", modifier = Modifier.testTag("crewDay.off")) {
        others.forEach { StepButton(it, busy, onStep = onStep) }
        if (home.has(STOP)) {
            CrewDayButton(
                "Damage that was already here",
                { onStep(DAMAGE) },
                Modifier.testTag("crewDay.step.$DAMAGE"),
                CrewDayButtonStyle.Quiet,
            )
        }
        // Someone who forgot to tap Start still sends what they did; a newer server offers that step itself.
        if (home.has("start") && !home.has(CrewDayHomeViewModel.DONE)) {
            CrewDayButton(
                "Already done here? Report it",
                { onStep(CrewDayHomeViewModel.DONE) },
                Modifier.testTag("crewDay.stop.report"),
                CrewDayButtonStyle.Quiet,
            )
        }
    }
}

@Composable
private fun StepButton(
    step: CrewDayActionDto,
    busy: String?,
    modifier: Modifier = Modifier,
    onStep: (String) -> Unit,
) = CrewDayButton(
    step.label,
    { onStep(step.key) },
    modifier.testTag("crewDay.step.${step.key}"),
    style = crewDayButtonStyle(step.style),
    busy = busy == step.key,
    enabled = busy == null || busy == step.key,
)

@Composable
private fun HomePrice(home: CrewDayHomeDto) {
    // An older server sends a worker the price too; there is no net then, and neither is shown.
    home.priceCents?.takeIf { home.seesMoney ?: (home.netCents != null || home.state.group == "ended") }?.let { price ->
        val back = home.refundedCents?.takeIf { it > 0 }
        CrewDayCard(title = "Price") {
            home.feeNote?.takeIf(String::isNotBlank)?.let {
                CrewDayQuiet(it, Modifier.testTag("crewDay.home.feeNote"))
                return@CrewDayCard
            }
            CrewDayRows(
                listOfNotNull(
                    CrewDayRowText(home.scope?.takeIf(String::isNotBlank) ?: home.details ?: "Total", crewDollars(price)),
                    back?.let { CrewDayRowText("Given back", crewDollars(-it)) },
                    home.fee?.taxWithheldCents?.takeIf { it > 0 && back == null }?.let { CrewDayRowText(TAX_WITHHELD, crewDollars(-it)) },
                    // The server's share is of the whole price.
                    home.netCents?.takeIf { back == null }?.let { CrewDayRowText("You keep", crewDollars(it), strong = true) },
                ),
            )
            if (home.fee?.taxInside == true && home.netCents != null && back == null) CrewDayQuiet("Sales tax is still inside.")
            home.fee?.text?.takeIf(String::isNotBlank)?.let { CrewDayQuiet(it) }
        }
    }
}

@Composable
private fun HomeFacts(
    home: CrewDayHomeDto,
    original: CrewDayPhotoOut?,
    returning: CrewDayPhotoOut?,
    onStep: (String) -> Unit,
) {
    if (!home.note.isNullOrBlank() || home.requestPhotos.isNotEmpty()) {
        CrewDayCard(title = "What they told you") {
            home.note?.takeIf(String::isNotBlank)?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
            CrewDayPhotos(home.requestPhotos, "Photo from the household")
        }
    }
    HomePrice(home)
    CrewDayDamageNoted(home.existingDamage)
    HomeCase(home, returning, onStep)
    if (home.photos.isNotEmpty()) {
        CrewDayCard(title = "Your report") {
            CompositionLocalProvider(LocalCrewDayPhotoOut provides original) {
                CrewDayShownPhotos(home.photos, home.proof, home.proofNote)
            }
            home.summary?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
        }
    }
}
