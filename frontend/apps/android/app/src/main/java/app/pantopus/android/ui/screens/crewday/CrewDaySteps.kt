package app.pantopus.android.ui.screens.crewday

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.crewDayMessage
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** What a Crew Day page shows: a skeleton, why it can't be read, or what the server says now. */
sealed interface CrewDayUiState<out T> {
    data object Loading : CrewDayUiState<Nothing>

    /** [closed]: the server answered, and this page isn't there or isn't for this person, so asking again won't help. */
    data class Error(
        val message: String,
        val closed: Boolean = false,
    ) : CrewDayUiState<Nothing> {
        constructor(error: NetworkError) : this(error.crewDayMessage, error.code in CLOSED)

        private companion object {
            val CLOSED = setOf(403, 404, 410)
        }
    }

    data class Loaded<T>(
        val data: T,
    ) : CrewDayUiState<T>
}

val <T> CrewDayUiState<T>.loaded: T? get() = (this as? CrewDayUiState.Loaded)?.data

private const val SIGNED_OUT = 401
private const val LAST_REFUSAL = 499

/** Neither a yes nor a no: without signal, or a fault of the server. */
private val NetworkError.hasNoAnswer: Boolean get() = code.let { it == null || it > LAST_REFUSAL }

/** What was read isn't for this person any more, or not until they sign in again: names, addresses, messages and sums go with such an answer. */
internal val NetworkError.endsReading: Boolean get() = code == SIGNED_OUT || CrewDayUiState.Error(this).closed

/** What a finished step tells its screen: [key] closes the sheet it came from, [notice] is said at the bottom. */
data class CrewDayDone(
    val key: String,
    val notice: String? = null,
    /** A read found it out, and not the tap: another sheet may be open by now, and stays. */
    val late: Boolean = false,
)

/**
 * A page that is read, then changed one step at a time (a visit, a day, one home). Each step shows what the server
 * answered; a refusal is said where the person is looking, and the page is read again, since it may be what changed.
 */
abstract class CrewDayStepsViewModel<T : Any> : ViewModel() {
    private val _state = MutableStateFlow<CrewDayUiState<T>>(CrewDayUiState.Loading)
    val state: StateFlow<CrewDayUiState<T>> = _state.asStateFlow()

    private val _busy = MutableStateFlow<String?>(null)

    /** The step under way, by its key: one at a time. */
    val busy: StateFlow<String?> = _busy.asStateFlow()

    private val _problem = MutableStateFlow<String?>(null)

    /** Why the last step was refused, until the next one or [clearProblem]. */
    val problem: StateFlow<String?> = _problem.asStateFlow()

    private val _done = MutableSharedFlow<CrewDayDone>(extraBufferCapacity = 4)
    val done: SharedFlow<CrewDayDone> = _done.asSharedFlow()

    private val _unread = MutableStateFlow(false)

    /** The last read got no answer: what the page shows may be from another day. */
    val unread: StateFlow<Boolean> = _unread.asStateFlow()

    protected abstract suspend fun read(): NetworkResult<T>

    /** Whether a quiet read may replace the page now (not while something is typed that it would change). */
    protected open val mayRefresh: Boolean get() = _busy.value == null

    /** Whether a quiet read may ask at all: a page that may not change now can still hear that it isn't this person's any more. */
    protected open val mayAsk: Boolean get() = mayRefresh

    /** Only pages that call [closeIfDenied] close for the lifetime of this entry.
     * A new entry starts with an authorized read. An older reply cannot reopen this one.
     */
    protected var accessLost = false
        private set

    protected fun closeIfDenied(error: NetworkError): Boolean {
        val refusal = CrewDayUiState.Error(error)
        if (!refusal.closed) return false
        retire(refusal)
        return true
    }

    /** A route can close while the person may still read its day summary. */
    protected fun retire(last: CrewDayUiState<T>) {
        if (accessLost) return
        accessLost = true
        _state.value = last
        _unread.value = false
        _problem.value = null
        _busy.value = null
        unheard.forget()
    }

    /** What is on the page may not be this person's any more: it goes, and only a read asked from here on fills the page again. */
    protected fun hide() {
        if (accessLost) return
        shown = ++asked
        exits++
        unheard.forget()
        _state.value = CrewDayUiState.Loading
    }

    /** Takes a part off the page that this person may not see any more, also while nothing else may change it. */
    protected fun without(part: (T) -> T) {
        _state.update { now -> (now as? CrewDayUiState.Loaded)?.let { CrewDayUiState.Loaded(part(it.data)) } ?: now }
    }

    fun load() {
        if (accessLost) return
        if (_state.value !is CrewDayUiState.Loaded) _state.value = CrewDayUiState.Loading
        viewModelScope.launch { refresh(quiet = false) }
    }

    /** Whether a page that was open goes away once the server says that it isn't for this person any more. */
    protected open val leavesWhenClosed: Boolean get() = false

    /** It went away like that: what a page keeps beside [state] goes with it. */
    protected open fun hasLeft() = Unit

