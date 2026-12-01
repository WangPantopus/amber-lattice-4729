@file:Suppress("PackageNaming", "MagicNumber", "LongParameterList")

package app.pantopus.android.ui.screens.mailbox.cards.table

import android.content.Context
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import app.pantopus.android.data.api.models.mailbox.v2.MailCardFront
import app.pantopus.android.data.api.models.mailbox.v2.MailCardFrontThumb
import kotlin.concurrent.thread
import kotlin.math.abs

/** A style's photo window outline: the box, the ellipse inside it, or the box with a half-circle top. */
internal enum class StyleMask { Rect, Arch, Round }

/** The faces a style's words are set in: Pinyon Script, Cormorant Garamond, or the apps' pen (Nothing You Could Do). */
internal enum class StyleFont { Script, Serif, Pen }

/**
 * A shadow under words, in face units (1 = 1% of the face's width), as styles.json gives it: a CSS text shadow (its blur
 * is twice the spread's standard deviation) or a drop shadow (its blur is the standard deviation).
 */
internal class StyleShadow(
    val drop: Boolean,
    val x: Float,
    val y: Float,
    val blur: Float,
    val color: Int,
)

/** How words are filled: a colour, the foil (dark or light), or a named gradient (Isaiah's gold ring). */
internal sealed interface StyleFill {
    class Solid(
        val color: Int,
    ) : StyleFill

    class Foil(
        val light: Boolean,
    ) : StyleFill

    class Gradient(
        val name: String,
    ) : StyleFill
}

/** A gradient from styles.json: radial (over its shape's box) or linear ([from] to [to], 0 to 1 of its box). */
internal class StyleGradient(
    val radial: Boolean,
    val offsets: FloatArray,
    val colors: IntArray,
    val from: FloatArray = floatArrayOf(0f, 0f),
    val to: FloatArray = floatArrayOf(1f, 1f),
)

/** Part of a line set another way (the ampersands); each field null where it takes the line's own. */
internal class StyleRun(
    val text: String,
    val font: StyleFont?,
    val weight: Int?,
    val italic: Boolean?,
    val uppercase: Boolean?,
    val color: Int?,
    val letterSpacing: Float?,
    val sizeScale: Float,
    /** Its baseline below the line's, in em of the run's size. */
    val baselineShift: Float,
    /** Space either side, in em of the run's size. */
    val padding: Float,
)

/** Isaiah 9:6's ring: the words round a circle, clockwise from its top, spread to [textLength] by spacing alone. */
internal class StyleRing(
    val cx: Float,
    val cy: Float,
    val r: Float,
    val textLength: Float,
)

/**
 * One line of words (or a verse, or the ring), where the board set it: drawn at [baseline] (measured in Chrome with
 * these fonts), centred in or starting at its box ([boxX], [boxW]). `{family}` is the caption, `{year}` the year.
 */
internal class StyleWords(
    val role: String,
    val text: String,
    val font: StyleFont,
    val weight: Int,
    val italic: Boolean,
    val uppercase: Boolean,
    val size: Float,
    /** Em, after every letter, the last included (CSS). */
    val letterSpacing: Float,
    val fill: StyleFill,
    val shadows: List<StyleShadow>,
    val lineHeight: Float,
    val top: Float,
    val baseline: Float,
    val align: Paint.Align,
    val boxX: Float,
    val boxW: Float,
    /** The family line shrinks to this width, never below [fitMin] × its size; null: no fitting. */
    val fitWidth: Float?,
    val fitMin: Float,
    val runs: List<StyleRun>,
    /** A turn in degrees about ([originX], [originY]) (the plaid tag's -4°). */
    val rotate: Float,
    val originX: Float,
    val originY: Float,
    /** A verse broken into exactly these lines. */
    val lines: List<String>,
    /** What a family line prints with no caption ("{year}"); null: the line is left out. */
    val withoutFamily: String?,
    val ring: StyleRing?,
    /** The ring's own spacing, in face units. */
    val ringSpacing: Float,
) {
    val family: Boolean get() = role == "family"
}

/** One snowflake of Snowfall: across at [left], its fall and sway each on its own clock. */
internal class StyleFlake(
    val left: Float,
    val opacity: Float,
    val fallSeconds: Float,
    val fallDelay: Float,
    val swaySeconds: Float,
    val swayDelay: Float,
    /** `dot`, `flake1`, `flake2` or `flake3`. */
    val kind: String,
    val size: Float,
)

