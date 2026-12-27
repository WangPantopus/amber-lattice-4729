@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.status.waiting_room

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.routing.ExternalLinks
import app.pantopus.android.data.api.models.homes.HomeOwnerCheck
import app.pantopus.android.data.api.models.homes.OwnershipClaimDto
import app.pantopus.android.data.api.models.homes.PersonalHomeResidencyProgress
import app.pantopus.android.data.api.models.homes.RefusedClaimDto
import app.pantopus.android.data.api.models.tenant.TenantHomeStatusResponse
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.homes.HomeResidencyProgressRepository
import app.pantopus.android.data.homes.HomesRepository
import app.pantopus.android.data.tenant.TenantRepository
import app.pantopus.android.ui.screens.homes.HomeDashboardAccessFactory
import app.pantopus.android.ui.screens.homes.currentVerificationKind
import app.pantopus.android.ui.screens.homes.sharedAccess
import app.pantopus.android.ui.screens.place.PlacePresentation
import app.pantopus.android.ui.screens.status.StatusCta
import app.pantopus.android.ui.screens.status.StatusWaitingContent
import app.pantopus.android.ui.theme.PantopusIcon
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONObject
import timber.log.Timber
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import javax.inject.Inject

/** Nav key carrying the home id into the A18.4 waiting room. */
const val WAITING_ROOM_HOME_ID_KEY = "homeId"

/** Navigation intents surfaced to the host. */
sealed interface WaitingRoomNav {
    data object Notifications : WaitingRoomNav

    data class BackToHome(val homeId: String) : WaitingRoomNav

    /** "Back to My homes": the claim gives no way into this Home yet. */
    data class MyHomes(val homeId: String) : WaitingRoomNav

    /**
     * Back (the arrow or the system gesture) while the claim gives no way into this Home yet: the screen the room was
     * opened from, past that Home's own screen (a link puts it underneath, and they can't open it).
     */
    data class Leave(val homeId: String) : WaitingRoomNav

    data class ViewClaim(val claimId: String) : WaitingRoomNav

    data class UpdateEvidence(val homeId: String, val claimId: String) : WaitingRoomNav

    data class CancelClaim(val homeId: String) : WaitingRoomNav

    // ─── Verification Center intents ───────────────────────────────

    /**
     * A12.7 postcard screen — "Enter verification code" / "Verify with a
     * mailed code".
     */
    data class VerifyPostcard(val homeId: String) : WaitingRoomNav

    /** Residency-evidence wizard — "Upload proof". */
    data class UploadProof(val homeId: String) : WaitingRoomNav

    /** A12 landlord-verification wizard. */
    data class LandlordVerification(val homeId: String) : WaitingRoomNav

    /** Where a declined request stands: Pantopus's review, or what the person can do next. */
    data class ResidencyStatus(val homeId: String) : WaitingRoomNav

    /**
     * "This isn't my home" — the existing Leave home confirm, which owns
     * `POST /api/homes/:id/move-out`.
     */
    data class LeaveHome(val homeId: String) : WaitingRoomNav

    /** "Request help" — Help Center. */
    data object RequestHelp : WaitingRoomNav
}

/**
 * Backs the A18.4 persistent waiting room. Loads the caller's pending
 * ownership claim for [homeId] from `GET /api/homes/my-ownership-claims`
 * and projects it into [WaitingRoomContent]. Actions delegate to the host
 * via [navEvent].
 */
