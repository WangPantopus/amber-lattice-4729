@file:Suppress("LongMethod", "LongParameterList", "MagicNumber", "PackageNaming", "TooManyFunctions", "UnusedPrivateMember")

package app.pantopus.android.ui.screens.support_trains.detail

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.perf.ReportContentShown
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.RefreshFailedLine
import app.pantopus.android.ui.components.RefreshNotice
import app.pantopus.android.ui.components.RefreshOnStoreChange
import app.pantopus.android.ui.components.SlotCalendar
import app.pantopus.android.ui.components.SlotCalendarState
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastAppearance
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.components.toastDurationMillis
import app.pantopus.android.ui.screens.homes.HomeCopyLifecycle
import app.pantopus.android.ui.screens.inbox.items.ShareMenu
import app.pantopus.android.ui.screens.support_trains.detail.components.RecipientCard
import app.pantopus.android.ui.screens.support_trains.detail.components.SlotRow
import app.pantopus.android.ui.screens.support_trains.detail.components.TypeDatesCard
import app.pantopus.android.ui.screens.support_trains.reserve.ReserveSheetDraft
import app.pantopus.android.ui.screens.support_trains.reserve.ReserveSlotSheet
import app.pantopus.android.ui.screens.support_trains.reserve.rememberReserveSheetDraft
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusElevations
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import app.pantopus.android.ui.theme.pantopusShadow
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * A10.9 — Participant-facing Support Train detail screen.
 *
 * Hilt entry point. Reads the train id from [SavedStateHandle] via
 * the view-model, drives the four-state machine (loading / loaded /
 * error), and surfaces the same callbacks as the iOS shell — back,
 * share, sign-up, edit-slot, send-card, join-as-backup, message-host,
 * open-manage (organizer dock overflow).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SupportTrainDetailScreen(
    actions: SupportTrainDetailActions = SupportTrainDetailActions(),
    isOrganizer: Boolean = false,
    viewModel: SupportTrainDetailViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val action by viewModel.action.collectAsStateWithLifecycle()
    val refreshNotice by viewModel.refreshNotice.collectAsStateWithLifecycle()
    val refreshing by viewModel.refreshing.collectAsStateWithLifecycle()
    HomeCopyLifecycle(viewModel::load, viewModel::suspendContent)
    RefreshOnStoreChange(viewModel::refreshFromSignal)
    LaunchedEffect(action.toast) {
        if (action.toast != null) {
            delay(toastDurationMillis(action.toast.orEmpty(), minimumMillis = TOAST_MILLIS))
            viewModel.acknowledgeToast()
        }
    }

    var reporting by rememberSaveable { mutableStateOf(false) }
    ReportContentShown("support-train", state is SupportTrainDetailUiState.Loaded)
    PullToRefreshBox(isRefreshing = refreshing, onRefresh = viewModel::refresh, modifier = Modifier.fillMaxSize()) {
        SupportTrainDetailContentLayout(
            state = state,
            isOrganizer = isOrganizer,
            actions =
                actions.copy(
                    // S1 — the reserve sheet is owned by this screen; the
                    // host's `onSignUp` stays wired for analytics / nav.
                    onSignUp = {
                        viewModel.startReserve()
                        actions.onSignUp()
                    },
                    onReport = { reporting = true },
                ),
            onRetry = { viewModel.refresh() },
            isSubmitting = action.isSubmitting,
            refreshNotice = refreshNotice,
            onReserveSlot = { slotId -> viewModel.startReserve(slotId) },
            onMarkDelivered = { viewModel.markDelivered(it) },
            onConfirmDelivery = { viewModel.confirmDelivery(it) },
            onRequestLeave = { viewModel.requestLeave(it) },
        )

        action.toast?.let { toast ->
            Box(
                modifier = Modifier.fillMaxSize().padding(bottom = Spacing.s12),
                contentAlignment = Alignment.BottomCenter,
            ) {
                Toast(
                    text = toast,
                    appearance =
                        ToastAppearance(
                            background = PantopusColors.appText,
                            foreground = PantopusColors.appTextInverse,
                            textStyle = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
                        ),
                    modifier =
                        Modifier
                            .testTag("supportTrainDetailToast"),
                )
            }
        }
    }

    val loaded = state as? SupportTrainDetailUiState.Loaded
    loaded?.content?.trainId?.takeIf { reporting }?.let { id ->
        SupportTrainReportSheet(trainId = id, onSaid = viewModel::say, onClose = { reporting = false })
    }
    val reserveSheet = action.reserveSheet
    // The sheet's draft is held here, outside the sheet's own window and outside the loaded check: after a rotation or
    // theme change the screen reloads, so the sheet leaves and comes back, and the draft has to outlive that. Each
    // opening of the sheet starts a new draft.
    val reserveDraft = rememberReserveSheetDraft(reserveSheet?.slotId, sheetKey = reserveSheet)
    if (reserveSheet != null && loaded?.content?.privateDetailsAvailable == true) {
        GuardedReserveSheet(draft = reserveDraft, onClose = { viewModel.dismissReserve() }) {
            ReserveSlotSheet(
                preselectedSlotId = reserveSheet.slotId,
                options = loaded.content.reserveOptions,
                context = loaded.content.reserveContext,
                isSubmitting = action.isSubmitting,
                onSubmit = { slotId, body, done -> viewModel.reserve(slotId, body, done) },
                onClose = { viewModel.dismissReserve() },
                draft = reserveDraft,
            )
        }
    }

    action.pendingLeave?.let { row ->
        AlertDialog(
            onDismissRequest = { viewModel.dismissLeave() },
            title = { Text("Leave this slot?") },
            text = {
                Text(
                    "Leave ${row.title} on ${row.dayLabel} ${row.dateLabel}? " +
                        "This reopens the date for someone else.",
                )
            },
            confirmButton = {
                TextButton(onClick = { row.reservationId?.let { viewModel.leaveSlot(it) } }) {
                    Text("Leave slot", color = PantopusColors.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { viewModel.dismissLeave() }) { Text("Keep signup") }
            },
            modifier = Modifier.testTag("supportTrainLeaveSlotDialog"),
        )
    }

    action.pendingEarlyDelivery?.let { row ->
        AlertDialog(
            onDismissRequest = { viewModel.dismissEarlyDelivery() },
            title = { Text("Mark delivered early?") },
            text = {
                Text(
                    "This slot is for ${row.slotDayLabel ?: "a later day"}. " +
                        "The organizer will be told it was delivered.",
                )
            },
            confirmButton = {
                TextButton(onClick = { viewModel.confirmEarlyDelivery() }) { Text("Mark delivered") }
            },
            dismissButton = {
                TextButton(onClick = { viewModel.dismissEarlyDelivery() }) { Text("Not yet") }
            },
            modifier = Modifier.testTag("supportTrainEarlyDeliveryDialog"),
        )
    }

    action.error?.let { message ->
        AlertDialog(
            onDismissRequest = { viewModel.acknowledgeError() },
            title = {
                Text(
                    if (message == SupportTrainDetailViewModel.NO_OPEN_DATES_NOTICE) "No open dates" else "Something went wrong",
                )
            },
            text = { Text(message) },
            confirmButton = {
                TextButton(onClick = { viewModel.acknowledgeError() }) { Text("OK") }
            },
            modifier = Modifier.testTag("supportTrainDetailErrorDialog"),
        )
    }
}

private const val TOAST_MILLIS = 2_500L

data class SupportTrainDetailActions(
    val onBack: () -> Unit = {},
    /** Organizers only; null hides "Manage signups". */
    val onOpenManage: (() -> Unit)? = null,
    val onShare: () -> Unit = {},
    val onSignUp: () -> Unit = {},
    /** The helper's own signup's Edit (B1); null hides it. */
    val onEditSlot: ((SlotRowContent) -> Unit)? = null,
    /** Null hides the controls: neither has a backend route yet. */
    val onSendCard: (() -> Unit)? = null,
    val onJoinAsBackup: (() -> Unit)? = null,
    /** Opens a chat with the train's organizer. Null hides "Message the host". */
    val onMessageHost: ((HostedByFooter) -> Unit)? = null,
    /** Opens the train's group chat (room id, train title); shown only to people in it. */
    val onOpenChat: ((roomId: String, title: String) -> Unit)? = null,
    /** Opens a person's profile (the host's, from their photo). */
    val onOpenProfile: ((String) -> Unit)? = null,
    /** Asks what is wrong with somebody else's train. Null hides "Report". */
    val onReport: (() -> Unit)? = null,
)

/**
 * The helper sign-up sheet. Once the helper has chosen how they'll help or typed something, dragging the sheet down,
 * tapping outside it or pressing Back asks "Discard your progress?" instead of dropping it; the sheet's own X closes it
 * without asking, and so does a sheet with nothing entered or one that already signed up.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun GuardedReserveSheet(
    draft: ReserveSheetDraft,
    onClose: () -> Unit,
    content: @Composable () -> Unit,
) {
    var askDiscard by remember(draft) { mutableStateOf(false) }
    val confirmValueChange =
        remember(draft) {
            { target: SheetValue ->
                val keep = target == SheetValue.Hidden && draft.hasEnteredInput
                if (keep) askDiscard = true
                !keep
            }
        }
    ModalBottomSheet(
        onDismissRequest = { if (draft.hasEnteredInput) askDiscard = true else onClose() },
        sheetState =
            rememberModalBottomSheetState(
                skipPartiallyExpanded = true,
                confirmValueChange = confirmValueChange,
            ),
        containerColor = PantopusColors.appBg,
        // The sheet is a window of its own: the keyboard rules go with it.
        modifier = Modifier.sheetKeyboardRules(),
    ) {
        content()
    }
    if (askDiscard) {
        AlertDialog(
            onDismissRequest = { askDiscard = false },
            title = { Text("Discard your progress?") },
            text = { Text("You'll lose what you've entered so far.") },
            confirmButton = {
                TextButton(
                    onClick = {
                        askDiscard = false
                        onClose()
                    },
                ) {
                    Text("Discard", color = PantopusColors.error)
                }
            },
            dismissButton = { TextButton(onClick = { askDiscard = false }) { Text("Keep going") } },
            modifier = Modifier.testTag("supportTrainReserveDiscardDialog"),
        )
    }
}

/**
 * Stateless layout. Used by previews + Paparazzi snapshot baselines —
 * the VM is injected from the public composable above.
 */
@Composable
internal fun SupportTrainDetailContentLayout(
    state: SupportTrainDetailUiState,
    isOrganizer: Boolean = false,
    actions: SupportTrainDetailActions = SupportTrainDetailActions(),
    onRetry: () -> Unit = {},
    isSubmitting: Boolean = false,
    onReserveSlot: (String?) -> Unit = {},
    onMarkDelivered: (String) -> Unit = {},
    onConfirmDelivery: (String) -> Unit = {},
    onRequestLeave: (SlotRowContent) -> Unit = {},
    refreshNotice: RefreshNotice? = null,
) {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .background(PantopusColors.appBg)
                .testTag("supportTrainDetail"),
    ) {
        val loaded = (state as? SupportTrainDetailUiState.Loaded)?.content
        // The organizer flag also comes from the loaded train, so hosts that
        // can't know the viewer's role still show Manage.
        val viewerIsOrganizer = loaded?.privateDetailsAvailable == true && (isOrganizer || loaded.viewerRole.isOrganizer)
        val messageHost =
            loaded?.takeIf { it.privateDetailsAvailable }?.let { content -> messageHostAction(content, actions.onMessageHost) }
        val hostProfile =
            loaded?.hostedBy?.organizerUserId?.let { id -> actions.onOpenProfile?.let { open -> { open(id) } } }
        TopBar(
            onBack = actions.onBack,
            trainId = loaded?.trainId,
            onShare = actions.onShare,
            onOpenManage = actions.onOpenManage?.takeIf { viewerIsOrganizer },
            onMessageHost = messageHost,
            onReport = actions.onReport?.takeIf { loaded != null && !viewerIsOrganizer },
        )
        when (state) {
            SupportTrainDetailUiState.Loading -> LoadingShell()
            is SupportTrainDetailUiState.Loaded ->
                LoadedBody(
                    content = state.content,
                    onOpenManage = actions.onOpenManage?.takeIf { viewerIsOrganizer },
                    onSignUp = actions.onSignUp,
                    onEditSlot = actions.onEditSlot,
                    onSendCard = actions.onSendCard,
                    onJoinAsBackup = actions.onJoinAsBackup,
                    onMessageHost = messageHost,
                    onOpenHostProfile = hostProfile,
                    onOpenChat = actions.onOpenChat,
                    isSubmitting = isSubmitting,
                    onReserveSlot = onReserveSlot,
                    onMarkDelivered = onMarkDelivered,
                    onConfirmDelivery = onConfirmDelivery,
                    onRequestLeave = onRequestLeave,
                    onRetry = onRetry,
                    refreshNotice = refreshNotice,
                )
            is SupportTrainDetailUiState.Error ->
                EmptyState(
                    icon = PantopusIcon.AlertCircle,
                    headline = "Couldn't load support train",
                    subcopy = state.message,
                    modifier = Modifier.testTag("supportTrainDetailError"),
                    ctaTitle = "Try again",
                    onCta = onRetry,
                )
        }
    }
}

