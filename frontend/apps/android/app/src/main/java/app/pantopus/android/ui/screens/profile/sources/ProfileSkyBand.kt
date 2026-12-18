@file:Suppress("MagicNumber")

package app.pantopus.android.ui.screens.profile.sources

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.SkyPalette
import app.pantopus.android.ui.theme.SkyPalette.mixed
import kotlin.random.Random

/** The sky over the person's city: the time of day there and, when the server knows it, the weather. */
internal data class ProfileSky(
    val phase: SkyPalette.Phase,
    val weather: SkyPalette.Weather,
) {
    val colors: SkyPalette.Sky get() = SkyPalette.sky(phase, weather)
    val night: Boolean get() = phase == SkyPalette.Phase.NIGHT
}

/** The server's sky word, "<time>" or "<time>_<weather>" ("evening_rain"); a weather this app doesn't know is a plain sky. */
internal fun profileSky(word: String?): ProfileSky {
    val parts = word.orEmpty().split('_')
    return ProfileSky(
        phase =
            when (parts.first()) {
                "dawn" -> SkyPalette.Phase.DAWN
                "evening" -> SkyPalette.Phase.DUSK
                "night" -> SkyPalette.Phase.NIGHT
                else -> SkyPalette.Phase.DAY
            },
        weather =
            when (parts.getOrNull(1)) {
                "cloudy" -> SkyPalette.Weather.OVERCAST
                "fog" -> SkyPalette.Weather.FOG
                "rain" -> SkyPalette.Weather.WET
                "snow" -> SkyPalette.Weather.SNOW
                "storm" -> SkyPalette.Weather.STORM
                else -> SkyPalette.Weather.CLEAR
            },
    )
}

/**
 * The sky over the person's city right now (board 1): its colours by the time of day and the weather, stars on a clear
 * night, a lid of cloud with rain, snow or a storm, fog, and two soft hills with a mist along the horizon. A still
 * picture; nothing is written on it. Only when the city reaches this viewer. iPhone's ProfileSkyBand.swift draws the
 * same weather.
 */
@Composable
internal fun ProfileSkyBand(
    sky: ProfileSky,
    height: Dp,
    modifier: Modifier = Modifier,
    /** The top of the sky the bar lies over: the stars keep clear of its controls. */
    underBar: Dp = 0.dp,
) {
    val colors = sky.colors
    Canvas(
        modifier
            .fillMaxWidth()
            .height(height)
            .testTag("profileSources.sky")
            .clearAndSetSemantics { },
    ) {
        drawRect(Brush.verticalGradient(listOf(colors.top, colors.mid, colors.bottom)))
        val scatter = Random(23)
        when (sky.weather) {
            SkyPalette.Weather.CLEAR, SkyPalette.Weather.PARTLY -> if (sky.night) stars(underBar.toPx())
            SkyPalette.Weather.FOG -> Unit
            SkyPalette.Weather.STORM -> {
                clouds(sky, GREY_LID + STORM_CLOUDS)
                bolt()
                rain(sky, scatter)
            }
            else -> clouds(sky, GREY_LID)
        }
        if (sky.weather == SkyPalette.Weather.WET) rain(sky, scatter)
        hills(sky)
        if (sky.weather == SkyPalette.Weather.SNOW) flakes(sky, scatter)
        if (sky.weather == SkyPalette.Weather.FOG) fog(sky)
        // The mist fades up from the bottom (a flat strip read as a grey bar over the night sky).
        val mist = PantopusColors.appTextInverse
        val deep = 16.dp.toPx()
        drawRect(
            Brush.verticalGradient(
                listOf(mist.copy(alpha = 0f), mist.copy(alpha = if (sky.night) 0.1f else 0.18f)),
                startY = size.height - deep,
                endY = size.height,
            ),
            topLeft = Offset(0f, size.height - deep),
            size = Size(size.width, deep),
        )
    }
}

