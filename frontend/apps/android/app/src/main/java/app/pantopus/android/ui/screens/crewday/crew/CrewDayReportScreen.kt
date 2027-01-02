package app.pantopus.android.ui.screens.crewday.crew

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.crewday.CrewDayReport
import app.pantopus.android.data.crewday.CrewDaySentReport
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.screens.crewday.CREW_DAY_UNREADABLE
import app.pantopus.android.ui.screens.crewday.CrewDayBottomBar
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayCaution
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayLinkRow
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayPhotoCheckHost
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.CrewDayShownPhotos
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.loaded
import app.pantopus.android.ui.screens.crewday.rememberCrewDayCamera
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * The report of finished work: photos, what was done and a note, then where it is until it has arrived. A page of its own,
 * so nothing written here goes with a stray swipe, and Back only leaves it for later.
 */
@Composable
fun CrewDayReportScreen(
    onBack: () -> Unit,
    /** Back to the route, past the home it was opened from. */
    onRoute: () -> Unit,
    viewModel: CrewDayReportViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    var deleting by rememberSaveable { mutableStateOf(false) }
    val writing = (state.loaded as? CrewDayReportPage.Kept)?.report?.stage == CrewDayReport.WRITING
    CrewDayPage(
        title = if (writing) "Report the work done" else "Your report",
        onBack = onBack,
        state = state,
        onRetry = viewModel::load,
        tag = "crewDay.report.page",
        toast = toast,
        crew = true,
        saysOffline = state.loaded is CrewDayReportPage.Kept,
    ) { page ->
        when (page) {
            is CrewDayReportPage.Arrived -> Arrived(page.report, onRoute)
            is CrewDayReportPage.Kept ->
                when (page.report.stage) {
                    CrewDayReport.WRITING -> Writing(page.report, online, viewModel) { deleting = true }
                    CrewDayReport.REFUSED -> Refused(page.report, viewModel) { deleting = true }
                    else -> Waiting(page.report, page.sending, online, viewModel)
                }
        }
    }
    if (deleting && state.loaded is CrewDayReportPage.Kept) {
        CrewPane {
            CrewDaySheet("Delete this report?", { deleting = false }, "crewDay.report.delete") {
                Text(
                    "Its photos and note go from this phone for good. Nobody else has them.",
                    style = PantopusTextStyle.body,
                    color = PantopusColors.appTextStrong,
                )
                CrewDayButton(
                    "Delete it",
                    {
                        deleting = false
                        viewModel.discard(onBack)
                    },
                    Modifier.testTag("crewDay.report.delete.button"),
                    CrewDayButtonStyle.Danger,
                )
                CrewDayButton("Keep it", { deleting = false }, style = CrewDayButtonStyle.Secondary)
            }
        }
    }
}

private fun missing(
    report: CrewDayReport,
    reading: Int,
    unchecked: Int,
): String? =
    when {
        unchecked > 0 -> "Check your new photos first. They aren't in the report yet."
        reading > 0 -> "Your photos are still being added."
        report.photos.isEmpty() -> "Add one to ${CrewDayReportViewModel.MAX_PHOTOS} photos of the finished work."
        report.unshown != null && report.proofNote.isBlank() ->
            "Add a photo for \u201c${report.unshown?.label}\u201d, or say why there is none."
        report.agreed.any { it !in report.ticked } -> NOT_ALL
        report.agreed.isEmpty() && report.note.isBlank() -> "Write a short note about what you did."
        else -> null
    }

private const val NOT_ALL = "Tick what you did. If something is left to do, don't send this yet: message the household first."

