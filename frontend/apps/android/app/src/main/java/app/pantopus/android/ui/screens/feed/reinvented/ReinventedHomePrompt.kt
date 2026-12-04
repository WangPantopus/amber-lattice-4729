package app.pantopus.android.ui.screens.feed.reinvented

import android.content.SharedPreferences
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.pulse.PulseReinventedFeature
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import javax.inject.Inject

/**
 * "Set your Home once" (founder, 2026-11-30). Someone with no Home can post from anywhere, and a post made at their
 * house would show where it was taken. When they post again near where they posted before (the server's word, in the
 * new Moment's or Studio post's answer: `home_prompt`), the app offers once, on this phone and for this account, to set
 * their Home: from then on what they post there floats over the town. "Set my Home" starts adding one. Only while
 * "Pulse, reinvented" is on for them; the words are the founder's. As on iPhone (`ReinventedHomePrompt`).
 */
object ReinventedHomePromptOffers {
    /** The founder's words (2026-11-30), as given. */
    const val WORDS = "Set your Home once so Pantopus automatically blurs your exact house and keeps your address private."

    /** A submission and the signed-in tabs keep the same offers until that account signs out. */
    internal var current by mutableStateOf(Session())
        private set

    internal class Session {
        private val count = MutableStateFlow(0)
        val offers: StateFlow<Int> = count.asStateFlow()

        fun offered() = count.update { it + 1 }
    }

    internal fun clearAccount() {
        current = Session()
    }
}

@HiltViewModel
class ReinventedHomePromptViewModel
    @Inject
    constructor(
        private val prefs: SharedPreferences,
        private val feature: PulseReinventedFeature,
        private val auth: AuthRepository,
    ) : ViewModel() {
        /** True the first time for this account on this phone, while the switch is on; then never again. */
        fun take(): Boolean {
            if (!feature.on.value) return false
            val id = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id ?: return false
            val key = "homePrompt.shown.$id"
            if (prefs.getBoolean(key, false)) return false
            prefs.edit().putBoolean(key, true).apply()
            return true
        }
    }

/** The offer over the signed-in tabs, a moment after the post's composer has closed: "Set my Home" or "Not now". */
@Composable
internal fun ReinventedHomePromptHost(onSetHome: () -> Unit) {
    val model: ReinventedHomePromptViewModel = hiltViewModel()
    val session = ReinventedHomePromptOffers.current
    val offers by key(session) { session.offers.collectAsStateWithLifecycle() }
    var showing by remember(session) { mutableStateOf(false) }
    LaunchedEffect(session, offers) {
        // Marked as shown only once the wait is over: marked before it, an effect started again in that moment used the
        // once-only offer up without ever showing it.
        if (offers > 0) {
            delay(OFFER_DELAY_MS)
            if (model.take()) showing = true
        }
    }
    if (!showing) return
    AlertDialog(
        onDismissRequest = { showing = false },
        text = { Text(ReinventedHomePromptOffers.WORDS) },
        confirmButton = {
            TextButton(onClick = {
                showing = false
                onSetHome()
            }) { Text("Set my Home") }
        },
        dismissButton = { TextButton(onClick = { showing = false }) { Text("Not now") } },
    )
}

private const val OFFER_DELAY_MS = 900L
