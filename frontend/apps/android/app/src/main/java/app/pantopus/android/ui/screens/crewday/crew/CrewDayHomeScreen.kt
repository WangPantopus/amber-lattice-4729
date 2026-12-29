package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayActionDto
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChip
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayPhotos
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRefreshing
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDayThread
import app.pantopus.android.ui.screens.crewday.crewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.loaded
import app.pantopus.android.ui.screens.crewday.openCrewDayDirections
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.launch

@Composable
fun CrewDayHomeScreen(
    onBack: () -> Unit,
    /** The step it was opened for, by a notice or an older link. */
    step: String?,
    /** The report of the finished work, a page of its own. */
    onReport: (businessId: String, homeId: String) -> Unit,
    viewModel: CrewDayHomeViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    val scope = rememberCoroutineScope()
    var sheet by rememberSaveable { mutableStateOf(step?.takeIf { it in CREW_SHEETS }) }
    var reporting by rememberSaveable { mutableStateOf(step == CrewDayHomeViewModel.DONE) }

    fun report(home: CrewDayHomeDto) {
        scope.launch {
            viewModel.beginReport(home)
            onReport(viewModel.businessId, home.id)
        }
    }
    val opened = state.loaded
    LaunchedEffect(opened?.id) {
        if (reporting && opened != null) {
            reporting = false
            if (opened.actions.any { it.key == CrewDayHomeViewModel.DONE }) report(opened)
        }
    }
    CrewDayRefreshing { viewModel.refresh(quiet = viewModel.state.value.loaded != null) }
    LaunchedEffect(Unit) {
        viewModel.done.collect { done ->
            sheet = null
            done.notice?.let(toast::success)
        }
    }

    fun open(key: String?) {
        viewModel.clearProblem()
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
        above = { CrewDayUnsentReports(onReport, homeId = viewModel.id) },
    ) { home ->
        CrewDayColumn(stands = home.state.key) {
            HomeHead(home)
            if (sheet == null) CrewDayProblem(problem)
            HomeSteps(home, busy) { key ->
                when (key) {
                    "start" -> viewModel.startWork()
                    CrewDayHomeViewModel.DONE -> report(home)
                    "withdraw_extra" -> viewModel.withdrawExtra()
                    else -> open(key)
                }
            }
            HomeFacts(home)
            val writing by viewModel.writing.collectAsStateWithLifecycle()
            CrewDayCard(title = "Messages with ${home.label}") {
                CrewDayThread(home.thread, "the household", crewSide = true, writing, onSend = viewModel::send.takeIf { home.canMessage })
            }
        }
    }
    val home = state.loaded
    val shown = sheet
    if (home != null && shown != null) CrewPane { CrewDayHomeSheet(shown, home, viewModel, busy, problem, onClose = { open(null) }) }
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
        WhereAndHow(home)
    }
}

/** The way there and how to get in, which open to the people on the route the evening before. */
@Composable
internal fun WhereAndHow(home: CrewDayHomeDto) {
    val context = LocalContext.current
    val access = home.accessNote
    val address = home.address
    if (address != null) {
        CrewDayButton(
            "Directions",
            { context.openCrewDayDirections(address) },
            Modifier.testTag("crewDay.directions"),
            CrewDayButtonStyle.Secondary,
            PantopusIcon.Navigation,
        )
    } else if (home.state.group in ON_ROUTE_GROUPS && home.priceCents != null) {
        CrewDayIconLine(
            PantopusIcon.MapPin,
            "The address opens to the people on the route at 5 PM the evening before.",
            style = PantopusTextStyle.small,
            color = PantopusColors.appTextSecondary,
        )
    }
    if (!access.isNullOrBlank()) {
        CrewDayIconLine(
            PantopusIcon.Lock,
            access,
            style = PantopusTextStyle.small,
            color = PantopusColors.appText,
            modifier =
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(Radii.lg))
                    .background(PantopusColors.infoBg)
                    .padding(Spacing.s3)
                    .testTag("crewDay.accessNote"),
        )
    } else if (home.hasAccessNote) {
        CrewDayIconLine(
            PantopusIcon.Lock,
            "Access instructions added. They open with the address.",
            style = PantopusTextStyle.small,
            color = PantopusColors.appTextSecondary,
        )
    }
}

private val ON_ROUTE_GROUPS = setOf("reserved", "ready", "waiting")

/** The steps this build knows; a new one from the server is left out. */
internal val CREW_SHEETS = setOf("quote", "decline", "release", "extra", "new_time", "on_the_way", "cant_get_in")
private val CREW_STEPS = CREW_SHEETS + setOf("start", "withdraw_extra", "done")

/** The steps of the day itself: while there is one, it stands alone and the rest wait behind "More". */
internal val DAY_STEPS = setOf("on_the_way", "start", "done")

@Composable
private fun HomeSteps(
    home: CrewDayHomeDto,
    busy: String?,
    onStep: (String) -> Unit,
) {
    val known = home.actions.filter { it.key in CREW_STEPS }
    var more by rememberSaveable { mutableStateOf(false) }
    if (known.isEmpty()) return
    val visiting = known.any { it.key in DAY_STEPS }
    val shown = if (visiting && !more) known.filter { it.style == "primary" } else known
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        shown.forEach { StepButton(it, busy, onStep) }
        if (shown.size < known.size) {
            CrewDayButton("More", { more = true }, Modifier.testTag("crewDay.more"), CrewDayButtonStyle.Quiet, PantopusIcon.MoreHorizontal)
        }
    }
}

@Composable
private fun StepButton(
    step: CrewDayActionDto,
    busy: String?,
    onStep: (String) -> Unit,
) = CrewDayButton(
    step.label,
    { onStep(step.key) },
    Modifier.testTag("crewDay.step.${step.key}"),
    style = crewDayButtonStyle(step.style),
    busy = busy == step.key,
    enabled = busy == null || busy == step.key,
)

@Composable
private fun HomeFacts(home: CrewDayHomeDto) {
    if (!home.note.isNullOrBlank() || home.requestPhotos.isNotEmpty()) {
        CrewDayCard(title = "What they told you") {
            home.note?.takeIf(String::isNotBlank)?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
            CrewDayPhotos(home.requestPhotos, "Photo from the household")
        }
    }
    home.priceCents?.let { price ->
        CrewDayCard(title = "Price") {
            CrewDayRows(
                listOfNotNull(
                    CrewDayRowText(home.scope?.takeIf(String::isNotBlank) ?: home.details ?: "Total", crewDollars(price)),
                    home.netCents?.let { CrewDayRowText("You keep", crewDollars(it), strong = true) },
                ),
            )
        }
    }
    home.problem?.let { report ->
        CrewDayCard(title = "What they reported") {
            report.kindLabel?.let { Text(it, style = smallBold, color = PantopusColors.appText) }
            report.note?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
            CrewDayPhotos(home.problemPhotos, "Photo from the report")
            CrewDayQuiet("Pantopus support has this. Message the household if you can put it right.")
        }
    }
    if (home.photos.isNotEmpty()) {
        CrewDayCard(title = "Your report") {
            CrewDayPhotos(home.photos, "Photo of the finished work")
            home.summary?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
        }
    }
}
