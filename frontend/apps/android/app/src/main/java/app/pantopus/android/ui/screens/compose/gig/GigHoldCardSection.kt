@file:Suppress("PackageNaming")
@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package app.pantopus.android.ui.screens.compose.gig

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.screens.gigs.gigMoney
import app.pantopus.android.ui.screens.settings.payments.AddCardPhase
import app.pantopus.android.ui.screens.settings.payments.PaymentMethod
import app.pantopus.android.ui.screens.settings.payments.PaymentsEvent
import app.pantopus.android.ui.screens.settings.payments.PaymentsRowTrailing
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import app.pantopus.android.ui.screens.settings.payments.components.PaymentMethodRow
import app.pantopus.android.ui.screens.settings.payments.components.PaymentMethodRowModel
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import com.stripe.android.paymentsheet.rememberPaymentSheet

/**
 * Need now's card: what will be held on it and when, with Change, or Add a card. Their default saved card is chosen for
 * them, and a card added here is chosen at once.
 */
@Composable
internal fun GigHoldCardSection(
    price: Double?,
    card: GigHoldCard?,
    onCard: (GigHoldCard?) -> Unit,
    viewModel: GigHoldCardViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val phase by viewModel.addCardPhase.collectAsStateWithLifecycle()
    val chosen by rememberUpdatedState(card)
    var choosing by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) { viewModel.load() }
    LaunchedEffect(state.cards, state.addedId) {
        val cards = state.cards ?: return@LaunchedEffect
        val pick = cards.firstOrNull { it.id == state.addedId } ?: cards.firstOrNull { it.id == chosen?.id } ?: cards.firstOrNull()
        if (pick?.id != chosen?.id) onCard(pick?.holdCard())
        if (state.addedId != null) {
            choosing = false
            viewModel.acknowledgeAdded()
        }
    }
    AddCardSheet(viewModel)

    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.md))
                .padding(Spacing.s3)
                .testTag("gigPrice.card"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            PantopusIconImage(
                icon = PantopusIcon.CreditCard,
                contentDescription = null,
                size = 18.dp,
                tint = PantopusColors.appTextSecondary,
            )
            Text(
                text = holdCardSentence(state, price, card),
                style = PantopusTextStyle.small,
                color = PantopusColors.appText,
                modifier = Modifier.weight(1f).testTag("gigPrice.cardLine"),
            )
        }
        when {
            state.failed -> HoldCardLink("Try again", "gigPrice.cardRetry", onClick = viewModel::load)
            state.cards == null -> Unit
            card != null -> HoldCardLink("Change", "gigPrice.cardChange") { choosing = true }
            else -> HoldCardLink(addCardLabel(phase), "gigPrice.cardAdd", enabled = !phase.isBusy, onClick = viewModel::addCard)
        }
        state.message?.let { HoldCardMessage(it) }
    }

    if (choosing) {
        ModalBottomSheet(
            onDismissRequest = { choosing = false },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = PantopusColors.appSurface,
        ) {
            HoldCardChoices(
                state = state,
                chosenId = card?.id,
                phase = phase,
                onChoose = {
                    onCard(it.holdCard())
                    choosing = false
                },
                onAdd = viewModel::addCard,
            )
        }
    }
}

/** Presents the same Stripe add-card sheet as Settings → Payments. */
@Composable
internal fun AddCardSheet(viewModel: GigHoldCardViewModel) {
    val context = LocalContext.current
    val sheet = rememberPaymentSheet { result -> viewModel.onAddCardOutcome(StripePaymentSheets.outcome(result)) }
    LaunchedEffect(viewModel) {
        viewModel.events.collect { event ->
            when (event) {
                is PaymentsEvent.PresentAddCardSheet ->
                    if (viewModel.canPresentAddCardSheet(event.params)) {
                        sheet.presentWithSetupIntent(
                            setupIntentClientSecret = event.params.setupIntent,
                            configuration =
                                StripePaymentSheets.configuration(
                                    context = context,
                                    customerId = event.params.customer,
                                    ephemeralKey = event.params.ephemeralKey,
                                    publishableKey = event.params.publishableKey,
                                ),
                        )
                    }
                is PaymentsEvent.ShowMessage -> viewModel.showMessage(event.text)
            }
        }
    }
}

@Composable
private fun HoldCardChoices(
    state: GigHoldCardState,
    chosenId: String?,
    phase: AddCardPhase,
    onChoose: (PaymentMethod) -> Unit,
    onAdd: () -> Unit,
) {
    Column(modifier = Modifier.fillMaxWidth().padding(bottom = Spacing.s6).testTag("gigPrice.cardSheet")) {
        state.cards.orEmpty().forEach { method ->
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .background(if (method.id == chosenId) PantopusColors.primary50 else PantopusColors.appSurface)
                        .clickable(role = Role.RadioButton) { onChoose(method) },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                PaymentMethodRow(
                    model =
                        PaymentMethodRowModel(
                            rowIdentifier = method.id,
                            brand = method.brand,
                            label = method.label,
                            subtext = method.subtext,
                            chip = method.chip,
                            trailing = PaymentsRowTrailing.Chevron,
                            rowTestTag = "gigPrice.card_${method.last4}",
                        ),
                )
            }
        }
        HoldCardLink(addCardLabel(phase), "gigPrice.cardSheet.add", enabled = !phase.isBusy, onClick = onAdd)
        state.message?.let { HoldCardMessage(it) }
    }
}

@Composable
private fun HoldCardLink(
    label: String,
    testTag: String,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    TextButton(onClick = onClick, enabled = enabled, modifier = Modifier.testTag(testTag)) {
        Text(
            text = label,
            style = PantopusTextStyle.small,
            fontWeight = FontWeight.SemiBold,
            color = if (enabled) PantopusColors.primary600 else PantopusColors.appTextMuted,
        )
    }
}

@Composable
private fun HoldCardMessage(text: String) {
    Text(
        text = text,
        style = PantopusTextStyle.caption,
        color = PantopusColors.error,
        modifier = Modifier.padding(horizontal = Spacing.s3).testTag("gigPrice.cardError"),
    )
}

internal fun addCardLabel(phase: AddCardPhase): String = if (phase == AddCardPhase.Idle) "Add a card" else phase.label

private fun holdCardSentence(
    state: GigHoldCardState,
    price: Double?,
    card: GigHoldCard?,
): String =
    when {
        card != null ->
            "${price?.let(::gigMoney) ?: "The price"} will be held on ${card.label} as soon as someone accepts. " +
                "If nobody does, nothing is held."
        state.failed -> "Your cards could not be loaded."
        state.cards == null -> "Loading your cards…"
        else -> "The money is held on your card as soon as someone accepts. If nobody does, nothing is held."
    }
