@file:Suppress("PackageNaming", "LongMethod", "LongParameterList", "MagicNumber", "UNUSED_PARAMETER", "UnusedParameter")
@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package app.pantopus.android.ui.screens.scheduling.invitee.discovery

import android.content.Context
import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.ErrorState
import app.pantopus.android.ui.screens.businesses.ways.OtherWaysDoors
import app.pantopus.android.ui.screens.businesses.ways.OtherWaysPage
import app.pantopus.android.ui.screens.scheduling._shared.BookedBusiness
import app.pantopus.android.ui.screens.scheduling._shared.PausedExpiredUnavailableState
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes
import app.pantopus.android.ui.screens.scheduling._shared.TerminalAction
import app.pantopus.android.ui.screens.scheduling.invitee.confirm.InviteeConfirmFlow
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

const val BOOKER_LANDING_TAG = "bookerLandingScreen"

/**
 * C5 Booking landing — the routed `book/:slug` (and one-off `book/o/:token`)
 * destination. Coordinates the public flow locally: landing → slot picker → A6's
 * confirm/checkout (no extra global route).
 *
 * The composable signature (`slug`/`oneOffToken`/`onBack`/`onNavigate`) is the
 * frozen A0 contract; the args are read from `SavedStateHandle` by the VM.
 */
@Composable
fun BookerLandingScreen(
    slug: String? = null,
    oneOffToken: String? = null,
    onBack: () -> Unit = {},
    onNavigate: (String) -> Unit = {},
    onMessage: (BookedBusiness) -> Unit = {},
    /** Opens a booking just made, on its own page. */
    onManage: (String) -> Unit = { token -> onNavigate(SchedulingRoutes.manageBooking(token)) },
    /** Where the other ways lead, while the service can't be booked. */
    otherWays: OtherWaysDoors = OtherWaysDoors(),
    viewModel: BookerLandingViewModel = hiltViewModel(),
) {
    LaunchedEffect(Unit) { viewModel.start() }
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current

    // When set, the slot picker or the booking takes over the route.
    val activeArgs by viewModel.picking.collectAsStateWithLifecycle()
    val confirmArgs by viewModel.confirming.collectAsStateWithLifecycle()
    val interrupted by viewModel.interrupted.collectAsStateWithLifecycle()
    LaunchedEffect(interrupted) {
        interrupted?.let {
            if (viewModel.interruptedOpened(it)) onManage(it)
        }
    }
    // A page opened for one service goes straight to its times, and Back from them leaves the page.
    val straightToTimes = viewModel.isOneOff || viewModel.service != null

    val confirming = confirmArgs
    val picking = activeArgs
    val cannotBook = state as? BookerLandingUiState.CannotBook
    if (confirming != null) {
        InviteeConfirmFlow(
            args = confirming,
            onClose = viewModel::leaveConfirming,
            onReviewTerms = viewModel::reviewChangedTerms,
            onDone = onBack,
            onManage = onManage,
            onMessage = onMessage,
            onMyBookings = { onNavigate(SchedulingRoutes.MY_BOOKINGS) },
            onPaying = viewModel::paying,
        )
    } else if (picking != null) {
        val leavePicker: () -> Unit = { if (straightToTimes) onBack() else viewModel.pick(null) }
        BackHandler(onBack = leavePicker)
        SlotPickerScreen(
            args = picking,
            onBack = leavePicker,
            onContinue = viewModel::confirm,
            onOpeningGone = { viewModel.load(withoutOpening = true) },
            onOtherWays = viewModel::cannotBook,
        )
    } else if (cannotBook != null) {
        val leave: () -> Unit = { if (straightToTimes) onBack() else viewModel.refresh() }
        BackHandler(onBack = leave)
        OtherWaysPage(other = cannotBook.other, doors = otherWays, onBack = leave)
    } else {
        BookerLandingBody(
            state = state,
            onShare = { url -> context.shareLink(url) },
            onPickEventType = { row ->
                (state as? BookerLandingUiState.Landing)?.let { viewModel.pick(viewModel.pickerArgsFor(row, it)) }
            },
            onPickPackage = { onNavigate(viewModel.buyRoute(it)) },
            onRetry = { viewModel.load() },
            onTerminalBack = onBack,
        )
        // One-off links skip the landing list and go straight to the picker.
        val direct = state as? BookerLandingUiState.DirectPicker
        LaunchedEffect(direct) {
            if (direct != null) viewModel.pick(viewModel.oneOffPickerArgs(direct.eventType))
        }
        LaunchedEffect(state) {
            val landing = (state as? BookerLandingUiState.Landing)?.takeUnless { it.isPaused }
            val row = landing?.eventTypes?.firstOrNull { it.slug == viewModel.service }
            if (landing != null && row != null) viewModel.pick(viewModel.pickerArgsFor(row, landing))
        }
    }
}

