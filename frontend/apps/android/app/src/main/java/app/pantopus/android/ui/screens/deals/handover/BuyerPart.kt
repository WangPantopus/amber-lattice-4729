@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.handover

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.ai.AICareConfirmDto
import app.pantopus.android.data.api.models.deals.HandoverCancelDto
import app.pantopus.android.data.api.models.deals.HandoverNowDto
import app.pantopus.android.data.api.models.deals.HoldChangeDto
import app.pantopus.android.data.api.models.deals.KeptCheckoutDto
import app.pantopus.android.data.api.models.deals.KeptConfirmDto
import app.pantopus.android.data.api.models.deals.KeptOfferDto
import app.pantopus.android.data.api.models.deals.KeptPayDto
import app.pantopus.android.data.api.models.deals.KeptReservationDto
import app.pantopus.android.data.deals.HandoverStep
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.screens.deals.ChoiceKind
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.ResultCard
import app.pantopus.android.ui.screens.deals.ThingPhoto
import app.pantopus.android.ui.screens.deals.bid.zoned
import app.pantopus.android.ui.screens.deals.cardFrom
import app.pantopus.android.ui.screens.deals.handle.hourWords
import app.pantopus.android.ui.screens.gigs.gigInstant
import app.pantopus.android.ui.screens.settings.rules.CareQuestion
import java.time.Instant

private const val YES = "yes"
private const val CANCEL = "cancel"
private const val PROBLEM = "problem"
private const val DONT_HAVE = "dontHave"
private const val RECEIVED = "received"

/** Where a buyer's page leads. */
internal class BuyerRoutes(
    val onLookAgain: () -> Unit,
    val onCode: () -> Unit,
    val onMessage: (() -> Unit)?,
    val onReceipt: () -> Unit,
    val onHours: (dealId: String) -> Unit,
)

/** No card is held: not yet, or not any more, because the bank ended the hold or it couldn't be charged. Then it can be held again. */
internal val HandoverUi.isBeforeTheHold: Boolean get() = now == null || now?.state == HandoverNowDto.HOLD_ENDED

/** What the buyer can do, in the order somebody needs it. */
@Composable
internal fun BuyerPart(
    ui: HandoverUi,
    online: Boolean,
    viewModel: HandoverViewModel,
    routes: BuyerRoutes,
) {
    val offer = ui.offer ?: return
    val kept = offer.reservation ?: return
    val free = online && ui.busy == null && !ui.rests
    offer.view?.outdated?.let {
        DealCard(
            "Look at your offer again",
            it.line,
            Modifier.testTag("handover.outdated"),
            tone = DealTone.Warn,
            onClick = routes.onLookAgain,
        )
    }
    val now = kept.now
    if (now == null || ui.isBeforeTheHold) {
        BeforeTheHold(ui, kept, free, viewModel, routes)
    } else {
        offer.checkout?.confirm?.let { confirm ->
            Confirm(
                confirm,
                ui.ticked,
                viewModel::tick,
                waitsUntil = now.problem?.why ?: now.code?.why,
                online = online,
                free = free,
                busy = ui.busy == YES,
            ) {
                viewModel.send(YES, HandoverStep.Confirm(confirm))
            }
        }
        AtTheDoor(ui, now, free, viewModel, routes.onCode)
    }
    ReceiptLink(offer, routes.onReceipt)
}

/** What they had allowed, and what came of it: also once it was canceled or paid. */
@Composable
internal fun ReceiptLink(
    offer: KeptOfferDto?,
    onReceipt: () -> Unit,
) {
    offer?.receipt?.let { CareTextAction(it.label, onReceipt, Modifier.fillMaxWidth().testTag("handover.receipt")) }
}

/**
 * What they look at before their yes. The button works from the handover time on, once each is ticked; the ticks are for these
 * terms alone and are never sent.
 */
