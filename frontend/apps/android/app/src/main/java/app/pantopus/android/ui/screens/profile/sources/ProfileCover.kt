@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.profile.sources

import android.content.Context
import android.graphics.Bitmap
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import coil.compose.AsyncImagePainter
import coil.compose.rememberAsyncImagePainter
import coil.imageLoader
import coil.request.ImageRequest
import coil.request.SuccessResult
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.math.max
import kotlin.math.min
import coil.size.Size as CoilSize

// The person's own picture at the top of their profile, in the place of the sky: how it fits a top of any shape, the
// band that draws it, and the button the whole top is. iPhone's ProfileCover.swift and the web's cover.ts fit it the
// same way.

/** The top on this phone: its width over its height, and how much of its width the mark around the portrait takes. */
data class ProfileCoverTop(
    val shape: Float,
    val mark: Float,
)

/** Which part of a picture shows in a window of some shape (its width over its height). */
internal object ProfileCoverFit {
    /** The shapes a person frames their picture in: this phone's own top, or the nearest that is still like one. */
    val SHAPES = 1.8f..3f

    /** The largest part of this shape a picture of this ratio holds. */
    private fun largest(
        ratio: Float,
        shape: Float,
    ): Size = if (ratio > shape) Size(shape / ratio, 1f) else Size(1f, ratio / shape)

    /** A part of this size as near to this middle as the picture's edges allow. */
    private fun within(
        size: Size,
        x: Float,
        y: Float,
    ) = ProfileCoverPart(
        x = (x - size.width / 2f).coerceIn(0f, max(0f, 1f - size.width)),
        y = (y - size.height / 2f).coerceIn(0f, max(0f, 1f - size.height)),
        width = size.width,
        height = size.height,
    )

    /** The smallest part of this shape that holds the chosen frame; the largest there is when the picture can't. */
    fun partHolding(
        cover: ProfileCover,
        shape: Float,
    ): ProfileCoverPart {
        val frame = cover.frame
        val most = largest(cover.width / cover.height, shape)
        val need = min(1f, max(frame.width / most.width, frame.height / most.height))
        return within(Size(most.width * need, most.height * need), frame.x + frame.width / 2f, frame.y + frame.height / 2f)
    }

    fun part(
        crop: ProfileCoverCrop,
        ratio: Float,
        shape: Float,
    ): ProfileCoverPart {
        val most = largest(ratio, shape)
        return within(Size(most.width / crop.zoom, most.height / crop.zoom), crop.x, crop.y)
    }

    /** The crop that shows the picture as it stands at the top now. */
    fun cropShowing(
        cover: ProfileCover,
        shape: Float,
    ): ProfileCoverCrop {
        val part = partHolding(cover, shape)
        val zoom = largest(cover.width / cover.height, shape).width / part.width
        return ProfileCoverCrop(zoom.coerceIn(ProfileCoverCrop.ZOOMS), part.x + part.width / 2f, part.y + part.height / 2f)
    }
}

/** How the person has placed the picture so far: how large (1 shows as much as fits), and which point is in the middle. */
data class ProfileCoverCrop(
    val zoom: Float = 1f,
    val x: Float = 0.5f,
    val y: Float = 0.5f,
) {
    /** Enlarged by [scale] and moved by [dx], [dy] (shares of the window); it never uncovers an edge. */
    internal fun changed(
        ratio: Float,
        shape: Float,
        scale: Float = 1f,
        dx: Float = 0f,
        dy: Float = 0f,
    ): ProfileCoverCrop {
        val next = copy(zoom = (zoom * scale).coerceIn(ZOOMS))
        // From where it really is: a middle past what the edges allow would hold the next drag back.
        val part = ProfileCoverFit.part(next, ratio, shape)
        val moved = next.copy(x = part.x + part.width / 2f - dx * part.width, y = part.y + part.height / 2f - dy * part.height)
        val settled = ProfileCoverFit.part(moved, ratio, shape)
        return moved.copy(x = settled.x + settled.width / 2f, y = settled.y + settled.height / 2f)
    }

    companion object {
        val ZOOMS = 1f..4f
    }
}

/** Draws one part of [painter]'s picture over the whole of this. */
internal fun DrawScope.drawPart(
    painter: Painter,
    part: ProfileCoverPart,
) {
    val whole = Size(size.width / part.width, size.height / part.height)
    translate(-part.x * whole.width, -part.y * whole.height) { with(painter) { draw(whole) } }
}

/** The picture across the top of the page. While it loads, a plain band; [onFail] when it can't be opened. */
@Composable
internal fun ProfileCoverBand(
    cover: ProfileCover,
    height: Dp,
    onFail: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val painter =
        rememberAsyncImagePainter(
            model = remember(cover.url) { ImageRequest.Builder(context).data(cover.url).size(CoilSize.ORIGINAL).build() },
            onError = { onFail() },
        )
    BoxWithConstraints(
        modifier
            .fillMaxWidth()
            .height(height)
            .background(PantopusColors.appSurfaceSunken)
            .testTag("profileSources.cover")
            .clearAndSetSemantics { },
    ) {
        val shape = maxWidth / maxHeight
        val part = remember(cover, shape) { ProfileCoverFit.partHolding(cover, shape) }
        val ready = painter.state is AsyncImagePainter.State.Success
        Box(Modifier.fillMaxSize().clipToBounds().drawBehind { if (ready) drawPart(painter, part) })
    }
}

