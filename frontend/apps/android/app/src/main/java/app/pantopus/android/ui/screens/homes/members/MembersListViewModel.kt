@file:Suppress("PackageNaming", "TooManyFunctions", "LongMethod", "LargeClass")

package app.pantopus.android.ui.screens.homes.members

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.identity.MadeUpUsername
import app.pantopus.android.data.api.models.homes.HomeAccessDto
import app.pantopus.android.data.api.models.homes.HomeAuditEntryDto
import app.pantopus.android.data.api.models.homes.HouseholdAccessRequestDto
import app.pantopus.android.data.api.models.homes.InvitationDto
import app.pantopus.android.data.api.models.homes.MemberClaimReviewDto
import app.pantopus.android.data.api.models.homes.MovedOutAboutYouDto
import app.pantopus.android.data.api.models.homes.MovedOutReportsDto
import app.pantopus.android.data.api.models.homes.OccupantDto
import app.pantopus.android.data.api.models.homes.OccupantsResponse
import app.pantopus.android.data.api.models.homes.PendingInviteDto
import app.pantopus.android.data.api.models.homes.actionLabel
import app.pantopus.android.data.api.models.homes.actorDisplayName
import app.pantopus.android.data.api.models.homes.requestedIdentityLabel
import app.pantopus.android.data.api.models.homes.requesterDisplayName
import app.pantopus.android.data.api.models.homes.targetLabel
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.displayMessage
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.homes.HomeAdminRepository
import app.pantopus.android.data.homes.HomeMembersRepository
import app.pantopus.android.data.homes.HomeResidencyQueueClaim
import app.pantopus.android.data.store.HomeStoreKeys
import app.pantopus.android.data.store.StoreKind
import app.pantopus.android.data.store.Stored
import app.pantopus.android.ui.components.RefreshNotice
import app.pantopus.android.ui.screens.homes.HomeCopyGateFactory
import app.pantopus.android.ui.screens.homes.residencyqueue.HomeResidencyQueueFactory
import app.pantopus.android.ui.screens.shared.list_of_rows.AvatarBackground
import app.pantopus.android.ui.screens.shared.list_of_rows.AvatarBadgeSize
import app.pantopus.android.ui.screens.shared.list_of_rows.CompactButtonVariant
import app.pantopus.android.ui.screens.shared.list_of_rows.FabAction
import app.pantopus.android.ui.screens.shared.list_of_rows.FabTint
import app.pantopus.android.ui.screens.shared.list_of_rows.FabVariant
import app.pantopus.android.ui.screens.shared.list_of_rows.ListOfRowsTab
import app.pantopus.android.ui.screens.shared.list_of_rows.ListOfRowsUiState
import app.pantopus.android.ui.screens.shared.list_of_rows.RowChip
import app.pantopus.android.ui.screens.shared.list_of_rows.RowFooter
import app.pantopus.android.ui.screens.shared.list_of_rows.RowFooterAction
import app.pantopus.android.ui.screens.shared.list_of_rows.RowLeading
import app.pantopus.android.ui.screens.shared.list_of_rows.RowModel
import app.pantopus.android.ui.screens.shared.list_of_rows.RowPillTone
import app.pantopus.android.ui.screens.shared.list_of_rows.RowSection
import app.pantopus.android.ui.screens.shared.list_of_rows.RowTemplate
import app.pantopus.android.ui.screens.shared.list_of_rows.RowTrailing
import app.pantopus.android.ui.screens.shared.list_of_rows.VerticalAction
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale
import javax.inject.Inject

/** One read of the members screen: the roster is required; the rest is best-effort or for managers. */
private data class MembersReads(
    val access: HomeAccessDto?,
    val roster: Stored<OccupantsResponse>,
    val invitations: Pair<List<PendingInviteDto>, String?>,
    val requests: List<HouseholdAccessRequestDto>,
    val audit: List<HomeAuditEntryDto>,
    val residency: List<HomeResidencyQueueClaim>? = null,
)

/** Nav arg key for the home id consumed via [SavedStateHandle]. */
const val MEMBERS_LIST_HOME_ID_KEY = "homeId"

/** Optional nav arg: the tab a notification link opens (Requests). */
const val MEMBERS_LIST_TAB_KEY = "tab"

/** Requests falls back to Members once the load shows the viewer can't review them. */
private fun initialMembersTab(savedStateHandle: SavedStateHandle): String =
    savedStateHandle.get<String>(MEMBERS_LIST_TAB_KEY)?.takeIf { it == MembersTab.REQUESTS } ?: MembersTab.MEMBERS

/** Stable tab ids — exposed for the screen + tests. */
object MembersTab {
    const val MEMBERS = "members"
    const val GUESTS = "guests"
    const val PENDING = "pending"

    /** Not a tab: a link (guidance card 27's “Invite someone”) that opens Members with the invite on top. */
    const val INVITE = "invite"

    /**
     * Household-access requests raised via the claim flow's "ask a
     * verified owner" path. Only rendered for viewers who can review
     * them (`GET /api/homes/:id/me` → `is_owner` or `members.manage`).
     */
    const val REQUESTS = "requests"

    /**
     * Who did what to the household — `GET /api/homes/:id/audit-log`
     * (`backend/routes/homeIam.js:602`). Same `members.manage` gate as
     * the Requests queue.
     */
    const val AUDIT = "audit"
}

/**
 * A member row the viewer may act on, plus the roles the backend will
 * actually let them assign to that member.
 */
data class MemberActionTarget(
    val userId: String,
    val name: String,
    val currentRole: String?,
    val assignableRoles: List<HomeAssignableRole>,
    val canRemove: Boolean,
    /** "Yes, they live here": the viewer proved the address and this member's claim steps back for it. */
    val canConfirmClaim: Boolean = false,
    /** "Moved out?": the viewer proved the address and can tell Pantopus this member left (`can_report`). */
    val canReportMovedOut: Boolean = false,
)

/**
 * Surfaced to the screen so it can present sheets / confirms in
 * response to row interactions without the VM holding view state.
 */
sealed interface MembersListEvent {
    /** Requests tab: the page where somebody who asks to join is let in or not. */
    data object OpenResidencyReview : MembersListEvent

    data object OpenInvite : MembersListEvent

