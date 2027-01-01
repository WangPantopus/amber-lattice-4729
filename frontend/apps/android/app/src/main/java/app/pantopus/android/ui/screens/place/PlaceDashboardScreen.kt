package app.pantopus.android.ui.screens.place

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.pulltorefresh.rememberPullToRefreshState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.perf.ReportContentShown
import app.pantopus.android.data.ai.AIScreenContext
import app.pantopus.android.data.api.models.homes.HomeTaskDto
import app.pantopus.android.data.api.models.homes.OwnershipClaimDto
import app.pantopus.android.data.api.models.place.PlaceIntelligence
import app.pantopus.android.data.api.models.place.PlaceTier
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.ErrorState
import app.pantopus.android.ui.components.MessagesButton
import app.pantopus.android.ui.components.NavigationMenuButton
import app.pantopus.android.ui.components.RefreshFailedLine
import app.pantopus.android.ui.components.RefreshNotice
import app.pantopus.android.ui.components.RefreshOnStoreChange
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.rememberPullAction
import app.pantopus.android.ui.guidance.GuidanceAction
import app.pantopus.android.ui.guidance.GuidanceTarget
import app.pantopus.android.ui.guidance.LocalGuidance
import app.pantopus.android.ui.guidance.guidanceAnchor
import app.pantopus.android.ui.screens.ballot.BallotGovernmentsSheet
import app.pantopus.android.ui.screens.ballot.BallotPlacement
import app.pantopus.android.ui.screens.homes.HomeCopyLifecycle
import app.pantopus.android.ui.screens.homes.reviewSentence
import app.pantopus.android.ui.screens.place.components.JustMovedCard
import app.pantopus.android.ui.screens.place.components.LocalPlaceFlatRows
import app.pantopus.android.ui.screens.place.components.PlaceChip
import app.pantopus.android.ui.screens.place.components.PlaceChipModel
import app.pantopus.android.ui.screens.place.components.PlaceChipTone
import app.pantopus.android.ui.screens.place.components.PlaceHairline
import app.pantopus.android.ui.screens.place.components.PlaceHomeCard
import app.pantopus.android.ui.screens.place.components.PlaceWorthALook
import app.pantopus.android.ui.screens.place.components.WorthItem
import app.pantopus.android.ui.screens.place.components.placeColumn
import app.pantopus.android.ui.screens.place.components.placeSurface
import app.pantopus.android.ui.screens.place.components.placeVerifiedMark
import app.pantopus.android.ui.screens.place.components.rememberGlanceOpen
import app.pantopus.android.ui.screens.place.detail.RadonToday
import app.pantopus.android.ui.screens.place.detail.TodayAskEntry
import app.pantopus.android.ui.screens.place.messaging.PlaceMessagesActionRow
import app.pantopus.android.ui.screens.place.taxappeal.TaxAppealButton
import app.pantopus.android.ui.screens.place.verify.LocationRecheckEffect
import app.pantopus.android.ui.screens.place.verify.PlaceVerifyMethod
import app.pantopus.android.ui.screens.place.verify.PlaceVerifySheet
import app.pantopus.android.ui.screens.place.verify.SaleQuestionCard
import app.pantopus.android.ui.screens.place.verify.rememberVerifyOptions
import app.pantopus.android.ui.screens.place.verify.saleStep
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.flow.Flow

const val PLACE_DASHBOARD_HOME_ID_KEY = "homeId"

