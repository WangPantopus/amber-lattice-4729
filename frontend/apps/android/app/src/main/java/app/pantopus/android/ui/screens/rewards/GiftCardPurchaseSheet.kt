@file:Suppress("PackageNaming", "MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.rewards

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.rewards.GiftCardDto
import app.pantopus.android.data.api.models.rewards.GiftCardOfferDto
import app.pantopus.android.ui.components.PantopusFieldState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.businesses.money.MoneySegmented
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.CommerceChip
import app.pantopus.android.ui.screens.orders.CommerceLabel
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Spacing
import com.stripe.android.paymentsheet.rememberPaymentSheet
import kotlinx.coroutines.launch

/** On a business's page: that it sells gift cards, and the way to buy one. */
@Composable
fun GiftCardOffer(
    businessName: String,
    onBuy: () -> Unit,
) {
    val palette = commercePalette
    CommerceCard(modifier = Modifier.testTag("giftCard.offer")) {
        Text(
            "A gift card for $businessName, for orders placed here on Pantopus.",
            color = palette.textStrong,
            fontSize = 14.sp,
            lineHeight = 20.sp,
        )
        CommerceButton(
            title = "Buy a gift card",
            icon = PantopusIcon.Gift,
            onClick = onBuy,
            style = CommerceButtonStyle.Outline,
            modifier = Modifier.fillMaxWidth().testTag("giftCard.buy"),
        )
    }
}

/** The purchase over the business's page: its sheet, and Stripe's card sheet, which belongs to the screen. */
@Composable
fun GiftCardPurchaseHost(
    open: Boolean,
    businessId: String,
    businessName: String,
    offer: GiftCardOfferDto,
    onClose: () -> Unit,
    /** Where the buyer found the business, sent with the purchase. */
    wayIn: String? = null,
    viewModel: GiftCardPurchaseViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val paymentSheet = rememberPaymentSheet { viewModel.onOutcome(StripePaymentSheets.checkoutOutcome(it)) }
    LaunchedEffect(open, businessId) { if (open) viewModel.open(businessId, offer, wayIn) }
    val sheet = ui.sheet
    LaunchedEffect(sheet) {
        val params = sheet ?: return@LaunchedEffect
        viewModel.sheetShown()
        paymentSheet.presentWithPaymentIntent(
            paymentIntentClientSecret = params.clientSecret.orEmpty(),
            configuration =
                StripePaymentSheets.paymentConfiguration(
                    context = context,
                    customerId = params.stripeCustomerId,
                    ephemeralKey = params.ephemeralKeySecret,
                    publishableKey = params.publishableKey,
                ),
        )
    }
    if (open) {
        GiftCardPurchaseSheet(ui, businessName, viewModel) {
            viewModel.closed()
            onClose()
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun GiftCardPurchaseSheet(
    ui: GiftCardPurchaseUi,
    businessName: String,
    viewModel: GiftCardPurchaseViewModel,
    onDismiss: () -> Unit,
) {
    val palette = commercePalette
    // While the card is being asked the sheet stays: swiped out of sight, it would still be over the page.
    val working by rememberUpdatedState(ui.working)
    val stays = remember { { value: SheetValue -> value != SheetValue.Hidden || !working } }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = stays)
    val scope = rememberCoroutineScope()
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        // Back hides the sheet without asking: while it works it comes back up, or it would lie unseen over the page.
        onDismissRequest = { if (working) scope.launch { sheetState.show() } else onDismiss() },
        sheetState = sheetState,
        containerColor = palette.background,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .imePadding()
                    .navigationBarsPadding()
                    .padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s6)
                    .testTag("giftCard.sheet"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            val bought = ui.bought
            Text(
                if (bought == null) "A gift card for $businessName" else "Gift card bought",
                color = palette.text,
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.semantics { heading() },
            )
            when {
                bought != null -> Bought(bought, ui, onDismiss)
                ui.unheard ->
                    CommerceBanner(
                        title = "We're checking your gift card",
                        text = "We haven't heard back yet. Please don't buy it again: if it went through, the code comes by email.",
                        tone = CommerceTone.Wait,
                        modifier = Modifier.testTag("giftCard.unheard"),
                        action = {
                            CommerceButton(
                                "Check again",
                                viewModel::checkAgain,
                                loading = ui.working,
                                minHeight = 44.dp,
                                modifier = Modifier.testTag("giftCard.checkAgain"),
                            )
                        },
                    )
                else -> PurchaseForm(ui, businessName, viewModel)
            }
        }
    }
}

@Composable
private fun ColumnScope.Bought(
    card: GiftCardDto,
    ui: GiftCardPurchaseUi,
    onDone: () -> Unit,
) {
    val amount = card.initialText ?: MoneyText.money(card.initialCents)
    CommerceBanner(
        title = "$amount is on the card",
        text =
            if (ui.forSomeone) {
                "We emailed the code to ${ui.recipientEmail.trim()}. They add it under Rewards, or type it in their bag."
            } else {
                "We emailed you the code. Add it in Orders, bookings & rewards, under Rewards, and it's ready in your bag."
            },
        tone = CommerceTone.Good,
        modifier = Modifier.testTag("giftCard.bought"),
    )
    CommerceButton("Done", onDone, modifier = Modifier.fillMaxWidth().testTag("giftCard.done"))
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColumnScope.PurchaseForm(
    ui: GiftCardPurchaseUi,
    businessName: String,
    viewModel: GiftCardPurchaseViewModel,
) {
    val enabled = !ui.working
    val least = MoneyText.money(ui.offer.minCents).removeSuffix(".00")
    val most = MoneyText.money(ui.offer.maxCents).removeSuffix(".00")
    ui.offer.worksText?.let { works ->
        Text(works, color = commercePalette.textStrong, fontSize = 14.sp, lineHeight = 20.sp)
        ui.offer.backText?.let { Text(it, color = commercePalette.textSecondary, fontSize = 13.sp, lineHeight = 18.sp) }
    }
    CommerceLabel("How much")
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        ui.presets.forEach { cents ->
            CommerceChip(
                text = MoneyText.money(cents).removeSuffix(".00"),
                selected = cents == ui.presetCents,
                onClick = { viewModel.edit { it.copy(presetCents = cents, customText = "") } },
                enabled = enabled,
                modifier = Modifier.testTag("giftCard.amount.$cents"),
            )
        }
        CommerceChip(
            text = "Other",
            selected = ui.presetCents == null,
            onClick = { viewModel.edit { it.copy(presetCents = null) } },
            enabled = enabled,
            modifier = Modifier.testTag("giftCard.amount.other"),
        )
    }
    if (ui.presetCents == null) {
        PantopusTextField(
            label = "Amount ($least to $most)",
            value = ui.customText,
            onValueChange = { typed -> viewModel.edit { it.copy(customText = typed) } },
            placeholder = "40.00",
            keyboardType = KeyboardType.Decimal,
            enabled = enabled,
            state = if (ui.amountWrong) PantopusFieldState.Error("Enter $least to $most.") else PantopusFieldState.Default,
            fieldTestTag = "giftCard.amount.custom",
        )
    }
    CommerceLabel("Who it's for")
    MoneySegmented(
        options = listOf("Me", "Someone else"),
        selectedIndex = if (ui.forSomeone) 1 else 0,
        onSelect = { viewModel.edit { ui -> ui.copy(forSomeone = it == 1) } },
        testTagPrefix = "giftCard.for",
    )
    if (ui.forSomeone) {
        PantopusTextField(
            label = "Their email",
            value = ui.recipientEmail,
            onValueChange = { typed -> viewModel.edit { it.copy(recipientEmail = typed.take(MAX_EMAIL)) } },
            placeholder = "name@example.com",
            keyboardType = KeyboardType.Email,
            enabled = enabled,
            state = if (ui.emailWrong) PantopusFieldState.Error("Check this email address.") else PantopusFieldState.Default,
            fieldTestTag = "giftCard.recipientEmail",
        )
        PantopusTextField(
            label = "Their name (optional)",
            value = ui.recipientName,
            onValueChange = { typed -> viewModel.edit { it.copy(recipientName = typed.take(MAX_NAME)) } },
            enabled = enabled,
            fieldTestTag = "giftCard.recipientName",
        )
        PantopusTextField(
            label = "A note (optional)",
            value = ui.note,
            onValueChange = { typed -> viewModel.edit { it.copy(note = typed.take(MAX_NOTE)) } },
            enabled = enabled,
            minLines = 2,
            fieldTestTag = "giftCard.note",
        )
    }
    ui.error?.let { CommerceBanner(it, CommerceTone.Bad, modifier = Modifier.testTag("giftCard.error")) }
    CommerceButton(
        title = ui.cents?.let { "Pay ${MoneyText.money(it)}" } ?: "Choose an amount",
        onClick = viewModel::buy,
        enabled = ui.canBuy || ui.working,
        loading = ui.working,
        minHeight = 54.dp,
        modifier = Modifier.fillMaxWidth().testTag("giftCard.pay"),
    )
    Text(
        // An older server doesn't say where it works.
        (if (ui.offer.worksText == null) "Good only at $businessName. " else "") +
            "Pantopus adds no fee. The code is emailed once your card is charged.",
        color = commercePalette.textSecondary,
        fontSize = 12.5.sp,
        lineHeight = 17.sp,
    )
}

private const val MAX_EMAIL = 254
private const val MAX_NAME = 100
private const val MAX_NOTE = 300
