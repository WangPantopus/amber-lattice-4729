@file:Suppress("MagicNumber", "TooManyFunctions", "LongMethod")

package app.pantopus.android.ui.screens.place.today.magazine.reader

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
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
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import app.pantopus.android.R
import app.pantopus.android.core.routing.ExternalLinks
import app.pantopus.android.data.api.models.aroundyou.StoryCardDto
import app.pantopus.android.data.api.models.aroundyou.StoryHeroDto
import app.pantopus.android.ui.screens.place.today.magazine.EditorialSerif
import app.pantopus.android.ui.screens.place.today.magazine.cannotShow
import app.pantopus.android.ui.screens.place.today.magazine.openOutside
import app.pantopus.android.ui.screens.place.today.magazine.photoCredit
import app.pantopus.android.ui.screens.place.today.magazine.photos
import app.pantopus.android.ui.screens.place.today.magazine.repeats
import app.pantopus.android.ui.screens.place.today.magazine.topicWords
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.ReaderPaperColors
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import com.google.android.gms.maps.GoogleMapOptions
import com.google.android.gms.maps.model.CameraPosition
import com.google.android.gms.maps.model.LatLng
import com.google.android.gms.maps.model.MapStyleOptions
import com.google.maps.android.compose.Circle
import com.google.maps.android.compose.GoogleMap
import com.google.maps.android.compose.MapProperties
import com.google.maps.android.compose.MapUiSettings
import com.google.maps.android.compose.Marker
import com.google.maps.android.compose.rememberCameraPositionState
import com.google.maps.android.compose.rememberMarkerState
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.ln
import kotlin.math.pow

/*
 * The story's visual (`CONTRACT.md` §3.1 `Hero`, §4): a map of where it happens with the viewer's distance, a civic
 * stat card, a licensed or public-domain picture carousel with its credit, or a typographic masthead. Never a gray box:
 * a kind this build doesn't know, or none at all, draws the masthead from the story's own topic and place.
 */

/**
 * The hero for [story]: its [hero] (the read's, with the distance the edition card knew) or the masthead. [wide] is a
 * tablet pane (a taller hero).
 */
@Composable
internal fun StoryHero(
    story: StoryCardDto,
    hero: StoryHeroDto?,
    wide: Boolean,
    modifier: Modifier = Modifier,
) {
    val point = hero?.mapPoint()
    val callout = hero?.callout
    when {
        hero != null && point != null -> MapHero(hero, point.first, point.second, wide, modifier)
        hero != null && hero.kind == StoryHeroDto.KIND_STAT && !hero.value.isNullOrBlank() -> StatHero(hero, modifier)
        hero != null && hero.kind == StoryHeroDto.KIND_MEDIA && hero.photos.isNotEmpty() ->
            MediaHero(hero, wide, modifier) { frame -> StoryMasthead(story, frame) }
        hero != null && hero.kind == StoryHeroDto.KIND_TYPOGRAPHY && !callout.isNullOrBlank() ->
            Masthead(
                eyebrow = hero.eyebrow.orEmpty(),
                // A callout that only says the headline again leaves a slim masthead (the headline is right under it).
                callout = callout.takeUnless { it.repeats(story.headline) },
                caption = hero.caption,
                modifier = modifier,
            )
        else -> StoryMasthead(story, modifier)
    }
}

/** The masthead made from the story's own topic and place: no hero, a kind this build doesn't know, or no photo left. */
@Composable
private fun StoryMasthead(
    story: StoryCardDto,
    modifier: Modifier,
) {
    Masthead(
        eyebrow = listOf("Local brief", story.topicWords).filter { it.isNotBlank() }.joinToString(" · "),
        callout = story.placeLabel.ifBlank { story.topicWords },
        caption = story.rightsBadge.ifBlank { null },
        modifier = modifier,
    )
}

/** A map hero's spot (latitude, longitude); null for another kind, or a map without both. */
private fun StoryHeroDto.mapPoint(): Pair<Double, Double>? {
    val latitude = lat ?: return null
    val longitude = lng ?: return null
    return if (kind == StoryHeroDto.KIND_MAP) latitude to longitude else null
}