// MARK: - Top bar

@Composable
private fun TopBar(
    onBack: () -> Unit,
    trainId: String?,
    onShare: () -> Unit,
    onOpenManage: (() -> Unit)?,
    onMessageHost: (() -> Unit)?,
    onReport: (() -> Unit)?,
) {
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .height(48.dp)
                .background(PantopusColors.appSurface),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = "Support train",
            color = PantopusColors.appText,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.semantics { heading() },
        )
        TopBarButton(
            icon = PantopusIcon.ChevronLeft,
            label = "Back",
            tag = "supportTrainDetailBackButton",
            onClick = onBack,
            modifier = Modifier.align(Alignment.CenterStart).padding(start = Spacing.s2),
        )
        Row(modifier = Modifier.align(Alignment.CenterEnd).padding(end = Spacing.s2)) {
            val share: @Composable (() -> Unit) -> Unit = { onClick ->
                TopBarButton(icon = PantopusIcon.Share, label = "Share train", tag = "supportTrainDetailShareButton", onClick = onClick)
            }
            if (trainId != null) ShareMenu("support_train", trainId, onShare, share) else share(onShare)
            // Only live actions: the button hides when there is none.
            OverflowMenu(
                listOfNotNull(
                    onOpenManage?.let { OverflowAction("Manage signups", "supportTrainDetail.manage", it) },
                    onMessageHost?.let { OverflowAction("Message the host", "supportTrainDetail.messageHost", it) },
                    onReport?.let { OverflowAction("Report", "supportTrainDetail.report", it) },
                ),
            )
        }
        Box(
            modifier =
                Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .height(1.dp)
                    .background(PantopusColors.appBorderSubtle),
        )
    }
}

