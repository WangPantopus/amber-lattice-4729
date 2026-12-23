package app.pantopus.android.data.scheduling

import android.content.Context
import androidx.annotation.VisibleForTesting
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.SchedulingApi
import app.pantopus.android.data.auth.AuthRepository
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Whether money is taken for bookings here: priced services, packages, booking invoices, payouts and paying to book.
 * The server decides (its `public_scheduling`, read by [PublicSchedulingSwitch]), never the build's environment: where
 * it answers off, or hasn't answered yet, none of it shows.
 */
@Singleton
class SchedulingFeatureFlags
    @Inject
    constructor() {
        /** Unit tests only: stands in for the server's answer while non-null. */
        @VisibleForTesting
        var paidForTesting: Boolean? = null

        val paidSchedulingEnabled: Boolean
            get() = paidForTesting ?: serverOn

        companion object {
            /** The server's last answer, one for the whole app: cards and sheets read it without being injected. */
            @Volatile
            internal var serverOn: Boolean = false
        }
    }

/**
 * Reads the server's `public_scheduling` from `GET /api/feature-flags/public_scheduling` when someone signs in and each
 * time the app comes to the foreground, as the other server switches are read. It is one answer for everybody, so the
 * last one is kept for the phone: a relaunch starts from it, and a failed read leaves it as it was.
 */
@Singleton
class PublicSchedulingSwitch
    @Inject
    constructor(
        private val api: SchedulingApi,
        private val auth: AuthRepository,
        @ApplicationContext context: Context,
    ) {
        private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        private var started = false

        @Volatile private var reading: Job? = null

        /** Starts following sign-in. Safe to call more than once. */
        @Synchronized
        fun start() {
            if (started) return
            started = true
            SchedulingFeatureFlags.serverOn = prefs.getBoolean(FLAG, false)
            scope.launch {
                auth.state.collect { state -> if (state is AuthRepository.State.SignedIn) refresh() }
            }
        }

        /** The app came to the foreground: read it again. */
        fun foregrounded() {
            if (auth.state.value is AuthRepository.State.SignedIn) refresh()
        }

        private fun refresh() {
            if (reading?.isActive == true) return
            reading =
                scope.launch {
                    val answer = (safeApiCall { api.flag(FLAG) } as? NetworkResult.Success)?.data?.enabled ?: return@launch
                    SchedulingFeatureFlags.serverOn = answer
                    prefs.edit().putBoolean(FLAG, answer).apply()
                }
        }

        private companion object {
            const val FLAG = "public_scheduling"
            const val PREFS = "pantopus.publicScheduling.flag"
        }
    }
