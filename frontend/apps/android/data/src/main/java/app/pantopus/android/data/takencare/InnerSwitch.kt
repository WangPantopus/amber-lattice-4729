package app.pantopus.android.data.takencare

import android.content.Context
import android.content.SharedPreferences
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.MomentsApi
import app.pantopus.android.data.auth.AuthRepository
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

/**
 * A switch that is on only while the simpler Today ([TakenCareFeature]) is on too: with that one off this one isn't even
 * asked for, and nothing changes. [flag] is its name on the server, [prefs] where the phone keeps its last answer.
 */
abstract class InnerSwitch(
    private val api: MomentsApi,
    auth: AuthRepository,
    private val takenCare: TakenCareFeature,
    context: Context,
    private val flag: String,
    prefs: String,
) {
    protected val prefs: SharedPreferences = context.getSharedPreferences(prefs, Context.MODE_PRIVATE)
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
                _on.value = id != null && this@InnerSwitch.prefs.getBoolean(id, false)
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
        // This one counts only while the simpler Today is on, and the server's own routes don't ask about that one.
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
                val answer = (safeApiCall { api.flag(flag) } as? NetworkResult.Success)?.data?.enabled ?: return@launch
                if (userId != id) return@launch
                known = true
                prefs.edit().putBoolean(id, answer).apply()
                _on.value = answer
            }
    }

    /**
     * Off here, but something from the server leads to its page: it may have been turned on since it was last read, so it
     * is read once more. False only when the server says so; null while it can't be read.
     */
    suspend fun checkAgain(): Boolean? {
        if (_on.value) return true
        // Signed out, or the simpler Today is off or not known yet.
        if (userId == null) return null
        known = false
        refresh()
        reading?.join()
        return _on.value.takeIf { known || it }
    }
}
