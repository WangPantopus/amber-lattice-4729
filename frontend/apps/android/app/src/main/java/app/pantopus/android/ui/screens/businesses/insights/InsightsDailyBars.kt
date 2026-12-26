@file:Suppress("PackageNaming", "MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.businesses.insights

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.businesses.InsightsBlockDto

/** One bar: how it reads when it is picked, and how high it stands (0 to 1). */
internal data class InsightsBar(
    val label: String,
    val text: String,
    val fraction: Float,
)

/**
 * Bars over time, one for each point as the server gave it (rule 5: never re-bucketed; an empty one is an empty slot, never a
 * stub that reads as a value). Tap or drag across them for one's exact number. TalkBack reads every bar and a double tap picks it.
 */
@Composable
internal fun InsightsBarChart(
    bars: List<InsightsBar>,
    /** The number the axis ends at. */
    top: String,
    from: String,
    to: String,
    color: Color,
    /** What the line above says until a bar is picked. */
    hint: String,
    tag: String,
    modifier: Modifier = Modifier,
) {
    val palette = insightsPalette
    if (bars.isEmpty()) return
    val rangeKey = "$from|$to|${bars.size}"
    var selected by rememberSaveable(rangeKey) { mutableStateOf<Int?>(null) }
    Column(modifier = modifier.fillMaxWidth().testTag(tag), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        val chosen = selected?.let { bars.getOrNull(it) }
        Text(
            text = chosen?.let { "${it.label} · ${it.text}" } ?: hint,
            color = if (chosen != null) palette.text else palette.textSecondary,
            fontSize = 13.sp,
            fontWeight = if (chosen != null) FontWeight.SemiBold else FontWeight.Normal,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("$tag.readout"),
        )
        Text(
            text = top,
            color = palette.textSecondary,
            fontSize = 11.sp,
            modifier = Modifier.semantics { contentDescription = "Scale: up to $top" },
        )
        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .height(112.dp)
                    .pointerInput(bars) {
                        detectTapGestures { offset ->
                            val index = (offset.x / size.width * bars.size).toInt().coerceIn(0, bars.lastIndex)
                            selected = if (selected == index) null else index
                        }
                    }.pointerInput(bars) {
                        detectHorizontalDragGestures { change, _ ->
                            selected = (change.position.x / size.width * bars.size).toInt().coerceIn(0, bars.lastIndex)
                        }
                    },
        ) {
            Canvas(modifier = Modifier.fillMaxWidth().fillMaxHeight()) {
                val slot = size.width / bars.size
                val gap = (slot * 0.18f).coerceAtLeast(1f)
                val barWidth = (slot - gap).coerceAtLeast(1f)
                val radius = CornerRadius((barWidth / 2f).coerceAtMost(3.dp.toPx()))
                drawLine(palette.borderSubtle, Offset(0f, 0f), Offset(size.width, 0f), strokeWidth = 1.dp.toPx())
                bars.forEachIndexed { index, bar ->
                    if (bar.fraction <= 0f) return@forEachIndexed
                    val height = (size.height * bar.fraction.coerceAtMost(1f)).coerceAtLeast(2.dp.toPx())
                    drawRoundRect(
                        color = if (selected == null || index == selected) color else color.copy(alpha = 0.45f),
                        topLeft = Offset(index * slot + gap / 2f, size.height - height),
                        size = Size(barWidth, height),
                        cornerRadius = radius,
                    )
                }
                drawLine(palette.border, Offset(0f, size.height), Offset(size.width, size.height), strokeWidth = 1.dp.toPx())
            }
            // One node per bar for TalkBack; drawn nothing, and touches fall through to the chart's own gestures.
            Row(modifier = Modifier.fillMaxWidth().fillMaxHeight()) {
                bars.forEachIndexed { index, bar ->
                    Box(
                        modifier =
                            Modifier
                                .weight(1f)
                                .fillMaxHeight()
                                .semantics {
                                    contentDescription = "${bar.label}: ${bar.text}"
                                    this.selected = index == selected
                                    onClick(label = "Show this one") {
                                        selected = index
                                        true
                                    }
                                },
                    )
                }
            }
        }
        Row(modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}) {
            Text(text = from, color = palette.textSecondary, fontSize = 11.sp)
            Spacer(Modifier.weight(1f))
            Text(text = to, color = palette.textSecondary, fontSize = 11.sp)
        }
    }
}

/** Page views by day: the server's zero-filled calendar days, against a round number just above the busiest. */
@Composable
internal fun InsightsDailyBars(days: List<InsightsDay>) {
    if (days.isEmpty()) {
        InsightsNote("No daily numbers for this period.")
        return
    }
    val top = InsightsReport.roundTop(days.maxOf { it.count })
    InsightsBarChart(
        bars = days.map { InsightsBar(it.longLabel, InsightsReport.spokenCount(it.count, "view", "views"), it.count.toFloat() / top) },
        top = InsightsReport.count(top),
        from = days.first().shortLabel,
        to = days.last().shortLabel,
        color = insightsPalette.views,
        hint = if (days.all { it.count == 0 }) "No page views yet in this period" else "Tap a day for its exact count",
        tag = "businessInsights.chart",
    )
}

/** The server's own bars (revenue by day or by week), in Business violet. */
@Composable
internal fun InsightsServerBars(
    block: InsightsBlockDto,
    title: String,
) {
    InsightsBarChart(
        bars = block.points.map { InsightsBar(it.label, it.text, it.fraction.toFloat()) },
        top = block.top.orEmpty(),
        from = block.from.orEmpty(),
        to = block.to.orEmpty(),
        color = insightsPalette.accent,
        hint = "Tap a bar for its exact amount",
        tag = "businessInsights.bars",
        modifier = Modifier.semantics { contentDescription = title },
    )
}
