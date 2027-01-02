@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.DeliveryExampleDto
import app.pantopus.android.data.api.models.orders.DeliveryExampleKeepsDto
import app.pantopus.android.data.api.models.orders.DeliveryExampleRowsDto
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.colors
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** "Try it on an order": one example order with the amounts as they stand on the page. The server works out every number. */
@Composable
internal fun DeliveryExampleCard(
    ui: DeliverySettingsUi,
    viewModel: DeliverySettingsViewModel,
) {
    ExampleCard(
        card =
            ExampleCardUi(
                example = ui.example,
                tag = "deliverySettings.example",
                hasAmounts = ui.exampleAsk != null,
                canEditMoney = ui.canEditMoney,
                taxed = (ui.owner?.taxRateBps ?: 0) > 0,
                charge = "Delivery",
            ),
        onAgain = viewModel::tryExampleAgain,
        onOffer = viewModel::withOffer,
    )
}

/** What the example card of a way to get an order shows. [charge]: what the customer's line for it is called. */
internal data class ExampleCardUi(
    val example: DeliveryExampleUi,
    val tag: String,
    val hasAmounts: Boolean,
    val canEditMoney: Boolean,
    val taxed: Boolean,
    val charge: String,
)

@Composable
internal fun ExampleCard(
    card: ExampleCardUi,
    onAgain: () -> Unit,
    onOffer: (Boolean) -> Unit,
) {
    val example = card.example
    val told = example.told
    CommerceCard(modifier = Modifier.testTag(card.tag)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            SettingTitle("Try it on an order", Modifier.weight(1f))
            SettingSmall("Example")
        }
        when {
            !card.hasAmounts -> SettingSmall(if (card.canEditMoney) FINISH_AMOUNTS else NO_PRICES)
            example.problem != null -> {
                SettingSmall(example.problem)
                CommerceButton(
                    title = "Try again",
                    onClick = onAgain,
                    style = CommerceButtonStyle.Outline,
                    modifier = Modifier.testTag("${card.tag}.again"),
                )
            }
            told == null -> Shimmer(width = 300.dp, height = 280.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
            else -> {
                SettingSwitch(
                    title = "With a ${told.offerText} Local Offer",
                    on = example.withOffer,
                    enabled = true,
                    tag = "${card.tag}.offer",
                    onChange = onOffer,
                )
                Column(
                    modifier = Modifier.alpha(if (example.settling) SETTLING else 1f),
                    verticalArrangement = Arrangement.spacedBy(Spacing.s3),
                ) {
                    Verdict(told, card.tag)
                    told.rows?.let { rows ->
                        Paid(rows, card.charge, card.taxed)
                        told.keeps?.let { Kept(it) }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Verdict(
    told: DeliveryExampleDto,
    tag: String,
) {
    val palette = commercePalette
    val good = CommerceTone.Good.colors()
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(if (told.free) good.ground else palette.sunken)
                .padding(horizontal = 14.dp, vertical = Spacing.s3)
                .semantics(mergeDescendants = true) {}
                .testTag("$tag.verdict"),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        FlowRow(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text("${told.countsText} counts", color = palette.text, fontSize = 15.sp, fontWeight = FontWeight.Bold)
            Text(told.verdict, color = if (told.free) good.ink else palette.textSecondary, fontSize = 15.sp, fontWeight = FontWeight.Bold)
        }
        told.note?.let { SettingSmall(it) }
    }
}

@Composable
private fun Paid(
    rows: DeliveryExampleRowsDto,
    charge: String,
    taxed: Boolean,
) {
    val palette = commercePalette
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Line("Items after specials", rows.itemsText)
        rows.offerText?.let { Line("Local Offer", it, ink = palette.up) }
        Line(charge, rows.deliveryText ?: rows.shippingText.orEmpty())
        Line(if (taxed) "Customer pays, before tax" else "Customer pays", rows.customerPaysText, strong = 15.sp)
    }
}

/** What the shop keeps of it. */
@Composable
private fun Kept(keeps: DeliveryExampleKeepsDto) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        HorizontalDivider(color = commercePalette.border)
        Line(keeps.pantopusLabel, keeps.pantopusText)
        Line("Card processing", keeps.cardText)
        Line("You keep", keeps.youKeepText, strong = 18.sp)
        (keeps.deliveryNote ?: keeps.shippingNote)?.let { SettingSmall(it) }
        keeps.broughtNote?.let { SettingSmall(it) }
    }
}

/** [strong]: a sum, at that size. */
@Composable
private fun Line(
    label: String,
    amount: String,
    ink: Color? = null,
    strong: TextUnit? = null,
) {
    val palette = commercePalette
    val size = strong ?: 14.sp
    val weight = if (strong == null) FontWeight.Normal else FontWeight.Bold
    Row(
        modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text(
            label,
            color = ink ?: if (strong == null) palette.textSecondary else palette.text,
            fontSize = size,
            fontWeight = weight,
            modifier = Modifier.weight(1f),
        )
        Text(amount, color = ink ?: palette.text, fontSize = size, fontWeight = weight, softWrap = false)
    }
}

private const val SETTLING = 0.6f
private const val FINISH_AMOUNTS = "Finish the amounts to see an example order."
private const val NO_PRICES = "There’s no example until the prices are set."
