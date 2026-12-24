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
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import java.time.LocalDate
import javax.inject.Inject
import javax.inject.Singleton

/**
 * "Finding things" (`finding_things`; docs/product/autopilot-v2/11-finding-things-contract.md, section 3): the first
 * visit's four choices, one idea on Today and on Around you, and the idea card in Ask Pantopus. On only while the simpler
 * Today ([TakenCareFeature]) is on too: with that one off this switch isn't even asked for, and nothing changes.
 */
@Singleton
class FindingThingsFeature
    @Inject
    constructor(
        private val api: MomentsApi,
        private val auth: AuthRepository,
        private val takenCare: TakenCareFeature,
        @ApplicationContext context: Context,
    ) {
        private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        private val _on = MutableStateFlow(false)

        @Volatile private var reading: Job? = null

        @Volatile private var userId: String? = null

        /** The server itself has said so since the last change; what the phone remembers only draws the page. */
        @Volatile private var known = false

        val on: StateFlow<Boolean> = _on.asStateFlow()

        /** The signed-in account while the simpler Today is on. */
        val account: String? get() = userId

        init {
            scope.launch {
                val account = auth.state.map { (it as? AuthRepository.State.SignedIn)?.user?.id }
                combine(account, takenCare.on) { id, simpler -> id.takeIf { simpler } }.distinctUntilChanged().collect { id ->
                    reading?.cancel()
                    userId = id
                    known = false
                    // The last answer, so a relaunch draws the right page at once.
                    _on.value = id != null && prefs.getBoolean(id, false)
                    refresh()
                }
            }
        }

        /** The server answered as if the switch were off: the old screens, until the app next comes to the foreground. */
        fun serverSaysOff() {
            val id = userId ?: return
            reading?.cancel()
            known = true
            prefs.edit().putBoolean(id, false).apply()
            _on.value = false
        }

        /**
         * Whether something may be asked for now: true or false as the server said it, null while it can't be read. A read
         * that is out is waited for, so nothing goes out on what the phone remembers of a switch turned off meanwhile.
         */
        suspend fun mayAsk(): Boolean? {
            if (!_on.value) return false
            // This one counts only while the simpler Today is on, and the server's ideas don't ask about that one.
            val simpler = takenCare.saidOn()
            if (simpler != true) return simpler
            if (!known && reading?.isActive != true) refresh()
            reading?.join()
            return _on.value.takeIf { known || !it }
        }

        /** The app came to the foreground, or both switches may have changed: read this one again. */
        fun refresh() {
            val id = userId ?: return
            if (reading?.isActive == true) return
            reading =
                scope.launch {
                    val answer = (safeApiCall { api.flag(FLAG) } as? NetworkResult.Success)?.data?.enabled ?: return@launch
                    if (userId != id) return@launch
                    known = true
                    prefs.edit().putBoolean(id, answer).apply()
                    _on.value = answer
                }
        }

        // ---- "Not today" (section 7): only the day is kept, per account, on this phone ----

        private val _notTodaySaid = MutableStateFlow(0)

        /** Moves when "Not today" is said. */
        val notTodaySaid: StateFlow<Int> = _notTodaySaid.asStateFlow()

        /** Ideas on Today stay away on [today], the day where the person is. */
        fun isNotToday(today: LocalDate): Boolean = userId?.let { prefs.getString(NOT_TODAY + it, null) } == today.toString()

        fun sayNotToday(today: LocalDate) {
            val id = userId ?: return
            prefs.edit().putString(NOT_TODAY + id, today.toString()).apply()
            _notTodaySaid.value++
        }

        private companion object {
            const val FLAG = "finding_things"
            const val PREFS = "pantopus.findingThings.flag"
            const val NOT_TODAY = "notToday."
        }
    }