private fun DrawScope.stars(top: Float) {
    listOf(0.08f to 0.2f, 0.22f to 0.12f, 0.37f to 0.3f, 0.61f to 0.16f, 0.78f to 0.26f, 0.9f to 0.1f).forEach { (x, y) ->
        drawCircle(
            PantopusColors.appTextInverse.copy(alpha = 0.8f),
            radius = 1.2.dp.toPx(),
            center = Offset(size.width * x, top + (size.height - top) * y),
        )
    }
}

/** A cloud's box, as parts of the band's width and height, and how light it is. */
private class Cloud(
    val box: Rect,
    val light: Float,
)

/** A grey sky: two clouds that close it at the corners, then three in front. */
private val GREY_LID =
    listOf(
        Cloud(Rect(-0.2f, 0.02f, 0.26f, 0.22f), 0.12f),
        Cloud(Rect(0.72f, 0.03f, 1.22f, 0.25f), 0.12f),
        Cloud(Rect(0.04f, 0.15f, 0.4f, 0.35f), 0.22f),
        Cloud(Rect(0.485f, 0.255f, 0.955f, 0.485f), 0.28f),
        Cloud(Rect(0.335f, 0.095f, 0.645f, 0.245f), 0.16f),
    )

/** A storm's low clouds: they sit where the header shows them, below the bar. */
private val STORM_CLOUDS =
    listOf(
        Cloud(Rect(-0.12f, 0.42f, 0.38f, 0.62f), 0.16f),
        Cloud(Rect(0.6f, 0.46f, 1.16f, 0.66f), 0.2f),
    )

private fun DrawScope.clouds(
    sky: ProfileSky,
    clouds: List<Cloud>,
) {
    val storm = sky.weather == SkyPalette.Weather.STORM
    clouds.forEach { cloud ->
        val color =
            if (sky.night) {
                sky.colors.mid.mixed(SkyPalette.cloudNight, (if (storm) 1.6f else 3f) * cloud.light)
            } else {
                sky.colors.mid.mixed(SkyPalette.white, (if (storm) 0.7f else 1f) * cloud.light)
            }
        drawOval(
            color.copy(alpha = 0.85f),
            topLeft = Offset(size.width * cloud.box.left, size.height * cloud.box.top),
            size = Size(size.width * cloud.box.width, size.height * cloud.box.height),
        )
    }
}

private fun DrawScope.rain(
    sky: ProfileSky,
    scatter: Random,
) {
    val storm = sky.weather == SkyPalette.Weather.STORM
    val color = (if (sky.night) SkyPalette.rainNight else SkyPalette.rainDay).copy(alpha = 0.4f)
    val slant = (if (storm) 7 else 5).dp.toPx()
    val fall = (if (storm) 19 else 14).dp.toPx()
    repeat(if (storm) 64 else 46) {
        val from = Offset(scatter.nextFloat() * size.width, scatter.nextFloat() * size.height * 0.8f)
        drawLine(color, from, Offset(from.x - slant, from.y + fall), strokeWidth = 1.1.dp.toPx(), cap = StrokeCap.Round)
    }
}

private fun DrawScope.flakes(
    sky: ProfileSky,
    scatter: Random,
) {
    val color = SkyPalette.white.copy(alpha = if (sky.night) 0.7f else 0.85f)
    repeat(54) { index ->
        val center = Offset(scatter.nextFloat() * size.width, scatter.nextFloat() * size.height * 0.86f)
        drawCircle(color, radius = listOf(1f, 1.4f, 1.8f)[index % 3].dp.toPx(), center = center)
    }
}

