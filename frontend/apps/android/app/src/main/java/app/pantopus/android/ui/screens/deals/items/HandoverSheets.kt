@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.security.SecureScreenEffect
import app.pantopus.android.data.api.models.deals.HandoverCancelDto
import app.pantopus.android.data.api.models.deals.HandoverProblemDto
import app.pantopus.android.data.api.models.deals.HandoverReasonDto
import app.pantopus.android.data.api.models.deals.HandoverStepDto
import app.pantopus.android.data.deals.HandoverCodeStore
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionFact
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.bid.zoned
import app.pantopus.android.ui.screens.deals.handle.hourWords
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val SEND = "send"
private const val NO = "no"

/** What opens over a handover. */
@Composable
internal fun HandoverSheets(
    ui: HandoverUi,
    online: Boolean,
    viewModel: HandoverViewModel,
    routes: HandoverRoutes,
) {
    val now = ui.now
    when (ui.asking) {
        HandoverAsk.Cancel -> now?.cancel?.let { CancelSheet(it, ui, online, viewModel, routes) }
        HandoverAsk.Problem -> now?.problem?.let { ProblemSheet(it, ui, online, viewModel) }
        HandoverAsk.ShowCode -> ui.code?.takeIf { it.isOpen }?.let { CodeSheet(it, viewModel::close) }
        HandoverAsk.TypeCode -> TypeCodeSheet(ui, online, viewModel)
        HandoverAsk.StillHave -> now?.stillHave?.let { StepQuestion(it, viewModel::stillHave, viewModel::close) }
        HandoverAsk.HandedOver -> now?.handedOver?.let { StepQuestion(it, viewModel::handedOver, viewModel::close) }
        HandoverAsk.DontHave -> now?.dontHave?.let { StepQuestion(it, viewModel::dontHave, viewModel::close) }
        HandoverAsk.Confirm, null -> Unit
    }
}

@Composable
private fun StepQuestion(
    step: HandoverStepDto,
    onYes: () -> Unit,
    onNo: () -> Unit,
) = Question(step.title ?: step.label, step.body.orEmpty(), step.yes ?: step.label, step.no ?: "Not yet").Dialog(
    onYes = {
        onNo()
        onYes()
    },
    onNo = onNo,
)

/**
 * Why somebody cancels (82B): what is told, apart from what only Pantopus reads. Nothing is chosen at first. In the first minutes
 * there is no list: one question and one tap.
 */
@Composable
private fun CancelSheet(
    cancel: HandoverCancelDto,
    ui: HandoverUi,
    online: Boolean,
    viewModel: HandoverViewModel,
    routes: HandoverRoutes,
) {
    val told = cancel.reasons.orEmpty()
    val privates = cancel.privateReasons?.choices.orEmpty()
    val all = told + privates
    val chosen = ui.reason?.let(all::getOrNull)
    val ready = all.isEmpty() || chosen != null
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.X,
                tone = CareTone.Muted,
                title = if (all.isEmpty()) "Cancel this ${if (ui.sells) "sale" else "purchase"}?" else "Why are you canceling?",
                subtitle = ui.title.ifBlank { null },
                warning = DealWords.OFFLINE.takeIf { !online }?.let { DecisionFact(PantopusIcon.AlertCircle, it) },
                primary = DecisionButton(cancel.label, SEND, busy = ui.busy == HandoverAsk.Cancel, enabled = online && ready && ui.isFree),
                quiet = listOf(DecisionButton("Keep it", NO, enabled = ui.isFree)),
            ),
        onButton = { if (it.key == SEND) viewModel.cancel(chosen?.key) else viewModel.close() },
        onClose = viewModel::close,
        picture = {
            DealGroup {
                if (told.isNotEmpty()) {
                    DealLabel("${if (ui.sells) "The buyer" else "The seller"} reads this")
                    Reasons(told, 0, ui.reason, viewModel::chooseReason)
                }
                if (privates.isNotEmpty()) {
                    DealLabel(cancel.privateReasons?.line?.trimEnd('.').orEmpty())
                    Reasons(privates, told.size, ui.reason, viewModel::chooseReason)
                }
                chosen?.let { WhatIsRead(it, isTold = it in told, ui, routes) }
                cancel.line?.let { DealCard(it, null, Modifier.testTag("cancel.line"), tone = DealTone.Info) }
            }
        },
    )
}

@Composable
private fun Reasons(
    reasons: List<HandoverReasonDto>,
    from: Int,
    chosen: Int?,
    onChoose: (Int) -> Unit,
) = reasons.forEachIndexed { at, one ->
    DealChoice(
        one.label,
        null,
        chosen = chosen == from + at,
        onChoose = { onChoose(from + at) },
        modifier = Modifier.testTag("cancel.reason.${from + at}"),
        radio = true,
    )
}

/** What the other one reads follows the choice; a private reason, none and a block all read the same. */
@Composable
private fun WhatIsRead(
    reason: HandoverReasonDto,
    isTold: Boolean,
    ui: HandoverUi,
    routes: HandoverRoutes,
) {
    val who = if (ui.sells) "The buyer" else "The seller"
    DealNote("$who reads: “${if (isTold) "${reason.label}." else "This was canceled."}”", Modifier.testTag("cancel.reads"))
    reason.safety?.let { safety ->
        DealCard(safety.line, null, tone = DealTone.Warn)
        val handle = (if (ui.sells) ui.offer?.buyer else ui.offer?.seller)?.username
        if (handle != null) {
            // Each has its own page, reached from their profile.
            DealNoteAction(null, safety.block, { routes.onProfile(handle) }, Modifier.testTag("cancel.block"))
            DealNoteAction(null, safety.report, { routes.onProfile(handle) }, Modifier.testTag("cancel.report"))
        }
    }
}