    data class ReviewInvitation(val invitationId: String, val action: String) : MembersListEvent

    /** A13.1 — open the Add Guest form from the Guests tab. */
    data object OpenAddGuest : MembersListEvent

    /**
     * Row kebab — the screen presents a bottom sheet with "Change role"
     * and "Remove from home" depending on what the target allows.
     */
    data class OpenMemberActions(
        val target: MemberActionTarget,
    ) : MembersListEvent

    /** "Roommate" or "Tenant" on the row of somebody invited as either. */
    data class ConfirmTenantOrRoommate(
        val userId: String,
        val name: String,
        val answer: TenantOrRoommate,
    ) : MembersListEvent

    data class ConfirmRemove(
        val userId: String,
        val name: String,
    ) : MembersListEvent

    /** Requests tab — "Invite" mints a personal invitation server-side. */
    data class ConfirmApproveRequest(
        val requestId: String,
        val name: String,
    ) : MembersListEvent

    /** Requests tab — "Decline" rejects the access request. */
    data class ConfirmDeclineRequest(
        val requestId: String,
        val name: String,
        val identity: String,
    ) : MembersListEvent

    /** A member's (or requester's) row — their profile. */
    data class OpenProfile(
        val userId: String,
    ) : MembersListEvent
}

/**
 * Drives the T6.3a / P9 Members per-home roster. Reads
 * `GET /api/homes/:id/occupants` and the current-session sender list,
 * buckets client-side into Members / Guests / Pending tabs,
 * and projects rows via the shared `ListOfRows` archetype.
 *
 * Invitation row actions open a freshly prepared sender command.
 * Withdrawal never uses membership removal or hides an unconfirmed row.
 */
