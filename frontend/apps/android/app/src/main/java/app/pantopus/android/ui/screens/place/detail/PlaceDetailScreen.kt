package app.pantopus.android.ui.screens.place.detail

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.ai.AIScreenContext
import app.pantopus.android.data.api.models.place.PlaceBand
import app.pantopus.android.data.api.models.place.PlaceIntelligence
import app.pantopus.android.data.api.models.place.PlaceSectionAccess
import app.pantopus.android.data.api.models.place.PlaceSectionEnvelope
import app.pantopus.android.data.api.models.place.PlaceSectionId
import app.pantopus.android.data.api.models.place.PlaceSectionStatus
import app.pantopus.android.data.api.models.place.PlaceTier
import app.pantopus.android.data.store.StoreKind
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.ErrorState
import app.pantopus.android.ui.components.RefreshFailedLine
import app.pantopus.android.ui.components.RefreshOnStoreChange
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.homes.HomeCopyLifecycle
import app.pantopus.android.ui.screens.mailbox.cards.activity
import app.pantopus.android.ui.screens.place.FullWidthShimmer
import app.pantopus.android.ui.screens.place.LocalPlaceZone
import app.pantopus.android.ui.screens.place.PlaceDeniedState
import app.pantopus.android.ui.screens.place.PlaceDetailGroup
import app.pantopus.android.ui.screens.place.PlacePresentation
import app.pantopus.android.ui.screens.place.PlaceSectionReading
import app.pantopus.android.ui.screens.place.components.PlaceLockedCard
import app.pantopus.android.ui.screens.place.components.PlaceSectionCard
import app.pantopus.android.ui.screens.place.components.PlaceSectionCardState
import app.pantopus.android.ui.screens.place.components.placeColumn
import app.pantopus.android.ui.screens.place.leavesOut
import app.pantopus.android.ui.screens.place.verifiesFirst
import app.pantopus.android.ui.screens.place.verify.PlaceVerifyMethod
import app.pantopus.android.ui.screens.place.verify.PlaceVerifySheet
import app.pantopus.android.ui.screens.place.verify.rememberVerifyOptions
import app.pantopus.android.ui.screens.root.PullToRefreshUnderHeader
import app.pantopus.android.ui.screens.root.ScrollAwayHeaderLayout
import app.pantopus.android.ui.screens.root.ScrollAwayHeaderPage
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon

