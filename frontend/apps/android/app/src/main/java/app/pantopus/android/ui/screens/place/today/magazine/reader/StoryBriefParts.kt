@file:Suppress("MagicNumber", "TooManyFunctions")

package app.pantopus.android.ui.screens.place.today.magazine.reader

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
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
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.aroundyou.StoryActionItemDto
import app.pantopus.android.data.api.models.aroundyou.StoryBriefSectionDto
import app.pantopus.android.data.api.models.aroundyou.StoryKeyFactDto
import app.pantopus.android.data.api.models.aroundyou.StoryTimelineEntryDto
import app.pantopus.android.ui.screens.place.today.magazine.actionWhen
import app.pantopus.android.ui.screens.place.today.magazine.addToCalendar
import app.pantopus.android.ui.screens.place.today.magazine.instantOfOrNull
import app.pantopus.android.ui.screens.place.today.magazine.openOutside
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import app.pantopus.android.ui.theme.rememberReduceMotion
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

/*
 * The Pantopus Brief's parts in the Story Reader (`CONTRACT.md` §4): the box shown while the brief is being written,
 * In 15 Seconds, Key Facts, the Living Timeline, the body sections with their citations, and the action card.
 */

/** A small spaced capital label ("IN 15 SECONDS", "UPCOMING ACTION"). */
@Composable
internal fun ReaderEyebrow(
    text: String,
    color: Color,
    modifier: Modifier = Modifier,
) {
    Text(
        text = text.uppercase(Locale.getDefault()),
        fontSize = 12.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = 0.12.em,
        color = color,
        modifier = modifier.semantics { heading() },
    )
}

/** A rounded line that breathes while something loads (still, under Remove animations). */
@Composable
internal fun ReaderLoadingLine(
    width: Dp,
    height: Dp = 12.dp,
    modifier: Modifier = Modifier,
) {
    val colors = paper
    val still = rememberReduceMotion()
    val alpha =
        if (still) {
            0.8f
        } else {
            val transition = rememberInfiniteTransition(label = "readerLoading")
            transition.animateFloat(
                initialValue = 0.45f,
                targetValue = 1f,
                animationSpec = infiniteRepeatable(tween(900, easing = LinearEasing), RepeatMode.Reverse),
                label = "readerLoadingAlpha",
            ).value
        }
    Box(
        modifier
            .width(width)
            .height(height)
            .alpha(alpha)
            .clip(RoundedCornerShape(Radii.sm))
            .background(colors.border),
    )
}

/** Lines of loading text, each a share of the width. */
@Composable
internal fun ReaderLoadingLines(
    shares: List<Float>,
    modifier: Modifier = Modifier,
) {
    BoxWithConstraints(modifier = modifier.fillMaxWidth()) {
        val full = maxWidth
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            shares.forEach { share -> ReaderLoadingLine(width = full * share) }
        }
    }
}

/**
 * The brief is being written: "Compiling Pantopus Brief from N local sources…" over breathing lines; the sources list
 * below and open already. [slow]: the waits ran out, so it offers Try again.
 */
@Composable
internal fun PendingBriefBox(
    sourceCount: Int,
    slow: Boolean,
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = paper
    val shape = RoundedCornerShape(Radii.xl)
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(colors.briefBox)
                .border(1.dp, colors.briefBorder, shape)
                .padding(Spacing.s5)
                .testTag("storyBriefPending"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        val words =
            when {
                sourceCount == 1 -> "Compiling Pantopus Brief from 1 local source…"
                sourceCount > 1 -> "Compiling Pantopus Brief from $sourceCount local sources…"
                else -> "Compiling Pantopus Brief from local sources…"
            }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            PulsingDot(colors.primary)
            Text(
                text = words,
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                color = colors.primary,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            )
        }
        ReaderLoadingLines(listOf(0.92f, 0.86f, 0.74f, 0.55f))
        if (slow) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                Text(
                    text = "Still working on it. The sources are below.",
                    fontSize = 14.sp,
                    color = colors.inkSecondary,
                    modifier = Modifier.weight(1f),
                )
                ReaderTextButton(text = "Try again", testTag = "storyBriefRetry", onClick = onRetry)
            }
        }
    }
}