/**
 * An effect a style has, under the photo (styles.json `effects`): its [type] (`twinkle`, `glow`, `starTwinkle`,
 * `windowGlow`, `ring`, `candle`, `snow`, `foil`), its shape in face units and its own clock. Every picture shows its
 * still frame; only the card table plays it.
 */
internal class StyleEffect(
    val type: String,
    val rect: Boolean,
    val cx: Float,
    val cy: Float,
    val rx: Float,
    val ry: Float,
    val x: Float,
    val y: Float,
    val w: Float,
    val h: Float,
    val gradient: String?,
    val color: Int,
    val opacity: Float,
    val seconds: Float,
    val delay: Float,
    val r: Float = 0f,
    val strokeWidth: Float = 0f,
    val dash: FloatArray? = null,
    val sprite: String? = null,
    val softLight: Boolean = false,
    val flakes: List<StyleFlake> = emptyList(),
)

/** A shape's two layer files (stems; `<stem>-960.webp`), either one absent. */
internal class StyleLayerNames(
    val back: String?,
    val over: String?,
)

/** One decorated style for the photo card (photo-styles round, 2026-11-30), as styles.json has it. */
internal class PhotoStyle(
    val id: String,
    val name: String,
    val family: String,
    /** One of the three frames: what a build that doesn't know this style draws, and what goes in `front.frame`. */
    val fallback: String,
    /** The table it opens on: `nostalgia` or `reverence`. */
    val mood: String,
    /** Its art's name (Joy, Noel and Peace share `joy`): Glory's effect pictures are `<art>-fx-<sprite>`. */
    val art: String,
    /** The crop it asks the studio for: `portrait`, `square`, or `any` (the photo's own). */
    val shape: String,
    /** The photo fills its whole window, cropped at ([focusX], [focusY]) (Moonlit Script's full bleed). */
    val cover: Boolean,
    val focusX: Float,
    val focusY: Float,
    /** The face's plain colour, shown until its back layer has come. */
    val stock: Int,
    /** "Red Linen: Merry Christmas": what a screen reader says after "A photo card,". */
    val spoken: String,
    val mask: StyleMask,
    /** The photo's box per shape, in face units. */
    val boxes: Map<String, RectF>,
    val layers: Map<String, StyleLayerNames>,
    val words: List<StyleWords>,
    val effects: List<StyleEffect>,
    /** The paper grain multiplied over the face, 0 to 1 (0: none). */
    val grain: Float,
    /** `gilded` for Joy, Noel and Peace: one tile, named [groupName], its [word] chosen under the preview. */
    val group: String?,
    val groupName: String?,
    val word: String?,
) {
    /** The shape a photo [aspect] wide to high takes: the style's own, else the nearest of 4:5, 1:1 and 4:3. */
    fun shapeFor(aspect: Float?): String {
        if (shape != ANY) return shape
        val ratio = aspect?.takeIf { it > 0f } ?: return PORTRAIT
        return SHAPES.minByOrNull { (_, r) -> abs(r - ratio) }?.first ?: PORTRAIT
    }

    /** The photo's box for [shape] on a face [u] wide per unit; the first box when there's none for it. */
    fun photoBox(
        shape: String,
        u: Float,
        out: RectF,
    ) {
        val box = boxes[shape] ?: boxes.values.first()
        out.set(box.left * u, box.top * u, box.right * u, box.bottom * u)
    }

    fun layersFor(shape: String): StyleLayerNames? = layers[shape] ?: layers.values.firstOrNull()

    companion object {
        const val ANY = "any"
        const val PORTRAIT = "portrait"
        private val SHAPES = listOf(PORTRAIT to 0.8f, "square" to 1f, "landscape" to 4f / 3f)

        /** [box] in [mask]'s outline; the arch's top a half circle, its foot corners [u] × 0.5. */
        fun outline(
            mask: StyleMask,
            box: RectF,
            u: Float,
            out: Path,
        ) {
            out.reset()
            when (mask) {
                StyleMask.Rect -> out.addRect(box, Path.Direction.CW)
                StyleMask.Round -> out.addOval(box, Path.Direction.CW)
                StyleMask.Arch -> {
                    val r = box.width() / 2f
                    val foot = u * 0.5f
                    out.addRoundRect(box, floatArrayOf(r, r, r, r, foot, foot, foot, foot), Path.Direction.CW)
                }
            }
        }
    }
}

