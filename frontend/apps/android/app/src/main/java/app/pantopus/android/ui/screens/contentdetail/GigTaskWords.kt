@file:Suppress("PackageNaming", "LongMethod", "LongParameterList", "MagicNumber")

package app.pantopus.android.ui.screens.contentdetail

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.gigs.GigBlockedDto
import app.pantopus.android.data.api.models.gigs.GigCaseDto
import app.pantopus.android.data.api.models.gigs.GigDto
import app.pantopus.android.data.api.models.gigs.GigEndingDto
import app.pantopus.android.data.api.models.gigs.GigNewTimeDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.wallet.components.PayoutSetupCard
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.util.UUID

/*
 * What the server says about work that has started, in its own words and the same as on the website: when silence counts
 * as a confirmation, how long the money is held, ending a task by agreement, and the way out after a block.
 */

/** A sentence in a quiet amber box, as on the website. */
@Composable
internal fun GigNoteBox(
    text: String,
    modifier: Modifier = Modifier,
    content: @Composable (() -> Unit)? = null,
) {
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.warningBg)
                .border(1.dp, PantopusColors.warningLight, RoundedCornerShape(Radii.lg))
                .padding(Spacing.s3),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text(text = text, fontSize = 14.sp, color = PantopusColors.appText)
        content?.invoke()
    }
}

/** Whoever blocked the other side: this task still stands, and here is the way out. Nobody else sees it. */
@Composable
internal fun GigBlockedCard(
    blocked: GigBlockedDto,
    onAct: (step: String) -> Unit,
) {
    val step = blocked.step ?: return
    GigNoteBox(blocked.line ?: return, Modifier.padding(horizontal = Spacing.s5, vertical = Spacing.s2).testTag("gigDetail.blocked")) {
        if (step != "open") {
            SheetPrimaryButton(
                label = blocked.label ?: "Open the task",
                modifier = Modifier.fillMaxWidth().testTag("gigDetail.blocked.act"),
                onClick = { onAct(step) },
            )
        }
    }
}

/** Where a new time for this task stands, with its answers. */
@Composable
internal fun GigNewTime(
    viewModel: GigDetailViewModel,
    /** Only while it waits for an answer, at the top of the page; or only what became of it, below. */
    asked: Boolean,
    onSuggest: () -> Unit,
) {
    val gig by viewModel.gig.collectAsStateWithLifecycle()
    val newTime = gig?.newTime?.takeIf { (it.state == "asked") == asked } ?: return
    GigNewTimeCard(newTime, onSuggest) { answer, submit ->
        val id = newTime.id
        if (id != null && submit.begin()) viewModel.answerNewTime(id, answer, onFailure = submit::fail) { submit.end() }
    }
}

/** Picked for a paid task, and no bank account yet: nobody but the helper gets this. */
@Composable
internal fun GigPayoutSetup(
    viewModel: GigDetailViewModel,
    showToast: (text: String, isError: Boolean) -> Unit,
) {
    val gig by viewModel.gig.collectAsStateWithLifecycle()
    val setup = gig?.payoutSetup ?: return
    PayoutSetupCard(setup, Modifier.padding(horizontal = Spacing.s5, vertical = Spacing.s2), gigId = gig?.id) { isReady ->
        if (isReady) showToast("Your bank account is added.", false)
        viewModel.silentRefetch()
    }
}

/** A new time for a booked task: the helper says yes or no, the poster reads what became of it and can suggest another. */
@Composable
internal fun GigNewTimeCard(
    newTime: GigNewTimeDto,
    onSuggest: () -> Unit,
    onAnswer: (answer: String, submit: SheetSubmit) -> Unit,
) {
    val line = newTime.line ?: return
    val can = newTime.can.orEmpty()
    val submit = remember(newTime) { SheetSubmit() }
    Column(
        modifier = Modifier.padding(horizontal = Spacing.s5, vertical = Spacing.s2).testTag("gigDetail.newTime"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            text =
                when {
                    newTime.state != "asked" -> "The time of this task"
                    newTime.mine == true -> "You suggested a new time"
                    else -> "Does another time work for you?"
                },
            fontSize = 15.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
        )
        GigNoteBox(line) {
            if ("yes" in can) {
                SheetPrimaryButton(
                    label = "Yes, that works",
                    enabled = !submit.inFlight,
                    modifier = Modifier.fillMaxWidth().testTag("gigDetail.newTime.yes"),
                    onClick = { onAnswer("yes", submit) },
                )
            }
            if ("no" in can) {
                SheetGhostButton(
                    label = "I can’t then",
                    modifier = Modifier.fillMaxWidth().testTag("gigDetail.newTime.no"),
                    onClick = { onAnswer("no", submit) },
                )
            }
            if ("suggest" in can) {
                SheetGhostButton(
                    label = "Suggest another time",
                    modifier = Modifier.fillMaxWidth().testTag("gigDetail.newTime.suggest"),
                    onClick = onSuggest,
                )
            }
            if ("withdraw" in can) {
                SheetGhostButton(
                    label = "Take it back",
                    modifier = Modifier.fillMaxWidth().testTag("gigDetail.newTime.withdraw"),
                    onClick = { onAnswer("withdraw", submit) },
                )
            }
            SheetInlineError(submit.error, testTag = "gigDetail.newTime.error")
        }
    }
}