@Composable
private fun PulsingDot(color: Color) {
    val still = rememberReduceMotion()
    val alpha =
        if (still) {
            1f
        } else {
            rememberInfiniteTransition(label = "pendingDot").animateFloat(
                initialValue = 0.35f,
                targetValue = 1f,
                animationSpec = infiniteRepeatable(tween(700), RepeatMode.Reverse),
                label = "pendingDotAlpha",
            ).value
        }
    Box(Modifier.size(9.dp).alpha(alpha).clip(CircleShape).background(color))
}

/** A plain note in the brief's place ("This brief isn't ready. The original reporting is below."). */
@Composable
internal fun ReaderNote(
    text: String,
    modifier: Modifier = Modifier,
    testTag: String = "storyReaderMessage",
    action: (@Composable () -> Unit)? = null,
) {
    val colors = paper
    val shape = RoundedCornerShape(Radii.xl)
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(colors.surfaceSunken)
                .border(1.dp, colors.borderSubtle, shape)
                .padding(Spacing.s5)
                .testTag(testTag),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text(text = text, fontSize = 15.sp, lineHeight = 22.sp, color = colors.inkStrong)
        action?.invoke()
    }
}

/** A text button in the reader's primary colour, with a 48 dp touch target. */
@Composable
internal fun ReaderTextButton(
    text: String,
    testTag: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = paper
    Box(
        modifier =
            modifier
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(Radii.md))
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = Spacing.s2)
                .testTag(testTag),
        contentAlignment = Alignment.Center,
    ) {
        Text(text = text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.primary)
    }
}

/** In 15 Seconds: the brief's three quick lines. */
@Composable
internal fun InFifteenSeconds(
    lines: List<String>,
    outlets: Map<Int, String>,
    onCite: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = paper
    val type = LocalReaderType.current
    val shape = RoundedCornerShape(Radii.xl)
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(colors.briefBox)
                .border(1.dp, colors.briefBorder, shape)
                .padding(horizontal = Spacing.s5, vertical = Spacing.s4)
                .testTag("storyInFifteen"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        ReaderEyebrow("In 15 seconds", colors.primary)
        lines.filter { it.isNotBlank() }.forEach { line ->
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                Box(
                    modifier =
                        Modifier
                            .padding(top = (type.bodySp * 0.62f).dp)
                            .size(6.dp)
                            .clip(CircleShape)
                            .background(colors.primary),
                )
                CitedText(
                    text = line,
                    style = type.quick,
                    color = colors.inkStrong,
                    outlets = outlets,
                    onCite = onCite,
                    modifier = Modifier.weight(1f),
                )
            }
        }
    }
}