@Composable
private fun TopBarButton(
    icon: PantopusIcon,
    label: String,
    tag: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier =
            modifier
                .size(44.dp)
                .clip(CircleShape)
                .clickable(onClick = onClick)
                .testTag(tag)
                .semantics {
                    contentDescription = label
                    role = Role.Button
                },
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(
            icon = icon,
            contentDescription = null,
            size = 22.dp,
            tint = PantopusColors.appText,
        )
    }
}

private data class OverflowAction(val label: String, val tag: String, val onPick: () -> Unit)

/** "Manage signups" for organizers; "Message the host" and "Report" for everybody else. */
@Composable
private fun OverflowMenu(actions: List<OverflowAction>) {
    if (actions.isEmpty()) return
    var open by remember { mutableStateOf(false) }
    Box {
        TopBarButton(
            icon = PantopusIcon.MoreHorizontal,
            label = "More options",
            tag = "supportTrainDetailMoreButton",
            onClick = { open = true },
        )
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, modifier = Modifier.background(PantopusColors.appSurface)) {
            actions.forEach { action ->
                DropdownMenuItem(
                    text = { Text(action.label, color = PantopusColors.appText) },
                    onClick = {
                        open = false
                        action.onPick()
                    },
                    modifier = Modifier.testTag(action.tag),
                )
            }
        }
    }
}

