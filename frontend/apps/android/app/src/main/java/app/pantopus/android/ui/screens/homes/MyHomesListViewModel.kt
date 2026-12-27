package app.pantopus.android.ui.screens.homes

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.homes.MyHome
import app.pantopus.android.data.api.models.homes.MyHomesResponse
import app.pantopus.android.data.api.models.homes.PersonalHomeResidencyRequest
import app.pantopus.android.data.api.models.homes.showsInListBeforeRecheck
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.displayMessage
import app.pantopus.android.data.homes.HomeAdminRepository
import app.pantopus.android.data.homes.HomeResidencyProgressRepository
import app.pantopus.android.data.homes.HomesRepository
import app.pantopus.android.data.store.ScreenStore
import app.pantopus.android.data.store.StoreKeys
import app.pantopus.android.data.store.StoreKind
import app.pantopus.android.data.store.Stored
import app.pantopus.android.ui.components.RefreshNotice
import app.pantopus.android.ui.components.StatusChipVariant
import app.pantopus.android.ui.screens.homes.claim_review.HomeClaimSessionScopeFactory
import app.pantopus.android.ui.screens.shared.list_of_rows.BannerConfig
import app.pantopus.android.ui.screens.shared.list_of_rows.BannerCtaTint
import app.pantopus.android.ui.screens.shared.list_of_rows.CompactButtonVariant
import app.pantopus.android.ui.screens.shared.list_of_rows.ListOfRowsUiState
import app.pantopus.android.ui.screens.shared.list_of_rows.RowChip
import app.pantopus.android.ui.screens.shared.list_of_rows.RowFooter
import app.pantopus.android.ui.screens.shared.list_of_rows.RowFooterAction
import app.pantopus.android.ui.screens.shared.list_of_rows.RowLeading
import app.pantopus.android.ui.screens.shared.list_of_rows.RowModel
import app.pantopus.android.ui.screens.shared.list_of_rows.RowSection
import app.pantopus.android.ui.screens.shared.list_of_rows.RowTemplate
import app.pantopus.android.ui.screens.shared.list_of_rows.RowTrailing
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

private const val REQUEST_REFERENCE_LENGTH = 8

sealed interface MyHomesListEvent {
    data class ConfirmDelete(val homeId: String, val name: String) : MyHomesListEvent
}

enum class PendingVerification { Owner, Residency }

/** A renter's residency document is a residency request, not an ownership one. */
fun pendingVerificationFor(home: MyHome): PendingVerification? =
    if (home.accessKind != "verification") {
        null
    } else if (home.ownershipStatus == "pending" || home.hasPendingOwnershipClaim) {
        PendingVerification.Owner
    } else {
        PendingVerification.Residency
    }

/**
 * A claim (ownership, or a renter's residency document) is already filed for
 * this Home. Its status lives in the Waiting Room (which also offers "Update
 * evidence"), not a blank upload.
 */
private fun showsClaimStatus(
    home: MyHome,
    openWaitingRoom: ((String) -> Unit)?,
): Boolean = home.pendingClaimId != null && openWaitingRoom != null

/** Status chips for one My Homes row (kept out of the row builder's complexity). */
private fun myHomeChips(
    home: MyHome,
    personal: PersonalHomeResidencyRequest?,
    pending: PendingVerification?,
    infoRequested: Boolean,
    /** What an owner's claim waits on (VERIFY2), in place of "Ownership in review". */
    ownerCheck: String?,
): List<RowChip> =
    buildList {
        if (home.accessKind == "private_setup") {
            add(
                RowChip("Private setup", PantopusIcon.Home, RowChip.Tint.Status(StatusChipVariant.Warning)),
            )
        }
        // Requests already say "Verification in progress". A claim Pantopus asked more of says so instead.
        val review = home.pendingClaimReviewLabel
        if (home.accessKind != "verification" && review != null) {
            add(
                RowChip(
                    if (infoRequested) CLAIM_INFO_REQUEST_LABEL else ownerCheck ?: review,
                    PantopusIcon.Clock,
                    RowChip.Tint.Status(StatusChipVariant.Warning),
                ),
            )
        }
        if (home.hasSharedAccess && home.ownershipStatus == "verified") {
            add(
                RowChip("Ownership verified", PantopusIcon.ShieldCheck, RowChip.Tint.Status(StatusChipVariant.Success)),
            )
        }
        if (home.hasSharedAccess && home.occupancy?.verificationStatus == "verified") {
            // Verified occupancy confirms household admission. The
            // list contract carries no independent residency proof.
            add(
                RowChip("Household access", PantopusIcon.Home, RowChip.Tint.Status(StatusChipVariant.Success)),
            )
        }
        if (pending == PendingVerification.Residency && home.request?.status == "rejected") {
            add(RowChip("Request not accepted", PantopusIcon.XCircle, RowChip.Tint.Status(StatusChipVariant.ErrorVariant)))
        } else if (pending != null) {
            add(
                RowChip(
                    personal?.reviewLabel ?: "Verification in progress",
                    PantopusIcon.Clock,
                    RowChip.Tint.Status(StatusChipVariant.Warning),
                ),
            )
        }
    }