/**
 * C1 / C1a — the assembled Place dashboard. Ported from the design kit
 * `place-dashboard.jsx` + `place-dashboard-claimed.jsx`. The app keeps
 * its existing 5-tab bar, so the designed in-screen PlaceTabBar is
 * intentionally omitted; this surface is the Home-tab landing. Verified
 * (T4) shows the green avatar; claimed (T3) shows the slate "Claimed"
 * avatar + a verify-nudge banner + a "Locked until you verify" group.
 * Parity twin of iOS `PlaceDashboardView`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
@Suppress("LongParameterList", "LongMethod", "CyclomaticComplexMethod")
fun PlaceDashboardScreen(
    homeId: String,
    onOpenSection: (homeId: String, slug: String) -> Unit,
    onSwitchHome: (homeId: String) -> Unit,
    onAddPlace: () -> Unit,
    onStartVerify: (method: PlaceVerifyMethod, address: String) -> Unit,
    onOpenPulse: () -> Unit,
    onComposeMessage: (address: String) -> Unit,
    onOpenInbox: () -> Unit,
    modifier: Modifier = Modifier,
    /** "Verified homes nearby": the density window, the meter and the invite (founder decision 2026-11-07). */
    onOpenVerifiedHomes: () -> Unit = {},
    /** "Invite homes near you": the share sheet with the person's own invite link. */
    onInviteNeighbors: () -> Unit = {},
    onOpenPrivacyMirror: () -> Unit = {},
    onOpenHomeTools: () -> Unit = {},
    /** A household shortcut under Home tools (Tasks, Members, Documents, Emergency). */
    onOpenHomeShortcut: (PlaceHomeShortcut) -> Unit = {},
    onOpenMenu: () -> Unit = {},
    onOpenNotifications: () -> Unit = {},
    onPlaceUnavailable: (homeId: String) -> Unit = {},
    /** The homes sheet's "Manage homes" and its entries still in review: My homes. */
    onManageHomes: () -> Unit = {},
    /** The homes sheet is making another Home the default. */
    onDefaultHomeChange: () -> Unit = {},
    /** The Place tab tapped again while this dashboard is its root: back to the top. */
    scrollToTop: Flow<Unit>? = null,
    scrollToBallot: Boolean = false,
    onBallotOpened: () -> Unit = {},
    /** The status of a residency document already in review (the Waiting Room). */
    onOpenVerificationStatus: () -> Unit = {},
    /** Ask Pantopus about this Home (AI assistant phase 1); null hides the button. */
    onAsk: ((AIScreenContext) -> Unit)? = null,
    /** A household task's own page ("Worth a look"). */
    onOpenTask: ((taskId: String) -> Unit)? = null,
    /** Today's home setup on this Home's radon question (Risk and environment's next step); null leaves it out. */
    onOpenTodayRadon: (() -> Unit)? = null,
    /** "Tax appeal" for this Home; null leaves its button out. */
    onOpenTaxAppeal: (() -> Unit)? = null,
    /** Add Home in two steps just made this Home: the verify sheet opens once the dashboard has loaded. */
    openVerify: Boolean = false,
    onVerifyOpened: () -> Unit = {},
    /** "I moved out", after a recorded sale: the existing leave-this-home step. */
    onLeaveHome: () -> Unit = {},
    viewModel: PlaceDashboardViewModel = hiltViewModel(key = "place-$homeId"),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    ReportContentShown("place", state is PlaceDashboardUiState.Loaded)
    val unreadCount by viewModel.unreadCount.collectAsStateWithLifecycle()
    val readingDocument by viewModel.readingDocument.collectAsStateWithLifecycle()
    val refreshing by viewModel.refreshing.collectAsStateWithLifecycle()
    val refreshNotice by viewModel.refreshNotice.collectAsStateWithLifecycle()
    val homeShortcuts by viewModel.homeShortcuts.collectAsStateWithLifecycle()
    val worthTasks by viewModel.worthTasks.collectAsStateWithLifecycle()
    val canAddTasks by viewModel.canAddTasks.collectAsStateWithLifecycle()
    val isTodayHome by viewModel.isTodayHome.collectAsStateWithLifecycle()
    val changes by viewModel.changes.collectAsStateWithLifecycle()
    var showChanges by rememberSaveable { mutableStateOf(false) }
    val changeRoutes =
        ChangeRoutes(
            onOpenSection = { slug -> onOpenSection(homeId, slug) },
            onOpenDocuments = {
                viewModel.reloadOnReturn()
                onOpenHomeShortcut(PlaceHomeShortcut.DOCUMENTS)
            },
            onOpenHomeTools = {
                viewModel.reloadOnReturn()
                onOpenHomeTools()
            },
        )
    // A Home this account can no longer read (left, removed, deleted): the Place tab moves on.
    LaunchedEffect(state) {
        if ((state as? PlaceDashboardUiState.Error)?.unavailable == true) onPlaceUnavailable(homeId)
    }
    HomeCopyLifecycle({ viewModel.load(homeId) }, viewModel::suspendContent)
    RefreshOnStoreChange { viewModel.recheck(homeId) }

    var showSwitcher by rememberSaveable { mutableStateOf(false) }
    var showVerify by rememberSaveable { mutableStateOf(false) }
    GuidanceVerifyAction(ready = state is PlaceDashboardUiState.Loaded) { showVerify = true }
    val loaded = state is PlaceDashboardUiState.Loaded
    LaunchedEffect(openVerify, loaded) {
        if (openVerify && loaded) {
            showVerify = true
            onVerifyOpened()
        }
    }
    val verifyAddress = (state as? PlaceDashboardUiState.Loaded)?.intelligence?.place?.label.orEmpty()
    // A fast check names the home by its street line, as the drawings do ("billed to 5207 Example Trust Lane?").
    val checkAddress = (state as? PlaceDashboardUiState.Loaded)?.intelligence?.place?.line1?.ifBlank { null } ?: verifyAddress
    val listState = rememberLazyListState()
    LaunchedEffect(scrollToTop) { scrollToTop?.collect { listState.animateScrollToItem(0) } }

    // Pull to refresh, like iOS's `.refreshable`: it reads now with the indicator over the dashboard, which stays.
    var pulled by remember { mutableStateOf(false) }
    LaunchedEffect(refreshing) { if (!refreshing) pulled = false }
    val pull = rememberPullToRefreshState()
    PullToRefreshBox(
        isRefreshing = pulled && refreshing,
        onRefresh =
            rememberPullAction(pull, pulled && refreshing) {
                pulled = true
                viewModel.refresh()
            },
        modifier = modifier.fillMaxSize().background(PantopusColors.appBg),
        state = pull,
    ) {
        // Before the dashboard loads there is nothing to go back to at the tab's root: the menu, bell and chat button
        // stay reachable.
        val headerActions: @Composable () -> Unit = { PlaceBellAndChat(unreadCount, onOpenNotifications) }
        val headerLeading: @Composable () -> Unit = { NavigationMenuButton(onClick = onOpenMenu, testTag = "place.menu") }
        when (val current = state) {
            PlaceDashboardUiState.Loading -> PlaceDashboardSkeleton(headerActions = headerActions, headerLeading = headerLeading)
            is PlaceDashboardUiState.Error ->
                Column(modifier = Modifier.fillMaxSize()) {
                    PlaceRootBar(unreadCount, onOpenNotifications, onOpenMenu)
                    if (current.denied) {
                        PlaceDeniedState()
                    } else {
                        ErrorState(message = current.message, onRetry = viewModel::refresh)
                    }
                }
            is PlaceDashboardUiState.Loaded -> {
                val alertsCount = rememberAlertsCount(current.fetchedAt)
                PlaceDashboardContent(
                    intel =
                        remember(current.intelligence, alertsCount) {
                            current.intelligence.let { if (alertsCount) it else it.withoutAlertCheck() }
                        },
                    homeId = homeId,
                    moveInDate = current.moveInDate,
                    claim = current.claim,
                    readingDocument = readingDocument,
                    onOpenClaimStatus = onOpenVerificationStatus,
                    onOpenPrivacyMirror = onOpenPrivacyMirror,
                    onOpenHomeTools = {
                        viewModel.reloadOnReturn()
                        onOpenHomeTools()
                    },
                    homeShortcuts = homeShortcuts,
                    onOpenHomeShortcut = { shortcut ->
                        viewModel.reloadOnReturn()
                        onOpenHomeShortcut(shortcut)
                    },
                    onOpenMenu = onOpenMenu,
                    onOpenNotifications = onOpenNotifications,
                    unreadCount = unreadCount,
                    onOpenSwitcher = { showSwitcher = true },
                    onVerify = { showVerify = true },
                    onLeaveHome = {
                        viewModel.reloadOnReturn()
                        onLeaveHome()
                    },
                    onMailCode = {
                        viewModel.reloadOnReturn()
                        onStartVerify(PlaceVerifyMethod.MAIL, verifyAddress)
                    },
                    onOpenDetail = { group -> onOpenSection(homeId, group.slug) },
                    onOpenPulse = onOpenPulse,
                    onComposeMessage = onComposeMessage,
                    onOpenInbox = onOpenInbox,
                    onOpenVerifiedHomes = onOpenVerifiedHomes,
                    onInviteNeighbors = onInviteNeighbors,
                    onRetry = viewModel::refresh,
                    refreshNotice = refreshNotice,
                    listState = listState,
                    scrollToBallot = scrollToBallot,
                    onBallotOpened = onBallotOpened,
                    onAsk = onAsk?.let { ask -> { ask(AIScreenContext.place(homeId, null, "Your Place")) } },
                    tasks = worthTasks,
                    onOpenTask = onOpenTask,
                    // Today's radon question, for the Home Today shows, while no radon test is on record and this
                    // person may answer it (as on iPhone).
                    onOpenRadon =
                        onOpenTodayRadon?.takeIf {
                            current.claim == null && isTodayHome && canAddTasks && RadonToday.selected(worthTasks) == null
                        },
                    onOpenTaxAppeal = onOpenTaxAppeal,
                    changes = placeChangeItems(changes, current.intelligence.homeZone, changeRoutes),
                    changesFooter =
                        changes?.takeIf { it.total > minOf(it.items.size, CHANGES_SHOWN) }?.let { answer ->
                            { PlaceChangesFooter(total = answer.total, onOpen = { showChanges = true }) }
                        },
                )
            }
        }
    }

    if (showVerify) {
        PlaceVerifySheet(
            address = verifyAddress,
            homeId = homeId,
            onStart = { method ->
                showVerify = false
                viewModel.reloadOnReturn()
                onStartVerify(method, checkAddress)
            },
            onDismiss = { showVerify = false },
            onOpenDocumentStatus = {
                showVerify = false
                onOpenVerificationStatus()
            },
        )
    }

    changes?.takeIf { showChanges }?.let { answer ->
        PlaceChangesSheet(
            changes = answer,
            zone = (state as? PlaceDashboardUiState.Loaded)?.intelligence?.homeZone,
            routes = changeRoutes,
            onDismiss = { showChanges = false },
        )
    }

    if (showSwitcher) {
        PlaceSwitcherSheet(
            activeHomeId = homeId,
            onSelect = { id ->
                showSwitcher = false
                if (id != homeId) onSwitchHome(id)
            },
            onAddPlace = {
                showSwitcher = false
                onAddPlace()
            },
            onManageHomes = {
                showSwitcher = false
                onManageHomes()
            },
            onDismiss = { showSwitcher = false },
            onDefaultChange = onDefaultHomeChange,
        )
    }
}