    /** Reads and steps in the order they were asked: an answer older than the page is dropped. */
    private var asked = 0
    private var shown = 0

    /** How often the page went away: a step that began before doesn't bring it back. */
    private var exits = 0

    /** How many readings have come back with this page's content: one that failed, or wasn't asked, doesn't count. */
    protected var reads = 0
        private set

    /** Reads again; [quiet]: a failure leaves the page as it is. */
    suspend fun refresh(quiet: Boolean = true) {
        if (accessLost || (quiet && !mayAsk)) return
        val turn = ++asked
        val result = read()
        if (accessLost) return
        when (result) {
            is NetworkResult.Success -> {
                _unread.value = false
                // A read that began before a step can't put back the page from before it, nor cut in while one runs.
                val first = _state.value !is CrewDayUiState.Loaded
                if (turn > shown && (first || mayRefresh)) {
                    reads++
                    put(turn, result.data)
                    unheard.late(result.data)?.let {
                        clearProblem()
                        _done.tryEmit(it)
                    }
                }
            }
            is NetworkResult.Failure -> {
                _unread.value = result.error.hasNoAnswer
                val refused = CrewDayUiState.Error(result.error)
                // Asked before what the page shows now: a later answer has let this person in since.
                val leaves = result.error.endsReading && (leavesWhenClosed || !refused.closed) && turn > shown
                if (_state.value !is CrewDayUiState.Loaded || leaves) _state.value = refused
                if (leaves) {
                    // A read that began before this one can't bring it back either.
                    shown = turn
                    exits++
                    unheard.forget()
                    hasLeft()
                }
            }
        }
    }

    /** What a step answered: newer than any read still on its way. */
    protected fun show(data: T) = put(++asked, data)

    private fun put(
        turn: Int,
        data: T,
    ) {
        if (accessLost) return
        shown = turn
        _state.value = CrewDayUiState.Loaded(data)
    }

    protected fun say(message: String?) {
        if (!accessLost) _problem.value = message
    }

    protected fun finish(
        key: String,
        notice: String? = null,
        late: Boolean = false,
    ) {
        if (!accessLost) _done.tryEmit(CrewDayDone(key, notice, late))
    }

    protected fun working(key: String?) {
        _busy.value = key
    }

    fun clearProblem() = say(null)

    /** Runs one step and shows its answer; [notice] is said once it is done. */
    protected fun step(
        key: String,
        notice: String? = null,
        call: suspend () -> NetworkResult<T>,
    ) = stepSaying(key, { notice }, call = call)

    protected open fun mayStep(): Boolean = !accessLost

    /** What a refused step says of this person's access, before the page does anything else with it. */
    protected open suspend fun heardNo(error: NetworkError) = Unit

    protected fun stepSaying(
        key: String,
        notice: (T) -> String?,
        /** True once this press itself wasn't sent: its sheet stays open with what was typed, and the notice is said there. */
        stays: () -> Boolean = { false },
        call: suspend () -> NetworkResult<T>,
    ) {
        if (!mayStep() || _busy.value != null) return
        _busy.value = key
        _problem.value = null
        val here = exits
        viewModelScope.launch {
            val result = call()
            if (result is NetworkResult.Failure) heardNo(result.error)
            if (!mayStep()) return@launch
            when (result) {
                is NetworkResult.Success -> {
                    if (here == exits) show(result.data)
                    _busy.value = null
                    if (stays()) say(notice(result.data)) else finish(key, notice(result.data))
                }
                is NetworkResult.Failure -> {
                    _busy.value = null
                    refused(result.error)
                }
            }
        }
    }

    /** For steps that the other side would be told of twice if they went out twice. */
    protected val unheard = CrewDayUnheard<T> { read() }

    /** Says why, and reads the page again when the server answered: a refusal often means the page is an old one. */
    protected open suspend fun refused(error: NetworkError) {
        if (accessLost) return
        _problem.value = error.crewDayMessage
        if (error.code in REFUSALS) refresh()
    }

    protected companion object {
        val REFUSALS = 400..499
    }
}

/** What stood over a page goes when the server closes it, and doesn't come up again with it. Without an answer everything stays. */
@Composable
fun CrewDayWhenClosed(
    state: CrewDayUiState<*>,
    away: () -> Unit,
) {
    val closed = (state as? CrewDayUiState.Error)?.closed == true
    LaunchedEffect(closed) { if (closed) away() }
}

/** Reads a page when it comes on screen and every [everyMs] while it stays there. */
@Composable
fun CrewDayRefreshing(
    everyMs: Long = REFRESH_MS,
    refresh: suspend () -> Unit,
) {
    val owner = LocalLifecycleOwner.current
    LaunchedEffect(owner) {
        owner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                refresh()
                delay(everyMs)
            }
        }
    }
}

/** For a page of sums over many days, where a minute changes nothing. */
const val SLOW_REFRESH_MS = 60_000L

/** Sooner than a list would be: something may be about to happen on the page. */
const val REFRESH_MS = 20_000L
