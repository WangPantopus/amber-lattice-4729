@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions", "NestedBlockDepth", "ComplexCondition", "LongParameterList")

package app.pantopus.android.ui.screens.mailbox.cards.table

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapShader
import android.graphics.BlendMode
import android.graphics.Canvas
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.os.Build
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.res.ResourcesCompat
import app.pantopus.android.R
import app.pantopus.android.data.api.models.mailbox.CardSignature
import app.pantopus.android.ui.screens.mailbox.cards.HolidayCardArt
import app.pantopus.android.ui.screens.mailbox.cards.HolidayCardTimes
import app.pantopus.android.ui.screens.mailbox.cards.backFoot
import app.pantopus.android.ui.theme.PantopusColors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.text.Bidi
import java.text.BreakIterator
import kotlin.math.max
import kotlin.math.min

/** Everything printed or written on a card. [number] is the picture's own, which seeds how the pen falls. */
internal data class CardFaceWords(
    val number: Int,
    val caption: String,
    val paper: Int,
    val year: Int,
    /** "NOV 6": the postmark's day; empty for a card that hasn't been mailed. */
    val postmarkDay: String,
    val note: String,
    /** Who it's from, the first name only. */
    val from: String,
    /** Signed beside FROM (plan 8.2): drawn in place of the typed [from]; null or one it can't draw: [from] typed. */
    val signature: CardSignature? = null,
    /** A letter folded in three (plan Part 10), its heading; both sides are the sheet. Null for a card. */
    val letterTitle: String? = null,
    /** The writing box draws [note] itself: the back draws only the rules it's sized for (plan Part 1). */
    val writing: Boolean = false,
    /**
     * A long note goes over two leaves (plan Part 9): where the card lies on a table and can be turned. Off: one side,
     * as Part 1 fits it (the writing box, a shared picture, the sealing moment).
     */
    val leaves: Boolean = false,
    /** A photo card's frame (`heirloom`, `midnight`, `arch`; cards-next 4.2): the picture is its own photo. */
    val frame: String? = null,
    /** A photo card whose photo is covered: these words where the photo goes, and no photo. */
    val veil: String? = null,
    /** A thank-you card's line under its picture ("THANK YOU, 2026"; cards-next Wave 5); null: CHRISTMAS, year. */
    val strip: String? = null,
    /** A photo card's photo shape (width / height), for its box before the photo is drawn; null: the picture's own. */
    val photoAspect: Float? = null,
    /** A photo card's decorated style (photo-styles round); one this build doesn't know draws [frame]. */
    val style: String? = null,
)

/** The picture on a card, and how much of its edges to leave out (an older copy has its own border baked in). */
internal class CardPicture(
    val bitmap: Bitmap,
    val inset: Float = 0f,
)

/**
 * What every face needs: the pen, the caption's hand and the paper's grain. Read once, away from the main thread. The
 * grain is multiplied into the face; [paperHalf], [paperQuarter] and [paperShare] are that grain already eased toward
 * white (the front at 50%, the back off the table at 25%, a shared picture at 70%), because a plain multiply takes no
 * opacity on every Android this app runs on.
 */
internal class CardFaceArt private constructor(
    val pen: Typeface,
    val hand: Typeface,
    /** A photo card's decorated styles' faces (photo-styles round): Pinyon Script, Cormorant Garamond and its italic. */
    val script: Typeface,
    val serif: Typeface,
    val serifItalic: Typeface,
    val paper: Bitmap,
    val paperHalf: Bitmap,
    val paperQuarter: Bitmap,
    val paperShare: Bitmap,
) {
    private val grains = HashMap<Int, Bitmap>()

    /** The grain eased to [strength] (a decorated style's own, 0 to 1), made once per strength. */
    fun grainAt(strength: Float): Bitmap {
        val percent = (strength * 100f).toInt().coerceIn(0, 100)
        if (percent == 50) return paperHalf
        return synchronized(grains) { grains.getOrPut(percent) { eased(paper, percent / 100f) } }
    }

    companion object {
        @Volatile
        private var loaded: CardFaceArt? = null

        fun load(context: Context): CardFaceArt =
            loaded ?: synchronized(this) {
                loaded ?: read(context.applicationContext).also { loaded = it }
            }

        private fun read(context: Context): CardFaceArt {
            // The decorated styles' table, read here too, so every face that can have one finds it.
            PhotoStyles.load(context)
            val paper = BitmapFactory.decodeResource(context.resources, R.drawable.card_table_paper)
            return CardFaceArt(
                pen = ResourcesCompat.getFont(context, R.font.la_belle_aurore) ?: Typeface.SERIF,
                hand = ResourcesCompat.getFont(context, R.font.nothing_you_could_do) ?: Typeface.SERIF,
                script = ResourcesCompat.getFont(context, R.font.pinyon_script) ?: Typeface.SERIF,
                serif = ResourcesCompat.getFont(context, R.font.cormorant_garamond) ?: Typeface.SERIF,
                serifItalic =
                    ResourcesCompat.getFont(context, R.font.cormorant_garamond_italic) ?: Typeface.create(Typeface.SERIF, Typeface.ITALIC),
                paper = paper,
                paperHalf = eased(paper, 0.5f),
                paperQuarter = eased(paper, 0.25f),
                paperShare = eased(paper, 0.7f),
            )
        }

        /** The grain at [strength], as a plain tile. */
        fun eased(
            paper: Bitmap,
            strength: Float,
        ): Bitmap {
            val out = Bitmap.createBitmap(paper.width, paper.height, Bitmap.Config.ARGB_8888)
            Canvas(out).apply {
                drawColor(android.graphics.Color.WHITE)
                drawBitmap(paper, 0f, 0f, Paint(Paint.FILTER_BITMAP_FLAG).apply { alpha = (strength * 255f).toInt() })
            }
            return out
        }
    }
}