/** The read's hero, with the distance the edition's card carried (the story read leaves the viewer's distance out). */
internal fun mergedHero(
    detailHero: StoryHeroDto?,
    cardHero: StoryHeroDto?,
): StoryHeroDto? {
    val base = detailHero ?: return cardHero
    if (cardHero == null || cardHero.kind != base.kind) return base
    return base.copy(
        distanceMiles = base.distanceMiles ?: cardHero.distanceMiles,
        distanceLabel = base.distanceLabel ?: cardHero.distanceLabel,
        attribution = base.attribution ?: cardHero.attribution,
    )
}

private fun ReaderPaperColors.toneColor(tone: String?): Color =
    when (tone) {
        "amber" -> amber
        "red" -> red
        else -> primary
    }

private const val DEFAULT_ZOOM = 14.5f
private const val MIN_ZOOM = 11f
private const val MAX_ZOOM = 16.5f

/** The zoom that shows a radius of [radiusM] metres as about [radiusDp] dp at [latitude]. */
private fun zoomFor(
    radiusM: Double?,
    latitude: Double,
    radiusDp: Float,
): Float {
    if (radiusM == null || radiusM <= 0.0) return DEFAULT_ZOOM
    val metersPerDp = radiusM / radiusDp
    val zoom = ln(cos(latitude * PI / 180.0) * 40_075_016.686 / (256.0 * metersPerDp)) / ln(2.0)
    return zoom.toFloat().coerceIn(MIN_ZOOM, MAX_ZOOM)
}

/** Metres per dp at [zoom] and [latitude]. */
private fun metersPerDp(
    latitude: Double,
    zoom: Float,
): Double = cos(latitude * PI / 180.0) * 40_075_016.686 / (256.0 * 2.0.pow(zoom.toDouble()))

@Composable
private fun MapHero(
    hero: StoryHeroDto,
    lat: Double,
    lng: Double,
    wide: Boolean,
    modifier: Modifier,
) {
    val context = LocalContext.current
    val colors = paper
    var expanded by rememberSaveable { mutableStateOf(false) }
    val height = if (wide) 300.dp else 212.dp
    val ringDp = if (wide) 84f else 64f
    val zoom = zoomFor(hero.radiusM, lat, ringDp)
    val tone = colors.toneColor(hero.tone)
    val shape = RoundedCornerShape(Radii.xl)
    val spoken =
        listOfNotNull(hero.label?.let { "Map of $it" } ?: "Map", hero.distanceLabel, hero.corridorLabel)
            .joinToString(". ")
    // The map, then the pin's credit when the server sends one (an OpenStreetMap landmark: the tiles don't credit it).
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .height(height)
                    .clip(shape)
                    .border(1.dp, colors.border, shape)
                    .background(colors.surfaceSunken)
                    .testTag("storyMap"),
        ) {
            StaticStoryMap(lat, lng, zoom, colors.isDark)
            val ring = hero.radiusM?.let { (it / metersPerDp(lat, zoom)).toFloat() }
            PinOverlay(tone = tone, ringDp = ring, modifier = Modifier.matchParentSize())
            // The whole map is one control: directions to the spot.
            Box(
                modifier =
                    Modifier
                        .matchParentSize()
                        .clickable(role = Role.Button, onClickLabel = "Get directions") { openDirections(context, lat, lng, hero.label) }
                        .semantics { contentDescription = spoken },
            )
            Row(
                modifier = Modifier.align(Alignment.TopStart).padding(Spacing.s3),
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                hero.distanceLabel?.takeIf { it.isNotBlank() }?.let { MapPill(it, dot = tone) }
            }
            // The place and Expand sit above the map's Google logo, which must stay visible (Maps terms).
            Row(
                modifier =
                    Modifier
                        .align(Alignment.BottomStart)
                        .fillMaxWidth()
                        .padding(start = Spacing.s3, end = Spacing.s3, bottom = MAP_LOGO_CLEARANCE),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                Box(modifier = Modifier.weight(1f)) {
                    hero.label?.takeIf { it.isNotBlank() }?.let { label ->
                        Text(
                            text = label,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = if (colors.isDark) colors.ink else colors.surface,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier =
                                Modifier
                                    .clip(RoundedCornerShape(Radii.md))
                                    .background(if (colors.isDark) colors.surfaceRaised else colors.ink.copy(alpha = 0.86f))
                                    .padding(horizontal = Spacing.s3, vertical = 6.dp)
                                    .clearAndSetSemantics { },
                        )
                    }
                }
                Text(
                    text = "Expand",
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.primary,
                    modifier =
                        Modifier
                            .shadow(2.dp, RoundedCornerShape(Radii.md))
                            .clip(RoundedCornerShape(Radii.md))
                            .background(colors.surface)
                            .clickable(role = Role.Button, onClickLabel = "Expand the map") { expanded = true }
                            .padding(horizontal = Spacing.s3, vertical = 6.dp)
                            .testTag("storyReader.mapExpand"),
                )
            }
        }
        hero.attribution?.takeIf { it.isNotBlank() }?.let { credit ->
            Text(
                text = credit,
                fontSize = 11.sp,
                color = colors.inkMuted,
                textAlign = TextAlign.End,
                modifier = Modifier.fillMaxWidth().testTag("storyMapAttribution"),
            )
        }
    }
    if (expanded) {
        ExpandedMap(hero = hero, lat = lat, lng = lng, zoom = zoom, tone = tone, onDismiss = { expanded = false })
    }
}

