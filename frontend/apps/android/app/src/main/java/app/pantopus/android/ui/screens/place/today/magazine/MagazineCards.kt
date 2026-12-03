@file:Suppress("TooManyFunctions")

package app.pantopus.android.ui.screens.place.today.magazine

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.R
import app.pantopus.android.data.api.models.aroundyou.MagazineAlertDto
import app.pantopus.android.data.api.models.aroundyou.MagazineCoverageDto
import app.pantopus.android.data.api.models.aroundyou.MagazineUpcomingDto
import app.pantopus.android.data.api.models.aroundyou.StoryCardDto
import app.pantopus.android.data.api.models.aroundyou.StoryHeroDto
import app.pantopus.android.data.api.models.aroundyou.StoryThumbnailDto
import app.pantopus.android.ui.screens.feed.pulse.PulsePostCardContent
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.ReaderPalette
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import com.google.android.gms.maps.GoogleMapOptions
import com.google.android.gms.maps.model.CameraPosition
import com.google.android.gms.maps.model.LatLng
import com.google.android.gms.maps.model.MapStyleOptions
import com.google.maps.android.compose.GoogleMap
import com.google.maps.android.compose.MapProperties
import com.google.maps.android.compose.MapUiSettings
import com.google.maps.android.compose.rememberCameraPositionState
import java.util.Locale

/*
 * The magazine's pieces (`CONTRACT.md` §4, `around-you-designs.html` "Phone App"): the alert strip, the lead story,
 * the "Around <Town>" rows with their 64 dp tile, the Coming up and Across <State> shelves, and the coverage footer.
 * Colours are the app's tokens; the magazine follows the app's (light) theme, and only the reader takes a paper.
 */

/** What a card's counts say: reactions, replies and reposts, from the live card when there is one. */
internal data class StoryCounts(
    val reactions: Int,
    val reactionEmoji: String,
    val replies: Int,
    val reposts: Int,
    val saved: Boolean,
    val reposted: Boolean,
)

/** The counts for [story]: the card controller's (taps show at once) or, without one, the story's post's. */
internal fun countsOf(
    story: StoryCardDto,
    card: PulsePostCardContent?,
): StoryCounts {
    val post = story.post
    val summary = card?.reaction?.summary ?: post?.reactionSummary
    val emoji =
        summary?.cardEmoji?.firstOrNull()?.emoji
            ?: story.reactionPalette.firstOrNull()?.emoji
            ?: DEFAULT_REACTION
    return StoryCounts(
        reactions = card?.reaction?.likeCount ?: summary?.total ?: 0,
        reactionEmoji = emoji,
        replies = card?.commentCount ?: post?.commentCount ?: 0,
        reposts = card?.actions?.shareCount ?: post?.shareCount ?: 0,
        saved = card?.actions?.isSaved ?: post?.userHasSaved ?: false,
        reposted = card?.actions?.isReposted ?: post?.userHasReposted ?: false,
    )
}

private const val DEFAULT_REACTION = "👍"

/** Geo tiers wider than the person's town and county: their stories say where they are from. */
private val WIDER_TIERS = setOf("metro", "state")

/** From this distance the tile shows whole miles ("12 mi"). */
private const val WHOLE_MILES_FROM = 10.0

/** A section's name over its cards ("AROUND VANCOUVER & CLARK COUNTY"), with an optional note at its end. */
@Composable
internal fun MagazineSectionHeading(
    title: String,
    modifier: Modifier = Modifier,
    trailing: String? = null,
    trailingColor: Color = PantopusColors.appTextMuted,
) {
    Row(
        modifier = modifier.fillMaxWidth().padding(horizontal = Spacing.s5),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            title.uppercase(Locale.getDefault()),
            fontSize = 12.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 1.1.sp,
            color = PantopusColors.appTextSecondary,
            // One line, whatever the pane's width: a long place ellipsizes before the note at the end does.
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f).semantics { heading() },
        )
        trailing?.let {
            Text(it, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = trailingColor, maxLines = 1, softWrap = false)
        }
    }
}

