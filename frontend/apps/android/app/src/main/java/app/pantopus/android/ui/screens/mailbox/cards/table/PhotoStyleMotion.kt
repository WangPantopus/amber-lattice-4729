@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.mailbox.cards.table

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Shader
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.withFrameMillis
import androidx.core.graphics.PathParser
import kotlin.math.abs
import kotlin.math.floor

/**
 * A decorated style's effects and foil on the card table (photo-styles PR 2): a clock that runs on the screen's frames
 * while the table may move, and the moment it reads for each frame. They play on the reader's table and on "Open it the
 * way they will" only: never on the sender's sealing table, with animations off or in Battery Saver (the still frame).
 * The clock rests while the table rests under a sheet and while the card's back faces up. Foil follows the table's tilt
 * light while the phone's sensor moves it, else drifts 0 → 1 → 0 over 7 s. A style without effects never runs a clock;
 * everywhere off the table is [StyleClock.Still].
 */
@Composable
internal fun rememberStyleMotion(
    style: PhotoStyle?,
    state: CardTableState,
): () -> StyleClock {
    val moves = style != null && style.effects.isNotEmpty() && state.moodsMove && state.sending == null
    // Only when the side up changes, not on every frame of a turn.
    val backUp by remember(state) { derivedStateOf { state.cardBackShows } }
    val millis by produceState(0L, moves, state.paused, backUp) {
        if (!moves || state.paused || backUp) return@produceState
        val start = withFrameMillis { it } - value
        while (true) withFrameMillis { value = it - start }
    }
    return {
        if (!moves) {
            StyleClock.Still
        } else {
            val seconds = millis / 1000f
            val foil =
                if (state.tiltLive) {
                    (0.5f + FOIL_TILT * state.lightX.x).coerceIn(0f, 1f)
                } else {
                    // Alternate: there and back over 7 s each way, ease-in-out.
                    val leg = (seconds / FOIL_DRIFT_SECONDS) % 2f
                    StyleMotion.easeInOut(if (leg < 1f) leg else 2f - leg)
                }
            StyleMotion(seconds, foil)
        }
    }
}

private const val FOIL_TILT = 0.45f
private const val FOIL_DRIFT_SECONDS = 7f

/**
 * A style's effects at a moment of their loops, as board.html plays them: each element on its own clock
 * ([StyleEffect.seconds], a negative [StyleEffect.delay] starting it that far in), CSS ease-in-out within each keyframe
 * segment. [seconds] is the table's clock; [foil] the foil's place (0 to 1).
 */
