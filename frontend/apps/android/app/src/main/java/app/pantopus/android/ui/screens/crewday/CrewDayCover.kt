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

        /** The box around a finger's whole way. A quick swipe over a plate is thin, so it is never less than the two least ones. */
        fun around(
            left: Float,
            top: Float,
            right: Float,
            bottom: Float,
            leastWide: Float,
            leastHigh: Float,
        ): CrewDayCover {
            val (x, wide) = span(left, right, leastWide)
            val (y, high) = span(top, bottom, leastHigh)
            return CrewDayCover(x, y, wide, high)
        }

        /** Where it starts and how long it is, grown to both sides up to [least] and never past the photo. */
        private fun span(
            from: Float,
            to: Float,
            least: Float,
        ): Pair<Float, Float> {
            val start = from.coerceIn(0f, 1f)
            val end = to.coerceIn(start, 1f)
            val long = (end - start).coerceAtLeast(least).coerceAtMost(1f)
            return ((start + end - long) / 2).coerceIn(0f, 1f - long) to long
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
