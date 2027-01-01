@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.business_profile.storefront

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.rewards.OrderGiftCardDto
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** A box in the bag: coloured while it has something for the person, quiet otherwise. */
@Composable
private fun BagOffer(
    strong: Boolean,
    tag: String,
    content: @Composable ColumnScope.() -> Unit,
) {
    val palette = commercePalette
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(if (strong) palette.accentBg else palette.surface)
                .border(1.dp, if (strong) palette.accent.copy(alpha = 0.3f) else palette.border, shape)
                .padding(Spacing.s3)
                .testTag(tag),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        content = content,
    )
}

@Composable
private fun OfferLine(
    title: String,
    text: String,
    action: (@Composable () -> Unit)? = null,
) {
    val palette = commercePalette
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, color = palette.accent, fontSize = 14.sp, fontWeight = FontWeight.Bold)
            Text(text, color = palette.textSecondary, fontSize = 13.sp, lineHeight = 18.sp)
        }
        action?.invoke()
    }
}

@Composable
private fun OfferButton(
    title: String,
    tag: String,
    enabled: Boolean,
    filled: Boolean,
    onClick: () -> Unit,
) = CommerceButton(
    title = title,
    onClick = onClick,
    style = if (filled) CommerceButtonStyle.Filled else CommerceButtonStyle.Outline,
    enabled = enabled,
    minHeight = 44.dp,
    modifier = Modifier.testTag(tag),
)

/** The store's punch card in the bag: a reward one tap away, or how far along the card is. Nothing without a card. */
@Composable
internal fun RewardRow(
    ui: StorefrontCheckoutUi,
    viewModel: StorefrontCheckoutViewModel,
) {
    val card = ui.preview?.loyalty ?: return
    val reward = card.rewardText ?: "Your reward"
    val on = ui.bag.useReward
    BagOffer(strong = on || card.rewardsAvailable > 0, tag = "checkout.reward") {
        when {
            on ->
                OfferLine(
                    title = "Loyalty reward",
                    text =
                        when {
                            card.applied -> "Takes ${MoneyText.money(card.discountCents ?: 0)} off this order"
                            else -> card.error ?: ui.unanswered
                        },
                ) { OfferButton("Remove", "checkout.reward.remove", !ui.placing, filled = false) { viewModel.useReward(false) } }
            card.rewardsAvailable > 0 ->
                ReadyRewardLine(
                    count = card.rewardsAvailable,
                    reward = reward,
                    ui = ui,
                    onUse = { viewModel.useReward(true) },
                )
            else ->
                OfferLine(
                    title = card.title ?: "Punch card",
                    text =
                        listOfNotNull(
                            card.progressText,
                            card.targetText?.let { "$reward after $it" },
                            "This order counts".takeIf { card.earns == true && ui.isPrepaid },
                        ).joinToString(" · "),
                )
        }
    }
}

@Composable
private fun ReadyRewardLine(
    count: Int,
    reward: String,
    ui: StorefrontCheckoutUi,
    onUse: () -> Unit,
) {
    val title = if (count == 1) "Reward ready" else "$count rewards ready"
    // A reward comes off a card order: a store that takes no cards has nothing to tap.
    if (ui.modes != null && !ui.takesCards) {
        OfferLine(title = title, text = "$reward. Rewards come off card orders, which this store isn't taking.")
        return
    }
    val hasCoupon = ui.bag.offerDeliveryId != null || ui.bag.couponCode != null
    val text =
        when {
            !ui.isPrepaid -> "$reward. Rewards come off card orders: using it pays by card."
            hasCoupon -> "$reward. It takes the place of your coupon."
            else -> reward
        }
    OfferLine(title = title, text = text) {
        OfferButton("Use it", "checkout.reward.use", !ui.placing, filled = true, onClick = onUse)
    }
}

/** Paying with a gift card: one the person holds for this store, or a code. Nothing while gift cards are off. */
@Composable
internal fun GiftCardRow(
    ui: StorefrontCheckoutUi,
    viewModel: StorefrontCheckoutViewModel,
) {
    val held = ui.giftCards ?: return
    if (!ui.isPrepaid || !ui.takesCards) return
    val sent = ui.bag.giftCardId != null || ui.giftCode != null
    // Every card the person holds here can be chosen, the fullest first; past a few, the rest go in by their code.
    val offered = held.sortedByDescending { it.balanceCents }.take(GIFT_CARDS_SHOWN)
    BagOffer(strong = sent || offered.isNotEmpty(), tag = "checkout.giftCard") {
        when {
            sent ->
                OfferLine(
                    title = "Gift card" + (ui.preview?.giftCard?.last4?.let { " ending $it" } ?: ""),
                    text = giftCardWords(ui.preview?.giftCard) ?: ui.unanswered,
                ) { OfferButton("Remove", "checkout.giftCard.remove", !ui.placing, filled = false) { viewModel.useGiftCard(null) } }
            else ->
                offered.forEachIndexed { index, card ->
                    OfferLine(
                        title = if (index == 0) "Pay with your gift card" else "Or this gift card",
                        text =
                            "${card.balanceText ?: MoneyText.money(card.balanceCents)} left on the card " +
                                "ending ${card.last4.orEmpty()}",
                    ) {
                        OfferButton(
                            title = "Use it",
                            tag = if (index == 0) "checkout.giftCard.use" else "checkout.giftCard.use.$index",
                            enabled = !ui.placing,
                            filled = index == 0,
                        ) { viewModel.useGiftCard(card.id) }
                    }
                }
        }
        if (!sent) GiftCode(enabled = !ui.placing, onUse = viewModel::useGiftCode)
    }
}

/** What the gift card does for this order; null until the server has said. */
private fun giftCardWords(card: OrderGiftCardDto?): String? =
    when {
        card == null -> null
        card.applied ->
            listOfNotNull(
                // The bag's own words for it carry a minus sign, so the amount is written here.
                "Pays ${card.appliedCents?.let(MoneyText::money) ?: card.appliedText.orEmpty().removePrefix("-")}",
                (card.remainingText ?: card.remainingCents?.let(MoneyText::money))?.let { "$it stays on it" },
            ).joinToString(" · ")
        else -> card.error ?: "This gift card can't be used here."
    }

/** A code typed in, a quiet button until somebody has one. It is for this order, and isn't kept. */
@Composable
private fun GiftCode(
    enabled: Boolean,
    onUse: (String) -> Unit,
) {
    var typing by rememberSaveable { mutableStateOf(false) }
    // Not saved with the screen: a gift card's code is as good as money.
    var code by remember { mutableStateOf("") }
    if (!typing) {
        return TextButton(onClick = { typing = true }, modifier = Modifier.testTag("checkout.giftCard.type")) {
            Text("Have a gift card code?", color = commercePalette.accent, fontWeight = FontWeight.SemiBold)
        }
    }
    PantopusTextField(
        label = "Gift card code",
        value = code,
        onValueChange = { code = it.take(MAX_GIFT_CODE) },
        placeholder = "PNT-XXXX-XXXX-XXXX",
        fieldTestTag = "checkout.giftCard.code",
        enabled = enabled,
    )
    CommerceButton(
        title = "Use this gift card",
        onClick = {
            onUse(code)
            code = ""
            typing = false
        },
        enabled = enabled && code.isNotBlank(),
        minHeight = 44.dp,
        modifier = Modifier.fillMaxWidth().testTag("checkout.giftCard.useCode"),
    )
}

private const val MAX_GIFT_CODE = 40
private const val GIFT_CARDS_SHOWN = 3
