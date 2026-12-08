@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.feed.reinvented

import android.graphics.Point
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.feed.FeedPost
import app.pantopus.android.data.api.models.moments.MomentAuthorDto
import app.pantopus.android.data.api.models.moments.MomentDto
import app.pantopus.android.data.api.models.moments.MomentRingPreviewDto
import app.pantopus.android.ui.screens.feed.pulse.PulseIntent
import app.pantopus.android.ui.screens.moments.components.MomentMapPin
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import com.google.android.gms.maps.Projection
import com.google.android.gms.maps.model.LatLng
import java.time.Instant
import kotlin.math.floor

/*
 * PHASE-6 L (the founder, 2026-11-28: "Yes, picture first"): every pin of the new Pulse map shows the small picture of
 * what was posted, with its author's face at the lower left, the way a Moment's ring already does (today's
 * `MomentMapPin`, used as it is). A post that stays and a kept Moment now wear their picture too; words alone wear the
 * card's colour (a Moment) or the face (a post); a picture the reader may not see, or one that fails, leaves the face.
 * Pins whose circles would overlap at this zoom stand as one group, made only when the map rests, wearing its newest
 * unseen picture and the count. Only the groups nearest the map's middle load pictures.
 */

/** What a pin wears: whose face, the small picture the reader may see (null: the face alone), and how new it is. */
internal data class ReinventedPinLook(
    val author: MomentAuthorDto,
    val preview: MomentRingPreviewDto?,
    val unseen: Boolean,
    val at: String?,
)

/** The look of a pin; a plan's ticket keeps its own label. */
internal fun ReinventedMapItem.look(): ReinventedPinLook? =
    when (this) {
        is ReinventedMapItem.Ring ->
            ReinventedPinLook(ring.author, ring.preview?.takeIf { it.canShow }, ring.unseenCount > 0, ring.newestAt)
        is ReinventedMapItem.Mark ->
            ReinventedPinLook(mark.post.pinAuthor(), mark.post.pinPicture(), unseen = false, at = mark.post.createdAt)
        is ReinventedMapItem.Kept ->
            ReinventedPinLook(kept.moment.author, kept.moment.pinPicture(), !kept.moment.seen, kept.moment.createdAt)
        is ReinventedMapItem.Ticket -> null
    }

/** A post's author as its card shows them: a made-up name keeps its own mark and never a profile picture. */
private fun FeedPost.pinAuthor(): MomentAuthorDto {
    val who = author ?: creator
    val name =
        who?.authorDisplayName ?: who?.name ?: listOfNotNull(who?.firstName, who?.lastName).joinToString(" ").ifBlank { null }
    return MomentAuthorDto(
        id = who?.id ?: id,
        name = name,
        firstName = if (isMadeUp) name else who?.firstName ?: name,
        avatarUrl = if (isMadeUp) null else who?.avatarUrl ?: who?.profilePictureUrl,
        madeUpName = isMadeUp,
    )
}

/** A post's first picture (a video's still), as the feed sends it to this reader; null for words alone. */
private fun FeedPost.pinPicture(): MomentRingPreviewDto? {
    val index = mediaUrls.indices.firstOrNull { mediaTypes.getOrNull(it) in PICTURE_TYPES } ?: return null
    val video = mediaTypes.getOrNull(index) == "video"
    val thumb = mediaThumbnails.getOrNull(index)?.takeIf { it.isNotBlank() } ?: mediaUrls[index].takeIf { !video }
    return thumb?.let { MomentRingPreviewDto(momentId = "post-$id", kind = if (video) "video" else "photo", thumbUrl = it) }
}

/** A kept Moment's picture: a photo, a video's still, a text card's colour; null when the reader is not given one. */
private fun MomentDto.pinPicture(): MomentRingPreviewDto? =
    when (kind) {
        "text" -> MomentRingPreviewDto(momentId = id, kind = "text", background = background)
        "video" -> posterUrl?.let { MomentRingPreviewDto(momentId = id, kind = "video", thumbUrl = it) }
        else -> mediaUrl?.let { MomentRingPreviewDto(momentId = id, kind = "photo", thumbUrl = it) }
    }

private val PICTURE_TYPES = setOf("image", "photo", "video")

/** Pins standing as one: [lead] is drawn (spotlighted, then your fresh post, then newest unseen, else newest), [count] says how many. */
internal data class ReinventedPinGroup(
    val lead: ReinventedMapItem,
    /** Members already sorted in display order ([lead] first, then your fresh ones, then unseen, then newest). */
    val members: List<ReinventedMapItem>,
    /** Among the [REINVENTED_PICTURE_PINS] nearest the map's middle: its picture loads; else its face. */
    val picture: Boolean,
) {
    val count: Int get() = members.size

    /** The members in the order the group shows them: already pre-sorted when the group is built. */
    val inOrder: List<ReinventedMapItem> get() = members
}

