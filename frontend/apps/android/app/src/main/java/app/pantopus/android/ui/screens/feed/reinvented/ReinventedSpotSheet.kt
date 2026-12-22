@file:Suppress("MagicNumber")
@file:OptIn(androidx.compose.ui.ExperimentalComposeUiApi::class)

package app.pantopus.android.ui.screens.feed.reinvented

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.reinvented.shownConvergence
import app.pantopus.android.data.api.models.reinvented.shownPinboard
import app.pantopus.android.data.api.models.reinvented.shownRetake
import app.pantopus.android.ui.screens.feed.pulse.PulsePostKind
import app.pantopus.android.ui.screens.moments.components.MomentFace
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage

/**
 * True when an inseparable stack at one spot holds at least one non-live-Moment item (a Post, a Plan, or an ended/special
 * kept Moment) so opening a picker sheet lets the person reach every item instead of hiding Posts behind the lead pin.
 */
internal fun List<ReinventedMapItem>.needsSpotSheet(): Boolean {
    if (size < 2) return false
    return any { !it.isPlayableMoment() }
}

private fun ReinventedMapItem.isPlayableMoment(): Boolean =
    when (this) {
        is ReinventedMapItem.Ring -> ring.moments.isNotEmpty()
        is ReinventedMapItem.Kept ->
            !kept.moment.endedNow() &&
                kept.moment.shownRetake == null &&
                kept.moment.shownConvergence == null &&
                kept.moment.shownPinboard == null
        is ReinventedMapItem.Mark, is ReinventedMapItem.Ticket -> false
    }

/** Deduplicated playable Moment count and run count matching [ReinventedWatch.group]. */
private fun List<ReinventedMapItem>.playableMomentSummary(): Triple<Int, Int, List<ReinventedMapItem>> {
    val playable = filter { it.isPlayableMoment() }
    val seenIds = mutableSetOf<String>()
    var distinctRuns = 0
    for (item in playable) {
        val added =
            when (item) {
                is ReinventedMapItem.Ring -> item.ring.moments.count { seenIds.add(it.id) }
                is ReinventedMapItem.Kept -> if (seenIds.add(item.kept.moment.id)) 1 else 0
                is ReinventedMapItem.Mark, is ReinventedMapItem.Ticket -> 0
            }
        if (added > 0) distinctRuns += 1
    }
    return Triple(distinctRuns, seenIds.size, playable)
}