/** A suggestion to end the task that is open: what a yes means, and the answers this reader can give. */
@Composable
internal fun GigEndingCard(
    ending: GigEndingDto,
    onAnswer: (answer: String, submit: SheetSubmit) -> Unit,
) {
    val line = ending.line ?: return
    val can = ending.can.orEmpty()
    if ("ask" in can) {
        // Support has looked at it and the task goes on. The way to suggest it again is in the panel above.
        Text(line, fontSize = 13.sp, color = PantopusColors.appTextSecondary, modifier = Modifier.padding(horizontal = Spacing.s5))
        return
    }
    val submit = remember(ending) { SheetSubmit() }
    var sure by remember(ending) { mutableStateOf(false) }
    Column(
        modifier = Modifier.padding(horizontal = Spacing.s5, vertical = Spacing.s2).testTag("gigDetail.ending"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            text = if (ending.state == "with_support") "Support decides" else "Ending this task",
            fontSize = 15.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
        )
        GigNoteBox(line) {
            if ("agree" in can) {
                SheetPrimaryButton(
                    label = "Agree and end it",
                    enabled = !submit.inFlight,
                    modifier = Modifier.fillMaxWidth().testTag("gigDetail.ending.agree"),
                    onClick = { sure = true },
                )
            }
            if ("decline" in can) {
                SheetGhostButton(
                    label = "I don’t agree",
                    modifier = Modifier.fillMaxWidth().testTag("gigDetail.ending.decline"),
                    onClick = { onAnswer("decline", submit) },
                )
            }
            if ("withdraw" in can) {
                SheetGhostButton(
                    label = "Take it back",
                    modifier = Modifier.fillMaxWidth().testTag("gigDetail.ending.withdraw"),
                    onClick = { onAnswer("withdraw", submit) },
                )
            }
            SheetInlineError(submit.error, testTag = "gigDetail.ending.error")
        }
    }
    if (sure) {
        AlertDialog(
            onDismissRequest = { sure = false },
            title = { Text("End this task?") },
            text = { Text(line) },
            confirmButton = {
                TextButton(
                    onClick = {
                        sure = false
                        onAnswer("agree", submit)
                    },
                    modifier = Modifier.testTag("gigDetail.ending.sure"),
                ) { Text("Yes, end it") }
            },
            dismissButton = { TextButton(onClick = { sure = false }) { Text("Not now") } },
        )
    }
}

/** What they read once it is sent. What they wrote isn't in a case that was open already. */
internal fun caseOpenedWords(
    now: GigCaseDto?,
    said: String,
): String =
    when {
        now == null -> "We have it."
        now.said != null && now.said != said ->
            "Case ${now.caseNo} is open already, and what you wrote now isn’t in it. Tell support when they write to you."
        else -> "We have it. Your case is ${now.caseNo}."
    }

/** The server's own no, or that nobody knows whether it arrived. */
internal fun caseFailedWords(error: NetworkError): String {
    val no =
        when (error) {
            is NetworkError.Unauthorized, is NetworkError.Forbidden, is NetworkError.NotFound -> true
            is NetworkError.ClientError -> error.code != 408
            else -> false
        }
    return if (no) error.message else "We couldn’t tell if that arrived. Send it again: it stays one case."
}