@Composable
@Suppress("LongParameterList")
private fun Confirm(
    confirm: KeptConfirmDto,
    ticked: Set<String>,
    onTick: (String) -> Unit,
    waitsUntil: String?,
    online: Boolean,
    free: Boolean,
    busy: Boolean,
    onYes: () -> Unit,
) = DealGroup(Modifier.testTag("handover.confirm")) {
    val all = confirm.checks.all { it.key in ticked }
    DealLabel(confirm.title)
    confirm.checks.forEach { check ->
        DealChoice(
            check.label,
            null,
            chosen = check.key in ticked,
            onChoose = { onTick(check.key) },
            modifier = Modifier.testTag("handover.check.${check.key}"),
            kind = ChoiceKind.Toggle,
            enabled = confirm.enabled,
            box = true,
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
    val why =
        when {
            !confirm.enabled -> waitsUntil
            !online -> "This needs a connection. Without one, use the code below."
            !all -> "Look at each of these first."
            else -> null
        }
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
                why = code.why.takeIf { it != said && it != now.problem?.why },
            )
        }
        now.problem?.let {
            WaitingButton(
                it.label,
                { opened = PROBLEM },
                "handover.problem",
                enabled = free && it.enabled,
                why = it.why,
            )
        }
        now.dontHave?.let {
            now.wayOut?.let { out -> DealNote(out, Modifier.testTag("handover.wayOut")) }
            WaitingButton(it.label, { opened = DONT_HAVE }, "handover.dontHave", enabled = free, busy = ui.busy == DONT_HAVE)
        }
        TimeWay(ui, now, free) {
            viewModel.saidRead()
            opened = TIME
        }
        now.cancel?.let {
            WaitingButton(
                it.label,
                { opened = CANCEL },
                "handover.cancel",
                enabled = free,
                busy = ui.busy == CANCEL,
                why = it.withoutReason(),
                kind = CareButtonKind.Destructive,
            )
        }
    }
    Opened(opened, ui, now, free, close, viewModel)
}