/** The strip over the lead story: roadwork tonight, a wildfire, a recall (`MagazineAlertDto`). */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun MagazineAlertStrip(
    alert: MagazineAlertDto,
    onOpen: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    val (fill, edge, ink) =
        when (alert.tone) {
            "red" -> Triple(PantopusColors.errorBg, PantopusColors.errorLight, PantopusColors.error)
            "primary" -> Triple(PantopusColors.primary50, PantopusColors.primary200, PantopusColors.primary700)
            else -> Triple(PantopusColors.warningBg, PantopusColors.warningLight, PantopusColors.warmAmber)
        }
    val shape = RoundedCornerShape(Radii.xl)
    // A strip with its own brief opens the reader ("Brief →"); one without opens its source's page ("Details ↗", as web).
    val outside = alert.storyId == null
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s4)
                .clip(shape)
                .background(fill)
                .border(1.dp, edge, shape)
                .then(
                    if (onOpen != null) {
                        Modifier.combinedClickable(
                            role = Role.Button,
                            onClickLabel = if (outside) "Open the details at the source" else "Open the brief",
                            onClick = onOpen,
                        )
                    } else {
                        Modifier
                    },
                )
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3)
                .testTag("aroundYouAlert")
                .semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            if (alert.eyebrow.isNotBlank()) {
                Text(
                    alert.eyebrow.uppercase(Locale.getDefault()),
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 1.sp,
                    color = ink,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Text(
                alert.title,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (onOpen != null) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(if (outside) "Details" else "Brief", fontSize = 14.sp, fontWeight = FontWeight.Bold, color = ink)
                PantopusIconImage(
                    icon = if (outside) PantopusIcon.ArrowUpRight else PantopusIcon.ArrowRight,
                    contentDescription = null,
                    size = 15.dp,
                    tint = ink,
                )
            }
        }
    }
}

/** The lead story: the hero, its topic, headline and dek, and what people did with it. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun MagazineLeadCard(
    story: StoryCardDto,
    counts: StoryCounts,
    selected: Boolean,
    onOpen: () -> Unit,
    menu: StoryMenuActions,
    modifier: Modifier = Modifier,
) {
    var menuOpen by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(Radii.xl2)
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s4)
                .clip(shape)
                .background(if (selected) PantopusColors.primary50 else PantopusColors.appSurface)
                .border(if (selected) 2.dp else 1.5.dp, PantopusColors.primary300, shape)
                .combinedClickable(
                    role = Role.Button,
                    onClickLabel = "Read the brief",
                    onLongClickLabel = "More for this story",
                    onLongClick = { menuOpen = true },
                    onClick = onOpen,
                )
                .padding(Spacing.s3)
                .testTag("aroundYouLead")
                .storySemantics(story, counts, selected, menu),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        LeadHero(story)
        Column(modifier = Modifier.padding(horizontal = Spacing.s1), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            StoryMetaLine(story, extra = story.timelineCount.takeIf { it > 1 }?.let { "$it updates" })
            Text(story.headline, style = MagazineLeadHeadline, color = PantopusColors.appText)
            story.dek?.takeIf { it.isNotBlank() }?.let {
                Text(
                    it,
                    fontSize = 15.sp,
                    lineHeight = 22.sp,
                    color = PantopusColors.appTextSecondary,
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Box(Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorderSubtle))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                if (counts.reactions > 0) CountText("${counts.reactionEmoji} ${counts.reactions}")
                if (counts.replies > 0) CountText("💬 ${counts.replies} ${if (counts.replies == 1) "local" else "locals"}")
                if (counts.reposts > 0) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                        PantopusIconImage(
                            icon = PantopusIcon.ArrowsRepeat,
                            contentDescription = null,
                            size = 14.dp,
                            tint = PantopusColors.appTextSecondary,
                        )
                        CountText("${counts.reposts}")
                    }
                }
                Spacer(Modifier.weight(1f))
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("Read brief", fontSize = 14.sp, fontWeight = FontWeight.Bold, color = PantopusColors.primary600)
                    PantopusIconImage(
                        icon = PantopusIcon.ArrowRight,
                        contentDescription = null,
                        size = 15.dp,
                        tint = PantopusColors.primary600,
                    )
                }
            }
        }
        StoryMenu(story, counts, menuOpen, onDismiss = { menuOpen = false }, menu = menu)
    }
}

/** The top of the lead card: the story's picture (it wins the hero, CONTRACT §7b), else its map, stat or masthead. */
@Composable
private fun LeadHero(story: StoryCardDto) {
    val picture = story.picture
    if (picture != null) {
        LeadPhoto(picture, story)
    } else {
        story.hero?.let { hero -> MagazineHeroPreview(hero, story) }
    }
}

