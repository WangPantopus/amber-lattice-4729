@file:Suppress("PackageNaming", "LongMethod")

package app.pantopus.android.ui.screens.homes.members

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.perf.ReportContentShown
import app.pantopus.android.data.analytics.Analytics
import app.pantopus.android.data.analytics.AnalyticsEvent
import app.pantopus.android.ui.screens.homes.HomeCopyLifecycle
import app.pantopus.android.ui.screens.homes.HomeOfflineContent
import app.pantopus.android.ui.screens.homes.showsContent
import app.pantopus.android.ui.screens.shared.list_of_rows.ListOfRowsScreen
import app.pantopus.android.ui.screens.shared.list_of_rows.ListOfRowsUiState
import app.pantopus.android.ui.screens.shared.list_of_rows.TopBarAction
import app.pantopus.android.ui.theme.PantopusIcon

/** Test tag on the Members list root container. */
const val MEMBERS_LIST_TAG = "membersList"

/**
 * T6.3a / P9 Members per-home list. Thin wrapper around
 * [ListOfRowsScreen]; the VM supplies the rows + chrome and emits a
 * [MembersListEvent] when a row action needs the screen to present a
 * sheet or confirm dialog.
 *
 * Reaches `GET /api/homes/:id/occupants`, `GET /api/homes/:id/me`,
 * `GET /api/homes/:id/household-access-requests`,
 * the current-session sender list and prepared sender commands,
 * `POST …/members/:userId/role`,
 * `POST …/household-access-requests/:requestId/(approve|reject)`, and
 * prepared member-removal commands and separate historical recovery.
 *
 * Its complexity is one plain branch per [MembersListEvent], not complex logic.
 */
