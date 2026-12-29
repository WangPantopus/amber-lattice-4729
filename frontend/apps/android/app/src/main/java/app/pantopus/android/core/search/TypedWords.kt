package app.pantopus.android.core.search

import java.text.Normalizer
import java.util.Locale

/**
 * The words typed in a search box over a list the phone already has: a row is found when it holds every one of them, in
 * any order. Case, accents and the kind of apostrophe don't matter: "lee ann" finds "Ann Lee", "garcia" finds "García"
 * and "o’brien" finds "O'Brien". With nothing typed every row is found.
 */
class TypedWords(typed: String) {
    private val words = folded(typed).split(SPACES).filter { it.isNotEmpty() }

    val isEmpty: Boolean get() = words.isEmpty()

    /** Whether [texts], what a row says, hold every word between them. */
    fun foundIn(vararg texts: String?): Boolean {
        if (words.isEmpty()) return true
        val said = folded(texts.filterNotNull().joinToString(" "))
        return words.all { it in said }
    }

    /** Whether they name [place], alone or with its region: "camas" and "camas wa" are "Camas, WA", not "Camas Meadows, WA". */
    fun isNameOf(place: String): Boolean {
        val own = TypedWords(place.substringBefore(',')).words
        return own.isNotEmpty() && words.size >= own.size && words == TypedWords(place).words.take(words.size)
    }

    companion object {
        /** A comma parts words as a space does: "Camas, WA". */
        private val SPACES = Regex("[\\s,]+")

        /** The accents a letter was split from, and every apostrophe a keyboard can type. */
        private val LEFT_OUT = Regex("[\\p{M}'’‘ʼ]")

        /** [text] as it is compared. */
        fun folded(text: String): String {
            val apart = Normalizer.normalize(text, Normalizer.Form.NFD)
            return apart.replace(LEFT_OUT, "").lowercase(Locale.ROOT)
        }
    }
}