/**
 * The loaded dashboard (TPR brief 6), top to bottom: the header, a claim's banner, the home card (where the viewer
 * stands, the facts, the verify step, the tools), Tax appeal, "Worth a look" and the first-week card, "Your home at a glance" (seven
 * folded groups holding every section row, Today's Pulse and the ballot), Verified neighbors, the privacy row, Ask.
 * [onOpenSwitcher] opens the homes sheet, from the address under "Your Place".
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
@Suppress("LongParameterList", "LongMethod", "CyclomaticComplexMethod")
internal fun PlaceDashboardContent(
    intel: PlaceIntelligence,
    onOpenSwitcher: () -> Unit,
    onVerify: () -> Unit,
    onOpenDetail: (PlaceDetailGroup) -> Unit,
    modifier: Modifier = Modifier,
    onOpenPulse: () -> Unit = {},
    onComposeMessage: (address: String) -> Unit = {},
    onOpenInbox: () -> Unit = {},
    onOpenVerifiedHomes: () -> Unit = {},
    onInviteNeighbors: () -> Unit = {},
    moveInDate: String? = null,
    onOpenPrivacyMirror: () -> Unit = {},
    onOpenHomeTools: () -> Unit = {},
    /** The household shortcuts under Home tools that the person's access allows. */
    homeShortcuts: List<PlaceHomeShortcut> = emptyList(),
    onOpenHomeShortcut: (PlaceHomeShortcut) -> Unit = {},
    onOpenMenu: () -> Unit = {},
    onOpenNotifications: () -> Unit = {},
    unreadCount: Int = 0,
    homeId: String = "",
    onRetry: (() -> Unit)? = null,
    refreshNotice: RefreshNotice? = null,
    listState: LazyListState = rememberLazyListState(),
    scrollToBallot: Boolean = false,
    onBallotOpened: () -> Unit = {},
    onAsk: (() -> Unit)? = null,
    /** A claim in review: [intel] is the Home's public view, with no household tools or verify steps. */
    claim: OwnershipClaimDto? = null,
    /** The bill or lease they sent for this Home is being read: the verify step says so. */
    readingDocument: Boolean = false,
    /** The claim's Waiting Room: its checklist, documents and withdraw. */
    onOpenClaimStatus: () -> Unit = {},
    /** The household's tasks this viewer can read, for "Worth a look". */
    tasks: List<HomeTaskDto> = emptyList(),
    /** What changed since the last visit, for "Worth a look". */
    changes: List<WorthItem> = emptyList(),
    /** "See all N changes" when the server has more than "Worth a look" shows. */
    changesFooter: (@Composable () -> Unit)? = null,
    /** A task's existing detail page. */
    onOpenTask: ((taskId: String) -> Unit)? = null,
    /** Today's radon question, when it is this person's next step here (Risk and environment). */
    onOpenRadon: (() -> Unit)? = null,
    /** "Tax appeal" for this Home; null leaves its button out. */
    onOpenTaxAppeal: (() -> Unit)? = null,
    /** "Mail me a code" under a fast check's mark: the postcard. */
    onMailCode: () -> Unit = {},
    /** "I moved out", after a recorded sale: the existing leave-this-home step. */
    onLeaveHome: () -> Unit = {},
) {
    val isVerified = intel.tier == PlaceTier.T4
    // Faster home verification (FASTVERIFY): the server's level here, read again with each fresh dashboard. Null while
    // `home_fast_verify` is off, and the home card is today's.
    val verifyOptions = rememberVerifyOptions(homeId.takeIf { it.isNotBlank() && claim == null }, refreshKey = intel.generatedAt)
    val verifiedMark = placeVerifiedMark(verifyOptions, intel.homeZone)
    // "We check once more on another day when you open Pantopus at home."
    LocationRecheckEffect(homeId.takeIf { it.isNotBlank() && claim == null }, verifyOptions, intel.homeZone)
    // Verifying is the next step for a claimed resident and for a private setup (by mail). Guests and service
    // providers can't verify, so they get no verify prompts; older servers don't say, and claimed decides.
    val showsVerify = !isVerified && (intel.verifyAvailable ?: (intel.tier == PlaceTier.T3))
    // The guidance cards read the same (16, 17, 23, 26 and 27).
    val guidance = LocalGuidance.current
    // Card 16's button is “Set pickup day” while the household has no pickup schedule.
    val needsPickupDay = intel.groups.flatMap { it.sections }.firstNotNullOfOrNull { it.addressCalendar }?.needsPickupDay
    LaunchedEffect(homeId, isVerified, showsVerify, claim, needsPickupDay) {
        guidance?.reportHome(homeId, verified = isVerified, canVerify = showsVerify && claim == null, needsPickupDay = needsPickupDay)
    }
    val ballot = BallotPlacement.ballot(intel)
    var governmentsOpen by rememberSaveable { mutableStateOf(false) }
    val glance = rememberGlanceOpen(homeId)
    val ballotRequester = remember { BringIntoViewRequester() }
    // Header, home card, Tax appeal, Worth a look and the first-week card come before the glance; a refresh line and a claim's
    // banner add one each.
    // The county recorded a sale: does the person still live here? (VERIFY2; null with its switch off.)
    val sale = saleStep(verifyOptions)
    val glanceIndex = GLANCE_PRECEDING_ITEMS + listOf(refreshNotice != null, claim != null, sale != null).count { it }
    LaunchedEffect(scrollToBallot, ballot) {
        if (scrollToBallot) {
            if (ballot != null) {
                // "Open your ballot": the Civic group opens on its ballot card.
                if (GlanceGroup.CIVIC.key !in glance.groups) glance.toggle(GlanceGroup.CIVIC.key)
                listState.scrollToItem(glanceIndex)
                withFrameNanos { }
                ballotRequester.bringIntoView()
            }
            onBallotOpened()
        }
    }
    val worth =
        remember(intel, tasks, changes) {
            placeWorthItems(
                intel = intel,
                tasks = tasks,
                changes = changes,
                onOpenDetail = onOpenDetail,
                onOpenTask = onOpenTask,
                onOpenTasks = { onOpenHomeShortcut(PlaceHomeShortcut.TASKS) },
            )
        }

    // Every clock time on the dashboard is the home's (TPR contract), whatever the phone's zone.
    CompositionLocalProvider(LocalPlaceZone provides intel.homeZone) {
        LazyColumn(state = listState, modifier = modifier.fillMaxSize()) {
            item {
                PlaceDashboardHeader(
                    label = intel.place.label,
                    status = if (claim != null) CLAIM_STATUS else placeStatus(intel),
                    onOpenSwitcher = onOpenSwitcher,
                    onOpenMenu = onOpenMenu,
                    onOpenNotifications = onOpenNotifications,
                    unreadCount = unreadCount,
                    modifier = Modifier.padding(horizontal = 18.dp, vertical = 8.dp),
                    onAsk = onAsk,
                )
            }
            // Instant Screens contract §3: a read failed on a copy more than a day old.
            if (refreshNotice != null) {
                item { RefreshFailedLine(refreshNotice, Modifier.placeColumn().padding(horizontal = 16.dp)) }
            }
            if (claim != null) {
                item {
                    // My homes' words for what the claim waits on; its Waiting Room has the steps.
                    PlaceVerifyBanner(
                        onTap = onOpenClaimStatus,
                        modifier = Modifier.placeColumn().padding(horizontal = 16.dp).padding(top = 8.dp).testTag("place.claimBanner"),
                        icon = PantopusIcon.Clock,
                        message = claim.reviewSentence,
                        action = "Check claim status",
                    )
                }
            }
            if (sale != null) {
                item {
                    SaleQuestionCard(
                        homeId = homeId,
                        step = sale,
                        onConfirm = onVerify,
                        onLeaveHome = onLeaveHome,
                        modifier = Modifier.placeColumn().padding(horizontal = 16.dp).padding(top = 8.dp, bottom = 6.dp),
                    )
                }
            }
            item(key = "home") {
                PlaceHomeCard(
                    intel = intel,
                    claimInReview = claim != null,
                    zone = intel.homeZone,
                    shortcuts = homeShortcuts,
                    showsTools = claim == null,
                    onOpenHomeTools = onOpenHomeTools,
                    onOpenShortcut = onOpenHomeShortcut,
                    // The verify step stays near the top until the home is verified (the same sheet as the banner).
                    onVerify = onVerify.takeIf { showsVerify && claim == null },
                    onOpenHome = { onOpenDetail(PlaceDetailGroup.YOUR_HOME) },
                    onRetry = onRetry,
                    modifier = Modifier.placeColumn().padding(horizontal = 16.dp).padding(top = 8.dp),
                    verified = verifiedMark,
                    onMessageHomes = { onComposeMessage(intel.place.label) },
                    onMailCode = onMailCode,
                    readingDocument = readingDocument,
                )
            }
            // Always an item, so the glance keeps its place in the list.
            item(key = "taxAppeal") {
                onOpenTaxAppeal?.takeIf { intel.offersTaxAppeal }?.let { open ->
                    TaxAppealButton(open, Modifier.placeColumn().padding(horizontal = Spacing.s4).padding(top = Spacing.s3))
                }
            }
            item(key = "worth") {
                PlaceWorthALook(
                    items = worth,
                    footer = changesFooter.takeIf { worth.any { it.key.startsWith("change.") } },
                    modifier = Modifier.placeColumn().padding(horizontal = 16.dp).padding(top = 24.dp),
                )
            }
            // Movers (Wedge v2 D5): the first-week checklist for a recent move-in, under "Worth a look".
            item(key = "justMoved") {
                // Per-home ticks and dismissal are keyed by id; never let the
                // empty default (previews, snapshots) collapse households together.
                if (homeId.isNotBlank()) {
                    val setPickupDay = LocalSetPickupDay.current.takeIf { claim == null }
                    JustMovedCard(
                        homeId = homeId,
                        moveInDate = moveInDate,
                        // Its one step on Today is "Set your pickup day".
                        onOpenDetail = { if (it == PlaceDetailGroup.TODAY && setPickupDay != null) setPickupDay() else onOpenDetail(it) },
                        modifier = Modifier.placeColumn().padding(horizontal = 16.dp).padding(top = 12.dp),
                        // Ticks "Set your pickup day" itself once the calendar runs on the household's own day.
                        needsPickupDay = needsPickupDay,
                    )
                }
            }
            item(key = "glance") {
                PlaceGlanceSection(
                    intel = intel,
                    open = glance,
                    actions =
                        GlanceActions(
                            claimInReview = claim != null,
                            showsVerify = showsVerify,
                            onOpenDetail = onOpenDetail,
                            onOpenPulse = onOpenPulse,
                            onVerify =
                                onVerify.takeUnless {
                                    claim != null || (intel.tier == PlaceTier.T3 && intel.verifyAvailable == false)
                                },
                            onRetry = onRetry,
                            onOpenPrivacyMirror = onOpenPrivacyMirror,
                            onOpenGovernments = { governmentsOpen = true },
                            ballotRequester = ballotRequester,
                            onOpenRadon = onOpenRadon,
                        ),
                    modifier = Modifier.placeColumn().padding(horizontal = 16.dp).padding(top = 28.dp),
                )
            }
            // Messages for verified residents; "Verified homes nearby" and the invite on the person's own home, not a
            // claim still in review.
            if (isVerified || claim == null) {
                item {
                    PlaceNeighborsEntry(
                        address = intel.place.label,
                        messages = isVerified,
                        homesNearby = claim == null,
                        onComposeMessage = onComposeMessage,
                        onOpenInbox = onOpenInbox,
                        onOpenVerifiedHomes = onOpenVerifiedHomes,
                        onInviteNeighbors = onInviteNeighbors,
                        modifier = Modifier.placeColumn().padding(horizontal = 16.dp).padding(top = 28.dp),
                    )
                }
            }
            // The privacy mirror (Wedge v2 §2): one tap to see yourself as a neighbor does.
            if (claim == null) {
                item {
                    PrivacyMirrorRow(
                        onOpen = onOpenPrivacyMirror,
                        modifier = Modifier.placeColumn().padding(horizontal = 16.dp).padding(top = 20.dp),
                    )
                }
            }
            onAsk?.let { ask ->
                item {
                    TodayAskEntry(
                        "Ask Pantopus about your home",
                        ask,
                        Modifier.placeColumn().padding(horizontal = 16.dp).padding(top = 12.dp).testTag("place.askEntry"),
                    )
                }
            }
            item { Spacer(modifier = Modifier.height(40.dp)) }
        }
    }

    ballot?.card?.governments?.takeIf { governmentsOpen }?.let { governments ->
        BallotGovernmentsSheet(
            governments = governments,
            address = intel.place.line1,
            onDismiss = { governmentsOpen = false },
        )
    }
}

