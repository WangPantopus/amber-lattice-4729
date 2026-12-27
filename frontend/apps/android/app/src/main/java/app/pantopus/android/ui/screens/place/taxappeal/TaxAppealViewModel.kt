package app.pantopus.android.ui.screens.place.taxappeal

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.place.TaxAppealAction
import app.pantopus.android.data.api.models.place.TaxAppealPage
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.place.PlaceRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.ResponseBody
import java.io.IOException
import java.time.LocalDate
import javax.inject.Inject

sealed interface TaxAppealUiState {
    data object Loading : TaxAppealUiState

    /** [isStale]: the page before the home or the date just picked, until the new one is read. */
    data class Loaded(val page: TaxAppealPage, val isStale: Boolean = false) : TaxAppealUiState

    /** [notYours]: that home isn't this person's to open; their own is offered instead. */
    data class Error(val notYours: Boolean) : TaxAppealUiState
}

/** A downloaded packet, on its way to a file. */
class TaxAppealPacket(val fileName: String?, val bytes: ByteArray)

/**
 * "Tax appeal" (founder, 2026-12-26): whether the county values a home too high, and what its owner can do about it. The
 * server decides what is on the page (`backend/services/taxAppeal.js`). Nothing is sold here: Google Play wants a program
 * joined before an app may open a payment page, so the server sends Android no such action.
 */
@HiltViewModel
class TaxAppealViewModel
    @Inject
    constructor(
        private val repo: PlaceRepository,
        private val saved: SavedStateHandle,
    ) : ViewModel() {
        private val _state = MutableStateFlow<TaxAppealUiState>(TaxAppealUiState.Loading)
        val state: StateFlow<TaxAppealUiState> = _state.asStateFlow()

        /** A pull to refresh is being read. */
        private val _refreshing = MutableStateFlow(false)
        val refreshing: StateFlow<Boolean> = _refreshing.asStateFlow()

        /** The packet being downloaded, by its action's key. */
        private val _busy = MutableStateFlow<String?>(null)
        val busy: StateFlow<String?> = _busy.asStateFlow()

        private val _packet = MutableStateFlow<TaxAppealPacket?>(null)
        val packet: StateFlow<TaxAppealPacket?> = _packet.asStateFlow()

        private val _message = MutableSharedFlow<String>(extraBufferCapacity = 2)
        val message: SharedFlow<String> = _message.asSharedFlow()

        private var reading: Job? = null
        private var downloading: Job? = null

        /** On arrival and on every return: a claim or the record may have changed since. */
        fun load() = read(pulled = false)

        fun refresh() = read(pulled = true)

        /** The page for [homeId], or with null for the person's default home. */
        fun open(homeId: String?) {
            saved[HOME_KEY] = homeId
            saved.set<String>(NOTICE_DATE_KEY, null)
            readAnother()
        }

        /** The date to file by on the person's own notice: the server says what it opens. */
        fun use(noticeDate: LocalDate) {
            (_state.value as? TaxAppealUiState.Loaded)?.page?.home?.let { saved[HOME_KEY] = it.id }
            saved[NOTICE_DATE_KEY] = noticeDate.toString()
            readAnother()
        }

        private fun readAnother() {
            (_state.value as? TaxAppealUiState.Loaded)?.let { _state.value = it.copy(isStale = true) }
            read(pulled = false)
        }

        private fun read(pulled: Boolean) {
            val onScreen = _state.value is TaxAppealUiState.Loaded
            if (!onScreen) _state.value = TaxAppealUiState.Loading
            // Without a page the skeleton says it is loading.
            _refreshing.value = pulled && onScreen
            reading?.cancel()
            reading =
                viewModelScope.launch {
                    val result = repo.taxAppeal(homeId = saved[HOME_KEY], noticeDate = saved[NOTICE_DATE_KEY])
                    _refreshing.value = false
                    when (result) {
                        is NetworkResult.Success -> _state.value = TaxAppealUiState.Loaded(result.data)
                        is NetworkResult.Failure -> failed(result.error, pulled)
                    }
                }
        }

        /** The page on screen stays when it is the one asked for, unless the home is no longer theirs to open. */
        private fun failed(
            error: NetworkError,
            pulled: Boolean,
        ) {
            val shown = _state.value as? TaxAppealUiState.Loaded
            if (shown == null || shown.isStale || error is NetworkError.Forbidden) {
                _state.value = TaxAppealUiState.Error(notYours = error is NetworkError.Forbidden)
            } else if (pulled) {
                say("Couldn't refresh. Check your connection and try again.")
            }
        }

        fun download(action: TaxAppealAction) {
            val homeId = action.homeId ?: return
            if (_busy.value != null) return
            _busy.value = action.key
            downloading =
                viewModelScope.launch {
                    val bytes = (repo.appealPacketPdf(homeId, action.valueYear) as? NetworkResult.Success)?.data?.readBytes()
                    _busy.value = null
                    if (bytes == null) packetFailed() else _packet.value = TaxAppealPacket(action.fileName, bytes)
                }
        }

        private suspend fun ResponseBody.readBytes(): ByteArray? =
            try {
                withContext(Dispatchers.IO) { use { it.bytes() } }.takeIf { it.isNotEmpty() }
            } catch (_: IOException) {
                null
            }

        /** The packet is in its file: it opens once. */
        fun packetTaken() {
            _packet.value = null
        }

        fun packetFailed() {
            _packet.value = null
            say("The packet couldn't be downloaded. Try again.")
        }

        fun say(message: String) {
            _message.tryEmit(message)
        }

        /** The page was left: a packet still on its way must not open over another screen. */
        fun leave() {
            downloading?.cancel()
            _busy.value = null
            _packet.value = null
        }

        companion object {
            /** Which home; their default one without it. */
            const val HOME_KEY = "home"
            private const val NOTICE_DATE_KEY = "notice_date"
        }
    }
