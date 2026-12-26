@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.businesses.insights

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** One Insights section: a bordered card with an uppercase heading and the window its numbers cover. */
@Composable
internal fun InsightsCard(
    title: String,
    window: String?,
    tag: String,
    modifier: Modifier = Modifier,
    icon: PantopusIcon? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val palette = insightsPalette
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .border(1.dp, palette.border, RoundedCornerShape(Radii.lg))
                .background(palette.surface)
                .padding(horizontal = 14.dp, vertical = Spacing.s3)
                .testTag(tag),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            icon?.let { PantopusIconImage(icon = it, contentDescription = null, size = 14.dp, strokeWidth = 2.2f, tint = palette.accent) }
            Text(
                text = title.uppercase(),
                color = palette.textSecondary,
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 0.6.sp,
                modifier = Modifier.weight(1f, fill = false).semantics { heading() },
            )
            if (window != null) {
                Text(text = "· $window", color = palette.textSecondary, fontSize = 11.sp)
            }
        }
        content()
    }
}

/** A trend against the previous window: green up, red down, grey level. Null draws nothing (rule 4). */
@Composable
internal fun TrendPill(
    trend: InsightsTrend?,
    period: InsightsPeriod,
    modifier: Modifier = Modifier,
) {
    if (trend == null) return
    val palette = insightsPalette
    val color =
        when (trend.direction) {
            TrendDirection.Up -> palette.up
            TrendDirection.Down -> palette.down
            TrendDirection.Flat -> palette.textSecondary
        }
    val icon =
        when (trend.direction) {
            TrendDirection.Up -> PantopusIcon.ArrowUp
            TrendDirection.Down -> PantopusIcon.ArrowDown
            TrendDirection.Flat -> null
        }
    Row(
        modifier =
            modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(color.copy(alpha = 0.12f))
                .padding(horizontal = 6.dp, vertical = 2.dp)
                .clearAndSetSemantics { contentDescription = trend.spoken(period) },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        icon?.let { PantopusIconImage(icon = it, contentDescription = null, size = 10.dp, strokeWidth = 3f, tint = color) }
        Text(text = trend.text, color = color, fontSize = 11.sp, fontWeight = FontWeight.Bold)
    }
}

/** A label on the left and its value on the right; [value] null leaves the row out. */
@Composable
internal fun StatLine(
    label: String,
    value: String?,
    modifier: Modifier = Modifier,
    strong: Boolean = false,
    trailing: @Composable (() -> Unit)? = null,
) {
    if (value == null) return
    val palette = insightsPalette
    Row(
        modifier = modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(text = label, color = palette.textStrong, fontSize = 14.sp, modifier = Modifier.weight(1f))
        trailing?.invoke()
        Text(
            text = value,
            color = palette.text,
            fontSize = if (strong) 16.sp else 14.sp,
            fontWeight = if (strong) FontWeight.Bold else FontWeight.SemiBold,
        )
    }
}

/** A line of plain words in the section's secondary color. */
@Composable
internal fun InsightsNote(
    text: String,
    modifier: Modifier = Modifier,
) {
    Text(text = text, color = insightsPalette.textSecondary, fontSize = 12.5.sp, lineHeight = 17.sp, modifier = modifier)
}

/** A section the server answered as null (it failed or took too long): a quiet line, never a crash or a zero. */
@Composable
internal fun QuietUnavailable(
    what: String,
    tag: String,
) {
    InsightsNote(text = "$what didn't load this time. Pull down to try again.", modifier = Modifier.testTag(tag))
}

/** A small rounded count chip ("Directions 22"). */
@Composable
internal fun CountChip(
    label: String,
    count: String,
    modifier: Modifier = Modifier,
) {
    val palette = insightsPalette
    Row(
        modifier =
            modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(palette.accentBg)
                .padding(horizontal = 10.dp, vertical = 5.dp)
                .semantics(mergeDescendants = true) { contentDescription = "$label: $count" },
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text = label, color = palette.textStrong, fontSize = 13.sp)
        Text(text = count, color = palette.accent, fontSize = 13.sp, fontWeight = FontWeight.Bold)
    }
}

/** A business-violet action: filled for the main one, outlined otherwise. */
@Composable
internal fun InsightsButton(
    title: String,
    onClick: () -> Unit,
    tag: String,
    modifier: Modifier = Modifier,
    filled: Boolean = false,
    icon: PantopusIcon? = null,
) {
    val palette = insightsPalette
    val shape = RoundedCornerShape(Radii.lg)
    val base = modifier.heightIn(min = 44.dp).clip(shape)
    val styled = if (filled) base.background(palette.accent) else base.background(palette.surface).border(1.dp, palette.accent, shape)
    val tint = if (filled) palette.onAccent else palette.accent
    Row(
        modifier = styled.clickable(role = Role.Button, onClick = onClick).padding(horizontal = 14.dp, vertical = 10.dp).testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
    ) {
        icon?.let { PantopusIconImage(icon = it, contentDescription = null, size = 16.dp, tint = tint) }
        Text(text = title, color = tint, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
    }
}

/** An inline link-style action ("View 4 nearby asks →"). */
@Composable
internal fun InsightsLink(
    title: String,
    onClick: () -> Unit,
    tag: String,
    modifier: Modifier = Modifier,
) {
    val palette = insightsPalette
    Row(
        modifier =
            modifier
                .heightIn(min = 44.dp)
                .clip(RoundedCornerShape(Radii.md))
                .clickable(role = Role.Button, onClick = onClick)
                .padding(vertical = Spacing.s2)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Text(text = title, color = palette.accent, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 14.dp, tint = palette.accent)
    }
}