/** The face art once it's read; null until then, and the card shows its plain paper. */
@Composable
internal fun rememberCardFaceArt(): CardFaceArt? {
    val context = LocalContext.current
    val art by produceState(initialValue = null as CardFaceArt?, context) {
        value = withContext(Dispatchers.IO) { CardFaceArt.load(context) }
    }
    return art
}

/**
 * Draws the two faces of a card on any canvas: the table, the writing step, Look it over, and the pictures people share,
 * so all of them are the same card. Sizes are shares of the card's width (`u`, 1% of it), as the sample has them. [dp]
 * is one density-independent pixel on this canvas, for the few hairlines that don't scale with the card. Not for use
 * from two threads at once: a shared picture has its own painter.
 */
internal class CardFacePainter(
    private val art: CardFaceArt,
    private val dp: Float,
) {
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
    private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val text = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG)
    private val picturePaint =
        Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
            colorFilter = ColorMatrixColorFilter(pictureColors())
        }
    private val clip = Path()
    private val wave = Path()
    private val box = RectF()
    private val source = Rect()
    private var edgeReach = -1f
    private var edgeWidth = -1f
    private var edgeHeight = -1f
    private var edgeShaders: List<LinearGradient> = emptyList()
    private var noteCache: PenNote? = null
    private var noteCacheLeaves = false
    private val overInk =
        Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeCap = Paint.Cap.ROUND
            strokeJoin = Paint.Join.ROUND
        }
    private val overArrow = Path()
    private val letterInk = Paint(Paint.ANTI_ALIAS_FLAG).apply { strokeCap = Paint.Cap.ROUND }
    private val signatureInk = CardSignatureInk.paint()
    private var signatureCache: Pair<CardSignature, Path>? = null
    private val verseType = Typeface.create(Typeface.SERIF, Typeface.ITALIC)
    private val stylePainter by lazy { PhotoStylePainter(art, picturePaint) }
    private var crop: Rect? = null

    /**
     * The picture side: the picture, its caption by hand, CHRISTMAS, 2026 and the postmark. A photo card with a
     * decorated style draws the style instead, with its [layers] once they've come and its effects at [clock].
     */
    fun drawFront(
        canvas: Canvas,
        width: Float,
        face: CardFaceWords,
        picture: CardPicture?,
        grain: Bitmap = art.paperHalf,
        layers: StyleLayers? = null,
        /** The part of [picture] the studio's crop has chosen, in its pixels; null: the whole picture (as sent). */
        crop: Rect? = null,
        /** A style's effects at a moment of their loops (the card table only); still everywhere else. */
        clock: StyleClock = StyleClock.Still,
    ) {
        face.letterTitle?.let { return drawLetter(canvas, width, face.paper, it, grain) }
        val u = width / 100f
        this.crop = crop
        val restore = canvas.save()
        clipCard(canvas, width, u)
        val style = face.frame?.let { PhotoStyles.find(face.style) }
        // A photo card's frame has its own stock on the front (cards-next 4.2); its back is the card's paper.
        canvas.drawColor(PhotoFront.paper(face.frame) ?: face.paper)
        when {
            style != null -> stylePainter.draw(canvas, u, style, face, picture, layers, crop, clock)
            face.frame != null -> drawPhotoCard(canvas, u, picture, face)
            else -> {
                drawPicture(canvas, u, picture)
                drawPrinting(canvas, u, face)
            }
        }
        // A style's grain is its own strength (the board's per-style opacity).
        drawGrain(canvas, width, u, style?.let { art.grainAt(it.grain) } ?: grain)
        drawEdges(canvas, width, u)
        canvas.restoreToCount(restore)
    }

    /** The back: its rules, the note in the pen, who it's from, and the small print at the foot. */
    fun drawBack(
        canvas: Canvas,
        width: Float,
        face: CardFaceWords,
        grain: Bitmap = art.paper,
    ) {
        face.letterTitle?.let { return drawLetter(canvas, width, face.paper, it, grain) }
        val u = width / 100f
        val restore = canvas.save()
        clipCard(canvas, width, u)
        canvas.drawColor(face.paper)
        drawRules(canvas, u, face)
        // On two leaves the card's own back is the second leaf: the rest of the note, then FROM and the foot (plan Part 9).
        drawNote(canvas, u, face, if (twoLeaves(face, u)) NotePart.Second else NotePart.Whole)
        drawFrom(canvas, u, face.from, face.signature?.takeIf { it.drawable })
        drawFoot(canvas, u, face.year, face.strip)
        drawGrain(canvas, width, u, grain)
        drawEdges(canvas, width, u)
        canvas.restoreToCount(restore)
    }

    /**
     * The first leaf of a long note (plan Part 9), lying on the card's back: the same paper, size and rules, the note's
     * first lines, and "over" with its arrow at the foot. No FROM, no signature, no foot line.
     */
    fun drawFirstLeaf(
        canvas: Canvas,
        width: Float,
        face: CardFaceWords,
        grain: Bitmap = art.paper,
    ) {
        val u = width / 100f
        val restore = canvas.save()
        clipCard(canvas, width, u)
        canvas.drawColor(face.paper)
        drawRules(canvas, u, face)
        drawNote(canvas, u, face, NotePart.First)
        drawOver(canvas, u)
        drawGrain(canvas, width, u, grain)
        drawEdges(canvas, width, u)
        canvas.restoreToCount(restore)
    }

    /** [face]'s note goes over two leaves on a card [u] wide (plan Part 9). */
    fun twoLeaves(
        face: CardFaceWords,
        u: Float,
    ): Boolean = face.leaves && !face.writing && face.letterTitle == null && penNote(face, u).twoLeaves

    /**
     * "over" in the pen with a short arrow, at the first leaf's foot (plan Part 9): the word 5.6u high in the pen's ink
     * at 82%, then the arrow 8u by 3.2u (the sample's 40 by 16 drawing, a 1.7-wide round stroke) 1.6u after it, the
     * pair's right end 8u from the leaf's right edge and its top 97.5u down, turned 2° up to the right.
     */
    private fun drawOver(
        canvas: Canvas,
        u: Float,
    ) {
        val size = u * OVER_SIZE
        textStyle(art.pen, size, PantopusColors.tablePen)
        multiplyInk()
        text.alpha = (OVER_INK * 255f).toInt()
        val word = text.measureText(OVER)
        val total = word + u * OVER_GAP + u * OVER_ARROW_WIDE
        val left = u * (100f - OVER_RIGHT) - total
        val top = u * OVER_TOP
        val restore = canvas.save()
        canvas.rotate(-OVER_TURN, left + total / 2f, top + size / 2f)
        canvas.drawText(OVER, left, boxBaseline(top, size), text)
        // The arrow sits on the word's middle, its own box 40 by 16.
        val unit = u * OVER_ARROW_WIDE / OVER_BOX_WIDE
        canvas.translate(left + word + u * OVER_GAP, top + (size - u * OVER_ARROW_HIGH) / 2f)
        canvas.scale(unit, unit)
        overInk.color = PantopusColors.tablePen.copy(alpha = OVER_INK).toArgb()
        overInk.strokeWidth = OVER_STROKE
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) overInk.blendMode = BlendMode.MULTIPLY
        overArrow.reset()
        overArrow.moveTo(2f, 9.5f)
        overArrow.cubicTo(10f, 7.2f, 22f, 7f, 36f, 8f)
        overArrow.moveTo(29.5f, 3.2f)
        overArrow.lineTo(36.6f, 8f)
        overArrow.lineTo(29f, 13f)
        canvas.drawPath(overArrow, overInk)
        canvas.restoreToCount(restore)
    }

    /** The welcome letter folded in three (plan Part 10): cream paper, its heading, a few lines of writing, the fold. */
    private fun drawLetter(
        canvas: Canvas,
        width: Float,
        paper: Int,
        title: String,
        grain: Bitmap,
    ) {
        val u = width / 100f
        val restore = canvas.save()
        clipCard(canvas, width, u)
        canvas.drawColor(paper)
        textStyle(Typeface.SERIF, u * LETTER_HEAD, PantopusColors.cardYearInk)
        text.textAlign = Paint.Align.CENTER
        canvas.drawText(title, u * 50f, u * LETTER_HEAD_Y, text)
        letterInk.color = PantopusColors.cardRule.toArgb()
        letterInk.strokeWidth = u * LETTER_LINE_WIDTH
        LETTER_LINES.forEachIndexed { i, length ->
            val y = u * (LETTER_FIRST_LINE + i * LETTER_LINE_STEP)
            canvas.drawLine(u * LETTER_MARGIN, y, u * (LETTER_MARGIN + length), y, letterInk)
        }
        // The lower fold of the three, as a soft crease.
        letterInk.color = PantopusColors.cardEdgeShade.toArgb()
        letterInk.strokeWidth = u * LETTER_FOLD_WIDTH
        canvas.drawLine(0f, u * LETTER_FOLD_Y, width, u * LETTER_FOLD_Y, letterInk)
        drawGrain(canvas, width, u, grain)
        drawEdges(canvas, width, u)
        canvas.restoreToCount(restore)
    }

    private fun clipCard(
        canvas: Canvas,
        width: Float,
        u: Float,
    ) {
        clip.reset()
        box.set(0f, 0f, width, u * 120f)
        clip.addRoundRect(box, u * 0.7f, u * 0.7f, Path.Direction.CW)
        canvas.clipPath(clip)
    }

    private fun drawPicture(
        canvas: Canvas,
        u: Float,
        picture: CardPicture?,
    ) {
        box.set(u * 1.7f, u * 1.7f, u * 98.3f, u * 104.7f)
        if (picture != null) {
            coverSource(picture, box.width() / box.height())
            canvas.drawBitmap(picture.bitmap, source, box, picturePaint)
        }
        line.color = PantopusColors.tablePictureLine.toArgb()
        line.strokeWidth = dp * 0.5f
        canvas.drawRect(box.left - dp * 0.25f, box.top - dp * 0.25f, box.right + dp * 0.25f, box.bottom + dp * 0.25f, line)
    }

    /**
     * A photo card's front (cards-next 4.2), as the web draws it: the photo at its own shape, centred in its frame's
     * area; Heirloom's crisp edge, Midnight's gold hairline 1.6 out, Winter Arch's rounded top; veiled while covered.
     */
    private fun drawPhotoCard(
        canvas: Canvas,
        u: Float,
        picture: CardPicture?,
        face: CardFaceWords,
    ) {
        val midnight = face.frame == PhotoFront.MIDNIGHT
        val aspect = picture?.let { it.bitmap.width.toFloat() / it.bitmap.height } ?: face.photoAspect
        PhotoFront.photoBox(face.frame, aspect, u, box)
        if (midnight) {
            line.color = PantopusColors.tableGold.copy(alpha = 0.9f).toArgb()
            line.strokeWidth = u * 0.28f
            val out = u * 1.6f - u * 0.14f
            canvas.drawRect(box.left - out, box.top - out, box.right + out, box.bottom + out, line)
        }
        val restore = canvas.save()
        if (face.frame == PhotoFront.ARCH) canvas.clipPath(PhotoFront.arch(box, u)) else canvas.clipRect(box)
        fill.reset()
        fill.color = (if (midnight) PantopusColors.cardFrontBoxMidnight else PantopusColors.cardFrontBox).toArgb()
        canvas.drawRect(box, fill)
        if (picture != null) {
            coverSource(picture, box.width() / box.height())
            canvas.drawBitmap(picture.bitmap, source, box, picturePaint)
        } else {
            face.veil?.let { PhotoFront.drawVeil(canvas, box, it, midnight, u, text, fill) }
        }
        canvas.restoreToCount(restore)
        if (face.frame == PhotoFront.HEIRLOOM) {
            line.color = PantopusColors.tablePictureLine.toArgb()
            line.strokeWidth = dp * 0.5f
            canvas.drawRect(box.left - dp * 0.25f, box.top - dp * 0.25f, box.right + dp * 0.25f, box.bottom + dp * 0.25f, line)
        }
        drawPhotoPrinting(canvas, u, face)
    }

    /** A photo card's caption and year where each frame sets them (the web's), and the postmark (none on Winter Arch). */
    private fun drawPhotoPrinting(
        canvas: Canvas,
        u: Float,
        face: CardFaceWords,
    ) {
        val hand = face.frame == PhotoFront.HEIRLOOM
        val length = max(1f, face.caption.length.toFloat())
        val size = (if (hand) min(4.8f, 70f / (length * 0.53f)) else min(4.2f, 82f / (length * 0.55f))) * u
        val print = PhotoFront.printing(face.frame)
        val captionAt = u * print.captionAt
        val yearAt = u * print.yearAt
        val ink = print.ink
        val yearInk = print.yearInk
        val centred = face.frame == PhotoFront.ARCH
        val x = if (face.frame == PhotoFront.MIDNIGHT) u * 5f else u * 4.2f
        if (face.caption.isNotBlank()) {
            textStyle(if (hand) art.hand else verseType, size, ink)
            if (centred) text.textAlign = Paint.Align.CENTER
            canvas.drawText(face.caption, if (centred) u * 50f else x, boxBaseline(captionAt, size), text)
        }
        val yearSize = u * 2.2f
        textStyle(Typeface.SERIF, yearSize, yearInk, spacing = if (centred) 0.5f else 0.42f)
        if (centred) text.textAlign = Paint.Align.CENTER
        val year = face.strip ?: "CHRISTMAS, ${face.year}"
        canvas.drawText(year, if (centred) u * 50f else x - yearSize * 0.21f, boxBaseline(yearAt, yearSize), text)
        if (face.frame != PhotoFront.ARCH) drawPostmark(canvas, u, face.postmarkDay, face.year, gold = face.frame == PhotoFront.MIDNIGHT)
    }

    /** The middle of [picture] at the shape it's drawn: the picture is never stretched. */
    private fun coverSource(
        picture: CardPicture,
        shape: Float,
    ) {
        crop?.let { return coverInside(it, shape, source) }
        val width = picture.bitmap.width
        val height = picture.bitmap.height
        val insetX = width * picture.inset
        val insetY = height * picture.inset
        val usableWidth = width - insetX * 2
        val usableHeight = height - insetY * 2
        val cropWidth = min(usableWidth, usableHeight * shape)
        val cropHeight = cropWidth / shape
        val left = (width - cropWidth) / 2f
        val top = (height - cropHeight) / 2f
        source.set(left.toInt(), top.toInt(), (left + cropWidth).toInt(), (top + cropHeight).toInt())
    }

    private fun drawPrinting(
        canvas: Canvas,
        u: Float,
        face: CardFaceWords,
    ) {
        val captionSize = min(4.8f, 70f / max(1f, face.caption.length * 0.53f)) * u
        // A verse's reference is set in the serif italic, so "3:16" reads; every other caption is by hand.
        val verse = HolidayCardArt.captionIsVerse(face.number, face.caption)
        textStyle(if (verse) verseType else art.hand, captionSize, PantopusColors.cardCaptionInk)
        canvas.drawText(face.caption, u * 4.2f, boxBaseline(u * 107.4f, captionSize), text)
        val yearSize = u * 2.2f
        textStyle(Typeface.SERIF, yearSize, PantopusColors.cardYearInk, spacing = 0.42f)
        canvas.drawText(face.strip ?: "CHRISTMAS, ${face.year}", u * 4.2f - yearSize * 0.21f, boxBaseline(u * 114.2f, yearSize), text)
        drawPostmark(canvas, u, face.postmarkDay, face.year)
    }

    /** The red postmark, the sample's 100 × 60 drawing, with the day it was mailed. */
    private fun drawPostmark(
        canvas: Canvas,
        u: Float,
        day: String,
        year: Int,
        /** Midnight Velvet's gold-ink postmark (cards-next 4.2). */
        gold: Boolean = false,
    ) {
        val restore = canvas.save()
        canvas.rotate(-3f, u * 87.5f, u * 112.2f)
        canvas.translate(u * 77.5f, u * 106.2f)
        val unit = u * 0.2f
        canvas.scale(unit, unit)
        line.color = (if (gold) PantopusColors.tableGold else PantopusColors.tablePostmarkInk).toArgb()
        line.strokeWidth = 1.6f
        canvas.drawCircle(36f, 30f, 22f, line)
        line.strokeWidth = 0.8f
        canvas.drawCircle(36f, 30f, 18.5f, line)
        line.strokeWidth = 1.6f
        wave.reset()
        listOf(21f, 30f, 39f).forEach { y ->
            wave.moveTo(58f, y)
            wave.quadTo(64f, y - 8f, 70f, y)
            wave.quadTo(76f, y + 8f, 82f, y)
            wave.quadTo(88f, y - 8f, 94f, y)
        }
        canvas.drawPath(wave, line)
        val bold = Typeface.create(Typeface.SERIF, Typeface.BOLD)
        text.reset()
        text.letterSpacing = 0f
        text.isAntiAlias = true
        text.typeface = bold
        text.textAlign = Paint.Align.CENTER
        text.color = (if (gold) PantopusColors.tableGold else PantopusColors.cardPostmark).toArgb()
        if (day.isNotEmpty()) {
            text.textSize = 7.6f
            canvas.drawText(day, 36f, 28f, text)
            text.textSize = 8.5f
            canvas.drawText(year.toString(), 36f, 40f, text)
        } else {
            text.textSize = 10f
            canvas.drawText("DEC", 36f, 33f, text)
            text.textSize = 8.5f
            canvas.drawText(year.toString(), 36f, 45f, text)
        }
        canvas.restoreToCount(restore)
    }

    /** The ruled lines at the pen's line height (plan Part 1): still from 9u down, still filling 83.6u. */
    private fun drawRules(
        canvas: Canvas,
        u: Float,
        face: CardFaceWords,
    ) {
        val note = penNote(face, u)
        fill.reset()
        fill.color = PantopusColors.tableRule.toArgb()
        for (rule in 1..note.rules) {
            val bottom = u * 9f + note.rulePitch * rule
            canvas.drawRect(u * 8f, bottom - dp, u * 92f, bottom, fill)
        }
    }

    /** Which of the note's lines a face draws: all of them, or one leaf's (plan Part 9). */
    private enum class NotePart { Whole, First, Second }

    private fun drawNote(
        canvas: Canvas,
        u: Float,
        face: CardFaceWords,
        part: NotePart = NotePart.Whole,
    ) {
        if (face.note.isBlank() || face.writing) return
        val note = penNote(face, u)
        textStyle(art.pen, note.size, PantopusColors.tablePen)
        multiplyInk()
        val metrics = text.fontMetrics
        val baseline = (note.pitch - (metrics.descent - metrics.ascent)) / 2f - metrics.ascent
        val left = u * 8f
        val top = u * 9f
        // Each word keeps the shift, turn and ink it has in the whole note; the lines are dealt to the leaves.
        val from = if (part == NotePart.Second) note.secondFrom else 0
        val until = if (part == NotePart.First) note.firstLeaf else Int.MAX_VALUE
        note.words.forEach { word ->
            if (word.line < from || word.line >= until) return@forEach
            val lineTop = top + note.pitch * (word.line - from)
            val restore = canvas.save()
            canvas.translate(0f, word.shift * note.size)
            canvas.rotate(word.turn, left + word.x + word.width / 2f, lineTop + note.pitch / 2f)
            text.alpha = (word.opacity * 255f).toInt()
            canvas.drawText(word.text, left + word.x, lineTop + baseline, text)
            canvas.restoreToCount(restore)
        }
    }

    /** How [face]'s note sits in the pen on a card [u] wide: the one place its size is chosen (plan Part 1). */
    fun penNote(
        face: CardFaceWords,
        u: Float,
    ): PenNote {
        val kept = noteCache
        val leaves = face.leaves && !face.writing
        if (kept != null && kept.note == face.note && kept.number == face.number && kept.u == u && noteCacheLeaves == leaves) return kept
        // Measured with what it's drawn with; a paint's reset keeps its alignment and letter spacing.
        textStyle(art.pen, u * 6f, PantopusColors.tablePen)
        return PenNote.lay(face.note, face.number, u, text, leaves).also {
            noteCache = it
            noteCacheLeaves = leaves
        }
    }

    private fun drawFrom(
        canvas: Canvas,
        u: Float,
        from: String,
        signature: CardSignature?,
    ) {
        if (from.isBlank() && signature == null) return
        val labelSize = u * 2.3f
        textStyle(Typeface.SERIF, labelSize, PantopusColors.tableFromInk, spacing = 0.24f)
        val labelWidth = text.measureText("FROM")
        val labelTop = lineBoxAscent(labelSize)
        // A very long first name gets smaller rather than running off the card.
        textStyle(art.pen, u * 6.4f, PantopusColors.tablePen)
        val room = u * 84f - labelWidth - u * 2f
        val nameSize = u * 6.4f * min(1f, room / max(1f, text.measureText(from)))
        val baseline = u * 97f + max(labelTop, lineBoxAscent(u * 6.4f))
        textStyle(Typeface.SERIF, labelSize, PantopusColors.tableFromInk, spacing = 0.24f)
        canvas.drawText("FROM", u * 8f - labelSize * 0.12f, baseline, text)
        if (signature != null) {
            // Their own hand where the name would be: the box starts where the name starts, its line on the baseline.
            val kept = signatureCache?.takeIf { it.first == signature }
            val path = kept?.second ?: CardSignatureInk.path(signature).also { signatureCache = signature to it }
            CardSignatureInk.draw(canvas, path, signatureInk, u, left = u * 8f + labelWidth + u * 2f, baseline = baseline)
            return
        }
        textStyle(art.pen, nameSize, PantopusColors.tablePen)
        multiplyInk()
        canvas.drawText(from, u * 8f + labelWidth + u * 2f, baseline, text)
    }

    private fun drawFoot(
        canvas: Canvas,
        u: Float,
        year: Int,
        strip: String?,
    ) {
        val size = u * 1.9f
        textStyle(Typeface.SERIF, size, PantopusColors.tableFootInk, spacing = 0.3f)
        text.textAlign = Paint.Align.CENTER
        canvas.drawText(backFoot(strip, year), u * 50f, boxBaseline(u * 114.9f, size), text)
    }

    /** The paper's grain multiplied over the whole face; its tile is 60% of the card wide. */
    private fun drawGrain(
        canvas: Canvas,
        width: Float,
        u: Float,
        tile: Bitmap,
    ) {
        val shader = BitmapShader(tile, Shader.TileMode.REPEAT, Shader.TileMode.REPEAT)
        shader.setLocalMatrix(Matrix().apply { setScale(u * 60f / tile.width, u * 60f / tile.height) })
        fill.reset()
        fill.shader = shader
        fill.xfermode = PorterDuffXfermode(PorterDuff.Mode.MULTIPLY)
        canvas.drawRect(0f, 0f, width, u * 120f, fill)
        fill.reset()
    }

    /** The soft darker edge all around: a blurred inset shadow's fall-off, half the shade at the edge. */
    private fun drawEdges(
        canvas: Canvas,
        width: Float,
        u: Float,
    ) {
        val reach = u * 2.6f
        val height = u * 120f
        if (reach != edgeReach || width != edgeWidth || height != edgeHeight) {
            edgeReach = reach
            edgeWidth = width
            edgeHeight = height
            edgeShaders =
                listOf(
                    edgeShader(0f, 0f, reach, 0f),
                    edgeShader(width, 0f, width - reach, 0f),
                    edgeShader(0f, 0f, 0f, reach),
                    edgeShader(0f, height, 0f, height - reach),
                )
        }
        fill.reset()
        edgeShaders.forEach { shader ->
            fill.shader = shader
            canvas.drawRect(0f, 0f, width, height, fill)
        }
        fill.reset()
    }

    private fun edgeShader(
        x0: Float,
        y0: Float,
        x1: Float,
        y1: Float,
    ): LinearGradient {
        val shade = PantopusColors.tableEdgeShade
        val colors =
            intArrayOf(
                shade.copy(alpha = shade.alpha * 0.5f).toArgb(),
                shade.copy(alpha = shade.alpha * 0.16f).toArgb(),
                shade.copy(alpha = 0f).toArgb(),
            )
        return LinearGradient(x0, y0, x1, y1, colors, floatArrayOf(0f, 0.5f, 1f), Shader.TileMode.CLAMP)
    }

    private fun textStyle(
        typeface: Typeface,
        size: Float,
        color: Color,
        spacing: Float = 0f,
    ) {
        text.reset()
        text.textAlign = Paint.Align.LEFT
        text.isAntiAlias = true
        text.isSubpixelText = true
        text.typeface = typeface
        text.textSize = size
        text.color = color.toArgb()
        text.letterSpacing = spacing
    }

    /** Ink sinks into the paper where this Android can multiply text; elsewhere it sits on it, nearly the same. */
    private fun multiplyInk() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) text.blendMode = BlendMode.MULTIPLY
    }

    /** The baseline of one line of text at [size] whose line box, as tall as the size, starts at [top]. */
    private fun boxBaseline(
        top: Float,
        size: Float,
    ): Float = top + lineBoxAscent(size)

    /** From the top of a line box as tall as [size] to its baseline, with the current typeface's own metrics. */
    private fun lineBoxAscent(size: Float): Float {
        val before = text.textSize
        text.textSize = size
        val metrics = text.fontMetrics
        text.textSize = before
        return (size - (metrics.descent - metrics.ascent)) / 2f - metrics.ascent
    }

    private companion object {
        /** The picture's small lift: contrast 1.03, then saturation 1.04. */
        fun pictureColors(): ColorMatrix {
            val contrast = 1.03f
            val offset = (0.5f - 0.5f * contrast) * 255f
            val first =
                ColorMatrix(
                    floatArrayOf(
                        contrast, 0f, 0f, 0f, offset,
                        0f, contrast, 0f, 0f, offset,
                        0f, 0f, contrast, 0f, offset,
                        0f, 0f, 0f, 1f, 0f,
                    ),
                )
            val s = 1.04f
            val second =
                ColorMatrix(
                    floatArrayOf(
                        0.2126f + 0.7874f * s, 0.7152f - 0.7152f * s, 0.0722f - 0.0722f * s, 0f, 0f,
                        0.2126f - 0.2126f * s, 0.7152f + 0.2848f * s, 0.0722f - 0.0722f * s, 0f, 0f,
                        0.2126f - 0.2126f * s, 0.7152f - 0.7152f * s, 0.0722f + 0.9278f * s, 0f, 0f,
                        0f, 0f, 0f, 1f, 0f,
                    ),
                )
            return ColorMatrix().apply { setConcat(second, first) }
        }
    }
}