@Suppress("CyclomaticComplexMethod")
@Composable
fun MembersListScreen(
    onBack: () -> Unit,
    /** The viewer moved out, or removes themselves: the Leave home screen, which also knows where to go afterwards. */
    onLeaveHome: () -> Unit,
    onAddGuest: () -> Unit = {},
    onReviewResidency: () -> Unit = {},
    /** A member's or requester's row: their profile. */
    onOpenProfile: (String) -> Unit = {},
    viewModel: MembersListViewModel = hiltViewModel(),
) {
    HomeCopyLifecycle(viewModel::load, viewModel::suspendContent, observeStoreChanges = true)
    val state by viewModel.state.collectAsStateWithLifecycle()
    ReportContentShown("home_members", state.showsContent())
    val tabs by viewModel.tabs.collectAsStateWithLifecycle()
    val selectedTab by viewModel.selectedTab.collectAsStateWithLifecycle()
    val pendingEvent by viewModel.pendingEvent.collectAsStateWithLifecycle()
    val actionError by viewModel.actionError.collectAsStateWithLifecycle()
    val refreshing by viewModel.refreshing.collectAsStateWithLifecycle()
    val refreshNotice by viewModel.refreshNotice.collectAsStateWithLifecycle()

    var inviting by remember { mutableStateOf<HomeInvitationSenderTarget?>(null) }
    var removeTarget by remember { mutableStateOf<HomeMemberRemovalTarget?>(null) }
    var actionsTarget by remember { mutableStateOf<MemberActionTarget?>(null) }
    var roleTarget by remember { mutableStateOf<MemberActionTarget?>(null) }
    var movedOutTarget by remember { mutableStateOf<MemberActionTarget?>(null) }
    var tenantOrRoommate by remember { mutableStateOf<MembersListEvent.ConfirmTenantOrRoommate?>(null) }
    var approveTarget by remember { mutableStateOf<Pair<String, String>?>(null) }
    var declineTarget by remember { mutableStateOf<Triple<String, String, String>?>(null) }

    LaunchedEffect(state) {
        if (state is ListOfRowsUiState.Loading || state is ListOfRowsUiState.Error) {
            actionsTarget = null
            roleTarget = null
            movedOutTarget = null
            tenantOrRoommate = null
            approveTarget = null
            declineTarget = null
        }
    }

    LaunchedEffect(Unit) {
        Analytics.track(AnalyticsEvent.ScreenMembersListViewed)
    }

    LaunchedEffect(pendingEvent) {
        when (val event = pendingEvent) {
            null -> Unit
            MembersListEvent.OpenInvite -> {
                inviting = HomeInvitationSenderTarget(viewModel.homeId)
                viewModel.acknowledgeEvent()
            }
            is MembersListEvent.ReviewInvitation -> {
                inviting = HomeInvitationSenderTarget(viewModel.homeId, event.action, event.invitationId)
                viewModel.acknowledgeEvent()
            }
            MembersListEvent.OpenResidencyReview -> {
                onReviewResidency()
                viewModel.acknowledgeEvent()
            }
            MembersListEvent.OpenAddGuest -> {
                onAddGuest()
                viewModel.acknowledgeEvent()
            }
            is MembersListEvent.OpenMemberActions -> {
                actionsTarget = event.target
                viewModel.acknowledgeEvent()
            }
            is MembersListEvent.ConfirmTenantOrRoommate -> {
                tenantOrRoommate = event
                viewModel.acknowledgeEvent()
            }
            is MembersListEvent.ConfirmRemove -> {
                viewModel.acknowledgeEvent()
                if (viewModel.isSelf(event.userId)) {
                    onLeaveHome()
                } else {
                    viewModel.retireForRemovalRecovery()
                    removeTarget = HomeMemberRemovalTarget(viewModel.homeId, event.userId)
                }
            }
            is MembersListEvent.ConfirmApproveRequest -> {
                approveTarget = event.requestId to event.name
                viewModel.acknowledgeEvent()
            }
            is MembersListEvent.ConfirmDeclineRequest -> {
                declineTarget = Triple(event.requestId, event.name, event.identity)
                viewModel.acknowledgeEvent()
            }
            is MembersListEvent.OpenProfile -> {
                viewModel.acknowledgeEvent()
                onOpenProfile(event.userId)
            }
        }
    }

    HomeOfflineContent(modifier = Modifier.fillMaxSize().testTag(MEMBERS_LIST_TAG)) {
        ListOfRowsScreen(
            title = "Members",
            customHeader = {
                SavedRemovalLink(dialogOpen = removeTarget != null, testTag = "membersList_removalRecovery") {
                    viewModel.retireForRemovalRecovery()
                    removeTarget = HomeMemberRemovalTarget(viewModel.homeId)
                }
                MovedOutNotice(viewModel)
            },
            state = state,
            onRefresh = { viewModel.refresh() },
            onEndReached = { viewModel.loadMoreIfNeeded() },
            tabs = tabs,
            selectedTab = selectedTab,
            onSelectTab = viewModel::selectTab,
            fab = viewModel.fab,
            topBarAction =
                if (viewModel.canManageMembers) {
                    TopBarAction(PantopusIcon.Gavel, "Review residency claims", onReviewResidency, label = "Review residency claims")
                } else {
                    null
                },
            onBack = onBack,
            refreshing = refreshing,
            refreshNotice = refreshNotice,
        )
        MembersToast(viewModel, Modifier.align(Alignment.BottomCenter))
    }

    inviting?.let { target ->
        InviteMemberWizardSheet(
            target = target,
            onClose = { inviting = null },
            onAcknowledged = {
                inviting = null
                viewModel.refresh()
            },
        )
    }

    actionsTarget?.let { target ->
        MemberActionsDialog(
            target = target,
            onChangeRole = {
                actionsTarget = null
                roleTarget = target
            },
            onRemove = {
                actionsTarget = null
                viewModel.requestRemoval(target.userId)
            },
            onConfirmClaim = {
                actionsTarget = null
                viewModel.confirmClaim(target.userId)
            },
            onMovedOut = {
                actionsTarget = null
                movedOutTarget = target
            },
            onDismiss = { actionsTarget = null },
        )
    }

    movedOutTarget?.let { target ->
        MovedOutDialog(
            name = target.name,
            onConfirm = {
                movedOutTarget = null
                viewModel.reportMovedOut(target.userId)
            },
            onDismiss = { movedOutTarget = null },
        )
    }

    tenantOrRoommate?.let { asked ->
        TenantOrRoommateDialog(
            asked = asked,
            onConfirm = {
                tenantOrRoommate = null
                viewModel.changeRole(asked.userId, asked.answer.role)
            },
            onDismiss = { tenantOrRoommate = null },
        )
    }

    roleTarget?.let { target ->
        ChangeMemberRoleDialog(
            target = target,
            onPick = { role ->
                roleTarget = null
                viewModel.changeRole(target.userId, role)
            },
            onDismiss = { roleTarget = null },
        )
    }

    removeTarget?.let { target ->
        HomeMemberRemovalDialog(
            target = target,
            onClose = {
                removeTarget = null
                viewModel.refresh()
            },
            onAcknowledged = {
                removeTarget = null
                viewModel.refresh()
            },
        )
    }

    ApproveMemberRequestDialog(
        target = approveTarget,
        onApprove = { requestId ->
            viewModel.approveAccessRequest(requestId)
            approveTarget = null
        },
        onDismiss = { approveTarget = null },
    )

    declineTarget?.let { (requestId, name, identity) ->
        AlertDialog(
            onDismissRequest = { declineTarget = null },
            title = { Text("Decline request") },
            text = { Text("Decline $name’s request to join as $identity?") },
            confirmButton = {
                TextButton(
                    onClick = {
                        viewModel.rejectAccessRequest(requestId)
                        declineTarget = null
                    },
                    modifier = Modifier.testTag("membersList_declineRequestConfirm"),
                ) { Text("Decline") }
            },
            dismissButton = {
                TextButton(onClick = { declineTarget = null }) { Text("Cancel") }
            },
        )
    }

    MemberActionErrorDialog(message = actionError, onDismiss = viewModel::clearActionError)
}

