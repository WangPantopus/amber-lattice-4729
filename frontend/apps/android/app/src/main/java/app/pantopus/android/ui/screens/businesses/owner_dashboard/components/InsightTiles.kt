@file:Suppress("MagicNumber", "PackageNaming", "LongMethod")

package app.pantopus.android.ui.screens.businesses.owner_dashboard.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.screens.businesses.insights.TrendDirection
import app.pantopus.android.ui.screens.businesses.owner_dashboard.OwnerInsightTile
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * A10.7 — the owner's "This week" insight strip: a bordered card with a
 * header row ("This week" + an "Insights" link) over equal-width Views /
 * Saves / Contacts tiles, each a value with an optional week-over-week delta
 * pill. Mirrors iOS `InsightTiles.swift`. A null [onOpenInsights] hides
 * the link. Wave F: on a v2 server the strip is the last 7 days ([title]),
 * a trend may point down or be level, and a tile may carry a note line. [week] is a second row under them: orders
 * completed, revenue and repeat customers (nav simplification spec 3.2, tab 1).
 */
@Composable
fun InsightTiles(
    insights: List<OwnerInsightTile>,
    onOpenInsights: (() -> Unit)?,
    modifier: Modifier = Modifier,
    title: String = "This week",
    week: List<OwnerInsightTile> = emptyList(),
) {
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .testTag("businessOwner.insights"),
    ) {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 14.dp)
                    .padding(top = 9.dp, bottom = 7.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = title,
                color = PantopusColors.appTextSecondary,
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 0.3.sp,
            )
            Box(modifier = Modifier.weight(1f))
            if (onOpenInsights != null) {
                Row(
                    modifier =
                        Modifier
                            .clickable(onClick = onOpenInsights)
                            .testTag("businessOwner.openInsights"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(3.dp),
                ) {
                    Text(
                        text = "Insights",
                        color = PantopusColors.business,
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                    PantopusIconImage(
                        icon = PantopusIcon.ChevronRight,
                        contentDescription = null,
                        size = 12.dp,
                        tint = PantopusColors.business,
                    )
                }
            }
        }
        listOf(insights, week).filter { it.isNotEmpty() }.forEach { MetricRow(it) }
    }
}

@Composable
private fun MetricRow(tiles: List<OwnerInsightTile>) {
    Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorderSubtle))
    Row(modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
        tiles.forEachIndexed { index, tile ->
            if (index > 0) {
                Box(modifier = Modifier.width(1.dp).fillMaxHeight().background(PantopusColors.appBorderSubtle))
            }
            Metric(tile = tile, modifier = Modifier.weight(1f).testTag("businessOwner.insights.${tile.id}"))
        }
    }
}

@Composable
private fun Metric(
    tile: OwnerInsightTile,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier =
            modifier
                .padding(horizontal = Spacing.s2, vertical = 11.dp)
                .semantics { contentDescription = metricLabel(tile) },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            PantopusIconImage(
                icon = tile.icon,
                contentDescription = null,
                size = 13.dp,
                strokeWidth = 2f,
                tint = PantopusColors.business,
            )
            Text(
                text = tile.value,
                color = PantopusColors.appText,
                fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.3).sp,
            )
        }
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            Text(
                text = tile.label.uppercase(),
                color = PantopusColors.appTextSecondary,
                fontSize = 10.sp,
                fontWeight = FontWeight.SemiBold,
                letterSpacing = 0.3.sp,
            )
            tile.delta?.let { delta ->
                val tint =
                    when (tile.deltaDirection) {
                        TrendDirection.Up -> PantopusColors.success
                        TrendDirection.Down -> PantopusColors.error
                        TrendDirection.Flat -> PantopusColors.appTextSecondary
                    }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    val arrow =
                        when (tile.deltaDirection) {
                            TrendDirection.Up -> PantopusIcon.ArrowUp
                            TrendDirection.Down -> PantopusIcon.ArrowDown
                            TrendDirection.Flat -> null
                        }
                    arrow?.let {
                        PantopusIconImage(
                            icon = it,
                            contentDescription = null,
                            size = 9.dp,
                            strokeWidth = 3f,
                            tint = tint,
                        )
                    }
                    Text(
                        text = delta,
                        color = tint,
                        fontSize = 9.5.sp,
                        fontWeight = FontWeight.Bold,
                    )
                }
            }
        }
        tile.note?.let {
            Text(
                text = it,
                color = PantopusColors.appTextSecondary,
                fontSize = 10.sp,
                textAlign = TextAlign.Center,
            )
        }
    }
}

private fun metricLabel(tile: OwnerInsightTile): String {
    tile.spoken?.let { return it }
    var label = "${tile.value} ${tile.label}"
    tile.delta?.let { label += ", up $it" }
    return label
}