/**
 * What styles.json says for every style: its gradients, the two foils, the families' order and the layer files' two
 * widths ([large] for the table and the larger views, [small] for lists, the mantel and the studio row).
 */
internal class PhotoStyleBook(
    val styles: Map<String, PhotoStyle>,
    val gradients: Map<String, StyleGradient>,
    val foilDark: StyleGradient?,
    val foilLight: StyleGradient?,
    val families: List<String>,
    val large: Int = 1440,
    val small: Int = 480,
    /** Each effect's keyframes, `[offset, value…]` (board.html's), for the table's moving effects. */
    val keyframes: Map<String, List<FloatArray>> = emptyMap(),
    /** Snowfall's three flake glyphs: each arm's path and its turn, in a 20 × 20 box about the middle. */
    val flakes: Map<String, List<Pair<String, Float>>> = emptyMap(),
)

/**
 * The decorated styles (photo-styles round, 2026-11-30), read once from the app's own copy of `styles.json`
 * (`assets/photo-styles/styles.json`, byte for byte the one every app carries). Only a photo card's front ever has one.
 * A style this build doesn't know draws the front's fallback frame, as a build from before the round does.
 */
internal object PhotoStyles {
    const val ASSET = "photo-styles/styles.json"
    const val FAMILY = "{family}"
    const val YEAR = "{year}"
    const val YEAR_HEAD = "{yearHead}"
    const val YEAR_TAIL = "{yearTail}"
    const val GILDED = "gilded"

    @Volatile
    private var loaded: PhotoStyleBook? = null

    @Volatile
    private var app: Context? = null

    /** The app, so a style is found from anywhere; its file is read now, off the main thread, so no card waits for it. */
    fun attach(context: Context) {
        val app = context.applicationContext
        this.app = app
        thread(name = "photo-styles", isDaemon = true) { load(app) }
    }

    /** Every style, read on first use (a small file in the app). */
    fun load(context: Context): PhotoStyleBook =
        loaded ?: synchronized(this) {
            loaded ?: read(context.applicationContext).also { loaded = it }
        }

    /** The book, read on first use. */
    val book: PhotoStyleBook? get() = loaded ?: app?.let(::load)

    /** The style [id]; null for none or one this build doesn't know. */
    fun find(id: String?): PhotoStyle? = id?.let { book?.styles?.get(it) }

    fun find(
        context: Context,
        id: String?,
    ): PhotoStyle? = id?.let { load(context).styles[it] }

    /** The styles the server offers that this build can draw, in the studio's order (by family, then the file's). */
    fun offered(
        context: Context,
        ids: List<String>,
    ): List<PhotoStyle> {
        val book = load(context)
        val wanted = ids.toSet()
        val inOrder = book.styles.values.filter { it.id in wanted }
        return inOrder.sortedBy { book.families.indexOf(it.family).let { i -> if (i < 0) Int.MAX_VALUE else i } }
    }

    /** A front's style, when it has one this build knows. */
    fun of(front: MailCardFront?): PhotoStyle? = find(front?.style)

    /** "A photo card, Red Linen: Merry Christmas, The Huber Family"; null for a front without a style. */
    fun spoken(front: MailCardFront?): String? {
        val style = of(front) ?: return null
        val family = front?.caption?.trim().orEmpty()
        return "A photo card, ${style.spoken}" + if (family.isNotEmpty()) ", $family" else ""
    }

    /** A row's or the mantel's small front, read the same way once its photo shows; a covered one as before. */
    fun spoken(thumb: MailCardFrontThumb): String? =
        if (thumb.covered) null else spoken(MailCardFront(thumb.frame, thumb.caption, thumb.style))

    /** [text] with its tokens filled: the caption, the year, and Garland Arch's "20" and "26". */
    fun words(
        text: String,
        caption: String,
        year: Int,
    ): String {
        if ('{' !in text) return text
        val y = year.toString()
        return text
            .replace(FAMILY, caption)
            .replace(YEAR_HEAD, y.take(2))
            .replace(YEAR_TAIL, y.drop(2))
            .replace(YEAR, y)
    }

    private fun read(context: Context): PhotoStyleBook =
        runCatching {
            val json = context.assets.open(ASSET).bufferedReader().use { it.readText() }
            PhotoStyleJson.parse(json)
        }.getOrElse { PhotoStyleBook(emptyMap(), emptyMap(), null, null, emptyList()) }
}
