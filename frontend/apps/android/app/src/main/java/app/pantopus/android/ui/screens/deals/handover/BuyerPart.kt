@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.handover

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextAlign
import app.pantopus.android.data.api.models.ai.AICareConfirmDto
import app.pantopus.android.data.api.models.deals.HandoverNowDto
import app.pantopus.android.data.api.models.deals.KeptConfirmDto
import app.pantopus.android.data.api.models.deals.KeptPayDto
import app.pantopus.android.data.api.models.deals.KeptReservationDto
import app.pantopus.android.data.deals.HandoverStep
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.screens.deals.ChoiceKind
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.gigs.gigInstant
import app.pantopus.android.ui.screens.settings.rules.CareQuestion
import java.time.Instant

private const val YES = "yes"
private const val CANCEL = "cancel"
private const val PROBLEM = "problem"
private const val DONT_HAVE = "dontHave"
private const val RECEIVED = "received"

/** What the buyer can do, in the order somebody needs it. */
@Composable
internal fun BuyerPart(
    ui: HandoverUi,
    online: Boolean,
    viewModel: HandoverViewModel,
    onListing: () -> Unit,
    onCode: () -> Unit,
) {
    val offer = ui.offer ?: return
    val kept = offer.reservation ?: return
    val free = online && ui.busy == null && !ui.rests
    offer.view?.outdated?.let {
        DealCard("Look at your offer again", it.line, Modifier.testTag("handover.outdated"), tone = DealTone.Warn, onClick = onListing)
    }
    val now = kept.now
    // The bank ended the hold, or the card couldn't be charged: it can be held again, as at first.
    if (now == null || now.state == HandoverNowDto.HOLD_ENDED) {
        BeforeTheHold(ui, kept, free, viewModel)
    } else {
        offer.checkout?.confirm?.let { confirm ->
            Confirm(confirm, waitsUntil = now.problem?.why ?: now.code?.why, free = free, busy = ui.busy == YES) {
                viewModel.send(YES, HandoverStep.Confirm(confirm))
            }
        }
        AtTheDoor(ui, now, free, viewModel, onCode)
    }
}

/**
 * What they look at before their yes. The button works from the handover time on, once each is ticked; the ticks are for these
 * terms alone and are never sent.
 */
@Composable
private fun Confirm(
    confirm: KeptConfirmDto,
    waitsUntil: String?,
    free: Boolean,
    busy: Boolean,
    onYes: () -> Unit,
) = DealGroup(Modifier.testTag("handover.confirm")) {
    var ticked by rememberSaveable(confirm.termsKey) { mutableStateOf(emptyList<String>()) }
    val all = confirm.checks.all { it.key in ticked }
    DealLabel(confirm.title)
    confirm.checks.forEach { check ->
        DealChoice(
            check.label,
            null,
            chosen = check.key in ticked,
            onChoose = { ticked = if (check.key in ticked) ticked - check.key else ticked + check.key },
            modifier = Modifier.testTag("handover.check.${check.key}"),
            kind = ChoiceKind.Toggle,
            enabled = confirm.enabled,
        )
    }
    DealNote("${confirm.body} Nobody else can confirm it for you.")
    CareButton(
        confirm.yes,
        onYes,
        Modifier.fillMaxWidth().testTag("handover.yes"),
        kind = CareButtonKind.Filled,
        enabled = free && confirm.enabled && all,
        busy = busy,
    )
    val why = if (!confirm.enabled) waitsUntil else "Look at each of these first.".takeIf { !all }
    why?.let { DealNote(it, Modifier.fillMaxWidth().testTag("handover.yes.why"), align = TextAlign.Center) }
}

/** The ways beside the yes: the code, something wrong, going home without it, and canceling. */
@Composable
private fun AtTheDoor(
    ui: HandoverUi,
    now: HandoverNowDto,
    free: Boolean,
    viewModel: HandoverViewModel,
    onCode: () -> Unit,
) {
    var opened by rememberSaveable(now.mark) { mutableStateOf<String?>(null) }
    val close = { opened = null }
    // The same moment stands under the first button already.
    val said = ui.offer?.checkout?.confirm?.takeIf { !it.enabled }?.let { now.problem?.why ?: now.code?.why }
    DealGroup {
        now.code?.let { code ->
            // The one in hand is shown from its time on, also without a connection.
            val inHand = ui.code != null && gigInstant(ui.code.showFrom)?.let { it <= Instant.now() } == true
            WaitingButton(
                code.label,
                onCode,
                "handover.code",
                enabled = (code.enabled || inHand) && ui.busy == null,
                why = code.why.takeIf { it != said },
            )
        }
        now.problem?.let {
            WaitingButton(
                it.label,
                { opened = PROBLEM },
                "handover.problem",
                enabled = free && it.enabled,
                why = it.why.takeIf { why -> why != said },
            )
        }
        now.dontHave?.let {
            now.wayOut?.let { out -> DealNote(out, Modifier.testTag("handover.wayOut")) }
            WaitingButton(it.label, { opened = DONT_HAVE }, "handover.dontHave", enabled = free, busy = ui.busy == DONT_HAVE)
        }
        now.cancel?.let {
            WaitingButton(
                it.label,
                { opened = CANCEL },
                "handover.cancel",
                enabled = free,
                busy = ui.busy == CANCEL,
                kind = CareButtonKind.Destructive,
            )
        }
    }
    Opened(opened, ui, now, free, close, viewModel)
}