@Composable
private fun Writing(
    report: CrewDayReport,
    online: Boolean,
    viewModel: CrewDayReportViewModel,
    onDelete: () -> Unit,
) {
    val reading by viewModel.reading.collectAsStateWithLifecycle()
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    var pressed by rememberSaveable { mutableStateOf(false) }
    val unchecked by viewModel.check.photos.collectAsStateWithLifecycle()
    val unread by viewModel.check.unread.collectAsStateWithLifecycle()
    val missing = missing(report, reading, unchecked.size)
    val skipped by viewModel.skipped.collectAsStateWithLifecycle()
    Column(modifier = Modifier.fillMaxSize()) {
        CrewDayColumn(modifier = Modifier.weight(1f)) {
            Where(report)
            if (skipped) {
                Skipped(online)
            } else if (!online) {
                CrewDayStateCard(
                    "warn",
                    "No signal. You can still finish",
                    "Your photos and note stay on this phone, and go by themselves once you're online.",
                    icon = PantopusIcon.WifiOff,
                )
            }
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                CrewDayHeading("Photos of the finished work", style = smallBold)
                val room = report.photos.size + reading < CrewDayReportViewModel.MAX_PHOTOS
                if (report.proofNeeded.isEmpty()) {
                    ReportPhotoGrid(report, viewModel::photo, viewModel::removePhoto, tag = "On this phone")
                } else {
                    NamedPhotos(report, room, viewModel)
                }
                CrewDayProblem(CREW_DAY_UNREADABLE.takeIf { unread })
                CrewDayPhotoCheckHost(viewModel.check, viewModel::useChecked)
                if (report.proofNeeded.isEmpty() && room) AddPhotos(viewModel)
                CrewDayCaution("Take photos from the ground. Never climb back up for one.")
            }
            if (report.agreed.isNotEmpty()) {
                Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    CrewDayHeading("What was done?", style = smallBold)
                    val words by viewModel.words.collectAsStateWithLifecycle()
                    report.agreed.forEachIndexed { at, line ->
                        val shown = words.takeIf { it.size == report.agreed.size }?.get(at) ?: line
                        CrewDayChoice(line in report.ticked, { viewModel.tick(line) }, shown, multiple = true)
                    }
                }
            }
            val more by viewModel.more.collectAsStateWithLifecycle()
            more.forEach { CrewDayQuiet(it) }
            CrewDayField(
                label = if (report.agreed.isEmpty()) "Say what you did" else "Note for the household (optional)",
                value = report.note,
                onValue = viewModel::write,
                placeholder = "Back left downspout was slow. It drains now.",
                hint = "They see this with the photos.",
                lines = 3,
                testTag = "crewDay.report.note",
            )
            if (!report.isEmpty) {
                CrewDayButton("Delete from this phone", onDelete, Modifier.testTag("crewDay.report.discard"), CrewDayButtonStyle.Quiet)
            }
        }
        CrewDayBottomBar {
            CrewDayProblem(problem ?: missing.takeIf { pressed })
            CrewDayButton(
                if (online) "Send the report" else "Save on this phone",
                {
                    pressed = true
                    if (missing == null) viewModel.send()
                },
                Modifier.testTag("crewDay.report.send"),
            )
        }
    }
}

private fun wayInFirst(online: Boolean): String =
    (if (online) "Say that there is a way in first." else "When you have a signal again, say that there is a way in first.") +
        " Then your report can go."

/** Said where it is written, so that nobody is surprised by the refusal. */
@Composable
private fun Skipped(online: Boolean) =
    CrewDayStateCard(
        "warn",
        "You marked this home as skipped",
        wayInFirst(online),
        Modifier.testTag("crewDay.report.skipped"),
    )

@Composable
private fun Where(report: CrewDayReport) =
    CrewDayQuiet(listOfNotNull(report.label, report.details).filter(String::isNotBlank).joinToString(", "))

/** One place for each photo the work needs, and why one is missing. */
@Composable
private fun NamedPhotos(
    report: CrewDayReport,
    room: Boolean,
    viewModel: CrewDayReportViewModel,
) {
    report.proofNeeded.forEach { needed ->
        CrewDayQuiet(needed.label)
        val its = report.copy(photos = report.photos.filter { it.key == needed.key })
        ReportPhotoGrid(its, viewModel::photo, viewModel::removePhoto, tag = "On this phone")
        if (room) AddPhotos(viewModel, needed.key)
    }
    // Added before the home's page said which photos it wants.
    val other = report.photos.filter { photo -> report.proofNeeded.none { it.key == photo.key } }
    ReportPhotoGrid(report.copy(photos = other), viewModel::photo, viewModel::removePhoto, tag = "On this phone")
    if (report.unshown != null) {
        CrewDayField(
            label = "Why is there none?",
            value = report.proofNote,
            onValue = viewModel::writeProofNote,
            hint = "Only if you couldn't take one. The household reads it.",
            lines = 2,
            testTag = "crewDay.report.proofNote",
        )
    }
}

