package app.pantopus.android.ui.screens.businesses.localrequests

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.businesses.LocalRequestsRepository
import app.pantopus.android.ui.screens.businesses.mode.BusinessLinkRow
import app.pantopus.android.ui.screens.deals.DealNote
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Whether businesses can be shown tasks, for the places that only say or open something about it. */
@HiltViewModel
class LocalRequestGateViewModel
    @Inject
    constructor(
        private val repo: LocalRequestsRepository,
    ) : ViewModel() {
        val on: StateFlow<Boolean> = repo.on.stateIn(viewModelScope, SharingStarted.Eagerly, false)

        fun read() {
            viewModelScope.launch { repo.isOn() }
        }
    }

@Composable
private fun rememberLocalRequestsOn(gate: LocalRequestGateViewModel): Boolean {
    val on by gate.on.collectAsStateWithLifecycle()
    LaunchedEffect(gate) { gate.read() }
    return on
}

/** Said before a person posts a task and on their own open one, while businesses can be shown tasks. */
@Composable
internal fun BusinessesMayAnswer(
    modifier: Modifier = Modifier,
    gate: LocalRequestGateViewModel = hiltViewModel(),
) {
    if (!rememberLocalRequestsOn(gate)) return
    DealNote(
        "A few local businesses that do this work may see your task and send you a quote. They see your area, never your address.",
        modifier.testTag("businessesMayAnswer"),
    )
}

/** "Local requests" in Hours & booking, for whoever may send quotes, while it is on for them. */
@Composable
internal fun LocalRequestsRow(
    gate: LocalRequestGateViewModel = hiltViewModel(),
    onClick: () -> Unit,
) {
    if (!rememberLocalRequestsOn(gate)) return
    BusinessLinkRow("Local requests", "New tasks that fit your work", "businessTab.localRequests", onClick)
}