/** One "Around <Town>" row: topic, sources and time; the serif headline; a two-line dek; counts; the 64 dp tile. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun MagazineStoryRow(
    story: StoryCardDto,
    counts: StoryCounts,
    nowMs: Long,
    selected: Boolean,
    onOpen: () -> Unit,
    menu: StoryMenuActions,
    modifier: Modifier = Modifier,
) {
    var menuOpen by remember { mutableStateOf(false) }
    Box(modifier = modifier.fillMaxWidth()) {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .background(if (selected) PantopusColors.primary50 else PantopusColors.appSurface)
                    .combinedClickable(
                        role = Role.Button,
                        onClickLabel = "Read the brief",
                        onLongClickLabel = "More for this story",
                        onLongClick = { menuOpen = true },
                        onClick = onOpen,
                    )
                    .padding(horizontal = Spacing.s4, vertical = Spacing.s4)
                    .testTag("aroundYouStory_${story.id}")
                    .storySemantics(story, counts, selected, menu),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                StoryMetaLine(story, extra = story.updatedLabel(nowMs))
                Text(story.headline, style = MagazineRowHeadline, color = PantopusColors.appText)
                story.dek?.takeIf { it.isNotBlank() }?.let {
                    Text(
                        it,
                        fontSize = 14.sp,
                        lineHeight = 20.sp,
                        color = PantopusColors.appTextSecondary,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                // Counts only once there are some: a row of zeros is noise.
                if (counts.reactions > 0 || counts.replies > 0 || story.isOfficial) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                        if (counts.reactions > 0) CountText("${counts.reactionEmoji} ${counts.reactions}")
                        if (counts.replies > 0) CountText("💬 ${counts.replies} ${if (counts.replies == 1) "reply" else "replies"}")
                        if (story.isOfficial) {
                            Text(
                                "Official brief",
                                fontSize = 13.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = PantopusColors.success,
                                maxLines = 1,
                            )
                        }
                    }
                }
            }
            MagazineTile(story)
        }
        if (selected) {
            // The row the reader on the right shows.
            Box(Modifier.align(Alignment.CenterStart).width(3.dp).height(56.dp).background(PantopusColors.primary600))
        }
        StoryMenu(story, counts, menuOpen, onDismiss = { menuOpen = false }, menu = menu)
    }
}

/** "Roads & weather · 2 sources · Updated 1h ago": the topic in its colour, then the rest. */
@Composable
private fun StoryMetaLine(
    story: StoryCardDto,
    extra: String?,
) {
    val parts =
        listOfNotNull(
            // A metro or state story names its place, so an Oregon county never reads as the person's own (CONTRACT §4).
            story.placeLabel.takeIf { it.isNotBlank() && story.geoTier in WIDER_TIERS },
            story.sourceCount.takeIf { it > 0 }?.let { if (it == 1) "1 source" else "$it sources" },
            extra,
        )
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(story.topicWords, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = story.topicColor(), maxLines = 1)
        parts.forEach { part ->
            Text("·", fontSize = 13.sp, color = PantopusColors.appTextMuted)
            Text(part, fontSize = 13.sp, color = PantopusColors.appTextSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun CountText(text: String) {
    Text(text, fontSize = 13.sp, color = PantopusColors.appTextSecondary, maxLines = 1)
}

/**
 * The row's 64 dp tile: the story's picture (CONTRACT §7b); else 📍 and the distance for a map story, the stat's figure
 * for a stat story; none otherwise. A picture that can't be shown keeps the tile in its place with the map or stat face,
 * else the topic's glyph, so the row's words never move.
 */
@Composable
internal fun MagazineTile(
    story: StoryCardDto,
    size: Dp = 64.dp,
) {
    val face = story.tileFace()
    val picture = story.picture
    when {
        picture != null ->
            PictureTile(picture, size, tag = "aroundYouThumb_${story.id}") {
                if (face != null) FaceTile(face, size) else StoryGlyphTile(story, size)
            }
        face != null -> FaceTile(face, size)
    }
}

/** A map or stat tile's words: its top line, the line under it, the top line's colour, and whether it is the map's pin. */
private data class TileFace(
    val top: String,
    val bottom: String,
    val color: Color,
    val pin: Boolean,
)

/** 📍 and the distance for a map story, the stat's figure for a stat story; null for any other story. */
private fun StoryCardDto.tileFace(): TileFace? {
    val hero = hero ?: return null
    return when (hero.kind) {
        StoryHeroDto.KIND_MAP -> hero.distanceMiles?.let { TileFace("📍", milesShort(it), PantopusColors.appText, pin = true) }
        StoryHeroDto.KIND_STAT ->
            hero.tileValue
                ?.takeIf { it.isNotBlank() }
                ?.let { TileFace(it, hero.tileCaption.orEmpty(), accentColor(hero.accent), pin = false) }
        else -> null
    }
}

@Composable
private fun FaceTile(
    face: TileFace,
    size: Dp,
) {
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier =
            Modifier
                .sizeIn(minWidth = size, minHeight = size)
                .widthIn(max = size + 24.dp)
                .clip(shape)
                .background(PantopusColors.appSurfaceRaised)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(horizontal = Spacing.s1, vertical = Spacing.s2)
                .clearAndSetSemantics {},
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            face.top,
            fontSize = if (face.pin) 18.sp else 16.sp,
            fontWeight = FontWeight.Bold,
            color = face.color,
            maxLines = 1,
            textAlign = TextAlign.Center,
        )
        if (face.bottom.isNotBlank()) {
            Text(face.bottom, fontSize = 12.sp, color = PantopusColors.appTextSecondary, maxLines = 1, textAlign = TextAlign.Center)
        }
    }
}

/** "3.4 mi", "0.4 mi", "12 mi". */
internal fun milesShort(miles: Double): String =
    if (miles >= WHOLE_MILES_FROM) {
        "${miles.toInt()} mi"
    } else {
        String.format(Locale.US, "%.1f mi", miles)
    }

/** A stat's accent: amber, emerald, primary or red. */
internal fun accentColor(accent: String?): Color =
    when (accent) {
        "amber" -> PantopusColors.warmAmber
        "emerald" -> PantopusColors.success
        "red" -> PantopusColors.error
        else -> PantopusColors.primary600
    }

/**
 * The lead card's picture when the story has no photo ([LeadPhoto] draws one): a quiet map with the distance and the
 * place, a stat, or the masthead.
 */
@Composable
private fun MagazineHeroPreview(
    hero: StoryHeroDto,
    story: StoryCardDto,
) {
    val shape = RoundedCornerShape(Radii.xl)
    val lat = hero.lat
    val lng = hero.lng
    when {
        hero.kind == StoryHeroDto.KIND_MAP && lat != null && lng != null -> MapPreview(hero, lat, lng, shape)
        hero.kind == StoryHeroDto.KIND_STAT -> StatPreview(hero, shape)
        // A map without its spot, or a photo hero without a picture that can be shown.
        hero.kind == StoryHeroDto.KIND_MAP || hero.kind == StoryHeroDto.KIND_MEDIA ->
            MastheadPreview(story.topicWords, story.placeLabel, null, shape)
        // The card's own headline follows, so a callout that only repeats it is left out (as on the web).
        else ->
            MastheadPreview(
                hero.eyebrow ?: story.topicWords,
                hero.callout?.takeUnless { it.repeats(story.headline) },
                hero.caption,
                shape,
            )
    }
}

/** A quiet map with the distance and the place, and an OpenStreetMap landmark's credit when there is one. */
@Composable
private fun MapPreview(
    hero: StoryHeroDto,
    lat: Double,
    lng: Double,
    shape: RoundedCornerShape,
) {
    Box(modifier = Modifier.fillMaxWidth().height(LEAD_PICTURE_HEIGHT).clip(shape).border(1.dp, PantopusColors.appBorder, shape)) {
        LiteMap(lat, lng, pinColor(hero.tone))
        Column(
            // The place sits above the map's own logo (bottom left), which must stay in view.
            modifier = Modifier.fillMaxSize().padding(start = Spacing.s3, end = Spacing.s3, top = Spacing.s3, bottom = MAP_LOGO_CLEARANCE),
            verticalArrangement = Arrangement.SpaceBetween,
        ) {
            hero.distanceLabel?.takeIf { it.isNotBlank() }?.let { MapPill(it, dot = pinColor(hero.tone), dark = false) }
                ?: Spacer(Modifier.height(1.dp))
            hero.label?.takeIf { it.isNotBlank() }?.let { MapPill(it, dot = null, dark = true) }
        }
        // An OpenStreetMap landmark's credit, bottom right (the map's own logo is bottom left).
        hero.attribution?.takeIf { it.isNotBlank() }?.let { credit ->
            Text(
                text = credit,
                fontSize = 10.sp,
                color = PantopusColors.appTextSecondary,
                maxLines = 1,
                modifier =
                    Modifier
                        .align(Alignment.BottomEnd)
                        .padding(Spacing.s2)
                        .clip(RoundedCornerShape(Radii.sm))
                        .background(PantopusColors.appSurface.copy(alpha = 0.85f))
                        .padding(horizontal = 4.dp, vertical = 1.dp)
                        .testTag("aroundYouLeadMapAttribution"),
            )
        }
    }
}

/** A stat: the eyebrow in its accent, the figure in the serif, and the line under it. */
@Composable
private fun StatPreview(
    hero: StoryHeroDto,
    shape: RoundedCornerShape,
) {
    val accent = accentColor(hero.accent)
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(accentFill(hero.accent))
                .border(1.dp, accent.copy(alpha = 0.35f), shape)
                .padding(Spacing.s4),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        hero.eyebrow?.takeIf { it.isNotBlank() }?.let {
            Text(it.uppercase(Locale.getDefault()), fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp, color = accent)
        }
        hero.value?.let {
            Text(
                it,
                fontFamily = EditorialSerif,
                fontSize = 30.sp,
                lineHeight = 36.sp,
                fontWeight = FontWeight.Medium,
                color = PantopusColors.appText,
            )
        }
        hero.subValue?.takeIf { it.isNotBlank() }?.let { Text(it, fontSize = 14.sp, color = PantopusColors.appTextSecondary) }
    }
}