/**
 * The Place group-detail container (W2.3) — sticky header + a scroll of
 * the group's sections in the designed detail layouts. Parity twin of
 * iOS `PlaceDetailView`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
@Suppress("LongParameterList")
fun PlaceDetailScreen(
    onBack: () -> Unit,
    onOpenBallot: () -> Unit = onBack,
    onStartVerify: ((PlaceVerifyMethod) -> Unit)? = null,
    // The status of a residency document already in review (the Waiting Room).
    onOpenVerificationStatus: (() -> Unit)? = null,
    // Ask Pantopus about this section (AI assistant phase 1); null hides the button.
    onAsk: ((AIScreenContext) -> Unit)? = null,
    // Today's Share: "Or share in Pantopus" (Post to Pulse, Send in a chat); null leaves them out.
    skyShare: SkySharePantopus? = null,
    // Today at this address: the pickup editor opened for tip card 16, and the saved box's "See it in Today".
    pickup: PickupJourney = PickupJourney(),
    // "Tax appeal" for this Home, from Money signals; null where the page has no Home.
    onOpenTaxAppeal: (() -> Unit)? = null,
    viewModel: PlaceDetailViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val refreshing by viewModel.refreshing.collectAsStateWithLifecycle()
    val reading by viewModel.reading.collectAsStateWithLifecycle()
    val refreshNotice by viewModel.refreshNotice.collectAsStateWithLifecycle()
    PlaceDetailReads(viewModel)
    // A locked section's "Verify address" opens the same verify sheet as the dashboard.
    var showVerify by rememberSaveable { mutableStateOf(false) }
    val verify: (() -> Unit)? = onStartVerify?.let { { showVerify = true } }
    val proofHomeId = viewModel.calendarHomeId.takeIf { viewModel.group in MAIL_LEVEL_GROUPS }
    val neededProof = rememberNeededProof(proofHomeId, onStartVerify, onOpenVerificationStatus)

    // The section scrolls under its header, which slides away while it scrolls down and comes back near the top (founder
    // request 2026-11-07, as on iPhone). The refresh line under the header stays.
    ScrollAwayHeaderLayout(
        header = {
            PlaceDetailHeader(
                title = viewModel.group.title,
                address =
                    (state as? PlaceDetailUiState.Loaded)?.intelligence?.place?.let {
                        if (viewModel.savedPlaceId != null) it.label else placeDetailAddress(it)
                    }.orEmpty(),
                onBack = onBack,
                onAsk = onAsk?.let { ask -> askAboutSection(viewModel, ask) },
            )
        },
        modifier = Modifier.fillMaxSize().background(PantopusColors.appBg),
        pinned = refreshNotice?.let { notice -> @Composable { RefreshFailedLine(notice, Modifier.padding(horizontal = 16.dp)) } },
    ) { top ->
        PullToRefreshUnderHeader(isRefreshing = refreshing, onRefresh = viewModel::refresh, top = top, modifier = Modifier.fillMaxSize()) {
            when (val current = state) {
                PlaceDetailUiState.Loading -> Box(Modifier.fillMaxSize().padding(top = top)) { PlaceDetailSkeleton() }
                is PlaceDetailUiState.Error ->
                    Box(Modifier.fillMaxSize().padding(top = top)) {
                        if (current.denied) {
                            PlaceDeniedState()
                        } else {
                            ErrorState(message = current.message, onRetry = viewModel::refresh)
                        }
                    }
                is PlaceDetailUiState.Loaded ->
                    CompositionLocalProvider(LocalPlaceDetailTaxAppeal provides onOpenTaxAppeal) {
                        LoadedDetail(
                            current = current,
                            viewModel = viewModel,
                            verify = verify,
                            neededProof = neededProof,
                            reading = reading,
                            onBack = onBack,
                            onOpenBallot = onOpenBallot,
                            onAsk = onAsk?.let { ask -> askAboutSection(viewModel, ask) },
                            top = top,
                            skyShare = skyShare,
                            pickup = pickup,
                        )
                    }
            }
        }
    }
    if (showVerify && onStartVerify != null) {
        PlaceVerifySheet(
            address = (state as? PlaceDetailUiState.Loaded)?.intelligence?.place?.label.orEmpty(),
            homeId = viewModel.calendarHomeId,
            onStart = { method ->
                showVerify = false
                onStartVerify(method)
            },
            onDismiss = { showVerify = false },
            onOpenDocumentStatus =
                onOpenVerificationStatus?.let { open ->
                    {
                        showVerify = false
                        open()
                    }
                },
        )
    }
}

@Composable
@Suppress("LongParameterList")
private fun LoadedDetail(
    current: PlaceDetailUiState.Loaded,
    viewModel: PlaceDetailViewModel,
    verify: (() -> Unit)?,
    /** The proof a person verified by a fast check still needs (null for everyone else). */
    neededProof: PlaceNeededProof?,
    reading: Boolean,
    onBack: () -> Unit,
    onOpenBallot: () -> Unit,
    /** Ask Pantopus about this page ("Add or correct an install year" on Your home). */
    onAsk: (() -> Unit)?,
    /** The header drawn over the top of the page: its first card starts below it. */
    top: Dp,
    skyShare: SkySharePantopus?,
    pickup: PickupJourney,
) {
    if (viewModel.savedPlaceId != null &&
        (!viewModel.group.supportsSavedPlace || current.intelligence.groups.none { it.groupId in viewModel.group.groups })
    ) {
        EmptyState(
            icon = PantopusIcon.MapPin,
            headline = "Details aren't available for this address yet.",
            subcopy = "Return to your Place to see its available public information.",
            modifier = Modifier.padding(top = top),
            ctaTitle = "Back to your Place",
            onCta = onBack,
        )
    } else if (current.intelligence.leavesOut(viewModel.group)) {
        // The server leaves out what doesn't apply to this viewer;
        // a link to it gets a straight answer, not empty cards.
        Box(Modifier.fillMaxSize().padding(top = top)) {
            PlaceNotForViewerState(group = viewModel.group, role = current.intelligence.viewer?.role, onBack = onBack)
        }
    } else {
        val scroll = rememberScrollState()
        ScrollAwayHeaderPage(scroll)
        Column(
            modifier =
                Modifier
                    .fillMaxSize()
                    .verticalScroll(scroll)
                    .padding(top = top)
                    .placeColumn()
                    .padding(horizontal = 16.dp),
        ) {
            // Guests and service providers can't verify this address: no verify action.
            val detailVerify = verify.takeUnless { current.intelligence.nonResidentViewer }
            CompositionLocalProvider(
                LocalPlaceDetailRetry provides viewModel::refresh,
                LocalPlaceDetailVerify provides detailVerify,
                LocalPlaceDetailNeededProof provides neededProof.takeUnless { current.intelligence.nonResidentViewer },
                LocalPlaceDetailVerifiesFirst provides current.intelligence.verifiesFirst,
                LocalPlaceZone provides current.intelligence.homeZone,
            ) {
                GroupContent(
                    group = viewModel.group,
                    intel = current.intelligence,
                    viewModel = viewModel,
                    onOpenBallot = onOpenBallot,
                    onAsk = onAsk,
                    // A Home's copy counts for its 30 minutes even when a re-read failed; a saved place's as Today's does.
                    alertsCheck = alertsCheck(current, reading, failed = viewModel.savedPlaceId != null && current.refreshFailed),
                    skyShare = skyShare,
                    pickup = pickup,
                )
            }
            Spacer(modifier = Modifier.height(40.dp))
        }
    }
}