/** A resident (e.g. address-verified by mail) whose ownership claim or residency document still waits. */
private fun claimStatusFooter(
    home: MyHome,
    onClick: () -> Unit,
): RowFooter =
    RowFooter(
        listOf(
            RowFooterAction(
                title = if (home.hasPendingOwnershipClaim) "Check ownership claim" else "Check residency status",
                icon = PantopusIcon.ArrowRight,
                variant = CompactButtonVariant.Ghost,
                testTag = "myHomes.row_${home.id}.claim",
                onClick = onClick,
            ),
        ),
    )

/**
 * "301" reads "Unit 301"; a unit stored with its own designator ("Apt 4B",
 * "Unit 12", "#3") stays as it is instead of "Unit Apt 4B".
 */
internal fun homeUnitText(unit: String): String = if (unitDesignator.containsMatchIn(unit)) unit else "Unit $unit"

// USPS secondary-unit designators (and their long forms), or a leading "#".
private val unitDesignator =
    Regex(
        listOf(
            "apt", "apartment", "unit", "ste", "suite", "bldg", "building", "fl", "floor", "rm", "room",
            "lot", "spc", "space", "trlr", "trailer", "ph", "penthouse", "bsmt", "basement", "dept", "ofc",
            "office", "lowr", "lower", "uppr", "upper", "frnt", "front", "rear", "side", "pier", "slip",
            "hngr", "hangar", "lbby", "lobby", "key", "stop",
        ).joinToString("|", prefix = "^(#|(", postfix = ")(?=[\\s.#0-9]|$))"),
        RegexOption.IGNORE_CASE,
    )

