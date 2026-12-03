package app.pantopus.android.ui.screens.place.today.magazine

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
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
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.routing.ExternalLinks
import app.pantopus.android.data.api.models.aroundyou.StoryCardDto
import app.pantopus.android.data.api.models.aroundyou.StoryHeroDto
import app.pantopus.android.data.api.models.aroundyou.StoryThumbnailDto
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage

/*
 * Outlet pictures on Around you's cards (`CONTRACT.md` §7b, founder 2026-12-03): a story's picture on its row tile, its
 * shelf card, the lead card and the "Top local briefs" rows, always hotlinked from the outlet's own address (never copied
 * or resized) and credited for TalkBack. While a picture loads its tile keeps its place; one that can't be shown leaves the
 * tile in place with today's face (the map's distance, the stat) or the topic's glyph, never a broken box. Twins: iOS
 * `AroundYouMagazineCards.swift`, web `components/hub/around-you/`.
 */

/** The story's picture: its `thumbnail`, or (from a server older than §7b) its photo hero's first picture. Web addresses only. */
internal val StoryCardDto.picture: StoryThumbnailDto?
    get() =
        thumbnail.shown
            ?: hero
                ?.takeIf { it.kind == StoryHeroDto.KIND_MEDIA }
                ?.photos
                ?.firstOrNull()
                ?.let { StoryThumbnailDto(url = it.url, credit = it.credit) }

/** A picture the app can show: a web address ([ExternalLinks]); null otherwise. */
internal val StoryThumbnailDto?.shown: StoryThumbnailDto?
    get() = this?.takeIf { ExternalLinks.isWeb(it.url) }

/** "Photo: The Columbian": the server's credit as it comes, with "Photo: " added only when it doesn't say so; null when blank. */
internal fun photoCredit(credit: String?): String? {
    val text = credit?.trim().orEmpty()
    return when {
        text.isEmpty() -> null
        text.startsWith("Photo", ignoreCase = true) -> text
        else -> "Photo: $text"
    }
}

/** The topic's glyph for a tile whose picture couldn't be shown (iOS `topicIcon`); an unknown topic gets the megaphone. */
internal fun topicIcon(topic: String?): PantopusIcon =
    when (topic) {
        "roads" -> PantopusIcon.Car
        "politics" -> PantopusIcon.Landmark
        "kids" -> PantopusIcon.GraduationCap
        "business" -> PantopusIcon.Briefcase
        "crime" -> PantopusIcon.ShieldAlert
        "sports" -> PantopusIcon.Flag
        "events" -> PantopusIcon.CalendarDays
        else -> PantopusIcon.Megaphone
    }

/**
 * [picture] in a [size] tile, rounded like the row's tile; TalkBack reads its credit. While it loads, the tile's plain
 * surface holds its place, and a picture that can't be shown draws [fallback] (the same size) in that place instead.
 */
@Composable
internal fun PictureTile(
    picture: StoryThumbnailDto,
    size: Dp,
    tag: String,
    fallback: @Composable () -> Unit,
) {
    // Kept with the list's saved state, so a broken picture isn't asked for again each time its row scrolls back in.
    var failed by rememberSaveable(picture.url) { mutableStateOf(false) }
    if (failed) {
        fallback()
        return
    }
    val shape = RoundedCornerShape(Radii.lg)
    AsyncImage(
        model = picture.url,
        contentDescription = photoCredit(picture.credit) ?: "Photo",
        contentScale = ContentScale.Crop,
        onError = { failed = true },
        modifier =
            Modifier
                .size(size)
                .clip(shape)
                .background(PantopusColors.appSurfaceRaised)
                .border(1.dp, PantopusColors.appBorder, shape)
                .testTag(tag),
    )
}

/** A tile with a glyph and a word under it (decorative), where a picture couldn't be shown. */
@Composable
internal fun GlyphTile(
    icon: PantopusIcon,
    word: String?,
    size: Dp,
    tint: Color = PantopusColors.primary600,
) {
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier =
            Modifier
                .size(size)
                .clip(shape)
                .background(PantopusColors.appSurfaceRaised)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(Spacing.s1)
                .clearAndSetSemantics {},
        verticalArrangement = Arrangement.spacedBy(3.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 20.dp, tint = tint)
        word?.takeIf { it.isNotBlank() }?.let {
            Text(
                it,
                fontSize = 10.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appTextMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** [story]'s glyph tile: its topic's icon in the topic's colour, and the topic's first word ("Politics"). */
@Composable
internal fun StoryGlyphTile(
    story: StoryCardDto,
    size: Dp,
) {
    GlyphTile(icon = topicIcon(story.topic), word = story.topicWords.substringBefore(' '), size = size, tint = story.topicColor())
}
