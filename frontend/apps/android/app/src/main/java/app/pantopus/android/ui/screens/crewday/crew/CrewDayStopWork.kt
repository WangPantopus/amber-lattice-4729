package app.pantopus.android.ui.screens.crewday.crew

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.data.api.models.crewday.CrewDayStopBody
import app.pantopus.android.data.api.models.crewday.CrewDayStopReportBody
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChecks
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayLinkRow
import app.pantopus.android.ui.screens.crewday.CrewDayPhotoPicker
import app.pantopus.android.ui.screens.crewday.CrewDayPhotos
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

// Work that stops before it is finished. Stopping asks for a reason and nothing else: no photo, no price, no form.

internal const val STOP = "stop"
internal const val STOP_REPORT = "stop_report"
internal const val DAMAGE = "existing_damage"
internal val STOP_SHEETS = setOf(STOP, STOP_REPORT, DAMAGE)

private const val HURT = "hurt"
private const val WRONG_HOME = "wrong_home"

/** Why the work stops. [early]: also before it began. */
private enum class StopReason(
    val key: String,
    val title: String,
    val detail: String?,
    val icon: PantopusIcon,
    val early: Boolean,
) {
    Hurt(HURT, "Someone is hurt or in danger", null, PantopusIcon.Siren, true),
    Unsafe("unsafe", "It isn't safe", "Storm, loose boards, hornets", PantopusIcon.TriangleAlert, true),
    Broke("we_broke", "We broke something", null, PantopusIcon.Hammer, true),
    WrongHome(WRONG_HOME, "Wrong home", null, PantopusIcon.MapPin, true),
    Time("time", "We ran out of time", null, PantopusIcon.Clock, false),
    Weather("weather", "The weather stopped us", null, PantopusIcon.CloudRain, false),
    Other("other", "Something else", null, PantopusIcon.MoreHorizontal, false),
}

/** Opens the phone's own dialer with the number in it; the person presses call. */
private fun Context.dial911() {
    runCatching { startActivity(Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", "911", null))) }
}

@Composable
internal fun StopWorkSheet(
    step: String,
    home: CrewDayHomeDto,
    viewModel: CrewDayHomeViewModel,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
) {
    when (step) {
        STOP -> StopSheet(home, viewModel, working, problem, onClose)
        STOP_REPORT -> WhatWasDoneSheet(home, viewModel, working, problem, onClose)
        DAMAGE -> DamageSheet(viewModel, working, problem, onClose)
    }
}

@Composable
private fun StopSheet(
    home: CrewDayHomeDto,
    viewModel: CrewDayHomeViewModel,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
) {
    val started = home.startedText != null
    var picked by rememberSaveable { mutableStateOf<StopReason?>(null) }
    var note by rememberSaveable { mutableStateOf("") }
    val reason = picked
    CrewDaySheet(
        reason?.title ?: if (started) "Stop work" else "What's wrong?",
        onClose,
        "crewDay.stopSheet",
        subhead = home.address?.line ?: home.label,
        foot =
            reason?.let {
                {
                    // A stop holds whether or not this phone gets through.
                    if (problem != null) CrewDayProblem("$problem Stop anyway, and call your manager if this doesn't go through.")
                    CrewDayButton(
                        if (it == StopReason.Hurt) "Tell Pantopus and my manager" else "Stop and tell them",
                        { viewModel.stopWork(CrewDayStopBody(it.key, note.trim().ifEmpty { null })) },
                        Modifier.testTag("crewDay.stop.send"),
                        if (it == StopReason.Hurt) CrewDayButtonStyle.Secondary else CrewDayButtonStyle.Danger,
                        busy = working,
                    )
                    CrewDayButton("Another reason", { picked = null }, style = CrewDayButtonStyle.Quiet, enabled = !working)
                }
            },
    ) {
        Emergency(large = reason == StopReason.Hurt)
        when (reason) {
            null -> {
                Column {
                    StopReason.entries.filter { it.early || started }.forEach {
                        CrewDayLinkRow(it.icon, it.title, { picked = it }, Modifier.testTag("crewDay.stop.${it.key}"), it.detail)
                    }
                }
                CrewDayQuiet("Stopping pauses the payment for this home. You can always stop.")
            }
            StopReason.Hurt -> CrewDayQuiet("No forms now. Don't move anyone who is badly hurt.")
            StopReason.WrongHome -> WrongHome(started)
            else -> {
                CrewDayField(
                    "What happened? (optional)",
                    note,
                    { note = it },
                    lines = 3,
                    max = 500,
                    enabled = !working,
                    testTag = "crewDay.stop.note",
                )
                CrewDayQuiet("This pauses the payment for this home. It isn't a judgment about you.")
            }
        }
    }
}

@Composable
private fun Emergency(large: Boolean) {
    val context = LocalContext.current
    CrewDayStateCard(
        "error",
        if (large) "Call 911 now" else "If anyone is hurt or in danger, call 911 first",
        if (large) "Then tell us." else null,
        icon = PantopusIcon.Siren,
    ) {
        CrewDayButton(
            "Call 911",
            context::dial911,
            Modifier.testTag("crewDay.stop.911"),
            if (large) CrewDayButtonStyle.Danger else CrewDayButtonStyle.Secondary,
            PantopusIcon.Phone,
        )
    }
}

@Composable
private fun WrongHome(started: Boolean) {
    Text(
        "Leave things as they are and step back to the street.",
        style = PantopusTextStyle.body,
        color = PantopusColors.appTextStrong,
    )
    CrewDayQuiet(
        if (started) {
            "Don't finish it. The person who lives here isn't charged."
        } else {
            "Your manager and Pantopus hear about it. The household you were on your way to doesn't: its own visit is still to come."
        },
    )
}

/** What was done before the stop, from the lines the visit includes. It can be sent again until a price is offered. */
@Composable
private fun WhatWasDoneSheet(
    home: CrewDayHomeDto,
    viewModel: CrewDayHomeViewModel,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
) {
    val before = home.stop?.report
    val extras = home.extras.orEmpty().filter { it.state != "released" }.map { it.label }
    val lines = (home.included + extras).filter(String::isNotBlank).distinct()
    var done by rememberSaveable { mutableStateOf(before?.done.orEmpty()) }
    var note by rememberSaveable { mutableStateOf(before?.note.orEmpty()) }
    val photos by viewModel.answerPhotos.photos.collectAsStateWithLifecycle()
    val reading by viewModel.answerPhotos.reading.collectAsStateWithLifecycle()
    val sent = before?.photos.orEmpty()
    CrewDaySheet(
        "What was done?",
        onClose,
        "crewDay.stopReport",
        subhead = "Your manager uses it to offer a price for the finished part. The household can read it too.",
        foot = {
            CrewDayProblem(problem)
            CrewDayButton(
                "Send what was done",
                {
                    viewModel.reportStopped(
                        CrewDayStopReportBody(done, note.trim().ifEmpty { null }, sent.map { it.path } + viewModel.answerPhotos.paths),
                    )
                },
                Modifier.testTag("crewDay.stopReport.send"),
                busy = working,
                enabled =
                    (done.isNotEmpty() || note.isNotBlank() || photos.isNotEmpty() || sent.isNotEmpty()) &&
                        reading == 0 && photos.none { it.sending },
            )
        },
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            CrewDayHeading("Tick what is finished", style = smallBold)
            lines.forEach { line ->
                CrewDayChoice(line in done, { done = if (line in done) done - line else done + line }, line, multiple = true)
            }
        }
        CrewDayField(
            "What is left, and how you left it (optional)",
            note,
            { note = it },
            placeholder = "Front done. Back not started.",
            lines = 3,
            max = 500,
            enabled = !working,
            testTag = "crewDay.stopReport.note",
        )
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            CrewDayHeading("Photos (optional)", style = smallBold)
            CrewDayPhotos(sent, "Photo you sent")
            CrewDayPhotoPicker(photos, viewModel.answerPhotos, enabled = !working, stored = sent.size)
            CrewDayQuiet("Only from a safe place.")
        }
    }
}