/**
 * The colour of the picture's top edge as it is shown, for the band behind the status bar: the picture seems to run on
 * up to the top of the screen. Null until it is known.
 */
@Composable
internal fun rememberCoverTone(
    cover: ProfileCover?,
    shape: Float,
): Color? {
    val context = LocalContext.current
    val key = cover?.let { "${it.url}|${it.frame}|${(shape * 20).toInt()}" }
    var tone by remember(key) { mutableStateOf(key?.let(CoverTones::get)) }
    LaunchedEffect(key) {
        if (cover != null && key != null && tone == null) {
            tone = CoverTones.read(context, cover, shape)?.also { CoverTones.put(key, it) }
        }
    }
    return tone
}

private object CoverTones {
    private val known = LinkedHashMap<String, Color>()

    fun get(key: String): Color? = known[key]

    fun put(
        key: String,
        tone: Color,
    ) {
        if (known.size > 40) known.remove(known.keys.first())
        known[key] = tone
    }

    /** The mean of the first rows of what shows, from a small copy of the picture. */
    suspend fun read(
        context: Context,
        cover: ProfileCover,
        shape: Float,
    ): Color? {
        val request =
            ImageRequest
                .Builder(context)
                .data(cover.url)
                .size(96)
                .allowHardware(false)
                .build()
        val drawable = (context.imageLoader.execute(request) as? SuccessResult)?.drawable
        val bitmap = (drawable as? android.graphics.drawable.BitmapDrawable)?.bitmap ?: return null
        return withContext(Dispatchers.Default) { mean(bitmap, ProfileCoverFit.partHolding(cover, shape)) }
    }

    private fun mean(
        bitmap: Bitmap,
        part: ProfileCoverPart,
    ): Color {
        val left = (part.x * bitmap.width).toInt().coerceIn(0, bitmap.width - 1)
        val right = ((part.x + part.width) * bitmap.width).toInt().coerceIn(left + 1, bitmap.width)
        val top = (part.y * bitmap.height).toInt().coerceIn(0, bitmap.height - 1)
        val rows = max(1, (part.height * bitmap.height * 0.08f).toInt()).coerceAtMost(bitmap.height - top)
        var red = 0L
        var green = 0L
        var blue = 0L
        for (y in top until top + rows) {
            for (x in left until right) {
                val pixel = bitmap.getPixel(x, y)
                red += android.graphics.Color.red(pixel)
                green += android.graphics.Color.green(pixel)
                blue += android.graphics.Color.blue(pixel)
            }
        }
        val count = (rows * (right - left)).toLong()
        return Color((red / count).toInt(), (green / count).toInt(), (blue / count).toInt())
    }
}

/**
 * The whole top is one button: it opens the picture there or, on your own page without one ([add]), setting it up. On
 * your own page a [camera] in the corner says so.
 */
@Composable
internal fun ProfileCoverDoor(
    label: String,
    add: Boolean,
    camera: Boolean,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier
            .clickable(role = Role.Button, onClick = onOpen)
            .semantics { contentDescription = label }
            .testTag(if (add) "profileCoverAdd" else "profileCoverOpen"),
        contentAlignment = Alignment.BottomEnd,
    ) {
        if (camera) {
            Box(
                Modifier
                    .padding(10.dp)
                    .size(36.dp)
                    .clip(CircleShape)
                    .background(Color.Black.copy(alpha = 0.5f))
                    .border(1.dp, Color.White.copy(alpha = 0.25f), CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(icon = PantopusIcon.Camera, contentDescription = null, size = 17.dp, tint = Color.White)
            }
        }
    }
}

/** The same way in on your own page with no city and no picture, where nothing is drawn at the top. */
@Composable
internal fun ProfileCoverStart(
    label: String,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier
            .width(80.dp)
            .clip(RoundedCornerShape(12.dp))
            .clickable(role = Role.Button, onClick = onOpen)
            .semantics(mergeDescendants = true) { contentDescription = label }
            .padding(6.dp)
            .testTag("profileCoverAdd"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Box(
            Modifier.size(36.dp).clip(CircleShape).border(1.dp, PantopusColors.appBorderStrong, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = PantopusIcon.Camera, contentDescription = null, size = 17.dp, tint = PantopusColors.appText)
        }
        Text(
            "Add a picture",
            style = SourcesType.caption.copy(fontWeight = FontWeight.SemiBold, color = PantopusColors.appTextSecondary),
            textAlign = TextAlign.Center,
        )
    }
}
