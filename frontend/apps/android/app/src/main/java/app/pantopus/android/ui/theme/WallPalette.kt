@file:Suppress("MagicNumber")

package app.pantopus.android.ui.theme

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * Illustration colours for "On Maria's wall" on a profile: plaster, the brass picture rail, frames, paper and lamp
 * light, in the light of the person's city ([SkyPalette.Phase]).
 *
 * Not in [PantopusColors]: a wall is a picture, not a UI token. Kept here, like [SkyPalette], so no raw colour literal
 * reaches `ui/screens/`. The values are the web's (`wall.module.css`) and iOS's `Core/Design/WallPalette.swift`.
 */
object WallPalette {
    /** One wall in one light. */
    data class Wall(
        val paint: Color,
        /** The title and the owner's note, on the plaster. */
        val ink: Color,
        val rail: Color,
        val shade: Color,
        /** Which way shadows fall. */
        val fallX: Dp,
        val fallY: Dp,
    )

    fun wall(light: SkyPalette.Phase): Wall =
        when (light) {
            SkyPalette.Phase.DAY -> Wall(Color(0xFFE9E3D8), Color(0xFF4B4237), Color(0xFFA5906F), Color(0xFF3C2C1A), 7.dp, 12.dp)
            SkyPalette.Phase.DAWN -> Wall(Color(0xFFECD9CB), Color(0xFF5B4237), Color(0xFFB0876D), Color(0xFF603026), 13.dp, 7.dp)
            SkyPalette.Phase.DUSK -> Wall(Color(0xFFA0674C), Color(0xFFFFF1E3), Color(0xFFD9A777), Color(0xFF2C100E), (-13).dp, 9.dp)
            SkyPalette.Phase.NIGHT -> Wall(Color(0xFF18202F), Color(0xFFD9DEEA), Color(0xFF7A6545), Color.Black, 0.dp, 14.dp)
        }

    // Light on the plaster.
    val windowLight = Color(0xFFFFFCF0)
    val dayGlow = Color(0xFFFFFDF6)
    val dayFoot = Color(0xFF5A462D)
    val dawnGlow = Color(0xFFFFF0DC)
    val dawnTop = Color(0xFFD6A0A0)
    val dawnFoot = Color(0xFF6E3C32)
    val duskGlow = Color(0xFFFFBE78)
    val duskTop = Color(0xFF3C1C2C)
    val duskFoot = Color(0xFF281012)
    val nightTop = Color(0xFF0F1522)
    val nightFoot = Color(0xFF0B101B)
    val lamp = Color(0xFFFFC470)
    val lampGlow = Color(0xFFFFD68C)

    /** Seen: solid wood. */
    val wood =
        arrayOf(0f to Color(0xFF3A322C), 0.42f to Color(0xFF14100D), 0.6f to Color(0xFF2C2520), 1f to Color(0xFF0E0B09))

    /** Signed: brass. */
    val brass =
        arrayOf(
            0f to Color(0xFFF3DFAF),
            0.3f to Color(0xFFB98D47),
            0.48f to Color(0xFFF7E7BF),
            0.72f to Color(0xFF9A6F33),
            1f to Color(0xFFD8B676),
        )
    val lampBrass = listOf(Color(0xFFF7E2AD), Color(0xFFB98D47), Color(0xFF7C5A26))
    val pinBrass = listOf(Color(0xFFFFF6D8), Color(0xFFD9AD5C), Color(0xFF8A6128))

    // Paper.
    val mat = Color(0xFFFBF8F1)
    val matEdge = Color(0xFFF1ECE0)
    val photoPaper = Color(0xFFFFFFFF)
    val photoWaiting = Color(0xFFE7E0D2)
    val letterPaper = listOf(Color(0xFFFFFDF7), Color(0xFFF3ECDD))
    val labelPaper = listOf(Color(0xFFFFFDF8), Color(0xFFF4EFE4))
    val certificatePaper = listOf(Color(0xFFFFFDF6), Color(0xFFF2EAD7))
    val ringsPaper = Color(0xFFFDFBF5)
    val ringsGuide = Color(0xFFE8E2D4)
    val certificateLine = Color(0xFF967034)
    val seal = Color(0xFF0369A1)

    // Ink on paper.
    val words = Color(0xFF2A241C)
    val quietWords = Color(0xFF5B5348)
    val labelInk = Color(0xFF1F2937)
    val labelQuiet = Color(0xFF5F6775)
    val home = Color(0xFF15803D)
    val work = Color(0xFF7C3AED)
    val others = Color(0xFF0369A1)
}
