package app.pantopus.android.ui.screens.place.verify

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.routing.ExternalLinks
import app.pantopus.android.data.api.models.homes.HomeVerifyOptions
import app.pantopus.android.data.api.models.homes.IdCheckResponse
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.homes.HomeFastVerifyRepository
import app.pantopus.android.data.homes.HomesRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONObject
import javax.inject.Inject

/** Where the ID check stands: the ask, Stripe checking, an unreadable photo, then verified or no match. */
enum class IdCheckStage { INTRO, CHECKING, TRY_AGAIN, VERIFIED, NO_MATCH }

data class IdCheckUiState(
    val stage: IdCheckStage = IdCheckStage.INTRO,
    val address: String = "",
    /** "Continue to Stripe" is asking for Stripe's page. */
    val opening: Boolean = false,
    /** Stripe is still checking after the page stopped asking: "Check again" asks once more. */
    val slow: Boolean = false,
    /** The server's words for a refusal. */
    val error: String? = null,
    /** Stripe's page, for the screen to open in a Custom Tab. */
    val openUrl: String? = null,
    val renter: Boolean = false,
    val options: HomeVerifyOptions? = null,
)

/**
 * The ID check for residents (VERIFY2 3.2): Stripe's page takes the photo and the selfie; the app only opens it and asks
 * the server how it went on the way back. No name, address or picture from the ID reaches the app.
 */
@HiltViewModel
class IdCheckViewModel
    @Inject
    constructor(
        private val savedStateHandle: SavedStateHandle,
        private val repository: HomeFastVerifyRepository,
        private val homes: HomesRepository,
    ) : ViewModel() {
        val homeId: String = savedStateHandle.get<String>(PLACE_VERIFY_HOME_ID_KEY).orEmpty()

        private val _state =
            MutableStateFlow(
                IdCheckUiState(
                    address = savedStateHandle.get<String>(PLACE_VERIFY_ADDRESS_KEY).orEmpty(),
                    options = repository.cached(homeId),
                ),
            )
        val state: StateFlow<IdCheckUiState> = _state.asStateFlow()

        /**
         * The person went to Stripe and this page owes them the answer. The page's own flag outlives the system ending the
         * app; the phone's note outlives leaving this page while Stripe checks.
         */
        private val opened: Boolean
            get() = savedStateHandle.get<Boolean>(KEY_OPENED) == true || repository.awaitsIdAnswer(homeId)

        private fun noteOpened() {
            savedStateHandle[KEY_OPENED] = true
            repository.noteIdAnswerAwaited(homeId, awaited = true)
        }

        private var reading: Job? = null

        init {
            viewModelScope.launch {
                val home = (homes.myHomesStored().data?.homes).orEmpty().firstOrNull { it.id.equals(homeId, ignoreCase = true) }
                _state.update {
                    it.copy(address = it.address.ifBlank { home?.address.orEmpty() }, renter = home?.roleBase == "lease_resident")
                }
            }
        }

        /** The page opened, or the person came back from Stripe's: ask how the check stands. */
        fun onResumed() {
            val stage = _state.value.stage
            if (stage != IdCheckStage.VERIFIED && stage != IdCheckStage.NO_MATCH && !_state.value.opening) read()
        }

        /** "Continue to Stripe". */
        fun start() {
            if (_state.value.opening) return
            reading?.cancel()
            _state.update { it.copy(opening = true, error = null) }
            viewModelScope.launch {
                when (val result = repository.startIdCheck(homeId)) {
                    is NetworkResult.Success -> {
                        val url = result.data.verificationUrl
                        if (url != null && ExternalLinks.isIdentityPage(url)) {
                            noteOpened()
                            _state.update { it.copy(opening = false, openUrl = url) }
                        } else {
                            _state.update { it.copy(opening = false) }
                            read()
                        }
                    }
                    is NetworkResult.Failure ->
                        if (codeOf(result.error) == PROCESSING_CODE) {
                            noteOpened()
                            _state.update { it.copy(opening = false) }
                            read()
                        } else {
                            val options = repository.refresh(homeId)
                            _state.update { it.copy(opening = false, error = fastCheckErrorWords(result.error), options = options) }
                        }
                }
            }
        }

        fun consumeOpenUrl() = _state.update { it.copy(openUrl = null) }

        /** "Check again", once the page stopped asking by itself. */
        fun checkAgain() = read()

        /** Reads the check, and again every 3 s for up to 30 s while Stripe is still checking. */
        private fun read() {
            reading?.cancel()
            if (opened) _state.update { it.copy(stage = IdCheckStage.CHECKING, slow = false, error = null) }
            reading =
                viewModelScope.launch {
                    repeat(ROUNDS) { round ->
                        if (round > 0) delay(EVERY_MS)
                        if (!show(repository.idCheck(homeId))) return@launch
                    }
                    _state.update { it.copy(slow = true) }
                }
        }

        /** Shows one answer; true while Stripe is still checking. */
        private suspend fun show(result: NetworkResult<IdCheckResponse>): Boolean {
            when (result) {
                is NetworkResult.Failure ->
                    // On the way in a failed read only means the ask shows; on the way back the person needs to know.
                    _state.update { if (opened) it.copy(slow = true, error = fastCheckErrorWords(result.error)) else it }
                is NetworkResult.Success ->
                    when (result.data.state) {
                        STATE_PROCESSING -> {
                            if (!opened) noteOpened()
                            _state.update { it.copy(stage = IdCheckStage.CHECKING, slow = false, error = null) }
                            return true
                        }
                        STATE_TRY_AGAIN -> finish(IdCheckStage.TRY_AGAIN)
                        // An earlier check's answer isn't this visit's: the ask shows.
                        STATE_VERIFIED -> finish(if (opened) IdCheckStage.VERIFIED else IdCheckStage.INTRO)
                        STATE_NO_MATCH -> finish(if (opened) IdCheckStage.NO_MATCH else IdCheckStage.INTRO)
                        else -> finish(IdCheckStage.INTRO)
                    }
            }
            return false
        }

        private suspend fun finish(stage: IdCheckStage) {
            val options = if (stage == IdCheckStage.INTRO) _state.value.options else repository.refresh(homeId)
            repository.noteIdAnswerAwaited(homeId, awaited = false)
            // A final answer stays this page's: the system ending the app on it doesn't bring the ask back.
            if (stage == IdCheckStage.INTRO || stage == IdCheckStage.TRY_AGAIN) savedStateHandle[KEY_OPENED] = false
            _state.update { it.copy(stage = stage, slow = false, error = null, options = options) }
        }

        private fun codeOf(error: NetworkError): String? =
            (error as? NetworkError.ClientError)?.body?.let { runCatching { JSONObject(it).optString("code") }.getOrNull() }

        private companion object {
            const val KEY_OPENED = "idCheckOpened"
            const val EVERY_MS = 3_000L
            const val ROUNDS = 11
            const val PROCESSING_CODE = "ID_CHECK_PROCESSING"
            const val STATE_PROCESSING = "processing"
            const val STATE_TRY_AGAIN = "try_again"
            const val STATE_VERIFIED = "verified"
            const val STATE_NO_MATCH = "no_match"
        }
    }
