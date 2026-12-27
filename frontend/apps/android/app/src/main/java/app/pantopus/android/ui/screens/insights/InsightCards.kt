@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.insights

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.insights.InsightActionDto
import app.pantopus.android.data.api.models.insights.InsightCardDto
import app.pantopus.android.data.api.models.insights.InsightFootDto
import app.pantopus.android.data.api.models.insights.InsightRowDto
import app.pantopus.android.data.api.models.insights.InsightTabDto
import app.pantopus.android.data.api.models.insights.InsightTileDto
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** What an insights page's buttons do. */
internal class InsightActions(
    /** Whether this app knows what a button does; one it doesn't know isn't drawn. */
    val knows: (InsightActionDto) -> Boolean,
    val onAct: (InsightActionDto) -> Unit,
    /** "Other", or "Change how many came": the page asks for a number. */
    val onAskCount: (InsightActionDto) -> Unit = {},
    /** The button waiting for the server, by its kind. */
    val busy: String? = null,
)

private val CARD_SHAPE = RoundedCornerShape(Radii.lg)
private const val LARGE_TEXT = 1.4f

@Composable
private fun isLargeText(): Boolean = LocalDensity.current.fontScale >= LARGE_TEXT

/** The periods, or "Tasks I posted" and "Tasks I did". */
@Composable
internal fun InsightTabs(
    tabs: List<InsightTabDto>,
    selected: (InsightTabDto) -> Boolean,
    onSelect: (InsightTabDto) -> Unit,
    modifier: Modifier = Modifier,
) {
    val frame =
        modifier
            .fillMaxWidth()
            .clip(CARD_SHAPE)
            .background(PantopusColors.appSurfaceSunken)
            .border(1.dp, PantopusColors.appBorder, CARD_SHAPE)
            .padding(3.dp)
            .selectableGroup()
            .testTag("insights.tabs")
    // At the largest text sizes five words don't fit in a row: they stand under one another.
    if (isLargeText() && tabs.size > 2) {
        Column(modifier = frame) { tabs.forEach { InsightTab(it, selected(it), onSelect, Modifier.fillMaxWidth()) } }
    } else {
        Row(modifier = frame) { tabs.forEach { InsightTab(it, selected(it), onSelect, Modifier.weight(1f)) } }
    }
}

@Composable
private fun InsightTab(
    tab: InsightTabDto,
    isSelected: Boolean,
    onSelect: (InsightTabDto) -> Unit,
    modifier: Modifier,
) {
    val shape = RoundedCornerShape(Radii.md)
    Box(
        contentAlignment = Alignment.Center,
        modifier =
            modifier
                .clip(shape)
                .background(if (isSelected) PantopusColors.appSurface else PantopusColors.appSurfaceSunken)
                .selectable(selected = isSelected, role = Role.Tab, onClick = { onSelect(tab) })
                .heightIn(min = 46.dp)
                .padding(horizontal = 2.dp)
                .testTag("insights.tab.${tab.key}"),
    ) {
        Text(
            tab.label,
            color = if (isSelected) PantopusColors.appText else PantopusColors.appTextStrong,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
internal fun InsightCard(
    card: InsightCardDto,
    actions: InsightActions,
    modifier: Modifier = Modifier,
    /** The wallet draws the card's surface itself, with its own way on under it. */
    isPlain: Boolean = false,
) {
    val surface = if (isPlain) Modifier else Modifier.insightSurface()
    Column(
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        modifier = modifier.fillMaxWidth().then(surface).padding(Spacing.s4).testTag("insights.card.${card.key}"),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            CardTop(card)
            card.title?.let { Title(it, isAnswer = card.size == "large") }
            card.body?.let { Text(it, color = PantopusColors.appTextSecondary, fontSize = 14.sp, lineHeight = 21.sp) }
        }
        if (card.tiles.isNotEmpty()) Tiles(card.tiles)
        if (card.rows.isNotEmpty()) Rows(card.rows, actions)
        val choices = card.choices.filter(actions.knows)
        if (choices.isNotEmpty()) Choices(choices, actions)
        CardFoot(card, actions)
        card.actions.filter { it.kind != SKIP && actions.knows(it) }.forEach { action ->
            if (action.kind == OTHER) {
                QuietButton(action, actions)
            } else {
                OutlinedAction(
                    action.label,
                    actions.busy == null,
                    actions.busy == action.kind,
                    Modifier.fillMaxWidth().testTag("insights.action.${action.kind}"),
                ) {
                    actions.onAct(action)
                }
            }
        }
    }
}

@Composable
private fun CardTop(card: InsightCardDto) {
    val kicker = card.kicker ?: return
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        modifier = Modifier.fillMaxWidth(),
    ) {
        insightIcon(card.icon)?.let { PantopusIconImage(it, contentDescription = null, size = 16.dp, tint = PantopusColors.primary600) }
        Text(
            kicker.uppercase(),
            color = PantopusColors.appTextSecondary,
            fontSize = 11.sp,
            lineHeight = 15.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.6.sp,
            modifier =
                Modifier.weight(1f).semantics {
                    heading()
                    contentDescription = kicker
                },
        )
        card.total?.let {
            Text(
                it.text,
                color = if (it.tone == "success") PantopusColors.success else PantopusColors.appText,
                fontSize = 19.sp,
                fontWeight = FontWeight.Bold,
            )
        }
    }
}

@Composable
private fun Title(
    text: String,
    isAnswer: Boolean,
) = Text(
    text,
    color = PantopusColors.appText,
    fontSize = if (isAnswer) 21.sp else 17.sp,
    lineHeight = if (isAnswer) 28.sp else 23.sp,
    fontWeight = if (isAnswer) FontWeight.Bold else FontWeight.SemiBold,
)

@Composable
private fun Rows(
    rows: List<InsightRowDto>,
    actions: InsightActions,
) {
    val isList = rows.any { it.kind == "item" }
    Column(verticalArrangement = Arrangement.spacedBy(if (isList) Spacing.s0 else 10.dp)) {
        rows.forEach { row ->
            when (row.kind) {
                "rule" -> Rule()
                "line" -> Line(row)
                "item" ->
                    row.action?.let { action ->
                        Rule()
                        Item(row) { actions.onAct(action) }
                    }
            }
        }
    }
}

@Composable
private fun Rule() = Box(Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorderSubtle))

