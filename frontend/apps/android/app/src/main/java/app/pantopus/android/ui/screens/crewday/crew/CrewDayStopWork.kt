package app.pantopus.android.ui.screens.crewday.crew

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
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
import app.pantopus.android.data.api.models.crewday.CrewDayPhoneDto
import app.pantopus.android.data.api.models.crewday.CrewDayStopReportBody
import app.pantopus.android.data.crewday.CrewDayKeptStop
import app.pantopus.android.data.crewday.CrewDayMorningHome
import app.pantopus.android.data.crewday.CrewDayStopSaving
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChecks
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayLinkRow
import app.pantopus.android.ui.screens.crewday.CrewDayPair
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
    Hurt(HURT, "Someone is hurt or in danger", null, PantopusIcon.HeartPulse, true),
    Unsafe("unsafe", "It isn't safe", "Storm, loose boards, hornets", PantopusIcon.TriangleAlert, true),
    Broke("we_broke", "We broke something", null, PantopusIcon.Hammer, true),
    WrongHome(WRONG_HOME, "Wrong home", null, PantopusIcon.MapPin, true),
    Time("time", "We ran out of time", null, PantopusIcon.Clock, false),
    Weather("weather", "The weather stopped us", null, PantopusIcon.CloudRain, false),
    Other("other", "Something else", null, PantopusIcon.MoreHorizontal, false),
}