@Composable
@Suppress("LongParameterList")
private fun GroupContent(
    group: PlaceDetailGroup,
    intel: PlaceIntelligence,
    viewModel: PlaceDetailViewModel,
    onOpenBallot: () -> Unit,
    onAsk: (() -> Unit)?,
    alertsCheck: TodayAlertsCheck,
    skyShare: SkySharePantopus?,
    pickup: PickupJourney,
) {
    when (group) {
        // This page opens over the Place dashboard, where the ballot card is.
        PlaceDetailGroup.TODAY ->
            PlaceTodayDetailContent(
                intel,
                viewModel.takeIf { it.savedPlaceId == null && !intel.claimView },
                onOpenBallot = onOpenBallot,
                alertsCheck = alertsCheck,
                // "See it in Today" is left out when the Today tab shows another Home.
                tab =
                    TodayTabParts(
                        skyShare = skyShare,
                        pickup = pickup.copy(onSeeInToday = pickup.onSeeInToday?.takeIf { viewModel.isTodaysHome }),
                    ),
            )
        PlaceDetailGroup.YOUR_HOME -> PlaceHomeDetailContent(intel, onCorrectYear = onAsk, mortgage = viewModel.drafts.mortgage)
        PlaceDetailGroup.RISK -> PlaceRiskDetailContent(intel, viewModel)
        PlaceDetailGroup.BLOCK -> PlaceBlockDetailContent(intel, viewModel)
        PlaceDetailGroup.MONEY -> PlaceMoneyDetailContent(intel, viewModel)
        PlaceDetailGroup.CIVIC -> PlaceCivicDetailContent(intel)
        PlaceDetailGroup.IDENTITY -> PlaceIdentityDetailContent(intel, viewModel)
    }
}

/** The page is read on entry, on every return and when a change concerns it. Turning the phone isn't leaving it. */
@Composable
private fun PlaceDetailReads(viewModel: PlaceDetailViewModel) {
    val activity = LocalContext.current.activity()
    HomeCopyLifecycle(viewModel::load, { if (activity?.isChangingConfigurations != true) viewModel.suspendContent() })
    RefreshOnStoreChange(viewModel::recheck)
}

/** An alert check past 30 minutes must never turn into a stale all-clear. */
@Composable
private fun alertsCheck(
    current: PlaceDetailUiState.Loaded,
    reading: Boolean,
    failed: Boolean,
): TodayAlertsCheck {
    val age = rememberMinuteClock().toInstant().toEpochMilli() - (current.fetchedAt ?: 0L)
    return when {
        !failed && age <= StoreKind.TODAY_ALERTS.maxShownAgeMs -> TodayAlertsCheck.CURRENT
        reading -> TodayAlertsCheck.CHECKING
        else -> TodayAlertsCheck.UNAVAILABLE
    }
}

