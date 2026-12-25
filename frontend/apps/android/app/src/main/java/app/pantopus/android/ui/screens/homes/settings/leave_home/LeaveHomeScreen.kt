@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.homes.settings.leave_home

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.screens.homes.members.HomeMemberRemovalDialog
import app.pantopus.android.ui.screens.homes.members.HomeMemberRemovalTarget
import app.pantopus.android.ui.screens.homes.members.HomeMemberRemovalViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

const val LEAVE_HOME_HOME_ID_KEY = "homeId"

@HiltViewModel
class LeaveHomeViewModel
    @Inject
    constructor(savedStateHandle: SavedStateHandle) : ViewModel() {
        val homeId: String = requireNotNull(savedStateHandle[LEAVE_HOME_HOME_ID_KEY])
    }

/** Existing Settings/waiting-room arrival now reviews the current actor's protected removal. */
@Composable
fun LeaveHomeScreen(
    onBack: () -> Unit,
    onLeft: () -> Unit,
    onTransfer: (String) -> Unit,
    viewModel: LeaveHomeViewModel = hiltViewModel(),
    removal: HomeMemberRemovalViewModel = hiltViewModel(),
) {
    val state by removal.state.collectAsStateWithLifecycle()
    // The person has left this Home and the page says so.
    val finished = state.pending?.request?.takeIf { state.outcome?.state == "completed" && it.intent.homeId == viewModel.homeId }
    HomeMemberRemovalDialog(
        target = HomeMemberRemovalTarget(viewModel.homeId, self = true),
        // Before leaving, Close and the system Back go back. Once the person has left, the screens underneath belong to
        // a Home they can't open, so both do what Done does; if the receipt can't be put away they still get out.
        onClose = {
            when {
                finished == null -> onBack()
                state.canAcknowledge && state.error == null -> removal.acknowledge(finished.requestId, state.generation, onLeft)
                else -> onLeft()
            }
        },
        onAcknowledged = { if (state.outcome?.state == "completed") onLeft() else onBack() },
        viewModel = removal,
        onTransfer = { onTransfer(viewModel.homeId) },
    )
}