/** The header, the home card, Tax appeal, "Worth a look" and the first-week card precede the glance in the list. */
private const val GLANCE_PRECEDING_ITEMS = 5

/** "Private by default. See what others see of this address." (Wedge v2 §2). */
@Composable
private fun PrivacyMirrorRow(
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(PantopusColors.appSurfaceSunken)
                .clickable(onClick = onOpen)
                .heightIn(min = 48.dp)
                .padding(horizontal = 14.dp, vertical = 10.dp)
                .testTag("place.privacyMirror"),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PantopusIconImage(PantopusIcon.ShieldCheck, null, size = 15.dp, strokeWidth = 2.25f, tint = PantopusColors.appTextSecondary)
        Text(
            "Private by default. See what others see of this address.",
            fontSize = 13.sp,
            color = PantopusColors.appTextSecondary,
            modifier = Modifier.weight(1f),
        )
        PantopusIconImage(PantopusIcon.ChevronRight, null, size = 15.dp, strokeWidth = 2.25f, tint = PantopusColors.appTextMuted)
    }
}

/**
 * Verified neighbors: W7's private messages (verified residents only), then "Verified homes nearby" and the invite,
 * which were the Nearby tab's Neighborhood segment (founder decision 2026-11-07). iOS: `neighborsEntry`.
 */
