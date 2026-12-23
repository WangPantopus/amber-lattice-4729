@file:Suppress("LongMethod", "LongParameterList", "MagicNumber", "MatchingDeclarationName", "TooManyFunctions")

package app.pantopus.android.ui.screens.profile.sources

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.PointMode
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.SkyPalette
import app.pantopus.android.ui.theme.WallPalette
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

/*
 * "On Maria's wall": what a person has made and what people wrote about them, hung at the front of their page
 * (2026-12-23). The server hangs it from what this viewer may see anyway. The light is the time of day over the person's
 * city: a window by day, low sun at dawn and in the evening, picture lamps at night. You walk along it sideways; a frame
 * opens what it shows. The frames are in ProfileWallFrames.kt. The web's Wall.tsx and iOS's ProfileWall.swift draw the
 * same wall.
 */

/** What every part of the wall draws with. */
internal class WallLook(
    val light: SkyPalette.Phase,
    /** How much the reader's font size grows what is written on the wall, up to 1.65. */
    val scale: Float,
) {
    val colors = WallPalette.wall(light)
    val night = light == SkyPalette.Phase.NIGHT

    /** The room between the rail and the labels. */
    val hang: Dp = 254.dp * minOf(scale, 1.45f)
}

/** The page's own side inset and gap (ProfileSourcesFrame), which the wall runs over: it goes edge to edge. */
private val PAGE_INSET = 16.dp
private val PAGE_TOP_GAP = 12.dp

private val WALK_INSET = 28.dp
private val WALK_GAP = 30.dp
private val EMPTY_PLACE = 154.dp

/** Letters and labels grow with the reader's font size to here; the piece and the full list go on from there. */
private const val MOST_FONT_SCALE = 1.65f

@Composable
internal fun ProfileWallBlock(
    block: ProfileBlock.Wall,
    rings: ProfileRings,
    onOpen: (ProfilePageLink?) -> (() -> Unit)?,
    /** Your own page: the empty place opens "Add a piece"; null for anyone else, and in a preview. */
    onAdd: (() -> Unit)?,
    /** The wall is the first thing under the tabs: it sits flush against them. */
    opensPage: Boolean,
    readAt: Long,
) {
    val density = LocalDensity.current
    val fontScale = density.fontScale.coerceAtMost(MOST_FONT_SCALE)
    val look = remember(block.light, fontScale) { WallLook(profileSky(block.light).phase, fontScale.coerceAtLeast(1f)) }
    // A picture that didn't load takes its frame down with it, until the page is read again.
    var gone by remember(block, readAt) { mutableStateOf(emptySet<String>()) }
    val frames = block.frames.filter { it.id !in gone }
    val add = block.add?.takeIf { onAdd != null }
    // The empty place was tapped: the next new picture is the one hung from there.
    var asked by remember { mutableStateOf(false) }
    val fresh = freshPicture(frames.filter { it.kind == WallFrameKind.Picture }.map { it.id }, own = add != null, asked = asked)
    // The rings alone would only repeat the header.
    if (add == null && frames.none { it.kind != WallFrameKind.Rings }) return
    CompositionLocalProvider(LocalDensity provides Density(density.density, fontScale)) {
        Column(
            modifier =
                Modifier
                    .edgeToEdge(PAGE_INSET, if (opensPage) PAGE_TOP_GAP else 0.dp)
                    .plaster(look.light, look.colors.paint)
                    .testTag("profileSources.wall"),
        ) {
            WallTop(block, look, onOpen)
            Rail(look)
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clipToBounds()
                        .horizontalScroll(rememberScrollState())
                        .padding(start = WALK_INSET, end = WALK_INSET, bottom = 22.dp),
                horizontalArrangement = Arrangement.spacedBy(WALK_GAP),
            ) {
                frames.forEachIndexed { index, frame ->
                    WallSpot(frame, rings, look, index, onOpen(frame.link), comesIntoView = frame.id == fresh) { gone = gone + frame.id }
                }
                if (add != null && onAdd != null) {
                    EmptyPlace(add, look) {
                        asked = true
                        onAdd()
                    }
                    if (frames.isEmpty()) {
                        block.note?.let {
                            Box(Modifier.width(introWidth(look)).height(look.hang), contentAlignment = Alignment.CenterStart) {
                                Text(it, style = SourcesType.body.copy(color = look.colors.ink))
                            }
                        }
                    }
                }
            }
            if (add != null && frames.isNotEmpty()) {
                block.note?.let {
                    Text(
                        text = it,
                        style = SourcesType.caption.copy(color = look.colors.ink.copy(alpha = 0.88f)),
                        modifier = Modifier.padding(start = 20.dp, end = 20.dp, bottom = 16.dp),
                    )
                }
            }
        }
    }
}