/** The support cases of this task, and "Something went wrong" to open one. The same rows as on the website. */
@Composable
internal fun GigCases(viewModel: GigDetailViewModel) {
    val read by viewModel.gig.collectAsStateWithLifecycle()
    val gig = read ?: return
    var opening by rememberSaveable { mutableStateOf(false) }
    // What was sent last: the same words again, after an answer that was lost, are the same case.
    var pressed by rememberSaveable { mutableStateOf("") }
    var requestId by rememberSaveable { mutableStateOf("") }
    gig.supportCases?.items.orEmpty().forEach { GigCaseCard(it) }
    // Where "Report a problem" stands for the same moment, it opens the same case.
    val reports = gig.status?.lowercase() == "completed" && gig.ownerConfirmedAt == null && viewModel.viewerIsOwner()
    if (gig.supportCases?.takesAnother == true && !reports) {
        SheetGhostButton(
            label = "Something went wrong",
            modifier =
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = Spacing.s5, vertical = Spacing.s2)
                    .testTag("gigDetail.case.open"),
            onClick = { opening = true },
        )
    }
    if (opening) {
        GigProblemSheet(
            title = "Something went wrong",
            text = "A person at Pantopus reads this and answers. The other side doesn’t see what you write.",
            asksForStop =
                gig.taskArchetype == "delivery_errand" ||
                    !(gig.pickupAddress.isNullOrEmpty() || gig.dropoffAddress.isNullOrEmpty()),
            onSubmit = { message, leg, submit ->
                if (submit.begin()) {
                    val press = "${leg.orEmpty()}:$message"
                    if (pressed != press) requestId = UUID.randomUUID().toString()
                    pressed = press
                    viewModel.openCase(message, leg, requestId, onFailure = submit::fail) { ok ->
                        submit.end()
                        if (ok) {
                            pressed = ""
                            opening = false
                        }
                    }
                }
            },
            onDismiss = { opening = false },
        )
    }
}

@Composable
private fun GigCaseCard(case: GigCaseDto) {
    Column(
        modifier = Modifier.padding(horizontal = Spacing.s5, vertical = Spacing.s2).testTag("gigDetail.case"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            text = listOfNotNull("Support case ${case.caseNo}", case.legText, case.stateText).joinToString(" · "),
            fontSize = 15.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
        )
        val line = case.line.orEmpty()
        if (case.state == "open") GigNoteBox(line) else Text(line, fontSize = 14.sp, color = PantopusColors.appText)
        case.said?.takeIf { case.mine == true && it.isNotBlank() }?.let {
            Text("You wrote: “$it”", fontSize = 13.sp, color = PantopusColors.appTextSecondary)
        }
    }
}

/** "End this task": how it works, why, and anything to add. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun GigEndSheet(
    ending: GigEndingDto,
    onSubmit: (reason: String, note: String?, submit: SheetSubmit) -> Unit,
    onDismiss: () -> Unit,
) {
    val submit = remember { SheetSubmit() }
    var reason by rememberSaveable { mutableStateOf<String?>(null) }
    var note by rememberSaveable { mutableStateOf("") }
    TaskSheet(title = "End this task", testTag = "gigDetail.endSheet", onDismiss = onDismiss) {
        ending.rule?.let { Text(it, fontSize = 14.sp, color = PantopusColors.appTextSecondary) }
        Text("Why?", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            ending.reasons.orEmpty().forEach { choice ->
                ReasonRadioRow(
                    label = choice.label,
                    selected = reason == choice.key,
                    testTag = "gigDetail.endSheet.${choice.key}",
                    onClick = {
                        reason = choice.key
                        submit.error = null
                    },
                )
            }
        }
        TaskTextField(note, "Anything to add? They read this.", 1000, "gigDetail.endSheet.note") { note = it }
        SheetInlineError(submit.error, testTag = "gigDetail.endSheet.error")
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            SheetGhostButton(label = "Never mind", modifier = Modifier.weight(1f), onClick = onDismiss)
            SheetPrimaryButton(
                label = if (submit.inFlight) "Sending…" else "Suggest ending it",
                enabled = !submit.inFlight,
                modifier = Modifier.weight(1f).testTag("gigDetail.endSheet.submit"),
                onClick = { reason?.let { onSubmit(it, note.trim().ifEmpty { null }, submit) } ?: submit.fail("Choose what fits best.") },
            )
        }
    }
}

/** "Report a problem" with work marked done: nothing is confirmed or charged by itself from then on, and support answers. */
@Composable
internal fun GigProblemSheet(
    again: Boolean,
    paid: Boolean,
    onSubmit: (message: String, submit: SheetSubmit) -> Unit,
    onDismiss: () -> Unit,
) = GigProblemSheet(
    title = if (again) "Write to support" else "Report a problem",
    text =
        "Your message goes to support with the task in it, and they answer by email. Nothing is " +
            "${if (paid) "charged" else "confirmed"} by itself until it’s settled.",
    asksForStop = false,
    onSubmit = { message, _, submit -> onSubmit(message, submit) },
    onDismiss = onDismiss,
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun GigProblemSheet(
    title: String,
    text: String,
    /** A pickup and a drop-off: it can be about one of them. */
    asksForStop: Boolean,
    onSubmit: (message: String, leg: String?, submit: SheetSubmit) -> Unit,
    onDismiss: () -> Unit,
) {
    val submit = remember { SheetSubmit() }
    var message by rememberSaveable { mutableStateOf("") }
    var leg by rememberSaveable { mutableStateOf<String?>(null) }
    TaskSheet(title = title, testTag = "gigDetail.problemSheet", onDismiss = onDismiss) {
        Text(text, fontSize = 14.sp, color = PantopusColors.appTextSecondary)
        if (asksForStop) {
            Text("What is it about?", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                STOPS.forEach { (key, label) ->
                    ReasonRadioRow(
                        label = label,
                        selected = leg == key,
                        testTag = "gigDetail.problemSheet.${key ?: "whole"}",
                        onClick = {
                            leg = key
                            submit.error = null
                        },
                    )
                }
            }
        }
        TaskTextField(message, "What went wrong?", 3000, "gigDetail.problemSheet.message") {
            message = it
            submit.error = null
        }
        SheetInlineError(submit.error, testTag = "gigDetail.problemSheet.error")
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            SheetGhostButton(label = "Cancel", modifier = Modifier.weight(1f), onClick = onDismiss)
            SheetPrimaryButton(
                label = if (submit.inFlight) "Sending…" else "Send to support",
                enabled = !submit.inFlight,
                modifier = Modifier.weight(1f).testTag("gigDetail.problemSheet.submit"),
                onClick = {
                    val said = message.trim()
                    if (said.length < 5) submit.fail("Tell us in a few words what went wrong.") else onSubmit(said, leg, submit)
                },
            )
        }
    }
}

