package app.pantopus.android.data.ai

import java.text.Normalizer

/**
 * Somebody in danger reads whom to call at once: before the notice about Pantopus AI, without a connection, and nothing
 * is sent or kept. The same words and answers as the server's (`backend/utils/clinicalDirectory.js`), the web's
 * (`lib/clinicalDirectory.ts`) and the iPhone's (`AIUrgentWords.swift`): change all four together.
 */
object AIUrgentWords {
    private val MARKS = Regex("[\\p{M}\\p{Cf}]")
    private val BETWEEN = Regex("[^\\p{L}\\p{N}]+")
    private val LIFE = Regex("\\b(?:suicidal|kill myself|hurt myself|end my life)\\b")
    private val EMERGENCY = Regex("\\b(?:medical emergency|emergency medical|need an ambulance|in immediate danger)\\b")

    /** What to answer on the phone itself; null when the question may go to Pantopus AI. */
    fun answer(text: String): String? {
        val words = Normalizer.normalize(text, Normalizer.Form.NFKD).lowercase().replace(MARKS, "").replace(BETWEEN, " ")
        return when {
            LIFE.containsMatchIn(words) ->
                "If you’re in immediate danger, call 911. For crisis support in the US, call or text 988."
            EMERGENCY.containsMatchIn(words) -> "If this is an emergency, call 911 now."
            else -> null
        }
    }
}
