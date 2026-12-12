@file:Suppress("PackageNaming", "MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.businesses.insights

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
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
import app.pantopus.android.ui.theme.Spacing

/**
 * The daily views chart: one Compose-canvas bar per server day (rule 5: the server's zero-filled calendar days, drawn
 * as given; a quiet day is an empty slot, never a stub that reads as a value). Tap or drag across it for a day's exact
 * count. TalkBack reads every bar ("Thu, Nov 13: 12 views") and a double tap selects it.
 */
@Composable
internal fun InsightsDailyBars(
    days: List<InsightsDay>,
    modifier: Modifier = Modifier,
) {
    val palette = insightsPalette
    if (days.isEmpty()) {
        InsightsNote("No daily numbers for this period.")
        return
    }
    val rangeKey = "${days.first().date}|${days.last().date}"
    var selected by rememberSaveable(rangeKey) { mutableStateOf<Int?>(null) }
    val max = days.maxOf { it.count }
    val total = days.sumOf { it.count }
    Column(modifier = modifier.fillMaxWidth().testTag("businessInsights.chart"), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        val chosen = selected?.let { days.getOrNull(it) }
        Text(
            text =
                if (chosen != null) {
                    "${chosen.longLabel} · ${InsightsReport.spokenCount(chosen.count, "view", "views")}"
                } else {
                    "Tap a day for its exact count"
                },
            color = if (chosen != null) palette.text else palette.textSecondary,
            fontSize = 13.sp,
            fontWeight = if (chosen != null) FontWeight.SemiBold else FontWeight.Normal,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("businessInsights.chart.readout"),
        )
        Row {
            // The tallest bar's count, so the bars have a scale (none while every day is zero).
            if (max > 0) {
                Text(
                    text = InsightsReport.count(max),
                    color = palette.textSecondary,
                    fontSize = 10.sp,
                    modifier =
                        Modifier.padding(
                            end = 6.dp,
                        ).semantics { contentDescription = "Scale: up to ${InsightsReport.count(max)} a day" },
                )
            }
            Box(
                modifier =
                    Modifier
                        .weight(1f)
                        .height(120.dp)
                        .pointerInput(days) {
                            detectTapGestures { offset ->
                                val index = (offset.x / size.width * days.size).toInt().coerceIn(0, days.lastIndex)
                                selected = if (selected == index) null else index
                            }
                        }.pointerInput(days) {
                            detectHorizontalDragGestures { change, _ ->
                                selected = (change.position.x / size.width * days.size).toInt().coerceIn(0, days.lastIndex)
                            }
                        },
            ) {
                Canvas(modifier = Modifier.fillMaxWidth().fillMaxHeight()) {
                    val slot = size.width / days.size
                    val gap = (slot * 0.22f).coerceAtLeast(1f)
                    val barWidth = (slot - gap).coerceAtLeast(1f)
                    val radius = CornerRadius((barWidth / 2f).coerceAtMost(3.dp.toPx()))
                    // The top guide marks the tallest bar; the baseline holds the quiet days.
                    if (max > 0) drawLine(palette.borderSubtle, Offset(0f, 0f), Offset(size.width, 0f), strokeWidth = 1.dp.toPx())
                    days.forEachIndexed { index, day ->
                        if (day.count <= 0 || max <= 0) return@forEachIndexed
                        val height = size.height * day.count / max
                        drawRoundRect(
                            color = if (index == selected) palette.accent else palette.barIdle,
                            topLeft = Offset(index * slot + gap / 2f, size.height - height),
                            size = Size(barWidth, height),
                            cornerRadius = radius,
                        )
                    }
                    selected?.let { index ->
                        val x = index * slot + slot / 2f
                        drawLine(palette.accent, Offset(x, 0f), Offset(x, size.height), strokeWidth = 1.dp.toPx())
                    }
                    drawLine(palette.border, Offset(0f, size.height), Offset(size.width, size.height), strokeWidth = 1.dp.toPx())
                }
                // One node per bar for TalkBack; drawn nothing, and touches fall through to the chart's own gestures.
                Row(modifier = Modifier.fillMaxWidth().fillMaxHeight()) {
                    days.forEachIndexed { index, day ->
                        Box(
                            modifier =
                                Modifier
                                    .weight(1f)
                                    .fillMaxHeight()
                                    .semantics {
                                        contentDescription = "${day.longLabel}: ${InsightsReport.spokenCount(day.count, "view", "views")}"
                                        this.selected = index == selected
                                        onClick(label = "Show this day") {
                                            selected = index
                                            true
                                        }
                                    },
                        )
                    }
                }
            }
        }
        Row(modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}) {
            Text(text = days.first().shortLabel, color = palette.textSecondary, fontSize = 11.sp)
            Spacer(Modifier.weight(1f))
            Text(text = days.last().shortLabel, color = palette.textSecondary, fontSize = 11.sp)
        }
        if (total == 0) InsightsNote("No page views yet in this period.")
    }
}

/** "Where people found you": the server's sources, each a bar against the largest. */
@Composable
internal fun InsightsSourceBars(rows: List<InsightsSourceRow>) {
    val palette = insightsPalette
    if (rows.isEmpty()) {
        InsightsNote("No page views to break down yet.")
        return
    }
    val max = rows.maxOf { it.count }.coerceAtLeast(1)
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.testTag("businessInsights.sources")) {
        rows.forEach { row ->
            Column(
                modifier =
                    Modifier.fillMaxWidth().semantics(mergeDescendants = true) {
                        contentDescription = "${row.label}: ${InsightsReport.spokenCount(row.count, "view", "views")}"
                    },
                verticalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                Row(modifier = Modifier.fillMaxWidth()) {
                    Text(text = row.label, color = palette.textStrong, fontSize = 13.sp, modifier = Modifier.weight(1f))
                    Text(text = InsightsReport.count(row.count), color = palette.text, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                }
                Box(modifier = Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(3.dp)).background(palette.sunken)) {
                    Box(
                        modifier =
                            Modifier
                                .fillMaxWidth(row.count.toFloat() / max)
                                .height(6.dp)
                                .clip(RoundedCornerShape(3.dp))
                                .background(palette.accent),
                    )
                }
            }
        }
    }
}
