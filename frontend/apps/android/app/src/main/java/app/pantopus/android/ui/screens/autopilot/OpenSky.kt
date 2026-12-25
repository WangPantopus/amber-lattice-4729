@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.autopilot

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.unit.dp
import app.pantopus.android.ui.theme.SkyPalette

/** The first visit's sky: no weather, no temperature and no house, since the person hasn't said where they are. */
@Composable
fun OpenSky(modifier: Modifier = Modifier) {
    val sky = SkyPalette.sky(SkyPalette.Phase.DAY, SkyPalette.Weather.CLEAR)
    Canvas(modifier = modifier.fillMaxWidth().height(130.dp).clip(RoundedCornerShape(18.dp))) {
        val w = size.width
        val h = size.height
        drawRect(Brush.verticalGradient(listOf(sky.top, sky.mid, sky.bottom)))
        val sun = Offset(w * 0.62f, h * 0.24f)
        drawCircle(
            Brush.radialGradient(listOf(SkyPalette.sunHigh.copy(alpha = 0.55f), SkyPalette.sunHigh.copy(alpha = 0f)), sun, 58.dp.toPx()),
            58.dp.toPx(),
            sun,
        )
        drawCircle(SkyPalette.sunHigh, 17.dp.toPx(), sun)
        cloud(Offset(w * 0.8f, h * 0.22f), 1f, 0.95f)
        cloud(Offset(w * 0.42f, h * 0.13f), 0.8f, 0.6f)
        hill(h * 0.74f, h * 0.62f, SkyPalette.treeSpring)
        hill(h * 0.82f, h * 0.88f, SkyPalette.treeSummer)
    }
}

private fun androidx.compose.ui.graphics.drawscope.DrawScope.cloud(
    at: Offset,
    scale: Float,
    alpha: Float,
) {
    val unit = 1.dp.toPx() * scale
    listOf(Triple(-16f, 4f, 9f), Triple(-3f, -3f, 13f), Triple(13f, 3f, 10f)).forEach { (x, y, r) ->
        drawCircle(SkyPalette.white, r * unit, Offset(at.x + x * unit, at.y + y * unit), alpha = alpha)
    }
}

private fun androidx.compose.ui.graphics.drawscope.DrawScope.hill(
    left: Float,
    right: Float,
    color: androidx.compose.ui.graphics.Color,
) {
    val path =
        Path().apply {
            moveTo(0f, left)
            cubicTo(size.width * 0.3f, left - size.height * 0.1f, size.width * 0.6f, right + size.height * 0.1f, size.width, right)
            lineTo(size.width, size.height)
            lineTo(0f, size.height)
            close()
        }
    drawPath(path, color)
}