/**
 * Row kebab → what the viewer may do to this member. Only the entries
 * the backend would accept are rendered (see [HomeRoleAssignment]).
 */
@Composable
private fun MemberActionsDialog(
    target: MemberActionTarget,
    onChangeRole: () -> Unit,
    onRemove: () -> Unit,
    onConfirmClaim: () -> Unit,
    onMovedOut: () -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(target.name) },
        text = {
            Column(modifier = Modifier.fillMaxWidth()) {
                if (target.assignableRoles.isNotEmpty()) {
                    TextButton(
                        onClick = onChangeRole,
                        modifier = Modifier.fillMaxWidth().testTag("membersList_changeRole"),
                    ) { Text("Change role") }
                }
                if (target.canConfirmClaim) {
                    TextButton(
                        onClick = onConfirmClaim,
                        modifier = Modifier.fillMaxWidth().testTag("membersList_confirmClaimAction"),
                    ) { Text("Yes, they live here") }
                }
                if (target.canReportMovedOut) {
                    TextButton(
                        onClick = onMovedOut,
                        modifier = Modifier.fillMaxWidth().testTag("membersList_movedOutAction"),
                    ) { Text("Moved out?") }
                }
                if (target.canRemove) {
                    TextButton(
                        onClick = onRemove,
                        modifier = Modifier.fillMaxWidth().testTag("membersList_removeAction"),
                    ) { Text("Remove from home") }
                }
            }
        },
        confirmButton = {},
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel") }
        },
    )
}

/**
 * Action sheet of assignable roles. The list is already filtered to what
 * `POST /api/homes/:id/members/:userId/role` will accept for this actor
 * / target pair, so every entry is actionable.
 */
@Composable
private fun ChangeMemberRoleDialog(
    target: MemberActionTarget,
    onPick: (HomeAssignableRole) -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Change role: ${target.name}") },
        text = {
            Column(modifier = Modifier.fillMaxWidth()) {
                Text("Current role: ${MemberRole.parse(target.currentRole).label}")
                target.assignableRoles.forEach { role ->
                    TextButton(
                        onClick = { onPick(role) },
                        modifier = Modifier.fillMaxWidth().testTag("membersList_role_${role.wire}"),
                    ) { Text(role.label) }
                }
            }
        },
        confirmButton = {},
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel") }
        },
    )
}

@Composable
private fun TenantOrRoommateDialog(
    asked: MembersListEvent.ConfirmTenantOrRoommate,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(asked.answer.title) },
        text = { Text(asked.answer.body(asked.name)) },
        confirmButton = {
            TextButton(onClick = onConfirm, modifier = Modifier.testTag("membersList_answerConfirm")) { Text(asked.answer.confirm) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

@Composable
private fun ApproveMemberRequestDialog(
    target: Pair<String, String>?,
    onApprove: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    target?.let { (requestId, _) ->
        AlertDialog(
            onDismissRequest = onDismiss,
            title = { Text("Send invitation") },
            text = { Text("This will create a personal invitation for them to accept in the app.") },
            confirmButton = {
                TextButton(
                    onClick = { onApprove(requestId) },
                    modifier = Modifier.testTag("membersList_approveRequestConfirm"),
                ) { Text("Approve") }
            },
            dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
        )
    }
}

@Composable
private fun MemberActionErrorDialog(
    message: String?,
    onDismiss: () -> Unit,
) {
    message?.let {
        AlertDialog(
            onDismissRequest = onDismiss,
            title = { Text("Something went wrong") },
            text = { Text(it) },
            confirmButton = { TextButton(onClick = onDismiss) { Text("OK") } },
        )
    }
}
