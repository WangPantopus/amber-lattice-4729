@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions", "CyclomaticComplexMethod")
@file:OptIn(ExperimentalLayoutApi::class)

package app.pantopus.android.ui.screens.businesses.insights

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.businesses.InsightsBlockDto
import app.pantopus.android.data.api.models.businesses.InsightsCardDto
import app.pantopus.android.data.api.models.businesses.InsightsCellDto
import app.pantopus.android.data.api.models.businesses.InsightsPageTrendDto
import app.pantopus.android.data.api.models.businesses.InsightsRowDto
import app.pantopus.android.data.api.models.businesses.InsightsTileDto
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** What a tile, a button or a link of the page does here: null for one this person or this phone can't do, which isn't drawn. */
typealias InsightsRun = (action: String, itemId: String?) -> (() -> Unit)?

/**
 * One card of Business Insights as the server wrote it, drawn from its blocks. Every number, sentence and "Kept private" is
 * the server's, the same on the web, iPhone and Android; nothing is worked out here. [views] and [homes] are the app's own
 * pieces: page views by day, and the verified homes nearby.
 */
@Composable
internal fun InsightsPageCard(
    card: InsightsCardDto,
    run: InsightsRun,
    views: @Composable () -> Unit,
    homes: @Composable (canSend: Boolean) -> Unit,
) {
    InsightsCard(title = card.title, window = null, tag = "businessInsights.${card.key}") {
        if (card.unavailable) {
            QuietUnavailable("This part", "businessInsights.${card.key}.unavailable")
            return@InsightsCard
        }
        card.blocks.forEach { block ->
            when (block.kind) {
                "rows" -> block.rows.forEach { InsightsPageRow(it) }
                "table" -> InsightsTable(block)
                "chips" -> InsightsChips(block)
                "bars" -> InsightsServerBars(block, card.title)
                "grid" -> InsightsGrid(block)
                "quote" -> InsightsQuote(block)
                "say" -> InsightsSay(block.text.orEmpty())
                "note" -> InsightsNote(block.text.orEmpty())
                "heading" -> InsightsHeading(block.text.orEmpty())
                "rule" -> HorizontalDivider(color = insightsPalette.borderSubtle, modifier = Modifier.padding(vertical = Spacing.s1))
                "button", "link" -> InsightsWay(block, run)
                "views" -> views()
                "homes" -> homes(block.canSend)
                else -> Unit
            }
        }
    }
}

@Composable
private fun InsightsWay(
    block: InsightsBlockDto,
    run: InsightsRun,
) {
    val action = block.action ?: return
    val onClick = run(action, block.itemId) ?: return
    val tag = "businessInsights.act.$action"
    if (block.kind == "button") {
        InsightsWideButton(block.label.orEmpty(), onClick, tag)
    } else {
        InsightsLink(block.label.orEmpty(), onClick, tag)
    }
}

/** The page's headline numbers, two to a row; one that opens something is a button. */
@Composable
internal fun InsightsTiles(
    tiles: List<InsightsTileDto>,
    run: InsightsRun,
) {
    // One to a row at the largest text sizes so a number never wraps a letter at a time.
    val perRow = if (LocalDensity.current.fontScale >= 1.5f) 1 else 2
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3), modifier = Modifier.testTag("businessInsights.kpis")) {
        tiles.chunked(perRow).forEach { row ->
            Row(modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                row.forEach { tile -> InsightsTile(tile, tile.opens?.let { run(it, null) }, Modifier.weight(1f).fillMaxHeight()) }
                repeat(perRow - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun InsightsTile(
    tile: InsightsTileDto,
    onOpen: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    val palette = insightsPalette
    val shape = RoundedCornerShape(Radii.lg)
    val spoken = listOfNotNull(tile.label, tile.value, tile.trend?.text, tile.sub).joinToString(", ")
    val opens = if (onOpen != null) Modifier.clickable(role = Role.Button, onClick = onOpen) else Modifier
    Column(
        modifier =
            modifier
                .clip(shape)
                .border(1.dp, palette.border, shape)
                .background(palette.surface)
                .then(opens)
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3)
                .semantics(mergeDescendants = true) { contentDescription = spoken }
                .testTag("businessInsights.kpi.${tile.key}"),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.clearAndSetSemantics { }) {
            Text(
                text = tile.label,
                color = palette.textSecondary,
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                modifier = Modifier.weight(1f),
            )
            if (onOpen != null) {
                PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 14.dp, tint = palette.textSecondary)
            }
        }
        Text(
            text = tile.value,
            color = palette.text,
            fontSize = 22.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = (-0.4).sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.clearAndSetSemantics { },
        )
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s1), modifier = Modifier.clearAndSetSemantics { }) {
            tile.trend?.let { InsightsTrendWords(it) }
            tile.sub?.let { Text(text = it, color = palette.textSecondary, fontSize = 13.sp) }
        }
    }
}

