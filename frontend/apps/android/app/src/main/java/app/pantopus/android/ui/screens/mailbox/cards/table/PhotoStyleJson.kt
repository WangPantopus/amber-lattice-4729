@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions")

package app.pantopus.android.ui.screens.mailbox.cards.table

import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import androidx.core.graphics.toColorInt
import org.json.JSONArray
import org.json.JSONObject

/**
 * Reads `styles.json` (photo-styles round; the web styles session writes it from the board, and `STYLES-JSON.md` beside
 * it says how to draw one) into the app's [PhotoStyleBook]. Places and sizes are in face units (100 wide, 120 high);
 * colours are CSS (`#` and six hex digits, or `rgba(…)`). A style it can't read is left out, so its cards draw their
 * fallback frame.
 */
internal object PhotoStyleJson {
    fun parse(json: String): PhotoStyleBook {
        val root = JSONObject(json)
        val styles = root.optJSONArray("styles") ?: JSONArray()
        val gradients = root.optJSONObject("gradients")
        val foil = root.optJSONObject("foil")
        val sizes = root.optJSONObject("files")?.optJSONArray("sizes")
        return PhotoStyleBook(
            styles =
                (0 until styles.length())
                    .mapNotNull { i -> runCatching { style(styles.getJSONObject(i)) }.getOrNull() }
                    .associateBy { it.id },
            gradients = gradients?.let { all -> keys(all).associateWith { gradient(all.getJSONObject(it)) } }.orEmpty(),
            foilDark = foil?.optJSONObject("dark")?.let(::foil),
            foilLight = foil?.optJSONObject("light")?.let(::foil),
            families = strings(root.optJSONArray("families")),
            large = sizes?.optInt(0, 1440) ?: 1440,
            small = sizes?.optInt(1, 480) ?: 480,
            keyframes = root.optJSONObject("keyframes")?.let(::keyframes).orEmpty(),
            flakes = root.optJSONObject("snow")?.let(::flakes).orEmpty(),
        )
    }

    /** `keyframes.<type>.frames`: `[[offset, value…]]`; types with no frames (ring, fall, sway) are left to the code. */
    private fun keyframes(o: JSONObject): Map<String, List<FloatArray>> =
        keys(o).mapNotNull { type ->
            val frames = o.optJSONObject(type)?.optJSONArray("frames") ?: return@mapNotNull null
            type to
                (0 until frames.length()).map { i ->
                    frames.getJSONArray(i).let { f -> FloatArray(f.length()) { f.getDouble(it).toFloat() } }
                }
        }.toMap()

    /** `snow.flake1-3.paths`: `[{d, rotate}]`. */
    private fun flakes(o: JSONObject): Map<String, List<Pair<String, Float>>> =
        keys(o).mapNotNull { kind ->
            val paths = o.optJSONObject(kind)?.optJSONArray("paths") ?: return@mapNotNull null
            kind to
                (0 until paths.length()).map { i ->
                    paths.getJSONObject(i).let { it.getString("d") to it.optDouble("rotate", 0.0).toFloat() }
                }
        }.toMap()

    private fun style(o: JSONObject): PhotoStyle {
        val window = o.getJSONObject("window")
        val boxes = window.getJSONObject("boxes")
        val layers = o.getJSONObject("layers")
        val focus = window.optJSONArray("focus")
        return PhotoStyle(
            id = o.getString("id"),
            name = o.getString("name"),
            family = o.optString("family"),
            fallback = o.optString("fallback", PhotoFront.HEIRLOOM),
            mood = o.optString("mood", "nostalgia"),
            art = o.optString("art", o.getString("id")),
            shape = o.optString("shape", PhotoStyle.ANY),
            cover = o.optString("fit") == "cover",
            focusX = focus?.optDouble(0, 0.5)?.toFloat() ?: 0.5f,
            focusY = focus?.optDouble(1, 0.5)?.toFloat() ?: 0.5f,
            stock = color(o.getString("stock")),
            spoken = o.optString("spoken", o.getString("name")),
            mask = mask(window.optString("mask")),
            boxes =
                keys(boxes).associateWith { shape ->
                    val b = boxes.getJSONObject(shape)
                    val x = b.getDouble("x").toFloat()
                    val y = b.getDouble("y").toFloat()
                    RectF(x, y, x + b.getDouble("w").toFloat(), y + b.getDouble("h").toFloat())
                },
            layers =
                keys(layers).associateWith { shape ->
                    val l = layers.getJSONObject(shape)
                    StyleLayerNames(stem(l, "back"), stem(l, "over"))
                },
            words = list(o.optJSONArray("words"), ::words),
            effects = list(o.optJSONArray("effects"), ::effect),
            grain = o.optDouble("grain", 0.5).toFloat(),
            group = o.optString("group").takeIf { it.isNotEmpty() },
            groupName = o.optString("groupName").takeIf { it.isNotEmpty() },
            word = o.optString("word").takeIf { it.isNotEmpty() },
        )
    }

