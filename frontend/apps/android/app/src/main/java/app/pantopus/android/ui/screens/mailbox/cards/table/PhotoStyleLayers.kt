@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.mailbox.cards.table

import android.content.Context
import android.graphics.Bitmap
import android.graphics.drawable.BitmapDrawable
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import app.pantopus.android.BuildConfig
import coil.imageLoader
import coil.request.CachePolicy
import coil.request.ImageRequest
import coil.request.SuccessResult
import coil.size.Size
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlin.math.min

/**
 * A decorated style's pictures for a photo of [shape] (photo-styles round), as the website serves them for every app:
 * `/cards/photo-styles/<stem>-<width>.webp`, the stems and the two widths from styles.json, kept on the phone once read
 * like the card pictures. [small] is the small set (rows, the mantel, the studio row); otherwise the large one (the
 * table, Look it over, Sent, the joined card). Null until the first one comes; it keeps trying while the screen shows.
 */
@Composable
internal fun rememberStyleLayers(
    style: PhotoStyle?,
    shape: String?,
    small: Boolean,
): StyleLayers? {
    val context = LocalContext.current
    val layers by produceState<StyleLayers?>(null, style?.id, shape, small) {
        // Another style or shape: never its pictures under this one's words while this one's come.
        value = null
        val wanted = style ?: return@produceState
        val names = wanted.layersFor(shape ?: wanted.shapeFor(null))
        val sprites = wanted.effects.mapNotNull { it.sprite }.distinct()
        var tries = 0
        while (isActive) {
            val back = names?.back?.let { PhotoStyleLayers.read(context, it, small) }
            val over = names?.over?.let { PhotoStyleLayers.read(context, it, small) }
            val read =
                sprites.mapNotNull { sprite ->
                    PhotoStyleLayers.read(context, "${wanted.art}-fx-$sprite", small)?.let { sprite to it }
                }
            if (back != null || over != null || read.isNotEmpty()) value = StyleLayers(back, over, read.toMap())
            val missing = (names?.back != null && back == null) || (names?.over != null && over == null) || read.size < sprites.size
            if (!missing) return@produceState
            tries += 1
            delay(min(600L * tries, 8_000L))
        }
    }
    return layers
}

/** The style [id] names, read from the app's table; null for none or one this build doesn't know. */
@Composable
internal fun rememberPhotoStyle(id: String?): PhotoStyle? {
    val context = LocalContext.current
    return remember(id) { PhotoStyles.find(context, id) }
}

internal object PhotoStyleLayers {
    private val stem = Regex("^[a-z0-9-]{1,60}$")

    fun url(
        name: String,
        small: Boolean,
    ): String? {
        if (!stem.matches(name)) return null
        val book = PhotoStyles.book
        val width = if (small) book?.small ?: 480 else book?.large ?: 1440
        return BuildConfig.PANTOPUS_WEB_BASE_URL.trimEnd('/') + "/cards/photo-styles/$name-$width.webp"
    }

    suspend fun read(
        context: Context,
        name: String,
        small: Boolean,
    ): Bitmap? {
        val data = url(name, small) ?: return null
        val request =
            ImageRequest
                .Builder(context)
                .data(data)
                .size(Size.ORIGINAL)
                // Drawn on the face painter's canvas, as the card pictures are.
                .allowHardware(false)
                .diskCachePolicy(CachePolicy.ENABLED)
                .build()
        val result = context.imageLoader.execute(request) as? SuccessResult ?: return null
        return (result.drawable as? BitmapDrawable)?.bitmap
    }
}
