@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.rewards

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.rewards.LoyaltyKind
import app.pantopus.android.data.api.models.rewards.LoyaltySummaryDto
import app.pantopus.android.data.api.models.rewards.LoyaltyViewerCardDto
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.CommercePill
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** A punch card: what it gives, after what, and how far the person has come (nothing of that for the business's team). */
@Composable
fun PunchCard(
    program: LoyaltySummaryDto,
    card: LoyaltyViewerCardDto?,
    modifier: Modifier = Modifier,
) {
    CommerceCard(modifier = modifier.testTag("punchCard")) { PunchCardBody(program, card) }
}

/** The card's own lines, for a surface that has a frame already. */
@Composable
internal fun PunchCardBody(
    program: LoyaltySummaryDto,
    card: LoyaltyViewerCardDto?,
) {
    val palette = commercePalette
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(program.title, color = palette.text, fontSize = 15.sp, fontWeight = FontWeight.Bold)
        val offer = listOfNotNull(program.rewardText, program.targetText?.let { "after $it" }).joinToString(" ")
        if (offer.isNotEmpty()) Text(offer, color = palette.textStrong, fontSize = 13.5.sp, lineHeight = 19.sp)
    }
    val progress = card?.progressValue ?: 0
    if (program.targetValue > 0) {
        if (program.programKind == LoyaltyKind.SPEND) {
            SpendBar(progress.toFloat() / program.targetValue)
        } else {
            Stamps(progress, program.targetValue)
        }
    }
    card?.progressText?.let { Text(it, color = palette.textSecondary, fontSize = 13.sp, modifier = Modifier.testTag("punchCard.progress")) }
    val ready = card?.rewardsAvailable ?: 0
    when {
        program.isActive == false ->
            Text(
                "The business has this card turned off for now. What you earned stays on it.",
                color = palette.textSecondary,
                fontSize = 12.5.sp,
                lineHeight = 17.sp,
            )
        ready > 0 ->
            CommercePill(
                if (ready == 1) "Reward ready: use it in your bag" else "$ready rewards ready: use one in your bag",
                CommerceTone.Good,
                modifier = Modifier.testTag("punchCard.ready"),
                icon = PantopusIcon.Gift,
            )
    }
    program.minOrderText?.let {
        Text(
            "Orders of $it or more that you pay for in Pantopus count.",
            color = palette.textSecondary,
            fontSize = 12.5.sp,
            lineHeight = 17.sp,
        )
    }
}

/** One mark for each order on the card; the last is where the reward is. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Stamps(
    done: Int,
    target: Int,
) {
    val palette = commercePalette
    FlowRow(
        modifier =
            Modifier
                .fillMaxWidth()
                .clearAndSetSemantics { contentDescription = "${done.coerceAtMost(target)} of $target" }
                .testTag("punchCard.stamps"),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        repeat(target) { index ->
            val filled = index < done
            val last = index == target - 1
            Box(
                modifier =
                    Modifier
                        .size(28.dp)
                        .clip(CircleShape)
                        .background(if (filled) palette.accent else palette.sunken)
                        .border(1.dp, if (filled || last) palette.accent else palette.border, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                when {
                    filled -> Mark(PantopusIcon.Check, palette.onAccent)
                    last -> Mark(PantopusIcon.Gift, palette.accent)
                }
            }
        }
    }
}

@Composable
private fun Mark(
    icon: PantopusIcon,
    tint: androidx.compose.ui.graphics.Color,
) = PantopusIconImage(icon = icon, contentDescription = null, size = 14.dp, strokeWidth = 2.4f, tint = tint)

@Composable
private fun SpendBar(share: Float) {
    val palette = commercePalette
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .height(Spacing.s2)
                .clip(RoundedCornerShape(Radii.pill))
                .background(palette.sunken)
                .testTag("punchCard.bar"),
    ) {
        Box(
            Modifier
                .fillMaxWidth(share.coerceIn(0f, 1f))
                .height(Spacing.s2)
                .clip(RoundedCornerShape(Radii.pill))
                .background(palette.accent),
        )
    }
}