/** The words beside the empty place: as wide as the phone leaves them, unless that is too narrow to read. */
@Composable
private fun introWidth(look: WallLook): Dp {
    val most = 190.dp * look.scale
    val room = LocalConfiguration.current.screenWidthDp.dp - WALK_INSET * 2 - EMPTY_PLACE * look.scale - WALK_GAP
    return if (room < 110.dp) most else minOf(most, room)
}

/**
 * The picture just hung from the empty place of your own wall, to bring into view: you were past the last frame. Any
 * other change (one that fills the place of a picture taken down, one added on the web) is null, and the wall and the
 * page stay where they are.
 */
@Composable
private fun freshPicture(
    pictures: List<String>,
    own: Boolean,
    asked: Boolean,
): String? {
    var hung by remember { mutableStateOf<List<String>?>(null) }
    var fresh by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(pictures, own) {
        if (!own) return@LaunchedEffect
        val was = hung
        hung = pictures
        val new = was?.let { before -> pictures.firstOrNull { it !in before } }
        fresh = new?.takeUnless { !asked || (it == pictures.last() && was.any { old -> old !in pictures }) }
    }
    return fresh
}

@Composable
private fun WallTop(
    block: ProfileBlock.Wall,
    look: WallLook,
    onOpen: (ProfilePageLink?) -> (() -> Unit)?,
) {
    Row(
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 20.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            text = block.title.orEmpty().uppercase(),
            style = SourcesType.over.copy(color = look.colors.ink.copy(alpha = 0.9f)),
            modifier =
                Modifier.weight(1f).semantics {
                    heading()
                    contentDescription = block.title.orEmpty()
                },
        )
        block.more?.let { more ->
            val open = onOpen(more.link)
            if (open != null) {
                Box(
                    modifier =
                        Modifier
                            .heightIn(min = 48.dp)
                            .clickable(role = Role.Button, onClick = open)
                            .testTag("profileSources.wall.more"),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(more.text, style = SourcesType.link.copy(color = look.colors.ink))
                }
            }
        }
    }
}

/** The picture rail, in brass. */
@Composable
private fun Rail(look: WallLook) {
    val rail = look.colors.rail
    Box(
        Modifier
            .fillMaxWidth()
            .height(3.dp)
            .wallShadow(look.colors.shade.copy(alpha = 0.28f), 3.dp, 0.dp, 2.dp)
            .background(Brush.verticalGradient(listOf(lerp(rail, Color.White, 0.38f), rail, lerp(rail, Color.Black, 0.4f)))),
    )
}