@Composable
private fun InsightsTrendWords(trend: InsightsPageTrendDto) {
    val palette = insightsPalette
    val good = trend.tone == "success"
    Text(
        text = trend.text,
        color = if (good) palette.up else palette.textSecondary,
        fontSize = 13.sp,
        fontWeight = if (good) FontWeight.Medium else FontWeight.Normal,
    )
}

@Composable
internal fun InsightsSay(text: String) {
    Text(text = text, color = insightsPalette.text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, lineHeight = 21.sp)
}

@Composable
private fun InsightsHeading(text: String) {
    Text(
        text = text.uppercase(),
        color = insightsPalette.textSecondary,
        fontSize = 11.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = 0.6.sp,
        modifier = Modifier.semantics { heading() },
    )
}

/** "Label … value", with what it means under the label. */
@Composable
private fun InsightsPageRow(row: InsightsRowDto) {
    val palette = insightsPalette
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp).semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(text = row.label, color = palette.text, fontSize = 14.sp, lineHeight = 19.sp)
            row.sub?.let { InsightsNote(it) }
        }
        Column(horizontalAlignment = Alignment.End, modifier = Modifier.widthIn(max = 180.dp)) {
            Text(
                text = row.value.orEmpty(),
                color = if (row.private) palette.textSecondary else palette.text,
                fontSize = if (row.private) 13.sp else 15.sp,
                fontWeight = if (row.private) FontWeight.Medium else FontWeight.Bold,
                textAlign = TextAlign.End,
            )
            row.trend?.let { InsightsTrendWords(it) }
        }
    }
}

/** A column for each number, wide enough for its own; at the largest text a line for each under its row's name. */
@Composable
private fun InsightsTable(block: InsightsBlockDto) {
    val palette = insightsPalette
    if (LocalDensity.current.fontScale >= 1.5f) {
        block.rows.forEach { row ->
            InsightsSay(row.label)
            block.columns.zip(row.values).forEach { (column, cell) -> StatLine(column, cell.text) }
        }
        return
    }
    // The first column takes what is left: each number's column is as wide as its longest.
    val widths = block.columns.mapIndexed { i, column -> columnWidth(column, block.rows.mapNotNull { it.values.getOrNull(i) }) }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(modifier = Modifier.fillMaxWidth().clearAndSetSemantics { }) {
            Spacer(Modifier.weight(1f))
            block.columns.forEachIndexed { i, column ->
                Text(
                    text = column,
                    color = palette.textSecondary,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    textAlign = TextAlign.End,
                    maxLines = 1,
                    modifier = Modifier.width(widths[i].dp),
                )
            }
        }
        block.rows.forEach { row ->
            val spoken = (listOf(row.label) + block.columns.zip(row.values).map { (c, v) -> "$c: ${v.text}" }).joinToString(", ")
            Row(modifier = Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = spoken }) {
                Text(
                    text = row.label,
                    color = palette.text,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    fontWeight = FontWeight.Medium,
                    modifier = Modifier.weight(1f),
                )
                row.values.forEachIndexed { i, cell ->
                    Text(
                        text = if (cell.private) cell.text.replace(' ', '\n') else cell.text,
                        color = if (cell.private) palette.textSecondary else palette.text,
                        fontSize = if (cell.private) 11.5.sp else 14.sp,
                        lineHeight = if (cell.private) 14.sp else 20.sp,
                        fontWeight = if (cell.private) FontWeight.Normal else FontWeight.Bold,
                        textAlign = TextAlign.End,
                        modifier = Modifier.width((widths.getOrNull(i) ?: 0).dp),
                    )
                }
            }
        }
    }
}

