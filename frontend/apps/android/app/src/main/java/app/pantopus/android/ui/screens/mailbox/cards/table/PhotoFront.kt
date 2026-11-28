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

    /** The photo card's design id; lists, the mantel and Sent rows draw its stock picture. */
    const val DESIGN = "christmas-2026-photo"

    /** The paper a frame is printed on; null: the card's own (Heirloom Cream). */
    fun paper(frame: String?): Int? =
        when (frame) {
            MIDNIGHT -> PantopusColors.cardFrontMidnight.toArgb()
            ARCH -> PantopusColors.cardFrontArch.toArgb()
            else -> null
        }

    /** Winter Arch: [box] with a gently rounded top. */
    fun arch(box: RectF): Path {
        val rise = box.width() * 0.2f
        return Path().apply {
            moveTo(box.left, box.bottom)
            lineTo(box.left, box.top + rise)
            cubicTo(box.left, box.top - rise * 0.25f, box.right, box.top - rise * 0.25f, box.right, box.top + rise)
            lineTo(box.right, box.bottom)
            close()
        }
    }

    /** A covered photo: a soft paper veil and "Tap to view Maya's photo" where the photo goes. */
    fun drawVeil(
        canvas: Canvas,
        box: RectF,
        words: String,
        text: Paint,
        fill: Paint,
    ) {
        fill.reset()
        fill.color = PantopusColors.cardPrintEmpty.toArgb()
        canvas.drawRect(box, fill)
        text.reset()
        text.isAntiAlias = true
        text.typeface = Typeface.SERIF
        text.textAlign = Paint.Align.CENTER
        text.color = PantopusColors.cardPrintEmptyInk.toArgb()
        text.textSize = box.width() * 0.055f
        canvas.drawText(words, box.centerX(), box.centerY(), text)
    }

    /** The photo for the front, read from its reader-checked route and held in memory only (never on disk). */
    suspend fun read(
        context: Context,
        url: String,
    ): CardPicture? {
        val request =
            ImageRequest
                .Builder(context)
                .data(url)
                .size(Size.ORIGINAL)
                .allowHardware(false)
                .diskCachePolicy(CachePolicy.DISABLED)
                .build()
        val result = context.imageLoader.execute(request) as? SuccessResult ?: return null
        val bitmap = (result.drawable as? BitmapDrawable)?.bitmap ?: return null
        return CardPicture(bitmap)
    }
}