/** The card's own small random: the same card always falls the same way, on every app. */
internal class CardSeed(
    seed: Int,
) {
    private var state = seed.toLong() and MASK

    fun next(): Float {
        state = (state * 1664525L + 1013904223L) and MASK
        return (state.toDouble() / 4294967296.0).toFloat()
    }

    private companion object {
        const val MASK = 0xFFFFFFFFL
    }
}

/**
 * The note laid out in the pen in a block 85u wide, every word with its own small shift, turn and pressure. The pen is
 * the largest of three sizes that holds the note (plan Part 1): 7.8u on 9 rules, 7u on 10, 6u on 11, the rules always
 * filling 83.6u. A word too long for a line breaks between letters. A line in a right-to-left script runs from the
 * right. Notes too long for the 11 rules get smaller, as before, so they never run into FROM.
 *
 * Laid with leaves (plan Part 9), a note that doesn't fit 9 lines at 7.8u or 10 at 7u goes over two leaves instead, at
 * the first of 7.8u (9 lines a leaf), 7u (10) and 6u (11) that holds it; one of very many short lines keeps the above.
 */
internal class PenNote private constructor(
    val note: String,
    val number: Int,
    val u: Float,
    val size: Float,
    val pitch: Float,
    val words: List<PenWord>,
    /** The ruled lines drawn under it, and their spacing. */
    val rules: Int,
    val rulePitch: Float,
    private val leaf: LeafBreak? = null,
) {
    /** Where a note on two leaves breaks: the first leaf's lines, and the second leaf's first line. */
    private class LeafBreak(
        val first: Int,
        val secondFrom: Int,
    )

    /** It goes over two leaves. */
    val twoLeaves: Boolean get() = leaf != null

    /** The lines on the first leaf; 0 on one side. */
    val firstLeaf: Int get() = leaf?.first ?: 0

    /** The second leaf's first line: a blank line that would start it is left out. */
    val secondFrom: Int get() = leaf?.secondFrom ?: 0

    class PenWord(
        val text: String,
        val x: Float,
        val line: Int,
        val width: Float,
        val shift: Float,
        val turn: Float,
        val opacity: Float,
        /** Which word of the note this is: a word wider than a line is broken between letters over several lines. */
        val token: Int,
    )

    companion object {
        private const val RULES = 11
        private const val RULED = 83.6f

        /** The pen's three sizes (plan Part 1, D7): rules on the card, and the pen in u. 30, 27 and 23 pt on an iPhone 17. */
        private val SIZES = listOf(9 to 7.8f, 10 to 7f, RULES to 6f)

        /**
         * [note]'s lines and words at the largest size that holds it; every row counts, an empty last one too. With
         * [leaves] the smallest pen isn't used on one side: such a note goes over two leaves (plan Part 9).
         */
        fun lay(
            note: String,
            number: Int,
            u: Float,
            paint: Paint,
            leaves: Boolean = false,
        ): PenNote {
            var placed = Placed(emptyList(), 0)
            for ((rules, pen) in SIZES) {
                placed = place(note, number, u * pen, u * 85f, paint)
                val pitch = u * RULED / rules
                if (placed.lines <= rules) {
                    if (leaves && rules == RULES) onTwoLeaves(note, number, u, paint)?.let { return it }
                    return PenNote(note, number, u, u * pen, pitch, placed.words, rules, pitch)
                }
            }
            if (leaves) onTwoLeaves(note, number, u, paint)?.let { return it }
            // Longer than the 11 rules: smaller and closer, as before, on the 11 rules.
            var size = u * 6f
            var pitch = u * 7.6f
            var tries = 0
            while (placed.lines > RULES && tries < 6) {
                pitch = u * RULED / placed.lines
                size = pitch * 6f / 7.6f
                placed = place(note, number, size, u * 85f, paint)
                tries += 1
            }
            return PenNote(note, number, u, size, pitch, placed.words, RULES, u * RULED / RULES)
        }

        /**
         * [note] over two leaves at the first pen that holds it in twice its rules; null for one of very many short
         * lines. The first leaf takes the first lines as the pen wraps them, the second the rest, never fewer than two.
         */
        private fun onTwoLeaves(
            note: String,
            number: Int,
            u: Float,
            paint: Paint,
        ): PenNote? {
            for ((rules, pen) in SIZES) {
                val placed = place(note, number, u * pen, u * 85f, paint)
                val cut = leafBreak(placed, rules) ?: continue
                val pitch = u * RULED / rules
                return PenNote(note, number, u, u * pen, pitch, placed.words, rules, pitch, cut)
            }
            return null
        }

        /**
         * Where [placed] breaks over two leaves of [rules] lines each, or null when this pen can't: the first leaf
         * takes the first lines, the second the rest, never fewer than two. A blank line that would open the second
         * leaf is left out, so a closing line after it may stand alone.
         */
        private fun leafBreak(
            placed: Placed,
            rules: Int,
        ): LeafBreak? {
            if (placed.lines > rules * 2) return null
            val first = wholeWords(placed.words, min(rules, placed.lines - 2))
            // A single word taller than the first leaf: the next pen, or one side.
            if (first < 1) return null
            val blank = placed.words.none { it.line == first }
            val second = if (blank) first + 1 else first
            // The second leaf can't hold what's left once a word moved over: the next pen.
            return if (placed.lines - second > rules) null else LeafBreak(first, second)
        }

        /**
         * Where the first leaf ends so that no word is split between the leaves (the design check of November 17): a
         * word broken over several lines that would cross the break starts the second leaf instead.
         */
        private fun wholeWords(
            words: List<PenWord>,
            first: Int,
        ): Int {
            val crossing = words.firstOrNull { it.line >= first }?.token ?: return first
            val start = words.filter { it.token == crossing }.minOf { it.line }
            return min(first, start)
        }

        private class Placed(
            val words: List<PenWord>,
            val lines: Int,
        )

        private fun place(
            note: String,
            number: Int,
            size: Float,
            width: Float,
            paint: Paint,
        ): Placed {
            paint.textSize = size
            val space = paint.measureText(" ")
            val seed = CardSeed(number * 7 + 3)
            val out = ArrayList<PenWord>()
            var line = 0
            var wordAt = 0
            note.split('\n').forEach { row ->
                val backwards = row.isNotEmpty() && !Bidi(row, Bidi.DIRECTION_DEFAULT_LEFT_TO_RIGHT).baseIsLeftToRight()
                var x = 0f
                var gap = false
                splitWords(row).forEach { token ->
                    if (token == " ") {
                        gap = true
                        return@forEach
                    }
                    val shift = (seed.next() - 0.5f) * 0.34f
                    val turn = (seed.next() - 0.5f) * 1.5f
                    // The ink a little stronger (plan Part 1): 93–100%, from the same seed.
                    val opacity = 0.93f + seed.next() * 0.07f
                    fits(token, width, paint).forEach { piece ->
                        val pieceWidth = paint.measureText(piece)
                        if (gap && x > 0f) x += space
                        if (x > 0f && x + pieceWidth > width) {
                            line += 1
                            x = 0f
                        }
                        val placedAt = if (backwards) width - x - pieceWidth else x
                        out += PenWord(piece, placedAt, line, pieceWidth, shift, turn, opacity, wordAt)
                        x += pieceWidth
                        gap = false
                    }
                    wordAt += 1
                }
                line += 1
            }
            return Placed(out, line)
        }

        /** A line's words and the spaces between them, in order (a run of spaces counts each, as the web's split does). */
        private fun splitWords(row: String): List<String> {
            val out = ArrayList<String>()
            var from = 0
            while (true) {
                val at = row.indexOf(' ', from)
                if (at < 0) {
                    out += row.substring(from)
                    return out
                }
                out += row.substring(from, at)
                out += " "
                from = at + 1
            }
        }

        /** [word] as it fits on a line: whole, or broken between letters (never inside one letter or emoji). */
        private fun fits(
            word: String,
            width: Float,
            paint: Paint,
        ): List<String> {
            if (word.isEmpty()) return emptyList()
            if (paint.measureText(word) <= width) return listOf(word)
            val breaks = BreakIterator.getCharacterInstance().apply { setText(word) }
            val out = ArrayList<String>()
            var start = 0
            while (start < word.length) {
                val most = paint.breakText(word, start, word.length, true, width, null)
                var end = breaks.preceding((start + most + 1).coerceAtMost(word.length))
                if (start + most >= word.length) end = word.length
                if (end <= start) end = breaks.following(start)
                out += word.substring(start, end)
                start = end
            }
            return out
        }
    }
}

