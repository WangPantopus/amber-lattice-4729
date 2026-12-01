@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.feed.reinvented

import android.location.Location
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.data.api.models.moments.MomentAuthorDto
import app.pantopus.android.data.api.models.moments.MomentDto
import app.pantopus.android.data.pulse.ReinventedPoint
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.compose.placepicker.distanceLabel
import app.pantopus.android.ui.screens.feed.pulse.PulseAuthorLink
import app.pantopus.android.ui.screens.feed.reinvented.window.LocalWindowOrigin
import app.pantopus.android.ui.screens.feed.reinvented.window.openFrom
import app.pantopus.android.ui.screens.feed.reinvented.window.windowOriginFocus
import app.pantopus.android.ui.screens.moments.components.MomentFace
import app.pantopus.android.ui.screens.moments.components.drawMomentRing
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.time.Instant

/*
 * The new Pulse's list draws a Moment that fades as a tile (the founder's design of November 29, 2026): a bare 3:4
 * picture with its time left, and its words on the sheet under it, two tiles to a row. A run of fading Moments with an
 * odd count closes with one row of the same picture and its words beside it; one Moment alone is drawn that way. The odd
 * one is the last, never the first, so a page that comes while scrolling changes only the bottom row. A picture with no
 * border fades; a card with a border stays (`ReinventedPulseList`).
 */

/** A fading Moment in the list, with why it is there (Explore). */
internal data class ReinventedCell(
    val moment: MomentDto,
    val why: String? = null,
) {
    val key: String get() = "moment-${moment.id}"
}

/** One line of the list as drawn: a row by itself, or fading Moments side by side. */
internal sealed interface ReinventedLine {
    /** The first row's key, so a line keeps its place when the odd one gains a partner. */
    val key: String

    /** A band's label, a heading, a post that stays or a kept Moment. */
    data class Whole(
        val row: ReinventedRow,
    ) : ReinventedLine {
        override val key: String get() = row.key
    }

    data class Two(
        val first: ReinventedCell,
        val second: ReinventedCell,
    ) : ReinventedLine {
        override val key: String get() = first.key
    }

    /** The odd one of a run: its picture, and its words beside it. */
    data class Lead(
        val cell: ReinventedCell,
    ) : ReinventedLine {
        override val key: String get() = cell.key
    }

    /** The odd one at the end of a list that is still loading: a tile until the next page says what follows it. */
    data class Waiting(
        val cell: ReinventedCell,
    ) : ReinventedLine {
        override val key: String get() = cell.key
    }
}

/**
 * The rows as lines. [growing]: more pages will come without being asked for. [single]: one Moment to a row, for the
 * largest text sizes. An Explore item's "why" stays with its Moment.
 */
internal fun reinventedLines(
    rows: List<ReinventedRow>,
    growing: Boolean,
    single: Boolean,
): List<ReinventedLine> {
    val lines = mutableListOf<ReinventedLine>()
    val run = mutableListOf<ReinventedCell>()

    fun close(atEnd: Boolean) {
        val paired = if (single) 0 else run.size / 2 * 2
        for (index in 0 until paired step 2) lines += ReinventedLine.Two(run[index], run[index + 1])
        for (cell in run.drop(paired)) {
            lines += if (atEnd && growing && !single) ReinventedLine.Waiting(cell) else ReinventedLine.Lead(cell)
        }
        run.clear()
    }
    var previous: ReinventedRow? = null
    for (row in rows) {
        val fadingBefore = (previous as? ReinventedRow.Moment)?.kept == false
        when {
            row is ReinventedRow.Moment && !row.kept -> run += ReinventedCell(row.moment)
            row is ReinventedRow.Why && fadingBefore -> run[run.lastIndex] = run.last().copy(why = row.words)
            else -> {
                close(atEnd = false)
                lines += ReinventedLine.Whole(row)
            }
        }
        previous = row
    }
    close(atEnd = true)
    return lines
}

/** What a tile needs from the list: the time, where the phone is, and what its taps do. */
internal data class ReinventedTileHooks(
    val nowMs: Long,
    val here: ReinventedPoint?,
    val onShowOnMap: (ReinventedPoint) -> Unit,
    val onOpenMoment: (MomentDto) -> Unit,
    /** The face and the name: the author's profile (a business's page). Null leaves them plain. */
    val onOpenAuthor: ((PulseAuthorLink) -> Unit)? = null,
)

