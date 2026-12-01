@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.mailbox.cards.table

import android.graphics.Bitmap
import android.graphics.BlendMode
import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.RadialGradient
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.os.Build
import androidx.compose.ui.graphics.toArgb
import app.pantopus.android.ui.theme.PantopusColors
import java.util.Locale
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/** A style's pictures (photo-styles round): under the photo, over it (words excepted), and Glory's effect pictures. */
internal class StyleLayers(
    val back: Bitmap?,
    val over: Bitmap?,
    val sprites: Map<String, Bitmap> = emptyMap(),
)

/**
 * Draws a decorated style's front (photo-styles round, 2026-11-30) as styles.json and STYLES-JSON.md lay it out, in face
 * units: the back layer (its stock colour until it comes), its effects' still frames, the photo in its window and mask
 * (or the veil while it's covered), the over layer and the words. The face painter's grain and soft edge go over it all.
 * Foil sits at [StyleClock.foil] (the board's 0.3 at rest).
 */
internal class PhotoStylePainter(
    private val art: CardFaceArt,
    private val picturePaint: Paint,
) {
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val text = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG)
    private val veilText = Paint(Paint.ANTI_ALIAS_FLAG)
    private val layerPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val path = Path()
    private val face = RectF()
    private val oval = RectF()
    private val source = Rect()
    private val photo = RectF()

    /** The whole front: the under side, its effects at [StyleClock] (still but on the table), the photo, the over side. */
    fun draw(
        canvas: Canvas,
        u: Float,
        style: PhotoStyle,
        words: CardFaceWords,
        picture: CardPicture?,
        layers: StyleLayers?,
        crop: Rect?,
        clock: StyleClock = StyleClock.Still,
    ) {
        val shape = style.shapeFor(aspectOf(words, picture, crop))
        under(canvas, u, style, layers)
        effects(canvas, u, style, layers, clock)
        photo(canvas, u, style, shape, picture, words.veil, crop)
        over(canvas, u, style, words, layers, clock)
    }

    /** The photo's shape for this front: its crop's, its picture's, or the shape the server gave. */
    fun aspectOf(
        words: CardFaceWords,
        picture: CardPicture?,
        crop: Rect?,
    ): Float? =
        crop?.let { it.width().toFloat() / max(1, it.height()) }
            ?: picture?.let { it.bitmap.width.toFloat() / it.bitmap.height }
            ?: words.photoAspect

    /** The stock colour, then the back layer over it once it has come. */
    fun under(
        canvas: Canvas,
        u: Float,
        style: PhotoStyle,
        layers: StyleLayers?,
    ) {
        canvas.drawColor(style.stock)
        layers?.back?.let { drawLayer(canvas, u, it) }
    }

    /** The effects under the photo at [clock]: still everywhere but the card table. */
    fun effects(
        canvas: Canvas,
        u: Float,
        style: PhotoStyle,
        layers: StyleLayers?,
        clock: StyleClock,
    ) {
        val book = PhotoStyles.book ?: return
        style.effects.forEach { effect ->
            when (effect.type) {
                "twinkle", "glow" -> glow(canvas, u, effect, book, clock)
                "starTwinkle" -> dot(canvas, u, effect, clock.alpha(effect, effect.opacity))
                "windowGlow" -> window(canvas, u, effect, clock.alpha(effect, 1f))
                "ring" -> ring(canvas, u, effect, clock.dashOffset(effect))
                "candle" -> layers?.sprites?.get(effect.sprite)?.let { sprite(canvas, u, it, effect, clock.alpha(effect, 1f)) }
                "snow" -> clock.snow(canvas, u, effect)
                else -> Unit
            }
        }
    }

    /** The photo in its window and mask, cropped at the style's focus; the window's own colour or the veil without it. */
    fun photo(
        canvas: Canvas,
        u: Float,
        style: PhotoStyle,
        shape: String,
        picture: CardPicture?,
        veil: String?,
        crop: Rect?,
    ) {
        style.photoBox(shape, u, photo)
        val restore = canvas.save()
        PhotoStyle.outline(style.mask, photo, u, path)
        canvas.clipPath(path)
        fill.reset()
        fill.color = PantopusColors.cardFrontBox.toArgb()
        canvas.drawRect(photo, fill)
        if (picture != null) {
            val whole = crop ?: Rect(0, 0, picture.bitmap.width, picture.bitmap.height)
            coverInside(whole, photo.width() / photo.height(), source, style.focusX, style.focusY)
            canvas.drawBitmap(picture.bitmap, source, photo, picturePaint)
        } else if (veil != null) {
            PhotoFront.drawVeil(canvas, photo, veil, style.fallback == PhotoFront.MIDNIGHT, u, veilText, fill)
        }
        canvas.restoreToCount(restore)
    }

    /** The over layer, then the words in order. */
    fun over(
        canvas: Canvas,
        u: Float,
        style: PhotoStyle,
        words: CardFaceWords,
        layers: StyleLayers?,
        clock: StyleClock,
    ) {
        layers?.over?.let { drawLayer(canvas, u, it) }
        val caption = words.caption.trim()
        style.words.forEach { line -> drawWords(canvas, u, line, caption, words.year, clock.foil) }
    }

    private fun drawLayer(
        canvas: Canvas,
        u: Float,
        bitmap: Bitmap,
    ) {
        face.set(0f, 0f, u * 100f, u * 120f)
        canvas.drawBitmap(bitmap, null, face, layerPaint)
    }

    // ---- Effects' frames ----

    /** A bulb's or a star's glow: its gradient over its ellipse, at [StyleClock.glow]'s opacity and scale. */
    private fun glow(
        canvas: Canvas,
        u: Float,
        effect: StyleEffect,
        book: PhotoStyleBook,
        clock: StyleClock,
    ) {
        val gradient = book.gradients[effect.gradient] ?: return
        val (alpha, scale) = clock.glow(effect)
        fill.reset()
        fill.isAntiAlias = true
        fill.shader = RadialGradient(0f, 0f, 1f, gradient.colors, gradient.offsets, Shader.TileMode.CLAMP)
        fill.alpha = (alpha * 255f).toInt().coerceIn(0, 255)
        val restore = canvas.save()
        canvas.translate(effect.cx * u, effect.cy * u)
        canvas.scale(effect.rx * u * scale, effect.ry * u * scale)
        canvas.drawCircle(0f, 0f, 1f, fill)
        canvas.restoreToCount(restore)
        fill.shader = null
    }

    private fun dot(
        canvas: Canvas,
        u: Float,
        effect: StyleEffect,
        alpha: Float,
    ) {
        fill.reset()
        fill.isAntiAlias = true
        fill.color = effect.color
        fill.alpha = (alpha * 255f).toInt().coerceIn(0, 255)
        oval.set((effect.cx - effect.rx) * u, (effect.cy - effect.ry) * u, (effect.cx + effect.rx) * u, (effect.cy + effect.ry) * u)
        canvas.drawOval(oval, fill)
    }

    private fun window(
        canvas: Canvas,
        u: Float,
        effect: StyleEffect,
        alpha: Float,
    ) {
        fill.reset()
        fill.isAntiAlias = true
        fill.color = effect.color
        fill.alpha = (alpha * 255f).toInt().coerceIn(0, 255)
        oval.set(effect.x * u, effect.y * u, (effect.x + effect.w) * u, (effect.y + effect.h) * u)
        canvas.drawRoundRect(oval, effect.rx * u, effect.ry * u, fill)
    }

    /** Isaiah's travelling light: a short dash on the outer ring, from its rightmost point, clockwise. */
    private fun ring(
        canvas: Canvas,
        u: Float,
        effect: StyleEffect,
        offset: Float,
    ) {
        val dash = effect.dash ?: return
        stroke.reset()
        stroke.isAntiAlias = true
        stroke.style = Paint.Style.STROKE
        stroke.color = effect.color
        stroke.strokeWidth = effect.strokeWidth * u
        stroke.strokeCap = Paint.Cap.ROUND
        stroke.pathEffect = DashPathEffect(FloatArray(dash.size) { dash[it] * u }, offset * u)
        path.reset()
        oval.set((effect.cx - effect.r) * u, (effect.cy - effect.r) * u, (effect.cx + effect.r) * u, (effect.cy + effect.r) * u)
        path.addArc(oval, 0f, 359.99f)
        canvas.drawPath(path, stroke)
        stroke.pathEffect = null
    }

    /** One of Glory's pictures over the whole face; the warm one blends soft light where Android can. */
    private fun sprite(
        canvas: Canvas,
        u: Float,
        bitmap: Bitmap,
        effect: StyleEffect,
        alpha: Float,
    ) {
        fill.reset()
        fill.isFilterBitmap = true
        fill.alpha = (alpha * 255f).toInt().coerceIn(0, 255)
        if (effect.softLight) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                fill.blendMode = BlendMode.SOFT_LIGHT
            } else {
                fill.xfermode = PorterDuffXfermode(PorterDuff.Mode.OVERLAY)
            }
        }
        face.set(0f, 0f, u * 100f, u * 120f)
        canvas.drawBitmap(bitmap, null, face, fill)
        fill.reset()
    }

    // ---- Words ----

    /** One line, a verse or the ring. A family line with no caption prints its `withoutFamily`, or is left out. */
    private fun drawWords(
        canvas: Canvas,
        u: Float,
        line: StyleWords,
        caption: String,
        year: Int,
        foil: Float,
    ) {
        val text =
            when {
                line.family && caption.isEmpty() -> line.withoutFamily ?: return
                else -> line.text
            }
        val restore = canvas.save()
        if (line.rotate != 0f) canvas.rotate(line.rotate, line.originX * u, line.originY * u)
        when {
            line.ring != null -> drawRing(canvas, u, line, line.ring)
            line.lines.isNotEmpty() -> drawVerse(canvas, u, line)
            else -> drawLine(canvas, u, line, PhotoStyles.words(text, caption, year), foil)
        }
        canvas.restoreToCount(restore)
    }

    /** One line, its runs in turn, centred in its box or from its left; a family line shrunk to fit. */
    private fun drawLine(
        canvas: Canvas,
        u: Float,
        line: StyleWords,
        words: String,
        foil: Float,
    ) {
        val pieces = pieces(line, words)
        var size = line.size * u
        var total = width(line, pieces, size)
        val fit = line.fitWidth
        if (line.family && fit != null && total > fit * u) {
            size *= max(line.fitMin, fit * u / total)
            total = width(line, pieces, size)
        }
        var x = if (line.align == Paint.Align.LEFT) line.boxX * u else (line.boxX + line.boxW / 2f) * u - total / 2f
        val baseline = line.baseline * u
        pieces.forEach { (run, piece) ->
            setText(line, run, size)
            val runSize = text.textSize
            val spacing = text.letterSpacing
            x += (run?.padding ?: 0f) * runSize
            val advance = text.measureText(piece)
            shader(line, run, u, foil)?.let { text.shader = it }
            // CSS puts a letter's spacing after it, Android half on each side: start half a space earlier.
            drawShadowed(canvas, line, piece, x - spacing * runSize / 2f, baseline + (run?.baselineShift ?: 0f) * runSize, u)
            text.shader = null
            x += advance + (run?.padding ?: 0f) * runSize
        }
    }

    /** A verse, broken into exactly its lines, each centred, [StyleWords.lineHeight] × its size apart. */
    private fun drawVerse(
        canvas: Canvas,
        u: Float,
        line: StyleWords,
    ) {
        setText(line, null, line.size * u)
        val center = (line.boxX + line.boxW / 2f) * u
        val pitch = line.lineHeight * line.size * u
        line.lines.forEachIndexed { i, row ->
            val shown = if (line.uppercase) row.uppercase(Locale.ROOT) else row
            val width = text.measureText(shown)
            val x = center - width / 2f - text.letterSpacing * text.textSize / 2f
            drawShadowed(canvas, line, shown, x, line.baseline * u + pitch * i, u)
        }
    }

    /** The names round Isaiah's photo: standing on the circle, clockwise from its top, spread to the ring's length. */
    private fun drawRing(
        canvas: Canvas,
        u: Float,
        line: StyleWords,
        ring: StyleRing,
    ) {
        setText(line, null, line.size * u)
        val count = line.text.length.coerceAtLeast(1)
        text.letterSpacing = 0f
        val glyphs = text.measureText(line.text)
        // Spread by spacing alone to the ring's length, as SVG's lengthAdjust="spacing" does.
        text.letterSpacing = max(0f, (ring.textLength * u - glyphs) / (count * text.textSize))
        path.reset()
        oval.set((ring.cx - ring.r) * u, (ring.cy - ring.r) * u, (ring.cx + ring.r) * u, (ring.cy + ring.r) * u)
        path.addArc(oval, -90f, 359.99f)
        val reach = (ring.r + line.size) * u
        PhotoStyles.book?.gradients?.get((line.fill as? StyleFill.Gradient)?.name)?.let { gradient ->
            text.shader =
                LinearGradient(
                    ring.cx * u - reach,
                    ring.cy * u - reach,
                    ring.cx * u + reach,
                    ring.cy * u + reach,
                    gradient.colors,
                    gradient.offsets,
                    Shader.TileMode.CLAMP,
                )
        }
        canvas.drawTextOnPath(line.text, path, -text.letterSpacing * text.textSize / 2f, 0f, text)
        text.shader = null
    }

    /** The line's runs (or the whole line as one) with the caption and year filled in, uppercased where asked. */
    private fun pieces(
        line: StyleWords,
        words: String,
    ): List<Pair<StyleRun?, String>> {
        if (line.runs.isEmpty()) return listOf(null to (if (line.uppercase) words.uppercase(Locale.ROOT) else words))
        return line.runs.map { run -> run to (if (run.uppercase ?: line.uppercase) run.text.uppercase(Locale.ROOT) else run.text) }
    }

    private fun width(
        line: StyleWords,
        pieces: List<Pair<StyleRun?, String>>,
        size: Float,
    ): Float =
        pieces.sumOf { (run, piece) ->
            setText(line, run, size)
            (text.measureText(piece) + 2f * (run?.padding ?: 0f) * text.textSize).toDouble()
        }.toFloat()

    private fun setText(
        line: StyleWords,
        run: StyleRun?,
        lineSize: Float,
    ) {
        val font = run?.font ?: line.font
        val italic = run?.italic ?: line.italic
        text.reset()
        text.isAntiAlias = true
        text.isSubpixelText = true
        text.typeface = typeface(font, italic)
        text.textSize = lineSize * (run?.sizeScale ?: 1f)
        text.letterSpacing = run?.letterSpacing ?: line.letterSpacing
        text.color = run?.color ?: (line.fill as? StyleFill.Solid)?.color ?: PantopusColors.cardYearInk.toArgb()
        // Cormorant is one variable font: its weight is a setting (Android 8, the app's oldest).
        if (font == StyleFont.Serif) text.fontVariationSettings = "'wght' ${run?.weight ?: line.weight}"
    }

    private fun typeface(
        font: StyleFont,
        italic: Boolean,
    ): Typeface =
        when (font) {
            StyleFont.Script -> art.script
            StyleFont.Pen -> art.hand
            StyleFont.Serif -> if (italic) art.serifItalic else art.serif
        }

    /**
     * Foil as the board paints it: a tile 3.2 × the line box wide and its height tall, its left at box.x − 2.2 × box.w ×
     * [p], the gradient at its angle across it. A run with its own colour (an ampersand) isn't foiled.
     */
    private fun shader(
        line: StyleWords,
        run: StyleRun?,
        u: Float,
        p: Float,
    ): Shader? {
        val foil = (line.fill as? StyleFill.Foil)?.takeIf { run?.color == null } ?: return null
        val book = PhotoStyles.book
        val gradient = (if (foil.light) book?.foilLight else book?.foilDark) ?: return null
        val tileWidth = 3.2f * line.boxW * u
        val tileLeft = (line.boxX - 2.2f * line.boxW * p) * u
        val top = line.top * u
        val height = line.lineHeight * line.size * u
        val radians = Math.toRadians(gradient.from[0].toDouble())
        val dx = sin(radians).toFloat()
        val dy = -cos(radians).toFloat()
        val half = (abs(tileWidth * dx) + abs(height * dy)) / 2f
        val cx = tileLeft + tileWidth / 2f
        val cy = top + height / 2f
        val tile = Shader.TileMode.CLAMP
        return LinearGradient(cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half, gradient.colors, gradient.offsets, tile)
    }

    /** The words with each of the line's shadows (one a pass: Android takes one shadow a draw), the words on top. */
    private fun drawShadowed(
        canvas: Canvas,
        line: StyleWords,
        words: String,
        x: Float,
        y: Float,
        u: Float,
    ) {
        if (line.shadows.isEmpty()) {
            canvas.drawText(words, x, y, text)
            return
        }
        line.shadows.forEach { shadow ->
            text.setShadowLayer(shadowRadius(shadow, u), shadow.x * u, shadow.y * u, shadow.color)
            canvas.drawText(words, x, y, text)
        }
        text.clearShadowLayer()
    }

    private companion object {
        /**
         * Android's blur radius for a CSS shadow: a text shadow's blur is two standard deviations, a drop shadow's one;
         * Android takes sigma = radius × 0.57735 + 0.5 px.
         */
        fun shadowRadius(
            shadow: StyleShadow,
            u: Float,
        ): Float {
            val sigma = if (shadow.drop) shadow.blur * u else shadow.blur * u / 2f
            return max(0.01f, (sigma - 0.5f) / 0.57735f)
        }
    }
}

