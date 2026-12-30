package app.pantopus.android.ui.screens.crewday

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import app.pantopus.android.data.posts.PostCameraPhotos
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/** A solid box over a photo, each number a part of its width or height, 0 to 1. */
data class CrewDayCover(
    val x: Float,
    val y: Float,
    val w: Float,
    val h: Float,
) {
    /** Moved, or made larger or smaller, and still inside the photo. */
    fun changed(
        x: Float = 0f,
        y: Float = 0f,
        w: Float = 0f,
        h: Float = 0f,
    ): CrewDayCover {
        val wide = (this.w + w).coerceIn(LEAST, 1f)
        val high = (this.h + h).coerceIn(LEAST, 1f)
        return CrewDayCover((this.x + x).coerceIn(0f, 1f - wide), (this.y + y).coerceIn(0f, 1f - high), wide, high)
    }

    fun holds(
        px: Float,
        py: Float,
    ): Boolean = px in x..(x + w) && py in y..(y + h)

    companion object {
        const val LEAST = 0.02f

        /** The box between two points; null for a tap, which is none. */
        fun between(
            x1: Float,
            y1: Float,
            x2: Float,
            y2: Float,
        ): CrewDayCover? {
            val left = min(x1, x2).coerceIn(0f, 1f)
            val top = min(y1, y2).coerceIn(0f, 1f)
            val wide = max(x1, x2).coerceIn(0f, 1f) - left
            val high = max(y1, y2).coerceIn(0f, 1f) - top
            return CrewDayCover(left, top, wide, high).takeIf { wide >= LEAST || high >= LEAST }?.changed()
        }
    }
}

/**
 * A new picture from what is seen: [photo] with solid [boxes], drawn and written anew. What is under a box isn't in the file any
 * more. Null when this phone couldn't make it; the photo is then as it was.
 */
internal suspend fun Context.crewDayCovered(
    photo: File,
    boxes: List<CrewDayCover>,
    color: Int,
): File? =
    withContext(Dispatchers.IO) {
        runCatching {
            val options = BitmapFactory.Options().apply { inMutable = true }
            val picture = BitmapFactory.decodeFile(photo.path, options) ?: return@runCatching null
            val canvas = Canvas(picture)
            // Solid, and without a soft edge that would let something through.
            val paint =
                Paint().apply {
                    isAntiAlias = false
                    this.color = color
                    alpha = SOLID
                }
            boxes.forEach { box ->
                // To whole pixels outward.
                canvas.drawRect(
                    floor(box.x * picture.width),
                    floor(box.y * picture.height),
                    ceil((box.x + box.w) * picture.width),
                    ceil((box.y + box.h) * picture.height),
                    paint,
                )
            }
            val made = PostCameraPhotos.newFile(cacheDir)
            val written = made.outputStream().use { picture.compress(Bitmap.CompressFormat.JPEG, QUALITY, it) }
            picture.recycle()
            made.takeIf { written } ?: made.delete().let { null }
        }.getOrNull()
    }

/** Width by height, read without opening the whole picture. */
internal fun File.shape(): Float {
    val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(path, size)
    return if (size.outWidth > 0 && size.outHeight > 0) size.outWidth.toFloat() / size.outHeight else 1f
}

private const val SOLID = 255
private const val QUALITY = 92
