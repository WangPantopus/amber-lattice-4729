package app.pantopus.android.data.ideas

import java.util.concurrent.atomic.AtomicReference
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Words an idea's "Ask Pantopus" puts in the assistant's box, not sent. Handed over in memory, never in an address: they
 * are the person's to finish.
 */
@Singleton
class AskWords
    @Inject
    constructor() {
        private val words = AtomicReference<String?>(null)

        fun hand(text: String?) = words.set(text?.trim()?.ifEmpty { null })

        /** Once: the next thread that opens doesn't get them again. */
        fun take(): String? = words.getAndSet(null)
    }