/** Damage from before the crew touched anything: noted for both sides, and the work goes on. */
@Composable
private fun DamageSheet(
    viewModel: CrewDayHomeViewModel,
    working: Boolean,
    problem: String?,
    onClose: () -> Unit,
) {
    var note by rememberSaveable { mutableStateOf("") }
    val photos by viewModel.answerPhotos.photos.collectAsStateWithLifecycle()
    val reading by viewModel.answerPhotos.reading.collectAsStateWithLifecycle()
    CrewDaySheet(
        "Damage already here",
        onClose,
        "crewDay.damage",
        subhead = "Note it before you go on. The household can read it.",
        foot = {
            CrewDayProblem(problem)
            CrewDayButton(
                "Save it",
                { viewModel.noteDamage(note) },
                Modifier.testTag("crewDay.damage.send"),
                busy = working,
                enabled = note.isNotBlank() && reading == 0 && photos.none { it.sending },
            )
        },
    ) {
        CrewDayField(
            "What do you see?",
            note,
            { note = it },
            placeholder = "Dent on the back gutter.",
            lines = 2,
            max = 500,
            enabled = !working,
            testTag = "crewDay.damage.note",
        )
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            CrewDayHeading("Photos (optional)", style = smallBold)
            CrewDayPhotoPicker(photos, viewModel.answerPhotos, enabled = !working)
        }
    }
}

/** On a home whose work stopped: why, who was told, whether anyone may go on, and what was done. */
@Composable
internal fun StoppedWork(home: CrewDayHomeDto) {
    val stop = home.stop ?: return
    val waits = stop.urgent && !stop.cleared
    CrewDayStateCard(
        if (waits) "error" else "warn",
        "Stopped: ${stop.reasonText}",
        stop.toldText,
        Modifier.testTag("crewDay.stopped"),
        deadline = stop.atText.takeIf(String::isNotBlank)?.let { "Stopped $it" },
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            when {
                waits -> CrewDayIconLine(PantopusIcon.Hand, "Wait for Pantopus. Nobody goes on here until then.", style = smallBold)
                stop.urgent -> CrewDayIconLine(PantopusIcon.CheckCircle, "Pantopus says work may go on here.", style = smallBold)
            }
            stop.note?.takeIf(String::isNotBlank)?.let {
                Text("“$it”", style = PantopusTextStyle.small, color = PantopusColors.appTextStrong)
            }
            stop.holdText?.let { CrewDayQuiet(it) }
        }
    }
    stop.report?.let { report ->
        CrewDayCard(title = "What was done", modifier = Modifier.testTag("crewDay.stopped.report")) {
            CrewDayChecks(report.done)
            report.note?.takeIf(String::isNotBlank)?.let {
                Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong)
            }
            CrewDayPhotos(report.photos, "Photo of what was done")
            report.atText?.let { CrewDayQuiet("Sent $it") }
        }
    }
}
