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
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.gigs.GigPriceStyle
import app.pantopus.android.data.api.models.gigs.PriceBenchmarkDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.gigs.GigsRepository
import app.pantopus.android.ui.components.PantopusFieldState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.gigs.asksForBids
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
    val typicalPrice: GigTypicalPrice? = null,
    val priceError: String? = null,
)

/** The typical range in words, and the server's amounts to show as buttons. */
data class GigTypicalPrice(
    val text: String,
    val suggested: List<Double> = emptyList(),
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
    /** The kind of work: licensed work asks for quotes, everything else for bids (`gig_scope`). */
    category: String? = null,
    holdCard: @Composable () -> Unit = {},
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        PriceStepQuestion(if (DealSwitches.isScopeOn) "How long?" else "How long will it take?")
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            GigTaskLength.entries.forEach { length ->
                ChoiceChip(length.label, choice.length == length, "gigPrice.length.${length.name}") { onLength(length) }
            }
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        if (DealSwitches.isScopeOn) DealLabel("How to set the price") else PriceStepQuestion("How do you want to find someone?")
        ways.forEach { way ->
            val tag = "gigPrice.style.${way.tag}"
            if (DealSwitches.isScopeOn) {
                DealChoice(way.labelFor(category), way.subcopyNow, choice.way == way, { onWay(way) }, Modifier.testTag(tag))
            } else {
                RadioRow(
                    label = way.labelFor(category),
                    subcopy = way.subcopyNow,
                    isSelected = choice.way == way,
                    testTag = tag,
                    onTap = { onWay(way) },
                )
            }
        }
    }
    if (choice.way.asksPrice) {
        PriceField(choice, onPrice)
        if (choice.way == GigEngagementMode.InstantAccept) holdCard()
    }
}

/** "Get bids", but "Get quotes" for licensed work: one kind of task with two names. While `gig_scope` is off, today's names. */
internal fun GigEngagementMode.labelFor(category: String?): String =
    if (this == GigEngagementMode.Quotes && asksForBids(GigPriceStyle.QUOTES, category ?: "Other")) "Get bids" else label

private val GigEngagementMode.subcopyNow: String
    get() =
        if (!DealSwitches.isScopeOn) {
            subcopy
        } else {
            when (this) {
                GigEngagementMode.CuratedOffers -> "People say yes. You pick a helper."
                GigEngagementMode.InstantAccept -> "The first eligible verified helper gets it. A card hold is required."
                GigEngagementMode.Quotes -> "Each helper names a price. You can compare and counter."
            }
        }

/** The price, the amounts that fill it in with a tap ("Custom" goes to the field instead), and the typical range. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PriceField(
    choice: GigPriceChoice,
    onPrice: (String) -> Unit,
) {
    val field = remember { FocusRequester() }
    val suggested = choice.typicalPrice?.suggested.orEmpty()
    val amount = choice.price.trim().toDoubleOrNull()
    val isCustom = amount != null && amount !in suggested
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        PantopusTextField(
            label = "Your price ($)",
            value = choice.price,
            onValueChange = onPrice,
            modifier = Modifier.focusRequester(field),
            placeholder = "0",
            state = choice.priceError?.let { PantopusFieldState.Error(it) } ?: PantopusFieldState.Default,
            keyboardType = KeyboardType.Decimal,
            fieldTestTag = "gigPrice.amount",
        )
        if (suggested.isNotEmpty()) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                verticalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                suggested.forEach { price ->
                    val typed = price.toLong().toString()
                    ChoiceChip(gigMoney(price), amount == price, "gigPrice.suggested.$typed") { onPrice(typed) }
                }
                ChoiceChip("Custom", isCustom, "gigPrice.suggested.custom", Modifier.keepsKeyboard()) {
                    if (!isCustom) onPrice("")
                    field.requestFocus()
                }
            }
        }
        choice.typicalPrice?.let { range ->
            Text(
                text = range.text,
                style = PantopusTextStyle.caption,
                color = PantopusColors.appTextSecondary,
                modifier = Modifier.fillMaxWidth().testTag("gigPrice.range"),
            )
        }
    }
}

@Composable
private fun PriceStepQuestion(text: String) {
    Text(text = text, style = PantopusTextStyle.small, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
}

@Composable
private fun ChoiceChip(
    label: String,
    selected: Boolean,
    testTag: String,
    modifier: Modifier = Modifier,
    onSelect: () -> Unit,
) {
    Box(
        modifier =
            modifier
                .clip(CircleShape)
                .background(if (selected) PantopusColors.primary600 else PantopusColors.appSurfaceSunken)
                .border(1.dp, if (selected) PantopusColors.primary600 else PantopusColors.appBorder, CircleShape)
                .selectable(selected = selected, role = Role.RadioButton, onClick = onSelect)
                .heightIn(min = 40.dp)
                .padding(horizontal = Spacing.s4)
                .testTag(testTag),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = label,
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
): GigTypicalPrice? {
    val hours = length?.hours ?: return null
    if (category == null) return null
    val placed = latitude != null && longitude != null
    val reply = priceBenchmark(category.backendLabel, latitude.takeIf { placed }, longitude.takeIf { placed }, hours)
    return (reply as? NetworkResult.Success)?.data?.benchmark?.let { benchmark ->
        typicalPriceText(benchmark, length)?.let { GigTypicalPrice(it, benchmark.suggested.orEmpty()) }
    }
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
        "local" -> "People nearby paid $range"
        "estimate" ->
            "Typical: $range Our estimate, not prices from your area.\nFor one person. Materials and mileage are extra."
        else -> null
    }
}
