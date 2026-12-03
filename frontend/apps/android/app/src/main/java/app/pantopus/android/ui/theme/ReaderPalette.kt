@file:Suppress("MagicNumber")

package app.pantopus.android.ui.theme

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color

/**
 * The Story Reader's three papers (Around you redesign, `CONTRACT.md` §4: "the design's paper palettes may be added as
 * reader-only tokens"): Light, Warm Sepia and Dark Ink, from `around-you-designs.html` (`.p-theme-light`, `-sepia`,
 * `-dark`). They colour the reading surface only; the magazine and the rest of the app keep [PantopusColors]. Kept here
 * so no raw colour literal reaches `ui/screens/`. Mirrors the iOS and web reader palettes.
 */
@Immutable
data class ReaderPaperColors(
    val bg: Color,
    val surface: Color,
    val surfaceRaised: Color,
    val surfaceSunken: Color,
    val border: Color,
    val borderSubtle: Color,
    val ink: Color,
    val inkStrong: Color,
    val inkSecondary: Color,
    val inkMuted: Color,
    val primary: Color,
    val primaryBright: Color,
    val primaryTint: Color,
    val primaryTintStrong: Color,
    val emerald: Color,
    val emeraldTint: Color,
    val amber: Color,
    val amberTint: Color,
    val amberBorder: Color,
    val red: Color,
    val redTint: Color,
    val redBorder: Color,
    val violet: Color,
    val violetTint: Color,
    /** "In 15 Seconds" and the pending box. */
    val briefBox: Color,
    val briefBorder: Color,
    /** The stat hero's deep wash (the state masthead's navy) and its text. */
    val mastheadTop: Color,
    val mastheadBottom: Color,
    val mastheadInk: Color,
    val mastheadEyebrow: Color,
    /** The "Add to Calendar" button's fill and the text on it. */
    val actionFill: Color,
    val onAction: Color,
    /** Text on a [primary] fill. */
    val onPrimary: Color,
    /** The citation flash. */
    val flash: Color,
    val isDark: Boolean,
)

object ReaderPalette {
    val Light =
        ReaderPaperColors(
            bg = Color(0xFFF6F7F9),
            surface = Color(0xFFFFFFFF),
            surfaceRaised = Color(0xFFF9FAFB),
            surfaceSunken = Color(0xFFF1F4F8),
            border = Color(0xFFE5E7EB),
            borderSubtle = Color(0xFFEEF0F4),
            ink = Color(0xFF111827),
            inkStrong = Color(0xFF374151),
            inkSecondary = Color(0xFF4E5563),
            inkMuted = Color(0xFF5F6775),
            primary = Color(0xFF0369A1),
            primaryBright = Color(0xFF0284C7),
            primaryTint = Color(0xFFF0F9FF),
            primaryTintStrong = Color(0xFFE0F2FE),
            emerald = Color(0xFF047857),
            emeraldTint = Color(0xFFECFDF5),
            amber = Color(0xFFB45309),
            amberTint = Color(0xFFFFFBEB),
            amberBorder = Color(0xFFFDE68A),
            red = Color(0xFFB91C1C),
            redTint = Color(0xFFFEF2F2),
            redBorder = Color(0xFFFECACA),
            violet = Color(0xFF6D28D9),
            violetTint = Color(0xFFF5F3FF),
            briefBox = Color(0xFFF4F8FC),
            briefBorder = Color(0xFFCFE3F5),
            mastheadTop = Color(0xFF0C4A6E),
            mastheadBottom = Color(0xFF1E1B4B),
            mastheadInk = Color(0xFFFFFFFF),
            mastheadEyebrow = Color(0xFF7DD3FC),
            actionFill = Color(0xFF047857),
            onAction = Color(0xFFFFFFFF),
            onPrimary = Color(0xFFFFFFFF),
            flash = Color(0x590284C7),
            isDark = false,
        )

    val Sepia =
        ReaderPaperColors(
            bg = Color(0xFFF4EDE0),
            surface = Color(0xFFFAF6EE),
            surfaceRaised = Color(0xFFF5EFE3),
            surfaceSunken = Color(0xFFECE3D1),
            border = Color(0xFFE2D6C0),
            borderSubtle = Color(0xFFEAE0CE),
            ink = Color(0xFF231D15),
            inkStrong = Color(0xFF3C3226),
            inkSecondary = Color(0xFF5A4E3F),
            inkMuted = Color(0xFF706250),
            primary = Color(0xFF0369A1),
            primaryBright = Color(0xFF0284C7),
            primaryTint = Color(0xFFEAEFF3),
            primaryTintStrong = Color(0xFFDCE6EE),
            emerald = Color(0xFF047857),
            emeraldTint = Color(0xFFE5F0EA),
            amber = Color(0xFF9A4809),
            amberTint = Color(0xFFF6E9D0),
            amberBorder = Color(0xFFE5C78F),
            red = Color(0xFF991B1B),
            redTint = Color(0xFFF5E2DF),
            redBorder = Color(0xFFE5B9B3),
            violet = Color(0xFF5B21B6),
            violetTint = Color(0xFFEFE8F6),
            briefBox = Color(0xFFF2EADB),
            briefBorder = Color(0xFFDECFAF),
            mastheadTop = Color(0xFF0C4A6E),
            mastheadBottom = Color(0xFF1E1B4B),
            mastheadInk = Color(0xFFFFFFFF),
            mastheadEyebrow = Color(0xFF7DD3FC),
            actionFill = Color(0xFF047857),
            onAction = Color(0xFFFFFFFF),
            onPrimary = Color(0xFFFFFFFF),
            flash = Color(0x590284C7),
            isDark = false,
        )

    val Ink =
        ReaderPaperColors(
            bg = Color(0xFF080E16),
            surface = Color(0xFF0F1724),
            surfaceRaised = Color(0xFF152033),
            surfaceSunken = Color(0xFF0B121D),
            border = Color(0xFF223047),
            borderSubtle = Color(0xFF1A263A),
            ink = Color(0xFFF1F5F9),
            inkStrong = Color(0xFFDCE4F0),
            inkSecondary = Color(0xFFA7B5C9),
            inkMuted = Color(0xFF8494AB),
            primary = Color(0xFF38BDF8),
            primaryBright = Color(0xFF0284C7),
            primaryTint = Color(0xFF0D253D),
            primaryTintStrong = Color(0xFF133454),
            emerald = Color(0xFF34D399),
            emeraldTint = Color(0xFF0B2A22),
            amber = Color(0xFFFBBF24),
            amberTint = Color(0xFF2B1F0A),
            amberBorder = Color(0xFF593D10),
            red = Color(0xFFF87171),
            redTint = Color(0xFF2C1216),
            redBorder = Color(0xFF5E2129),
            violet = Color(0xFFC4B5FD),
            violetTint = Color(0xFF211638),
            briefBox = Color(0xFF122136),
            briefBorder = Color(0xFF1E3A5F),
            mastheadTop = Color(0xFF0C2A44),
            mastheadBottom = Color(0xFF16133A),
            mastheadInk = Color(0xFFF1F5F9),
            mastheadEyebrow = Color(0xFF7DD3FC),
            actionFill = Color(0xFF047857),
            onAction = Color(0xFFFFFFFF),
            onPrimary = Color(0xFF04131F),
            flash = Color(0x7338BDF8),
            isDark = true,
        )

    /** The palette for a paper key (`light`, `sepia`, `ink`); anything else reads as Light. */
    fun of(key: String): ReaderPaperColors =
        when (key) {
            "sepia" -> Sepia
            "ink" -> Ink
            else -> Light
        }
}