@Composable
@Suppress("LongParameterList")
private fun PlaceNeighborsEntry(
    address: String,
    messages: Boolean,
    homesNearby: Boolean,
    onComposeMessage: (address: String) -> Unit,
    onOpenInbox: () -> Unit,
    onOpenVerifiedHomes: () -> Unit,
    onInviteNeighbors: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            "Verified homes near you",
            fontSize = 18.sp,
            lineHeight = 23.sp,
            fontWeight = FontWeight.SemiBold,
            letterSpacing = (-0.2).sp,
            color = PantopusColors.appText,
            modifier = Modifier.padding(start = 2.dp).semantics { heading() },
        )
        CompositionLocalProvider(LocalPlaceFlatRows provides true) {
            Column(modifier = Modifier.fillMaxWidth().placeSurface()) {
                if (messages) {
                    PlaceMessagesActionRow(
                        icon = PantopusIcon.MessageSquarePlus,
                        title = "Message a home near you",
                        subtitle = "Send a private heads-up to a home on your block.",
                        onTap = { onComposeMessage(address) },
                    )
                    PlaceHairline()
                    PlaceMessagesActionRow(
                        icon = PantopusIcon.Inbox,
                        title = "Notes from homes near you",
                        subtitle = "What verified homes sent you. Never who.",
                        onTap = onOpenInbox,
                    )
                }
                if (homesNearby) {
                    if (messages) PlaceHairline()
                    PlaceMessagesActionRow(
                        icon = PantopusIcon.Map,
                        title = "Verified homes nearby",
                        subtitle = "How many homes around you have verified, by area. Never who.",
                        onTap = onOpenVerifiedHomes,
                        modifier = Modifier.testTag("place.verifiedHomesNearby"),
                    )
                    PlaceHairline()
                    PlaceMessagesActionRow(
                        icon = PantopusIcon.Share,
                        title = "Invite homes near you",
                        subtitle = "Share a link that shows them their own address first.",
                        onTap = onInviteNeighbors,
                        modifier = Modifier.testTag("place.inviteNeighbors"),
                    )
                }
            }
        }
    }
}