/** True when [item] is the Moment or Post currently spotlighted right after publishing. */
internal fun ReinventedMapItem.matchesSpotlight(spotlight: String?): Boolean {
    if (spotlight == null) return false
    return when (this) {
        is ReinventedMapItem.Ring -> id == spotlight || ring.id == spotlight || ring.moments.any { it.id == spotlight }
        is ReinventedMapItem.Mark -> id == spotlight || mark.id == spotlight || mark.post.id == spotlight
        is ReinventedMapItem.Kept -> id == spotlight || kept.id == spotlight || kept.moment.id == spotlight
        is ReinventedMapItem.Ticket -> id == spotlight || ticket.id == spotlight
    }
}

/** True when [this] is the viewer's own Moment or Post published within the last 15 minutes. */
internal fun ReinventedMapItem.isFreshOwn(
    viewerId: String?,
    nowMs: Long = System.currentTimeMillis(),
): Boolean {
    val mine =
        when (this) {
            is ReinventedMapItem.Ring -> ring.mine
            is ReinventedMapItem.Mark ->
                mark.post.viewerIsAuthor == true ||
                    (
                        viewerId != null &&
                            (mark.post.userId == viewerId || mark.post.author?.id == viewerId || mark.post.creator?.id == viewerId)
                    )
            is ReinventedMapItem.Kept -> viewerId != null && kept.moment.author.id == viewerId
            is ReinventedMapItem.Ticket -> false
        }
    if (!mine) return false
    val raw = look()?.at ?: return false
    val createdMs = runCatching { Instant.parse(raw).toEpochMilli() }.getOrNull() ?: return false
    return nowMs - createdMs in -FRESH_CLOCK_SKEW_MS..FRESH_OWN_MS
}

private const val FRESH_OWN_MS = 15L * 60L * 1000L
private const val FRESH_CLOCK_SKEW_MS = 60L * 1000L

/** Precomputed rank key per pin so clustering never re-parses timestamps or rebuilds [ReinventedPinLook] inside comparators. */
private class PinRank(
    val spotlight: Boolean,
    val freshOwn: Boolean,
    val unseen: Boolean,
    val at: String,
) : Comparable<PinRank> {
    override fun compareTo(other: PinRank): Int =
        when {
            spotlight != other.spotlight -> if (spotlight) -1 else 1
            freshOwn != other.freshOwn -> if (freshOwn) -1 else 1
            unseen != other.unseen -> if (unseen) -1 else 1
            else -> other.at.compareTo(at)
        }
}

/** Pictures load for at most this many pins, the nearest the map's middle; faces beyond until the map rests nearer. */
internal const val REINVENTED_PICTURE_PINS = 40

/**
 * The pins as they stand at rest: each pin, or the pins whose points lie within [radius] pixels of each other, as one
 * group, made from the middle outwards in O(N) via a pixel spatial grid. Heads-ups, plans, the focused pin and a
 * freshly spotlighted pin always stand alone.
 */
internal fun reinventedGroups(
    items: List<ReinventedMapItem>,
    projection: Projection,
    middle: Point,
    radius: Float,
    focused: String?,
    spotlight: String? = null,
    viewerId: String? = null,
): List<ReinventedPinGroup> {
    if (items.isEmpty()) return emptyList()
    val points = Array(items.size) { projection.toScreenLocation(LatLng(items[it].latitude, items[it].longitude)) }
    val nowMs = System.currentTimeMillis()
    val ranks =
        Array(items.size) { i ->
            val item = items[i]
            val look = item.look()
            PinRank(
                spotlight = item.matchesSpotlight(spotlight),
                freshOwn = item.isFreshOwn(viewerId, nowMs),
                unseen = look?.unseen == true,
                at = look?.at.orEmpty(),
            )
        }
    val groupable =
        BooleanArray(items.size) { i ->
            val item = items[i]
            item.id != focused && !ranks[i].spotlight && !item.headsUp && item !is ReinventedMapItem.Ticket
        }
    val order =
        items.indices.sortedBy { i ->
            val dx = (points[i].x - middle.x).toLong()
            val dy = (points[i].y - middle.y).toLong()
            dx * dx + dy * dy
        }
    val cell = radius.coerceAtLeast(1f)
    val radiusSq = radius.toDouble() * radius.toDouble()
    val grid = buildPixelGrid(order, points, groupable, cell)
    val taken = BooleanArray(items.size)
    val groups = ArrayList<ReinventedPinGroup>(items.size)
    for (seed in order) {
        if (taken[seed]) continue
        taken[seed] = true
        val memberIndices = mutableListOf(seed)
        if (groupable[seed]) collectNeighbors(seed, points, grid, taken, cell, radiusSq, memberIndices)
        if (memberIndices.size > 1) memberIndices.sortWith(compareBy { ranks[it] })
        val ordered = memberIndices.map { items[it] }
        groups += ReinventedPinGroup(lead = ordered.first(), members = ordered, picture = groups.size < REINVENTED_PICTURE_PINS)
    }
    return groups
}

