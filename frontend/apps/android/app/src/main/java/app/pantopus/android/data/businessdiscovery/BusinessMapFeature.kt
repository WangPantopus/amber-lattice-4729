package app.pantopus.android.data.businessdiscovery

import android.content.Context
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.BusinessDiscoveryApi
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
 * The business map (founder, 2026-12-09) sits behind one server switch, `business_map` (CONTRACT 2): off, on for chosen
 * accounts, or on for everyone. On, the side menu's Discover businesses row opens the map, whatever the build key
 * `business_directory` says; off, the app is exactly today's. There is no build key.
 *
 * Read the way [app.pantopus.android.data.pulse.PulseReinventedFeature] reads `pulse_reinvented`: when someone signs in
 * and each time the app comes to the foreground, anything but a clear true being off. The last answer is kept per
 * account, so a relaunch draws the menu at once; a failed read keeps the last answer, and a new account starts off.
 */
@Singleton
class BusinessMapFeature
    @Inject
    constructor(
        private val api: BusinessDiscoveryApi,
        private val auth: AuthRepository,
        @ApplicationContext context: Context,
    ) {
        private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        private val _on = MutableStateFlow(false)
        private var started = false

        @Volatile private var reading: Job? = null

        @Volatile private var userId: String? = null

        /** The business map is on for the signed-in person (off while signed out). */
        val on: StateFlow<Boolean> = _on.asStateFlow()

        /** Starts following sign-in and sign-out. Safe to call more than once. */
        @Synchronized
        fun start() {
            if (started) return
            started = true
            scope.launch {
                auth.state.collect { state ->
                    val id = (state as? AuthRepository.State.SignedIn)?.user?.id
                    if (id == userId) return@collect
                    userId = id
                    if (id == null) {
                        reading?.cancel()
                        _on.value = false
                    } else {
                        _on.value = prefs.getBoolean(id, false)
                        refresh()
                    }
                }
            }
        }

        /**
         * The answer a listing's link acts on: on when the kept one says so, else the server's now. This phone may not know
         * it yet (their first sign-in here), or know one from before the map was switched on for them.
         */
        suspend fun linkAnswer(): Boolean {
            val id = signedInId() ?: return false
            if (_on.value && userId == id) return true
            val answer = (safeApiCall { api.flag(FLAG) } as? NetworkResult.Success)?.data?.enabled ?: return prefs.getBoolean(id, false)
            prefs.edit().putBoolean(id, answer).apply()
            if (userId == id) _on.value = answer
            return answer
        }

        private fun signedInId(): String? = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id

        /** The app came to the foreground: read the switch again. */
        fun foregrounded() {
            if (userId != null) refresh()
        }

        /** Reads the switch now. */
        fun refresh() {
            val id = userId ?: return
            if (reading?.isActive == true) return
            reading =
                scope.launch {
                    val answer = (safeApiCall { api.flag(FLAG) } as? NetworkResult.Success)?.data?.enabled ?: return@launch
                    // An account switch while the read ran: its answer isn't this account's.
                    if (userId != id) return@launch
                    prefs.edit().putBoolean(id, answer).apply()
                    _on.value = answer
                }
        }

        /** Reads recent business-map search strings for the signed-in account. */
        fun readRecents(): List<String> {
            val id = userId ?: return emptyList()
            val raw = prefs.getString("$RECENTS_PREFIX$id", null).orEmpty()
            if (raw.isBlank()) return emptyList()
            return raw.split('\n').map { it.trim() }.filter { it.isNotEmpty() }.take(MAX_RECENTS)
        }

        /** Saves recent business-map search strings scoped to the signed-in account. */
        fun saveRecents(items: List<String>) {
            val id = userId ?: return
            val cleaned = items.map { it.replace('\n', ' ').trim() }.filter { it.isNotEmpty() }.take(MAX_RECENTS)
            val editor = prefs.edit()
            if (cleaned.isEmpty()) {
                editor.remove("$RECENTS_PREFIX$id")
            } else {
                editor.putString("$RECENTS_PREFIX$id", cleaned.joinToString("\n"))
            }
            editor.apply()
        }

        companion object {
            /** Sign-out: nothing the last account searched on the business map stays on the phone. */
            fun forgetRecents(context: Context) {
                val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                val editor = prefs.edit()
                prefs.all.keys.filter { it.startsWith(RECENTS_PREFIX) }.forEach { editor.remove(it) }
                editor.apply()
            }

            /** The server switch's name (`FeatureFlag.name`). */
            const val FLAG = "business_map"
            private const val PREFS = "pantopus.businessMap.flag"
            private const val RECENTS_PREFIX = "recents:"
            private const val MAX_RECENTS = 5
        }
    }