// MARK: - Loaded body

@Suppress("CyclomaticComplexMethod")
@Composable
@OptIn(ExperimentalFoundationApi::class)
private fun LoadedBody(
    content: SupportTrainDetailContent,
    onOpenManage: (() -> Unit)? = null,
    onSignUp: () -> Unit,
    onEditSlot: ((SlotRowContent) -> Unit)?,
    onSendCard: (() -> Unit)?,
    onJoinAsBackup: (() -> Unit)?,
    onMessageHost: (() -> Unit)?,
    onOpenHostProfile: (() -> Unit)? = null,
    onOpenChat: ((roomId: String, title: String) -> Unit)? = null,
    isSubmitting: Boolean = false,
    onReserveSlot: (String?) -> Unit = {},
    onMarkDelivered: (String) -> Unit = {},
    onConfirmDelivery: (String) -> Unit = {},
    onRequestLeave: (SlotRowContent) -> Unit = {},
    onRetry: () -> Unit = {},
    refreshNotice: RefreshNotice? = null,
) {
    // Sections whose "See all N" was tapped.
    var expandedSections by remember { mutableStateOf(setOf<String>()) }
    val commitmentFocus = remember { BringIntoViewRequester() }
    val scope = rememberCoroutineScope()
    Column(modifier = Modifier.fillMaxSize()) {
        Column(
            modifier =
                Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = Spacing.s4)
                    .padding(bottom = Spacing.s6),
            verticalArrangement = Arrangement.spacedBy(Spacing.s0),
        ) {
            content.celebrationBanner?.let {
                Spacer(modifier = Modifier.height(Spacing.s3))
                CelebrationBannerView(it)
                Spacer(modifier = Modifier.height(Spacing.s1))
            }

            SectionOverline("For")
            if (content.privateDetailsAvailable) {
                RecipientCard(content.recipient)
            } else {
                TextButton(onClick = onRetry) { Text("Load recipient and delivery details") }
            }

            SectionOverline("The train")
            TypeDatesCard(content.typeDates)
            refreshNotice?.let { RefreshFailedLine(it) }

            UpdatesBlock(
                updates = content.updates,
                expanded = UPDATES_SECTION in expandedSections,
                onToggleExpanded = { expandedSections = expandedSections.toggled(UPDATES_SECTION) },
            )

            SectionOverline("Slot calendar")
            // No sign-up where the server would refuse one, and none for the person the train is for (B2).
            val signupsClosed =
                content.dock is SupportTrainDock.Closed ||
                    content.viewerRole == SupportTrainViewerRole.RECIPIENT ||
                    SupportTrainDetailProjection.signupsClosedReason(content.typeDates.status) != null
            CalendarCard(
                content = content,
                signupsClosed = signupsClosed,
                onSignUp = onSignUp,
                onReserveSlot = onReserveSlot,
                onOpenCommitment = { scope.launch { commitmentFocus.bringIntoView() } },
            )

            if (content.helperDetailsUnavailable) {
                TextButton(onClick = onRetry) { Text("Couldn't load helper details. Try again") }
            }

            content.sections.forEach { section ->
                val expanded = section.id in expandedSections
                Column(
                    modifier = if (section.rows.any { it.mine }) Modifier.bringIntoViewRequester(commitmentFocus) else Modifier,
                ) {
                    SlotSectionBlock(
                        section = section,
                        expanded = expanded,
                        onToggleExpanded = {
                            expandedSections = if (expanded) expandedSections - section.id else expandedSections + section.id
                        },
                        signupsClosed = signupsClosed,
                        viewerRole = content.viewerRole,
                        isSubmitting = isSubmitting,
                        onReserveSlot = onReserveSlot,
                        onEditSlot = onEditSlot,
                        onMarkDelivered = onMarkDelivered,
                        onConfirmDelivery = onConfirmDelivery,
                        onRequestLeave = onRequestLeave,
                    )
                }
            }

            content.exactAddress?.let { address ->
                SectionOverline("Delivery address")
                ExactAddressCard(address, listOfNotNull(content.deliveryInstructions, content.specialInstructions))
            }

            Spacer(modifier = Modifier.height(Spacing.s3))
            GroupChatEntry(content, onOpenChat)
            if (content.privateDetailsAvailable) {
                HostedByRow(content.hostedBy, onMessageHost = onMessageHost, onOpenProfile = onOpenHostProfile)
            }
            Spacer(modifier = Modifier.height(Spacing.s3))
        }

        // A fully covered train has no dock unless Send a card or Join as
        // backup is wired (neither has a backend route yet). Organizers' dock is Manage (B2),
        // even before the train has dates; the recipient has none.
        val showDock =
            when (content.dock) {
                SupportTrainDock.None -> false
                SupportTrainDock.Manage -> onOpenManage != null
                SupportTrainDock.SendCardAndBackup -> content.typeDates.slotsTotal > 0 && (onSendCard != null || onJoinAsBackup != null)
                else -> content.typeDates.slotsTotal > 0
            }
        if (showDock) {
            Dock(
                dock = content.dock,
                onSignUp = onSignUp,
                onManage = onOpenManage ?: {},
                onSendCard = onSendCard ?: {},
                onJoinAsBackup = onJoinAsBackup ?: {},
            )
        }
    }
}

