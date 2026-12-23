package app.pantopus.android.ui.screens.feed.reinvented

import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * "Set your Home once" (founder, 2026-11-30). Someone with no Home can post from anywhere, and a post made at their
 * house would show where it was taken. When they post again near where they posted before (the server's word, in the
 * new Moment's or Studio post's answer: `home_prompt`), the new Pulse offers once, on this phone and for this account, to
 * set their Home, some seconds after their new post has shown in its list (2026-12-21: it used to cover it): from then on what they post there floats over the town. "Set my Home" starts adding one. Only while
 * "Pulse, reinvented" is on for them; the words are the founder's. As on iPhone (`ReinventedHomePrompt`).
 */
object ReinventedHomePromptOffers {
    /** The founder's words (2026-11-30), as given. */
    const val WORDS = "Set your Home once so Pantopus automatically blurs your exact house and keeps your address private."

    /** A submission and Pulse keep the same offers until that account signs out. */
    internal var current by mutableStateOf(Session())
        private set

    internal class Session {
        private val count = MutableStateFlow(0)
        val offers: StateFlow<Int> = count.asStateFlow()

        /** When the last one came, in milliseconds since the phone started. */
        @Volatile
        var offeredAt = 0L
            private set

        fun offered() {
            offeredAt = SystemClock.elapsedRealtime()
            count.update { it + 1 }
        }
    }

    internal fun clearAccount() {
        current = Session()
    }
}