@Composable
private fun Line(row: InsightRowDto) {
    val read = Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}
    if (isLargeText()) {
        Column(modifier = read) {
            Words(row, isStrong = false)
            Value(row.value, 14)
        }
    } else {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3), modifier = read) {
            Box(Modifier.weight(1f)) { Words(row, isStrong = false) }
            Value(row.value, 14)
        }
    }
}

/** One of your own things: its page opens. */
@Composable
private fun Item(
    row: InsightRowDto,
    onOpen: () -> Unit,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        modifier =
            Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button, onClick = onOpen)
                .heightIn(min = 52.dp)
                .padding(vertical = Spacing.s2)
                .testTag("insights.item"),
    ) {
        Box(Modifier.weight(1f)) { Words(row, isStrong = true) }
        Value(row.value, 13)
        PantopusIconImage(PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextSecondary)
    }
}

@Composable
private fun Words(
    row: InsightRowDto,
    isStrong: Boolean,
) {
    Column {
        Text(
            row.label.orEmpty(),
            color = PantopusColors.appText,
            fontSize = 14.sp,
            lineHeight = 20.sp,
            fontWeight = if (isStrong) FontWeight.SemiBold else FontWeight.Normal,
        )
        row.sub?.let { Text(it, color = PantopusColors.appTextSecondary, fontSize = 12.5.sp, lineHeight = 18.sp) }
    }
}

@Composable
private fun Value(
    text: String?,
    size: Int,
) = Text(text.orEmpty(), color = PantopusColors.appText, fontSize = size.sp, lineHeight = 20.sp, fontWeight = FontWeight.Bold)

/** Looked, Saved, Offers. */
@Composable
private fun Tiles(tiles: List<InsightTileDto>) {
    val tile: @Composable (InsightTileDto, Modifier) -> Unit = { one, size ->
        Column(
            modifier =
                size
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.appSurfaceSunken)
                    .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                    .semantics(mergeDescendants = true) {},
        ) {
            Text(one.label, color = PantopusColors.appTextSecondary, fontSize = 12.sp, fontWeight = FontWeight.Medium)
            Text(one.value, color = PantopusColors.appText, fontSize = 19.sp, fontWeight = FontWeight.Bold)
        }
    }
    if (isLargeText()) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) { tiles.forEach { tile(it, Modifier.fillMaxWidth()) } }
    } else {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.height(IntrinsicSize.Min)) {
            tiles.forEach { tile(it, Modifier.weight(1f).fillMaxHeight()) }
        }
    }
}

