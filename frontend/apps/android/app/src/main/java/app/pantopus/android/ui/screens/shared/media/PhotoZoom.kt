package app.pantopus.android.ui.screens.shared.media

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.unit.IntSize

/** How far a photo in the viewer is zoomed, and which part of it shows. */
internal class PhotoZoom {
    var scale by mutableFloatStateOf(1f)
        private set
    var offset by mutableStateOf(Offset.Zero)
        private set
    var size = IntSize.Zero

    fun by(
        zoom: Float,
        pan: Offset,
        around: Offset,
    ) {
        val next = (scale * zoom).coerceIn(1f, MOST)
        val fromMiddle = around - middle
        // What is under the fingers stays under them.
        place(next, (offset - fromMiddle) * (next / scale) + fromMiddle + pan)
    }

    /** A double tap: bigger at that point, or back to all of it. */
    fun toggle(at: Offset) = if (scale > 1f) reset() else by(DOUBLE_TAP, Offset.Zero, at)

    fun reset() = place(1f, Offset.Zero)

    private val middle get() = Offset(size.width / 2f, size.height / 2f)

    private fun place(
        newScale: Float,
        newOffset: Offset,
    ) {
        scale = newScale
        val most = middle * (newScale - 1f)
        offset = Offset(newOffset.x.coerceIn(-most.x, most.x), newOffset.y.coerceIn(-most.y, most.y))
    }

    private companion object {
        const val MOST = 5f
        const val DOUBLE_TAP = 2.5f
    }
}

/** Pinched with two fingers, moved with one once it is bigger. At its own size one finger stays with the pager and the pull down. */
internal fun Modifier.zooms(zoom: PhotoZoom): Modifier =
    onSizeChanged { zoom.size = it }
        .pointerInput(zoom) { detectTapGestures(onDoubleTap = zoom::toggle) }
        .pointerInput(zoom) {
            awaitEachGesture {
                awaitFirstDown(requireUnconsumed = false)
                do {
                    val event = awaitPointerEvent()
                    if (event.changes.count { it.pressed } > 1 || zoom.scale > 1f) {
                        zoom.by(
                            event.calculateZoom(),
                            event.calculatePan(),
                            event.calculateCentroid(useCurrent = false).takeIf {
                                it != Offset.Unspecified
                            } ?: Offset.Zero,
                        )
                        event.changes.forEach { if (it.positionChanged()) it.consume() }
                    }
                } while (event.changes.any { it.pressed })
            }
        }.graphicsLayer {
            scaleX = zoom.scale
            scaleY = zoom.scale
            translationX = zoom.offset.x
            translationY = zoom.offset.y
        }