/** Opens the phone's own dialer with the number in it; the person presses call. */
private fun Context.dial(number: String) {
    runCatching { startActivity(Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", number, null))) }
}

internal fun Context.dial911() = dial("911")

/** The crew's manager, under 911 and never in its place; nothing where the server gave no number. */
@Composable
private fun CallManager(phone: CrewDayPhoneDto?) {
    val number = phone?.number?.takeIf(String::isNotBlank) ?: return
    val context = LocalContext.current
    CrewDayButton(
        "Call your manager, ${phone.text}",
        { context.dial(number) },
        Modifier.testTag("crewDay.stop.manager"),
        CrewDayButtonStyle.Secondary,
        PantopusIcon.Phone,
    )
}

/** A stop's card says to call the manager. Where this phone has no number for them, it says that, so nobody looks for one. */
@Composable
private fun StopManager(phone: CrewDayPhoneDto?) {
    if (!phone?.number.isNullOrBlank()) return CallManager(phone)
    Text(
        "No number for them is kept here. Call them the way you usually do.",
        style = PantopusTextStyle.small,
        color = PantopusColors.appTextStrong,
    )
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
        STOP -> {
            val started = home.startedText != null
            val choices = StopReason.entries.filter { it.early || started }.map { it.choice() }
            StopSheet(home.address?.line ?: home.label, started, choices, home.managerPhone, viewModel::stopWork, onClose)
        }
        STOP_REPORT -> WhatWasDoneSheet(home, viewModel, working, problem, onClose)
        DAMAGE -> DamageSheet(viewModel, working, problem, onClose)
    }
}

/** A reason as it stands in the sheet. */
internal data class StopChoice(
    val key: String,
    val title: String,
    val detail: String? = null,
    val icon: PantopusIcon = PantopusIcon.MoreHorizontal,
)

private fun StopReason.choice() = StopChoice(key, title, detail, icon)

/** The reasons this home may be stopped for without a read of today, in the words used with signal; a new one in the server's. */
internal fun CrewDayMorningHome.stopChoices(): List<StopChoice> =
    onDay.stop.filter { it.beforeStart || started }.map { reason ->
        StopReason.entries.firstOrNull { it.key == reason.key }?.choice() ?: StopChoice(reason.key, reason.text)
    }.filter { it.title.isNotBlank() }

@Composable
@Suppress("LongParameterList")
internal fun StopSheet(
    place: String,
    started: Boolean,
    choices: List<StopChoice>,
    manager: CrewDayPhoneDto?,
    onStop: (key: String, title: String, note: String) -> Unit,
    onClose: () -> Unit,
) {
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    var note by rememberSaveable { mutableStateOf("") }
    val reason = choices.firstOrNull { it.key == picked }
    CrewDaySheet(
        reason?.title ?: if (started) "Stop work" else "What's the problem?",
        onClose,
        "crewDay.stopSheet",
        subhead = place,
        foot =
            reason?.let {
                {
                    CrewDayButton(
                        if (it.key == HURT) "Tell Pantopus and my manager" else "Stop and tell them",
                        { onStop(it.key, it.title, note) },
                        Modifier.testTag("crewDay.stop.send"),
                        if (it.key == HURT) CrewDayButtonStyle.Secondary else CrewDayButtonStyle.Danger,
                    )
                    CrewDayButton("Another reason", { picked = null }, style = CrewDayButtonStyle.Quiet)
                }
            },
    ) {
        Emergency(large = reason?.key == HURT)
        CallManager(manager)
        when (reason?.key) {
            null -> {
                Column {
                    choices.forEach {
                        CrewDayLinkRow(it.icon, it.title, { picked = it.key }, Modifier.testTag("crewDay.stop.${it.key}"), it.detail)
                    }
                }
                CrewDayQuiet("Stopping pauses the payment for this home. You can always stop.")
            }
            HURT -> CrewDayQuiet("No forms now. Don't move anyone who is badly hurt.")
            WRONG_HOME -> WrongHome(started)
            else -> {
                CrewDayField(
                    "What happened? (optional)",
                    note,
                    { note = it },
                    lines = 3,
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
        icon = PantopusIcon.AlertCircle,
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
            "Don't finish it. Pantopus support looks at it first."
        } else {
            "Once it is sent, your manager and Pantopus know. This household isn't told: its own visit is still to come."
        },
    )
}

/** What was stopped; [named]: and at which home. */
private fun CrewDayKeptStop.line(named: Boolean) = if (named) "$label: ${title.replaceFirstChar(Char::lowercase)}" else title

/**
 * A stop the server hasn't confirmed. It never says that anyone was told: call 911 and the manager first, and it goes by
 * itself. Until then the person can add to it or take it back.
 */
@Composable
internal fun UnsentStop(
    stop: CrewDayKeptStop,
    viewModel: CrewDayUnsentReportsViewModel,
    named: Boolean,
) {
    val sending by viewModel.sending.collectAsStateWithLifecycle()
    var adding by rememberSaveable(stop.homeId) { mutableStateOf(false) }
    var asking by rememberSaveable(stop.homeId) { mutableStateOf(false) }
    val issues by viewModel.saving.collectAsStateWithLifecycle()
    val issue = issues[stop.homeId]
    if (issue != null) {
        SaveStop(stop, issue, viewModel)
        return
    }
    if (stop.problem != null) {
        StopRefused(stop, named) { viewModel.acknowledgeStop(stop) }
        return
    }
    val trying = stop.homeId in sending
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s4).padding(top = Spacing.s3).testTag("crewDay.unsentStop"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        CrewDayStateCard(
            "error",
            "Not sent yet. Call your manager.",
            null,
            icon = PantopusIcon.TriangleAlert,
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                val context = LocalContext.current
                // Before any words: at a large text size those would push it out of sight.
                CrewDayButton(
                    "Call 911",
                    context::dial911,
                    Modifier.testTag("crewDay.unsentStop.911"),
                    if (stop.isHurt) CrewDayButtonStyle.Danger else CrewDayButtonStyle.Secondary,
                    PantopusIcon.Phone,
                )
                StopManager(stop.manager)
                Text(
                    "Nobody is known to have been told. The stop goes by itself once there is signal. Your report waits for review.",
                    style = PantopusTextStyle.small,
                    color = PantopusColors.appTextStrong,
                )
                CrewDayIconLine(
                    PantopusIcon.Clock,
                    "${stop.line(named)}, ${clock(stop.pressedAt)}",
                    style = smallBold,
                )
                CrewDayButton(
                    "Try sending now",
                    { viewModel.trySendingStop(stop.homeId) },
                    Modifier.testTag("crewDay.unsentStop.try"),
                    CrewDayButtonStyle.Secondary,
                    busy = trying,
                )
                CrewDayPair(
                    { CrewDayButton("Add to it", { adding = true }, it, CrewDayButtonStyle.Quiet, enabled = !trying) },
                    { CrewDayButton("Take it back", { asking = true }, it, CrewDayButtonStyle.Quiet, enabled = !trying) },
                )
            }
        }
    }
    if (adding) AddToStop(stop, named, { adding = false }) { viewModel.addToStop(stop.homeId, it) }
    if (asking) {
        CrewPane {
            CrewDaySheet("Take this back?", { asking = false }, "crewDay.unsentStop.takeBack") {
                CrewDayQuiet("Then this phone doesn't send it any more. If it already got through, Pantopus has it all the same.")
                CrewDayQuiet("Any report waiting here stays a draft. Open it to review and send it.")
                CrewDayButton(
                    "Take it back",
                    {
                        asking = false
                        viewModel.takeBackStop(stop)
                    },
                    Modifier.testTag("crewDay.unsentStop.takeBack.button"),
                    CrewDayButtonStyle.Danger,
                )
                CrewDayButton("Keep it", { asking = false }, style = CrewDayButtonStyle.Secondary)
            }
        }
    }
}

/** This stays until the saves work, even after the server has replied. No acknowledgment can hide it. */
@Composable
private fun SaveStop(
    stop: CrewDayKeptStop,
    issue: CrewDayStopSaving,
    viewModel: CrewDayUnsentReportsViewModel,
) = CrewDayStateCard(
    "error",
    "Stay in the app and contact your crew.",
    null,
    Modifier.padding(horizontal = Spacing.s4).padding(top = Spacing.s3).testTag("crewDay.stopSaving"),
    icon = PantopusIcon.TriangleAlert,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        val context = LocalContext.current
        if (stop.isHurt) {
            CrewDayButton("Call 911", context::dial911, Modifier.testTag("crewDay.stopSaving.911"), CrewDayButtonStyle.Danger)
        }
        CallManager(stop.manager)
        CrewDayQuiet(
            when {
                issue.arrived -> "Pantopus received the stop."
                stop.problem != null -> "The stop was refused. ${stop.problem}"
                else -> "We don't know if the stop arrived."
            },
        )
        CrewDayQuiet(
            if (issue.stopFailed && issue.draftFailed) {
                "This phone couldn't save the stop or the report change. Closing the app could send the earlier report."
            } else {
                "This phone couldn't save all the changes. Retry saving before leaving the app."
            },
        )
        CrewDayButton("Retry saving", { viewModel.retrySaving(stop) }, Modifier.testTag("crewDay.stopSaving.retry"))
        if (!issue.arrived && stop.problem == null) {
            CrewDayButton("Try sending the stop now", { viewModel.trySendingStop(stop.homeId) }, style = CrewDayButtonStyle.Secondary)
        }
    }
}

