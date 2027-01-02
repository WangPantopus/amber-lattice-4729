package app.pantopus.android.ui.screens.gigs.again

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.gigs.VisitCardDto
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.screens.compose.gig.AddCardSheet
import app.pantopus.android.ui.screens.compose.gig.GigHoldCardState
import app.pantopus.android.ui.screens.compose.gig.GigHoldCardViewModel
import app.pantopus.android.ui.screens.compose.gig.addCardLabel
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealHeading
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealSaid
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.settings.payments.PaymentMethod

/**
 * Which of their cards a private visit is held on: the saved ones, and the way to add one that Payments has too. It closes once
 * the card is chosen, or once the money was asked for; a card that won't do leaves the person here, with the reason.
 */
@Composable
internal fun VisitCardSheet(
    ask: VisitCardAsk,
    online: Boolean,
    onUse: (VisitCardDto) -> Unit,
    onClose: () -> Unit,
    viewModel: GigHoldCardViewModel = hiltViewModel(),
) {
    val saved by viewModel.state.collectAsStateWithLifecycle()
    val phase by viewModel.addCardPhase.collectAsStateWithLifecycle()
    var picked by rememberSaveable { mutableStateOf(ask.chosen) }
    LaunchedEffect(Unit) { viewModel.load() }
    LaunchedEffect(saved.addedId) {
        saved.addedId?.let {
            picked = it
            viewModel.acknowledgeAdded()
        }
    }
    AddCardSheet(viewModel)

    val offered = saved.cards.orEmpty().filter { it.id != ask.without }
    val card = offered.firstOrNull { it.id == picked } ?: offered.firstOrNull()
    val add = DealAction(addCardLabel(phase), viewModel::addCard, enabled = !phase.isBusy, tag = "visitCard.add")
    val isReady = ask.isOpen && online && !phase.isBusy
    // Without a card to use, adding one is the button.
    val act =
        card?.let { ask.use(it, isReady, onUse) }
            ?: add.copy(enabled = isReady && saved.cards != null, busy = phase.isBusy)
    val why = if (online) VisitMoneyWords.TAKES_SECONDS.takeIf { ask.isBusy } else DealWords.OFFLINE
    AnswerSheet(SheetFrame("visitCard", touched = false, act, why), ask.refusal, onClose) {
        DealHeading("Choose a card")
        ask.why?.takeIf { ask.refusal == null }?.let { DealSaid(it, Modifier.testTag("visitCard.why")) }
        offered.forEach { one -> CardChoice(one, one.id == card?.id, !ask.isBusy) { picked = one.id } }
        if (card == null) {
            NoCard(saved, ask.without != null, viewModel::load)
        } else {
            CareTextAction(add.label, add.onClick, Modifier.testTag(add.tag), enabled = add.enabled && !ask.isBusy)
        }
        saved.message?.let { DealSaid(it, Modifier.testTag("visitCard.problem")) }
        if (card != null) ask.held?.let { DealNote(it(ask.details(card)), Modifier.testTag("visitCard.held")) }
        DealNote(VisitMoneyWords.BANK_WANTS_YOU, Modifier.testTag("visitCard.limit"))
    }
}

@Composable
private fun CardChoice(
    card: PaymentMethod,
    isPicked: Boolean,
    enabled: Boolean,
    onPick: () -> Unit,
) = DealChoice(
    VisitMoneyWords.name(card),
    card.subtext,
    isPicked,
    onPick,
    Modifier.testTag("visitCard.${card.last4 ?: card.id}"),
    enabled = enabled,
    radio = true,
)

@Composable
private fun NoCard(
    saved: GigHoldCardState,
    hadOne: Boolean,
    onRetry: () -> Unit,
) = when {
    saved.failed ->
        DealSaid(
            "Your cards could not be loaded.",
            Modifier.testTag("visitCard.failed"),
            DealAction("Try again", onRetry, tag = "visitCard.retry"),
        )
    saved.cards == null -> DealNote("Loading your cards…")
    hadOne -> DealNote("You have no other card here yet.")
    else -> DealNote("You have no card here yet.")
}

/** What a card is chosen for. */
internal class VisitCardAsk(
    /** Why another one is chosen, where something is wrong with the last. */
    val why: String? = null,
    val refusal: String? = null,
    /** It can't do it: it isn't offered again. */
    val without: String? = null,
    val chosen: String? = null,
    /** What is known of their cards already: until when each is good, and when it is held. */
    val known: List<VisitCardDto> = emptyList(),
    /** "Use this card", "Hold $65 and book Sam". */
    val button: (VisitCardDto) -> String = { "Use this card" },
    /** What the button leads to with this card, where it asks for the money. */
    val held: ((VisitCardDto) -> String)? = null,
    val isBusy: Boolean = false,
    val isOpen: Boolean = true,
) {
    fun use(
        card: PaymentMethod,
        isReady: Boolean,
        onUse: (VisitCardDto) -> Unit,
    ): DealAction {
        val details = details(card)
        return DealAction(button(details), { onUse(details) }, enabled = isReady, busy = isBusy, tag = "visitCard.use")
    }

    fun details(card: PaymentMethod): VisitCardDto =
        known.firstOrNull { it.id == card.id } ?: VisitCardDto(card.id, VisitMoneyWords.name(card))
}