@Composable
private fun PlaceDetailSkeleton() {
    Column(
        modifier = Modifier.fillMaxSize().placeColumn().padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Spacer(modifier = Modifier.height(26.dp))
        Shimmer(width = 96.dp, height = 11.dp)
        repeat(3) { FullWidthShimmer(height = 96.dp, cornerRadius = 16.dp) }
    }
}

/** The detail page's re-read, the default "Try again" for its fallback cards. */
val LocalPlaceDetailRetry = staticCompositionLocalOf<(() -> Unit)?> { null }

/** Opens the verify sheet: the tap for a locked section's "Verify address" (null where no flow is wired). */
val LocalPlaceDetailVerify = staticCompositionLocalOf<(() -> Unit)?> { null }

/** Opens Tax appeal for this Home, from Money signals' property tax (null where the page has no Home). */
val LocalPlaceDetailTaxAppeal = staticCompositionLocalOf<(() -> Unit)?> { null }

/** The proof a fast check doesn't give: what to say, and the page that takes it or shows where it stands. */
class PlaceNeededProof(
    val reason: String,
    val cta: String,
    val open: (() -> Unit)?,
)

/**
 * That proof for a person verified by a fast check (FASTVERIFY) at [homeId]: the mailed code or, while no postcard can
 * be sent, a document a person checks. The mail-level cards offer it in place of their forms. Null when none is needed,
 * when neither way is on offer, and with no [homeId] or no flows to open.
 */
@Composable
private fun rememberNeededProof(
    homeId: String?,
    onStartVerify: ((PlaceVerifyMethod) -> Unit)?,
    onOpenStatus: (() -> Unit)?,
): PlaceNeededProof? {
    val options = rememberVerifyOptions(homeId.takeIf { onStartVerify != null })
    return remember(options, onStartVerify, onOpenStatus) {
        when {
            options?.isFast != true || onStartVerify == null -> null
            options.available("mail") != null ->
                PlaceNeededProof("This needs a mailed code. Ask for the postcard in Place.", "Mail me a code") {
                    onStartVerify(PlaceVerifyMethod.MAIL)
                }
            options.available("document") != null ->
                PlaceNeededProof(
                    "This opens once a person at Pantopus has checked a document with your name and this address.",
                    "Add a document",
                ) { onStartVerify(PlaceVerifyMethod.DOCUMENT) }
            // The verify sheet's words for a document that waits on a reviewer.
            options.option("document")?.reason == "IN_REVIEW" ->
                PlaceNeededProof(
                    "A person is reviewing your document. You'll get a notification when it's decided.",
                    "Check status",
                    onOpenStatus,
                )
            else -> null
        }
    }
}

/**
 * What a person verified by a fast check still needs (FASTVERIFY SPEC sections 1 and 2) for residency letters and
 * passes, Block founders, the fridge card and the rate watch. Null for everyone else, and while the server doesn't
 * offer the verify options: the cards are then today's.
 */
val LocalPlaceDetailNeededProof = staticCompositionLocalOf<PlaceNeededProof?> { null }

/** The detail pages that hold a mail-level card: only they read the verify options. */
private val MAIL_LEVEL_GROUPS = setOf(PlaceDetailGroup.IDENTITY, PlaceDetailGroup.BLOCK, PlaceDetailGroup.RISK, PlaceDetailGroup.MONEY)

/**
 * A mail-level card for a person verified by a fast check: the server refuses it (`MAIL_PROOF_REQUIRED`), so the card
 * says so and offers the proof, in place of a form or a "Try again" that can't work (SPEC section 6 words).
 */
@Composable
internal fun PlaceNeededProofCard(
    title: String,
    icon: PantopusIcon,
    proof: PlaceNeededProof,
) {
    PlaceLockedCard(title = title, reason = proof.reason, cta = proof.cta, icon = icon, onTap = proof.open)
}

/** The viewer set this Home up and hasn't verified it (T1): every lock is the verify step. */
val LocalPlaceDetailVerifiesFirst = staticCompositionLocalOf { false }