@Composable
private fun AddPhotos(
    viewModel: CrewDayReportViewModel,
    /** What they will show, where the work names it. */
    key: String? = null,
) {
    val context = LocalContext.current
    val library =
        rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(CrewDayReportViewModel.MAX_PHOTOS)) {
            viewModel.addPhotos(context, it)
        }
    val camera = rememberCrewDayCamera { viewModel.addPhotos(context, listOf(Uri.fromFile(it)), original = it) }
    val of = key?.let { ".$it" }.orEmpty()
    CrewDayButton(
        "Take a photo",
        {
            viewModel.showing(key)
            camera()
        },
        Modifier.testTag("crewDay.report.camera$of"),
        CrewDayButtonStyle.Secondary,
        PantopusIcon.Camera,
    )
    CrewDayButton(
        "Choose photos",
        {
            viewModel.showing(key)
            library.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
        },
        Modifier.testTag("crewDay.report.library$of"),
        CrewDayButtonStyle.Quiet,
        PantopusIcon.Image,
    )
}

/** Finished here and not known to have arrived: said plainly until the server has it. */
@Composable
private fun Waiting(
    report: CrewDayReport,
    sending: Boolean,
    online: Boolean,
    viewModel: CrewDayReportViewModel,
) = CrewDayColumn(stands = "${report.stage}$sending") {
    val unsure = report.posted.isNotEmpty()
    val skipped by viewModel.skipped.collectAsStateWithLifecycle()
    Where(report)
    if (sending) {
        CrewDayStateCard("info", "Sending your report", "Keep the app open if you can. If it stops, it goes on by itself.")
    } else {
        CrewDayStateCard(
            "warn",
            if (unsure) "We don't know yet if it arrived" else "Saved on this phone. Not sent yet",
            (if (unsure) "No answer came back. If it did arrive, it isn't sent twice. " else "The household hasn't received it. ") +
                when {
                    skipped -> wayInFirst(online)
                    report.problem != null -> report.problem
                    online -> "We couldn't get through, and keep trying."
                    else -> "It goes by itself once you're online, also if you close the app."
                },
            icon = PantopusIcon.Smartphone,
        ) {
            CrewDayButton("Try sending now", viewModel::tryNow, Modifier.testTag("crewDay.report.try"))
        }
    }
    InThisReport(report, viewModel)
    if (!sending) {
        CrewDayIconLine(
            PantopusIcon.Trash2,
            "Don't remove the app or sign out before it's sent.",
            style = PantopusTextStyle.small,
            color = PantopusColors.appTextSecondary,
        )
        CrewDayButton("Change the report", viewModel::change, Modifier.testTag("crewDay.report.change"), CrewDayButtonStyle.Quiet)
    }
}

/** The server said no: why, in its words, and nothing is sent again without the person. */
@Composable
private fun Refused(
    report: CrewDayReport,
    viewModel: CrewDayReportViewModel,
    onDelete: () -> Unit,
) = CrewDayColumn(stands = report.stage) {
    Where(report)
    if (report.closed) {
        CrewDayStateCard(
            "neutral",
            "You're not on this route now",
            "Your report wasn't sent, and the household wasn't told anything. It stays on this phone. " +
                "If you did this work, ask an owner to put you back on the route, then send it again.",
        )
        CrewDayButton("Send it again", viewModel::send, Modifier.testTag("crewDay.report.again"), CrewDayButtonStyle.Secondary)
    } else {
        CrewDayStateCard("error", "Your report wasn't sent", report.problem) {
            CrewDayQuiet("The household hasn't been told. Everything is still on this phone.")
        }
        CrewDayButton("Send it again", viewModel::send, Modifier.testTag("crewDay.report.again"))
        CrewDayButton("Change the report", viewModel::change, Modifier.testTag("crewDay.report.change"), CrewDayButtonStyle.Secondary)
    }
    InThisReport(report, viewModel)
    CrewDayButton("Delete from this phone", onDelete, Modifier.testTag("crewDay.report.discard"), CrewDayButtonStyle.Quiet)
}

private val STOPS_HEIGHT = 380.dp

private val CLOCK = DateTimeFormatter.ofPattern("EEE, MMM d, h:mm a", Locale.US)

internal fun clock(at: Long): String = Instant.ofEpochMilli(at).atZone(ZoneId.systemDefault()).format(CLOCK)

