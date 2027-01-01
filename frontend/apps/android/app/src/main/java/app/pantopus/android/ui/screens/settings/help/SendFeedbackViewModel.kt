@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.settings.help

import android.os.Build
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.BuildConfig
import app.pantopus.android.data.api.models.support.SupportFeedbackRequest
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.support.SupportFeedbackRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Nav arg of the form: what it is about. */
const val FEEDBACK_ABOUT_KEY = "about"

/** What the person is writing to us about; [key] is the backend's `category` (`backend/routes/supportFeedback.js`). */
enum class FeedbackKind(
    val key: String,
    val label: String,
    val prompt: String,
) {
    Feedback("feedback", "Share feedback or an idea", "What would make Pantopus better for you?"),
    Problem("problem", "Something isn't working", "What happened, and where in the app?"),
    ChildSafety("child_safety", "Report a child safety concern", "Tell us what you saw and where in the app."),
}

/** Send lifecycle for the in-app feedback form. */
sealed interface SendFeedbackUiState {
    data object Idle : SendFeedbackUiState

    data object Sending : SendFeedbackUiState

    data object Sent : SendFeedbackUiState

    data class Failed(val message: String) : SendFeedbackUiState
}

/**
 * View-model behind Settings → Help → Send feedback: the in-app way to reach the team without leaving the app
 * (Google Play's Child Safety Standards policy asks for one). Posts to `/api/support/feedback`.
 */
@HiltViewModel
class SendFeedbackViewModel
    @Inject
    constructor(
        private val repo: SupportFeedbackRepository,
        saved: SavedStateHandle,
    ) : ViewModel() {
        /** What it is about, when it was opened from there: "Order P-1042, Mill Café". It goes with the words. */
        val about: String? = saved.get<String>(FEEDBACK_ABOUT_KEY)?.takeIf { it.isNotBlank() }

        private val _state = MutableStateFlow<SendFeedbackUiState>(SendFeedbackUiState.Idle)
        val state: StateFlow<SendFeedbackUiState> = _state.asStateFlow()

        private val _kind = MutableStateFlow(if (about == null) FeedbackKind.Feedback else FeedbackKind.Problem)
        val kind: StateFlow<FeedbackKind> = _kind.asStateFlow()

        private val _message = MutableStateFlow("")
        val message: StateFlow<String> = _message.asStateFlow()

        fun selectKind(kind: FeedbackKind) {
            _kind.value = kind
        }

        fun updateMessage(value: String) {
            _message.value = value.take(MAX_MESSAGE - (about?.length ?: 0) - 2)
            if (_state.value is SendFeedbackUiState.Failed) _state.value = SendFeedbackUiState.Idle
        }

        fun canSend(): Boolean = _message.value.trim().length >= MIN_MESSAGE && _state.value !is SendFeedbackUiState.Sending

        fun send() {
            if (!canSend() || _state.value is SendFeedbackUiState.Sent) return
            _state.value = SendFeedbackUiState.Sending
            val body =
                SupportFeedbackRequest(
                    category = _kind.value.key,
                    message = listOfNotNull(about, _message.value.trim()).joinToString(": "),
                    platform = "android",
                    appVersion = "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})",
                    osVersion = "Android ${Build.VERSION.RELEASE}",
                    device = "${Build.MANUFACTURER} ${Build.MODEL}",
                )
            viewModelScope.launch {
                _state.value =
                    when (val result = repo.send(body)) {
                        is NetworkResult.Success -> SendFeedbackUiState.Sent
                        is NetworkResult.Failure -> SendFeedbackUiState.Failed(friendlyMessage(result.error))
                    }
            }
        }

        private fun friendlyMessage(error: NetworkError): String =
            when (error) {
                is NetworkError.Transport -> "Check your connection and try again."
                is NetworkError.ClientError -> error.message
                else -> "We couldn't send that just now. Your message is still here: try again in a moment."
            }

        private companion object {
            const val MIN_MESSAGE = 5
            const val MAX_MESSAGE = 4000
        }
    }