/** One frame on the shared eye-line, its label under it. It settles on its wires as the page opens, after the one before. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun WallSpot(
    frame: WallFrame,
    rings: ProfileRings,
    look: WallLook,
    index: Int,
    open: (() -> Unit)?,
    comesIntoView: Boolean,
    onGone: () -> Unit,
) {
    val view = remember { BringIntoViewRequester() }
    var size by remember { mutableStateOf(IntSize.Zero) }
    val inset = with(LocalDensity.current) { WALK_INSET.toPx() }
    LaunchedEffect(comesIntoView) {
        if (!comesIntoView) return@LaunchedEffect
        // Once it has been laid out, and clear of the phone's edge as the first frame is.
        val laid = snapshotFlow { size }.first { it != IntSize.Zero }
        view.bringIntoView(Rect(-inset, 0f, laid.width + inset, laid.height.toFloat()))
    }
    // Follows the phone's "remove animations": it is simply there.
    val arrive = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        delay(index.coerceAtMost(5) * 70L)
        arrive.animateTo(1f, spring(dampingRatio = 0.5f, stiffness = Spring.StiffnessLow))
    }
    val spoken = frame.spoken()
    Column(
        modifier =
            Modifier
                .bringIntoViewRequester(view)
                .onSizeChanged { size = it }
                .graphicsLayer {
                    transformOrigin = TransformOrigin(0.5f, 0f)
                    rotationZ = (1f - arrive.value) * -1.6f
                    alpha = arrive.value.coerceIn(0f, 1f)
                    clip = false
                }.then(
                    if (open != null) {
                        Modifier.clickable(
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null,
                            role = Role.Button,
                            onClick = open,
                        )
                    } else {
                        Modifier
                    },
                ).semantics(mergeDescendants = true) { contentDescription = spoken }
                .testTag("profileSources.wall.${frame.kind.key}.$index"),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        // Said once, in [spoken].
        Box(Modifier.height(look.hang).clearAndSetSemantics { }, contentAlignment = Alignment.Center) {
            WallHanging(frame, rings, look, index, lit = { arrive.value.coerceIn(0f, 1f) }, onGone = onGone)
        }
        Box(Modifier.clearAndSetSemantics { }) { WallLabel(frame, look) }
    }
}

/** Read aloud: the title and year (or a letter's words and writer), then how we know it. */
private fun WallFrame.spoken(): String {
    val what =
        when (kind) {
            WallFrameKind.Letter -> listOf(text.orEmpty(), writer())
            WallFrameKind.Certificate -> listOf(title, text.orEmpty())
            WallFrameKind.Picture, WallFrameKind.Rings -> listOf(listOfNotNull(title, whenText).joinToString(", "))
        }
    return (what + inkHow(ink, how)).filter { it.isNotBlank() }.joinToString(". ") { it.trimEnd('.') }
}

/** The owner's empty place at the end of the wall. */
@Composable
private fun EmptyPlace(
    text: String,
    look: WallLook,
    onAdd: () -> Unit,
) {
    Box(Modifier.height(look.hang), contentAlignment = Alignment.Center) {
        Column(
            modifier =
                Modifier
                    .width(EMPTY_PLACE * look.scale)
                    .heightIn(min = 180.dp)
                    .drawWithCache {
                        val stroke = Stroke(1.5.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(5.dp.toPx(), 4.dp.toPx())))
                        onDrawBehind {
                            drawRoundRect(look.colors.ink.copy(alpha = 0.55f), cornerRadius = CornerRadius(3.dp.toPx()), style = stroke)
                        }
                    }.clickable(role = Role.Button, onClick = onAdd)
                    .padding(12.dp)
                    .testTag("profileSources.wall.add"),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically),
        ) {
            PantopusIconImage(icon = PantopusIcon.Plus, contentDescription = null, size = 24.dp, tint = look.colors.ink)
            Text(
                text = text,
                style = SourcesType.rowTitle.copy(color = look.colors.ink, fontWeight = FontWeight.SemiBold, fontSize = 14.sp),
                textAlign = TextAlign.Center,
            )
        }
    }
}

/** Runs over the page's side inset, and [up] over the gap above, so the wall reaches both edges and the tabs. */
private fun Modifier.edgeToEdge(
    side: Dp,
    up: Dp,
): Modifier =
    layout { measurable, constraints ->
        val extra = side.roundToPx()
        val lift = up.roundToPx()
        val width = constraints.maxWidth + extra * 2
        val placeable = measurable.measure(constraints.copy(minWidth = width, maxWidth = width))
        layout(constraints.maxWidth, (placeable.height - lift).coerceAtLeast(0)) { placeable.place(-extra, -lift) }
    }

// ---------- the plaster and the light on it ----------

/** A still picture, kept while its size stays: only the frames move. */
private fun Modifier.plaster(
    light: SkyPalette.Phase,
    paint: Color,
): Modifier =
    drawWithCache {
        val specks = grain(size)
        onDrawBehind {
            drawRect(paint)
            when (light) {
                SkyPalette.Phase.DAY -> daylight()
                SkyPalette.Phase.DAWN -> dawnLight()
                SkyPalette.Phase.DUSK -> eveningLight()
                SkyPalette.Phase.NIGHT ->
                    fade(0f to WallPalette.nightTop, 0.4f to WallPalette.nightTop.copy(alpha = 0f), 1f to WallPalette.nightFoot)
            }
            drawPoints(
                points = specks,
                pointMode = PointMode.Points,
                color = Color.Black.copy(alpha = if (light == SkyPalette.Phase.NIGHT) 0.09f else 0.045f),
                strokeWidth = 1.dp.toPx(),
            )
        }
    }

