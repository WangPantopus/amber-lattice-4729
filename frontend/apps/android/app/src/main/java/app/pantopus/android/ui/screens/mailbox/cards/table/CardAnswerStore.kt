@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.mailbox.cards.table

import android.content.Context
import android.content.SharedPreferences

/**
 * An answer being written on a card's back ("Write back"), kept on this phone: the words for each card, back on the
 * card's page the next time it opens. Gone once the answer is sent or emptied, on sign-out, and after 30 days. Mirrors
 * iOS `CardAnswerStore`. Attached once by the application; before that (unit tests) it keeps nothing.
 */
object CardAnswerStore {
    private const val FILE = "card_answers"
    private const val WORDS = "words."
    private const val SAVED_AT = "saved_at."
    private const val LIFETIME_MS = 30L * 24 * 60 * 60 * 1000

    @Volatile private var prefs: SharedPreferences? = null

    fun init(context: Context) {
        prefs = context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)
    }

    fun read(cardId: String): String {
        val kept = prefs ?: return ""
        val words = kept.getString(WORDS + cardId, null) ?: return ""
        if (System.currentTimeMillis() - kept.getLong(SAVED_AT + cardId, 0) < LIFETIME_MS) return words
        clear(cardId)
        return ""
    }

    fun save(
        cardId: String,
        words: String,
    ) {
        if (words.isBlank()) return clear(cardId)
        prefs?.edit()?.putString(WORDS + cardId, words)?.putLong(SAVED_AT + cardId, System.currentTimeMillis())?.apply()
    }

    fun clear(cardId: String) {
        prefs?.edit()?.remove(WORDS + cardId)?.remove(SAVED_AT + cardId)?.apply()
    }

    fun clearAll() {
        prefs?.edit()?.clear()?.apply()
    }
}