/** Room for a column's longest text at the table's size, with the gap before it. */
private fun columnWidth(
    column: String,
    cells: List<InsightsCellDto>,
): Int {
    val numbers = cells.filterNot { it.private }.maxOfOrNull { it.text.length } ?: 0
    val longest = maxOf(column.length, numbers, if (cells.any { it.private }) PRIVATE_LETTERS else 0)
    return longest * LETTER_WIDTH + COLUMN_GAP
}

private const val PRIVATE_LETTERS = 5
private const val LETTER_WIDTH = 8
private const val COLUMN_GAP = 14

@Composable
private fun InsightsChips(block: InsightsBlockDto) {
    HorizontalDivider(color = insightsPalette.borderSubtle, modifier = Modifier.padding(vertical = Spacing.s1))
    Text(
        text = block.title.orEmpty(),
        color = insightsPalette.text,
        fontSize = 13.sp,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier.semantics { heading() },
    )
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        block.chips.forEach { chip ->
            Text(
                text = "${chip.label} ${chip.value}",
                color = insightsPalette.text,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                modifier =
                    Modifier
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(insightsPalette.sunken)
                        .padding(horizontal = 10.dp, vertical = 5.dp),
            )
        }
    }
}

@Composable
private fun InsightsQuote(block: InsightsBlockDto) {
    val palette = insightsPalette
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.md))
                .background(palette.sunken)
                .padding(Spacing.s3)
                .semantics(mergeDescendants = true) {},
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(text = block.title.orEmpty(), color = palette.textSecondary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
        Text(text = "“${block.text.orEmpty()}”", color = palette.text, fontSize = 14.sp, maxLines = 3, overflow = TextOverflow.Ellipsis)
        block.sub?.let { InsightsNote(it) }
    }
}

/** The card's one button, as wide as the card. */
@Composable
internal fun InsightsWideButton(
    title: String,
    onClick: () -> Unit,
    tag: String,
) {
    val palette = insightsPalette
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(Radii.md))
                .background(palette.accentBg)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = Spacing.s3, vertical = 10.dp)
                .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        Text(text = title, color = palette.accent, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
    }
}

/**
 * Busy hours: weekdays by parts of the day. Quiet to busy is pale to deep on a light screen, and dark to bright on a dark
 * one: the same violet over the card's own ground. TalkBack hears each day in words.
 */
@Composable
private fun InsightsGrid(block: InsightsBlockDto) {
    val palette = insightsPalette
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1), modifier = Modifier.testTag("businessInsights.busyHours")) {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s1), modifier = Modifier.clearAndSetSemantics { }) {
            Spacer(Modifier.width(DAY_WIDTH.dp))
            block.columns.forEach {
                Text(
                    text = it,
                    color = palette.textSecondary,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                    textAlign = TextAlign.Center,
                    maxLines = 1,
                    modifier = Modifier.weight(1f),
                )
            }
        }
        block.rows.forEach { row ->
            Row(
                horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.clearAndSetSemantics { contentDescription = row.spoken ?: row.label },
            ) {
                Text(
                    text = row.label,
                    color = palette.textSecondary,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                    modifier = Modifier.width(DAY_WIDTH.dp),
                )
                row.levels.forEach { level -> BusyCell(level, Modifier.weight(1f).height(24.dp)) }
            }
        }
        Row(
            horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.padding(top = Spacing.s1).clearAndSetSemantics { },
        ) {
            Text(text = block.legend.firstOrNull().orEmpty(), color = palette.textSecondary, fontSize = 11.sp)
            BUSY_STRENGTHS.indices.forEach { BusyCell(it, Modifier.width(20.dp).height(12.dp)) }
            Text(text = block.legend.lastOrNull().orEmpty(), color = palette.textSecondary, fontSize = 11.sp)
        }
    }
}

@Composable
private fun BusyCell(
    level: Int?,
    modifier: Modifier,
) {
    val palette = insightsPalette
    val shape = RoundedCornerShape(Radii.sm)
    if (level == null) {
        Box(modifier.border(1.dp, palette.borderSubtle, shape))
    } else {
        val strength = BUSY_STRENGTHS[level.coerceIn(0, BUSY_STRENGTHS.lastIndex)]
        Box(modifier.clip(shape).background(palette.accent.copy(alpha = strength)).border(1.dp, palette.accent.copy(alpha = 0.35f), shape))
    }
}

private const val DAY_WIDTH = 34
private val BUSY_STRENGTHS = listOf(0.07f, 0.24f, 0.45f, 0.72f, 1f)
