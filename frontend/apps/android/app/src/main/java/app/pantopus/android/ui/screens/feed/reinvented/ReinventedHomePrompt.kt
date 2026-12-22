package app.pantopus.android.ui.screens.feed.reinvented

import android.content.SharedPreferences
import android.os.SystemClock
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.compose.currentStateAsState
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.homes.RootTabOrder
import app.pantopus.android.data.pulse.PulseReinventedFeature
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import javax.inject.Inject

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

@HiltViewModel
class ReinventedHomePromptViewModel
    @Inject
    constructor(
        private val prefs: SharedPreferences,
        private val feature: PulseReinventedFeature,
        private val auth: AuthRepository,
        private val homes: RootTabOrder,
    ) : ViewModel() {
        /** True the first time for this account on this phone, while the switch is on and no Home is set; then never again. */
        fun take(): Boolean {
            // A Home set up since the offer came: nothing to ask any more.
            if (!feature.on.value || homes.todayFirst()) return false
            val id = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id ?: return false
            val key = "homePrompt.shown.$id"
            if (prefs.getBoolean(key, false)) return false
            prefs.edit().putBoolean(key, true).apply()
            return true
        }
    }

/**
 * The offer in Pulse: "Set my Home" or "Not now". A new post or Moment still going up, or not in the list yet, comes first
 * ([waits]); then at least 8 seconds pass after its row came up ([rowSince]). It shows only with Pulse in front, nothing open
 * over it and no finger down ([clear]); else it waits for the next time Pulse comes to the front. Marked as shown only as it
 * shows.
 */
@Composable
internal fun ReinventedHomePromptHost(
    waits: Flow<Boolean>,
    rowSince: () -> Long?,
    clear: () -> Boolean,
    onSetHome: () -> Unit,
) {
    val model: ReinventedHomePromptViewModel = hiltViewModel()
    val session = ReinventedHomePromptOffers.current
    val offers by key(session) { session.offers.collectAsStateWithLifecycle() }
    var showing by remember(session) { mutableStateOf(false) }
    val rowNow by rememberUpdatedState(rowSince)
    val clearNow by rememberUpdatedState(clear)
    val inFront = LocalLifecycleOwner.current.lifecycle.currentStateAsState().value.isAtLeast(Lifecycle.State.RESUMED)
    LaunchedEffect(session, offers, inFront, waits) {
        if (offers == 0 || !inFront) return@LaunchedEffect
        do {
            waits.first { !it }
            // Counted from a row that came up after the offer: an earlier post's was there long before.
            val passed = rowNow()?.takeIf { it >= session.offeredAt }?.let { SystemClock.elapsedRealtime() - it } ?: AFTER_ROW_MS
            delay(maxOf(OFFER_DELAY_MS, AFTER_ROW_MS - passed))
            // Another one made meanwhile comes first too.
        } while (waits.first())
        if (clearNow() && model.take()) showing = true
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

/** Pulse has just come to the front: a moment to look at it first. */
private const val OFFER_DELAY_MS = 900L

/** After the new row came up. */
private const val AFTER_ROW_MS = 8_000L