// MARK: - Header

/**
 * Row one: the menu, "Your Place", where the person stands ([status]), then the bell and the chat button (founder
 * decision 2026-11-08). Row two: the address. With
 * [onOpenSwitcher] the address is the way to the person's homes (switch, add or manage them), with the whole width to
 * itself so it truncates less; without it (a saved address) the address is a plain line.
 */
@Composable
@Suppress("LongParameterList")
internal fun PlaceDashboardHeader(
    label: String,
    onOpenMenu: () -> Unit,
    onOpenNotifications: () -> Unit,
    unreadCount: Int,
    modifier: Modifier = Modifier,
    status: PlaceChipModel? = null,
    onOpenSwitcher: (() -> Unit)? = null,
    onAsk: (() -> Unit)? = null,
) {
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            NavigationMenuButton(onClick = onOpenMenu, testTag = "place.menu", modifier = Modifier.offset(x = (-12).dp))
            PlaceTitleAndStatus(status = status, modifier = Modifier.weight(1f).offset(x = (-8).dp))
            PlaceBellAndChat(unreadCount, onOpenNotifications, onAsk)
        }
        if (onOpenSwitcher != null) {
            PlaceAddressSwitcher(label = label, onClick = onOpenSwitcher)
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
                PantopusIconImage(
                    icon = PantopusIcon.MapPin,
                    contentDescription = null,
                    size = 14.dp,
                    strokeWidth = 2f,
                    tint = PantopusColors.appTextMuted,
                )
                Text(
                    text = label,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Medium,
                    color = PantopusColors.appTextSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/** A claim on the Home is in review. */
private val CLAIM_STATUS = PlaceChipModel(PlaceChipTone.WARNING, "In review", PantopusIcon.Clock)

/** Where the person stands at this Home. Guests and service providers aren't residents: no status. */
internal fun placeStatus(intel: PlaceIntelligence): PlaceChipModel? {
    if (intel.viewer?.role == "nonresident") return null
    return when (intel.tier) {
        PlaceTier.T4 -> PlaceChipModel(PlaceChipTone.SUCCESS, "Verified", PantopusIcon.ShieldCheck)
        PlaceTier.T3 -> PlaceChipModel(PlaceChipTone.WARNING, "Claimed", PantopusIcon.Home)
        else -> PlaceChipModel(PlaceChipTone.NEUTRAL, "Private setup", PantopusIcon.Home)
    }
}

private const val SWITCHER_HINT = "Switch home or add a home"

/** The address as the way to the person's homes: a map pin, the address on one line and a chevron, in a pill. */
@Composable
private fun PlaceAddressSwitcher(
    label: String,
    onClick: () -> Unit,
) {
    val pill = RoundedCornerShape(percent = 50)
    Row(
        modifier =
            Modifier
                // Outside the semantics below, which replace everything inside them.
                .testTag("place.addressSwitcher")
                .minimumInteractiveComponentSize()
                .clip(pill)
                .background(PantopusColors.appSurfaceSunken)
                .border(1.dp, PantopusColors.appBorder, pill)
                .clickable(onClickLabel = SWITCHER_HINT, role = Role.Button, onClick = onClick)
                // One element for TalkBack: the label names the homes and this address; the action label is the hint.
                .clearAndSetSemantics { contentDescription = "Your homes, $label" }
                .padding(horizontal = 10.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(5.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PantopusIconImage(
            icon = PantopusIcon.MapPin,
            contentDescription = null,
            size = 14.dp,
            strokeWidth = 2f,
            tint = PantopusColors.appTextSecondary,
        )
        Text(
            text = label,
            fontSize = 14.sp,
            fontWeight = FontWeight.Medium,
            color = PantopusColors.appText,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f, fill = false),
        )
        PantopusIconImage(
            icon = PantopusIcon.ChevronDown,
            contentDescription = null,
            size = 14.dp,
            strokeWidth = 2.25f,
            tint = PantopusColors.appTextSecondary,
        )
    }
}

/**
 * "Your Place" and where the person stands ([status]). With the menu on the row (founder decision 2026-11-08) a phone
 * may lack room for both whole: the chip shows its icon alone rather than cutting the title, as on iPhone.
 */
@Composable
private fun PlaceTitleAndStatus(
    status: PlaceChipModel?,
    modifier: Modifier = Modifier,
) {
    Layout(
        content = {
            Text(
                text = "Your Place",
                fontSize = 28.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.56).sp,
                lineHeight = 32.sp,
                color = PantopusColors.appText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.semantics { heading() },
            )
            status?.let {
                Box(modifier = Modifier.testTag("place.status")) { PlaceChip(it) }
                Box(modifier = Modifier.testTag("place.status")) { PlaceChip(it, iconOnly = true) }
            }
        },
        modifier = modifier,
    ) { measurables, constraints ->
        val gap = Spacing.s2.roundToPx()
        val loose = constraints.copy(minWidth = 0)
        val titleWidth = measurables[0].maxIntrinsicWidth(constraints.maxHeight)
        val full = measurables.getOrNull(1)?.measure(loose)
        val chip = if (full == null || titleWidth + gap + full.width <= constraints.maxWidth) full else measurables[2].measure(loose)
        val chipSpace = chip?.let { it.width + gap } ?: 0
        val title = measurables[0].measure(loose.copy(maxWidth = (constraints.maxWidth - chipSpace).coerceAtLeast(0)))
        val height = maxOf(title.height, chip?.height ?: 0)
        // At least the width the row hands over, so the pair starts at its leading edge rather than centered in it.
        layout((title.width + chipSpace).coerceAtLeast(constraints.minWidth), height) {
            title.placeRelative(0, (height - title.height) / 2)
            chip?.placeRelative(title.width + gap, (height - chip.height) / 2)
        }
    }
}

/**
 * The bell (with the unread dot) and the chat button, as every Place-tab root shows them at the top right (founder
 * decision 2026-11-08; the menu moved to the top left); on a Home, Ask Pantopus first.
 */
@Composable
internal fun PlaceBellAndChat(
    unreadCount: Int,
    onOpenNotifications: () -> Unit,
    onAsk: (() -> Unit)? = null,
) {
    Row {
        if (onAsk != null) {
            IconButton(
                onClick = onAsk,
                modifier = Modifier.size(Spacing.s12).guidanceAnchor(GuidanceTarget.Ask).testTag("place.askPantopus"),
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.Sparkles,
                    contentDescription = "Ask Pantopus",
                    size = Spacing.s5,
                    tint = PantopusColors.magic,
                )
            }
        }
        IconButton(
            onClick = onOpenNotifications,
            modifier =
                Modifier
                    .size(Spacing.s12)
                    .testTag("place.notifications")
                    .semantics { if (unreadCount > 0) stateDescription = "$unreadCount unread" },
        ) {
            Box {
                PantopusIconImage(
                    icon = PantopusIcon.Bell,
                    contentDescription = "Notifications",
                    size = Spacing.s5,
                    tint = PantopusColors.appText,
                )
                if (unreadCount > 0) {
                    Box(
                        modifier =
                            Modifier
                                .align(Alignment.TopEnd)
                                .offset(x = 2.dp, y = (-2).dp)
                                .size(8.dp)
                                .clip(CircleShape)
                                .background(PantopusColors.error)
                                .border(2.dp, PantopusColors.appSurface, CircleShape),
                    )
                }
            }
        }
        MessagesButton(testTag = "place.chat")
    }
}

/** A top bar with only the bell and menu, at the header's place, for a Place-tab root with no header of its own. */
@Composable
internal fun PlaceRootBar(
    unreadCount: Int,
    onOpenNotifications: () -> Unit,
    onOpenMenu: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        NavigationMenuButton(onClick = onOpenMenu, testTag = "place.menu")
        Spacer(modifier = Modifier.weight(1f))
        PlaceBellAndChat(unreadCount, onOpenNotifications)
    }
}

