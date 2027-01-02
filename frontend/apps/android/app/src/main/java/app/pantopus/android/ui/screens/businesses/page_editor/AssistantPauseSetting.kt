@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.page_editor

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.AssistantPauseDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * [setting] null: not read yet, or not this person's to pause; nothing is drawn. [unread]: it couldn't be read, so whether it
 * is paused isn't known. [failure]: why the last press wasn't saved.
 */
data class AssistantPauseUiState(
    val setting: AssistantPauseDto? = null,
    val unread: Boolean = false,
    val saving: Boolean = false,
    val failure: String? = null,
)

@HiltViewModel
class AssistantPauseViewModel
    @Inject
    constructor(
        private val businesses: BusinessesRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(EDIT_BUSINESS_PAGE_BUSINESS_ID_KEY).orEmpty()
        private val _state = MutableStateFlow(AssistantPauseUiState())
        val state: StateFlow<AssistantPauseUiState> = _state.asStateFlow()

        fun load() {
            if (businessId.isEmpty()) return
            viewModelScope.launch { read() }
        }

        /** The server answers how it is now, also when a colleague was first. */
        fun set(paused: Boolean) {
            if (_state.value.saving) return
            _state.update { it.copy(saving = true, failure = null) }
            viewModelScope.launch {
                when (val saved = businesses.setAssistantPause(businessId, paused)) {
                    is NetworkResult.Success -> _state.value = AssistantPauseUiState(saved.data)
                    is NetworkResult.Failure -> {
                        _state.update { it.copy(saving = false, failure = saved.error.message) }
                        // The press may have arrived all the same.
                        read()
                    }
                }
            }
        }

        private suspend fun read() {
            when (val now = businesses.assistantPause(businessId)) {
                is NetworkResult.Success -> _state.update { it.copy(setting = now.data, unread = false) }
                is NetworkResult.Failure ->
                    _state.update {
                        if (now.error is NetworkError.Forbidden) AssistantPauseUiState() else it.copy(unread = it.setting == null)
                    }
            }
        }
    }

/**
 * Pause or resume what Pantopus does for the business by itself, for its whole team. It is not anybody's own "Pause all".
 * The server writes the words and says who may.
 */
@Composable
internal fun AssistantPauseSetting(viewModel: AssistantPauseViewModel = hiltViewModel()) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    var asks by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) { viewModel.load() }
    val setting = state.setting
    if (setting == null && !state.unread) return
    val paused = setting?.paused
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s4).testTag("editBusinessPage.assistantPause"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            text = "HELP FROM PANTOPUS",
            color = PantopusColors.appTextSecondary,
            fontSize = 11.sp,
            fontWeight = FontWeight.SemiBold,
            letterSpacing = 0.6.sp,
            modifier = Modifier.semantics { heading() },
        )
        Text(
            text = if (setting == null) "Couldn’t load this right now." else paused?.line ?: setting.line,
            color = PantopusColors.appTextSecondary,
            fontSize = 13.sp,
        )
        GhostButton(
            title =
                when {
                    setting == null -> "Try again"
                    paused == null -> "Pause all"
                    else -> "Resume"
                },
            onClick = {
                when {
                    setting == null -> viewModel.load()
                    paused == null -> asks = true
                    else -> viewModel.set(paused = false)
                }
            },
            isLoading = state.saving,
            modifier = Modifier.testTag("assistantPause.button"),
        )
        state.failure?.let { Text(text = it, color = PantopusColors.error, fontSize = 13.sp) }
    }
    if (asks && setting != null) {
        AlertDialog(
            onDismissRequest = { asks = false },
            title = { Text(setting.question.title) },
            text = { Text(setting.question.text) },
            confirmButton = {
                TextButton(onClick = {
                    asks = false
                    viewModel.set(paused = true)
                }) { Text("Pause all") }
            },
            dismissButton = { TextButton(onClick = { asks = false }) { Text("Not now") } },
        )
    }
}