/** The quiet, still map under the hero (lite mode: one picture, cheap in a pager). */
@Composable
private fun StaticStoryMap(
    lat: Double,
    lng: Double,
    zoom: Float,
    dark: Boolean,
) {
    val context = LocalContext.current
    val camera =
        rememberCameraPositionState(key = "$lat,$lng,$zoom") {
            position = CameraPosition.fromLatLngZoom(LatLng(lat, lng), zoom)
        }
    val options = remember { GoogleMapOptions().liteMode(true) }
    val properties =
        remember(context, dark) {
            MapProperties(
                mapStyleOptions =
                    MapStyleOptions.loadRawResourceStyle(context, if (dark) R.raw.living_night_map_style else R.raw.nearby_map_style),
            )
        }
    GoogleMap(
        modifier = Modifier.fillMaxSize().clearAndSetSemantics { },
        cameraPositionState = camera,
        googleMapOptionsFactory = { options },
        properties = properties,
        uiSettings =
            MapUiSettings(
                compassEnabled = false,
                mapToolbarEnabled = false,
                myLocationButtonEnabled = false,
                rotationGesturesEnabled = false,
                scrollGesturesEnabled = false,
                tiltGesturesEnabled = false,
                zoomControlsEnabled = false,
                zoomGesturesEnabled = false,
            ),
    )
}

/** The pin at the map's centre (the story's spot), with its soft radius ring when the story names one. */
@Composable
private fun PinOverlay(
    tone: Color,
    ringDp: Float?,
    modifier: Modifier,
) {
    val density = LocalDensity.current
    Canvas(modifier = modifier) {
        val centre = Offset(size.width / 2f, size.height / 2f)
        ringDp?.takeIf { it in 6f..900f }?.let { dp ->
            val radius = with(density) { dp.dp.toPx() }
            drawCircle(color = tone.copy(alpha = 0.16f), radius = radius, center = centre)
            val edge = Stroke(width = with(density) { 1.5.dp.toPx() })
            drawCircle(color = tone.copy(alpha = 0.55f), radius = radius, center = centre, style = edge)
        }
        val halo = with(density) { 15.dp.toPx() }
        val dot = with(density) { 8.dp.toPx() }
        drawCircle(color = tone.copy(alpha = 0.28f), radius = halo, center = centre)
        drawCircle(color = Color.White, radius = dot + with(density) { 2.5.dp.toPx() }, center = centre)
        drawCircle(color = tone, radius = dot, center = centre)
    }
}

/** A white pill over the map ("2.1 mi from your area"), with a dot in the pin's colour. */
@Composable
private fun MapPill(
    text: String,
    dot: Color,
) {
    val colors = paper
    Row(
        modifier =
            Modifier
                .shadow(2.dp, RoundedCornerShape(Radii.pill))
                .clip(RoundedCornerShape(Radii.pill))
                .background(colors.surface)
                .padding(horizontal = Spacing.s3, vertical = 6.dp)
                .clearAndSetSemantics { },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(Modifier.size(8.dp).clip(CircleShape).background(dot))
        Text(text = text, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = colors.ink, maxLines = 1)
    }
}

