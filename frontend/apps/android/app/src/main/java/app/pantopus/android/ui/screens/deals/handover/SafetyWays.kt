@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.handover

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.ai.AICareConfirmDto
import app.pantopus.android.data.api.models.deals.SafetyDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.blocks.BlocksRepository
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.profile.ReportUserSheet
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class SafetyWaysViewModel
    @Inject
    constructor(
        private val blocks: BlocksRepository,
    ) : ViewModel() {
        private val _said = MutableStateFlow<String?>(null)

        /** What became of the last tap. */
        val said: StateFlow<String?> = _said.asStateFlow()

        private val _blocked = MutableStateFlow(false)
        val blocked: StateFlow<Boolean> = _blocked.asStateFlow()

        fun block(userId: String) {
            viewModelScope.launch {
                val done = blocks.block(userId) is NetworkResult.Success
                _blocked.value = done
                _said.value = if (done) "Blocked." else "We couldn’t block them. Check your connection and try again."
            }
        }

        fun reported() {
            _said.value = "Reported. Somebody at Pantopus looks at it."
        }
    }

/** "In danger? Call 911.", with the two ways that exist: blocking and reporting the other one. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun SafetyWays(
    safety: SafetyDto,
    personId: String?,
    name: String,
    /** Whether the hold on their own card goes with a block at once; from the handover time on the seller is asked first. */
    releases: Boolean,
    viewModel: SafetyWaysViewModel = hiltViewModel(),
) {
    val said by viewModel.said.collectAsStateWithLifecycle()
    val blocked by viewModel.blocked.collectAsStateWithLifecycle()
    var asks by rememberSaveable { mutableStateOf(false) }
    var reporting by rememberSaveable { mutableStateOf(false) }
    DealCard(safety.line, null, Modifier.testTag("handover.safety"), tone = DealTone.Warn, live = true) {
        if (personId != null) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                safety.block?.let {
                    CareTextAction(if (blocked) "Blocked" else it, { asks = true }, Modifier.testTag("safety.block"), enabled = !blocked)
                }
                safety.report?.let { CareTextAction(it, { reporting = true }, Modifier.testTag("safety.report")) }
            }
        }
        said?.let { DealNote(it, Modifier.testTag("safety.said")) }
    }
    if (asks && personId != null) {
        Ask(
            AICareConfirmDto(
                "${safety.block}?",
                "They can’t write to you or see your things. What is agreed between you ends" +
                    "${if (releases) ", we release your card hold," else ""} and they read only “This was canceled.”",
                safety.block.orEmpty(),
                "Not now",
            ),
            { asks = false },
            destructive = true,
        ) { viewModel.block(personId) }
    }
    if (reporting && personId != null) {
        ReportUserSheet(
            userId = personId,
            handle = null,
            displayName = name,
            onDismiss = { reporting = false },
            onSubmitted = {
                reporting = false
                viewModel.reported()
            },
        )
    }
}