private const val UPDATES_SECTION = "updates"

private fun Set<String>.toggled(id: String): Set<String> = if (id in this) this - id else this + id

/**
 * The organizers' updates, newest first. The latest shows; "See all N" lists the rest here.
 * A helper opening the train from an update notification finds it near the top.
 * Mirrors iOS `SupportTrainDetailView.updatesSection`.
 */
@Composable
private fun UpdatesBlock(
    updates: List<TrainUpdateCard>,
    expanded: Boolean,
    onToggleExpanded: () -> Unit,
) {
    if (updates.isEmpty()) return
    val action =
        when {
            updates.size < 2 -> null
            expanded -> "Show fewer"
            else -> "See all ${updates.size}"
        }
    SectionOverline("Updates", actionLabel = action, onAction = onToggleExpanded)
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        (if (expanded) updates else updates.take(1)).forEach { UpdateCard(it) }
    }
}

@Composable
private fun UpdateCard(update: TrainUpdateCard) {
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(Spacing.s3)
                .semantics(mergeDescendants = true) {}
                .testTag("supportTrainUpdateCard"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                text = update.author,
                color = PantopusColors.appText,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
            )
            Spacer(modifier = Modifier.weight(1f))
            update.timeLabel?.let {
                Text(text = it, color = PantopusColors.appTextMuted, fontSize = 11.5.sp)
            }
        }
        Text(text = update.body, color = PantopusColors.appText, fontSize = 13.5.sp)
    }
}

/** One stack of slot rows under its overline; "See all N" lists the rest of the section in place. */
@Composable
private fun SlotSectionBlock(
    section: SlotSection,
    expanded: Boolean,
    onToggleExpanded: () -> Unit,
    signupsClosed: Boolean,
    viewerRole: SupportTrainViewerRole,
    isSubmitting: Boolean,
    onReserveSlot: (String?) -> Unit,
    onEditSlot: ((SlotRowContent) -> Unit)?,
    onMarkDelivered: (String) -> Unit,
    onConfirmDelivery: (String) -> Unit,
    onRequestLeave: (SlotRowContent) -> Unit,
) {
    SectionOverline(
        section.overline,
        actionLabel = section.actionLabel?.let { if (expanded) "Show fewer" else it },
        onAction = onToggleExpanded,
    )
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        (if (expanded) section.rows + section.moreRows else section.rows).forEach { row ->
            SlotRow(
                content = row,
                onSignUp =
                    if (row.state == SlotRowState.Open && !signupsClosed) {
                        { onReserveSlot(row.slotId) }
                    } else {
                        null
                    },
                showSignUp = viewerRole != SupportTrainViewerRole.RECIPIENT,
                // A helper edits their own signup while it's still ahead of them (B1).
                onEdit =
                    if (row.canEditSignup && onEditSlot != null) {
                        { onEditSlot(row) }
                    } else {
                        null
                    },
            )
            CommitmentActions(
                row = row,
                viewerRole = viewerRole,
                isSubmitting = isSubmitting,
                onMarkDelivered = onMarkDelivered,
                onConfirmDelivery = onConfirmDelivery,
                onRequestLeave = onRequestLeave,
            )
        }
    }
}

/**
 * S1 — helper-side actions under the viewer's own commitment rows:
 * `POST …/deliver` and `POST …/cancel` with `helper_reason` (RN
 * `handleLeaveSlot`, `src/app/support-trains/[id].tsx:322`). Recipients
 * and organizers additionally get `POST …/confirm` on a delivered row.
 */
@Composable
private fun CommitmentActions(
    row: SlotRowContent,
    viewerRole: SupportTrainViewerRole,
    isSubmitting: Boolean,
    onMarkDelivered: (String) -> Unit,
    onConfirmDelivery: (String) -> Unit,
    onRequestLeave: (SlotRowContent) -> Unit,
) {
    val reservationId = row.reservationId
    if (reservationId == null) return
    val canConfirm =
        row.reservationStatus == "delivered" &&
            (viewerRole == SupportTrainViewerRole.RECIPIENT || viewerRole.isOrganizer)
    if (!row.canMarkDelivered && !row.canLeaveSlot && !canConfirm) return

    Row(
        modifier = Modifier.fillMaxWidth().padding(bottom = Spacing.s1),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (row.canMarkDelivered) {
            RowActionButton(
                label = "Mark delivered",
                icon = PantopusIcon.Check,
                tag = "supportTrainMarkDeliveredButton",
                isEnabled = !isSubmitting,
                onClick = { onMarkDelivered(reservationId) },
            )
        }
        if (canConfirm) {
            RowActionButton(
                label = "Confirm delivery",
                icon = PantopusIcon.CheckCircle,
                tag = "supportTrainConfirmDeliveryButton",
                isEnabled = !isSubmitting,
                onClick = { onConfirmDelivery(reservationId) },
            )
        }
        if (row.canLeaveSlot) {
            RowActionButton(
                label = "Leave slot",
                icon = PantopusIcon.X,
                tag = "supportTrainLeaveSlotButton",
                isEnabled = !isSubmitting,
                destructive = true,
                onClick = { onRequestLeave(row) },
            )
        }
    }
}

