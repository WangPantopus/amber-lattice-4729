@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.inbox.search

import androidx.compose.runtime.Immutable
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import app.pantopus.android.ui.screens.inbox.chat.ConversationIdentityChip
import app.pantopus.android.ui.theme.PantopusColors
import java.text.Normalizer

/** Which conversation endpoint backs a result, so the router can rebuild
 *  the typed destination (`person` vs `room`). */
enum class ChatSearchResultKind { Dm, Group }

/**
 * One Chat Search result row — a single matched conversation. The row
 * shows the conversation identity plus a snippet (the matched message
 * body, or the last-message preview when only the name matched) with the
 * query term highlighted. [matchedMessageId] is set only for body matches
 * and rides the nav hop so the conversation opens scrolled to it.
 */
@Immutable
data class ChatSearchResult(
    val conversationId: String,
    val kind: ChatSearchResultKind,
    val displayName: String,
    val initials: String,
    val identityChip: ConversationIdentityChip?,
    val verified: Boolean,
    val snippet: String,
    val matchedMessageId: String?,
    val query: String,
    /** The other person's photo in a one-to-one conversation; initials show without one. */
    val avatarUrl: String? = null,
)

/**
 * Pure text helpers for matching, snippet-windowing, and highlight
 * rendering. Kept free of view state so the rules are unit-testable and
 * mirror the iOS `ChatSearchText` helper.
 */
object ChatSearchText {
    /**
     * Where [query] is in [text], in order: as typed or, where its words are in another order, each of them. Case, accents
     * and the kind of apostrophe don't matter, as in the search itself.
     */
    private fun places(
        text: String,
        query: String,
    ): List<IntRange> {
        val said = plain(text)
        val typed = plain(query).trim()
        val words = typed.split(SPACES).map { word -> word.trim { !it.isLetterOrDigit() } }.filter { it.isNotEmpty() }
        val telling = words.filter { it !in FILLER }.ifEmpty { words }
        return placesOfEach(said, listOf(typed)).ifEmpty { placesOfEach(said, telling) }
    }

    private fun placesOfEach(
        text: String,
        words: List<String>,
    ): List<IntRange> {
        val found =
            words.filter { it.isNotEmpty() }.flatMap { word ->
                generateSequence(text.indexOf(word)) { text.indexOf(word, it + word.length) }
                    .takeWhile { it >= 0 }
                    .map { it until it + word.length }
            }
        // Two words can share letters ("rage" in "garage"): one place.
        return found.sortedBy { it.first }.fold(emptyList<IntRange>()) { places, next ->
            val last = places.lastOrNull()
            if (last != null && next.first <= last.last + 1) {
                places.dropLast(1).plusElement(last.first..maxOf(last.last, next.last))
            } else {
                places.plusElement(next)
            }
        }
    }

    /** Lower case, without accents and with one apostrophe, each letter in its place. */
    private fun plain(text: String): String =
        buildString(text.length) {
            text.forEach { letter ->
                append(
                    when {
                        letter in APOSTROPHES -> '\''
                        letter.code < FIRST_ACCENTED -> letter.lowercaseChar()
                        else -> Normalizer.normalize(letter.toString(), Normalizer.Form.NFD).first().lowercaseChar()
                    },
                )
            }
        }

    /** Build a snippet around the match, or the longest of its words. Short bodies are
     *  returned whole; long bodies are windowed with leading/trailing
     *  ellipses so the matched term stays visible in the row's two lines. */
    fun snippet(
        body: String,
        query: String,
        maxLength: Int = DEFAULT_SNIPPET_LENGTH,
    ): String {
        val collapsed = body.trim().replace("\n", " ")
        if (collapsed.length <= maxLength) return collapsed
        val match = places(collapsed, query).maxByOrNull { it.last - it.first } ?: return collapsed.take(maxLength) + "…"
        val start = maxOf(0, match.first - SNIPPET_LEAD)
        val window = collapsed.substring(start)
        val truncated = window.take(maxLength)
        val prefix = if (start > 0) "…" else ""
        val suffix = if (truncated.length < window.length) "…" else ""
        return prefix + truncated + suffix
    }

    /** Render [text] with [query], or each of its words,
     *  bolded and tinted — colour paired WITH weight so the highlight
     *  reads without relying on colour alone. */
    fun highlighted(
        text: String,
        query: String,
    ): AnnotatedString =
        buildAnnotatedString {
            append(text)
            places(text, query).forEach {
                addStyle(SpanStyle(fontWeight = FontWeight.Bold, color = PantopusColors.primary700), it.first, it.last + 1)
            }
        }

    /** Left out beside other words, as on the server (backend/utils/typedWords.js). */
    private val FILLER = setOf("a", "an", "and", "at", "by", "for", "from", "in", "my", "of", "on", "or", "the", "to", "with")
    private val SPACES = Regex("\\s+")
    private const val APOSTROPHES = "'’‘ʼ`´"
    private const val FIRST_ACCENTED = 0xC0
    private const val DEFAULT_SNIPPET_LENGTH = 90
    private const val SNIPPET_LEAD = 24
}