/** The sheet or question of the button that was pressed. */
@Composable
@Suppress("LongParameterList")
private fun Opened(
    opened: String?,
    ui: HandoverUi,
    now: HandoverNowDto,
    free: Boolean,
    close: () -> Unit,
    viewModel: HandoverViewModel,
) {
    val price = dollars(ui.offer?.checkout?.confirm?.totalCents ?: ui.offer?.cents ?: 0)
    val problem = now.problem
    val cancel = now.cancel
    when {
        opened == PROBLEM && problem != null ->
            ProblemSheet(problem, busy = ui.busy == PROBLEM, free = free, onClose = close) { what, hasIt ->
                viewModel.send(PROBLEM, HandoverStep.Problem(what, hasIt)) { close() }
            }
        opened == DONT_HAVE && now.dontHave != null ->
            Ask(now.dontHave.question(), close) { viewModel.send(DONT_HAVE, HandoverStep.DontHave) }
        opened == CANCEL && cancel != null -> {
            val yes = if (cancel.asksSeller) "Cancel and ask the seller" else "Cancel and release $price"
            if (cancel.reasons != null) {
                CancelSheet(cancel, ui, yes, busy = ui.busy == CANCEL, free = free, onClose = close) { reason ->
                    viewModel.send(CANCEL, HandoverStep.LetGo(reason)) { close() }
                }
            } else {
                Ask(AICareConfirmDto("Cancel this purchase?", cancel.line, yes, "Keep it"), close, destructive = true) {
                    viewModel.send(CANCEL, HandoverStep.LetGo(null))
                }
            }
        }
    }
}

/** One question, one tap. */
@Composable
internal fun Ask(
    words: AICareConfirmDto?,
    onClose: () -> Unit,
    destructive: Boolean = false,
    onYes: () -> Unit,
) {
    if (words == null) return
    CareQuestion(
        words,
        onYes = {
            onClose()
            onYes()
        },
        onNo = onClose,
        destructive = destructive,
    )
}

/** Before a card is held (83A): the one step that is missing is the button, everything else is a quiet row. */
@Composable
private fun BeforeTheHold(
    ui: HandoverUi,
    kept: KeptReservationDto,
    free: Boolean,
    viewModel: HandoverViewModel,
) {
    var asks by rememberSaveable { mutableStateOf<String?>(null) }
    kept.pay?.let { HoldStep(ui, it, kept.beforeHold, free, viewModel::holdCard) }
    kept.whatHappens?.takeIf { kept.pay == null }?.let { DealCard(it.title, it.line) }
    if (kept.state != "checking") OtherWays(ui, kept, free) { asks = it }
    when (asks) {
        RECEIVED ->
            Ask(
                AICareConfirmDto("Do you have it?", "This ends the sale. Nothing is charged in Pantopus.", "I have it", "Not yet"),
                { asks = null },
            ) { viewModel.send(RECEIVED, HandoverStep.Received) }
        CANCEL ->
            Ask(
                AICareConfirmDto(
                    "Release this reservation?",
                    "It’s on sale again, and the seller is told. Nothing was charged.",
                    kept.cancel?.label ?: "Release reservation",
                    "Keep it",
                ),
                { asks = null },
                destructive = true,
            ) { viewModel.send(CANCEL, HandoverStep.LetGo(null)) }
    }
}

private const val STILL_CHECKING = "Your bank hasn’t answered yet. Don’t enter your card again: this page changes as soon as we know."

@Composable
private fun HoldStep(
    ui: HandoverUi,
    pay: KeptPayDto,
    beforeHold: String?,
    free: Boolean,
    onHold: () -> Unit,
) = DealGroup(Modifier.testTag("handover.pay")) {
    beforeHold?.let { DealNote(it, Modifier.testTag("handover.beforeHold")) }
    val can = ui.offer?.checkout?.canContinue == true
    when {
        ui.waitsForBank -> DealCard(STILL_CHECKING, null, Modifier.testTag("handover.waits"), tone = DealTone.Info, live = true)
        !can && ui.offer?.checkout != null ->
            DealCard(
                "We can’t open the card form right now. Try again in a moment.",
                null,
                Modifier.testTag("handover.cant"),
                live = true,
            )
        else ->
            CareButton(
                pay.button,
                onHold,
                Modifier.fillMaxWidth().testTag("handover.hold"),
                kind = CareButtonKind.Filled,
                enabled = free,
                busy = ui.busy == HandoverViewModel.HOLD,
            )
    }
    DealNote(pay.note, Modifier.fillMaxWidth(), align = TextAlign.Center)
}

@Composable
private fun OtherWays(
    ui: HandoverUi,
    kept: KeptReservationDto,
    free: Boolean,
    onAsk: (String) -> Unit,
) = DealGroup {
    var open by rememberSaveable { mutableStateOf(false) }
    val other = kept.pay?.other
    if (other != null) {
        DealRowsCard(
            rows =
                listOf {
                    DealRow(
                        other.label,
                        "",
                        Modifier.testTag("handover.other"),
                        onClick = { open = !open },
                        does = if (open) "Close" else "Open",
                    )
                },
        )
        if (open) DealNote(other.line, Modifier.testTag("handover.other.line"))
    }
    if (open || other == null) {
        CareButton(
            "I have it",
            { onAsk(RECEIVED) },
            Modifier.fillMaxWidth().testTag("handover.received"),
            kind = CareButtonKind.Outlined,
            enabled = free,
            busy = ui.busy == RECEIVED,
        )
    }
    kept.cancel?.let {
        CareButton(
            it.label,
            { onAsk(CANCEL) },
            Modifier.fillMaxWidth().testTag("handover.release"),
            kind = CareButtonKind.Destructive,
            enabled = free,
            busy = ui.busy == CANCEL,
        )
    }
}
