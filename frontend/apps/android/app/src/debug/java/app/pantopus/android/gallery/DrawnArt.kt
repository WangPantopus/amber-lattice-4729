package app.pantopus.android.gallery

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.unit.dp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.SkyPalette

/** A made-up walk on a made-up map: the real one will come from the app's own map. */
@Composable
internal fun LoopMap() {
    Canvas(modifier = Modifier.fillMaxWidth().height(300.dp).background(PantopusColors.appSurfaceSunken)) {
        val w = size.width
        val h = size.height
        val street = Stroke(width = 8.dp.toPx())
        listOf(0.17f, 0.38f, 0.6f, 0.82f).forEach { x ->
            drawLine(PantopusColors.appSurface, Offset(w * (x - 0.02f), 0f), Offset(w * x, h * 0.62f), street.width)
        }
        listOf(0.16f, 0.36f).forEach { y ->
            drawLine(PantopusColors.appSurface, Offset(0f, h * y), Offset(w, h * (y - 0.05f)), street.width)
        }
        val bank =
            Path().apply {
                moveTo(0f, h * 0.55f)
                cubicTo(w * 0.35f, h * 0.7f, w * 0.7f, h * 0.7f, w, h * 0.52f)
                lineTo(w, h)
                lineTo(0f, h)
                close()
            }
        drawPath(bank, PantopusColors.homeBg)
        val water =
            Path().apply {
                moveTo(0f, h * 0.7f)
                cubicTo(w * 0.35f, h * 0.76f, w * 0.7f, h * 0.76f, w, h * 0.66f)
                lineTo(w, h)
                lineTo(0f, h)
                close()
            }
        drawPath(water, PantopusColors.primary200)
        val walk =
            Path().apply {
                moveTo(w * 0.36f, h * 0.34f)
                lineTo(w * 0.82f, h * 0.31f)
                cubicTo(w * 0.86f, h * 0.55f, w * 0.7f, h * 0.68f, w * 0.55f, h * 0.65f)
                cubicTo(w * 0.45f, h * 0.63f, w * 0.41f, h * 0.6f, w * 0.38f, h * 0.55f)
                close()
            }
        drawPath(walk, PantopusColors.primary600, style = Stroke(4.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
        drawCircle(PantopusColors.appSurface, 11.dp.toPx(), Offset(w * 0.36f, h * 0.34f))
        drawCircle(PantopusColors.primary600, 7.dp.toPx(), Offset(w * 0.36f, h * 0.34f))
    }
}

/** The birthday card's front. */
@Composable
internal fun BirthdayFlower() {
    Box(
        modifier = Modifier.size(94.dp, 118.dp).clip(RoundedCornerShape(8.dp)).background(PantopusColors.roseBg),
        contentAlignment = Alignment.Center,
    ) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            val middle = Offset(size.width / 2, size.height * 0.38f)
            drawLine(SkyPalette.treeSummer, middle, Offset(middle.x, size.height * 0.88f), 3.dp.toPx())
            repeat(PETALS) { petal ->
                rotate(petal * 360f / PETALS, middle) {
                    drawOval(PantopusColors.rose, Offset(middle.x - 8.dp.toPx(), middle.y - 27.dp.toPx()), Size(16.dp.toPx(), 24.dp.toPx()))
                }
            }
            drawCircle(SkyPalette.sunHigh, 8.dp.toPx(), middle)
        }
    }
}

private const val PETALS = 6