/** Key Facts: label over value, two to a row on a phone, four on a wide pane. */
@Composable
internal fun KeyFactsGrid(
    facts: List<StoryKeyFactDto>,
    columns: Int,
    modifier: Modifier = Modifier,
) {
    val colors = paper
    Column(
        modifier = modifier.fillMaxWidth().testTag("storyKeyFacts"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        facts.filter { it.label.isNotBlank() || it.value.isNotBlank() }.chunked(columns).forEach { row ->
            Row(
                modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Min),
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                row.forEach { fact ->
                    Column(
                        modifier =
                            Modifier
                                .weight(1f)
                                .fillMaxHeight()
                                .clip(RoundedCornerShape(Radii.lg))
                                .background(colors.surface)
                                .border(1.dp, colors.border, RoundedCornerShape(Radii.lg))
                                .padding(horizontal = Spacing.s3, vertical = Spacing.s3)
                                .semantics(mergeDescendants = true) { },
                        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
                    ) {
                        Text(
                            text = fact.label.uppercase(Locale.getDefault()),
                            fontSize = 11.sp,
                            lineHeight = 14.sp,
                            fontWeight = FontWeight.SemiBold,
                            letterSpacing = 0.08.em,
                            color = colors.inkMuted,
                        )
                        Text(text = fact.value, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold, color = colors.ink)
                    }
                }
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

/** "Nov 18", "Mon, Dec 1", "Yesterday, 6:40 AM" or "Today, 8:15 AM": when a timeline step happened. */
internal fun timelineWhen(
    iso: String?,
    nowMs: Long,
    zone: ZoneId = ZoneId.systemDefault(),
): String? {
    val then = instantOfOrNull(iso)?.atZone(zone) ?: return null
    val today = Instant.ofEpochMilli(nowMs).atZone(zone).toLocalDate()
    val time = then.format(DateTimeFormatter.ofPattern("h:mm a", Locale.getDefault()))
    return when (ChronoUnit.DAYS.between(then.toLocalDate(), today)) {
        0L -> "Today, $time"
        1L -> "Yesterday, $time"
        in 2L..6L -> then.format(DateTimeFormatter.ofPattern("EEE, MMM d", Locale.getDefault()))
        else -> then.format(DateTimeFormatter.ofPattern("MMM d", Locale.getDefault()))
    }
}

/** The Living Timeline: how the story moved, oldest first, the latest step in the primary colour; it folds away. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun LivingTimeline(
    storyId: String,
    entries: List<StoryTimelineEntryDto>,
    nowMs: Long,
    outlets: Map<Int, String>,
    onCite: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = paper
    var open by rememberSaveable(storyId) { mutableStateOf(true) }
    val shape = RoundedCornerShape(Radii.xl)
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(colors.surface)
                .border(1.dp, colors.border, shape)
                .padding(start = Spacing.s4, end = Spacing.s2, top = Spacing.s1, bottom = if (open) Spacing.s4 else Spacing.s1)
                .testTag("storyTimeline"),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(8.dp).clip(CircleShape).background(colors.primary))
            Spacer(Modifier.width(Spacing.s2))
            ReaderEyebrow(
                text = "Living timeline · ${entries.size} updates",
                color = colors.ink,
                modifier = Modifier.weight(1f),
            )
            ReaderTextButton(
                text = if (open) "Hide" else "Show",
                testTag = "storyTimelineToggle",
                onClick = { open = !open },
            )
        }
        if (open) {
            entries.forEachIndexed { index, entry ->
                val latest = index == entries.lastIndex
                Row(modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
                    Column(
                        modifier = Modifier.width(Spacing.s4).fillMaxHeight(),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Box(
                            Modifier
                                .padding(top = 6.dp)
                                .size(8.dp)
                                .clip(CircleShape)
                                .background(if (latest) colors.primary else colors.border),
                        )
                        if (!latest) {
                            Box(Modifier.width(2.dp).weight(1f).background(colors.borderSubtle))
                        }
                    }
                    Column(
                        modifier = Modifier.weight(1f).padding(start = Spacing.s2, end = Spacing.s2, bottom = Spacing.s3),
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        val title = listOfNotNull(timelineWhen(entry.at, nowMs), entry.label.takeIf { it.isNotBlank() }).joinToString(" · ")
                        Text(
                            text = title,
                            fontSize = 14.sp,
                            lineHeight = 19.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = if (latest) colors.primary else colors.inkStrong,
                        )
                        if (entry.summary.isNotBlank()) {
                            Text(text = entry.summary, fontSize = 14.sp, lineHeight = 20.sp, color = colors.inkSecondary)
                        }
                        val cited = entry.citationIndexes.filter { it in outlets }
                        if (cited.isNotEmpty()) {
                            FlowRow(
                                modifier = Modifier.padding(top = 2.dp),
                                horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
                                verticalArrangement = Arrangement.spacedBy(Spacing.s1),
                            ) {
                                cited.forEach { index ->
                                    StandaloneCitationChip(index = index, outlet = outlets[index].orEmpty(), onCite = onCite)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

/** One body section: its serif heading and its cited paragraphs. */
@Composable
internal fun BriefSection(
    section: StoryBriefSectionDto,
    outlets: Map<Int, String>,
    onCite: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = paper
    val type = LocalReaderType.current
    Column(modifier = modifier.fillMaxWidth().testTag("storyBody"), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        section.heading?.takeIf { it.isNotBlank() }?.let { heading ->
            Text(
                text = heading,
                style = type.sectionHeading,
                color = colors.ink,
                modifier = Modifier.padding(top = Spacing.s2).semantics { heading() },
            )
        }
        section.paragraphs.filter { it.isNotBlank() }.forEach { paragraph ->
            CitedText(text = paragraph, style = type.body, color = colors.inkStrong, outlets = outlets, onCite = onCite)
        }
    }
}

/**
 * Something to do about the story: "UPCOMING ACTION", its title, when and where, "Add to Calendar" (the calendar app,
 * [onNoCalendar] when there is none) and "Official site ↗".
 */
@Composable
internal fun ActionCard(
    item: StoryActionItemDto,
    onNoCalendar: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = paper
    val context = LocalContext.current
    val shape = RoundedCornerShape(Radii.xl)
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(colors.emeraldTint)
                .border(1.dp, colors.emerald.copy(alpha = 0.28f), shape)
                .padding(Spacing.s5)
                .testTag("storyActionCard"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        ReaderEyebrow(
            text =
                when (item.kind) {
                    "hearing" -> "Public hearing"
                    "deadline" -> "Deadline"
                    "closure" -> "Closure"
                    else -> "Upcoming action"
                },
            color = colors.emerald,
        )
        if (item.title.isNotBlank()) {
            Text(text = item.title, fontSize = 17.sp, lineHeight = 23.sp, fontWeight = FontWeight.Bold, color = colors.ink)
        }
        val line = listOfNotNull(actionWhen(item), item.placeLabel?.takeIf { it.isNotBlank() }).joinToString(" · ")
        if (line.isNotBlank()) Text(text = line, fontSize = 14.sp, lineHeight = 20.sp, color = colors.inkSecondary)
        item.detail?.takeIf { it.isNotBlank() }?.let {
            Text(text = it, fontSize = 14.sp, lineHeight = 20.sp, color = colors.inkSecondary)
        }
        Row(
            modifier = Modifier.padding(top = Spacing.s2),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (instantOfOrNull(item.startsAt) != null) {
                Row(
                    modifier =
                        Modifier
                            .heightIn(min = 44.dp)
                            .clip(RoundedCornerShape(Radii.lg))
                            .background(colors.actionFill)
                            .clickable(role = Role.Button, onClickLabel = "Add to calendar: ${item.title}") {
                                if (!addToCalendar(context, item)) onNoCalendar()
                            }
                            .padding(horizontal = Spacing.s4, vertical = 10.dp)
                            .testTag("storyAddToCalendar"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                ) {
                    PantopusIconImage(icon = PantopusIcon.CalendarPlus, contentDescription = null, size = 18.dp, tint = colors.onAction)
                    Text(text = "Add to Calendar", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.onAction)
                }
            }
            item.url?.takeIf { it.startsWith("http") }?.let { url ->
                Row(
                    modifier =
                        Modifier
                            .heightIn(min = 44.dp)
                            .clip(RoundedCornerShape(Radii.lg))
                            .background(colors.surface)
                            .border(1.dp, colors.border, RoundedCornerShape(Radii.lg))
                            .clickable(role = Role.Button, onClickLabel = "Open the official site") { openOutside(context, url) }
                            .padding(horizontal = Spacing.s4, vertical = 10.dp)
                            .testTag("storyOfficialSite"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(text = "Official site", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = colors.ink)
                    PantopusIconImage(icon = PantopusIcon.ArrowUpRight, contentDescription = null, size = 16.dp, tint = colors.ink)
                }
            }
        }
    }
}

/** The page before the story arrives, when no card is known yet: the hero, headline and body as breathing shapes. */
@Composable
internal fun ReaderSkeleton(modifier: Modifier = Modifier) {
    val colors = paper
    Column(modifier = modifier.fillMaxWidth().testTag("storyReader.loading"), verticalArrangement = Arrangement.spacedBy(Spacing.s4)) {
        Box(
            Modifier
                .fillMaxWidth()
                .height(200.dp)
                .clip(RoundedCornerShape(Radii.xl))
                .background(colors.surfaceSunken),
        )
        ReaderLoadingLines(listOf(0.35f))
        ReaderLoadingLines(listOf(0.95f, 0.85f, 0.6f))
        ReaderLoadingLines(listOf(0.9f, 0.92f, 0.88f, 0.7f, 0.94f, 0.5f))
    }
}