// MARK: - Verify banner

@Composable
fun PlaceVerifyBanner(
    onTap: () -> Unit,
    modifier: Modifier = Modifier,
    icon: PantopusIcon = PantopusIcon.ShieldCheck,
    message: String = "Verify your address to message homes near you and get your badge.",
    action: String = "Verify address",
) {
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(PantopusColors.infoBg)
                .border(1.dp, PantopusColors.primary200, RoundedCornerShape(16.dp))
                .clickable(onClick = onTap)
                .padding(vertical = 13.dp, horizontal = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier =
                Modifier
                    .size(38.dp)
                    .clip(RoundedCornerShape(11.dp))
                    .background(PantopusColors.primary100)
                    .border(1.dp, PantopusColors.primary200, RoundedCornerShape(11.dp)),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = icon,
                contentDescription = null,
                size = 20.dp,
                strokeWidth = 2f,
                tint = PantopusColors.primary600,
            )
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
                text = message,
                fontSize = 14.5.sp,
                fontWeight = FontWeight.SemiBold,
                lineHeight = 20.sp,
                letterSpacing = (-0.14).sp,
                color = PantopusColors.primary900,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = action,
                    fontSize = 13.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.primary600,
                )
                PantopusIconImage(
                    icon = PantopusIcon.ArrowRight,
                    contentDescription = null,
                    size = 14.dp,
                    strokeWidth = 2.5f,
                    tint = PantopusColors.primary600,
                )
            }
        }
        PantopusIconImage(
            icon = PantopusIcon.ChevronRight,
            contentDescription = null,
            size = 18.dp,
            strokeWidth = 2.25f,
            tint = PantopusColors.primary300,
        )
    }
}