/** "Something is wrong" (82A): what, and whether they have it. What follows is said under the answer, before it is sent. */
@Composable
private fun ProblemSheet(
    problem: HandoverProblemDto,
    ui: HandoverUi,
    online: Boolean,
    viewModel: HandoverViewModel,
) = DecisionSheet(
    ui =
        DecisionUi(
            icon = PantopusIcon.AlertCircle,
            tone = CareTone.Muted,
            title = problem.title.ifBlank { problem.label },
            subtitle = ui.title.ifBlank { null },
            warning = DealWords.OFFLINE.takeIf { !online }?.let { DecisionFact(PantopusIcon.AlertCircle, it) },
            primary =
                DecisionButton(
                    "Send",
                    SEND,
                    busy = ui.busy == HandoverAsk.Problem,
                    enabled = online && ui.what != null && ui.hasIt != null && ui.isFree,
                ),
            quiet = listOf(DecisionButton("Not now", NO, enabled = ui.isFree)),
        ),
    onButton = { if (it.key == SEND) viewModel.report() else viewModel.close() },
    onClose = viewModel::close,
    picture = {
        DealGroup {
            problem.warning?.let { DealCard(it, null, Modifier.testTag("problem.warning"), tone = DealTone.Warn) }
            problem.choices.forEach { one ->
                DealChoice(
                    one.label,
                    null,
                    chosen = ui.what == one.key,
                    onChoose = { one.key?.let(viewModel::chooseProblem) },
                    modifier = Modifier.testTag("problem.${one.key}"),
                    radio = true,
                )
            }
            problem.hasIt?.let { has ->
                DealLabel(has.question)
                DealChoice(
                    has.yes,
                    null,
                    ui.hasIt == true,
                    { viewModel.chooseHasIt(true) },
                    Modifier.testTag("problem.hasIt"),
                    radio = true,
                )
                DealChoice(
                    has.no,
                    null,
                    ui.hasIt == false,
                    { viewModel.chooseHasIt(false) },
                    Modifier.testTag("problem.hasNot"),
                    radio = true,
                )
                val follows = if (ui.hasIt == true) has.yesLine else has.noLine.takeIf { ui.hasIt == false }
                follows?.let { DealCard(it, null, Modifier.testTag("problem.follows"), tone = DealTone.Info, live = true) }
            }
        }
    },
)

/** The code, large, with what giving it away does over it. It is in no picture, of the screen or of the open apps. */
@Composable
private fun CodeSheet(
    code: HandoverCodeStore.Code,
    onClose: () -> Unit,
) {
    SecureScreenEffect()
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.Lock,
                tone = CareTone.Sky,
                title = "Your code",
                primary = null,
                quiet = listOf(DecisionButton("Close", NO)),
            ),
        onButton = { onClose() },
        onClose = onClose,
        picture = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                code.warning?.let { DealCard(it, null, Modifier.testTag("code.warning"), tone = DealTone.Warn) }
                Text(
                    code.digits.chunked(HALF).joinToString(" "),
                    fontSize = 40.sp,
                    lineHeight = 50.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.appText,
                    // One digit after the other, as somebody would read them out.
                    modifier = Modifier.testTag("code.digits").semantics { contentDescription = code.digits.toList().joinToString(" ") },
                )
            }
        },
    )
}

private const val HALF = 3

/** The seller types what the buyer's phone shows; the bold line stays over the field. */
@Composable
private fun TypeCodeSheet(
    ui: HandoverUi,
    online: Boolean,
    viewModel: HandoverViewModel,
) = DecisionSheet(
    ui =
        DecisionUi(
            icon = PantopusIcon.Lock,
            tone = CareTone.Sky,
            title = ui.now?.code?.label ?: "Enter the buyer’s code",
            warning = (ui.said ?: DealWords.OFFLINE.takeIf { !online })?.let { DecisionFact(PantopusIcon.AlertCircle, it) },
            primary =
                DecisionButton(
                    "Confirm the code",
                    SEND,
                    busy = ui.busy == HandoverAsk.TypeCode,
                    enabled = online && ui.typed.length == HandoverViewModel.DIGITS && ui.isFree,
                ),
            quiet = listOf(DecisionButton("Not now", NO, enabled = ui.isFree)),
        ),
    onButton = { if (it.key == SEND) viewModel.confirmCode() else viewModel.close() },
    onClose = viewModel::close,
    takesKeyboard = true,
    picture = {
        DealGroup {
            ui.now?.warning?.let { DealHeading(it) }
            DealInput(ui.typed, viewModel::type, "The six digits", "handover.typed")
        }
    },
)

private val DAY = DateTimeFormatter.ofPattern("EEEE", Locale.US)

/** "From Saturday at 9:30 AM.", on the clock where the thing is. */
internal fun String?.opensWords(zone: String?): String? {
    val there = zone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()
    val at = zoned(there) ?: return null
    val day = if (at.toLocalDate() == ZonedDateTime.now(there).toLocalDate()) "today" else at.format(DAY)
    return "From $day at ${hourWords(at)}."
}