@HiltViewModel
class MembersListViewModel
    @Inject
    constructor(
        private val repo: HomeMembersRepository,
        private val adminRepo: HomeAdminRepository,
        private val auth: AuthRepository,
        private val sender: HomeInvitationSenderFactory,
        private val residency: HomeResidencyQueueFactory,
        gates: HomeCopyGateFactory,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        val homeId: String = savedStateHandle[MEMBERS_LIST_HOME_ID_KEY] ?: ""

        /** Founder decision 3: who may see this screen from the store's copy, and what leaves with the screen. */
        private val gate =
            gates.create(
                homeId,
                listOf(
                    HomeStoreKeys.me(homeId),
                    HomeStoreKeys.occupants(homeId),
                    HomeStoreKeys.accessRequests(homeId),
                    HomeStoreKeys.auditLog(homeId),
                ),
            )

        /** Pull to refresh is reading while the rows stay (Instant Screens): the pull indicator only. */
        private val _refreshing = MutableStateFlow(false)
        val refreshing: StateFlow<Boolean> = _refreshing.asStateFlow()

        /** The quiet "Couldn't refresh. Showing 3:42 PM." line when a read fails on a copy past its max shown age. */
        private val _refreshNotice = MutableStateFlow<RefreshNotice?>(null)
        val refreshNotice: StateFlow<RefreshNotice?> = _refreshNotice.asStateFlow()

        /** False while the rows come from a stored copy: invitations are never stored, so Pending waits for the read. */
        private var invitationsKnown = false

        private val _state = MutableStateFlow<ListOfRowsUiState>(ListOfRowsUiState.Loading)
        val state: StateFlow<ListOfRowsUiState> = _state.asStateFlow()

        private val _selectedTab = MutableStateFlow(initialMembersTab(savedStateHandle))
        val selectedTab: StateFlow<String> = _selectedTab.asStateFlow()

        private var occupants: List<OccupantDto> = emptyList()
        private var pendingInvites: List<PendingInviteDto> = emptyList()
        private var invitationReadError: String? = null
        private var accessRequests: List<HouseholdAccessRequestDto> = emptyList()

        /** People who added this address and said they live here. Null when that list couldn't be read, or not yet. */
        private var residencyClaims: List<HomeResidencyQueueClaim>? = null
        private var auditEntries: List<HomeAuditEntryDto> = emptyList()
        private var access: HomeAccessDto? = null
        private var rosterConfirmed = false
        private var loadedOnce = false
        private var readGeneration = 0L
        private var active = true
        private var loadInFlight = false
        private var readError: String? = null

        /** The latest member-list answer was a 403: no invite or add-guest FAB (removal recovery stays in the header). */
        private var memberListRefused = false
        private var busyRequestId: String? = null

        /** "This person moved out": the members the viewer reported or could; the report about them is [movedOutAboutYou]. */
        private var movedOut: MovedOutReportsDto? = null

        /** An open report that the viewer moved out. They keep their access while Pantopus looks into it. */
        private val _movedOutAboutYou = MutableStateFlow<MovedOutAboutYouDto?>(null)
        val movedOutAboutYou: StateFlow<MovedOutAboutYouDto?> = _movedOutAboutYou.asStateFlow()

        /** True while the viewer's "I still live here" is being saved. */
        private val _answeringMovedOut = MutableStateFlow(false)
        val answeringMovedOut: StateFlow<Boolean> = _answeringMovedOut.asStateFlow()

        /** A short confirmation ("Thanks. Pantopus will look into it and tell you."). */
        private val _toast = MutableStateFlow<String?>(null)
        val toast: StateFlow<String?> = _toast.asStateFlow()

        private val _tabs = MutableStateFlow(makeTabs())
        val tabs: StateFlow<List<ListOfRowsTab>> = _tabs.asStateFlow()

        private val _pendingEvent =
            MutableStateFlow<MembersListEvent?>(
                MembersListEvent.OpenInvite.takeIf { savedStateHandle.get<String>(MEMBERS_LIST_TAB_KEY) == MembersTab.INVITE },
            )
        val pendingEvent: StateFlow<MembersListEvent?> = _pendingEvent.asStateFlow()

        /** Non-null when the last mutation failed (403 rank, network, …). */
        private val _actionError = MutableStateFlow<String?>(null)
        val actionError: StateFlow<String?> = _actionError.asStateFlow()

        /**
         * Whether the viewer may manage the roster (role changes, remove,
         * and the Requests review queue). Mirrors the backend's
         * `canReviewHouseholdAccessRequests` (`backend/routes/home.js:219`).
         */
        val canManageMembers: Boolean
            get() = access?.canManageMembers == true

        /** Session user id — keeps the always-allowed self-leave available. */
        private val currentUserId: String?
            get() = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id

        /** 52dp home-green secondary-create FAB. Contextual on Guests:
         *  issue a guest pass; otherwise invite a household member. The
         *  Requests tab is a review queue — no create affordance, and a
         *  viewer refused the member list can't invite or add a guest, and
         *  neither can one who reads it but may not manage it. While their
         *  rights can't be read it stays, to finish an invitation begun before. */
        val fab: FabAction?
            get() {
                val tab = _selectedTab.value
                if (memberListRefused || tab == MembersTab.REQUESTS || tab == MembersTab.AUDIT) return null
                if (access?.canManageMembers == false) return null
                return FabAction(
                    icon = PantopusIcon.UserPlus,
                    contentDescription = if (tab == MembersTab.GUESTS) "Add guest" else "Invite member",
                    variant = FabVariant.SecondaryCreate,
                    tint = FabTint.Home,
                    onClick = if (tab == MembersTab.GUESTS) ::requestAddGuest else ::requestInvite,
                )
            }

        /**
         * Screen entry and every return (Instant Screens): owners and household roles see the stored roster at once,
         * and the store answers a fresh copy without a request or revalidates an older one quietly.
         */
        fun load() {
            active = true
            if (loadInFlight) return
            if (!loadedOnce && gate.showsCopy) showStoredCopy()
            reload(force = false)
        }

        /** Pull-to-refresh / retry: read now. */
        fun refresh() {
            _refreshing.value = loadedOnce
            reload(force = true)
        }

        fun suspendContent() {
            active = false
            readGeneration += 1
            loadInFlight = false
            pendingInvites = emptyList()
            residencyClaims = null
            invitationsKnown = false
            showMovedOut(null)
            if (!gate.showsCopy) retireSnapshot() else applyState()
            gate.leave()
        }

        override fun onCleared() {
            gate.leave()
        }

        /** Recovery has its own protected original; retire the current list before presenting it. */
        fun retireForRemovalRecovery() {
            readGeneration++
            loadInFlight = false
            retireSnapshot()
        }

        /** Backend doesn't paginate /occupants. */
        fun loadMoreIfNeeded() = Unit

        /** Tab switch — re-segment over cached state. */
        fun selectTab(id: String) {
            if (_selectedTab.value == id) return
            _selectedTab.value = id
            applyState()
        }

        /** Screen calls this after dispatching a pending event. */
        fun acknowledgeEvent() {
            _pendingEvent.value = null
        }

        /** Screen calls this after showing [actionError]. */
        fun clearActionError() {
            _actionError.value = null
        }

        /** Fired by the FAB / empty-state CTA. */
        fun requestInvite() {
            _pendingEvent.value = MembersListEvent.OpenInvite
        }

        /** Fired by the Guests-tab FAB / empty-state CTA. */
        fun requestAddGuest() {
            _pendingEvent.value = MembersListEvent.OpenAddGuest
        }

        /**
         * Fold a freshly-created invite into the Pending bucket so the
         * user sees the new row without waiting for a refetch.
         */
        fun handleInvited(invitation: InvitationDto) {
            val invite =
                PendingInviteDto(
                    id = invitation.id,
                    userId = invitation.inviteeUserId,
                    role = invitation.proposedRole,
                    email = invitation.inviteeEmail,
                    name = invitation.inviteeEmail ?: "Invited user",
                    invitedBy = null,
                    createdAt = invitation.createdAt,
                )
            pendingInvites = listOf(invite) + pendingInvites
            applyState()
        }

        /** Open a current protected review; never optimistically remove or dispatch a legacy DELETE. */
        fun requestRemoval(userId: String) {
            val occupant = occupants.singleOrNull { it.userId == userId } ?: return
            val target = actionTarget(occupant, displayName(occupant))
            if (!target.canRemove) return
            _pendingEvent.value = MembersListEvent.ConfirmRemove(target.userId, target.name)
        }

        /**
         * `POST /api/homes/:id/members/:userId/confirm-claim` — "Yes, they live
         * here" (`backend/routes/homeIam.js:314`). The roster refetches so the
         * row shows the confirmation; the server's message shows on failure.
         */
        fun confirmClaim(userId: String) {
            val occupant = occupants.singleOrNull { it.userId == userId } ?: return
            if (!actionTarget(occupant, displayName(occupant)).canConfirmClaim) return
            _actionError.value = null
            viewModelScope.launch {
                when (val result = adminRepo.confirmClaimMember(homeId, userId)) {
                    is NetworkResult.Success -> fetch()
                    is NetworkResult.Failure ->
                        _actionError.value = result.error.displayMessage("Could not confirm this member")
                }
            }
        }

        /**
         * `POST /api/homes/:id/moved-out-reports` — tells Pantopus that a member moved out
         * (`backend/routes/homeOwnership.js:1770`). Nobody's access changes: the person is asked, and Pantopus decides.
         */
        fun reportMovedOut(userId: String) {
            if (movedOut?.canReport?.contains(userId) != true) return
            _actionError.value = null
            viewModelScope.launch {
                when (val result = adminRepo.reportMovedOut(homeId, userId)) {
                    is NetworkResult.Success -> {
                        _toast.value = "Thanks. Pantopus will look into it and tell you."
                        readMovedOut(readGeneration)
                    }
                    is NetworkResult.Failure ->
                        _actionError.value = result.error.displayMessage("That wasn’t sent. Please try again.")
                }
            }
        }

        /** "I still live here": the viewer answers the report about them. Pantopus reads it with the report. */
        fun answerStillHere() {
            val report = _movedOutAboutYou.value ?: return
            if (report.answered || _answeringMovedOut.value) return
            _answeringMovedOut.value = true
            _actionError.value = null
            viewModelScope.launch {
                when (val result = adminRepo.answerMovedOutReport(homeId, report.id)) {
                    is NetworkResult.Success -> {
                        _toast.value = "Thanks. Pantopus will see that you still live here."
                        readMovedOut(readGeneration)
                    }
                    is NetworkResult.Failure ->
                        _actionError.value = result.error.displayMessage("Your answer wasn’t saved. Please try again.")
                }
                _answeringMovedOut.value = false
            }
        }

        /** Leaving is the member removing themselves; it has its own screen. */
        fun isSelf(userId: String): Boolean = userId == currentUserId

        /** "I moved out": the viewer leaves the Home, the same as "Remove from home" on their row. */
        fun leaveHome() {
            currentUserId?.let(::requestRemoval)
        }

        /** Screen calls this after showing [toast]. */
        fun clearToast() {
            _toast.value = null
        }

        private fun showMovedOut(reports: MovedOutReportsDto?) {
            movedOut = reports
            _movedOutAboutYou.value = reports?.aboutYou
        }

        /** Best-effort: without an answer the screen shows neither the notice nor "Moved out?". */
        private suspend fun readMovedOut(generation: Long) {
            val reports = (adminRepo.movedOutReports(homeId) as? NetworkResult.Success)?.data ?: return
            if (!active || generation != readGeneration || !loadedOnce) return
            showMovedOut(reports)
            applyState()
        }

        /** Review an explicit withdrawal; current server authority is checked before submission. */
        fun cancelInvite(inviteId: String) = reviewInvitation(inviteId, "withdraw")

        /** Resend is a new reviewed command, not a second invitation creation. */
        fun resendInvite(inviteId: String) = reviewInvitation(inviteId, "resend")

        private fun reviewInvitation(
            inviteId: String,
            action: String,
        ) {
            if (!canManageMembers || pendingInvites.none { it.id == inviteId }) return
            _pendingEvent.value = MembersListEvent.ReviewInvitation(inviteId, action)
        }

        /**
         * `POST /api/homes/:id/members/:userId/role` — route
         * `backend/routes/homeIam.js:212`. Awaited (not optimistic): the
         * backend enforces rank + owner-promotion rules, so we refetch on
         * success and surface the server's message on failure.
         */
        fun changeRole(
            userId: String,
            role: HomeAssignableRole,
        ) {
            _actionError.value = null
            viewModelScope.launch {
                when (val result = adminRepo.changeMemberRole(homeId, userId, role.wire)) {
                    is NetworkResult.Success -> fetch()
                    is NetworkResult.Failure ->
                        _actionError.value = result.error.displayMessage("Failed to update role")
                }
            }
        }

        /**
         * `POST …/household-access-requests/:requestId/approve` — route
         * `backend/routes/home.js:2714`. Mints a personal invitation for
         * the requester; the roster refetches so the row leaves the queue
         * and reappears under Pending.
         */
        fun approveAccessRequest(requestId: String) {
            if (busyRequestId != null) return
            busyRequestId = requestId
            _actionError.value = null
            viewModelScope.launch {
                when (val result = adminRepo.approveHouseholdAccessRequest(homeId, requestId)) {
                    is NetworkResult.Success -> fetch()
                    is NetworkResult.Failure ->
                        _actionError.value = result.error.displayMessage("Could not approve request")
                }
                busyRequestId = null
            }
        }

        /**
         * `POST …/household-access-requests/:requestId/reject` — route
         * `backend/routes/home.js:2831`.
         */
        fun rejectAccessRequest(requestId: String) {
            if (busyRequestId != null) return
            busyRequestId = requestId
            _actionError.value = null
            viewModelScope.launch {
                when (val result = adminRepo.rejectHouseholdAccessRequest(homeId, requestId)) {
                    is NetworkResult.Success -> fetch()
                    is NetworkResult.Failure ->
                        _actionError.value = result.error.displayMessage("Could not decline request")
                }
                busyRequestId = null
            }
        }

        private fun reload(force: Boolean) {
            val generation = ++readGeneration
            if (!loadedOnce) retireSnapshot()
            loadInFlight = true
            viewModelScope.launch { fetch(generation, force) }
        }

        /** The stored roster, access and manager queues; invitations stay unknown until the read. */
        private fun showStoredCopy() {
            val roster = repo.storedOccupants(homeId) ?: return
            val stored = adminRepo.storedMyAccess(homeId)
            val canManage = stored?.canManageMembers == true
            access = stored
            occupants = roster.occupants.filter { it.isActive }
            pendingInvites = emptyList()
            invitationReadError = null
            invitationsKnown = false
            residencyClaims = null
            accessRequests = if (canManage) adminRepo.storedHouseholdAccessRequests(homeId)?.requests.orEmpty() else emptyList()
            auditEntries = if (canManage) adminRepo.storedAuditLog(homeId)?.entries.orEmpty() else emptyList()
            readError = null
            rosterConfirmed = true
            loadedOnce = true
            applyState()
        }

        private fun retireSnapshot() {
            _pendingEvent.value = null
            _actionError.value = null
            rosterConfirmed = false
            access = null
            occupants = emptyList()
            pendingInvites = emptyList()
            invitationReadError = null
            accessRequests = emptyList()
            residencyClaims = null
            auditEntries = emptyList()
            readError = null
            loadedOnce = false
            invitationsKnown = false
            showMovedOut(null)
            applyState()
        }

        /**
         * Every endpoint contributes to one current-session snapshot, published only by the latest read. The roster
         * and the viewer's access are read side by side, then the manager's queues side by side (invitations stay a
         * direct read). [force] reads now; otherwise the store answers fresh copies (owners and household roles).
         * Whatever is on screen stays until the new snapshot replaces it.
         */
        private suspend fun fetch(
            generation: Long = ++readGeneration,
            force: Boolean = true,
        ) = coroutineScope {
            if (!active || generation != readGeneration) return@coroutineScope
            loadInFlight = true
            val session = sender.session(this)
            try {
                session.requireCurrent()
                val reads = readAll(force, generation)
                session.requireCurrent()
                if (!active || generation != readGeneration) return@coroutineScope
                _refreshing.value = false
                publish(reads)
                // Shown after the roster, so it never holds the members back. Nobody can report an owner, and an owner
                // removes a member instead.
                if (loadedOnce && reads.access?.isOwner != true) readMovedOut(generation)
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                if (generation == readGeneration) publishReadFailure("Current members could not be loaded. Retry to refresh this Home.")
            } finally {
                if (generation == readGeneration) {
                    loadInFlight = false
                    _refreshing.value = false
                }
                coroutineContext.cancelChildren()
            }
        }

        private suspend fun readAll(
            force: Boolean,
            generation: Long,
        ): MembersReads {
            val refusal = gate.checkForRead(force) { if (generation == readGeneration) retireSnapshot() }
            if (refusal != null) {
                return MembersReads(null, Stored(failure = refusal), emptyList<PendingInviteDto>() to null, emptyList(), emptyList())
            }
            if (generation != readGeneration) {
                return MembersReads(null, Stored(), emptyList<PendingInviteDto>() to null, emptyList(), emptyList())
            }
            return coroutineScope {
                val readNow = force || !gate.showsCopy
                val meRead = async { adminRepo.myAccessStored(homeId, readNow) }
                val rosterRead = async { repo.listOccupantsStored(homeId, readNow) }
                val me = meRead.await().data
                val roster = rosterRead.await()
                val canManage = me?.canManageMembers == true
                val invitations = async { fetchSenderInvitations(canManage) }
                val requests =
                    async {
                        if (canManage) adminRepo.householdAccessRequestsStored(homeId, readNow).data?.requests.orEmpty() else emptyList()
                    }
                val audit = async { if (canManage) adminRepo.auditLogStored(homeId, readNow).data?.entries.orEmpty() else emptyList() }
                val waiting = async { if (canManage) fetchResidencyClaims() else emptyList() }
                val rows = if (!gate.showsCopy && roster.failure != null) Stored<OccupantsResponse>(failure = roster.failure) else roster
                MembersReads(me, rows, invitations.await(), requests.await(), audit.await(), waiting.await())
            }
        }

        private fun publish(reads: MembersReads) {
            val roster = reads.roster.data
            if (roster == null) {
                // Nothing to show, or the server refused this viewer (the store dropped the copy).
                val error = reads.roster.failure ?: NetworkError.NotFound
                publishReadFailure(error.displayMessage("Couldn't load the list."), refused = error is NetworkError.Forbidden)
                return
            }
            val canManage = reads.access?.canManageMembers == true
            val confirmedManage = canManage && reads.invitations.second == null
            access = reads.access.takeUnless { canManage && !confirmedManage }
            occupants = roster.occupants.filter { it.isActive }
            pendingInvites = reads.invitations.first
            invitationReadError = reads.invitations.second
            invitationsKnown = true
            residencyClaims = if (confirmedManage) reads.residency else null
            accessRequests = if (confirmedManage) reads.requests else emptyList()
            auditEntries = if (confirmedManage) reads.audit else emptyList()
            readError = null
            memberListRefused = false
            rosterConfirmed = true
            loadedOnce = true
            if (_selectedTab.value in setOf(MembersTab.REQUESTS, MembersTab.AUDIT) && !confirmedManage) {
                _selectedTab.value = MembersTab.MEMBERS
            }
            if (_selectedTab.value == MembersTab.PENDING && access?.canManageMembers == false) {
                _selectedTab.value = MembersTab.MEMBERS
            }
            applyState()
            _refreshNotice.value =
                RefreshNotice(reads.roster.fetchedAt, ::refresh).takeIf { reads.roster.showsRefreshFailure(StoreKind.HOMES) }
        }

        private fun publishReadFailure(
            message: String,
            refused: Boolean = false,
        ) {
            memberListRefused = refused
            rosterConfirmed = false
            access = null
            occupants = emptyList()
            pendingInvites = emptyList()
            invitationReadError = message
            accessRequests = emptyList()
            residencyClaims = null
            auditEntries = emptyList()
            readError = message
            loadedOnce = false
            showMovedOut(null)
            applyState()
        }

        private suspend fun fetchResidencyClaims(): List<HomeResidencyQueueClaim>? =
            try {
                residency.waiting(homeId)
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                null
            }

        private suspend fun fetchSenderInvitations(canManage: Boolean): Pair<List<PendingInviteDto>, String?> {
            if (!canManage) {
                val message = "Current invitation management is unavailable. Recover a saved action from Invite member."
                return emptyList<PendingInviteDto>() to message
            }
            return try {
                sender.list(homeId) to null
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                emptyList<PendingInviteDto>() to "Current invitations could not be loaded. Retry to manage invitations."
            }
        }

        // ─── Buckets ──────────────────────────────────────────────

        private fun membersBucket(): List<OccupantDto> = occupants.filter { MemberRole.parse(it.role) !in MemberRole.guestRoles }

        private fun guestsBucket(): List<OccupantDto> = occupants.filter { MemberRole.parse(it.role) in MemberRole.guestRoles }

        private fun makeTabs(): List<ListOfRowsTab> =
            buildList {
                add(ListOfRowsTab(id = MembersTab.MEMBERS, label = "Members", count = membersBucket().size.takeIf { rosterConfirmed }))
                add(ListOfRowsTab(id = MembersTab.GUESTS, label = "Guests", count = guestsBucket().size.takeIf { rosterConfirmed }))
                // Invitations on their way are for whoever may send them; the tab stays while the rights aren't known.
                if (access?.canManageMembers != false) {
                    add(
                        ListOfRowsTab(
                            id = MembersTab.PENDING,
                            label = "Pending",
                            count = pendingInvites.size.takeIf { rosterConfirmed && invitationsKnown && invitationReadError == null },
                        ),
                    )
                }
                if (canManageMembers) {
                    add(
                        ListOfRowsTab(
                            id = MembersTab.REQUESTS,
                            label = "Requests",
                            count = residencyClaims?.let { it.size + accessRequests.size },
                        ),
                    )
                    add(
                        ListOfRowsTab(
                            id = MembersTab.AUDIT,
                            label = "Audit Log",
                            count = auditEntries.size,
                        ),
                    )
                }
            }

        // ─── State projection ─────────────────────────────────────

        private fun applyState() {
            if (!rosterConfirmed && readError == null) {
                _tabs.value = makeTabs()
                _state.value = ListOfRowsUiState.Loading
                return
            }
            if (readError != null) {
                _tabs.value = makeTabs()
                _state.value = ListOfRowsUiState.Error(checkNotNull(readError))
                return
            }
            if (_selectedTab.value == MembersTab.PENDING && (!invitationsKnown || invitationReadError != null)) {
                _tabs.value = makeTabs()
                // Invitations are never stored: Pending waits for the read while the other tabs show the copy.
                _state.value =
                    if (invitationsKnown) ListOfRowsUiState.Error(checkNotNull(invitationReadError)) else ListOfRowsUiState.Loading
                return
            }

            _tabs.value = makeTabs()
            val now = Instant.now()
            val zone = ZoneId.systemDefault()
            val rows: List<RowModel> =
                when (_selectedTab.value) {
                    MembersTab.GUESTS -> guestsBucket().map { rowForOccupant(it, now, zone) }
                    MembersTab.PENDING -> pendingInvites.map { rowForPending(it, now, zone) }
                    MembersTab.REQUESTS ->
                        residencyClaims.orEmpty().map { rowForResidency(it, now, zone) } +
                            accessRequests.map { rowForRequest(it, now, zone) }
                    MembersTab.AUDIT -> auditEntries.map { rowForAudit(it, now, zone) }
                    else -> membersBucket().map { rowForOccupant(it, now, zone) }
                }
            if (rows.isEmpty()) {
                _state.value = requestsWithoutAnswer() ?: emptyState(_selectedTab.value)
                return
            }
            val section = RowSection(id = _selectedTab.value, rows = rows)
            _state.value = ListOfRowsUiState.Loaded(sections = listOf(section), hasMore = false)
        }

        /** Who asks to join is never stored: the tab waits for the read, and says so when there was no answer. */
        private fun requestsWithoutAnswer(): ListOfRowsUiState? =
            when {
                _selectedTab.value != MembersTab.REQUESTS || residencyClaims != null -> null
                !invitationsKnown -> ListOfRowsUiState.Loading
                else -> ListOfRowsUiState.Error("Couldn't load who is asking to join. Try again.")
            }

        private fun emptyState(tab: String): ListOfRowsUiState.Empty =
            when (tab) {
                MembersTab.GUESTS ->
                    ListOfRowsUiState.Empty(
                        icon = PantopusIcon.Users,
                        headline = "No active guests",
                        subcopy = "Add someone short-term — a sitter, visitor, or contractor — to share access while they're around.",
                        ctaTitle = "Add a guest",
                        onCta = ::requestAddGuest,
                    )
                MembersTab.PENDING ->
                    ListOfRowsUiState.Empty(
                        icon = PantopusIcon.Mailbox,
                        headline = "No pending invites",
                        subcopy = "Invitations you send to housemates appear here until they accept.",
                        ctaTitle = "Send an invite",
                        onCta = ::requestInvite,
                    )
                // Review queue — no CTA, there is nothing to create here.
                // Copy mirrors RN's empty state.
                MembersTab.REQUESTS ->
                    ListOfRowsUiState.Empty(
                        icon = PantopusIcon.Mailbox,
                        headline = "No pending requests",
                        subcopy = "When someone adds this address and asks to join, their request appears here.",
                    )
                // Read-only history — no CTA. Copy mirrors RN's empty
                // state (`src/app/homes/[id]/members/index.tsx:385`).
                MembersTab.AUDIT ->
                    ListOfRowsUiState.Empty(
                        icon = PantopusIcon.FileText,
                        headline = "No audit log entries",
                        subcopy =
                            "Role changes, removals, guest passes, and ownership actions on this home show up here.",
                    )
                else ->
                    ListOfRowsUiState.Empty(
                        icon = PantopusIcon.Users,
                        headline = "No members yet",
                        subcopy = "Invite a housemate to share tasks, bills, calendar, and access codes for this home.",
                        ctaTitle = "Invite someone",
                        onCta = ::requestInvite,
                    )
            }

        // ─── Permission projection ────────────────────────────────

        /**
         * What the viewer may do to this member, derived from the same
         * rank rules the backend enforces so we never offer a doomed
         * action.
         *
         *  - role change: `members.manage` + `assertCanMutateTarget`
         *    (`backend/routes/homeIam.js:218`, `:224`)
         *  - remove: self-leave is always allowed
         *    (`backend/routes/homeIam.js:517`); otherwise
         *    `members.manage` + rank, and the owner can never be removed
         *    (`:559`).
         */
        internal fun actionTarget(
            occ: OccupantDto,
            name: String,
        ): MemberActionTarget {
            val me = currentUserId
            val isSelf = me != null && occ.userId == me
            val actorIsOwner = access?.isOwner == true
            val assignable =
                if (canManageMembers) {
                    HomeRoleAssignment.assignableRoles(
                        actorRole = access?.roleBase,
                        actorIsOwner = actorIsOwner,
                        targetRole = occ.role,
                        isSelf = isSelf,
                    )
                } else {
                    emptyList()
                }
            val targetIsOwner = occ.role?.lowercase() == "owner"
            // Someone who proved the address decides about a claim (`claim_review`), without managing members.
            val claimReview = if (isSelf) null else occ.claimReview
            val canRemove =
                if (isSelf) {
                    true
                } else {
                    (
                        canManageMembers &&
                            !targetIsOwner &&
                            HomeRoleAssignment.canMutate(
                                actorRole = if (actorIsOwner) "owner" else access?.roleBase,
                                targetRole = occ.role,
                            )
                    ) || (claimReview?.canRemove == true && !targetIsOwner)
                }
            return MemberActionTarget(
                userId = occ.userId,
                name = name,
                currentRole = occ.role,
                assignableRoles = assignable,
                canRemove = canRemove,
                canConfirmClaim = claimReview?.canConfirm == true,
                canReportMovedOut = !isSelf && movedOut?.canReport?.contains(occ.userId) == true,
            )
        }

        // ─── Row mapping ──────────────────────────────────────────

        internal fun rowForOccupant(
            occ: OccupantDto,
            now: Instant,
            zone: ZoneId,
        ): RowModel {
            val role = MemberRole.parse(occ.role)
            val palette = role.palette
            val name = displayName(occ)
            val target = actionTarget(occ, name)
            val hasActions =
                target.assignableRoles.isNotEmpty() || target.canRemove || target.canConfirmClaim || target.canReportMovedOut
            val reported = movedOut?.reported?.contains(occ.userId) == true
            val asked = canManageMembers && occ.roleQuestion == "tenant_or_roommate"
            val note =
                listOfNotNull(claimNote(occ.claimReview), TenantOrRoommate.QUESTION.takeIf { asked }, MOVED_OUT_NOTE.takeIf { reported })
                    .joinToString(" ")
                    .ifEmpty { null }
            val joined =
                note ?: relativeText(
                    occ.joinedAt ?: occ.startAt ?: occ.createdAt,
                    now = now,
                    zone = zone,
                )?.let { "Joined $it" }
            return RowModel(
                id = occ.userId,
                title = name,
                subtitle = role.label,
                template = RowTemplate.AvatarKebab,
                leading =
                    RowLeading.AvatarWithBadge(
                        name = name,
                        imageUrl = occ.avatarUrl,
                        background = AvatarBackground.Gradient(MemberAvatarTone.toneFor(occ.userId).gradient),
                        size = AvatarBadgeSize.Medium,
                        verified = occ.hasAddressVerification,
                    ),
                trailing = if (hasActions) RowTrailing.Kebab else RowTrailing.None,
                onTap = { _pendingEvent.value = MembersListEvent.OpenProfile(occ.userId) },
                onSecondary =
                    if (hasActions) {
                        { _pendingEvent.value = MembersListEvent.OpenMemberActions(target) }
                    } else {
                        null
                    },
                footer = if (asked) tenantOrRoommateFooter(occ.userId, name) else null,
                body = joined,
                // A note says what the claim opens and what to do: always whole.
                bodyMaxLines = if (note != null) Int.MAX_VALUE else 2,
                subtitleIcon = role.icon,
                bodyIcon = if (note != null) PantopusIcon.ShieldAlert else joined?.let { PantopusIcon.Clock },
                inlineChip =
                    RowChip(
                        text = role.label,
                        icon = role.icon,
                        tint =
                            RowChip.Tint.Custom(
                                background = palette.background,
                                foreground = palette.foreground,
                            ),
                    ),
            )
        }

        private fun tenantOrRoommateFooter(
            userId: String,
            name: String,
        ) = RowFooter(
            actions =
                TenantOrRoommate.entries.map { answer ->
                    RowFooterAction(
                        title = answer.title,
                        variant = CompactButtonVariant.Ghost,
                        onClick = { _pendingEvent.value = MembersListEvent.ConfirmTenantOrRoommate(userId, name, answer) },
                    )
                },
        )

        /** The line a viewer who proved the address sees on a claim member's row (same copy as web and iOS). */
        internal fun claimNote(review: MemberClaimReviewDto?): String? =
            when {
                review == null -> null
                review.reason == "unanswered" ->
                    "Proved the address by mail, and nobody at home answered. They see only the overview and " +
                        "tasks until you confirm they live here."
                review.setAside ->
                    "Joined this home before you verified your address. They see only the overview and " +
                        "tasks until you confirm they live here."
                else -> "Claimed this home. A verified resident confirmed they live here."
            }

        internal fun rowForPending(
            invite: PendingInviteDto,
            now: Instant,
            zone: ZoneId,
        ): RowModel {
            val role = MemberRole.parse(invite.role)
            val name = invite.name
            val inviteId = invite.id
            val expired = invite.expiresAt?.let { runCatching { !Instant.parse(it).isAfter(now) }.getOrDefault(false) } == true
            val invitedText =
                if (expired) {
                    "Invitation expired — withdrawal available"
                } else {
                    "Invited " + (relativeText(invite.createdAt, now = now, zone = zone) ?: "recently")
                }
            return RowModel(
                id = invite.id,
                title = name,
                titleMaxLines = Int.MAX_VALUE,
                subtitle = role.label,
                template = RowTemplate.StatusChip,
                leading =
                    RowLeading.AvatarWithBadge(
                        name = name,
                        imageUrl = null,
                        background = AvatarBackground.Gradient(MemberAvatarTone.toneFor(invite.id).gradient),
                        size = AvatarBadgeSize.Medium,
                        verified = false,
                    ),
                footer =
                    if (!canManageMembers) {
                        null
                    } else {
                        RowFooter(
                            actions =
                                listOf(
                                    RowFooterAction(
                                        title = "Resend",
                                        variant = CompactButtonVariant.Primary,
                                        onClick = { resendInvite(inviteId) },
                                    ),
                                    RowFooterAction(
                                        title = "Withdraw",
                                        variant = CompactButtonVariant.Ghost,
                                        onClick = { cancelInvite(inviteId) },
                                    ),
                                ),
                        )
                    },
                body = invitedText,
                subtitleIcon = role.icon,
                bodyIcon = PantopusIcon.Mailbox,
            )
        }

        /** Somebody who added this address and said they live here. "Review" opens the page where a request is let in or not. */
        internal fun rowForResidency(
            claim: HomeResidencyQueueClaim,
            now: Instant,
            zone: ZoneId,
        ): RowModel =
            RowModel(
                id = claim.id,
                title = claim.applicantLabel,
                titleMaxLines = Int.MAX_VALUE,
                subtitle = claim.joinsAs?.let { "Wants to join as $it" } ?: "Wants to join",
                template = RowTemplate.StatusChip,
                leading =
                    RowLeading.AvatarWithBadge(
                        name = claim.applicantLabel,
                        imageUrl = null,
                        background = AvatarBackground.Gradient(MemberAvatarTone.toneFor(claim.userId).gradient),
                        size = AvatarBadgeSize.Medium,
                        verified = false,
                    ),
                trailing =
                    RowTrailing.PillButton(
                        label = "Review",
                        tone = RowPillTone.Primary,
                        onClick = { _pendingEvent.value = MembersListEvent.OpenResidencyReview },
                    ),
                onTap = { _pendingEvent.value = MembersListEvent.OpenProfile(claim.userId) },
                body = "Requested " + (relativeText(claim.createdAt, now = now, zone = zone) ?: "recently"),
                subtitleIcon = PantopusIcon.UserPlus,
                bodyIcon = PantopusIcon.Clock,
            )

        /**
         * Requests-tab row — Invite / Decline stacked at the trailing
         * edge, same vocabulary as the Pending tab's Resend / Cancel pair.
         */
        internal fun rowForRequest(
            request: HouseholdAccessRequestDto,
            now: Instant,
            zone: ZoneId,
        ): RowModel {
            val name = request.requesterDisplayName()
            val identity = request.requestedIdentityLabel()
            val requestId = request.id
            val requested =
                "Requested " + (relativeText(request.createdAt, now = now, zone = zone) ?: "recently")
            return RowModel(
                id = request.id,
                title = name,
                // The owner decides who joins the household, so the requester's
                // whole name shows, as on the Pending tab.
                titleMaxLines = Int.MAX_VALUE,
                subtitle = "Wants to join as $identity",
                template = RowTemplate.StatusChip,
                leading =
                    RowLeading.AvatarWithBadge(
                        name = name,
                        imageUrl = request.requester?.profilePictureUrl,
                        background =
                            AvatarBackground.Gradient(
                                MemberAvatarTone.toneFor(request.requesterUserId).gradient,
                            ),
                        size = AvatarBadgeSize.Medium,
                        verified = false,
                    ),
                trailing =
                    RowTrailing.VerticalActions(
                        primary =
                            VerticalAction(
                                label = "Invite",
                                variant = CompactButtonVariant.Primary,
                                onClick = {
                                    _pendingEvent.value =
                                        MembersListEvent.ConfirmApproveRequest(requestId, name)
                                },
                            ),
                        secondary =
                            VerticalAction(
                                label = "Decline",
                                variant = CompactButtonVariant.Destructive,
                                onClick = {
                                    _pendingEvent.value =
                                        MembersListEvent.ConfirmDeclineRequest(requestId, name, identity)
                                },
                            ),
                    ),
                // The requester's profile, to see who is asking before deciding.
                onTap = { _pendingEvent.value = MembersListEvent.OpenProfile(request.requesterUserId) },
                body = requested,
                subtitleIcon = PantopusIcon.UserPlus,
                bodyIcon = PantopusIcon.Clock,
                inlineChip =
                    RowChip(
                        text = identity,
                        icon = PantopusIcon.Home,
                        tint =
                            RowChip.Tint.Custom(
                                background = PantopusColors.homeBg,
                                foreground = PantopusColors.home,
                            ),
                    ),
            )
        }

        /**
         * Audit-log row — action verb as the title, `actor → target` as
         * the subtitle, and the timestamp as the trailing meta.
         * Read-only: no tap target, no trailing control. Mirrors RN's
         * audit card (`src/app/homes/[id]/members/index.tsx:387-399`).
         */
        internal fun rowForAudit(
            entry: HomeAuditEntryDto,
            now: Instant,
            zone: ZoneId,
        ): RowModel {
            val actor = entry.actorDisplayName()
            val target = entry.targetLabel()
            return RowModel(
                id = entry.id,
                title = entry.actionLabel(),
                subtitle = if (target != null) "$actor → $target" else actor,
                template = RowTemplate.StatusChip,
                leading =
                    RowLeading.TypeIcon(
                        icon = PantopusIcon.FileText,
                        background = PantopusColors.homeBg,
                        foreground = PantopusColors.home,
                    ),
                trailing = RowTrailing.None,
                subtitleIcon = PantopusIcon.User,
                timeMeta = relativeText(entry.createdAt, now = now, zone = zone),
            )
        }

        // ─── Helpers ───────────────────────────────────────────────

        companion object {
            private const val SECONDS_PER_MINUTE = 60L
            private const val SECONDS_PER_HOUR = 3_600L
            private const val SECONDS_PER_DAY = 86_400L
            private const val ONE_DAY = 1L
            private const val DAYS_IN_WEEK = 7L
            private const val DAYS_IN_MONTH = 30L

            fun displayName(occ: OccupantDto): String {
                if (!occ.displayName.isNullOrEmpty()) return occ.displayName
                MadeUpUsername.handle(occ.username)?.let { return it }
                return UNNAMED_MEMBER
            }

            /** What a member without a name of their own is called. */
            private const val UNNAMED_MEMBER = "Member"

            /** The line on the row of a member the viewer reported, while Pantopus looks into it (the web's words). */
            internal const val MOVED_OUT_NOTE = "You said they moved out. Pantopus is looking into it."

            /** The question before a report is sent (the web Members page's words): its title and what happens. */
            internal fun movedOutPrompt(name: String): Pair<String, String> =
                if (name == UNNAMED_MEMBER) {
                    "Did this member move out?" to
                        "We’ll tell Pantopus that they don’t live here any more. They keep access until Pantopus decides, " +
                        "and are asked whether they still live here. They aren’t told who said so."
                } else {
                    "Did $name move out?" to
                        "We’ll tell Pantopus that $name doesn’t live here any more. $name keeps access until Pantopus " +
                        "decides, and is asked whether they still live here. They aren’t told who said so."
                }

            private val iso8601: DateTimeFormatter = DateTimeFormatter.ISO_DATE_TIME

            private fun parseInstant(raw: String?): Instant? {
                if (raw.isNullOrEmpty()) return null
                return runCatching {
                    Instant.parse(raw)
                }.getOrElse {
                    runCatching {
                        iso8601.parse(raw, Instant::from)
                    }.getOrNull()
                }
            }

            internal fun relativeText(
                raw: String?,
                now: Instant,
                zone: ZoneId,
            ): String? {
                val instant = parseInstant(raw) ?: return null
                val interval = now.epochSecond - instant.epochSecond
                val startOfNow = now.atZone(zone).toLocalDate()
                val startOfDate = instant.atZone(zone).toLocalDate()
                val dayDelta = ChronoUnit.DAYS.between(startOfDate, startOfNow)
                val formatter =
                    DateTimeFormatter
                        .ofPattern("MMM d", Locale.US)
                        .withZone(zone)
                return when {
                    interval < SECONDS_PER_MINUTE -> "just now"
                    interval < SECONDS_PER_HOUR -> "${interval / SECONDS_PER_MINUTE}m ago"
                    interval < SECONDS_PER_DAY -> "${interval / SECONDS_PER_HOUR}h ago"
                    dayDelta == ONE_DAY -> "yesterday"
                    dayDelta < DAYS_IN_WEEK -> "${dayDelta}d ago"
                    dayDelta < DAYS_IN_MONTH -> "${dayDelta / DAYS_IN_WEEK}w ago"
                    else -> formatter.format(instant)
                }
            }
        }
    }