@Composable
private fun BookerLandingBody(
    state: BookerLandingUiState,
    onShare: (String) -> Unit,
    onPickEventType: (EventTypeRowUi) -> Unit,
    onPickPackage: (PackageRowUi) -> Unit,
    onRetry: () -> Unit,
    onTerminalBack: () -> Unit,
) {
    when (state) {
        is BookerLandingUiState.Loading ->
            LandingLoadingSkeleton(modifier = Modifier.fillMaxSize().testTag(BOOKER_LANDING_TAG))
        BookerLandingUiState.ProviderChanged ->
            ErrorState(
                headline = "Check the service again",
                message = LinkedOpening.PROVIDER_CHANGED,
                retryTitle = "Back to My bookings",
                onRetry = onTerminalBack,
                modifier = Modifier.fillMaxSize(),
            )
        is BookerLandingUiState.Error ->
            ErrorState(message = state.message, onRetry = onRetry, modifier = Modifier.fillMaxSize())
        is BookerLandingUiState.Terminal ->
            PausedExpiredUnavailableState(
                state = state.state,
                primaryAction = TerminalAction(label = "Go back", onClick = onTerminalBack),
            )
        // It has a page of its own (`OtherWaysPage`).
        is BookerLandingUiState.CannotBook -> Unit
        is BookerLandingUiState.DirectPicker -> {
            // Transition to the picker is driven by a LaunchedEffect in the caller;
            // render the skeleton in the meantime.
            LandingLoadingSkeleton(modifier = Modifier.fillMaxSize())
        }
        is BookerLandingUiState.Landing ->
            LandingLoaded(state = state, onShare = onShare, onPickEventType = onPickEventType, onPickPackage = onPickPackage)
    }
}

@Composable
private fun LandingLoaded(
    state: BookerLandingUiState.Landing,
    onShare: (String) -> Unit,
    onPickEventType: (EventTypeRowUi) -> Unit,
    onPickPackage: (PackageRowUi) -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .background(PantopusColors.appBg)
                .verticalScroll(rememberScrollState())
                .testTag(BOOKER_LANDING_TAG),
    ) {
        PillarBanner(pillar = state.pillar)
        LandingHeaderCard(
            pillar = state.pillar,
            hostName = state.hostName,
            initials = state.initials,
            headline = state.headline,
            blurb = state.blurb,
            onShare = { onShare(state.shareUrl) },
        )
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s3),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            if (state.openingGone) OpeningGoneNote(modifier = Modifier.padding(top = Spacing.s2))
            when {
                state.isPaused -> LandingPausedCard(hostName = state.hostName)
                state.eventTypes.isEmpty() -> LandingEmptyCard(hostName = state.hostName)
                else -> {
                    // The section label sits with the list only — the paused/empty
                    // cards in the spec stand alone with no overline above them.
                    SectionOverline(text = "Book a time", modifier = Modifier.padding(top = Spacing.s2))
                    state.eventTypes.forEach { row ->
                        EventTypeRow(row = row, onClick = { onPickEventType(row) })
                    }
                    if (state.eventTypes.size == 1) {
                        SingleTypeNote()
                    }
                    if (state.packages.isNotEmpty()) {
                        SectionOverline(text = "Packages", modifier = Modifier.padding(top = Spacing.s3))
                        state.packages.forEach { PackageRow(row = it, onClick = { onPickPackage(it) }) }
                    }
                }
            }
        }
        // The design's "Open in the app" and "View profile" have nothing to open from here, so they aren't drawn.
        LandingFooter()
    }
}

/** The "going straight to pick a time" note shown for a single-type page. */
@Composable
private fun SingleTypeNote() {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(top = Spacing.s1)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.primary50)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.ArrowRight,
            contentDescription = null,
            size = 14.dp,
            tint = PantopusColors.primary600,
        )
        Text(
            text = "Going straight to pick a time.",
            style = PantopusTextStyle.caption,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.primary700,
        )
    }
}

/** Fire the system share sheet with the public booking link. */
private fun Context.shareLink(url: String) {
    if (url.isBlank()) return
    val send =
        Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, url)
        }
    runCatching { startActivity(Intent.createChooser(send, null)) }
}