/** "Expand": the map full screen, to pan and zoom, with Directions. */
@Composable
private fun ExpandedMap(
    hero: StoryHeroDto,
    lat: Double,
    lng: Double,
    zoom: Float,
    tone: Color,
    onDismiss: () -> Unit,
) {
    val context = LocalContext.current
    val colors = paper
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(modifier = Modifier.fillMaxSize().background(colors.bg).testTag("storyReader.mapExpanded")) {
            val point = LatLng(lat, lng)
            val camera = rememberCameraPositionState(key = "expanded $lat,$lng") { position = CameraPosition.fromLatLngZoom(point, zoom) }
            val properties =
                remember(context, colors.isDark) {
                    MapProperties(
                        mapStyleOptions =
                            MapStyleOptions.loadRawResourceStyle(
                                context,
                                if (colors.isDark) R.raw.living_night_map_style else R.raw.nearby_map_style,
                            ),
                    )
                }
            GoogleMap(
                modifier = Modifier.fillMaxSize(),
                cameraPositionState = camera,
                properties = properties,
                uiSettings = MapUiSettings(zoomControlsEnabled = true, mapToolbarEnabled = false, myLocationButtonEnabled = false),
            ) {
                Marker(state = rememberMarkerState(position = point), title = hero.label)
                hero.radiusM?.takeIf { it > 0 }?.let { radius ->
                    Circle(center = point, radius = radius, fillColor = tone.copy(alpha = 0.16f), strokeColor = tone, strokeWidth = 3f)
                }
            }
            hero.attribution?.takeIf { it.isNotBlank() }?.let { credit ->
                Text(
                    text = credit,
                    fontSize = 11.sp,
                    color = colors.inkSecondary,
                    modifier =
                        Modifier
                            .align(Alignment.BottomEnd)
                            .navigationBarsPadding()
                            .padding(Spacing.s3)
                            .clip(RoundedCornerShape(Radii.sm))
                            .background(colors.surface.copy(alpha = 0.85f))
                            .padding(horizontal = 6.dp, vertical = 2.dp),
                )
            }
            Row(
                modifier =
                    Modifier
                        .align(Alignment.TopStart)
                        .fillMaxWidth()
                        .statusBarsPadding()
                        .padding(Spacing.s3),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                Text(
                    text = hero.label ?: "Map",
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.ink,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier =
                        Modifier
                            .weight(1f)
                            .shadow(2.dp, RoundedCornerShape(Radii.lg))
                            .clip(RoundedCornerShape(Radii.lg))
                            .background(colors.surface)
                            .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                            .semantics { heading() },
                )
                MapButton(text = "Directions", testTag = "storyMapSheetDirections") { openDirections(context, lat, lng, hero.label) }
                MapButton(text = "Close", testTag = "storyMapClose", onClick = onDismiss)
            }
        }
    }
}

@Composable
private fun MapButton(
    text: String,
    testTag: String,
    onClick: () -> Unit,
) {
    val colors = paper
    Text(
        text = text,
        fontSize = 15.sp,
        fontWeight = FontWeight.SemiBold,
        color = colors.primary,
        modifier =
            Modifier
                .heightIn(min = 44.dp)
                .shadow(2.dp, RoundedCornerShape(Radii.lg))
                .clip(RoundedCornerShape(Radii.lg))
                .background(colors.surface)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(horizontal = Spacing.s3, vertical = 11.dp)
                .testTag(testTag),
    )
}

/** Directions to the spot: Google Maps (app or web), or any map app through `geo:`. */
internal fun openDirections(
    context: Context,
    lat: Double,
    lng: Double,
    label: String?,
) {
    val maps = Uri.parse("https://www.google.com/maps/dir/?api=1&destination=$lat,$lng")
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, maps).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: ActivityNotFoundException) {
        val query = Uri.encode("$lat,$lng" + (label?.let { "($it)" } ?: ""))
        try {
            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("geo:$lat,$lng?q=$query")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: ActivityNotFoundException) {
            // No map app and no browser: the map stays as it is.
        }
    }
}

/** The stat hero's colours for its accent: its ink, its wash and its edge. */
private data class Accent(
    val ink: Color,
    val wash: Color,
    val edge: Color,
)