private val STOPS = listOf(null to "The whole task", "pickup" to "The pickup", "dropoff" to "The drop-off")

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TaskSheet(
    title: String,
    testTag: String,
    onDismiss: () -> Unit,
    content: @Composable () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        modifier = Modifier.sheetKeyboardRules(),
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(Spacing.s4).testTag(testTag),
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
        ) {
            Text(title, fontSize = 18.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
            content()
        }
    }
}

@Composable
private fun TaskTextField(
    value: String,
    hint: String,
    max: Int,
    testTag: String,
    onChange: (String) -> Unit,
) {
    Box(
        modifier =
            Modifier
                .keepsKeyboard()
                .fillMaxWidth()
                .heightIn(min = 88.dp)
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.appSurfaceSunken)
                .padding(Spacing.s3),
    ) {
        BasicTextField(
            value = value,
            onValueChange = { onChange(it.take(max)) },
            textStyle = PantopusTextStyle.body.copy(color = PantopusColors.appText),
            cursorBrush = SolidColor(PantopusColors.primary600),
            minLines = 3,
            maxLines = 6,
            modifier = Modifier.fillMaxWidth().testTag(testTag),
            decorationBox = { inner ->
                if (value.isEmpty()) Text(hint, style = PantopusTextStyle.body, color = PantopusColors.appTextMuted)
                inner()
            },
        )
    }
}

/** "Good to know": the poster's answers for this kind of task. Pickup and drop-off have a card of their own. */
internal fun answersModule(
    gig: GigDto,
    isPoster: Boolean,
): ContentDetailModule.Facts? {
    val hasStops = !gig.pickupAddress.isNullOrEmpty() && !gig.dropoffAddress.isNullOrEmpty()
    val rows =
        gig.answers.orEmpty()
            .filterNot { hasStops && it.key in setOf("pickup", "dropoff") }
            .map { ContentDetailModule.Facts.Row(it.label, it.value, locked = isPoster && it.helperOnly) }
    if (rows.isEmpty() && gig.answersNote == null) return null
    return ContentDetailModule.Facts("answers", "Good to know", rows, gig.answersNote)
}

@Composable
internal fun TaskFacts(facts: ContentDetailModule.Facts) {
    Column(modifier = Modifier.fillMaxWidth().testTag("gigDetail.answers"), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        facts.rows.forEach { row ->
            Column(modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                    Text(row.label, fontSize = 13.sp, color = PantopusColors.appTextSecondary)
                    if (row.locked) {
                        PantopusIconImage(
                            PantopusIcon.Lock,
                            "Only you and the helper you pick read this",
                            size = 12.dp,
                            tint = PantopusColors.appTextSecondary,
                        )
                    }
                }
                Text(row.value, fontSize = 15.sp, lineHeight = 21.sp, color = PantopusColors.appText)
            }
        }
        facts.note?.let { Text(it, fontSize = 12.5.sp, color = PantopusColors.appTextSecondary) }
    }
}