    private fun stem(
        o: JSONObject,
        key: String,
    ): String? = if (o.isNull(key)) null else o.optString(key).takeIf { it.isNotEmpty() }

    private fun words(o: JSONObject): StyleWords {
        val box = o.optJSONObject("box")
        val fit = o.optJSONObject("fit")
        val rotate = o.optJSONObject("rotate")
        val origin = rotate?.optJSONArray("origin")
        val path = o.optJSONObject("path")
        return StyleWords(
            role = o.optString("role", "words"),
            text = o.getString("text"),
            font = font(o.optString("font")) ?: StyleFont.Serif,
            weight = o.optInt("weight", 400),
            italic = o.optBoolean("italic"),
            uppercase = o.optBoolean("uppercase"),
            size = o.getDouble("size").toFloat(),
            letterSpacing = o.optDouble("letterSpacing", 0.0).toFloat(),
            fill = fill(o.optJSONObject("fill")),
            shadows = list(o.optJSONArray("shadows"), ::shadow),
            lineHeight = o.optDouble("lineHeight", 1.0).toFloat(),
            top = o.optDouble("top", 0.0).toFloat(),
            baseline = o.optDouble("baseline", 0.0).toFloat(),
            align = if (o.optString("align") == "left") Paint.Align.LEFT else Paint.Align.CENTER,
            boxX = box?.optDouble("x", 0.0)?.toFloat() ?: 0f,
            boxW = box?.optDouble("w", 100.0)?.toFloat() ?: 100f,
            fitWidth = fit?.optDouble("width")?.toFloat(),
            fitMin = fit?.optDouble("min", 0.7)?.toFloat() ?: 1f,
            runs = list(o.optJSONArray("runs"), ::run),
            rotate = rotate?.optDouble("angle", 0.0)?.toFloat() ?: 0f,
            originX = origin?.optDouble(0, 0.0)?.toFloat() ?: 0f,
            originY = origin?.optDouble(1, 0.0)?.toFloat() ?: 0f,
            lines = strings(o.optJSONArray("lines")),
            withoutFamily = if (o.has("withoutFamily") && !o.isNull("withoutFamily")) o.getString("withoutFamily") else null,
            ring = path?.let(::ring),
            ringSpacing = o.optDouble("letterSpacingUnits", 0.0).toFloat(),
        )
    }

    private fun ring(o: JSONObject): StyleRing =
        StyleRing(
            cx = o.getDouble("cx").toFloat(),
            cy = o.getDouble("cy").toFloat(),
            r = o.getDouble("r").toFloat(),
            textLength = o.optDouble("textLength", 0.0).toFloat(),
        )

    private fun run(o: JSONObject): StyleRun =
        StyleRun(
            text = o.getString("text"),
            font = font(o.optString("font")),
            weight = if (o.has("weight")) o.getInt("weight") else null,
            italic = if (o.has("italic")) o.getBoolean("italic") else null,
            uppercase = if (o.has("uppercase")) o.getBoolean("uppercase") else null,
            color = o.optString("color").takeIf { it.isNotEmpty() }?.let(::color),
            letterSpacing = if (o.has("letterSpacing")) o.getDouble("letterSpacing").toFloat() else null,
            sizeScale = o.optDouble("sizeScale", 1.0).toFloat(),
            baselineShift = o.optDouble("baselineShift", 0.0).toFloat(),
            padding = o.optDouble("padding", 0.0).toFloat(),
        )

    private fun fill(o: JSONObject?): StyleFill =
        when {
            o == null -> StyleFill.Solid(Color.BLACK)
            o.has("foil") -> StyleFill.Foil(light = o.getString("foil") == "light")
            o.has("gradient") -> StyleFill.Gradient(o.getString("gradient"))
            else -> StyleFill.Solid(color(o.optString("color", "black")))
        }

    private fun shadow(o: JSONObject): StyleShadow =
        StyleShadow(
            drop = o.optString("kind") == "drop",
            x = o.optDouble("x", 0.0).toFloat(),
            y = o.optDouble("y", 0.0).toFloat(),
            blur = o.optDouble("blur", 0.0).toFloat(),
            color = color(o.getString("color")),
        )

    private fun effect(o: JSONObject): StyleEffect {
        val dash = o.optJSONArray("dash")
        return StyleEffect(
            type = o.getString("type"),
            rect = o.optString("shape") == "rect",
            cx = o.optDouble("cx", 0.0).toFloat(),
            cy = o.optDouble("cy", 0.0).toFloat(),
            rx = o.optDouble("rx", 0.0).toFloat(),
            ry = o.optDouble("ry", 0.0).toFloat(),
            x = o.optDouble("x", 0.0).toFloat(),
            y = o.optDouble("y", 0.0).toFloat(),
            w = o.optDouble("w", 0.0).toFloat(),
            h = o.optDouble("h", 0.0).toFloat(),
            gradient = o.optString("gradient").takeIf { it.isNotEmpty() },
            color = o.optString("color").takeIf { it.isNotEmpty() }?.let(::color) ?: Color.WHITE,
            opacity = o.optDouble("opacity", 1.0).toFloat(),
            seconds = o.optDouble("duration", 0.0).toFloat(),
            delay = o.optDouble("delay", 0.0).toFloat(),
            r = o.optDouble("r", 0.0).toFloat(),
            strokeWidth = o.optDouble("width", 0.0).toFloat(),
            dash = dash?.let { FloatArray(it.length()) { i -> it.getDouble(i).toFloat() } },
            sprite = o.optString("sprite").takeIf { it.isNotEmpty() },
            softLight = o.optString("blend") == "softLight",
            flakes = list(o.optJSONArray("flakes"), ::flake),
        )
    }