private fun cellKey(
    cx: Int,
    cy: Int,
): Long = (cx.toLong() shl 32) or (cy.toLong() and 0xffffffffL)

private fun buildPixelGrid(
    order: List<Int>,
    points: Array<Point>,
    groupable: BooleanArray,
    cell: Float,
): HashMap<Long, MutableList<Int>> {
    val grid = HashMap<Long, MutableList<Int>>(order.size * 2)
    for (index in order) {
        if (!groupable[index]) continue
        val key = cellKey(floor(points[index].x / cell).toInt(), floor(points[index].y / cell).toInt())
        grid.getOrPut(key) { mutableListOf() }.add(index)
    }
    return grid
}

private fun collectNeighbors(
    seed: Int,
    points: Array<Point>,
    grid: Map<Long, List<Int>>,
    taken: BooleanArray,
    cell: Float,
    radiusSq: Double,
    out: MutableList<Int>,
) {
    val sx = points[seed].x
    val sy = points[seed].y
    val cx = floor(sx / cell).toInt()
    val cy = floor(sy / cell).toInt()
    for (offset in 0 until 9) {
        val bucket = grid[cellKey(cx + offset / 3 - 1, cy + offset % 3 - 1)] ?: continue
        for (other in bucket) {
            if (taken[other]) continue
            val dx = (sx - points[other].x).toDouble()
            val dy = (sy - points[other].y).toDouble()
            if (dx * dx + dy * dy < radiusSq) {
                taken[other] = true
                out.add(other)
            }
        }
    }
}

/**
 * A pin wearing its picture: today's ring pin (the picture, the face at the lower left, the seen ring), with the kind's
 * small mark at the upper left for a post that stays and the count at the upper right for a group. Area-precision posts
 * drop their sharp tail so they read gently as an approximate area.
 */
@Composable
internal fun ReinventedPicturePin(
    look: ReinventedPinLook,
    picture: Boolean,
    count: Int,
    mark: PinMark?,
    modifier: Modifier = Modifier,
    seen: List<Boolean> = listOf(!look.unseen),
    live: Boolean = false,
) {
    Box(modifier = modifier) {
        MomentMapPin(
            author = look.author,
            seen = seen,
            preview = look.preview.takeIf { picture },
            tail = !(mark?.area == true && count == 1),
            live = live && count == 1,
        )
        if (mark != null) KindMark(mark)
        if (count > 1) CountBadge(count, Modifier.align(Alignment.TopEnd).offset(x = 4.dp, y = (-4).dp))
    }
}

/** A post's kind on its pin: its icon, red for a Heads-up, and whether its location is an approximate area. */
internal data class PinMark(
    val icon: PantopusIcon,
    val headsUp: Boolean,
    val area: Boolean = false,
)

/** The mark a post that stays wears with its picture. */
internal fun ReinventedMapItem.pinMark(): PinMark? =
    when (this) {
        is ReinventedMapItem.Mark ->
            PinMark(
                icon = if (mark.headsUp) PantopusIcon.AlertTriangle else PulseIntent.fromPostType(mark.post.postType).icon,
                headsUp = mark.headsUp,
                area = mark.area,
            )
        else -> null
    }

@Composable
private fun KindMark(
    mark: PinMark,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(6.dp)
    Box(
        modifier =
            modifier
                .size(20.dp)
                .background(if (mark.headsUp) PantopusColors.error else Color.White, shape)
                .padding(3.dp),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(
            icon = mark.icon,
            contentDescription = null,
            size = 13.dp,
            tint = if (mark.headsUp) Color.White else PantopusColors.primary600,
        )
    }
}

@Composable
private fun CountBadge(
    count: Int,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier =
            modifier
                .defaultMinSize(minWidth = 22.dp, minHeight = 22.dp)
                .background(Color.White, CircleShape)
                .padding(2.dp)
                .background(PantopusColors.primary600, CircleShape)
                .padding(horizontal = 5.dp)
                .semantics { contentDescription = "$count here" },
        contentAlignment = Alignment.Center,
    ) {
        Text(if (count > 99) "99+" else "$count", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color.White)
    }
}
