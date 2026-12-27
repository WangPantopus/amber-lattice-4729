package app.pantopus.android.data.ideas

import java.util.concurrent.atomic.AtomicReference
import javax.inject.Inject
import javax.inject.Singleton

/** What an idea hands to Ask Pantopus: words for its box, or the question that stands over the empty one. */
data class HandedWords(
    val text: String?,
    /** "What needs doing?" */
    val question: String? = null,
    /** "Say it in your own words. Nothing is sent or booked until you say yes." */
    val line: String? = null,
) {
    /** They are the person's own: never in a log. */
    override fun toString(): String = "HandedWords"
}

/**
 * Words an idea's "Ask Pantopus" puts in the assistant's box, not sent. Handed over in memory, never in an address: they
 * are the person's to finish.
 */
@Singleton
class AskWords
    @Inject
    constructor() {
        private val words = AtomicReference<HandedWords?>(null)

        fun hand(
            text: String?,
            question: String? = null,
            line: String? = null,
        ) = words.set(HandedWords(text?.trim()?.ifEmpty { null }, question, line).takeIf { it.text != null || it.question != null })

        /** Once: the next thread that opens doesn't get them again. */
        fun take(): HandedWords? = words.getAndSet(null)
    }
