@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.businesses.mode

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.businesses.BusinessNeedDto
import app.pantopus.android.data.api.models.businesses.BusinessNeedsYouDto
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.time.Duration
import java.time.OffsetDateTime

private const val FIRST_NEEDS = 5

/** Two rows side by side where each has a phone's width, and not at the largest text sizes. */
private val TWO_NEEDS_FROM = 640.dp
private const val LARGE_TEXT = 1.5f

/**
 * The top of Business Mode's Home: what needs this member at the business, or, while the list can't be read, [counted], the
 * lines that count what waits. Their place is held during the first read, so the buttons below don't slide away.
 */
@Composable
internal fun BusinessNeedsYou(
    businessId: String,
    needs: BusinessNeeds,
    counted: List<BusinessWaitingLine>,
    onRetry: () -> Unit,
) {
    needs.list?.takeIf { it.items.isNotEmpty() || it.unread.isNotEmpty() }?.let { NeedsYouList(businessId, it, needs.reading, onRetry) }
    if (needs.failed) {
        NeedsYouNotice(listOf("We couldn’t check what needs you just now."), needs.reading, "businessHome.needsYou.failed", onRetry)
    }
    when {
        needs.missing -> counted.forEach { WaitingRow(it) }
        needs.firstRead ->
            counted.forEach { line ->
                Shimmer(
                    width = 320.dp,
                    height = 56.dp,
                    cornerRadius = Radii.lg,
                    modifier = Modifier.fillMaxWidth().clearAndSetSemantics {}.testTag("${line.tag}.reading"),
                )
            }
    }
}

/**
 * In the server's order and words: what, whose turn, until when, and a tap that opens exactly that (web: NeedsYouList.tsx;
 * iOS: BusinessNeedsYouList.swift). Five rows first. What couldn't be read has a line of its own.
 */
@Composable
private fun NeedsYouList(
    businessId: String,
    list: BusinessNeedsYouDto,
    reading: Boolean,
    onRetry: () -> Unit,
) {
    var showsAll by rememberSaveable(businessId) { mutableStateOf(false) }
    val shown = if (showsAll) list.items else list.items.take(FIRST_NEEDS)
    Column(modifier = Modifier.fillMaxWidth().testTag("businessHome.needsYou"), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Text(
            "What needs you",
            color = PantopusColors.appText,
            fontSize = 16.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.semantics { heading() },
        )
        BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
            val across = if (maxWidth >= TWO_NEEDS_FROM && LocalDensity.current.fontScale < LARGE_TEXT && shown.size > 1) 2 else 1
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                shown.chunked(across).forEach { row ->
                    // Two beside each other are equally high.
                    Row(
                        modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Max),
                        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                    ) {
                        row.forEach { NeedRow(businessId, it, list.asOf, Modifier.weight(1f).fillMaxHeight()) }
                        if (row.size < across) Spacer(Modifier.weight(1f))
                    }
                }
            }
        }
        val more = list.items.size - shown.size
        if (more > 0) TextButtonLine("Show $more more", "businessHome.needsYou.more") { showsAll = true }
        if (list.unread.isNotEmpty()) NeedsYouNotice(list.unread.map { it.line }, reading, "businessHome.needsYou.unread", onRetry)
    }
}

/** What can't wait: a new order, something late, or a deadline within the hour. */
private fun isUrgent(
    need: BusinessNeedDto,
    asOf: String,
): Boolean {
    if (need.turn != YOU) return false
    if (need.late || need.type == "order") return true
    val end = need.deadline?.let(::timeOf)
    val now = timeOf(asOf)
    return end != null && now != null && Duration.between(now, end) < Duration.ofHours(1)
}

private const val YOU = "you"

private fun timeOf(text: String): OffsetDateTime? = runCatching { OffsetDateTime.parse(text) }.getOrNull()

private class NeedColors(val ground: Color, val edge: Color, val dot: Color, val ink: Color)

private fun colorsOf(
    need: BusinessNeedDto,
    asOf: String,
): NeedColors =
    when {
        isUrgent(need, asOf) -> NeedColors(PantopusColors.errorBg, PantopusColors.error, PantopusColors.error, PantopusColors.error)
        need.turn == YOU ->
            NeedColors(PantopusColors.warningBg, PantopusColors.warningLight, PantopusColors.star, PantopusColors.warningStrong)
        else ->
            NeedColors(PantopusColors.appSurface, PantopusColors.appBorder, PantopusColors.appTextMuted, PantopusColors.appTextSecondary)
    }

/** One thing. One this version has no screen for is there to read, without the arrow. */
@Composable
private fun NeedRow(
    businessId: String,
    need: BusinessNeedDto,
    asOf: String,
    modifier: Modifier,
) {
    val colors = colorsOf(need, asOf)
    val link = need.link?.takeIf { DeepLinkRouter.opensBeyondHome(it, businessId) }
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier =
            modifier
                .clip(shape)
                .background(colors.ground)
                .border(1.dp, colors.edge, shape)
                .then(
                    if (link != null) {
                        Modifier.clickable(role = Role.Button) { DeepLinkRouter.handle(link) }
                    } else {
                        Modifier.semantics(mergeDescendants = true) {}
                    },
                ).heightIn(min = 56.dp)
                .padding(horizontal = Spacing.s3, vertical = 10.dp)
                .testTag("businessHome.need.${need.id}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Box(modifier = Modifier.size(8.dp).clip(CircleShape).background(colors.dot))
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(need.title, color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.Bold)
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(need.turnText) }
                    need.line?.let { append(" · $it") }
                },
                color = PantopusColors.appText,
                fontSize = 13.5.sp,
            )
        }
        if (link != null) PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = colors.ink)
    }
}

/** What couldn't be read, with "Try again". */
@Composable
private fun NeedsYouNotice(
    lines: List<String>,
    reading: Boolean,
    tag: String,
    onRetry: () -> Unit,
) {
    Column(modifier = Modifier.fillMaxWidth().testTag(tag)) {
        lines.forEach { Text(it, color = PantopusColors.appTextSecondary, fontSize = 14.sp) }
        TextButtonLine(if (reading) "Checking…" else "Try again", "$tag.retry", enabled = !reading, onClick = onRetry)
    }
}

@Composable
private fun TextButtonLine(
    text: String,
    tag: String,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.sm))
                .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
                .heightIn(min = 48.dp)
                .testTag(tag),
        contentAlignment = Alignment.CenterStart,
    ) {
        Text(
            text,
            color = if (enabled) PantopusColors.business else PantopusColors.appTextSecondary,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
        )
    }
}