/**
 * The profile a face in the list opens: none for the Pantopus account, nor for a made-up name (its id is the made-up
 * name's, never the account's).
 */
internal fun MomentAuthorDto.authorLink(): PulseAuthorLink? =
    when {
        kind == "pantopus" || madeUpName || id.isBlank() -> null
        kind == "business" -> PulseAuthorLink.Business(id)
        else -> PulseAuthorLink.Person(id)
    }

/**
 * A name shown outside the list (the sky's group view, the scene from every phone): the profile through the app's own
 * link, which opens it on the stack. None for the Pantopus account or a made-up name.
 */
internal fun MomentAuthorDto.profileByLink(): (() -> Unit)? =
    authorLink()?.let { link ->
        {
            DeepLinkRouter.handle(
                when (link) {
                    is PulseAuthorLink.Person -> "/u/${link.userId}"
                    is PulseAuthorLink.Business -> "/business/${link.businessId}"
                },
            )
        }
    }

/**
 * The face and the name (founder, 2026-11-29: from a Moment to the person and the rest of what they posted): a button to
 * the author's profile when the list gives one, else drawn plain inside the Moment's own tap.
 */
@Composable
private fun TileAuthor(
    moment: MomentDto,
    hooks: ReinventedTileHooks,
    spacing: Dp,
    content: @Composable () -> Unit,
) {
    val link = moment.author.authorLink()
    val open = hooks.onOpenAuthor
    val tap =
        if (link != null && open != null) {
            Modifier
                .clickable(role = Role.Button, onClickLabel = "Open their profile") { open(link) }
                .semantics(mergeDescendants = true) { contentDescription = "${moment.who()}'s profile" }
                .testTag("reinventedPulse.author.${moment.id}")
        } else {
            Modifier
        }
    Row(tap, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(spacing)) { content() }
}

// The words

private fun MomentDto.who(): String = author.firstName ?: author.name ?: "Someone"

/** Minutes until the Moment ends; null when its end can't be read. */
private fun minutesLeft(
    moment: MomentDto,
    nowMs: Long,
): Long? {
    val end = moment.expiresAt?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() } ?: return null
    return ((end - nowMs) / MINUTE_MS).coerceAtLeast(0)
}

/** "380 ft away": from where the phone is to the Moment's point; none for an area, no place, or an unknown phone place. */
internal fun momentDistance(
    moment: MomentDto,
    here: ReinventedPoint?,
): String? {
    val point = momentPoint(moment)?.takeIf { !moment.showArea } ?: return null
    here ?: return null
    val meters = FloatArray(1)
    Location.distanceBetween(here.latitude, here.longitude, point.latitude, point.longitude, meters)
    return "${distanceLabel(meters[0].toDouble())} away"
}

/** What TalkBack reads for a Moment's row. A kept Moment says no time left: it stays. */
private fun spoken(
    moment: MomentDto,
    left: String,
    distance: String? = null,
): String =
    listOfNotNull(
        "${moment.who()}'s Moment",
        left.ifEmpty { null },
        moment.placeLabel?.ifBlank { null },
        distance,
        moment.caption?.ifBlank { null },
    ).joinToString(", ")

// The picture

/**
 * A Moment's picture (or its card) in the list: 3:4, nothing on it but its time left and, when true, a video mark and
 * "Live". A kept Moment shows no time left.
 */
