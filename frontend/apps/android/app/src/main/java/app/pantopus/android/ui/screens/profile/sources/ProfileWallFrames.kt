@file:Suppress("LongMethod", "LongParameterList", "MagicNumber", "TooManyFunctions")

package app.pantopus.android.ui.screens.profile.sources

import android.os.Build
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.WallPalette
import coil.compose.AsyncImage
import coil.request.ImageRequest
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/*
 * What hangs on the wall (ProfileWall.kt). A frame is told by its ink: Said is a print pinned up by its owner, Signed a
 * brass frame, Seen a solid one, and the word is always on the label too. A picture keeps its own shape, so nothing is
 * cropped to fit a pattern.
 */

/** One thing on the eye-line: its wires, its frame and, at night, its lamp and the pool of light under it. */
@Composable
internal fun WallHanging(
    frame: WallFrame,
    rings: ProfileRings,
    look: WallLook,
    index: Int,
    /** 0 to 1 as the frame arrives: the lamp comes on with it. */
    lit: () -> Float,
    onGone: () -> Unit,
) {
    val colors = look.colors
    Box(
        modifier =
            Modifier.fillMaxHeight().drawBehind {
                if (look.night) lampPool(lit())
                if (frame.ink != ProfileInk.Said) {
                    // Two wires from the rail to the frame's upper corners; the frame hides where they end.
                    for (x in listOf(0.2f, 0.8f)) {
                        drawLine(
                            colors.ink.copy(alpha = 0.36f),
                            Offset(size.width / 2, 0f),
                            Offset(size.width * x, size.height * 0.3f),
                            0.8.dp.toPx(),
                        )
                    }
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        if (frame.ink == ProfileInk.Said) {
            Box(Modifier.rotate(if (index % 2 == 0) -1.1f else 1f), contentAlignment = Alignment.TopCenter) {
                Box(
                    Modifier
                        .wallShadow(colors.shade.copy(alpha = 0.32f), 14.dp, colors.fallX, colors.fallY)
                        .wallShadow(colors.shade.copy(alpha = 0.28f), 3.dp, 1.dp, 2.dp)
                        .background(WallPalette.photoPaper)
                        .padding(start = 9.dp, top = 9.dp, end = 9.dp, bottom = if (frame.kind == WallFrameKind.Picture) 26.dp else 9.dp),
                ) { Hung(frame, rings, look, index, onGone) }
                Pin(colors.shade)
            }
        } else {
            val signed = frame.ink == ProfileInk.Signed
            Box(contentAlignment = Alignment.TopCenter) {
                Box(
                    Modifier
                        .wallShadow(colors.shade.copy(alpha = 0.42f), 18.dp, colors.fallX, colors.fallY)
                        .wallShadow(colors.shade.copy(alpha = 0.35f), 4.dp, colors.fallX * 0.3f, colors.fallY * 0.3f)
                        .background(
                            Brush.linearGradient(
                                colorStops = if (signed) WallPalette.brass else WallPalette.wood,
                                start = Offset.Zero,
                                end = Offset.Infinite,
                            ),
                        ).lamplight(look.night)
                        .padding(if (signed) 6.dp else 7.dp),
                ) {
                    if (frame.kind == WallFrameKind.Picture) {
                        // A framed picture has its mat; paper goes into the frame as it is.
                        Box(
                            Modifier
                                .background(WallPalette.mat)
                                .border(1.dp, Color.Black.copy(alpha = 0.16f))
                                .padding(10.dp)
                                .background(WallPalette.matEdge)
                                .padding(3.dp),
                        ) { Hung(frame, rings, look, index, onGone) }
                    } else {
                        Hung(frame, rings, look, index, onGone)
                    }
                }
                if (look.night) Lamp(frame.kind, look, lit)
            }
        }
    }
}

@Composable
private fun Hung(
    frame: WallFrame,
    rings: ProfileRings,
    look: WallLook,
    index: Int,
    onGone: () -> Unit,
) {
    when (frame.kind) {
        WallFrameKind.Picture -> frame.pictureUrl?.let { WallPicture(it, first = index == 0, onGone = onGone) }
        WallFrameKind.Letter -> WallLetter(frame, look.scale)
        WallFrameKind.Certificate -> WallCertificate(frame, look.scale)
        WallFrameKind.Rings -> WallRingsPrint(rings, frame.text, look.scale)
    }
}

/** A soft shadow that falls the way the light does (drawn from Android 9 up; older phones do without). */
internal fun Modifier.wallShadow(
    color: Color,
    blur: Dp,
    x: Dp,
    y: Dp,
): Modifier =
    drawBehind {
        drawIntoCanvas { canvas ->
            val paint =
                android.graphics.Paint().apply {
                    isAntiAlias = true
                    this.color = android.graphics.Color.TRANSPARENT
                    // The web's blur is twice a Gaussian's radius.
                    setShadowLayer(blur.toPx() / 1.6f, x.toPx(), y.toPx(), color.toArgb())
                }
            canvas.nativeCanvas.drawRect(0f, 0f, size.width, size.height, paint)
        }
    }

/** Lamp light over the frame and what is in it. */
private fun Modifier.lamplight(on: Boolean): Modifier =
    if (!on || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
        this
    } else {
        drawWithContent {
            drawContent()
            drawRect(
                Brush.verticalGradient(
                    0f to WallPalette.lampGlow.copy(alpha = 0.4f),
                    0.38f to WallPalette.lampGlow.copy(alpha = 0.1f),
                    1f to WallPalette.nightFoot.copy(alpha = 0.2f),
                ),
                blendMode = BlendMode.Softlight,
            )
        }
    }

private fun DrawScope.lampPool(lit: Float) {
    val radius = size.width * 0.76f
    val squash = size.height * 0.79f / radius
    if (radius <= 0f || lit <= 0f) return
    withTransform({
        translate(size.width / 2, size.height * 0.38f)
        scale(1f, squash, Offset.Zero)
    }) {
        drawCircle(
            Brush.radialGradient(
                0f to WallPalette.lamp.copy(alpha = 0.46f * lit),
                0.46f to WallPalette.lamp.copy(alpha = 0.17f * lit),
                1f to WallPalette.lamp.copy(alpha = 0f),
                center = Offset.Zero,
                radius = radius,
            ),
            radius = radius,
            center = Offset.Zero,
        )
    }
}

/** The picture lamp on the frame's upper edge. */
@Composable
private fun Lamp(
    kind: WallFrameKind,
    look: WallLook,
    lit: () -> Float,
) {
    val width =
        when (kind) {
            WallFrameKind.Picture -> 96.dp
            WallFrameKind.Letter, WallFrameKind.Certificate -> 86.dp * look.scale
            WallFrameKind.Rings -> 74.dp * look.scale
        }
    Canvas(Modifier.offset(y = (-15).dp).size(width, 12.dp).graphicsLayer { alpha = lit() }) {
        val stem = 3.dp.toPx()
        drawRect(WallPalette.lampBrass[1], Offset((size.width - stem) / 2, 0f), Size(stem, 8.dp.toPx()))
        val top = 6.dp.toPx()
        val round = 3.dp.toPx()
        drawIntoCanvas { canvas ->
            val glow =
                android.graphics.Paint().apply {
                    isAntiAlias = true
                    color = WallPalette.lampBrass[1].toArgb()
                    setShadowLayer(9.dp.toPx(), 0f, 3.dp.toPx(), WallPalette.lampGlow.copy(alpha = 0.75f).toArgb())
                }
            canvas.nativeCanvas.drawRoundRect(0f, top, size.width, size.height, round, round, glow)
        }
        drawRoundRect(
            brush = Brush.verticalGradient(WallPalette.lampBrass, startY = top, endY = size.height),
            topLeft = Offset(0f, top),
            size = Size(size.width, size.height - top),
            cornerRadius = CornerRadius(round),
        )
    }
}

@Composable
private fun Pin(shade: Color) {
    Canvas(Modifier.offset(y = (-5).dp).size(11.dp)) {
        val r = size.minDimension / 2
        drawCircle(shade.copy(alpha = 0.28f), radius = r, center = center + Offset(2.dp.toPx(), 3.dp.toPx()))
        drawCircle(
            Brush.radialGradient(
                WallPalette.pinBrass,
                center = Offset(size.width * 0.34f, size.height * 0.3f),
                radius = 8.dp.toPx(),
            ),
            radius = r,
        )
    }
}

/** A picture's box from its own proportions (3:4 to 8:5): each covers about the same wall, the first a little more. */
internal fun wallPictureBox(
    ratio: Float,
    first: Boolean,
): Pair<Int, Int> {
    val shape = (if (ratio.isFinite() && ratio > 0f) ratio else 4f / 3f).coerceIn(0.75f, 1.6f)
    val height = min(162f, sqrt((if (first) 26500f else 22000f) / shape))
    return (height * shape).roundToInt() to height.roundToInt()
}

@Composable
private fun WallPicture(
    url: String,
    first: Boolean,
    onGone: () -> Unit,
) {
    var ratio by remember(url) { mutableFloatStateOf(4f / 3f) }
    val (width, height) = wallPictureBox(ratio, first)
    val context = LocalContext.current
    AsyncImage(
        model = remember(url) { ImageRequest.Builder(context).data(url).size(PICTURE_PIXELS).crossfade(PICTURE_FADE_MS).build() },
        contentDescription = null,
        contentScale = ContentScale.Crop,
        onSuccess = { state ->
            val natural = state.painter.intrinsicSize
            if (natural.width > 0f && natural.height > 0f) ratio = natural.width / natural.height
        },
        onError = { onGone() },
        modifier = Modifier.size(width.dp, height.dp).background(WallPalette.photoWaiting),
    )
}

private const val PICTURE_PIXELS = 760
private const val PICTURE_FADE_MS = 250

/** A line someone wrote, on paper: upright serif, since italics are the person's own words on this page. */
@Composable
private fun WallLetter(
    frame: WallFrame,
    scale: Float,
) {
    val words = frame.text.orEmpty()
    val long = words.length > 80
    Column(
        modifier =
            Modifier
                .width((if (long) 220.dp else 180.dp) * scale)
                .heightIn(min = 164.dp)
                .height(IntrinsicSize.Min)
                .background(Brush.linearGradient(WallPalette.letterPaper))
                .border(1.dp, WallPalette.words.copy(alpha = 0.12f))
                .padding(start = 16.dp, top = 18.dp, end = 16.dp, bottom = 14.dp),
    ) {
        Text(
            text = "“$words”",
            style =
                TextStyle(
                    fontFamily = FontFamily.Serif,
                    fontSize = if (long) 14.sp else 15.5.sp,
                    lineHeight = if (long) 19.sp else 21.sp,
                    color = WallPalette.words,
                ),
        )
        Spacer(Modifier.weight(1f).heightIn(min = 12.dp))
        Row(
            modifier = Modifier.padding(top = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(7.dp),
        ) {
            frame.who?.portraitUrl?.let {
                AsyncImage(
                    model = it,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.size(22.dp).clip(CircleShape),
                )
            }
            Text(
                text = frame.writer(),
                style = TextStyle(fontSize = 11.sp, lineHeight = 14.sp, fontWeight = FontWeight.Medium, color = WallPalette.quietWords),
            )
        }
    }
}

/** A certificate, with the Pantopus check pressed into one we verified. */
@Composable
private fun WallCertificate(
    frame: WallFrame,
    scale: Float,
) {
    Box(
        modifier =
            Modifier
                .width(204.dp * scale)
                .heightIn(min = 152.dp)
                .height(IntrinsicSize.Min)
                .drawBehind {
                    drawRect(
                        Brush.radialGradient(
                            WallPalette.certificatePaper,
                            center = Offset(size.width / 2, size.height * 0.3f),
                            radius = size.width * 0.64f,
                        ),
                    )
                    val inset = 7.dp.toPx()
                    drawRect(
                        WallPalette.certificateLine.copy(alpha = 0.75f),
                        topLeft = Offset(inset, inset),
                        size = Size(size.width - inset * 2, size.height - inset * 2),
                        style = Stroke(1.dp.toPx()),
                    )
                },
    ) {
        Column(
            modifier = Modifier.fillMaxSize().padding(18.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                text = "CERTIFICATE",
                style =
                    TextStyle(
                        fontSize = 8.sp,
                        lineHeight = 10.sp,
                        fontWeight = FontWeight.SemiBold,
                        letterSpacing = 0.14.em,
                        color = WallPalette.certificateLine,
                    ),
            )
            Text(
                text = frame.title,
                style =
                    TextStyle(
                        fontFamily = FontFamily.Serif,
                        fontSize = 15.sp,
                        lineHeight = 19.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = WallPalette.words,
                        textAlign = TextAlign.Center,
                    ),
                maxLines = 4,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.weight(1f))
            frame.text?.let {
                Text(
                    text = it,
                    style = TextStyle(fontSize = 10.sp, lineHeight = 12.sp, color = WallPalette.quietWords, textAlign = TextAlign.Center),
                    maxLines = 2,
                    modifier = Modifier.padding(horizontal = 24.dp),
                )
            }
        }
        if (frame.ink == ProfileInk.Signed) Seal(Modifier.align(Alignment.BottomEnd).padding(12.dp))
    }
}

@Composable
private fun Seal(modifier: Modifier) {
    Box(modifier.size(27.dp), contentAlignment = Alignment.Center) {
        Canvas(Modifier.fillMaxSize()) {
            drawCircle(WallPalette.seal)
            val dash = PathEffect.dashPathEffect(floatArrayOf(1.4.dp.toPx(), 1.6.dp.toPx()))
            drawCircle(Color.White, radius = size.minDimension / 2 - 3.dp.toPx(), style = Stroke(0.9.dp.toPx(), pathEffect = dash))
        }
        PantopusIconImage(icon = PantopusIcon.Check, contentDescription = null, size = 14.dp, tint = Color.White, strokeWidth = 3f)
    }
}

/** The person's rings as a print: every lane's lines over a faint guide a year, no ticks or words. */
@Composable
private fun WallRingsPrint(
    rings: ProfileRings,
    words: String?,
    scale: Float,
) {
    Column(
        modifier =
            Modifier
                .width(maxOf(166.dp, 120.dp * scale))
                .background(WallPalette.ringsPaper)
                .border(1.dp, Color.Black.copy(alpha = 0.1f))
                .padding(vertical = 13.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Canvas(Modifier.size(138.dp)) { ringsPrint(rings) }
        words?.let {
            Text(
                text = it.uppercase(),
                style =
                    TextStyle(
                        fontSize = 9.sp,
                        lineHeight = 12.sp,
                        fontWeight = FontWeight.Medium,
                        letterSpacing = 0.12.em,
                        color = WallPalette.quietWords,
                    ),
            )
        }
    }
}

private fun DrawScope.ringsPrint(rings: ProfileRings) {
    val years = rings.years
    val unit = size.minDimension / 120f
    val inner = 11f
    val pitch = (56f - inner) / years.size.coerceAtLeast(1)
    val lanePitch = pitch * 0.27f
    val seen = (lanePitch * 0.62f).coerceIn(0.7f, 2.4f) * unit
    years.forEachIndexed { i, _ ->
        drawCircle(WallPalette.ringsGuide, radius = (inner + i * pitch + lanePitch) * unit, style = Stroke(0.5f * unit))
    }
    val inks = listOf(ProfileLane.Home to WallPalette.home, ProfileLane.Work to WallPalette.work, ProfileLane.Others to WallPalette.others)
    inks.forEachIndexed { place, (lane, color) ->
        val rows = rings.lane(lane)
        years.forEachIndexed { i, year ->
            val r = (inner + i * pitch + place * lanePitch) * unit
            for (run in ringRuns(rows[i], rings.nowFraction.takeIf { year == rings.now.year })) {
                val stroke =
                    when (run.ink) {
                        ProfileInk.Seen -> Stroke(seen)
                        ProfileInk.Signed -> Stroke(seen * 0.5f)
                        ProfileInk.Said ->
                            Stroke(
                                width = seen * 0.58f,
                                cap = StrokeCap.Round,
                                pathEffect = PathEffect.dashPathEffect(floatArrayOf(0.01f, seen * 1.35f)),
                            )
                    }
                drawArc(
                    color = color,
                    startAngle = -90f + 30f * run.start,
                    sweepAngle = 30f * (run.end - run.start),
                    useCenter = false,
                    topLeft = Offset(center.x - r, center.y - r),
                    size = Size(r * 2, r * 2),
                    style = stroke,
                )
            }
        }
    }
}

/** The label beside a picture in a museum: what it is, the year, and how we know. */
@Composable
internal fun WallLabel(
    frame: WallFrame,
    look: WallLook,
) {
    Column(
        modifier =
            Modifier
                .widthIn(min = 120.dp, max = 214.dp * look.scale)
                .wallShadow(look.colors.shade.copy(alpha = 0.34f), 3.dp, 1.dp, 2.dp)
                .background(Brush.verticalGradient(WallPalette.labelPaper), RoundedCornerShape(3.dp))
                .padding(start = 10.dp, top = 7.dp, end = 10.dp, bottom = 8.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(
            text =
                buildAnnotatedString {
                    append(frame.title)
                    frame.whenText?.let {
                        withStyle(SpanStyle(color = WallPalette.labelQuiet, fontWeight = FontWeight.Normal)) { append(", $it") }
                    }
                },
            style = TextStyle(fontSize = 12.5.sp, lineHeight = 16.sp, fontWeight = FontWeight.SemiBold, color = WallPalette.labelInk),
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            Canvas(Modifier.padding(top = 3.dp * look.scale).size(8.dp * look.scale)) { labelGlyph(frame.ink) }
            Text(
                text = inkHow(frame.ink, frame.how.orEmpty()),
                style = TextStyle(fontSize = 11.sp, lineHeight = 14.sp, color = WallPalette.labelQuiet),
                maxLines = 3,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

private fun DrawScope.labelGlyph(ink: ProfileInk) {
    val r = size.minDimension / 2
    when (ink) {
        ProfileInk.Seen -> drawCircle(WallPalette.labelInk, radius = r)
        ProfileInk.Signed -> {
            drawCircle(WallPalette.labelInk, radius = r - 0.7.dp.toPx(), style = Stroke(1.4.dp.toPx()))
            drawCircle(WallPalette.labelInk, radius = 1.2.dp.toPx())
        }
        ProfileInk.Said ->
            drawCircle(
                WallPalette.labelQuiet,
                radius = r - 0.7.dp.toPx(),
                style = Stroke(1.3.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(1.4.dp.toPx(), 1.5.dp.toPx()))),
            )
    }
}
