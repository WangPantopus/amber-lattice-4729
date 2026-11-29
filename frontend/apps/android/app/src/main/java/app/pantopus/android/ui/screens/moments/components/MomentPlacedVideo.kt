package app.pantopus.android.ui.screens.moments.components

import android.content.Context
import android.view.LayoutInflater
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.media3.ui.PlayerView
import app.pantopus.android.R
import app.pantopus.android.data.api.models.moments.MomentDto
import app.pantopus.android.ui.screens.moments.compose.marks.MomentPlacement
import kotlin.math.roundToInt

/**
 * The smallest and largest width a placed video takes on the canvas, as a share of its width (CONTRACT 10c, 0.25 to 32
 * since 11-28: a video wider than the canvas has a cover wider than it, and Resize zooms to four times cover).
 */
private const val PLACED_WIDTH_MIN = 0.25f
private const val PLACED_WIDTH_MAX = 32f
private const val PLACED_TURN_MAX = 180f

/**
 * "Pulse, reinvented" (CONTRACT 10c): where a whole video's author placed it on the 9:16 canvas. [width] is the video's
 * width as a share of the canvas's width before it turns, [x] and [y] its middle (shares of the canvas), [turn] degrees
 * clockwise.
 */
data class MomentVideoPlacement(
    val width: Float,
    val x: Float,
    val y: Float,
    val turn: Float,
)

/**
 * A whole video's placement on the canvas, read with care: each value a number inside the contract's range, or there
 * is no placement at all (an unreadable one shows the video whole, fitted by its own shape). Null for anything else.
 */
fun MomentDto.videoPlacement(): MomentVideoPlacement? {
    val given = placement?.takeIf { kind == "video" && whole } ?: return null

    fun number(key: String): Float? = (given[key] as? Number)?.toFloat()?.takeIf { it.isFinite() }

    val width = number("width")?.takeIf { it in PLACED_WIDTH_MIN..PLACED_WIDTH_MAX }
    val x = number("x")?.takeIf { it in 0f..1f }
    val y = number("y")?.takeIf { it in 0f..1f }
    val turn = number("turn")?.takeIf { it in -PLACED_TURN_MAX..PLACED_TURN_MAX } ?: 0f
    return if (width != null && x != null && y != null) MomentVideoPlacement(width, x, y, turn) else null
}

/**
 * The size the layers over a Moment (its stamps, dots and cards) lay out on: the canvas for a placed video, whose items
 * are kept in the canvas's shares; else the picture's own size, as before.
 */
fun MomentDto.laidOutSize(): IntSize? =
    if (videoPlacement() != null) {
        IntSize(MomentPlacement.CANVAS_WIDTH, MomentPlacement.CANVAS_HEIGHT)
    } else {
        width?.let { w -> height?.let { h -> IntSize(w, h) } }
    }

/**
 * The viewer's picture of a placed video, for a reader whose switch is [on]: the video at its author's size, place and
 * turn on the canvas ([MomentWholeFrame] makes the frame the canvas), cut at the canvas's edges as Resize draws it.
 * Anything else: [content] as today.
 */
@Composable
fun MomentPlacedStage(
    moment: MomentDto,
    on: Boolean,
    content: @Composable (placedVideo: Boolean) -> Unit,
) {
    // Off (the switch) nothing is read: today's stage, as it was.
    val placed = if (on) moment.videoPlacement() else null
    val videoWidth = moment.width ?: 0
    val videoHeight = moment.height ?: 0
    if (placed == null || videoWidth <= 0 || videoHeight <= 0) {
        content(false)
        return
    }
    BoxWithConstraints(
        modifier = Modifier.fillMaxSize().clipToBounds().testTag("moments.viewer.placedVideo"),
        contentAlignment = AbsoluteAlignment.TopLeft,
    ) {
        val canvasWidth = constraints.maxWidth.toFloat()
        val canvasHeight = constraints.maxHeight.toFloat()
        if (canvasWidth == 0f || canvasHeight == 0f) return@BoxWithConstraints
        val shownWidth = placed.width * canvasWidth
        val shownHeight = shownWidth * videoHeight / videoWidth
        // Keep the decoded surface within the viewport even when the authored picture is many canvases wide.
        val scale = maxOf(1f, shownWidth / canvasWidth, shownHeight / canvasHeight)
        val surfaceWidth = shownWidth / scale
        val surfaceHeight = shownHeight / scale
        val density = LocalDensity.current
        Box(
            modifier =
                Modifier
                    .absoluteOffset {
                        IntOffset(
                            (placed.x * canvasWidth - surfaceWidth / 2).roundToInt(),
                            (placed.y * canvasHeight - surfaceHeight / 2).roundToInt(),
                        )
                    }.size(with(density) { surfaceWidth.toDp() }, with(density) { surfaceHeight.toDp() })
                    .graphicsLayer {
                        scaleX = scale
                        scaleY = scale
                        rotationZ = placed.turn
                    },
        ) { content(true) }
    }
}

/** The placed picture rotates and clips with its canvas, including frames played after its poster. */
@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
fun momentPlayerView(
    context: Context,
    placedVideo: Boolean,
): PlayerView =
    if (placedVideo) {
        LayoutInflater.from(context).inflate(R.layout.moment_placed_video_player, null) as PlayerView
    } else {
        PlayerView(context)
    }