/** The server's no is final: read once, then it goes from the phone. It also means that nobody was told by this stop. */
@Composable
private fun StopRefused(
    stop: CrewDayKeptStop,
    named: Boolean,
    onRead: () -> Unit,
) = CrewDayStateCard(
    "error",
    "Not sent. Call your manager.",
    null,
    Modifier.padding(horizontal = Spacing.s4).padding(top = Spacing.s3).testTag("crewDay.stopRefused"),
    icon = PantopusIcon.TriangleAlert,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        val context = LocalContext.current
        if (stop.isHurt) {
            CrewDayButton(
                "Call 911",
                context::dial911,
                Modifier.testTag("crewDay.stopRefused.911"),
                CrewDayButtonStyle.Danger,
                PantopusIcon.Phone,
            )
        }
        StopManager(stop.manager)
        Text(
            listOfNotNull("${stop.line(named)}.", stop.problem, "Nobody was told by this phone.")
                .joinToString(" "),
            style = PantopusTextStyle.small,
            color = PantopusColors.appTextStrong,
        )
        CrewDayQuiet("Any report waiting here stays on this phone. Open it to review and send it.")
        CrewDayButton("OK, I've read it", onRead, Modifier.testTag("crewDay.stopRefused.ok"), CrewDayButtonStyle.Secondary)
    }
}

/** What became of a stop, once the server has it. */
@Composable
internal fun StopArrived(
    text: String,
    onRead: () -> Unit,
) = CrewDayStateCard(
    "info",
    "Pantopus has your stop",
    text,
    Modifier.padding(horizontal = Spacing.s4).padding(top = Spacing.s3).testTag("crewDay.stopArrived"),
) {
    CrewDayButton("OK", onRead, Modifier.testTag("crewDay.stopArrived.ok"), CrewDayButtonStyle.Secondary)
}

@Composable
private fun AddToStop(
    stop: CrewDayKeptStop,
    named: Boolean,
    onClose: () -> Unit,
    onSave: (String) -> Unit,
) {
    var note by rememberSaveable { mutableStateOf(stop.note) }
    val what = if (named) "${stop.label}: ${stop.title}" else stop.title
    CrewPane {
        CrewDaySheet("What happened?", onClose, "crewDay.unsentStop.note", subhead = what) {
            CrewDayField("Note", note, { note = it }, lines = 3, testTag = "crewDay.unsentStop.note.field")
            if (stop.isHurt) CrewDayQuiet("Only Pantopus support reads this.")
            CrewDayButton(
                "Save it",
                {
                    onSave(note)
                    onClose()
                },
                Modifier.testTag("crewDay.unsentStop.note.save"),
            )
        }
    }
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
internal fun StoppedWork(
    home: CrewDayHomeDto,
    manager: CrewDayPhoneDto? = home.managerPhone,
) {
    val stop = home.stop ?: return
    val waits = stop.urgent && !stop.cleared
    CrewDayStateCard(
        if (waits) "error" else "warn",
        "Stopped: ${stop.reasonText}",
        stop.toldText,
        Modifier.testTag("crewDay.stopped"),
        deadline = stop.timesText ?: stop.atText.takeIf(String::isNotBlank)?.let { "Stopped $it" },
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
            CallManager(manager)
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