@Composable
private fun Choices(
    choices: List<InsightActionDto>,
    actions: InsightActions,
) {
    val choice: @Composable (InsightActionDto, Modifier) -> Unit = { one, size ->
        OutlinedAction(one.label, actions.busy == null, false, size.testTag("insights.choice.${one.count ?: "other"}")) {
            if (one.kind == OTHER) actions.onAskCount(one) else actions.onAct(one)
        }
    }
    val sideBySide: @Composable RowScope.() -> Unit = { choices.forEach { choice(it, Modifier.weight(1f)) } }
    if (isLargeText()) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) { choices.forEach { choice(it, Modifier.fillMaxWidth()) } }
    } else {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.fillMaxWidth(), content = sideBySide)
    }
}

/** The note, with Skip beside the one that says it can be skipped. */
@Composable
private fun CardFoot(
    card: InsightCardDto,
    actions: InsightActions,
) {
    val skip = card.actions.firstOrNull { it.kind == SKIP }
    if (card.note == null && skip == null) return
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Text(
            card.note.orEmpty(),
            color = PantopusColors.appTextSecondary,
            fontSize = 13.sp,
            lineHeight = 19.sp,
            modifier = Modifier.weight(1f),
        )
        skip?.let { QuietButton(it, actions) }
    }
}

@Composable
private fun QuietButton(
    action: InsightActionDto,
    actions: InsightActions,
) {
    Box(
        contentAlignment = Alignment.CenterStart,
        modifier =
            Modifier
                .clickable(enabled = actions.busy == null, role = Role.Button) {
                    if (action.kind == OTHER) actions.onAskCount(action) else actions.onAct(action)
                }.heightIn(min = 48.dp)
                .testTag("insights.action.${action.kind}"),
    ) {
        Text(action.label, color = PantopusColors.primary600, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
    }
}

/** The outlined button every card uses. */
@Composable
private fun OutlinedAction(
    label: String,
    isEnabled: Boolean,
    isBusy: Boolean,
    modifier: Modifier,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(Radii.md)
    Box(
        contentAlignment = Alignment.Center,
        modifier =
            modifier
                .clip(shape)
                .border(1.dp, PantopusColors.appBorderStrong, shape)
                .clickable(enabled = isEnabled, role = Role.Button, onClick = onClick)
                .heightIn(min = 48.dp)
                .padding(horizontal = Spacing.s2, vertical = Spacing.s2),
    ) {
        if (isBusy) {
            CircularProgressIndicator(color = PantopusColors.primary600, strokeWidth = 2.dp, modifier = Modifier.height(20.dp))
        } else {
            Text(label, color = PantopusColors.appText, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
        }
    }
}

@Composable
internal fun InsightFootLine(line: InsightFootDto) {
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.fillMaxWidth().testTag("insights.footer")) {
        insightIcon(line.icon)?.let {
            Box(
                Modifier.padding(top = 3.dp),
            ) { PantopusIconImage(it, contentDescription = null, size = 13.dp, tint = PantopusColors.appTextSecondary) }
        }
        Text(line.text, color = PantopusColors.appTextSecondary, fontSize = 13.sp, lineHeight = 19.sp)
    }
}

/** The way to a page about all of them, over My listings, My tasks and My bids. */
@Composable
internal fun InsightsRow(
    line: String,
    path: String,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s4, vertical = Spacing.s2)
                .insightSurface()
                .clickable(role = Role.Button) { OwnInsights.open(path) }
                .padding(Spacing.s3)
                .testTag("insights.row"),
    ) {
        PantopusIconImage(PantopusIcon.BarChart3, contentDescription = null, size = 20.dp, tint = PantopusColors.primary600)
        Column(Modifier.weight(1f)) {
            Text("Insights", color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            Text(line, color = PantopusColors.appTextSecondary, fontSize = 13.sp, lineHeight = 18.sp)
        }
        PantopusIconImage(PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextSecondary)
    }
}

internal fun Modifier.insightSurface(): Modifier =
    clip(CARD_SHAPE).background(PantopusColors.appSurface).border(1.dp, PantopusColors.appBorder, CARD_SHAPE)

private fun insightIcon(name: String?): PantopusIcon? =
    when (name) {
        "idea" -> PantopusIcon.Lightbulb
        "lock" -> PantopusIcon.Lock
        "clock" -> PantopusIcon.Clock
        else -> null
    }

private const val SKIP = "came_skip"
private const val OTHER = "came_other"