/**
 * The lead story's picture across the card (CONTRACT §7b), hotlinked from the outlet, with its credit as a small dark
 * chip bottom left. While it loads the frame keeps its height; a picture that can't be shown leaves the masthead in the
 * same frame, so nothing under it moves.
 */
@Composable
private fun LeadPhoto(
    picture: StoryThumbnailDto,
    story: StoryCardDto,
) {
    val shape = RoundedCornerShape(Radii.xl)
    var failed by rememberSaveable(picture.url) { mutableStateOf(false) }
    if (failed) {
        MastheadPreview(story.topicWords, story.placeLabel, null, shape, modifier = Modifier.height(LEAD_PICTURE_HEIGHT))
        return
    }
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .height(LEAD_PICTURE_HEIGHT)
                .clip(shape)
                .background(PantopusColors.appSurfaceSunken)
                .testTag("aroundYouLeadPhoto"),
    ) {
        AsyncImage(
            model = picture.url,
            // The credit chip says whose photo it is; the card's own words say what the story is.
            contentDescription = null,
            contentScale = ContentScale.Crop,
            onError = { failed = true },
            modifier = Modifier.fillMaxSize(),
        )
        photoCredit(picture.credit)?.let { credit ->
            Text(
                credit,
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appTextInverse,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier =
                    Modifier
                        .align(Alignment.BottomStart)
                        .padding(Spacing.s2)
                        .clip(RoundedCornerShape(Radii.sm))
                        .background(PantopusColors.appText.copy(alpha = 0.72f))
                        .padding(horizontal = 6.dp, vertical = 2.dp),
            )
        }
    }
}

