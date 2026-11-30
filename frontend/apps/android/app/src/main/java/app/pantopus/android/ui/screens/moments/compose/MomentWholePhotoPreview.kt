package app.pantopus.android.ui.screens.moments.compose

import android.graphics.BitmapFactory
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import app.pantopus.android.ui.screens.moments.compose.marks.MomentPlacementPainter
import coil.compose.AsyncImage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/** The backdrop's colours are read from a copy this many times smaller than the photo across. */
private const val BACKDROP_SAMPLE = 16

/**
 * The photo on the Post sheet as readers will see it (founder, 2026-11-29: never cut a photo to fill the screen):
 * whole, fitted, on its own top and bottom colours, as [app.pantopus.android.ui.screens.moments.components.MomentWholeFrame]
 * draws every photo Moment in the viewer.
 */
@Composable
internal fun MomentWholePhotoPreview(
    file: File,
    modifier: Modifier = Modifier,
) {
    val backdrop by produceState<MomentPlacementPainter.Backdrop?>(null, file) {
        value =
            withContext(Dispatchers.IO) {
                val options = BitmapFactory.Options().apply { inSampleSize = BACKDROP_SAMPLE }
                runCatching { BitmapFactory.decodeFile(file.path, options) }.getOrNull()?.let(MomentPlacementPainter::backdrop)
            }
    }
    val top = Color(backdrop?.top ?: android.graphics.Color.BLACK)
    val bottom = Color(backdrop?.bottom ?: android.graphics.Color.BLACK)
    Box(modifier = modifier.fillMaxSize().background(Brush.verticalGradient(listOf(top, bottom)))) {
        AsyncImage(
            model = file,
            contentDescription = "Your photo",
            contentScale = ContentScale.Fit,
            modifier = Modifier.fillMaxSize(),
        )
    }
}
