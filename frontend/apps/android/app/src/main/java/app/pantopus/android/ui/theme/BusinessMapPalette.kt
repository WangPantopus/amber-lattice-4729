package app.pantopus.android.ui.theme

import androidx.compose.ui.graphics.Color

/**
 * The business map's own colours (founder, 2026-12-09; the approved screens in
 * `docs/product/business-discovery-map/screens/`): a listing pin's colour by its group (CONTRACT 3), the count bubble,
 * the shadow ink and "Open" green. A business on Pantopus is the brand colour, [PantopusColors.primary600].
 */
@Suppress("MagicNumber")
object BusinessMapPalette {
    /** A count bubble ("12.4k"): dark slate with a white ring. */
    val bubble = Color(0xFF33424F)

    /** The shadows under pins and the floating top line. */
    val ink = Color(0xFF0E1822)

    /** "Open · closes 6 PM". */
    val open = Color(0xFF166534)

    /** A listing pin's colour by group key; [other] for a group the app doesn't know. */
    fun group(key: String?): Color =
        when (key) {
            "food_drink" -> Color(0xFF6B4E9B)
            "coffee" -> Color(0xFFB45309)
            "shops" -> Color(0xFFBE185D)
            "groceries" -> Color(0xFF15803D)
            "home_services" -> Color(0xFFC2410C)
            "health" -> Color(0xFFB91C1C)
            "beauty" -> Color(0xFFA21CAF)
            "auto" -> Color(0xFF475569)
            "fitness" -> Color(0xFF0F766E)
            "pets" -> Color(0xFF92400E)
            "kids" -> Color(0xFF4F46E5)
            "professional" -> Color(0xFF1E3A8A)
            else -> other
        }

    /** A business with no known group. */
    val other = Color(0xFF64748B)
}