internal class StyleMotion(
    private val seconds: Float,
    override val foil: Float,
) : StyleClock() {
    override fun alpha(
        effect: StyleEffect,
        still: Float,
    ): Float {
        val frames = PhotoStyles.book?.keyframes?.get(effect.type) ?: return still
        return value(frames, progress(effect.seconds, effect.delay), 1)
    }

    override fun glow(effect: StyleEffect): Pair<Float, Float> {
        val frames = PhotoStyles.book?.keyframes?.get(effect.type) ?: return 1f to 1f
        val p = progress(effect.seconds, effect.delay)
        // A bulb's glow (twinkle) fades only; a star's glow also breathes in size.
        val scale = if (frames.firstOrNull()?.size ?: 0 > 2) value(frames, p, 2) else 1f
        return value(frames, p, 1) to scale
    }

    /** Isaiah's light: 0 to -236 along the ring, steadily. */
    override fun dashOffset(effect: StyleEffect): Float = -RING_TRAVEL * progress(effect.seconds, effect.delay)

    /** Snowfall's flakes: each falls from -14 to 132 at its own pace and sways ±2.2 and ±20° about its middle. */
    override fun snow(
        canvas: Canvas,
        u: Float,
        effect: StyleEffect,
    ) {
        effect.flakes.forEach { flake ->
            val y = FALL_FROM + (FALL_TO - FALL_FROM) * progress(flake.fallSeconds, flake.fallDelay)
            // Alternate: one sway each way per cycle, ease-in-out.
            val leg = progress(flake.swaySeconds * 2f, flake.swayDelay) * 2f
            val s = easeInOut(if (leg < 1f) leg else 2f - leg)
            val dx = -SWAY_X + 2f * SWAY_X * s
            val turn = -SWAY_TURN + 2f * SWAY_TURN * s
            if (flake.kind == "dot") dot(canvas, u, flake, y, dx) else glyph(canvas, u, flake, y, dx, turn)
        }
    }

    private fun dot(
        canvas: Canvas,
        u: Float,
        flake: StyleFlake,
        y: Float,
        dx: Float,
    ) {
        val size = flake.size * u
        val cx = (flake.left + dx) * u + size / 2f
        val cy = y * u + size / 2f
        // White: full to 38%, half at 52%, gone by 72% of the farthest corner (0.7071 × its size).
        val reach = size * 0.7071f
        dotPaint.alpha = (flake.opacity * 255f).toInt()
        dotPaint.shader = RadialGradient(cx, cy, reach, DOT_COLORS, DOT_STOPS, Shader.TileMode.CLAMP)
        canvas.drawCircle(cx, cy, reach * 0.72f, dotPaint)
        dotPaint.shader = null
    }

    private fun glyph(
        canvas: Canvas,
        u: Float,
        flake: StyleFlake,
        y: Float,
        dx: Float,
        turn: Float,
    ) {
        val glyph = glyphs()[flake.kind] ?: return
        val box = flake.size * 1.7f * u
        val restore = canvas.save()
        canvas.translate((flake.left + dx) * u + box / 2f, y * u + box / 2f)
        canvas.rotate(turn)
        canvas.scale(box / GLYPH_BOX, box / GLYPH_BOX)
        glyphPaint.alpha = (flake.opacity * 255f).toInt()
        canvas.drawPath(glyph, glyphPaint)
        canvas.restoreToCount(restore)
    }

    /** Where a loop of [duration] s started [delay] s off is, 0 to 1. */
    private fun progress(
        duration: Float,
        delay: Float,
    ): Float {
        if (duration <= 0f) return 0f
        val t = (seconds - delay) / duration
        return t - floor(t)
    }

    companion object {
        private const val RING_TRAVEL = 236f
        private const val FALL_FROM = -14f
        private const val FALL_TO = 132f
        private const val SWAY_X = 2.2f
        private const val SWAY_TURN = 20f
        private const val GLYPH_BOX = 20f
        private val DOT_COLORS = intArrayOf(Color.WHITE, Color.WHITE, Color.argb(140, 255, 255, 255), Color.argb(0, 255, 255, 255))
        private val DOT_STOPS = floatArrayOf(0f, 0.38f, 0.52f, 0.72f)
        private val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG)
        private val glyphPaint =
            Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style = Paint.Style.STROKE
                strokeCap = Paint.Cap.ROUND
                strokeWidth = 0.85f
                color = Color.WHITE
            }

        @Volatile
        private var kept: Map<String, Path>? = null

        /** The flake glyphs from styles.json, made into paths once. */
        private fun glyphs(): Map<String, Path> =
            kept ?: PhotoStyles.book
                ?.flakes
                ?.mapValues { (_, arms) -> arms(arms) }
                .orEmpty()
                .also { kept = it }

        private fun arms(arms: List<Pair<String, Float>>): Path =
            Path().apply {
                arms.forEach { (d, rotate) ->
                    val arm = PathParser.createPathFromPathData(d)
                    arm.transform(Matrix().apply { setRotate(rotate) })
                    addPath(arm)
                }
            }

        /** Channel [channel] at [p] (frames are `[offset, value…]`), CSS ease-in-out within each segment. */
        fun value(
            frames: List<FloatArray>,
            p: Float,
            channel: Int,
        ): Float {
            if (frames.size < 2) return frames.firstOrNull()?.getOrNull(channel) ?: 1f
            val next = frames.indexOfFirst { it[0] >= p }.let { if (it < 1) 1 else it }
            val a = frames[next - 1]
            val b = frames[next]
            val span = b[0] - a[0]
            val k = if (span <= 0f) 0f else easeInOut(((p - a[0]) / span).coerceIn(0f, 1f))
            return a[channel] + (b[channel] - a[channel]) * k
        }

        /** CSS's ease-in-out, cubic-bezier(0.42, 0, 0.58, 1): its x solved for t, then its y. */
        fun easeInOut(x: Float): Float {
            var t = x
            repeat(NEWTON_STEPS) {
                val slope = slope(t)
                if (abs(slope) > 1e-5f) t = (t - (bezier(t, 0.42f, 0.58f) - x) / slope).coerceIn(0f, 1f)
            }
            return bezier(t, 0f, 1f)
        }

        private const val NEWTON_STEPS = 6

        private fun bezier(
            t: Float,
            p1: Float,
            p2: Float,
        ): Float {
            val m = 1f - t
            return 3f * m * m * t * p1 + 3f * m * t * t * p2 + t * t * t
        }

        private fun slope(t: Float): Float {
            val m = 1f - t
            return 3f * m * m * 0.42f + 6f * m * t * (0.58f - 0.42f) + 3f * t * t * (1f - 0.58f)
        }
    }
}
