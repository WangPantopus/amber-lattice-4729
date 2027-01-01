@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.mailbox.cards.table

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.BitmapDrawable
import androidx.compose.ui.graphics.toArgb
import app.pantopus.android.ui.theme.PantopusColors
import coil.imageLoader
import coil.request.CachePolicy
import coil.request.ImageRequest
import coil.request.SuccessResult
import coil.size.Size

/**
 * A photo card's front (cards-next Wave 4.2): the sender's own photo where a card's picture goes, in one of three frames
 * drawn in code by the face painter. Heirloom Cream is the card's own cotton paper with the photo inset 1.67%, the
 * caption by hand and the red postmark; Midnight Velvet is twilight stock with a gold hairline, cream serif and a gold
 * postmark; Winter Arch is an alabaster mat with the photo under a gentle arch and a quiet serif caption.
 */
internal object PhotoFront {
    const val HEIRLOOM = "heirloom"
    const val MIDNIGHT = "midnight"
    const val ARCH = "arch"

    /** The photo card's design id, also used for its stock picture while covered. */
    const val DESIGN = "christmas-2026-photo"

    /** The year-round photo card's design (founder, 2026-12-13): the three plain frames, any day of the year. */
    const val EVERYDAY = "photo-card"

    /** A photo card's design, the Christmas one or the year-round one: its front is the sender's own photo. */
    fun isPhoto(design: String?): Boolean = design == DESIGN || design == EVERYDAY

    /** The paper a frame is printed on; null: the card's own (Heirloom Cream). */
    fun paper(frame: String?): Int? =
        when (frame) {
            MIDNIGHT -> PantopusColors.cardFrontMidnight.toArgb()
            ARCH -> PantopusColors.cardFrontArch.toArgb()
            else -> null
        }

    /**
     * The box the photo may fill on a 100 × 120 card, per frame (x, y, width, height), as the web's `AREA`:
     * Heirloom 1.67, 1.67, 96.66, 103; Midnight 5, 5, 90, 96.5; Arch 9, 7, 82, 92.
     */
    private fun area(frame: String?): FloatArray =
        when (frame) {
            MIDNIGHT -> floatArrayOf(5f, 5f, 90f, 96.5f)
            ARCH -> floatArrayOf(9f, 7f, 82f, 92f)
            else -> floatArrayOf(1.67f, 1.67f, 96.66f, 103f)
        }

    /** The photo's box inside its frame's area: as large as fits at the photo's own shape ([aspect]), centred. */
    fun photoBox(
        frame: String?,
        aspect: Float?,
        u: Float,
        out: RectF,
    ) {
        val a = area(frame)
        val left = a[0]
        val top = a[1]
        val width = a[2]
        val height = a[3]
        val ratio = aspect?.takeIf { it > 0f } ?: (4f / 5f)
        if (ratio >= width / height) {
            val h = width / ratio
            out.set(left * u, (top + (height - h) / 2f) * u, (left + width) * u, (top + (height + h) / 2f) * u)
        } else {
            val w = height * ratio
            out.set((left + (width - w) / 2f) * u, top * u, (left + (width + w) / 2f) * u, (top + height) * u)
        }
    }

    /** Where a frame prints its caption and year (tops, in card units) and in which inks, as the web sets them. */
    class Printing(
        val captionAt: Float,
        val yearAt: Float,
        val ink: androidx.compose.ui.graphics.Color,
        val yearInk: androidx.compose.ui.graphics.Color,
    )

    fun printing(frame: String?): Printing =
        when (frame) {
            MIDNIGHT -> Printing(105.6f, 113.6f, PantopusColors.tableCream, PantopusColors.cardFrontMidnightYear)
            ARCH -> Printing(103.4f, 112.6f, PantopusColors.cardFrontArchCaption, PantopusColors.cardFrontArchYear)
            else -> Printing(107.4f, 114.2f, PantopusColors.cardCaptionInk, PantopusColors.cardYearInk)
        }

    /** Winter Arch: [box] with its top corners rounding into a wide curve (half the width, 24% of the height). */
    fun arch(
        box: RectF,
        u: Float,
    ): Path {
        val rx = box.width() / 2f
        val ry = box.height() * 0.24f
        val foot = u * 0.6f
        return Path().apply { addRoundRect(box, floatArrayOf(rx, ry, rx, ry, foot, foot, foot, foot), Path.Direction.CW) }
    }

    /** "Tap to view Maya’s photo"; "Tap to view their photo" without a name. */
    fun veilWords(first: String): String = if (first.isBlank()) "Tap to view their photo" else "Tap to view $first’s photo"

    /** A covered photo (cards-next 4.2): the box plain, with "Tap to view Maya's photo" on a soft pill, as the web. */
    fun drawVeil(
        canvas: Canvas,
        box: RectF,
        words: String,
        midnight: Boolean,
        u: Float,
        text: Paint,
        fill: Paint,
    ) {
        fill.reset()
        fill.isAntiAlias = true
        fill.color = (if (midnight) PantopusColors.cardFrontVeilMidnight else PantopusColors.cardFrontVeil).toArgb()
        canvas.drawRect(box, fill)
        text.reset()
        text.isAntiAlias = true
        text.typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
        text.textAlign = Paint.Align.CENTER
        text.textSize = u * 4.2f
        val half = text.measureText(words) / 2f + u * 4.4f
        val pill = RectF(box.centerX() - half, box.centerY() - u * 4.4f, box.centerX() + half, box.centerY() + u * 4.4f)
        fill.color = (if (midnight) PantopusColors.cardFrontVeilPillMidnight else PantopusColors.cardFrontVeilPill).toArgb()
        canvas.drawRoundRect(pill, pill.height() / 2f, pill.height() / 2f, fill)
        text.color = (if (midnight) PantopusColors.tableCream else PantopusColors.cardFrontVeilInk).toArgb()
        canvas.drawText(words, box.centerX(), box.centerY() - (text.ascent() + text.descent()) / 2f, text)
    }

    /** The photo for the front, read from its reader-checked route and held in memory only (never on disk). */
    suspend fun read(
        context: Context,
        photo: CardPrintPhoto,
    ): CardPicture? {
        val request =
            ImageRequest
                .Builder(context)
                .data(photo.url)
                // A tap on a covered photo must reach the card-media route, even if this phone has seen it before.
                .memoryCachePolicy(if (photo.covered) CachePolicy.WRITE_ONLY else CachePolicy.ENABLED)
                .size(Size.ORIGINAL)
                .allowHardware(false)
                .diskCachePolicy(CachePolicy.DISABLED)
                .build()
        val result = context.imageLoader.execute(request) as? SuccessResult ?: return null
        val bitmap = (result.drawable as? BitmapDrawable)?.bitmap ?: return null
        return CardPicture(bitmap)
    }
}