/** Until when nobody asks why: they may not have been there when their card was held (06B). Null once a reason is asked. */
private fun HandoverCancelDto.withoutReason(): String? =
    freeUntil
        .zoned()
        ?.takeIf { reasons == null && it.toInstant() > Instant.now() }
        ?.let { "No reason needed until ${hourWords(it)}." }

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
    val suggest = now.time?.suggest
    when {
        opened == TIME && suggest != null ->
            NewTimeSheet(suggest, ui, free, close) { step -> viewModel.send(TIME, step) { done -> if (done) close() } }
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

/** The seller said yes (83A): the thing, its whole price, until when, and the one button. */
@Composable
internal fun HoldFirst(
    ui: HandoverUi,
    online: Boolean,
    viewModel: HandoverViewModel,
    onHours: (dealId: String) -> Unit,
) {
    val offer = ui.offer ?: return
    val pay = offer.reservation?.pay ?: return
    // What Pantopus does, or why it doesn't, comes first: "You can also hold it on your card yourself, …" goes on from it.
    val said = listOfNotNull(offer.reservation?.beforeHold, pay.line, pay.note).filter { it.isNotBlank() }
    ResultCard(
        card = cardFrom(offer.view?.title ?: dollars(offer.cents), said.firstOrNull()),
        badge = offer.badge,
        modifier = Modifier.testTag("handover.first"),
        // All of it is read before the hold (17-founder-review.md, 1.2).
        lines = said.drop(1),
        underLine = offer.reservation?.changeHours?.let { change -> { ChangeHours(change, onHours) } },
        photo = { ThingPhoto(ui.photo, Modifier.fillMaxWidth().height(PHOTO.dp), ui.category) },
        action =
            DealAction(
                pay.button,
                viewModel::holdCard,
                enabled = online && ui.busy == null && !ui.rests,
                busy = ui.busy == HandoverViewModel.HOLD,
                tag = "handover.hold",
            ).takeIf { ui.canHold },
    )
}

/** Pantopus waits for their hours: here they want to change them most. */
@Composable
private fun ChangeHours(
    change: HoldChangeDto?,
    onHours: (dealId: String) -> Unit,
) {
    val deal = change?.dealId ?: return
    CareTextAction(change.label, { onHours(deal) }, Modifier.testTag("handover.hours"))
}

private const val PHOTO = 170

/** The card's form can be opened: the bank isn't being asked, and the server says that this one can be paid. */
private val HandoverUi.canHold: Boolean get() = !waitsForBank && offer?.checkout?.canContinue != false

/** Before a card is held: the one step that is missing is the button, everything else is a quiet row. */
@Composable
private fun BeforeTheHold(
    ui: HandoverUi,
    kept: KeptReservationDto,
    free: Boolean,
    viewModel: HandoverViewModel,
    routes: BuyerRoutes,
) {
    var asks by rememberSaveable { mutableStateOf<String?>(null) }
    // Nobody pays over a correction they haven't looked at: that comes first.
    kept.pay?.takeIf {
        ui.offer?.view?.outdated == null && !(ui.isToPay && ui.canHold)
    }?.let { HoldStep(ui, it, kept, free, routes.onHours, viewModel::holdCard) }
    kept.whatHappens?.takeIf { kept.pay == null }?.let { DealCard(it.title, it.line) }
    OtherWays(ui, kept, free, routes.onMessage) { asks = it }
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
@Suppress("LongParameterList")
private fun HoldStep(
    ui: HandoverUi,
    pay: KeptPayDto,
    kept: KeptReservationDto,
    free: Boolean,
    onHours: (dealId: String) -> Unit,
    onHold: () -> Unit,
) = DealGroup(Modifier.testTag("handover.pay")) {
    if (!ui.isToPay) {
        kept.beforeHold?.let { DealNote(it) }
        ChangeHours(kept.changeHours, onHours)
        pay.note.ifBlank { null }?.let { DealNote(it) }
    }
    when {
        ui.waitsForBank -> DealCard(STILL_CHECKING, null, Modifier.testTag("handover.waits"), tone = DealTone.Info, live = true)
        !ui.canHold ->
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
}

/** The quiet rows: the chat, any other way to pay with what is missing then, and calling it off. */
@Composable
private fun OtherWays(
    ui: HandoverUi,
    kept: KeptReservationDto,
    free: Boolean,
    onMessage: (() -> Unit)?,
    onAsk: (String) -> Unit,
) = DealGroup {
    var open by rememberSaveable { mutableStateOf(false) }
    val other = kept.pay?.other
    // Nobody knows, or a card is held and its page couldn't be read: nothing here may end the sale beside it.
    val asksBank = kept.state != KeptReservationDto.RESERVED
    // Once a card was tried only the seller can say that it was paid another way: the server refuses the buyer's word.
    val checkout = ui.offer?.checkout
    // Nor while Pantopus is asking the bank by itself: no card was tried on this page then, and the server refuses it too.
    val byHand = !asksBank && ui.now == null && checkout?.paymentStatus == null && checkout?.state != KeptCheckoutDto.PROCESSING
    val rows =
        listOfNotNull<@Composable () -> Unit>(
            onMessage?.let {
                {
                    DealRow(
                        "Message the seller",
                        "",
                        Modifier.testTag("handover.chat"),
                        onClick = it,
                        does = "Open the chat",
                    )
                }
            },
            other?.let {
                {
                    DealRow(
                        it.label,
                        "",
                        Modifier.testTag("handover.other"),
                        onClick = { open = !open },
                        does = if (open) "Close" else "Open",
                    )
                }
            },
        )
    if (rows.isNotEmpty()) DealRowsCard(rows = rows)
    if (other != null && open) DealNote(other.line, Modifier.testTag("handover.other.line"))
    if (byHand && (open || other == null)) {
        CareButton(
            "I have it",
            { onAsk(RECEIVED) },
            Modifier.fillMaxWidth().testTag("handover.received"),
            kind = CareButtonKind.Outlined,
            enabled = free,
            busy = ui.busy == RECEIVED,
        )
    }
    kept.cancel?.takeIf { !asksBank }?.let {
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