@Composable
private fun RowActionButton(
    label: String,
    icon: PantopusIcon,
    tag: String,
    isEnabled: Boolean,
    onClick: () -> Unit,
    destructive: Boolean = false,
) {
    val shape = RoundedCornerShape(Radii.md)
    val tint = if (destructive) PantopusColors.error else PantopusColors.appText
    Row(
        modifier =
            Modifier
                // At least 34dp, so a large font grows the button instead of clipping its label.
                .heightIn(min = 34.dp)
                .clip(shape)
                .background(if (destructive) PantopusColors.errorBg else PantopusColors.appSurface)
                .border(1.dp, if (destructive) PantopusColors.errorLight else PantopusColors.appBorder, shape)
                .clickable(enabled = isEnabled, onClick = onClick)
                .padding(horizontal = Spacing.s3)
                .testTag(tag)
                .clearAndSetSemantics {
                    role = Role.Button
                    contentDescription = label
                },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 13.dp, tint = tint)
        Text(text = label, color = tint, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
    }
}

/**
 * The exact address only ever renders from the server payload — it is
 * re-fetched (and re-gated) on every load, never cached locally.
 */
@Composable
private fun ExactAddressCard(
    address: String,
    instructions: List<String>,
) {
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(Spacing.s3)
                .testTag("supportTrainExactAddressCard"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.MapPin,
                contentDescription = null,
                size = 15.dp,
                tint = PantopusColors.primary600,
            )
            Text(
                text = address,
                color = PantopusColors.appText,
                fontSize = 13.5.sp,
                fontWeight = FontWeight.SemiBold,
            )
        }
        instructions.filter { it.isNotBlank() }.distinct().forEach { line ->
            Text(
                text = line,
                color = PantopusColors.appTextSecondary,
                fontSize = 12.5.sp,
                modifier = Modifier.testTag("supportTrainDeliveryInstructions"),
            )
        }
    }
}

@Composable
private fun SectionOverline(
    label: String,
    actionLabel: String? = null,
    onAction: () -> Unit = {},
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(top = Spacing.s4, bottom = Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = label.uppercase(),
            color = PantopusColors.appTextSecondary,
            fontSize = 10.5.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.semantics { heading() },
        )
        Spacer(modifier = Modifier.weight(1f))
        if (actionLabel != null) {
            Text(
                text = actionLabel,
                color = PantopusColors.primary600,
                fontSize = 11.5.sp,
                fontWeight = FontWeight.SemiBold,
                modifier =
                    Modifier
                        .clickable(onClick = onAction)
                        .padding(Spacing.s1)
                        .testTag("supportTrainSeeAll-$label"),
            )
        }
    }
}

@Composable
private fun CalendarCard(
    content: SupportTrainDetailContent,
    signupsClosed: Boolean,
    onSignUp: () -> Unit,
    onReserveSlot: (String?) -> Unit,
    onOpenCommitment: () -> Unit,
) {
    val shape = RoundedCornerShape(Radii.lg)
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .pantopusShadow(PantopusElevations.sm, shape)
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(Spacing.s3),
        contentAlignment = Alignment.Center,
    ) {
        SlotCalendar(
            days = content.calendarDays,
            onSelectDate = { date ->
                val mine = content.calendarDays.any { it.date == date && it.state == SlotCalendarState.Mine }
                if (mine) {
                    onOpenCommitment()
                } else if (!signupsClosed) {
                    // Calendar cells encode date-only values at UTC midnight, like the slot API.
                    val day = date.toInstant().atZone(java.time.ZoneOffset.UTC).toLocalDate().toString()
                    val slot = content.reserveOptions.singleOrNull { it.slotDate == day }
                    if (slot != null) onReserveSlot(slot.id) else onSignUp()
                }
            },
        )
    }
}

// MARK: - Hosted by + banner

@Composable
private fun CelebrationBannerView(content: CelebrationBanner) {
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier =
            Modifier
                .testTag("supportTrainCelebrationBanner")
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.successBg)
                .border(1.dp, PantopusColors.successLight, shape)
                .padding(Spacing.s3),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Box(
            modifier =
                Modifier
                    .size(36.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.success),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.PartyPopper,
                contentDescription = null,
                size = 18.dp,
                strokeWidth = 2.2f,
                tint = PantopusColors.appTextInverse,
            )
        }
        Column(verticalArrangement = Arrangement.spacedBy(2.dp), modifier = Modifier.weight(1f)) {
            Text(
                text = content.title,
                color = PantopusColors.success,
                fontWeight = FontWeight.Bold,
                fontSize = 13.5.sp,
            )
            Text(
                text = content.body,
                color = PantopusColors.success,
                fontSize = 12.sp,
            )
        }
    }
}