/**
 * "N at this spot": shown when tapping a co-located stack on the map (such as multiple Posts sharing an approximate
 * area cell or a Moment stacked with Posts) that cannot split by zooming further.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ReinventedSpotSheet(
    items: List<ReinventedMapItem>,
    onSelect: (ReinventedMapItem) -> Unit,
    onWatchMoments: (List<ReinventedMapItem>) -> Unit,
    onDismiss: () -> Unit,
) {
    val (distinctRuns, momentCount, playableMoments) = items.playableMomentSummary()
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appSurface,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .navigationBarsPadding()
                    .padding(bottom = Spacing.s4)
                    .semantics { testTagsAsResourceId = true }
                    .testTag("reinventedPulse.spotSheet"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            Text(
                text = "${items.size} at this spot",
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                modifier = Modifier.padding(horizontal = Spacing.s5),
            )
            if (distinctRuns >= 2) {
                WatchAllRow(count = momentCount) {
                    onDismiss()
                    onWatchMoments(playableMoments)
                }
            }
            items.forEach { item ->
                SpotItemRow(item = item) {
                    onDismiss()
                    onSelect(item)
                }
            }
        }
    }
}

@Composable
private fun WatchAllRow(
    count: Int,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s5, vertical = Spacing.s1)
                .clip(RoundedCornerShape(12.dp))
                .background(PantopusColors.primary100)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3)
                .testTag("reinventedPulse.spotSheet.watchAll"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(icon = PantopusIcon.Play, contentDescription = null, size = 16.dp, tint = PantopusColors.primary600)
        Text(
            text = "Watch all $count Moments",
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.primary600,
        )
    }
}

@Composable
private fun SpotItemRow(
    item: ReinventedMapItem,
    onClick: () -> Unit,
) {
    val summary = item.spotSummary()
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = Spacing.s5, vertical = Spacing.s2)
                .testTag("reinventedPulse.spotSheet.row.${item.id}")
                .clearAndSetSemantics {
                    contentDescription = "${summary.badge}, ${summary.title}, ${summary.subtitle}"
                    role = Role.Button
                },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        SpotThumb(item = item, thumbUrl = summary.thumbUrl)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                SpotBadge(label = summary.badge, alert = item.headsUp)
                Text(
                    text = summary.title,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            if (summary.subtitle.isNotBlank()) {
                Text(
                    text = summary.subtitle,
                    fontSize = 13.sp,
                    color = PantopusColors.appTextSecondary,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextSecondary)
    }
}

@Composable
private fun SpotThumb(
    item: ReinventedMapItem,
    thumbUrl: String?,
) {
    val look = item.look()
    val shape = RoundedCornerShape(10.dp)
    Box(
        modifier =
            Modifier
                .size(48.dp)
                .clip(shape)
                .background(if (item.headsUp) PantopusColors.error.copy(alpha = 0.12f) else PantopusColors.primary100)
                .border(1.dp, PantopusColors.appBorder, shape),
        contentAlignment = Alignment.Center,
    ) {
        when {
            !thumbUrl.isNullOrBlank() ->
                AsyncImage(
                    model = thumbUrl,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.size(48.dp),
                )
            look != null -> MomentFace(author = look.author, size = 40.dp, modifier = Modifier.clip(CircleShape))
            else ->
                PantopusIconImage(
                    icon = PantopusIcon.CalendarCheck,
                    contentDescription = null,
                    size = 20.dp,
                    tint = PantopusColors.primary600,
                )
        }
    }
}

@Composable
private fun SpotBadge(
    label: String,
    alert: Boolean,
) {
    Text(
        text = label,
        fontSize = 11.sp,
        fontWeight = FontWeight.Bold,
        color = if (alert) Color.White else PantopusColors.primary600,
        modifier =
            Modifier
                .clip(RoundedCornerShape(6.dp))
                .background(if (alert) PantopusColors.error else PantopusColors.primary100)
                .padding(horizontal = 6.dp, vertical = 2.dp),
    )
}

private data class SpotSummary(
    val badge: String,
    val title: String,
    val subtitle: String,
    val thumbUrl: String?,
)

private fun ReinventedMapItem.spotSummary(): SpotSummary =
    when (this) {
        is ReinventedMapItem.Ring -> {
            val count = ring.moments.size
            val who = ring.author.name ?: ring.author.firstName ?: "Someone"
            val place = ring.placeLabel?.takeIf { it.isNotBlank() }
            val detail =
                listOfNotNull(if (count > 1) "$count Moments" else "Live Moment", place).joinToString(" · ")
            SpotSummary("Moment", who, detail, look()?.preview?.thumbUrl)
        }
        is ReinventedMapItem.Mark -> {
            val post = mark.post
            val who = post.author?.authorDisplayName ?: post.author?.name ?: post.creator?.name ?: "Neighbor"
            val snippet = listOfNotNull(post.title?.takeIf { it.isNotBlank() }, post.content?.takeIf { it.isNotBlank() }).firstOrNull()
            SpotSummary(
                badge = PulsePostKind.of(post).name,
                title = who,
                subtitle = snippet ?: post.locationName.orEmpty(),
                thumbUrl = look()?.preview?.thumbUrl,
            )
        }
        is ReinventedMapItem.Kept -> {
            val moment = kept.moment
            val who = moment.author.name ?: moment.author.firstName ?: "Someone"
            val snippet = moment.caption?.takeIf { it.isNotBlank() } ?: moment.text?.takeIf { it.isNotBlank() } ?: moment.placeLabel
            SpotSummary("Kept", who, snippet.orEmpty(), look()?.preview?.thumbUrl)
        }
        is ReinventedMapItem.Ticket ->
            SpotSummary("Plan", ticket.title.orEmpty().ifBlank { "Plan" }, ticket.areaLabel.orEmpty(), null)
    }