/**
 * When a style's effects are drawn: still (every picture, and the table with animations off), or, on the card table, at
 * a moment of their loops (photo-styles PR 2). The still frame is the board's `.still`: glows full, stars at their own
 * opacity, the ring's light at its start, no snow, and the foil at 0.3.
 */
internal open class StyleClock {
    open val foil: Float get() = FOIL_REST

    open fun alpha(
        effect: StyleEffect,
        still: Float,
    ): Float = still

    /** A glow's opacity and scale about its centre. */
    open fun glow(effect: StyleEffect): Pair<Float, Float> = 1f to 1f

    open fun dashOffset(effect: StyleEffect): Float = 0f

    open fun snow(
        canvas: Canvas,
        u: Float,
        effect: StyleEffect,
    ) = Unit

    companion object {
        const val FOIL_REST = 0.3f
        val Still = StyleClock()
    }
}

/**
 * The middle of [base] at [shape] (width / height), into [out], placed at ([focusX], [focusY]) of the room left over
 * (CSS object-position; the middle by default): a chosen crop shown in a window of another shape.
 */
internal fun coverInside(
    base: Rect,
    shape: Float,
    out: Rect,
    focusX: Float = 0.5f,
    focusY: Float = 0.5f,
) {
    val cropWidth = min(base.width().toFloat(), base.height() * shape)
    val cropHeight = cropWidth / shape
    val left = base.left + (base.width() - cropWidth) * focusX
    val top = base.top + (base.height() - cropHeight) * focusY
    out.set(left.toInt(), top.toInt(), (left + cropWidth).toInt(), (top + cropHeight).toInt())
}
