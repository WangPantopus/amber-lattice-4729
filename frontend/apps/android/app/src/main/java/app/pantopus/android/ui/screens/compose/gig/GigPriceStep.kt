@file:Suppress("MatchingDeclarationName", "PackageNaming")

package app.pantopus.android.ui.screens.compose.gig

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.gigs.PriceBenchmarkDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.gigs.GigsRepository
import app.pantopus.android.ui.components.PantopusFieldState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.screens.gigs.gigMoney
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

/** What the price step shows, for both ways to write a task (the wizard and the quick form). */
data class GigPriceChoice(
    val way: GigEngagementMode,
    val length: GigTaskLength?,
    val price: String,
    /** The range under the price, or null. */
    val typicalPrice: String? = null,
    val priceError: String? = null,
)

/**
 * The price step (docs/product/gigs-set-prices): how long it takes, how to find someone, the price beside a typical
 * range, and for Need now the card it is held on ([holdCard]). The range never fills in or blocks the price.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun GigPriceFields(
    choice: GigPriceChoice,
    onLength: (GigTaskLength) -> Unit,
    onWay: (GigEngagementMode) -> Unit,
    onPrice: (String) -> Unit,
    /** The ways on offer: a business can't post Need now here, because only the person's own cards can be read. */
    ways: List<GigEngagementMode> = GigEngagementMode.entries,
    holdCard: @Composable () -> Unit = {},
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        PriceStepQuestion("How long will it take?")
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            GigTaskLength.entries.forEach { length ->
                LengthChip(length = length, selected = choice.length == length, onSelect = { onLength(length) })
            }
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        PriceStepQuestion("How do you want to find someone?")
        ways.forEach { way ->
            RadioRow(
                label = way.label,
                subcopy = way.subcopy,
                isSelected = choice.way == way,
                testTag = "gigPrice.style.${way.tag}",
                onTap = { onWay(way) },
            )
        }
    }
    if (choice.way.asksPrice) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            PantopusTextField(
                label = "Your price ($)",
                value = choice.price,
                onValueChange = onPrice,
                placeholder = "40",
                state = choice.priceError?.let { PantopusFieldState.Error(it) } ?: PantopusFieldState.Default,
                keyboardType = KeyboardType.Decimal,
                fieldTestTag = "gigPrice.amount",
            )
            choice.typicalPrice?.let { range ->
                Text(
                    text = range,
                    style = PantopusTextStyle.caption,
                    color = PantopusColors.appTextSecondary,
                    modifier = Modifier.fillMaxWidth().testTag("gigPrice.range"),
                )
            }
        }
        if (choice.way == GigEngagementMode.InstantAccept) holdCard()
    }
}

@Composable
private fun PriceStepQuestion(text: String) {
    Text(text = text, style = PantopusTextStyle.small, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
}

@Composable
private fun LengthChip(
    length: GigTaskLength,
    selected: Boolean,
    onSelect: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .clip(CircleShape)
                .background(if (selected) PantopusColors.primary600 else PantopusColors.appSurfaceSunken)
                .border(1.dp, if (selected) PantopusColors.primary600 else PantopusColors.appBorder, CircleShape)
                .selectable(selected = selected, role = Role.RadioButton, onClick = onSelect)
                .heightIn(min = 40.dp)
                .padding(horizontal = Spacing.s4)
                .testTag("gigPrice.length.${length.name}"),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = length.label,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (selected) PantopusColors.appTextInverse else PantopusColors.appText,
        )
    }
}

/** The typical range for this kind of job and length, in words; null when there is nothing to show. */
internal suspend fun GigsRepository.typicalPrice(
    category: GigComposeCategory?,
    length: GigTaskLength?,
    latitude: Double?,
    longitude: Double?,
): String? {
    val hours = length?.hours ?: return null
    if (category == null) return null
    val placed = latitude != null && longitude != null
    val reply = priceBenchmark(category.backendLabel, latitude.takeIf { placed }, longitude.takeIf { placed }, hours)
    return (reply as? NetworkResult.Success)?.data?.benchmark?.let { typicalPriceText(it, length) }
}

/** What neighbors paid nearby, or our own starting range, which is never called a local price. */
internal fun typicalPriceText(
    benchmark: PriceBenchmarkDto,
    length: GigTaskLength,
): String? {
    val low = benchmark.low ?: return null
    val high = benchmark.high ?: return null
    val range = "${gigMoney(low)} to ${gigMoney(high)} for ${length.words}."
    return when (benchmark.source) {
        "local" -> "Neighbors paid $range"
        "estimate" -> "Typical: $range Our estimate, not prices from your area."
        else -> null
    }
}