private fun ReaderPaperColors.accent(name: String?): Accent =
    when (name) {
        "amber" -> Accent(amber, amberTint, amberBorder)
        "emerald" -> Accent(emerald, emeraldTint, emerald.copy(alpha = 0.3f))
        "red" -> Accent(red, redTint, redBorder)
        else -> Accent(primary, primaryTint, primaryTintStrong)
    }

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun StatHero(
    hero: StoryHeroDto,
    modifier: Modifier,
) {
    val colors = paper
    val accent = colors.accent(hero.accent)
    val shape = RoundedCornerShape(Radii.xl)
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(accent.wash)
                .border(1.dp, accent.edge, shape)
                .padding(Spacing.s5)
                .semantics(mergeDescendants = true) { }
                .testTag("storyReader.hero"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        hero.eyebrow?.takeIf { it.isNotBlank() }?.let {
            Text(
                text = it.uppercase(),
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 0.12.em,
                color = accent.ink,
            )
        }
        // "9 PM – 5 AM" draws large; a longer value ("Wed, Dec 2 · 5:30 PM") a size smaller, so it stays on one line.
        val wordy = hero.value.orEmpty().length > STAT_SHORT_VALUE
        Text(
            text = hero.value.orEmpty(),
            fontFamily = EditorialSerif,
            fontWeight = FontWeight.Medium,
            fontSize = if (wordy) 30.sp else 38.sp,
            lineHeight = if (wordy) 36.sp else 44.sp,
            letterSpacing = (-0.02).em,
            color = colors.ink,
        )
        hero.subValue?.takeIf { it.isNotBlank() }?.let {
            Text(text = it, fontSize = 15.sp, lineHeight = 21.sp, color = colors.inkSecondary)
        }
        if (hero.chips.isNotEmpty()) {
            FlowRow(
                modifier = Modifier.padding(top = Spacing.s1),
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                verticalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                hero.chips.filter { it.isNotBlank() }.forEach { chip ->
                    Text(
                        text = chip,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        color = colors.inkStrong,
                        modifier =
                            Modifier
                                .clip(RoundedCornerShape(Radii.pill))
                                .background(colors.surface)
                                .border(1.dp, colors.border, RoundedCornerShape(Radii.pill))
                                .padding(horizontal = Spacing.s3, vertical = 6.dp),
                    )
                }
            }
        }
    }
}

/**
 * The photo hero (CONTRACT §7b): the outlets' pictures, hotlinked, in a carousel, with "Photo: <Outlet> · Shown from
 * <domain>" under it. The photo and its credit open the article it comes from outside the app (Custom Tabs) when the
 * server sends its `link`. A photo that can't be shown drops out; with none left, [fallback] takes the same room.
 */
@Composable
private fun MediaHero(
    hero: StoryHeroDto,
    wide: Boolean,
    modifier: Modifier,
    fallback: @Composable (Modifier) -> Unit,
) {
    val colors = paper
    val context = LocalContext.current
    val height = if (wide) 320.dp else 220.dp
    var failed by remember(hero.items) { mutableStateOf(emptySet<String>()) }
    // Web addresses only, each photo once (the server doesn't de-duplicate a source's images): the pager's keys stay unique.
    val items = remember(hero.items, failed) { hero.photos.filterNot { it.url in failed } }
    if (items.isEmpty()) {
        fallback(modifier.height(height))
        return
    }
    val pager = rememberPagerState { items.size }
    val shape = RoundedCornerShape(Radii.xl)
    Column(modifier = modifier.fillMaxWidth().testTag("storyReader.hero"), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        HorizontalPager(
            state = pager,
            modifier = Modifier.fillMaxWidth().height(height).clip(shape).background(colors.surfaceSunken),
            key = { index -> "${index}_${items[index].url}" },
        ) { page ->
            val item = items[page]
            val opens = ExternalLinks.isWeb(item.link)
            AsyncImage(
                model = item.url,
                contentDescription = item.alt.ifBlank { "Photo ${page + 1} of ${items.size}" },
                contentScale = ContentScale.Crop,
                onError = { if (it.cannotShow()) failed = failed + item.url },
                modifier =
                    Modifier
                        .fillMaxSize()
                        .then(
                            if (opens) {
                                Modifier
                                    .clickable(role = Role.Button, onClickLabel = "Open the photo's article") {
                                        openOutside(context, item.link)
                                    }.testTag("storyReader.photoLink")
                            } else {
                                Modifier
                            },
                        ),
            )
        }
        val item = items[pager.currentPage.coerceIn(items.indices)]
        val opens = ExternalLinks.isWeb(item.link)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            // "Photo: KGW News · Shown from kgw.com ↗": the arrow follows the last word, also when the credit wraps.
            val credit = listOfNotNull(photoCredit(item.credit), item.license.takeIf { it.isNotBlank() }).joinToString(" · ")
            Text(
                text =
                    buildAnnotatedString {
                        append(credit)
                        if (opens) {
                            append(" ")
                            appendInlineContent(CREDIT_ARROW, "↗")
                        }
                    },
                inlineContent = if (opens) creditArrow(colors.primary) else emptyMap(),
                fontSize = 12.sp,
                lineHeight = 18.sp,
                color = if (opens) colors.inkSecondary else colors.inkMuted,
                modifier =
                    Modifier
                        .weight(1f)
                        .then(
                            if (opens) {
                                Modifier
                                    .heightIn(min = 32.dp)
                                    .clickable(role = Role.Button, onClickLabel = "Open the photo's article") {
                                        openOutside(context, item.link)
                                    }.wrapContentHeight(Alignment.CenterVertically)
                            } else {
                                Modifier
                            },
                        ).testTag("storyReader.photoCredit"),
            )
            if (items.size > 1) PageDots(count = items.size, current = pager.currentPage)
        }
    }
}

