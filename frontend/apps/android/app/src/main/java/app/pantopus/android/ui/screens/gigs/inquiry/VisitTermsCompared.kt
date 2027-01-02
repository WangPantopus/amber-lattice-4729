@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.gigs.inquiry

import app.pantopus.android.ui.screens.businesses.quotes.QuoteVisitTerms

/** One term of a quote; [value] is null where the business said nothing. */
data class ComparedTerm(
    val label: String,
    val value: String?,
)

/** A quote's note, read so that several quotes stand in the same order. */
data class ComparedNote(
    /** Null for a note without visit terms. */
    val terms: List<ComparedTerm>?,
    /** Whatever else the business wrote: the whole note, when it has no visit terms. */
    val rest: String,
    val timeIsOpen: Boolean,
)

private const val THIS_VISIT = "The quoted total covers this visit only."
private const val NO_REPEATS = "No repeats offered."
private const val TIME_OPEN = "Time to be agreed."
private const val REPEAT_VISITS = "Repeat visits"
private val TERM_LINES =
    listOf(
        "Included" to QuoteVisitTerms.INCLUDED,
        "Not included" to QuoteVisitTerms.EXCLUDED,
        "First visit only" to QuoteVisitTerms.SETUP,
        REPEAT_VISITS to QuoteVisitTerms.REPEATS,
        "Who comes" to QuoteVisitTerms.TEAM,
        "Moving or canceling" to QuoteVisitTerms.CHANGES,
    )

/** A note's visit terms line by line, in the business's words: the same rule as the website's `visitTerms`. */
fun comparedNote(note: String?): ComparedNote {
    val text = note.orEmpty().trim()
    val parts = text.split("\n\n")
    val lines = parts.first().split("\n")
    val timeIsOpen = TIME_OPEN in text.split("\n")
    if (lines.first() != QuoteVisitTerms.FIRST_VISIT && lines.first() != THIS_VISIT) return ComparedNote(null, text, timeIsOpen)
    val said = lines.drop(1)
    val known = mutableSetOf(NO_REPEATS, TIME_OPEN)
    val terms =
        TERM_LINES.map { (label, start) ->
            val line = said.firstOrNull { it.startsWith(start) }?.also { known += it }
            val none = if (label == REPEAT_VISITS && NO_REPEATS in said) "None offered" else null
            ComparedTerm(label, line?.removePrefix(start)?.trim()?.ifEmpty { null } ?: none)
        }
    val own = said.filter { it !in known }.joinToString("\n")
    return ComparedNote(terms, (listOf(own) + parts.drop(1)).filter { it.isNotEmpty() }.joinToString("\n\n"), timeIsOpen)
}
