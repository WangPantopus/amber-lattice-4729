@file:Suppress("PackageNaming", "MagicNumber", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.deals.DealBadgeDto
import app.pantopus.android.ui.components.StatusChipVariant
import app.pantopus.android.ui.theme.PantopusColors

private enum class BadgeTone(
    val background: Color,
    val ink: Color,
) {
    Gray(PantopusColors.appBorder, PantopusColors.appTextStrong),
    Blue(PantopusColors.primary100, PantopusColors.primary700),
    Amber(PantopusColors.warningBg, PantopusColors.warning),
    Green(PantopusColors.successBg, PantopusColors.success),
    ;

    companion object {
        fun of(tone: String): BadgeTone = entries.firstOrNull { it.name.equals(tone, ignoreCase = true) } ?: Gray
    }
}

/** The same tones for the chip of a row that isn't one of the deal agent's own. */
internal val DealBadgeDto.variant: StatusChipVariant
    get() =
        when (BadgeTone.of(tone)) {
            BadgeTone.Gray -> StatusChipVariant.Neutral
            BadgeTone.Blue -> StatusChipVariant.Info
            BadgeTone.Amber -> StatusChipVariant.Warning
            BadgeTone.Green -> StatusChipVariant.Success
        }

/**
 * Where a deal stands, in the server's one word for it (docs/product/deal-agent/18-badge-contract.md): "Card held · $230". No
 * page makes one up, and without one nothing is drawn. The sentence beside it goes on saying what to do.
 */
@Composable
fun DealBadge(
    badge: DealBadgeDto?,
    modifier: Modifier = Modifier,
) {
    if (badge == null || badge.label.isBlank()) return
    val tone = BadgeTone.of(badge.tone)
    Column(modifier = modifier.testTag("deal.badge.${badge.key}"), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(
            badge.label,
            fontSize = 13.sp,
            lineHeight = 18.sp,
            fontWeight = FontWeight.SemiBold,
            color = tone.ink,
            modifier =
                Modifier
                    .clip(RoundedCornerShape(12.dp))
                    .background(tone.background)
                    .padding(horizontal = 10.dp, vertical = 3.dp),
        )
        badge.line?.takeIf { it.isNotBlank() }?.let { DealNote(it) }
    }
}