@Composable
private fun HostedByRow(
    content: HostedByFooter,
    onMessageHost: (() -> Unit)?,
    onOpenProfile: (() -> Unit)? = null,
) {
    val shape = RoundedCornerShape(Radii.md)
    Row(
        modifier =
            Modifier
                .testTag("supportTrainHostedBy")
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorderSubtle, shape)
                // Clickable only when it messages the host: a disabled click read as "Button, disabled".
                .then(if (onMessageHost != null) Modifier.clickable { onMessageHost() } else Modifier)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                // One phrase for TalkBack (the initials and the split name were read again after it), and
                // a button only when it messages the host.
                .clearAndSetSemantics {
                    if (onMessageHost != null) role = Role.Button
                    contentDescription =
                        "Hosted by ${content.organizerDisplayName}${content.neighborHint?.let { ", $it" } ?: ""}"
                    // The host's photo opens their profile; TalkBack reaches it as an action on the row.
                    if (onOpenProfile != null) {
                        customActions =
                            listOf(
                                CustomAccessibilityAction("Open ${content.organizerDisplayName}'s profile") {
                                    onOpenProfile()
                                    true
                                },
                            )
                    }
                },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Box(
            modifier =
                Modifier
                    .size(24.dp)
                    .clip(CircleShape)
                    .background(Brush.linearGradient(listOf(PantopusColors.errorLight, PantopusColors.error)))
                    .then(onOpenProfile?.let { Modifier.clickable(onClick = it).testTag("supportTrainHostPhoto") } ?: Modifier),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = content.organizerInitials,
                color = PantopusColors.appTextInverse,
                fontWeight = FontWeight.Bold,
                fontSize = 10.sp,
            )
        }
        Row(modifier = Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
            Text(
                text = "Hosted by ",
                color = PantopusColors.appTextSecondary,
                fontSize = 12.sp,
            )
            Text(
                text = content.organizerDisplayName,
                color = PantopusColors.appTextStrong,
                fontWeight = FontWeight.SemiBold,
                fontSize = 12.sp,
            )
            content.neighborHint?.let {
                Text(
                    text = " · $it",
                    color = PantopusColors.appTextSecondary,
                    fontSize = 12.sp,
                )
            }
        }
        if (onMessageHost != null) {
            PantopusIconImage(
                icon = PantopusIcon.MessageSquare,
                contentDescription = null,
                size = 14.dp,
                tint = PantopusColors.appTextMuted,
            )
        }
    }
}

/** The train's chat, for the people in it; rechecked with the train's other private details. */
@Composable
private fun GroupChatEntry(
    content: SupportTrainDetailContent,
    onOpenChat: ((roomId: String, title: String) -> Unit)?,
) {
    val chatRoomId = content.chatRoomId
    if (!content.privateDetailsAvailable || chatRoomId == null || onOpenChat == null) return
    GroupChatRow(onOpen = { onOpenChat(chatRoomId, content.typeDates.title) })
    Spacer(modifier = Modifier.height(Spacing.s3))
}

/** Opens the train's chat with its organizers and helpers; styled as the "Hosted by" row below it. */
@Composable
private fun GroupChatRow(onOpen: () -> Unit) {
    val shape = RoundedCornerShape(Radii.md)
    Row(
        modifier =
            Modifier
                .testTag("supportTrainGroupChat")
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorderSubtle, shape)
                .clickable(onClick = onOpen)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .clearAndSetSemantics {
                    role = Role.Button
                    contentDescription = "Group chat, everyone on the train"
                },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Box(
            modifier =
                Modifier
                    .size(24.dp)
                    .clip(CircleShape)
                    .background(PantopusColors.primary600),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Users,
                contentDescription = null,
                size = 12.dp,
                tint = PantopusColors.appTextInverse,
            )
        }
        Row(modifier = Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
            Text(
                text = "Group chat",
                color = PantopusColors.appTextStrong,
                fontWeight = FontWeight.SemiBold,
                fontSize = 12.sp,
            )
            Text(
                text = " · Everyone on the train",
                color = PantopusColors.appTextSecondary,
                fontSize = 12.sp,
            )
        }
        PantopusIconImage(
            icon = PantopusIcon.MessageSquare,
            contentDescription = null,
            size = 14.dp,
            tint = PantopusColors.appTextMuted,
        )
    }
}

// MARK: - Dock

@Composable
private fun Dock(
    dock: SupportTrainDock,
    onSignUp: () -> Unit,
    onManage: () -> Unit,
    onSendCard: () -> Unit,
    onJoinAsBackup: () -> Unit,
) {
    Column {
        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .height(1.dp)
                    .background(PantopusColors.appBorderSubtle),
        )
        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .background(PantopusColors.appBg)
                    .padding(horizontal = Spacing.s4, vertical = Spacing.s3),
        ) {
            when (dock) {
                is SupportTrainDock.SignUp -> PrimarySignUpCTA(dock.label, onSignUp)
                SupportTrainDock.SendCardAndBackup -> SplitCoveredDock(onSendCard, onJoinAsBackup)
                is SupportTrainDock.Closed -> PrimarySignUpCTA(dock.reason, onTap = {}, enabled = false)
                SupportTrainDock.Manage ->
                    PrimarySignUpCTA("Manage train", onManage, icon = PantopusIcon.Settings, testTag = "supportTrainManageCTA")
                SupportTrainDock.None -> Unit
            }
        }
    }
}

