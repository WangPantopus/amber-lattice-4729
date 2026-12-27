package app.pantopus.android.ui.screens.deals.compare

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.deals.DealRefDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.realtime.SocketManager
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.DealWords
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Whether the poster has instructions for a task that is theirs, for the card on the task's own page. */
@HiltViewModel
class TaskInstructionsViewModel
    @Inject
    constructor(
        private val deals: DealsRepository,
        private val socket: SocketManager,
    ) : ViewModel() {
        private val _runs = MutableStateFlow(false)
        val runs: StateFlow<Boolean> = _runs.asStateFlow()

        private val _before = MutableStateFlow<String?>(null)

        /** What a permission to book waits for, in one line. */
        val before: StateFlow<String?> = _before.asStateFlow()

        /** While the page is open: a permission, its hours and a booking are told by one event. */
        suspend fun follow(gigId: String) =
            socket.eventsOf("gig:status-change").collect { json -> if (json.optString("gigId") == gigId) read(gigId) }

        /** Without an answer the card stays as it is: the sheet it opens reads them again. */
        fun read(gigId: String) {
            viewModelScope.launch {
                (deals.compare(gigId) as? NetworkResult.Success)?.let {
                    _runs.value = it.data.deal.runs
                    _before.value = it.data.beforeBooking?.line?.takeIf(String::isNotBlank)
                }
            }
        }
    }

/** An instruction that is on or paused. After "over" the same sheet starts one again, as if for the first time. */
internal val DealRefDto?.runs: Boolean get() = this != null && state != "over"

/** On the task's own page: the way to the one sheet, or to what it says already. */
@Composable
internal fun TaskInstructionsCard(
    gigId: String,
    onOpen: () -> Unit,
    onCompare: () -> Unit,
    viewModel: TaskInstructionsViewModel = hiltViewModel(),
) {
    val runs by viewModel.runs.collectAsStateWithLifecycle()
    val before by viewModel.before.collectAsStateWithLifecycle()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.read(gigId) }
    LaunchedEffect(gigId) { viewModel.follow(gigId) }
    before?.let { DealCard(it, null, Modifier.testTag("gigDetail.beforeBooking"), tone = DealTone.Info, onClick = onCompare) }
    InstructionsCard(runs, onOpen)
}

/** Without instructions of their own, the way to them; with some, the way to change them. */
@Composable
internal fun InstructionsCard(
    runs: Boolean,
    onOpen: () -> Unit,
) = if (runs) {
    DealCard(
        "Change instructions",
        "Your limit, what it must include and until when.",
        Modifier.testTag("compare.instructions"),
        onClick = onOpen,
    )
} else {
    DealCard(DealWords.HANDLE_IT, DealWords.HANDLE_IT_LINE, Modifier.testTag("compare.handleIt"), tone = DealTone.Info, onClick = onOpen)
}