@Composable
private fun ColumnScope.InThisReport(
    report: CrewDayReport,
    viewModel: CrewDayReportViewModel,
) {
    CrewDayCard(title = "In this report") {
        ReportPhotoGrid(report, viewModel::photo, onRemove = null, tag = "On this phone")
        Text(report.summary, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong)
        CrewDayRows(
            listOfNotNull(
                report.photos.maxOfOrNull { it.takenAt }?.let { CrewDayRowText("Last photo added", clock(it)) },
                CrewDayRowText("Received by Pantopus", if (report.posted.isEmpty() && !report.tried) "Not yet" else "Not known yet"),
            ),
        )
    }
}

@Composable
private fun Arrived(
    sent: CrewDaySentReport,
    onRoute: () -> Unit,
) = CrewDayColumn {
    val home = sent.home
    CrewDayQuiet(listOfNotNull(home.label, home.details).filter(String::isNotBlank).joinToString(", "))
    CrewDayStateCard(
        "good",
        when {
            sent.another -> "This home was reported already"
            sent.earlier -> "Your first report arrived"
            else -> "Sent and received"
        },
        when {
            sent.another -> "Someone else on the route reported it first. Theirs is the one the household sees."
            sent.earlier -> "The household sees that one. What you changed after it wasn't sent. Message them if it matters."
            else -> "Pantopus has your report. ${home.state.line.orEmpty()}".trim()
        },
    ) {
        CrewDayButton("Back to the route", onRoute, Modifier.testTag("crewDay.report.route"))
    }
    if (home.photos.isNotEmpty() || !home.summary.isNullOrBlank()) {
        CrewDayCard(title = "What the household sees") {
            CrewDayShownPhotos(home.photos, home.proof, home.proofNote)
            home.summary?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
        }
    }
}

/** Reports that are only on this phone, over the crew's other pages: also while those can't be read. */
@Composable
@Suppress("CyclomaticComplexMethod")
internal fun CrewDayUnsentReports(
    onOpen: (businessId: String, homeId: String) -> Unit,
    /** Only this business's, or this home's. */
    businessId: String? = null,
    homeId: String? = null,
    /** False: only stops nobody is known to have heard of. */
    withReports: Boolean = true,
    /** False: a stop doesn't say which home it is about, for whoever may not see that home any more. */
    named: Boolean = true,
    viewModel: CrewDayUnsentReportsViewModel = hiltViewModel(),
) {
    val stops by viewModel.stops.collectAsStateWithLifecycle(emptyList())
    val heard by viewModel.heard.collectAsStateWithLifecycle()
    // Only on the home's own page: elsewhere it wouldn't say which home it is about.
    homeId?.let { id -> heard[id]?.let { StopArrived(it) { viewModel.readStop(id) } } }
    val halted = stops.filter { (businessId == null || it.businessId == businessId) && (homeId == null || it.homeId == homeId) }
    if (halted.isNotEmpty()) {
        // It stands over the page, so it scrolls by itself before it could push the page away.
        Column(modifier = Modifier.heightIn(max = STOPS_HEIGHT).verticalScroll(rememberScrollState())) {
            halted.forEach { stop -> key(stop.homeId) { UnsentStop(stop, viewModel, named) } }
        }
    }
    val all by viewModel.unsent.collectAsStateWithLifecycle(emptyList())
    val shown = all.filter { (businessId == null || it.businessId == businessId) && (homeId == null || it.homeId == homeId) }
    if (shown.isEmpty() || !withReports) return
    Column(modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s4).padding(top = Spacing.s3).testTag("crewDay.unsent")) {
        CrewDayCard {
            shown.forEach { report ->
                val (title, detail) =
                    when (report.stage) {
                        CrewDayReport.WRITING -> "Report not finished" to "It's kept on this phone."
                        CrewDayReport.REFUSED -> "Report not sent" to "It needs you."
                        else -> "Report not sent yet" to "It goes by itself once you're online."
                    }
                CrewDayLinkRow(
                    if (report.stage == CrewDayReport.REFUSED) PantopusIcon.AlertCircle else PantopusIcon.Smartphone,
                    "${report.label}: ${title.replaceFirstChar(Char::lowercase)}",
                    { onOpen(report.businessId, report.homeId) },
                    Modifier.testTag("crewDay.unsent.${report.homeId}"),
                    detail = detail,
                    tint = PantopusColors.warning,
                )
            }
        }
    }
}