@Composable
private fun PrimarySignUpCTA(
    label: String,
    onTap: () -> Unit,
    enabled: Boolean = true,
    icon: PantopusIcon = PantopusIcon.Calendar,
    testTag: String = "supportTrainSignUpCTA",
) {
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier =
            Modifier
                .testTag(testTag)
                .fillMaxWidth()
                .heightIn(min = 50.dp)
                .then(if (enabled) Modifier.pantopusShadow(PantopusElevations.primary, shape) else Modifier)
                .clip(shape)
                .background(if (enabled) PantopusColors.primary600 else PantopusColors.appBorderStrong)
                .clickable(enabled = enabled) { onTap() }
                .clearAndSetSemantics {
                    role = Role.Button
                    contentDescription = label
                    if (!enabled) disabled()
                },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Spacer(modifier = Modifier.weight(1f))
        PantopusIconImage(
            icon = icon,
            contentDescription = null,
            size = 17.dp,
            tint = if (enabled) PantopusColors.appTextInverse else PantopusColors.appTextSecondary,
        )
        Text(
            text = label,
            color = if (enabled) PantopusColors.appTextInverse else PantopusColors.appTextSecondary,
            fontWeight = FontWeight.Bold,
            fontSize = 15.sp,
        )
        Spacer(modifier = Modifier.weight(1f))
    }
}

@Composable
private fun SplitCoveredDock(
    onSendCard: () -> Unit,
    onJoinAsBackup: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        DockSecondary(
            label = "Send a card",
            icon = PantopusIcon.Mail,
            tag = "supportTrainSendCardCTA",
            onTap = onSendCard,
            modifier = Modifier.weight(1f),
        )
        DockPrimary(
            label = "Join as backup",
            icon = PantopusIcon.UserPlus,
            tag = "supportTrainJoinBackupCTA",
            onTap = onJoinAsBackup,
            modifier = Modifier.weight(1f),
        )
    }
}

@Composable
private fun DockSecondary(
    label: String,
    icon: PantopusIcon,
    tag: String,
    onTap: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(Radii.md)
    Row(
        modifier =
            modifier
                .testTag(tag)
                .height(46.dp)
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .clickable { onTap() }
                .clearAndSetSemantics {
                    role = Role.Button
                    contentDescription = label
                },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Spacer(modifier = Modifier.weight(1f))
        PantopusIconImage(
            icon = icon,
            contentDescription = null,
            size = 14.dp,
            tint = PantopusColors.appText,
        )
        Text(
            text = label,
            color = PantopusColors.appText,
            fontWeight = FontWeight.SemiBold,
            fontSize = 13.sp,
        )
        Spacer(modifier = Modifier.weight(1f))
    }
}

@Composable
private fun DockPrimary(
    label: String,
    icon: PantopusIcon,
    tag: String,
    onTap: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(Radii.md)
    Row(
        modifier =
            modifier
                .testTag(tag)
                .height(46.dp)
                .pantopusShadow(PantopusElevations.primary, shape)
                .clip(shape)
                .background(PantopusColors.primary600)
                .clickable { onTap() }
                .clearAndSetSemantics {
                    role = Role.Button
                    contentDescription = label
                },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Spacer(modifier = Modifier.weight(1f))
        PantopusIconImage(
            icon = icon,
            contentDescription = null,
            size = 14.dp,
            tint = PantopusColors.appTextInverse,
        )
        Text(
            text = label,
            color = PantopusColors.appTextInverse,
            fontWeight = FontWeight.Bold,
            fontSize = 13.sp,
        )
        Spacer(modifier = Modifier.weight(1f))
    }
}

// MARK: - Loading

@Composable
private fun LoadingShell() {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .padding(horizontal = Spacing.s4)
                .padding(top = Spacing.s3)
                .testTag("supportTrainDetailLoading"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        SkeletonBlock(100.dp)
        SkeletonBlock(130.dp)
        SkeletonBlock(240.dp)
        SkeletonBlock(64.dp)
        SkeletonBlock(64.dp)
    }
}

@Composable
private fun SkeletonBlock(height: androidx.compose.ui.unit.Dp) {
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .height(height)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurfaceSunken),
    )
}

// MARK: - Previews

@Preview(showBackground = true, widthDp = 360, heightDp = 800)
@Composable
private fun PopulatedPreview() {
    SupportTrainDetailContentLayout(
        state = SupportTrainDetailUiState.Loaded(SupportTrainDetailSampleData.populated),
    )
}

@Preview(showBackground = true, widthDp = 360, heightDp = 800)
@Composable
private fun FullyCoveredPreview() {
    SupportTrainDetailContentLayout(
        state = SupportTrainDetailUiState.Loaded(SupportTrainDetailSampleData.fullyCovered),
    )
}

@Preview(showBackground = true, widthDp = 360, heightDp = 800)
@Composable
private fun LoadingPreview() {
    SupportTrainDetailContentLayout(state = SupportTrainDetailUiState.Loading)
}

@Preview(showBackground = true, widthDp = 360, heightDp = 800)
@Composable
private fun ErrorPreview() {
    SupportTrainDetailContentLayout(
        state = SupportTrainDetailUiState.Error("Network unavailable."),
    )
}

/** "Message the host": non-organizers only, and only when the train names its organizer. */
private fun messageHostAction(
    content: SupportTrainDetailContent,
    onMessageHost: ((HostedByFooter) -> Unit)?,
): (() -> Unit)? {
    if (content.viewerRole.isOrganizer || onMessageHost == null) return null
    if (content.hostedBy.organizerUserId.isNullOrEmpty()) return null
    return { onMessageHost(content.hostedBy) }
}
