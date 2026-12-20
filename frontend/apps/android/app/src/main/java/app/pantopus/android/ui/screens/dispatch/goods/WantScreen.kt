package app.pantopus.android.ui.screens.dispatch.goods

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.dispatch.GoodsRepository
import app.pantopus.android.data.dispatch.dispatchMessage
import app.pantopus.android.data.dispatch.isOff
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.screens.dispatch.PrivacyLine
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID
import javax.inject.Inject

data class WantUi(
    val prompt: String = "",
    val sending: Boolean = false,
    val error: String? = null,
    val off: Boolean = false,
)

/**
 * "Looking for something?" (Track A 2C, addendum `ta-goods` 2C.7, 2C.13): the words alone ("a jogging stroller under
 * $120", "borrow a ladder") become a want; its page shows what matches privately, or one calm sentence and "Let me know"
 * (Demand Watch). Never a board, never "0 results".
 */
@HiltViewModel
class WantViewModel
    @Inject
    constructor(
        private val goods: GoodsRepository,
        savedState: SavedStateHandle,
    ) : ViewModel() {
        private val homeId: String? = savedState.get<String>(HOME_ID_KEY)?.takeIf { it.isNotBlank() }
        private val _ui = MutableStateFlow(WantUi())
        val ui: StateFlow<WantUi> = _ui.asStateFlow()

        private val _opened = MutableSharedFlow<String>(extraBufferCapacity = 1)
        val opened: SharedFlow<String> = _opened.asSharedFlow()

        private var requestFor: String? = null
        private var requestId = UUID.randomUUID().toString()

        fun setPrompt(value: String) = _ui.update { it.copy(prompt = value.take(MAX_PROMPT), error = null) }

        fun look() {
            val prompt = _ui.value.prompt.trim()
            if (prompt.length < MIN_PROMPT || _ui.value.sending) return
            if (requestFor != prompt) {
                requestFor = prompt
                requestId = UUID.randomUUID().toString()
            }
            _ui.update { it.copy(sending = true, error = null) }
            viewModelScope.launch {
                when (val result = goods.createWant(prompt, homeId, requestId)) {
                    is NetworkResult.Success -> {
                        _ui.update { it.copy(sending = false) }
                        result.data.dispatch?.id?.takeIf { it.isNotBlank() }?.let { _opened.emit(it) }
                    }
                    is NetworkResult.Failure ->
                        _ui.update {
                            it.copy(
                                sending = false,
                                off = result.error.isOff,
                                error = result.error.dispatchMessage("Couldn't look for that. Try again."),
                            )
                        }
                }
            }
        }

        companion object {
            const val HOME_ID_KEY = "homeId"
            private const val MAX_PROMPT = 1000
            private const val MIN_PROMPT = 2
        }
    }

@Composable
fun WantScreen(
    onBack: () -> Unit,
    onOpened: (wantId: String) -> Unit,
    viewModel: WantViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { viewModel.opened.collect(onOpened) }
    LaunchedEffect(ui.off) { if (ui.off) onBack() }
    Column(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("want")) {
        ContentDetailTopBar(title = "Looking for something?", onBack = onBack)
        Box(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).imePadding(), contentAlignment = Alignment.TopCenter) {
            Column(
                modifier = Modifier.widthIn(max = 640.dp).fillMaxWidth().padding(Spacing.s4),
                verticalArrangement = Arrangement.spacedBy(Spacing.s3),
            ) {
                PantopusTextField(
                    label = "What are you looking for?",
                    value = ui.prompt,
                    onValueChange = viewModel::setPrompt,
                    placeholder = "A jogging stroller under \$120, or to borrow a ladder",
                    minLines = 2,
                    fieldTestTag = "want.prompt",
                    modifier = Modifier.fillMaxWidth(),
                )
                PrimaryButton(
                    title = "Look nearby",
                    onClick = viewModel::look,
                    isLoading = ui.sending,
                    modifier = Modifier.fillMaxWidth().testTag("want.look"),
                )
                ui.error?.let { Text(it, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.error) }
                PrivacyLine("Owners never see who is looking. If nothing is up yet, we can tell you quietly when one is.")
            }
        }
    }
}
