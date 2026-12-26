@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.handover

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.ai.AICareConfirmDto
import app.pantopus.android.data.api.models.deals.HandoverCodeWayDto
import app.pantopus.android.data.api.models.deals.HandoverNowDto
import app.pantopus.android.data.api.models.deals.KeptReservationDto
import app.pantopus.android.data.deals.HandoverStep
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.theme.PantopusColors

private const val STILL = "still"
private const val HANDED = "handed"
private const val CANCEL = "cancel"
private const val DONE = "done"
private const val DIGITS = 6

/** What the seller can do. Nothing here charges a card by their word: only the buyer's yes does, or the buyer's code. */
@Composable
internal fun SellerPart(
    ui: HandoverUi,
    online: Boolean,
    viewModel: HandoverViewModel,
) {
    val kept = ui.offer?.reservation ?: return
    val free = online && ui.busy == null && !ui.rests
    val now = kept.now
    ui.offer?.view?.outdated?.let { DealCard(it.line, null, Modifier.testTag("handover.outdated"), tone = DealTone.Warn) }
    if (now == null || ui.isBeforeTheHold) {
        if (kept.state == KeptReservationDto.RESERVED) NotPaidYet(ui, free, viewModel)
        return
    }
    var opened by rememberSaveable(now.mark) { mutableStateOf<String?>(null) }
    var typing by rememberSaveable(now.mark) { mutableStateOf(false) }
    val close = { opened = null }
    val code = now.code
    if (typing && code?.enabled == true) {
        // Alone while it is typed: nothing beside it ends the sale or says that they have it.
        CodeForm(ui, code, free, onClose = { typing = false }) { digits -> viewModel.send(CODE, HandoverStep.Code(digits)) }
        return
    }
    SellerSteps(ui, now, free, viewModel, onCode = { typing = true }) { opened = it }
    Opened(opened, now, ui, free, close, viewModel)
}

/** What the seller can say, the buyer's code first (59B): it is the way at a door without a connection. */
@Composable
@Suppress("LongParameterList")
private fun SellerSteps(
    ui: HandoverUi,
    now: HandoverNowDto,
    free: Boolean,
    viewModel: HandoverViewModel,
    onCode: () -> Unit,
    onOpen: (String) -> Unit,
) {
    DealGroup {
        now.stillHave?.let {
            now.wayOut?.let { out -> DealNote(out, Modifier.testTag("handover.wayOut")) }
            CareButton(
                it.label,
                { if (it.title != null) onOpen(STILL) else viewModel.send(STILL, HandoverStep.StillHave) },
                Modifier.fillMaxWidth().testTag("handover.still"),
                kind = CareButtonKind.Filled,
                enabled = free,
                busy = ui.busy == STILL,
            )
        }
        now.code?.let { WaitingButton(it.label, onCode, "handover.enterCode", enabled = free && it.enabled, why = it.why) }
        now.handedOver?.let {
            WaitingButton(
                it.label,
                { onOpen(HANDED) },
                "handover.handed",
                enabled = free && it.enabled,
                busy = ui.busy == HANDED,
                why = it.why,
            )
        }
        TimeWay(ui, now, free) {
            viewModel.saidRead()
            onOpen(TIME)
        }
        now.cancel?.let {
            WaitingButton(
                it.label,
                { onOpen(CANCEL) },
                "handover.cancel",
                enabled = free,
                busy = ui.busy == CANCEL,
                kind = CareButtonKind.Destructive,
            )
        }
    }
}

@Composable
@Suppress("LongParameterList")
private fun Opened(
    opened: String?,
    now: HandoverNowDto,
    ui: HandoverUi,
    free: Boolean,
    close: () -> Unit,
    viewModel: HandoverViewModel,
) {
    val cancel = now.cancel
    val suggest = now.time?.suggest
    when {
        opened == TIME && suggest != null ->
            NewTimeSheet(suggest, ui, free, close) { step -> viewModel.send(TIME, step) { done -> if (done) close() } }
        opened == STILL -> Ask(now.stillHave?.question(), close) { viewModel.send(STILL, HandoverStep.StillHave) }
        opened == HANDED -> Ask(now.handedOver?.question(), close) { viewModel.send(HANDED, HandoverStep.HandedOver) }
        opened == CANCEL && cancel?.reasons != null ->
            CancelSheet(cancel, ui, "Cancel this sale", busy = ui.busy == CANCEL, free = free, onClose = close) { reason ->
                viewModel.send(CANCEL, HandoverStep.LetGo(reason)) { close() }
            }
        opened == CANCEL && cancel != null ->
            Ask(AICareConfirmDto("Cancel this sale?", cancel.line, "Cancel this sale", "Keep it"), close, destructive = true) {
                viewModel.send(CANCEL, HandoverStep.LetGo(null))
            }
    }
}

