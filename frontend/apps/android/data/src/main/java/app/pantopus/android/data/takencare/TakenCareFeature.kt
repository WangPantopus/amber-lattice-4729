package app.pantopus.android.data.takencare

import android.content.Context
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.MomentsApi
import app.pantopus.android.data.auth.AuthRepository
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The simpler Today's one switch, `taken_care_of` (founder, 2026-12-24): the Ask bar in place of the four buttons, Needs
 * you one item at a time, and the "Taken care of" page. Off, on for chosen accounts, or on for everyone; off, Today, the
 * side menu and Settings are exactly what they were. There is no build key, so switching never needs a new build.
 *
 * Read the way [app.pantopus.android.data.pulse.PulseReinventedFeature] reads its own: `GET /api/feature-flags/taken_care_of`
 * at sign-in and every time the app comes to the foreground. The last answer is kept per account, so a relaunch draws
 * the right Today at once; a failed read keeps it.
 */
@Singleton
class TakenCareFeature
    @Inject
    constructor(
        private val api: MomentsApi,
        private val auth: AuthRepository,
        private val pausedAsk: PausedAsk,
        @ApplicationContext context: Context,
    ) {
        private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        private val _on = MutableStateFlow(false)
        private var started = false

        @Volatile private var reading: Job? = null

        @Volatile private var userId: String? = null

        /** The server itself has said so for this account; what the phone remembers only draws the page. */
        @Volatile private var known = false

        /** The simpler Today is on for the signed-in person (off while signed out). */
        val on: StateFlow<Boolean> = _on.asStateFlow()

        private val _asked = MutableStateFlow(false)

        /** The server has been asked for this account, whatever came of it: [on] is as good as it gets for now. */
        val asked: StateFlow<Boolean> = _asked.asStateFlow()

        /** How many times it has turned on: what was read before the latest may still be in the old shape. */
        @Volatile var turns: Int = 0
            private set

        @Synchronized
        private fun set(on: Boolean) {
            if (on && !_on.value) turns++
            _on.value = on
        }

        /** Starts following sign-in and sign-out. Safe to call more than once. */
        @Synchronized
        fun start() {
            if (started) return
            started = true
            scope.launch {
                auth.state.collect { state ->
                    val id = (state as? AuthRepository.State.SignedIn)?.user?.id
                    if (id == userId) return@collect
                    reading?.cancel()
                    known = false
                    _asked.value = false
                    userId = id
                    pausedAsk.reset()
                    set(id != null && prefs.getBoolean(id, false))
                    if (id != null) refresh()
                }
            }
        }

        /**
         * The server answered one of the new requests as if the switch were off (contract section 1): the old screens come
         * back at once and stay until the app next comes to the foreground: two servers that disagree for a moment, as
         * during a release, must not turn Today over and back.
         */
        fun serverSaysOff() {
            val id = userId ?: return
            if (!_on.value) return
            reading?.cancel()
            known = true
            pausedAsk.reset()
            prefs.edit().putBoolean(id, false).apply()
            set(false)
        }

        /** The app came to the foreground: read the switch again. */
        fun foregrounded() = refresh()

        /** Reads the switch now. */
        fun refresh() {
            val id = userId ?: return
            if (reading?.isActive == true) return
            reading =
                scope.launch {
                    val answer = (safeApiCall { api.flag(FLAG) } as? NetworkResult.Success)?.data?.enabled
                    // An account switch while the read ran: its answer isn't this account's.
                    if (userId != id) return@launch
                    if (answer != null) {
                        known = true
                        prefs.edit().putBoolean(id, answer).apply()
                        set(answer)
                    }
                    _asked.value = true
                }
        }

        /** Whether it is on as the server said it, after the read that is out; null while that can't be read. */
        suspend fun saidOn(): Boolean? {
            if (!_on.value) return false
            if (!known && reading?.isActive != true) refresh()
            reading?.join()
            return _on.value.takeIf { known || !it }
        }

        private companion object {
            /** The server switch's name (`FeatureFlag.name`). */
            const val FLAG = "taken_care_of"
            const val PREFS = "pantopus.takenCareOf.flag"
        }
    }
