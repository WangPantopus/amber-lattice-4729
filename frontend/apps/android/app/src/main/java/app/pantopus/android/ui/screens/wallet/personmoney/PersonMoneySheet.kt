@file:Suppress("MagicNumber", "LongMethod", "CyclomaticComplexMethod")

package app.pantopus.android.ui.screens.wallet.personmoney

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.businesses.money.SenderFeeLines
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * "Request money" and "Pay" in a one-to-one chat (money loop, December 3): an amount and what it is for. A request
 * shows the server's fee lines (what they pay, what Pantopus keeps, the card fee, what reaches you); a Pay goes
 * straight on to the card sheet. "Set up payouts first" (the asker has no payouts yet) and "Sam can't take payments
 * yet." (the receiver has none) are the server's words, with the way to the personal sign-up for the first.
 */
@Composable
fun PersonMoneySheet(
    viewModel: PersonMoneyViewModel,
    otherName: String,
    onOpenPayouts: () -> Unit,
) {
    val offer by viewModel.offer.collectAsStateWithLifecycle()
    val mode by viewModel.mode.collectAsStateWithLifecycle()
    val amount by viewModel.amount.collectAsStateWithLifecycle()
    val whatFor by viewModel.whatFor.collectAsStateWithLifecycle()
    val error by viewModel.error.collectAsStateWithLifecycle()
    val sending by viewModel.sending.collectAsStateWithLifecycle()
    val needsAdult by viewModel.needsAdultConfirm.collectAsStateWithLifecycle()
    val quote by viewModel.quote.collectAsStateWithLifecycle()
    val first = otherName.trim().substringBefore(' ').ifBlank { "them" }
    val known = offer as? PersonMoneyOffer.Known
    // Asked once, before the first send, when the server has no "I'm 18 or older" on file (or after it asked for one).
    val askAdult = needsAdult || known?.people?.me?.adultConfirmed == false
    val typedCents = MoneyText.centsFromDollars(amount.trim())?.takeIf { it > 0 }

    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .imePadding()
                .navigationBarsPadding()
                .padding(Spacing.s4)
                .testTag("personMoney.sheet"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        Text(
            text = if (mode == PersonMoneyMode.Request) "Request money from $first" else "Pay $first",
            color = PantopusColors.appText,
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
        )
        when {
            known == null ->
                Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    repeat(2) { Shimmer(width = 320.dp, height = 56.dp, cornerRadius = Radii.md, modifier = Modifier.fillMaxWidth()) }
                }
            mode == PersonMoneyMode.Request && (known.people.requestBlocked != null || !known.people.canRequest) ->
                Notice(
                    icon = PantopusIcon.Landmark,
                    title = known.people.requestBlocked?.error ?: "Set up payouts first.",
                    body = "Connect a payout account so the money you ask for can reach you. It takes a few minutes with Stripe.",
                    tag = "personMoney.payoutsFirst",
                ) {
                    if (known.people.requestBlocked?.code == PersonMoneyViewModel.PAYOUTS_NOT_READY) {
                        Text(
                            text = "Set up payouts",
                            color = PantopusColors.primary600,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Bold,
                            modifier =
                                Modifier
                                    .padding(top = Spacing.s1)
                                    .clip(RoundedCornerShape(Radii.sm))
                                    .clickable(onClick = onOpenPayouts)
                                    .padding(vertical = Spacing.s1)
                                    .testTag("personMoney.setUpPayouts"),
                        )
                    }
                }
            mode == PersonMoneyMode.Pay && (known.people.payBlocked != null || !known.people.canPay) ->
                Notice(
                    icon = PantopusIcon.Info,
                    title = known.people.payBlocked?.error ?: "$first can't take payments yet.",
                    body = "Once they set up payouts, you can pay them here.",
                    tag = "personMoney.cantTakePayments",
                )
            else -> {
                Text(
                    text =
                        if (mode == PersonMoneyMode.Request) {
                            "Ask $first to pay you by card for something. They see it here and in Pay & Wallet."
                        } else {
                            "Pay $first by card for something. They get it 48 hours after you pay."
                        },
                    color = PantopusColors.appTextSecondary,
                    fontSize = 14.sp,
                )
                PantopusTextField(
                    label = "Amount",
                    value = amount,
                    onValueChange = viewModel::setAmount,
                    placeholder = "0.00",
                    keyboardType = KeyboardType.Decimal,
                    fieldTestTag = "personMoney.amount",
                )
                PantopusTextField(
                    label = "What it's for",
                    value = whatFor,
                    onValueChange = viewModel::setWhatFor,
                    placeholder = if (mode == PersonMoneyMode.Request) "e.g. Concert tickets" else "e.g. Half the dinner",
                    fieldTestTag = "personMoney.what",
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                )
                if (mode == PersonMoneyMode.Request) {
                    SenderFeeLines(quote = quote, tagPrefix = "personMoney")
                } else {
                    Text(
                        text = typedCents?.let { "No fee is added. You pay ${MoneyText.money(it)}." } ?: "No fee is added.",
                        color = PantopusColors.appTextSecondary,
                        fontSize = 13.sp,
                        modifier = Modifier.testTag("personMoney.noFee"),
                    )
                }
                if (askAdult) AdultConfirmNotice(tag = "personMoney.adult", isLoading = sending, onConfirm = viewModel::confirmAdult)
                error?.let {
                    Text(
                        text = it,
                        color = PantopusColors.error,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.testTag("personMoney.error"),
                    )
                }
                PrimaryButton(
                    title = if (mode == PersonMoneyMode.Request) "Send request" else "Continue to pay",
                    onClick = viewModel::send,
                    isLoading = sending,
                    isEnabled = !askAdult,
                    modifier = Modifier.fillMaxWidth().testTag("personMoney.send"),
                )
            }
        }
        Spacer(Modifier.height(Spacing.s6))
    }
}

/**
 * "I'm 18 or older", asked once before money between people: in this sheet, and on a person's request when its Pay is
 * refused for it (the invoice screen, where [body] is the server's sentence). The button is tagged `<tag>Confirm`.
 */
@Composable
fun AdultConfirmNotice(
    tag: String,
    isLoading: Boolean,
    onConfirm: () -> Unit,
    body: String = "Money between people is for adults. Confirm once and try again.",
) {
    Notice(icon = PantopusIcon.Shield, title = "Are you 18 or older?", body = body, tag = tag) {
        GhostButton(
            title = "I'm 18 or older",
            onClick = onConfirm,
            isLoading = isLoading,
            modifier = Modifier.padding(top = Spacing.s1).testTag("${tag}Confirm"),
        )
    }
}

@Composable
private fun Notice(
    icon: PantopusIcon,
    title: String,
    body: String,
    tag: String,
    content: @Composable () -> Unit = {},
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.primary50)
                .padding(Spacing.s3)
                .testTag(tag),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 18.dp, tint = PantopusColors.primary600)
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            Text(title, color = PantopusColors.appText, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            Text(body, color = PantopusColors.appTextSecondary, fontSize = 13.sp)
            content()
        }
    }
}