@Composable
private fun TilePicture(
    moment: MomentDto,
    nowMs: Long,
    kept: Boolean,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(Radii.xl)
    Box(
        modifier =
            modifier
                .aspectRatio(TILE_SHAPE)
                .clip(shape)
                // A hairline, so a pale sky doesn't run into the sheet.
                .border(1.dp, PantopusColors.appText.copy(alpha = 0.08f), shape),
    ) {
        MomentPicture(moment, Modifier.fillMaxSize(), textSize = 15.sp, textPadding = Spacing.s4)
        Row(
            modifier = Modifier.align(Alignment.TopStart).padding(Spacing.s2),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (moment.kind == "video") {
                Box(Modifier.size(22.dp).background(MARK_FILL, CircleShape), contentAlignment = Alignment.Center) {
                    PantopusIconImage(
                        icon = PantopusIcon.Play,
                        contentDescription = null,
                        size = 11.dp,
                        strokeWidth = 2.4f,
                        tint = Color.White,
                    )
                }
            }
            // "Live from here" (v4.1), with the meaning it has in the viewer.
            if (moment.isLiveFromHere(nowMs)) {
                PictureMark(MARK_FILL) {
                    Box(Modifier.size(7.dp).background(PantopusColors.momentLiveOnStage, CircleShape))
                    MarkWords("Live")
                }
            }
        }
        val minutes = if (kept) null else minutesLeft(moment, nowMs)
        if (minutes != null) {
            // Its last hour reads in amber.
            val fill = if (minutes < MINUTES_IN_HOUR) PantopusColors.momentCardAmberTop else MARK_FILL
            PictureMark(fill, Modifier.align(Alignment.TopEnd).padding(Spacing.s2)) {
                MarkWords(momentTimeLeft(moment.expiresAt, nowMs))
            }
        }
    }
}

private fun MomentDto.isLiveFromHere(nowMs: Long): Boolean {
    if (!takenHere) return false
    val until = liveUntil?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() } ?: return false
    return nowMs < until
}

/** A small mark on a picture: white words on a filled capsule. */
@Composable
private fun PictureMark(
    fill: Color,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    Row(
        modifier = modifier.background(fill, RoundedCornerShape(Radii.pill)).padding(horizontal = Spacing.s2, vertical = Spacing.s1),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        verticalAlignment = Alignment.CenterVertically,
    ) { content() }
}

@Composable
private fun MarkWords(words: String) {
    Text(words, fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Color.White, maxLines = 1)
}

// Who and where

/** The author's face in the ring the map's pins use: sky to green until the Moment was watched, grey after. */
@Composable
private fun TileFace(
    moment: MomentDto,
    size: Dp,
) {
    val stroke = if (size > 24.dp) 2.dp else 1.5.dp
    Box(
        modifier =
            Modifier.size(size + 6.dp).drawBehind {
                val width = stroke.toPx()
                drawMomentRing(listOf(moment.seen), center, (this.size.minDimension - width) / 2, width, gap = 0f)
            },
        contentAlignment = Alignment.Center,
    ) {
        // The face's own initials are a third of its size: too small to read at 16 dp, so never under 8 sp.
        MomentFace(author = moment.author, size = size, initialsSize = maxOf(size.value * 0.36f, 8f).sp)
    }
}

/** The pin that glides the map to a Moment's place; nothing for a Moment with no place. */
@Composable
private fun ShowOnMap(
    moment: MomentDto,
    onShowOnMap: (ReinventedPoint) -> Unit,
) {
    val point = momentPoint(moment) ?: return
    PantopusIconImage(
        icon = PantopusIcon.MapPin,
        contentDescription = "Show ${moment.placeLabel ?: "this place"} on the map",
        size = 15.dp,
        tint = PantopusColors.appTextSecondary,
        modifier = Modifier.clickable(role = Role.Button) { onShowOnMap(point) }.testTag("reinventedPulse.place.${moment.id}"),
    )
}

// A tile