/** The lead card's picture, map and masthead frame height. */
private val LEAD_PICTURE_HEIGHT = 176.dp

/**
 * True when this callout says the headline again: the same words, ignoring case and punctuation, or the headline cut short
 * with "…" (web `sameWords`, so the card and the reader drop the same callouts).
 */
internal fun String.repeats(headline: String): Boolean {
    fun plain(text: String) = text.lowercase().trim().removeSuffix("…").replace(NOT_WORD, " ").trim()
    val callout = plain(this)
    val words = plain(headline)
    return callout.isNotEmpty() && (callout == words || (callout.length > CUT_HEADLINE_MIN && words.startsWith(callout)))
}

private val NOT_WORD = Regex("[^a-z0-9]+")

/** A callout shorter than this is a phrase of its own, even when the headline starts with it. */
private const val CUT_HEADLINE_MIN = 24

/**
 * The typographic masthead: a calm navy wash with the topic, the callout and a caption. Never a gray box. A [modifier]
 * with a height (a picture's frame) centres the words in it.
 */
@Composable
private fun MastheadPreview(
    eyebrow: String?,
    callout: String?,
    caption: String?,
    shape: RoundedCornerShape,
    modifier: Modifier = Modifier,
) {
    val paper = ReaderPalette.Light
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(Brush.linearGradient(listOf(paper.mastheadTop, paper.mastheadBottom)))
                .padding(Spacing.s4),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2, Alignment.CenterVertically),
    ) {
        eyebrow?.takeIf { it.isNotBlank() }?.let {
            Text(
                it.uppercase(Locale.getDefault()),
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 1.4.sp,
                color = paper.mastheadEyebrow,
            )
        }
        callout?.takeIf { it.isNotBlank() }?.let {
            Text(
                it,
                fontFamily = EditorialSerif,
                fontSize = 26.sp,
                lineHeight = 32.sp,
                color = paper.mastheadInk,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        caption?.takeIf { it.isNotBlank() }?.let {
            Text(
                it,
                fontSize = 13.sp,
                lineHeight = 18.sp,
                color = paper.mastheadInk.copy(alpha = 0.85f),
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** A quiet, still map (lite mode) centred on the story; the pin is drawn over it. */
@Composable
private fun LiteMap(
    lat: Double,
    lng: Double,
    pin: Color,
) {
    val context = LocalContext.current
    val camera =
        rememberCameraPositionState(key = "$lat,$lng") { position = CameraPosition.fromLatLngZoom(LatLng(lat, lng), LEAD_MAP_ZOOM) }
    val options = remember { GoogleMapOptions().liteMode(true) }
    val properties =
        remember(context) { MapProperties(mapStyleOptions = MapStyleOptions.loadRawResourceStyle(context, R.raw.nearby_map_style)) }
    Box(modifier = Modifier.fillMaxSize().clearAndSetSemantics {}) {
        GoogleMap(
            modifier = Modifier.fillMaxSize(),
            cameraPositionState = camera,
            googleMapOptionsFactory = { options },
            properties = properties,
            uiSettings =
                MapUiSettings(
                    zoomControlsEnabled = false,
                    mapToolbarEnabled = false,
                    scrollGesturesEnabled = false,
                    zoomGesturesEnabled = false,
                ),
            onMapClick = null,
        )
        Box(
            modifier =
                Modifier
                    .align(Alignment.Center)
                    .size(22.dp)
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(PantopusColors.appSurface)
                    .padding(4.dp)
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(pin),
        )
    }
}

private const val LEAD_MAP_ZOOM = 14f

/** Room under the place pill for the map provider's logo, bottom left. */
private val MAP_LOGO_CLEARANCE = 34.dp

/** A pill over a map: the distance (light, with a dot) or the place (dark). */
@Composable
internal fun MapPill(
    text: String,
    dot: Color?,
    dark: Boolean,
) {
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(if (dark) PantopusColors.appText.copy(alpha = 0.82f) else PantopusColors.appSurface)
                .padding(horizontal = 10.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        dot?.let { Box(Modifier.size(8.dp).clip(RoundedCornerShape(Radii.pill)).background(it)) }
        Text(
            text,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (dark) PantopusColors.appTextInverse else PantopusColors.appText,
            maxLines = 1,
        )
    }
}

/** A map pin's tone: primary, amber or red. */
internal fun pinColor(tone: String?): Color =
    when (tone) {
        "amber" -> PantopusColors.warmAmber
        "red" -> PantopusColors.error
        else -> PantopusColors.primary600
    }

private fun accentFill(accent: String?): Color =
    when (accent) {
        "amber" -> PantopusColors.warningBg
        "emerald" -> PantopusColors.successBg
        "red" -> PantopusColors.errorBg
        else -> PantopusColors.primary50
    }

/** "Coming up around <Town>": the date chip, title, place, the calendar's name and "+ Cal". */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun MagazineUpcomingCard(
    item: MagazineUpcomingDto,
    onOpen: (() -> Unit)?,
    onAddToCalendar: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(Radii.xl)
    val day = upcomingDayChip(item)
    Column(
        modifier =
            modifier
                .width(248.dp)
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .then(if (onOpen != null) Modifier.combinedClickable(role = Role.Button, onClick = onOpen) else Modifier)
                .padding(Spacing.s4)
                .testTag("aroundYouUpcoming_${item.id}"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        day?.let {
            Text(
                it,
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.primary700,
                modifier =
                    Modifier.clip(
                        RoundedCornerShape(Radii.md),
                    ).background(PantopusColors.primary50).padding(horizontal = 8.dp, vertical = 3.dp),
            )
        }
        UpcomingTitle(item)
        Spacer(Modifier.weight(1f, fill = false))
        Box(Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorderSubtle))
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            Text(
                item.sourceName,
                fontSize = 12.sp,
                color = PantopusColors.appTextMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            Text(
                "+ Cal",
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.primary700,
                modifier =
                    Modifier
                        .clip(RoundedCornerShape(Radii.md))
                        .background(PantopusColors.primary50)
                        .combinedClickable(
                            role = Role.Button,
                            onClickLabel = "Add ${item.title} to your calendar",
                            onClick = onAddToCalendar,
                        )
                        .heightIn(min = 36.dp)
                        .padding(horizontal = 10.dp, vertical = 8.dp)
                        .testTag("aroundYouAddToCalendar_${item.id}")
                        .semantics { contentDescription = "Add ${item.title} to your calendar" },
            )
        }
    }
}

/** A Coming up card's title and venue, with its story's picture (CONTRACT §7b) at their right when it has one. */
@Composable
private fun UpcomingTitle(item: MagazineUpcomingDto) {
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            Text(
                item.title,
                fontSize = 15.sp,
                lineHeight = 20.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            item.placeLabel?.takeIf { it.isNotBlank() }?.let {
                Text(it, fontSize = 13.sp, color = PantopusColors.appTextSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        item.thumbnail.shown?.let { picture ->
            PictureTile(picture, SHELF_PICTURE_SMALL, tag = "aroundYouUpcomingThumb_${item.id}") {
                GlyphTile(icon = PantopusIcon.CalendarDays, word = null, size = SHELF_PICTURE_SMALL)
            }
        }
    }
}

/** An "Across <State>" card: the outlet and its access, the serif headline and the dek. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun MagazineStateCard(
    story: StoryCardDto,
    selected: Boolean,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(Radii.xl)
    val outlet = story.sourcesPreview.firstOrNull()
    val outletLine =
        outlet?.let { listOfNotNull(it.outletName.takeIf { name -> name.isNotBlank() }, accessWord(it.access)).joinToString(" · ") }
            ?: story.topicWords
    Column(
        modifier =
            modifier
                .clip(shape)
                .background(if (selected) PantopusColors.primary50 else PantopusColors.appSurface)
                .border(1.dp, if (selected) PantopusColors.primary300 else PantopusColors.appBorder, shape)
                .combinedClickable(role = Role.Button, onClickLabel = "Read the brief", onClick = onOpen)
                .padding(Spacing.s4)
                .testTag("aroundYouStateStory_${story.id}")
                // Only the story the split's reader shows says "selected"; a phone's rows carry no selection state.
                .semantics(mergeDescendants = true) { if (selected) this.selected = true },
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        // The outlet and the headline, with the story's picture (CONTRACT §7b) top right when it has one.
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                Text(
                    outletLine,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.primary600,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    story.headline,
                    style = MagazineShelfHeadline,
                    color = PantopusColors.appText,
                    maxLines = 4,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            story.picture?.let { picture ->
                PictureTile(picture, SHELF_PICTURE, tag = "aroundYouThumb_${story.id}") { StoryGlyphTile(story, SHELF_PICTURE) }
            }
        }
        story.dek?.takeIf { it.isNotBlank() }?.let {
            Text(
                it,
                fontSize = 14.sp,
                lineHeight = 20.sp,
                color = PantopusColors.appTextSecondary,
                maxLines = 3,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** An Across <State> card's picture tile, the size of a row's. */
private val SHELF_PICTURE = 64.dp

/** A Coming up card's picture tile. */
private val SHELF_PICTURE_SMALL = 56.dp

/** "Free", "Subscription", "Official · Free". */
internal fun accessWord(access: String): String? =
    when (access) {
        "official" -> "Official · Free"
        "free" -> "Free"
        "subscription" -> "Subscription"
        else -> null
    }

/** "Edition sources active: City of Vancouver · Clark County · Portland metro · Washington". */
@Composable
internal fun MagazineCoverageFooter(
    coverage: List<MagazineCoverageDto>,
    modifier: Modifier = Modifier,
) {
    if (coverage.isEmpty()) return
    val shape = RoundedCornerShape(Radii.xl)
    Text(
        text =
            androidx.compose.ui.text.buildAnnotatedString {
                pushStyle(androidx.compose.ui.text.SpanStyle(fontWeight = FontWeight.Bold, color = PantopusColors.appTextStrong))
                append("Edition sources active: ")
                pop()
                append(coverage.joinToString(" · ") { it.label })
            },
        fontSize = 13.sp,
        lineHeight = 19.sp,
        color = PantopusColors.appTextSecondary,
        modifier =
            modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s4)
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(Spacing.s4)
                .testTag("aroundYouCoverage"),
    )
}

/** What the magazine's taps do. */
internal data class MagazineActions(
    /** A story, and the list it was opened from (the reader moves through it in this order). */
    val onOpenStory: (StoryCardDto, List<StoryCardDto>) -> Unit,
    val onOpenAlert: (MagazineAlertDto) -> Unit,
    val onOpenUpcoming: (MagazineUpcomingDto) -> Unit,
    val onAddToCalendar: (MagazineUpcomingDto) -> Unit,
    val menu: StoryMenuActions,
)

/** What a long press (or TalkBack's actions) offers on a story: Save, Repost, Share and Mute <topic>. */
internal data class StoryMenuActions(
    val onToggleSave: (StoryCardDto) -> Unit,
    val onRepost: (StoryCardDto) -> Unit,
    val onShare: (StoryCardDto) -> Unit,
    /** Null when the story's topic can't be muted. */
    val onMute: ((StoryCardDto) -> Unit)?,
    val canMute: (StoryCardDto) -> Boolean,
)

@Composable
private fun StoryMenu(
    story: StoryCardDto,
    counts: StoryCounts,
    open: Boolean,
    onDismiss: () -> Unit,
    menu: StoryMenuActions,
) {
    DropdownMenu(expanded = open, onDismissRequest = onDismiss) {
        if (story.post != null) {
            DropdownMenuItem(text = { Text(if (counts.saved) "Remove from saved" else "Save") }, onClick = {
                onDismiss()
                menu.onToggleSave(story)
            })
            DropdownMenuItem(text = { Text(if (counts.reposted) "Undo repost" else "Repost") }, onClick = {
                onDismiss()
                menu.onRepost(story)
            })
        }
        DropdownMenuItem(text = { Text("Share") }, onClick = {
            onDismiss()
            menu.onShare(story)
        })
        val mute = menu.onMute
        if (mute != null && menu.canMute(story)) {
            DropdownMenuItem(text = { Text("Mute ${story.topicWords}") }, onClick = {
                onDismiss()
                mute(story)
            })
        }
    }
}

/** One TalkBack node per story: what it is, its counts and the long-press choices as actions. */
private fun Modifier.storySemantics(
    story: StoryCardDto,
    counts: StoryCounts,
    selected: Boolean,
    menu: StoryMenuActions,
): Modifier =
    semantics(mergeDescendants = true) {
        // Only the story the split's reader shows says "selected"; a phone's rows carry no selection state.
        if (selected) this.selected = true
        val actions =
            buildList {
                if (story.post != null) {
                    add(
                        CustomAccessibilityAction(
                            if (counts.saved) "Remove from saved" else "Save",
                        ) { menu.onToggleSave(story).let { true } },
                    )
                    add(CustomAccessibilityAction(if (counts.reposted) "Undo repost" else "Repost") { menu.onRepost(story).let { true } })
                }
                add(CustomAccessibilityAction("Share") { menu.onShare(story).let { true } })
                val mute = menu.onMute
                if (mute != null && menu.canMute(story)) {
                    add(
                        CustomAccessibilityAction("Mute ${story.topicWords}") { mute(story).let { true } },
                    )
                }
            }
        customActions = actions
    }

/**
 * One piece of a rounded card cut into rows (each row its own list item): the card's fill and one continuous 1 dp
 * outline, rounded at the top of the [first] piece and the bottom of the [last], so stacked pieces read as one card.
 */
internal fun Modifier.groupedPiece(
    first: Boolean,
    last: Boolean,
    radius: Dp = Radii.xl2,
    line: Color = PantopusColors.appBorder,
    fill: Color = PantopusColors.appSurface,
): Modifier {
    val shape =
        RoundedCornerShape(
            topStart = if (first) radius else 0.dp,
            topEnd = if (first) radius else 0.dp,
            bottomStart = if (last) radius else 0.dp,
            bottomEnd = if (last) radius else 0.dp,
        )
    return clip(shape)
        .background(fill)
        .drawWithContent {
            drawContent()
            val stroke = 1.dp.toPx()
            val corner = radius.toPx()
            // An outline taller than the piece where the card goes on, so only this piece's own edges show (clipped).
            val top = if (first) stroke / 2 else -corner * 2
            val bottom = if (last) size.height - stroke / 2 else size.height + corner * 2
            drawRoundRect(
                color = line,
                topLeft = Offset(stroke / 2, top),
                size = Size(size.width - stroke, bottom - top),
                cornerRadius = CornerRadius(corner - stroke / 2),
                style = Stroke(stroke),
            )
        }
}