    private fun flake(o: JSONObject): StyleFlake {
        val fall = o.optJSONObject("fall")
        val sway = o.optJSONObject("sway")
        return StyleFlake(
            left = o.optDouble("left", 0.0).toFloat(),
            opacity = o.optDouble("opacity", 1.0).toFloat(),
            fallSeconds = fall?.optDouble("duration", 15.0)?.toFloat() ?: 15f,
            fallDelay = fall?.optDouble("delay", 0.0)?.toFloat() ?: 0f,
            swaySeconds = sway?.optDouble("duration", 4.0)?.toFloat() ?: 4f,
            swayDelay = sway?.optDouble("delay", 0.0)?.toFloat() ?: 0f,
            kind = o.optString("kind", "dot"),
            size = o.optDouble("size", 1.0).toFloat(),
        )
    }

    /** `{kind, stops: [[offset, colour, alpha]], from, to}`. */
    private fun gradient(o: JSONObject): StyleGradient {
        val stops = o.getJSONArray("stops")
        val from = o.optJSONArray("from")
        val to = o.optJSONArray("to")
        return StyleGradient(
            radial = o.optString("kind") == "radial",
            offsets = FloatArray(stops.length()) { stops.getJSONArray(it).getDouble(0).toFloat() },
            colors =
                IntArray(stops.length()) {
                    val stop = stops.getJSONArray(it)
                    withAlpha(color(stop.getString(1)), stop.optDouble(2, 1.0).toFloat())
                },
            from = from?.let { floatArrayOf(it.getDouble(0).toFloat(), it.getDouble(1).toFloat()) } ?: floatArrayOf(0f, 0f),
            to = to?.let { floatArrayOf(it.getDouble(0).toFloat(), it.getDouble(1).toFloat()) } ?: floatArrayOf(1f, 1f),
        )
    }

    /** A foil: its stops `[[offset, colour]]`; its angle (CSS degrees) is kept in `from[0]`. */
    private fun foil(o: JSONObject): StyleGradient {
        val stops = o.getJSONArray("stops")
        return StyleGradient(
            radial = false,
            offsets = FloatArray(stops.length()) { stops.getJSONArray(it).getDouble(0).toFloat() },
            colors = IntArray(stops.length()) { color(stops.getJSONArray(it).getString(1)) },
            from = floatArrayOf(o.optDouble("angle", 105.0).toFloat(), 0f),
        )
    }

    private fun font(name: String): StyleFont? =
        when (name) {
            "script" -> StyleFont.Script
            "serif" -> StyleFont.Serif
            "pen" -> StyleFont.Pen
            else -> null
        }

    private fun mask(name: String): StyleMask =
        when (name) {
            "arch" -> StyleMask.Arch
            "round" -> StyleMask.Round
            else -> StyleMask.Rect
        }

    private fun keys(o: JSONObject): List<String> = o.keys().asSequence().map { it.toString() }.toList()

    private fun strings(array: JSONArray?): List<String> =
        if (array == null) emptyList() else (0 until array.length()).map(array::getString)

    private fun <T> list(
        array: JSONArray?,
        read: (JSONObject) -> T,
    ): List<T> = if (array == null) emptyList() else (0 until array.length()).map { read(array.getJSONObject(it)) }

    private fun withAlpha(
        color: Int,
        alpha: Float,
    ): Int = Color.argb((Color.alpha(color) * alpha).toInt().coerceIn(0, 255), Color.red(color), Color.green(color), Color.blue(color))

    /** CSS colours: `#` with three, six or eight hex digits (alpha last), `rgb(…)`/`rgba(…)`, or a name Android knows. */
    fun color(css: String): Int {
        val value = css.trim()
        if (value.startsWith("rgb")) {
            val parts = value.substringAfter('(').substringBefore(')').split(',').map { it.trim() }
            val alpha = parts.getOrNull(3)?.toFloatOrNull() ?: 1f
            return Color.argb((alpha * 255f + 0.5f).toInt(), parts[0].toInt(), parts[1].toInt(), parts[2].toInt())
        }
        if (!value.startsWith("#")) return value.toColorInt()
        val hex = value.removePrefix("#")
        return when (hex.length) {
            3 -> "#${hex.map { "$it$it" }.joinToString("")}".toColorInt()
            8 -> ("#" + hex.substring(6, 8) + hex.substring(0, 6)).toColorInt()
            else -> value.toColorInt()
        }
    }
}
