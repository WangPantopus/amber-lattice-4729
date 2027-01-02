package app.pantopus.android.ui.screens.gigs.again

import androidx.compose.runtime.Composable
import app.pantopus.android.data.api.models.gigs.VisitCardDto
import app.pantopus.android.data.api.models.gigs.VisitRequestDto
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealFooter

@Composable
internal fun VisitButtons(
    presses: VisitPresses,
    onTask: (String) -> Unit,
) {
    val ui = presses.ui
    val taskId = presses.request.taskId
    when {
        presses.request.isKnown && taskId != null ->
            DealFooter(DealAction("Open the visit", { onTask(taskId) }, tag = "visitRequest.open"))
        ui.can(VisitAnswer.Pay) -> {
            val needsAnother = presses.request.needsAnotherCard
            DealFooter(
                if (needsAnother) presses.otherCard else presses.pay,
                quiet = presses.otherCard.takeIf { !needsAnother },
                why = presses.takesSeconds,
                second = presses.takeBack.takeIf { ui.can(VisitAnswer.TakeBack) },
                secondEnds = true,
            )
        }
        ui.can(VisitAnswer.Yes) -> {
            // The helper's change where they still have one, else the no.
            val suggests = ui.can(VisitAnswer.Suggest)
            DealFooter(
                if (presses.wantsCard) presses.otherCard else presses.yes,
                quiet = presses.no.takeIf { suggests },
                why = presses.takesSeconds,
                second = if (suggests) presses.change else presses.no,
            )
        }
        ui.can(VisitAnswer.TakeBack) -> DealFooter(null, second = presses.takeBack, secondEnds = true)
    }
}

/** Before a yes the card is only chosen; once both said yes, the money is asked for with it. */
@Composable
internal fun RequestCardSheet(
    ui: VisitRequestUi,
    request: VisitRequestDto,
    online: Boolean,
    viewModel: VisitRequestViewModel,
) {
    val pays = request.state == "unpaid"
    val terms = request.agreedTime.terms
    val ask =
        VisitCardAsk(
            why = request.unpaid?.line ?: ui.card?.takeIf { it.isNoGood(request) }?.let(::whyNot),
            refusal = ui.refusal,
            // For this visit it can't be used: it isn't offered again.
            without = request.card?.id.takeIf { request.needsAnotherCard },
            chosen = ui.card?.id,
            known = listOfNotNull(request.card),
            button = { if (pays) VisitMoneyWords.book(request.otherName, terms, it) else "Use this card" },
            held = if (pays) ({ VisitMoneyWords.held(terms, it, VisitMoneyWords.NOW) }) else null,
            isBusy = ui.busy == VisitAnswer.Pay,
            isOpen = ui.can(VisitAnswer.Pay) || ui.can(VisitAnswer.Yes),
        )
    VisitCardSheet(
        ask,
        online,
        onUse = { if (pays) viewModel.send(VisitAnswer.Pay, card = it.id) else viewModel.choose(it) },
        onClose = { viewModel.open(null) },
    )
}

private fun whyNot(card: VisitCardDto): String = if (card.expired) "${card.name} has expired" else VisitMoneyWords.ENDS_FIRST

/** What can be pressed on a request: only what the server's `can` has. */
internal class VisitPresses(
    val ui: VisitRequestUi,
    val request: VisitRequestDto,
    private val online: Boolean,
    private val viewModel: VisitRequestViewModel,
    private val onTakeBack: () -> Unit,
) {
    private val idle = ui.busy == null
    private val terms = request.agreedTime.terms

    val yes: DealAction
        get() =
            DealAction(
                if (request.isHelpers) "Accept" else request.yesToChange,
                { viewModel.send(VisitAnswer.Yes, card = ui.card?.id.takeIf { !request.isHelpers && terms.price > 0 }) },
                enabled = idle && online,
                busy = ui.busy == VisitAnswer.Yes,
                tag = "visitRequest.yes",
            )

    val no: DealAction
        get() =
            DealAction(
                if (request.isHelpers) "Can’t make it" else "No, thanks",
                { if (request.isHelpers) viewModel.open(VisitSheet.Decline) else viewModel.send(VisitAnswer.No) },
                enabled = idle,
                busy = ui.busy == VisitAnswer.No,
                tag = "visitRequest.no",
            )

    val change: DealAction
        get() = DealAction("Suggest a change", { viewModel.open(VisitSheet.Change) }, enabled = idle, tag = "visitRequest.suggest")

    val takeBack: DealAction
        get() =
            DealAction(
                if (request.isHelpers) "Take it back" else "Take back this request",
                onTakeBack,
                enabled = idle,
                busy = ui.busy == VisitAnswer.TakeBack,
                tag = "visitRequest.takeBack",
            )

    /** The same card once more, where the bank may say yes this time. */
    val pay: DealAction
        get() =
            DealAction(
                VisitMoneyWords.book(request.otherName, terms, request.card),
                { viewModel.send(VisitAnswer.Pay, card = request.card?.id) },
                enabled = idle && online,
                busy = ui.busy == VisitAnswer.Pay,
                tag = "visitRequest.pay",
            )

    val otherCard: DealAction
        get() =
            DealAction(
                if (ui.card == null) "Choose a card" else "Choose another card",
                { viewModel.open(VisitSheet.Card) },
                enabled = idle,
                tag = "visitRequest.card",
            )

    /** The poster's yes to a price needs a card that is good until the visit is over. */
    val wantsCard: Boolean get() = !request.isHelpers && terms.price > 0 && ui.card.isNoGood(request)

    /** The bank may be asked before the answer is there. */
    val takesSeconds: String?
        get() = VisitMoneyWords.TAKES_SECONDS.takeIf { terms.price > 0 && (ui.busy == VisitAnswer.Yes || ui.busy == VisitAnswer.Pay) }
}

private fun VisitCardDto?.isNoGood(request: VisitRequestDto): Boolean =
    this == null || expired || !VisitMoneyWords.lasts(this, request.agreedTime.terms)