private const val CREDIT_ARROW = "creditArrow"

/** The ↗ after a photo credit that opens the photo's article (an icon placed in the text, so it follows the last word). */
private fun creditArrow(tint: Color): Map<String, InlineTextContent> =
    mapOf(
        CREDIT_ARROW to
            InlineTextContent(Placeholder(14.sp, 14.sp, PlaceholderVerticalAlign.TextCenter)) {
                PantopusIconImage(icon = PantopusIcon.ArrowUpRight, contentDescription = null, size = 14.dp, tint = tint)
            },
    )

@Composable
private fun PageDots(
    count: Int,
    current: Int,
) {
    val colors = paper
    Row(
        horizontalArrangement = Arrangement.spacedBy(5.dp),
        modifier = Modifier.clearAndSetSemantics { contentDescription = "Photo ${current + 1} of $count" },
    ) {
        repeat(count) { index ->
            Box(
                Modifier
                    .size(if (index == current) 7.dp else 6.dp)
                    .clip(CircleShape)
                    .background(if (index == current) colors.primary else colors.border),
            )
        }
    }
}

/**
 * The typographic masthead: a deep wash with an eyebrow, a large serif callout and a caption; without a callout (it only
 * repeated the headline) a slim band of the eyebrow and the caption. A [modifier] with a height (a photo's frame) centres
 * the words in it.
 */
@Composable
private fun Masthead(
    eyebrow: String,
    callout: String?,
    caption: String?,
    modifier: Modifier,
) {
    val colors = paper
    val shape = RoundedCornerShape(Radii.xl)
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(Brush.linearGradient(listOf(colors.mastheadTop, colors.mastheadBottom)))
                .padding(horizontal = Spacing.s6, vertical = if (callout != null) Spacing.s6 else Spacing.s4)
                .semantics(mergeDescendants = true) { }
                .testTag("storyReader.hero"),
        verticalArrangement = Arrangement.spacedBy(if (callout != null) Spacing.s3 else Spacing.s2, Alignment.CenterVertically),
    ) {
        if (eyebrow.isNotBlank()) {
            Text(
                text = eyebrow.uppercase(),
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 0.14.em,
                color = colors.mastheadEyebrow,
            )
        }
        callout?.let {
            Text(
                text = it,
                fontFamily = EditorialSerif,
                fontWeight = FontWeight.Medium,
                fontSize = 32.sp,
                lineHeight = 38.sp,
                letterSpacing = (-0.02).em,
                color = colors.mastheadInk,
                modifier = Modifier.widthIn(max = MASTHEAD_MEASURE),
            )
        }
        caption?.takeIf { it.isNotBlank() }?.let {
            Text(text = it, fontSize = 15.sp, lineHeight = 21.sp, color = colors.mastheadInk.copy(alpha = 0.82f))
        }
    }
}

private val MASTHEAD_MEASURE: Dp = 560.dp

/** Room under the map hero's labels for the Google logo in the map's bottom corner (as the magazine's lead card). */
private val MAP_LOGO_CLEARANCE: Dp = 34.dp

/** A stat value up to this many characters draws at the large size. */
private const val STAT_SHORT_VALUE = 13