@HiltViewModel
@Suppress("TooManyFunctions") // Each way out of the room is its own small action that the host navigates.
class WaitingRoomViewModel
    @Inject
    constructor(
        private val homesRepo: HomesRepository,
        accessFactory: HomeDashboardAccessFactory,
        savedStateHandle: SavedStateHandle,
        private val tenantRepo: TenantRepository,
        private val residency: HomeResidencyProgressRepository,
    ) : ViewModel() {
        val homeId: String =
            requireNotNull(savedStateHandle[WAITING_ROOM_HOME_ID_KEY]) {
                "WaitingRoomViewModel requires a '$WAITING_ROOM_HOME_ID_KEY' nav arg."
            }

        private val authority = accessFactory.create(homeId, viewModelScope)

        private val stateKey = savedStateHandle.get<String>(WAITING_ROOM_STATE_KEY)
        private val seedState =
            when (stateKey) {
                "more-info", "more_info", "paused" -> WaitingRoomState.MoreInfoRequested
                else -> WaitingRoomState.Active
            }

        private val _content = MutableStateFlow(seedState.content())
        val content: StateFlow<WaitingRoomContent> = _content.asStateFlow()

        private val _phase = MutableStateFlow<WaitingRoomPhase>(WaitingRoomPhase.Loading)
        val phase: StateFlow<WaitingRoomPhase> = _phase.asStateFlow()

        private val _leavesToMyHomes = MutableStateFlow(false)
        val leavesToMyHomes: StateFlow<Boolean> = _leavesToMyHomes.asStateFlow()

        private val _navEvent = MutableStateFlow<WaitingRoomNav?>(null)
        val navEvent: StateFlow<WaitingRoomNav?> = _navEvent.asStateFlow()

        private var claimId: String? = null

        /** The claim is a renter's residency document (`claim_type` "resident"). */
        private var claimIsResidency = false

        /** The approval checklist action in flight (its button reads "Opening…"). */
        private val _approvalBusyKey = MutableStateFlow<String?>(null)
        val approvalBusyKey: StateFlow<String?> = _approvalBusyKey.asStateFlow()

        /** Why the last identity check action couldn't go ahead, shown on the checklist. */
        private val _approvalNotice = MutableStateFlow<String?>(null)
        val approvalNotice: StateFlow<String?> = _approvalNotice.asStateFlow()

        /** Stripe's identity check page for the screen to open in a Custom Tab. */
        private val _openUrl = MutableStateFlow<String?>(null)
        val openUrl: StateFlow<String?> = _openUrl.asStateFlow()

        /** Stripe's page was opened; coming back reads the check from Stripe. */
        private var identityCheckOpened = false
        private var identityPoll: Job? = null

        /** The owner's check by ID and the county record, as last read; null with its switch off (VERIFY2). */
        private var owner: HomeOwnerCheck? = null
        private var ownerClaim: WaitingRoomOwnerClaim? = null
        private var ownerPoll: Job? = null

        fun consumeNavEvent() {
            _navEvent.value = null
        }

        fun leaveToMyHomes() {
            _navEvent.value = WaitingRoomNav.MyHomes(homeId)
        }

        /** Back while the claim gives no way into this Home: where the room was opened from, never the Home's screen. */
        fun leaveWithoutHome() {
            _navEvent.value = WaitingRoomNav.Leave(homeId)
        }

        fun refresh() {
            viewModelScope.launch { load() }
        }

        /** [quietly]: a read behind the room that fails leaves what is on screen. */
        private suspend fun load(quietly: Boolean = false) {
            when (val result = homesRepo.myOwnershipClaims()) {
                is NetworkResult.Success -> {
                    val refused = result.data.refused.orEmpty().firstOrNull { it.homeId == homeId }
                    applyClaims(result.data.claims.firstOrNull { it.homeId == homeId }, refused)
                }
                is NetworkResult.Failure -> {
                    Timber.tag(TAG).w("waitingRoom.load failed: %s", result.error.message)
                    if (quietly) return
                    _leavesToMyHomes.value = false
                    _phase.value = WaitingRoomPhase.Notice(WaitingRoomNotice.LoadFailed)
                }
            }
        }

        /** Every resume reloads the room; coming back from Stripe's page also reads the check from Stripe. */
        fun onResumed() {
            val claim = claimId
            if (owner != null) {
                // The owner's room reads the check from Stripe each time it loads. Back from Stripe's page it says so at
                // once, instead of asking for the ID again while it reads.
                if (identityCheckOpened) showOwner(HomeOwnerCheck(state = "id_processing", idCheckAvailable = true), checkAgain = false)
                identityCheckOpened = false
                refresh()
            } else if (identityCheckOpened && claim != null) {
                identityCheckOpened = false
                checkIdentity(claim)
            } else {
                refresh()
            }
        }

        /** A checklist button: confirm identity (Stripe's page) or upload a document. */
        fun handleApprovalAction(key: String) {
            when (key) {
                WaitingRoomApproval.UPLOAD_DOCUMENT ->
                    handleInlineAction(
                        WaitingRoomInlineAction(
                            id = "updateEvidence",
                            label = "",
                            icon = PantopusIcon.FilePlus2,
                            tone = WaitingRoomActionTone.Primary,
                            actionKey = "update_evidence",
                        ),
                    )
                WaitingRoomApproval.CONFIRM_IDENTITY -> confirmIdentity()
                else -> log("approval.$key")
            }
        }

        fun consumeOpenUrl() {
            _openUrl.value = null
        }

        /** Starts (or continues) the Stripe Identity check approval needs and hands its page to the screen. */
        private fun confirmIdentity() {
            val claim = claimId ?: return
            if (_approvalBusyKey.value != null) return
            _approvalBusyKey.value = WaitingRoomApproval.CONFIRM_IDENTITY
            _approvalNotice.value = null
            viewModelScope.launch {
                when (val result = homesRepo.startClaimIdentityCheck(homeId, claim)) {
                    is NetworkResult.Success -> {
                        val url = result.data.verificationUrl
                        if (url != null && ExternalLinks.isIdentityPage(url)) {
                            identityCheckOpened = true
                            _openUrl.value = url
                        } else if (owner != null) {
                            refresh()
                        } else {
                            checkIdentity(claim)
                        }
                    }
                    is NetworkResult.Failure -> _approvalNotice.value = identityFailureMessage(result.error)
                }
                _approvalBusyKey.value = null
            }
        }

        /** Reads the check from Stripe; while Stripe is still checking, looks again a few times. */
        private fun checkIdentity(claim: String) {
            identityPoll?.cancel()
            identityPoll =
                viewModelScope.launch {
                    repeat(IDENTITY_POLL_ROUNDS) { round ->
                        if (round > 0) delay(IDENTITY_POLL_MS)
                        val checked = homesRepo.claimIdentityCheck(homeId, claim)
                        load()
                        val processing = (checked as? NetworkResult.Success)?.data?.approval?.identity == "processing"
                        if (!processing || claimId != claim) return@launch
                    }
                }
        }

        private suspend fun applyClaims(
            claim: OwnershipClaimDto?,
            refused: RefusedClaimDto?,
        ) {
            if (claim == null) {
                owner = null
                claimId = null
                claimIsResidency = false
                applyVerificationFallback(refused)
                return
            }
            claimId = claim.id
            claimIsResidency = claim.claimType == "resident"
            if (claim.status != UNDER_REVIEW_STATUS) {
                if (claim.status in APPROVED_STATUSES) {
                    _leavesToMyHomes.value = false
                    // A18.2 "You're the owner" (a verified resident for a
                    // residency document). Dates come straight off the
                    // claim row — never the design's sample dates.
                    _phase.value =
                        WaitingRoomPhase.Approved(
                            StatusWaitingContent.claimSubmitted(
                                homeName = homeContext(claim.home).address,
                                approved = true,
                                submittedOn = dayCaption(claim.createdAt),
                                decidedOn = dayCaption(claim.updatedAt),
                                residency = claimIsResidency,
                            ),
                        )
                    return
                }
                _leavesToMyHomes.value = !opensHomeScreen()
                val notice = if (claimIsResidency) WaitingRoomNotice.ResidencyClaimDecided else WaitingRoomNotice.ClaimDecided
                _phase.value =
                    WaitingRoomPhase.Notice(if (_leavesToMyHomes.value) notice.leavingToMyHomes() else notice)
                return
            }
            val ref = claim.id.take(CLAIM_REF_LENGTH).uppercase()
            val home = homeContext(claim.home)
            val canOpenHome = opensHomeScreen()
            _leavesToMyHomes.value = !canOpenHome
            // A Pantopus reviewer's open request (Request info) shows with their note; the seeded frame only
            // fills the room until the claim loads.
            val request = claim.openInfoRequest
            val ownerRoom = if (request == null && !claimIsResidency) ownerRoom(claim, home, ref, canOpenHome) else null
            _content.value =
                if (ownerRoom != null) {
                    ownerRoom
                } else if (request != null) {
                    WaitingRoomContent.moreInfoRequested(
                        address = home.address,
                        claimRef = ref,
                        submittedOn = dayCaption(claim.createdAt),
                        note = request.note,
                        askedOn = dayCaption(request.requestedAt),
                        residency = claimIsResidency,
                        approval = claim.approval,
                        canOpenHome = canOpenHome,
                    )
                } else {
                    WaitingRoomContent.active(
                        address = home.address,
                        claimRef = ref,
                        submittedOn = dayCaption(claim.createdAt),
                        reviewCaption = null,
                        needsDocuments = claim.approval?.let { it.proof == "missing" } ?: (claim.hasEvidence == false),
                        addressVerified = home.addressVerified,
                        mailAvailable = verificationOptions()?.mailAvailable == true,
                        residency = claimIsResidency,
                        approval = claim.approval,
                        canOpenHome = canOpenHome,
                    )
                }
            _phase.value = WaitingRoomPhase.Loaded
        }

        /**
         * The room for an owner confirming by ID and the county record (VERIFY2 3.4), or null: the claim carries no owner
         * state (its switch is off), or the check isn't available. An ID check that was started is read from Stripe again;
         * while the server is checking, the room reads again by itself.
         */
        private suspend fun ownerRoom(
            claim: OwnershipClaimDto,
            home: HomeContext,
            ref: String,
            canOpenHome: Boolean,
        ): WaitingRoomContent? {
            val started = claim.owner?.state in WaitingRoomOwner.BEFORE_ANSWER && claim.approval?.identity != "not_started"
            val read = if (started) (homesRepo.claimIdentityCheck(homeId, claim.id) as? NetworkResult.Success)?.data else null
            val check = read?.owner ?: claim.owner
            owner = check
            if (check == null) return null
            val approval = read?.approval ?: claim.approval
            val shown =
                WaitingRoomOwnerClaim(
                    address = home.address,
                    claimRef = ref,
                    hasEvidence = approval?.let { it.proof != "missing" } ?: (claim.hasEvidence == true),
                    photoUnreadable = approval?.identity == "requires_input",
                    opensOn = PlacePresentation.fmtMonthDay(check.opensAt),
                    mailAvailable = !home.addressVerified && verificationOptions()?.mailAvailable == true,
                    canOpenHome = canOpenHome,
                )
            ownerClaim = shown
            // What an earlier tap was refused for doesn't belong under what is read now.
            _approvalNotice.value = null
            if (check.state in WaitingRoomOwner.CHECKING) followOwnerCheck()
            return WaitingRoomOwner.content(check, shown)
        }

        /** Shows [check] over what is already known of the claim, without a read. */
        private fun showOwner(
            check: HomeOwnerCheck,
            checkAgain: Boolean,
        ) {
            val shown = ownerClaim?.copy(checkAgain = checkAgain) ?: return
            WaitingRoomOwner.content(check, shown)?.let { _content.value = it }
        }

        /**
         * Reads the room again every 3 s for up to 30 s while Stripe or the county record is still being checked, then
         * leaves the next read to the person ("Check again").
         */
        private fun followOwnerCheck() {
            if (ownerPoll?.isActive == true) return
            ownerPoll =
                viewModelScope.launch {
                    repeat(OWNER_POLL_ROUNDS) {
                        delay(OWNER_POLL_MS)
                        load(quietly = true)
                        if (owner?.state !in WaitingRoomOwner.CHECKING) return@launch
                    }
                    owner?.let { showOwner(it, checkAgain = true) }
                }
        }

        /**
         * Whether the Home's own screen has something for this person: shared access, or their own
         * verification step there (the server's answer for that screen). A claim on a Home someone
         * else added gives neither until it's approved. An unreadable answer keeps "Back to home".
         */
        private suspend fun opensHomeScreen(): Boolean {
            val access =
                try {
                    authority.read()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    return true
                }
            return access.sharedAccess() != null || access.currentVerificationKind() != null
        }

        /** Pending residents have denied Home access with a safe verification context. */
        private suspend fun applyVerificationFallback(refused: RefusedClaimDto?) {
            val access =
                try {
                    authority.read()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    _leavesToMyHomes.value = false
                    _phase.value = WaitingRoomPhase.Notice(WaitingRoomNotice.LoadFailed)
                    return
                }
            val kind = access.currentVerificationKind()
            _leavesToMyHomes.value = kind == null && access.sharedAccess() == null
            val progress = if (_leavesToMyHomes.value || kind == "residency") turnedDownProgress() else null
            if (progress != null) {
                _phase.value = WaitingRoomPhase.Verification(HomeVerificationContent.turnedDown(progress))
                return
            }
            if (kind == null) {
                _phase.value =
                    WaitingRoomPhase.Notice(
                        if (_leavesToMyHomes.value) {
                            refused?.let(WaitingRoomNotice::refused) ?: WaitingRoomNotice.NoClaim.leavingToMyHomes()
                        } else {
                            WaitingRoomNotice.NoClaim
                        },
                    )
                return
            }
            val options = verificationOptions()
            _phase.value =
                WaitingRoomPhase.Verification(
                    HomeVerificationContent.make(
                        status = HomeVerificationStatus.from(access.verificationStatus),
                        offersLandlord = options?.offersLandlordConfirmation == true,
                        mailAvailable = options?.mailAvailable == true,
                    ),
                )
        }

        /**
         * The person's own residency status, when the household said no to them. Their Home access answer doesn't say
         * so: it's "none", or still "pending approval" after a declined request.
         */
        private suspend fun turnedDownProgress(): PersonalHomeResidencyProgress? =
            (residency.progress(homeId) as? NetworkResult.Success)?.data?.takeIf { it.wasTurnedDown || it.sendsRequestAgain }

        private suspend fun verificationOptions(): TenantHomeStatusResponse? =
            (tenantRepo.homeStatus(homeId) as? NetworkResult.Success)?.data?.takeIf { it.matches(homeId) }

        /**
         * Route one Verification Center action card. Keys are declared on
         * [HomeVerificationContent.ActionKey].
         */
        fun handleVerificationAction(action: HomeVerificationAction) {
            _navEvent.value =
                when (action.actionKey) {
                    HomeVerificationContent.ActionKey.ENTER_CODE,
                    HomeVerificationContent.ActionKey.REQUEST_MAILED_CODE,
                    -> WaitingRoomNav.VerifyPostcard(homeId)
                    HomeVerificationContent.ActionKey.UPLOAD_PROOF ->
                        WaitingRoomNav.UploadProof(homeId)
                    HomeVerificationContent.ActionKey.LANDLORD_VERIFICATION ->
                        WaitingRoomNav.LandlordVerification(homeId)
                    HomeVerificationContent.ActionKey.RESIDENCY_STATUS ->
                        WaitingRoomNav.ResidencyStatus(homeId)
                    HomeVerificationContent.ActionKey.MOVE_OUT ->
                        WaitingRoomNav.LeaveHome(homeId)
                    HomeVerificationContent.ActionKey.REQUEST_HELP ->
                        WaitingRoomNav.RequestHelp
                    else -> {
                        log("verification.${action.actionKey}")
                        null
                    }
                }
        }

        /** The Home's street line, and whether the person has verified their address there. */
        private data class HomeContext(val address: String, val addressVerified: Boolean)

        /**
         * A pending claimant can't read the Home yet, so their own claim's address
         * comes next; the generic "Your home" label is the last resort.
         */
        private suspend fun homeContext(claimed: OwnershipClaimDto.ClaimedHome? = null): HomeContext =
            when (val detail = homesRepo.detail(homeId)) {
                is NetworkResult.Success ->
                    HomeContext(
                        address =
                            listOfNotNull(detail.data.home.address, detail.data.home.city, detail.data.home.state)
                                .joinToString(" · ")
                                .ifBlank { "Your home" },
                        // Household-verified members (an invitation) can still verify the address by mail.
                        addressVerified =
                            detail.data.home.residencyStatus == "verified" &&
                                detail.data.home.residencySource != "household" &&
                                detail.data.home.residencySource != "claim",
                    )
                is NetworkResult.Failure ->
                    HomeContext(
                        address =
                            listOfNotNull(claimed?.address, claimed?.city, claimed?.state)
                                .joinToString(" · ")
                                .ifBlank { "Your home" },
                        addressVerified = false,
                    )
            }

        fun openNotifications() {
            _navEvent.value = WaitingRoomNav.Notifications
        }

        fun handleInlineAction(action: WaitingRoomInlineAction) {
            when (action.actionKey) {
                // A residency document is updated in the residency document flow, never the ownership one.
                "update_evidence" ->
                    if (claimIsResidency) {
                        _navEvent.value = WaitingRoomNav.UploadProof(homeId)
                    } else {
                        claimId?.let { _navEvent.value = WaitingRoomNav.UpdateEvidence(homeId, it) }
                    }
                "cancel_claim" -> _navEvent.value = WaitingRoomNav.CancelClaim(homeId)
                "verify_postcard" -> _navEvent.value = WaitingRoomNav.VerifyPostcard(homeId)
                else -> log("inline.${action.actionKey}")
            }
        }

        fun handlePrimary(cta: StatusCta) {
            when (cta.actionKey) {
                "view_claim" -> claimId?.let { _navEvent.value = WaitingRoomNav.ViewClaim(it) }
                WaitingRoomOwner.CONFIRM_ID -> confirmIdentity()
                WaitingRoomOwner.CHECK_AGAIN -> {
                    owner?.let { showOwner(it, checkAgain = false) }
                    refresh()
                }
                "back_to_home", "my_homes" -> handleSecondary(cta)
                WaitingRoomOwner.ADD_DOCUMENT -> claimId?.let { _navEvent.value = WaitingRoomNav.UpdateEvidence(homeId, it) }
                // A18.2 approved frame's primary CTA ("Open your home").
                "open_home" -> _navEvent.value = WaitingRoomNav.BackToHome(homeId)
                else -> log("dock.${cta.actionKey}")
            }
        }

        fun openMyHomes() {
            _navEvent.value = WaitingRoomNav.MyHomes(homeId)
        }

        fun handleSecondary(cta: StatusCta) {
            when (cta.actionKey) {
                "back_to_home" -> _navEvent.value = WaitingRoomNav.BackToHome(homeId)
                "my_homes" -> openMyHomes()
                // A18.2 approved frame's ghost CTA ("View claim").
                "view_claim" -> claimId?.let { _navEvent.value = WaitingRoomNav.ViewClaim(it) }
                else -> log("dock.${cta.actionKey}")
            }
        }

        /** Debug builds only: a release build keeps no log of which home this is. */
        private fun log(action: String) {
            Timber.tag(TAG).d("waitingRoom.action home=%s action=%s", homeId, action)
        }

        companion object {
            private const val TAG = "WaitingRoom"

            private const val OWNER_POLL_ROUNDS = 10
            private const val OWNER_POLL_MS = 3_000L
            private const val IDENTITY_POLL_ROUNDS = 7
            private const val IDENTITY_POLL_MS = 10_000L

            /** The server's own words for a refused identity check (it never names another person). */
            fun identityFailureMessage(error: NetworkError): String =
                when (error) {
                    is NetworkError.ClientError -> error.message
                    is NetworkError.Server ->
                        runCatching { JSONObject(error.body.orEmpty()).optString("error") }
                            .getOrNull()
                            ?.takeIf { it.isNotBlank() }
                    else -> null
                } ?: "Your identity check couldn\u2019t start. Please try again."

            /** Claim reference shown in the waiting room = first 8 chars of the claim id. */
            private const val CLAIM_REF_LENGTH = 8

            /**
             * The only masked status `GET /api/homes/my-ownership-claims`
             * returns while a claim is still in flight — every other value it
             * can return (`approved` / `rejected` / `revoked`) is terminal.
             */
            private const val UNDER_REVIEW_STATUS = "under_review"

            /**
             * Terminal statuses that mean the claimant won. `maskClaimState`
             * (`backend/routes/homeOwnership.js:2107`) emits `approved`; the
             * extra synonyms mirror `MyClaimsListViewModel.statusText`.
             */
            private val APPROVED_STATUSES = setOf("approved", "verified", "complete")

            /** "Oct 14"-style caption for a backend ISO-8601 timestamp. */
            private val DAY_CAPTION: DateTimeFormatter =
                DateTimeFormatter.ofPattern("MMM d").withZone(ZoneId.systemDefault())

            /**
             * Returns null when the string doesn't parse so the caller omits
             * the caption instead of printing a placeholder.
             */
            fun dayCaption(iso: String): String? = runCatching { DAY_CAPTION.format(Instant.parse(iso)) }.getOrNull()

            /** Optional query param selecting the more-info frame. */
            const val WAITING_ROOM_STATE_KEY = "state"
        }
    }