// MARK: - Skeleton

@Composable
internal fun FullWidthShimmer(
    height: Dp,
    cornerRadius: Dp = 16.dp,
) {
    BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
        Shimmer(width = maxWidth, height = height, cornerRadius = cornerRadius)
    }
}

/**
 * The dashboard's loading geometry; [headerLeading] (the menu) and [headerActions] (the bell and chat button) sit where
 * the loaded header puts them.
 */
@Composable
internal fun PlaceDashboardSkeleton(
    headerActions: (@Composable () -> Unit)? = null,
    headerLeading: (@Composable () -> Unit)? = null,
) {
    Column(modifier = Modifier.fillMaxSize()) {
        Row(modifier = Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.Top) {
            headerLeading?.let { leading -> Box(modifier = Modifier.padding(top = 8.dp).offset(x = (-12).dp)) { leading() } }
            Column(
                modifier = Modifier.weight(1f).padding(horizontal = 2.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Shimmer(width = 150.dp, height = 26.dp)
                Shimmer(width = 190.dp, height = 14.dp)
            }
            headerActions?.let { actions -> Box(modifier = Modifier.padding(top = 8.dp, end = 2.dp)) { actions() } }
        }
        Column(modifier = Modifier.placeColumn().padding(horizontal = 16.dp)) {
            Spacer(modifier = Modifier.height(8.dp))
            FullWidthShimmer(height = 132.dp)
            Spacer(modifier = Modifier.height(20.dp))
            repeat(3) {
                Column(verticalArrangement = Arrangement.spacedBy(9.dp), modifier = Modifier.padding(bottom = 24.dp)) {
                    Shimmer(width = 90.dp, height = 11.dp)
                    FullWidthShimmer(height = 76.dp)
                    FullWidthShimmer(height = 76.dp)
                }
            }
        }
    }
}

/**
 * A place this account can't read (403): say so, without a retry, which could only repeat the
 * refusal. The same visual as [ErrorState] minus its button; the web says the same (#896).
 */
@Composable
internal fun PlaceDeniedState(modifier: Modifier = Modifier) {
    EmptyState(
        icon = PantopusIcon.AlertCircle,
        headline = "This place isn't available",
        subcopy = "You don't have permission to view this place.",
        modifier = modifier,
    )
}

/** Guidance card 26's “Verify address” opens the same sheet as Your Place's own button, once the dashboard shows. */
@Composable
private fun GuidanceVerifyAction(
    ready: Boolean,
    onVerify: () -> Unit,
) {
    val guidance = LocalGuidance.current
    LaunchedEffect(guidance?.action, ready) {
        if (ready && guidance?.takeAction(GuidanceAction.Verify) == true) onVerify()
    }
}
