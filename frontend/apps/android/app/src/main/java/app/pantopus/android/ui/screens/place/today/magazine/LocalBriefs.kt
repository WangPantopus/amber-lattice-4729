package app.pantopus.android.ui.screens.place.today.magazine

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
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
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.aroundyou.AroundYouMagazineDto
import app.pantopus.android.data.api.models.aroundyou.LocalBriefDto
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.util.Locale

/*
 * "Top local briefs around you" (`CONTRACT.md` §3.5): the 1–2 best local stories, on Today's At home (from the shown
 * place's own edition, [localBriefsOf]) and in the Morning and Evening Briefing (the briefing's `local_briefs`). Each row
 * opens the Story Reader (`/app/today/around/<id>`). Muted topics never reach the list. Twins: web `LocalBriefs.tsx`,
 * iOS's briefing rows.
 */

/** The link a brief opens: the server's, or the reader's path for its story. */
val LocalBriefDto.readerLink: String get() = link?.takeIf { it.isNotBlank() } ?: "/app/today/around/$storyId"

/**
 * At home's "Top local briefs around you" from the shown place's own edition (coordinator's parity decision, 2026-12-03,
 * as iOS): its lead and its top row, never a muted topic ([pendingMuted]: those muted a moment ago, before the server's
 * next read says so). A saved place or an area shows its own top two, not the hub's. The Morning and Evening Briefing
 * rows keep the briefing's own `local_briefs`. A story Today's long brief already lists ([leaveOut]) isn't listed again.
 */
fun localBriefsOf(
    magazine: AroundYouMagazineDto,
    pendingMuted: Set<String>?,
    leaveOut: Set<String> = emptySet(),
): List<LocalBriefDto> {
    val muted = pendingMuted ?: magazine.mutedTopics.toSet()
    return (listOfNotNull(magazine.lead) + magazine.stories)
        .filter { it.topic !in muted && it.headline.isNotBlank() && it.id !in leaveOut }
        .distinctBy { it.id }
        .take(TOP_LOCAL_BRIEFS)
        .map { story ->
            LocalBriefDto(
                storyId = story.id,
                postId = story.postId ?: story.post?.id,
                headline = story.headline,
                topicLabel = story.topicLabel,
                sourceCount = story.sourceCount,
                link = "/app/today/around/${story.id}",
                thumbnail = story.picture,
                topic = story.topic,
            )
        }
}

/** At home shows this many local briefs. */
private const val TOP_LOCAL_BRIEFS = 2

/** A brief row's picture tile, at its leading edge. */
private val BRIEF_PICTURE = 56.dp

/** The card on Today's At home: a heading, the note about mutes, and the rows. Nothing when there are no briefs. */
@Composable
fun TodayLocalBriefsCard(
    briefs: List<LocalBriefDto>,
    onOpen: (LocalBriefDto) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (briefs.isEmpty()) return
    val shape = RoundedCornerShape(Radii.xl2)
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(Spacing.s4)
                .testTag("todayLocalBriefs"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        LocalBriefsHeading()
        LocalBriefRows(briefs, onOpen)
    }
}

/** "TOP LOCAL BRIEFS AROUND YOU", with "Leaves out your muted topics" under it. */
@Composable
fun LocalBriefsHeading(modifier: Modifier = Modifier) {
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(
            "Top local briefs around you".uppercase(Locale.getDefault()),
            style = PantopusTextStyle.overline,
            color = PantopusColors.appTextSecondary,
            modifier = Modifier.semantics { heading() },
        )
        Text("Leaves out your muted topics", style = PantopusTextStyle.caption, color = PantopusColors.appTextMuted)
    }
}

/** The rows: the story's picture when it has one (CONTRACT §7b), "Politics & gov · 3 sources", the serif headline, and Open. */
@Composable
fun LocalBriefRows(
    briefs: List<LocalBriefDto>,
    onOpen: (LocalBriefDto) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        briefs.forEach { brief ->
            val meta =
                listOfNotNull(
                    brief.topicLabel.takeIf { it.isNotBlank() },
                    brief.sourceCount.takeIf { it > 0 }?.let { if (it == 1) "1 source" else "$it sources" },
                ).joinToString(" · ")
            val shape = RoundedCornerShape(Radii.lg)
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 56.dp)
                        .clip(shape)
                        .border(1.dp, PantopusColors.appBorder, shape)
                        .clickable(role = Role.Button, onClickLabel = "Open the brief") { onOpen(brief) }
                        .padding(horizontal = Spacing.s3, vertical = Spacing.s3)
                        .testTag("todayLocalBrief_${brief.storyId}")
                        .semantics(mergeDescendants = true) {},
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
            ) {
                brief.thumbnail.shown?.let { picture ->
                    PictureTile(picture, BRIEF_PICTURE, tag = "todayLocalBriefThumb_${brief.storyId}") {
                        GlyphTile(icon = topicIcon(brief.topic), word = brief.topicLabel.substringBefore(' '), size = BRIEF_PICTURE)
                    }
                }
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    if (meta.isNotEmpty()) {
                        Text(meta, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.primary600, maxLines = 1)
                    }
                    Text(
                        brief.headline,
                        fontFamily = EditorialSerif,
                        fontSize = 16.sp,
                        lineHeight = 21.sp,
                        fontWeight = FontWeight.Medium,
                        color = PantopusColors.appText,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("Open", fontSize = 14.sp, fontWeight = FontWeight.Bold, color = PantopusColors.primary600)
                    PantopusIconImage(
                        icon = PantopusIcon.ChevronRight,
                        contentDescription = null,
                        size = 16.dp,
                        tint = PantopusColors.primary600,
                    )
                }
            }
        }
    }
}