/** A fading Moment, half the list wide: its picture, then who and where on one line, then its caption on one. */
@Composable
internal fun ReinventedMomentTile(
    cell: ReinventedCell,
    hooks: ReinventedTileHooks,
    modifier: Modifier = Modifier,
) {
    val moment = cell.moment
    val origin = LocalWindowOrigin.current
    val words = spoken(moment, momentTimeLeft(moment.expiresAt, hooks.nowMs))
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .windowOriginFocus(cell.key)
                    .clickable(role = Role.Button, onClickLabel = "Open the Moment") {
                        origin.openFrom(cell.key) { hooks.onOpenMoment(moment) }
                    }
                    .semantics(mergeDescendants = true) { contentDescription = words }
                    .testTag("reinventedPulse.moment.${moment.id}"),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            TilePicture(moment, hooks.nowMs, kept = false, modifier = Modifier.fillMaxWidth())
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                TileAuthor(moment, hooks, 6.dp) {
                    TileFace(moment, 16.dp)
                    Text(
                        text = moment.who(),
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Bold,
                        color = PantopusColors.appText,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                moment.placeLabel?.takeIf { it.isNotBlank() }?.let { place ->
                    Text(
                        text = "· $place",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        color = PantopusColors.appTextSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                }
                ShowOnMap(moment, hooks.onShowOnMap)
            }
            moment.caption?.takeIf { it.isNotBlank() }?.let { caption ->
                Text(
                    text = caption,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                    color = PantopusColors.appText,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        cell.why?.let { WhyLine(it, Modifier) }
    }
}

// The odd one

/**
 * A Moment with a row to itself: the same picture on the left, and beside it who, the place in full, how far, and the
 * whole caption. The odd one of a run, one Moment alone, and ([kept]) a Moment that stays, inside its card.
 */
@Composable
internal fun ReinventedMomentLead(
    cell: ReinventedCell,
    hooks: ReinventedTileHooks,
    modifier: Modifier = Modifier,
    kept: Boolean = false,
) {
    val moment = cell.moment
    val distance = momentDistance(moment, hooks.here)
    val left = if (kept) "" else momentTimeLeft(moment.expiresAt, hooks.nowMs)
    val origin = LocalWindowOrigin.current
    val words = spoken(moment, left, distance)
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .windowOriginFocus(cell.key)
                    .clickable(role = Role.Button, onClickLabel = "Open the Moment") {
                        origin.openFrom(cell.key) { hooks.onOpenMoment(moment) }
                    }
                    .semantics(mergeDescendants = true) { contentDescription = words }
                    .testTag("reinventedPulse.moment.${moment.id}"),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            TilePicture(moment, hooks.nowMs, kept, Modifier.weight(1f))
            LeadWords(moment, distance, hooks, Modifier.weight(1f).padding(start = Spacing.s1, top = Spacing.s1))
        }
        cell.why?.let { WhyLine(it, Modifier) }
    }
}

@Composable
private fun LeadWords(
    moment: MomentDto,
    distance: String?,
    hooks: ReinventedTileHooks,
    modifier: Modifier,
) {
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        TileAuthor(moment, hooks, Spacing.s2) {
            TileFace(moment, 30.dp)
            Text(
                text = moment.who(),
                fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        moment.placeLabel?.takeIf { it.isNotBlank() }?.let { place ->
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    text = place,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Medium,
                    color = PantopusColors.appText,
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                ShowOnMap(moment, hooks.onShowOnMap)
            }
        }
        distance?.let {
            Text(
                text = it,
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium,
                color = PantopusColors.appTextSecondary,
            )
        }
        moment.caption?.takeIf { it.isNotBlank() }?.let { caption ->
            Text(
                text = caption,
                fontSize = 14.sp,
                color = PantopusColors.appText,
                maxLines = 5,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(top = Spacing.s1),
            )
        }
    }
}

// Still loading

/** A tile's shape while its picture, or the Moment beside it, is not here yet. */
@Composable
internal fun ReinventedTilePlaceholder(modifier: Modifier = Modifier) {
    BoxWithConstraints(modifier = modifier.aspectRatio(TILE_SHAPE).clearAndSetSemantics {}) {
        Shimmer(width = maxWidth, height = maxHeight, cornerRadius = Radii.xl)
    }
}

/** The list while its first page is out: tiles in the shapes the Moments will take. */
@Composable
internal fun ReinventedTilesSkeleton(modifier: Modifier = Modifier) {
    Column(
        modifier = modifier.fillMaxWidth().padding(horizontal = Spacing.s3),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        repeat(2) {
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                repeat(2) {
                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                        ReinventedTilePlaceholder(Modifier.fillMaxWidth())
                        Shimmer(width = 120.dp, height = 12.dp)
                    }
                }
            }
        }
    }
}

/** Width over height. */
private const val TILE_SHAPE = 3f / 4f
private const val MINUTE_MS = 60_000L
private const val MINUTES_IN_HOUR = 60L
private val MARK_FILL = Color.Black.copy(alpha = 0.5f)