/** Current household access, private setup and personal verification are separate destinations. */
@HiltViewModel
class MyHomesListViewModel
    @Inject
    constructor(
        private val repo: HomesRepository,
        private val adminRepo: HomeAdminRepository,
        sessions: HomeClaimSessionScopeFactory,
        private val residencyRepo: HomeResidencyProgressRepository,
        private val store: ScreenStore,
    ) : ViewModel() {
        private val session = sessions.create(viewModelScope)
        private var generation = 0L
        private var visible = false
        private var refreshJob: Job? = null
        private var entries: List<MyHome> = emptyList()
        private var requests: List<PersonalHomeResidencyRequest> = emptyList()
        private var nextCursor: String? = null
        private var homesError: String? = null
        private var historyError: String? = null
        private var loadingHistory = false
        private var quietHistory = false
        private var historyJob: Job? = null

        /**
         * The person's claims; the ones in review for a Home not listed here show under "Verification in progress" (a
         * claim makes a Home theirs only once it's approved), as on web My Homes.
         */
        private val claims = MyHomesClaims()
        private var deleting = false
        private val _state = MutableStateFlow<ListOfRowsUiState>(ListOfRowsUiState.Loading)
        val state = _state.asStateFlow()
        private val _banner = MutableStateFlow<BannerConfig?>(null)
        val banner = _banner.asStateFlow()
        private val _pendingEvent = MutableStateFlow<MyHomesListEvent?>(null)
        val pendingEvent = _pendingEvent.asStateFlow()
        private val _actionError = MutableStateFlow<String?>(null)
        val actionError = _actionError.asStateFlow()

        /** Pull to refresh is reading while the rows stay (Instant Screens): the pull indicator only. */
        private val _refreshing = MutableStateFlow(false)
        val refreshing: StateFlow<Boolean> = _refreshing.asStateFlow()

        /** The quiet "Couldn't refresh. Showing 3:42 PM." line when a read fails on a copy past its max shown age. */
        private val _refreshNotice = MutableStateFlow<RefreshNotice?>(null)
        val refreshNotice: StateFlow<RefreshNotice?> = _refreshNotice.asStateFlow()
        private var onOpenHome: (String) -> Unit = {}
        private var onOpenTasks: ((String) -> Unit)? = null
        private var onAddHome: () -> Unit = {}
        private var onUploadOwnershipEvidence: ((String) -> Unit)? = null
        private var onVerifyResidency: ((String) -> Unit)? = null
        private var onSendResidencyDocument: ((String) -> Unit)? = null
        private var onOpenWaitingRoom: ((String) -> Unit)? = null

        init {
            viewModelScope.launch {
                session.invalidated.collect { invalid ->
                    if (invalid) {
                        suspendContent()
                        entries = emptyList()
                        _state.value = ListOfRowsUiState.Error("Your session changed. Reopen your Homes list to continue.")
                    }
                }
            }
        }

        fun configureNavigation(
            onOpenHome: (String) -> Unit,
            onAddHome: () -> Unit,
            onUploadOwnershipEvidence: ((String) -> Unit)? = null,
            onVerifyResidency: ((String) -> Unit)? = null,
            onOpenTasks: ((String) -> Unit)? = null,
            onOpenWaitingRoom: ((String) -> Unit)? = null,
            onSendResidencyDocument: ((String) -> Unit)? = null,
        ) {
            this.onOpenHome = onOpenHome
            this.onAddHome = onAddHome
            this.onOpenTasks = onOpenTasks
            this.onUploadOwnershipEvidence = onUploadOwnershipEvidence
            this.onVerifyResidency = onVerifyResidency
            this.onSendResidencyDocument = onSendResidencyDocument ?: onVerifyResidency
            this.onOpenWaitingRoom = onOpenWaitingRoom
        }

        /**
         * Hidden (stopped) and leave. Instant Screens: while every Home is an owner's or household home, a private setup
         * or one the person asked to claim or join (founder, 2026-10-27), the screen stays as it is, residency requests
         * included, and is re-read quietly on return; a guest's or expiring home blanks the list and re-checks
         * (founder decision 3).
         */
        fun suspendContent() {
            generation++
            visible = false
            refreshJob?.cancel()
            refreshJob = null
            historyJob?.cancel()
            historyJob = null
            homesError = null
            historyError = null
            claims.clearError()
            loadingHistory = false
            quietHistory = false
            _pendingEvent.value = null
            _actionError.value = null
            _refreshing.value = false
            if (entries.all { it.showsInListBeforeRecheck }) return
            // The shared copy stays: this list never shows it again without a re-check, and the person's own Homes need it.
            entries = emptyList()
            requests = emptyList()
            claims.clear()
            nextCursor = null
            _state.value = ListOfRowsUiState.Loading
            _banner.value = null
        }

        private fun current(revision: Long) = visible && revision == generation && session.isCurrent

        /** Entry and every return (Instant Screens): the stored Homes show at once and are re-read quietly. */
        fun load() {
            if (!visible) read(force = false)
        }

        /** A change signal while visible bypasses the duplicate-entry guard and reads quietly. */
        fun recheck() {
            if (visible) read(force = false)
        }

        /** Pull to refresh, Retry and after a delete: read now. */
        fun refresh() = read(force = true)

        private fun read(force: Boolean) {
            suspendContent()
            visible = true
            val revision = generation
            if (entries.isEmpty()) {
                val stored = repo.myHomesCopy()?.homes
                if (stored != null && listChecksOut(stored) && stored.all { it.showsInListBeforeRecheck }) entries = stored
            }
            claims.showStored(repo)
            // The stored Homes and the requests and claims still on screen show at once.
            if (entries.size + requests.size + claims.claims.size + claims.refused.size > 0) render(revision)
            _refreshing.value = force && entries.isNotEmpty()
            refreshJob =
                viewModelScope.launch {
                    try {
                        session.requireCurrent()
                        val mayReuse = repo.myHomesCopy()?.homes?.all { it.showsInListBeforeRecheck } == true
                        coroutineScope {
                            launch { claims.read(repo, force) }
                            val stored = repo.myHomesStored(force || !mayReuse)
                            session.requireCurrent()
                            if (current(revision)) {
                                _refreshing.value = false
                                _refreshNotice.value =
                                    RefreshNotice(stored.fetchedAt, ::refresh).takeIf { stored.showsRefreshFailure(StoreKind.HOMES) }
                                val (homes, error) = stored.presented(store)
                                entries = homes
                                homesError = error
                                // They show at once, while the claims and the residency requests are still coming.
                                if (homes.isNotEmpty()) render(revision)
                            }
                        }
                        session.requireCurrent()
                        loadHistory(revision, null)
                    } catch (error: CancellationException) {
                        throw error
                    } catch (_: IllegalStateException) {
                        if (visible && generation == revision) {
                            _state.value = ListOfRowsUiState.Error("Your session changed. Reopen your Homes list to continue.")
                        }
                    }
                }
        }

        fun acknowledgeEvent() {
            _pendingEvent.value = null
        }

        fun clearActionError() {
            _actionError.value = null
        }

        fun deleteHome(homeId: String) {
            val revision = generation
            if (!current(revision) || deleting) return
            if (entries.none { it.id == homeId && it.canDeleteHome == true }) return
            deleting = true
            _actionError.value = null
            viewModelScope.launch {
                try {
                    session.requireCurrent()
                    val result = adminRepo.deleteHome(homeId)
                    session.requireCurrent()
                    if (!current(revision)) return@launch
                    when (result) {
                        is NetworkResult.Success -> refresh()
                        is NetworkResult.Failure -> {
                            _actionError.value = result.error.displayMessage("Failed to delete. Reload your Homes to check.")
                        }
                    }
                } catch (error: CancellationException) {
                    throw error
                } catch (_: IllegalStateException) {
                    if (current(revision)) _actionError.value = "Reopen your Homes list to check current access."
                } finally {
                    deleting = false
                }
            }
        }

        fun loadMoreRequests() {
            val revision = generation
            if (!current(revision) || loadingHistory) return
            historyJob = viewModelScope.launch { loadHistory(revision, nextCursor) }
        }

        private suspend fun loadHistory(
            revision: Long,
            cursor: String?,
        ) {
            if (!current(revision) || loadingHistory) return
            loadingHistory = true
            // Re-reading the first page behind requests already on screen shows no "Checking…" row.
            quietHistory = cursor == null && requests.isNotEmpty()
            historyError = null
            render(revision)
            try {
                session.requireCurrent()
                val result = residencyRepo.requests(cursor)
                session.requireCurrent()
                if (!current(revision)) return
                when (result) {
                    is NetworkResult.Success -> {
                        val page = result.data
                        if (cursor == null) requests = emptyList()
                        check(page.follows(cursor) && requests.none { old -> page.requests.any { it.id == old.id } })
                        requests = requests + page.requests
                        nextCursor = page.nextCursor
                    }
                    is NetworkResult.Failure -> historyError = "Your residency requests could not be checked. Retry."
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: IllegalStateException) {
                if (!current(revision)) return
                historyError = "Your residency requests could not be checked. Retry."
            }
            if (!current(revision)) return
            loadingHistory = false
            quietHistory = false
            render(revision)
        }

        private fun render(revision: Long) {
            if (!current(revision)) return
            val shownClaims = claimsInReview(claims.claims, entries)
            val noUsableRows = entries.isEmpty() && requests.isEmpty() && shownClaims.isEmpty()
            if (homesError != null && historyError != null && noUsableRows) {
                _state.value = ListOfRowsUiState.Error("Your Homes and residency requests could not be checked. Retry.")
                return
            }
            val sections =
                buildList {
                    addAll(
                        listOfNotNull(
                            claimsSection(shownClaims, claims.error, { current(revision) }, { onOpenWaitingRoom?.invoke(it) }, ::refresh),
                        ),
                    )
                    if (entries.isNotEmpty()) add(RowSection(id = "my-homes", rows = entries.map { rowFor(it, revision) }))
                    homesError?.let { message ->
                        add(
                            RowSection(
                                id = "homes-error",
                                rows =
                                    listOf(
                                        homeResidencyRecoveryRow(
                                            "homes-retry",
                                            message,
                                            "Retry saved Homes",
                                        ) { if (current(revision)) refresh() },
                                    ),
                            ),
                        )
                    }
                    historySection(revision)?.let { add(it) }
                    refusedSection(refusedClaims(claims.refused, entries)) { claim ->
                        val open = if (claim.isResident) onSendResidencyDocument else onUploadOwnershipEvidence
                        open?.takeIf { current(revision) }?.invoke(claim.homeId)
                    }?.let(::add)
                }
            _state.value =
                if (sections.isEmpty()) {
                    ListOfRowsUiState.Empty(
                        icon = PantopusIcon.Home, headline = "No saved Homes yet",
                        subcopy = "Add a Home to organize your private tasks, or continue a household invitation.",
                        ctaTitle = "Add a home", onCta = { if (current(revision)) onAddHome() },
                    )
                } else {
                    ListOfRowsUiState.Loaded(sections = sections, hasMore = false)
                }
            _banner.value =
                if (entries.isEmpty() && requests.isEmpty()) {
                    null
                } else {
                    BannerConfig(
                        icon = PantopusIcon.Home, title = if (entries.size == 1) "1 saved Home" else "${entries.size} saved Homes",
                        subtitle = "Open your household, private tasks or verification progress", tint = BannerCtaTint.Home,
                    )
                }
        }

        private fun historySection(revision: Long): RowSection? {
            val represented = entries.filter { pendingVerificationFor(it) == PendingVerification.Residency }.map { it.id }.toSet()
            val history =
                requests.filter { it.homeId !in represented }.map { request ->
                    personalResidencyRow(request) {
                        if (current(revision)) request.homeId?.let { onVerifyResidency?.invoke(it) }
                    }
                }.toMutableList()
            when {
                loadingHistory && quietHistory -> Unit
                loadingHistory ->
                    history.add(
                        RowModel("residency-loading", "Checking residency requests…", template = RowTemplate.AvatarKebab),
                    )
                historyError != null ->
                    history.add(
                        homeResidencyRecoveryRow(
                            "residency-retry",
                            historyError.orEmpty(),
                            "Retry residency requests",
                        ) { if (current(revision)) loadMoreRequests() },
                    )
                nextCursor != null ->
                    history.add(
                        homeResidencyRecoveryRow(
                            "residency-more",
                            "More personal requests are available.",
                            "Load more requests",
                        ) { if (current(revision)) loadMoreRequests() },
                    )
            }
            return if (history.isEmpty()) {
                null
            } else {
                RowSection(
                    id = "residency-history",
                    header = "Homes you asked to join",
                    footer = "You see a home once somebody there lets you in, or you have shown that you live there.",
                    rows = history,
                )
            }
        }

        private fun open(
            home: MyHome,
            revision: Long,
        ) {
            if (!current(revision)) return
            when (home.accessKind) {
                "shared" -> onOpenHome(home.id)
                "private_setup" -> onOpenTasks?.invoke(home.id)
                "verification" ->
                    when {
                        showsClaimStatus(home, onOpenWaitingRoom) -> onOpenWaitingRoom?.invoke(home.id)
                        pendingVerificationFor(home) == PendingVerification.Owner -> onUploadOwnershipEvidence?.invoke(home.id)
                        else -> onVerifyResidency?.invoke(home.id)
                    }
            }
        }

        private fun personalRequest(home: MyHome): PersonalHomeResidencyRequest? =
            if (pendingVerificationFor(home) == PendingVerification.Residency) requests.firstOrNull { it.homeId == home.id } else null

        private fun rowFor(
            home: MyHome,
            revision: Long,
        ): RowModel {
            val personal = personalRequest(home)
            val title = homeRowTitle(home, personal)
            val locality = listOfNotNull(home.city, home.state).filter { it.isNotBlank() }.joinToString(", ").takeIf { it.isNotBlank() }
            val pending = pendingVerificationFor(home)
            val infoRequested = claims.claims.any { it.homeId == home.id && it.openInfoRequest != null }
            val ownerCheck = claims.claims.firstOrNull { it.homeId == home.id && it.isInReview && it.owner != null }?.waitingLabel
            val chips = myHomeChips(home, personal, pending, infoRequested, ownerCheck)
            val canDelete = home.canDeleteHome == true
            val footerTitle =
                when {
                    home.accessKind == "private_setup" -> "Home tasks"
                    pending == PendingVerification.Owner && showsClaimStatus(home, onOpenWaitingRoom) -> "Check ownership claim"
                    pending == PendingVerification.Owner -> "Continue ownership verification"
                    pending == PendingVerification.Residency -> "Check residency status"
                    else -> null
                }
            return RowModel(
                id = home.id, title = title,
                subtitle =
                    listOfNotNull(
                        unitLabel(home),
                        roleLabel(home),
                        locality,
                    ).joinToString(" · "),
                template = RowTemplate.AvatarKebab,
                leading = RowLeading.TypeIcon(PantopusIcon.Home, PantopusColors.homeBg, PantopusColors.home),
                trailing = if (canDelete) RowTrailing.Kebab else RowTrailing.Chevron, onTap = { open(home, revision) },
                onSecondary =
                    if (canDelete) {
                        { if (current(revision)) _pendingEvent.value = MyHomesListEvent.ConfirmDelete(home.id, title) }
                    } else {
                        null
                    },
                chips = chips.takeIf { it.isNotEmpty() },
                // Status chips wrap instead of squeezing "Household access" into a sliver at large text.
                wrapChips = true,
                footer =
                    if (home.accessKind == "shared" && showsClaimStatus(home, onOpenWaitingRoom)) {
                        claimStatusFooter(home) { if (current(revision)) onOpenWaitingRoom?.invoke(home.id) }
                    } else {
                        footerTitle?.let { homeFooter(home, it, revision) }
                    },
            )
        }

        private fun homeFooter(
            home: MyHome,
            title: String,
            revision: Long,
        ): RowFooter =
            RowFooter(
                buildList {
                    add(
                        RowFooterAction(
                            title = title,
                            icon = PantopusIcon.ArrowRight,
                            variant = CompactButtonVariant.Primary,
                            testTag = "myHomes.row_${home.id}.continue",
                            onClick = { open(home, revision) },
                        ),
                    )
                    if (home.accessKind == "private_setup" && onVerifyResidency != null) {
                        add(
                            RowFooterAction(
                                title = "Check status",
                                icon = PantopusIcon.ShieldCheck,
                                variant = CompactButtonVariant.Ghost,
                                testTag = "myHomes.row_${home.id}.verification",
                                onClick = {
                                    if (current(revision)) {
                                        val claim = showsClaimStatus(home, onOpenWaitingRoom)
                                        (if (claim) onOpenWaitingRoom else onVerifyResidency)?.invoke(home.id)
                                    }
                                },
                            ),
                        )
                    }
                },
            )

        private fun roleLabel(home: MyHome): String? =
            when (home.accessKind) {
                "private_setup" -> "Your private Home"
                "verification" -> {
                    if (pendingVerificationFor(home) == PendingVerification.Owner) "Ownership request" else "Residency request"
                }
                else ->
                    when (home.roleBase) {
                        "owner" -> "Owner role"
                        "admin" -> "Administrator"
                        "manager" -> "Manager"
                        "lease_resident" -> "Resident"
                        "member" -> "Member"
                        "restricted_member" -> "Restricted member"
                        "guest" -> "Guest"
                        "service_provider" -> "Service provider"
                        else -> null
                    }
            }
    }

private fun homeRowTitle(
    home: MyHome,
    personal: PersonalHomeResidencyRequest?,
): String {
    val fallback =
        if (pendingVerificationFor(home) == PendingVerification.Residency) {
            "Residency request · ${home.id.takeLast(REQUEST_REFERENCE_LENGTH)}"
        } else {
            "Home"
        }
    return personal?.label ?: home.name?.takeIf(String::isNotBlank) ?: home.address?.takeIf(String::isNotBlank) ?: fallback
}

private fun unitLabel(home: MyHome): String? {
    if (home.accessKind == "verification") return null
    return home.address2?.trim()?.takeIf { it.isNotEmpty() }?.let { homeUnitText(it) }
}

/** A failed guest or expiring read never reuses a list from a previous visit. */
private fun Stored<MyHomesResponse>.homesForPresentation(store: ScreenStore): List<MyHome>? {
    val rows = data?.homes ?: return null
    if (failure != null && rows.any { !it.showsInListBeforeRecheck }) {
        store.remove(StoreKeys.myHomes)
        return null
    }
    return rows
}

/** The Homes to list, or none and why. */
private fun Stored<MyHomesResponse>.presented(store: ScreenStore): Pair<List<MyHome>, String?> {
    val homes = homesForPresentation(store)
    return when {
        homes == null ->
            emptyList<MyHome>() to (failure ?: NetworkError.NotFound).displayMessage("Could not load your Homes. Retry.")
        !listChecksOut(homes) -> emptyList<MyHome>() to "Your Home list could not be verified. Retry."
        else -> homes to null
    }
}

private fun listChecksOut(homes: List<MyHome>): Boolean =
    homes.none { !it.hasValidListContext } && homes.map { it.id }.distinct().size == homes.size