/** The small way beside the buyer's own yes: their six digits, typed here. The bold line stands over it all the time. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun CodeForm(
    ui: HandoverUi,
    way: HandoverCodeWayDto,
    free: Boolean,
    onClose: () -> Unit,
    onCode: (String) -> Unit,
) {
    // Not kept when the app is put away.
    var digits by remember { mutableStateOf("") }
    val ready = free && digits.length == DIGITS
    val send = {
        if (ready) {
            onCode(digits)
            digits = ""
        }
    }
    val focus = remember { FocusRequester() }
    val sight = remember { BringIntoViewRequester() }
    // Also after a wrong one: while it is looked at the field can't be typed in, and that takes the cursor away.
    LaunchedEffect(ui.busy) { if (ui.busy == null) focus.requestFocus() }
    // The keyboard would cover the button that sends it.
    val keyboard = WindowInsets.ime.getBottom(LocalDensity.current)
    LaunchedEffect(keyboard) { if (keyboard > 0) sight.bringIntoView() }
    DealGroup(Modifier.bringIntoViewRequester(sight).testTag("handover.codeForm")) {
        DealLabel("The buyer’s six digits")
        BasicTextField(
            value = digits,
            onValueChange = { typed -> digits = typed.filter(Char::isDigit).take(DIGITS) },
            enabled = ui.busy == null,
            singleLine = true,
            textStyle =
                TextStyle(
                    fontSize = 28.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 6.sp,
                    color = PantopusColors.appText,
                    textAlign = TextAlign.Center,
                ),
            cursorBrush = SolidColor(PantopusColors.primary600),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { send() }),
            modifier =
                Modifier
                    .fillMaxWidth()
                    .focusRequester(focus)
                    .clip(FIELD)
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorderStrong, FIELD)
                    .heightIn(min = 60.dp)
                    .padding(vertical = 14.dp)
                    .semantics { contentDescription = "The buyer’s six digits" }
                    .testTag("handover.codeField"),
        )
        val left = way.triesLeft ?: 0
        val wrong = ui.said?.takeIf { it.what == CODE }?.words
        if (wrong != null) {
            DealProblem(wrong, Modifier.testTag("handover.codeWrong"))
        } else {
            DealNote("It charges their card. ${if (left == 1) "One try is" else "$left tries are"} left.")
        }
        CareButton(
            "Confirm with this code",
            send,
            Modifier.fillMaxWidth().testTag("handover.codeSend"),
            kind = CareButtonKind.Filled,
            enabled = ready,
            busy = ui.busy == CODE,
        )
        CareTextAction("Not now", onClose, Modifier.fillMaxWidth().testTag("handover.codeClose"), enabled = ui.busy == null)
    }
}

private val FIELD = RoundedCornerShape(14.dp)

/** Nobody has paid in Pantopus: they wait, were paid another way, or withdraw their yes. */
@Composable
private fun NotPaidYet(
    ui: HandoverUi,
    free: Boolean,
    viewModel: HandoverViewModel,
) {
    var asks by rememberSaveable { mutableStateOf<String?>(null) }
    val price = dollars(ui.offer?.cents ?: 0)
    val costs = (ui.offer?.cents ?: 0) > 0
    DealGroup {
        CareButton(
            "Mark it done",
            { asks = DONE },
            Modifier.fillMaxWidth().testTag("handover.done"),
            kind = CareButtonKind.Outlined,
            enabled = free,
            busy = ui.busy == DONE,
        )
        CareButton(
            "Withdraw acceptance",
            { asks = CANCEL },
            Modifier.fillMaxWidth().testTag("handover.release"),
            kind = CareButtonKind.Destructive,
            enabled = free,
            busy = ui.busy == CANCEL,
        )
    }
    val close = { asks = null }
    when (asks) {
        DONE -> {
            val words =
                if (costs) {
                    AICareConfirmDto(
                        "Were you paid another way?",
                        "Nothing was paid in Pantopus. Mark it done only if ${ui.other} has it and you have your $price.",
                        "Yes, mark it done",
                        "Not yet",
                    )
                } else {
                    AICareConfirmDto("Did ${ui.other} get it?", "This ends the sale.", "Mark it done", "Not yet")
                }
            Ask(words, close) { viewModel.send(DONE, if (costs) HandoverStep.PaidAnotherWay else HandoverStep.Received) }
        }
        CANCEL ->
            Ask(
                AICareConfirmDto(
                    "Withdraw your acceptance?",
                    "It’s on sale again, and ${ui.other} is told. Nothing was charged.",
                    "Withdraw acceptance",
                    "Keep it",
                ),
                close,
                destructive = true,
            ) { viewModel.send(CANCEL, HandoverStep.LetGo(null)) }
    }
}