/** The sun through a window: two panes across the wall, and a glow at the corner they come from. */
private fun DrawScope.daylight() {
    val pane = WallPalette.windowLight
    glow(
        Offset(0.12f, -0.1f),
        Size(1.2f, 1.1f),
        0f to WallPalette.dayGlow,
        0.34f to WallPalette.dayGlow.copy(alpha = 0.5f),
        0.68f to WallPalette.dayGlow.copy(alpha = 0f),
    )
    val (start, end) = angled(112.0)
    drawRect(
        Brush.linearGradient(
            0.13f to pane.copy(alpha = 0f),
            0.16f to pane.copy(alpha = 0.78f),
            0.27f to pane.copy(alpha = 0.78f),
            0.285f to pane.copy(alpha = 0.18f),
            0.3f to pane.copy(alpha = 0.18f),
            0.315f to pane.copy(alpha = 0.7f),
            0.42f to pane.copy(alpha = 0.7f),
            0.47f to pane.copy(alpha = 0f),
            start = start,
            end = end,
        ),
    )
    fade(0.58f to WallPalette.dayFoot.copy(alpha = 0f), 1f to WallPalette.dayFoot.copy(alpha = 0.13f))
}

private fun DrawScope.dawnLight() {
    glow(
        Offset(0f, 0.78f),
        Size(1.1f, 1.2f),
        0f to WallPalette.dawnGlow,
        0.3f to WallPalette.dawnGlow.copy(alpha = 0.55f),
        0.66f to WallPalette.dawnGlow.copy(alpha = 0f),
    )
    fade(
        0f to WallPalette.dawnTop.copy(alpha = 0.22f),
        0.55f to WallPalette.dawnTop.copy(alpha = 0f),
        1f to WallPalette.dawnFoot.copy(alpha = 0.12f),
    )
}

private fun DrawScope.eveningLight() {
    glow(
        Offset(1.04f, 0.7f),
        Size(1.2f, 1.3f),
        0f to WallPalette.duskGlow.copy(alpha = 0.8f),
        0.34f to WallPalette.duskGlow.copy(alpha = 0.38f),
        0.7f to WallPalette.duskGlow.copy(alpha = 0f),
    )
    fade(
        0f to WallPalette.duskTop.copy(alpha = 0.42f),
        0.62f to WallPalette.duskTop.copy(alpha = 0f),
        1f to WallPalette.duskFoot.copy(alpha = 0.35f),
    )
}

/** Top to bottom. */
private fun DrawScope.fade(vararg stops: Pair<Float, Color>) {
    drawRect(Brush.verticalGradient(*stops))
}

/** Light spreading from a point (parts of the wall), [reach] of the wall's width and height wide. */
private fun DrawScope.glow(
    at: Offset,
    reach: Size,
    vararg stops: Pair<Float, Color>,
) {
    val center = Offset(size.width * at.x, size.height * at.y)
    val radius = size.width * reach.width
    val squash = (size.height * reach.height) / radius
    if (radius <= 0f || squash <= 0f) return
    withTransform({
        translate(center.x, center.y)
        scale(1f, squash, Offset.Zero)
    }) {
        drawRect(
            brush = Brush.radialGradient(*stops, center = Offset.Zero, radius = radius),
            topLeft = Offset(-center.x, -center.y / squash),
            size = Size(size.width, size.height / squash),
        )
    }
}

/** The two ends of a gradient at a CSS angle (0 up, clockwise), as the web draws it. */
private fun DrawScope.angled(degrees: Double): Pair<Offset, Offset> {
    val angle = Math.toRadians(degrees)
    val dx = sin(angle).toFloat()
    val dy = -cos(angle).toFloat()
    val half = (abs(size.width * dx) + abs(size.height * dy)) / 2
    return Offset(center.x - dx * half, center.y - dy * half) to Offset(center.x + dx * half, center.y + dy * half)
}

/** A very fine grain, so the wall isn't a flat colour. The same specks every time. */
private fun Density.grain(size: Size): List<Offset> {
    var state = 41L

    fun next(): Float {
        state = state * 6364136223846793005L + 1442695040888963407L
        return (state ushr 33).toFloat() / (1L shl 31).toFloat()
    }
    val area = size.width.toDp().value * size.height.toDp().value
    return List((area / 110f).toInt().coerceIn(0, 1400)) { Offset(next() * size.width, next() * size.height) }
}
