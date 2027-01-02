@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.gigs.inquiry

import app.pantopus.android.ui.screens.businesses.quotes.QuoteVisitTerms
import java.util.Locale

internal const val CLEANING = "Cleaning"
internal const val MAX_ROOMS = 200

/** What a person says about a cleaning. Kept for the next business, so that everyone is asked the same thing. */
data class CleaningWords(
    val rooms: String = "",
    /** Null while it isn't decided. */
    val often: QuoteVisitTerms.Cadence? = null,
) {
    /** The message to begin with. A repeat is asked about, never agreed. */
    fun question(service: String): String {
        val ask = "Hi! Could you help with ${service.lowercase(Locale.US)}?"
        val what = rooms.trim { it.isWhitespace() || it == '.' }
        if (what.isEmpty() && often == null) return "$ask What’s the full price and what does it include?"
        val place = if (what.isEmpty()) "" else " What to clean: $what."
        return when (often) {
            null -> "$ask$place Please let me know the full price, and what is and isn’t included."
            QuoteVisitTerms.Cadence.Once ->
                "$ask$place It’s for one visit. Please let me know the full price, and what is and isn’t included."
            else ->
                "$ask$place I’d like it ${often.label.lowercase(Locale.US)}, and we’d agree on each visit after the first. " +
                    "Please let me know the full price of the first visit, the price of each visit after it, " +
                    "and what is and isn’t included."
        }
    }
}