/**
 * A card's number for its seed and stamp: the server's, else the picture's own ("christmas-2026-08" is 8), else 1.
 * Kept beside the painter so a shared picture and the table agree.
 */
internal fun cardNumber(
    number: Int?,
    design: String,
): Int = number ?: design.substringAfterLast('-').toIntOrNull() ?: 1

/** The postmark's "NOV 6" from a mailed day, by the phone's own calendar. */
internal fun cardPostmarkDay(mailedOn: String?): String = HolidayCardTimes.postmarkDay(mailedOn, HolidayCardTimes.zone(null))

/** The card's paper as a canvas colour. */
internal fun cardPaperColor(paper: String?): Int = HolidayCardArt.paper(paper).toArgb()

// The welcome letter's sheet (plan Part 10), in hundredths of the card's width.
private const val LETTER_HEAD = 6f
private const val LETTER_HEAD_Y = 20f
private const val LETTER_MARGIN = 14f
private const val LETTER_FIRST_LINE = 34f
private const val LETTER_LINE_STEP = 8f
private const val LETTER_LINE_WIDTH = 0.9f
private const val LETTER_FOLD_Y = 80f
private const val LETTER_FOLD_WIDTH = 0.6f

// The first leaf's "over" (plan Part 9), in hundredths of the card's width; the arrow in its own 40 by 16 box.
private const val OVER = "over"
private const val OVER_SIZE = 5.6f
private const val OVER_INK = 0.82f
private const val OVER_TURN = 2f
private const val OVER_RIGHT = 8f
private const val OVER_TOP = 97.5f
private const val OVER_GAP = 1.6f
private const val OVER_ARROW_WIDE = 8f
private const val OVER_ARROW_HIGH = 3.2f
private const val OVER_BOX_WIDE = 40f
private const val OVER_STROKE = 1.7f

/** Each line of writing's length: a short last line, like the end of a paragraph. */
private val LETTER_LINES = floatArrayOf(72f, 68f, 70f, 64f, 71f, 40f)