/** One still bolt at the right of the band, above the hills. */
private fun DrawScope.bolt() {
    val u = 1.dp.toPx()
    val x = size.width * 0.86f
    val y = maxOf(size.height * 0.18f, size.height - 72 * u)
    val path = Path()
    listOf(8 to 0, -5 to 23, 3 to 23, -3 to 42, 16 to 17, 7 to 17, 13 to 0).forEachIndexed { index, (dx, dy) ->
        if (index == 0) path.moveTo(x + dx * u, y + dy * u) else path.lineTo(x + dx * u, y + dy * u)
    }
    path.close()
    drawPath(path, SkyPalette.bolt, alpha = 0.92f)
}

/** Banks of fog low in the sky and over the hills, thinning out at both ends. */
private fun DrawScope.fog(sky: ProfileSky) {
    val tint = if (sky.night) SkyPalette.fogNight else SkyPalette.fogDay
    val tall = 14.dp.toPx()
    val strengths = listOf(0.6f, 0.7f, 0.85f, 1f, 1f, 1f)
    // Left end, width (parts of the band's width) and height above the bottom edge (dp).
    listOf(
        Triple(-0.2f, 0.9f, 104),
        Triple(0.35f, 0.9f, 86),
        Triple(-0.25f, 1f, 66),
        Triple(0.25f, 1f, 48),
        Triple(-0.2f, 1f, 32),
        Triple(0.3f, 0.95f, 18),
    ).zip(strengths).forEach { (bank, strength) ->
        val (left, width, rise) = bank
        val color = tint.copy(alpha = (if (sky.night) 0.2f else 0.5f) * strength)
        val from = size.width * left
        val wide = size.width * width
        drawRoundRect(
            Brush.horizontalGradient(
                0f to tint.copy(alpha = 0f),
                0.3f to color,
                0.7f to color,
                1f to tint.copy(alpha = 0f),
                startX = from,
                endX = from + wide,
            ),
            topLeft = Offset(from, size.height - rise.dp.toPx()),
            size = Size(wide, tall),
            cornerRadius = CornerRadius(tall / 2),
        )
    }
}

/** Two soft hills along the bottom (the sketch's 340-wide horizon): the horizon's colour darkened, or white under snow. */
private fun DrawScope.hills(sky: ProfileSky) {
    val w = size.width / 340f
    val b = size.height
    val u = 1.dp.toPx()
    val horizon = sky.colors.bottom

    fun shade(k: Float) = Color(red = horizon.red * k, green = horizon.green * (k + 0.05f), blue = horizon.blue * (k + 0.04f))

    var backColor = shade(0.4f).copy(alpha = 0.4f)
    var frontColor = shade(0.28f).copy(alpha = 0.6f)
    if (sky.weather == SkyPalette.Weather.SNOW) {
        val light = if (sky.phase == SkyPalette.Phase.DAY) 0.1f else 0.35f
        val back = if (sky.night) SkyPalette.snowHillBackNight else SkyPalette.snowHillBackDay.mixed(horizon, light)
        val front =
            if (sky.night) {
                SkyPalette.snowHillFrontNight.mixed(SkyPalette.snowHillBackNight, 0.5f)
            } else {
                SkyPalette.snowHillFrontDay.mixed(horizon, light)
            }
        backColor = back.copy(alpha = 0.8f)
        frontColor = front.copy(alpha = 0.95f)
    }
    val back =
        Path().apply {
            moveTo(0f, b)
            lineTo(0f, b - 26 * u)
            quadraticTo(58 * w, b - 42 * u, 118 * w, b - 24 * u)
            quadraticTo(178 * w, b - 6 * u, 248 * w, b - 29 * u)
            quadraticTo(318 * w, b - 52 * u, 340 * w, b - 20 * u)
            lineTo(340 * w, b)
            close()
        }
    drawPath(back, backColor)
    val front =
        Path().apply {
            moveTo(0f, b)
            lineTo(0f, b - 15 * u)
            quadraticTo(82 * w, b - 27 * u, 166 * w, b - 15 * u)
            quadraticTo(250 * w, b - 3 * u, 340 * w, b - 17 * u)
            lineTo(340 * w, b)
            close()
        }
    drawPath(front, frontColor)
}