/** What a viewer is told on a detail page that isn't part of their view of a Home. */
@Composable
private fun PlaceNotForViewerState(
    group: PlaceDetailGroup,
    role: String?,
    onBack: () -> Unit,
) {
    val guest = role == "nonresident"
    EmptyState(
        icon = PantopusIcon.MapPin,
        headline =
            when {
                !guest -> "Money signals are for the owner or renter"
                group == PlaceDetailGroup.MONEY -> "Money signals are for the household"
                else -> "Home records are for the household"
            },
        subcopy =
            if (guest) {
                "Guests and service providers see this address's public information: today, risk and " +
                    "readiness, the block and civic details."
            } else {
                "Bill comparisons, rent and property-tax checks belong to whoever owns or rents this home. " +
                    "Your Place still shows the home's details, its risks and today's conditions."
            },
        ctaTitle = "Back to your Place",
        onCta = onBack,
        modifier = Modifier.testTag("place.detail.notForViewer"),
    )
}

/**
 * Guests and service providers can't verify this address (server `verify_available`), and neither can someone whose
 * claim is in review ([claimView]): their locks say who an item is for.
 */
internal val PlaceIntelligence.nonResidentViewer: Boolean
    get() = (tier == PlaceTier.T3 && verifyAvailable == false) || claimView

/**
 * Someone whose claim on this Home is in review sees its public view: T1 with no verify step and a viewer (a private
 * setup verifies by mail; a saved address has no viewer). They can't change the household's calendar either.
 */
internal val PlaceIntelligence.claimView: Boolean
    get() = tier == PlaceTier.T1 && verifyAvailable == false && viewer != null

/**
 * Fallback card for a section with no bespoke layout.
 *
 * [onRetry] is what makes the ERROR state's "Try again" a button rather
 * than a label: [PlaceSectionCard] always draws it, and a caller that
 * passes nothing ships a tap that does nothing. It defaults to the detail
 * page's re-read ([LocalPlaceDetailRetry]).
 */
@Composable
fun PlaceDetailFallbackCard(
    env: PlaceSectionEnvelope,
    onRetry: (() -> Unit)? = LocalPlaceDetailRetry.current,
) {
    val cfg = PlacePresentation.config(env.sectionId)
    if (env.access == PlaceSectionAccess.LOCKED) {
        // Before verification every lock is the verify-by-mail step; a lock
        // waiting on the ownership review (T3/T4) has nothing to tap.
        val verifiesFirst = LocalPlaceDetailVerifiesFirst.current
        PlaceLockedCard(
            title = cfg.title,
            reason = PlacePresentation.lockReason(env),
            cta = PlacePresentation.lockCta(env, verifiesFirst),
            icon = cfg.icon,
            onTap = LocalPlaceDetailVerify.current.takeIf { verifiesFirst || env.band == PlaceBand.D },
        )
        return
    }
    val cardState = PlacePresentation.cardState(env)
    val isLive = cardState == PlaceSectionCardState.LOADED || cardState == PlaceSectionCardState.STALE
    val zone = LocalPlaceZone.current
    val reading = if (isLive) PlacePresentation.reading(env, zone) else PlaceSectionReading()
    PlaceSectionCard(
        title = cfg.title,
        icon = cfg.icon,
        asOf = if (isLive) PlacePresentation.asOf(env, zone) else null,
        state = cardState,
        value = reading.value,
        caption = if (cardState == PlaceSectionCardState.UNAVAILABLE) env.unavailableReason else reading.caption,
        // Your home's gap is ours (no county records yet), never the area's: the server's sentence is the card's line.
        unavailableTitle = env.unavailableReason?.takeIf { env.sectionId == PlaceSectionId.YOUR_HOME },
        chip = reading.chip,
        statusDot = reading.statusDot,
        inline = false,
        onRetry = onRetry,
    )
}

fun PlaceSectionEnvelope.isLive(): Boolean = status == PlaceSectionStatus.READY || status == PlaceSectionStatus.STALE

/** Ask Pantopus about a section the assistant reads (contract section 6): not Identity. */
private fun askAboutSection(
    viewModel: PlaceDetailViewModel,
    ask: (AIScreenContext) -> Unit,
): (() -> Unit)? =
    if (viewModel.savedPlaceId != null || viewModel.group == PlaceDetailGroup.IDENTITY) {
        null
    } else {
        viewModel.calendarHomeId?.let { homeId ->
            { ask(AIScreenContext.place(homeId, viewModel.group.slug, viewModel.group.title)) }
        }
    }
