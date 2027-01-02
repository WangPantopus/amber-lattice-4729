@file:Suppress(
    "PackageNaming",
    "MagicNumber",
    "LongMethod",
    "LongParameterList",
    "CyclomaticComplexMethod",
    "UNUSED_PARAMETER",
    "MatchingDeclarationName",
)
@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package app.pantopus.android.ui.screens.scheduling.bookings

import android.content.Intent
import android.net.Uri
import android.telephony.PhoneNumberUtils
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.SupportLinkedText
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.components.toastDurationMillis
import app.pantopus.android.ui.screens.businesses.money.BookingPayLink
import app.pantopus.android.ui.screens.businesses.money.SendMoneySheet
import app.pantopus.android.ui.screens.businesses.money.SendMoneyViewModel
import app.pantopus.android.ui.screens.scheduling._shared.ConflictAlternativesSheet
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingPillar
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingStatusPill
import app.pantopus.android.ui.screens.scheduling.bookings_extra.NoShowSheet
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay
import java.util.Locale

object BookingDetailTags {
    const val SCREEN = "bookingDetail"
    const val RESCHEDULE = "bookingDetailReschedule"
    const val APPROVE = "bookingDetailApprove"
    const val DECLINE = "bookingDetailDecline"
    const val CANCEL = "bookingDetailCancel"
    const val REASSIGN = "bookingDetailReassign"
    const val MESSAGE = "bookingDetailMessage"
    const val REBOOK = "bookingDetailRebook"
    const val REQUESTER_MESSAGE = "bookingDetailRequesterMessage"
    const val REQUESTER_CALL = "bookingDetailRequesterCall"
    const val CONFLICT_BANNER = "bookingDetailConflictBanner"
}

private const val TOAST_MS = 2_400L

@Composable
fun BookingDetailScreen(
    bookingId: String,
    onBack: () -> Unit = {},
    onNavigate: (String) -> Unit = {},
    onOpenChat: (BookingChat) -> Unit = {},
    viewModel: BookingDetailViewModel = hiltViewModel(),
    rescheduleViewModel: RescheduleReassignViewModel = hiltViewModel(),
    cancelViewModel: CancelRefundViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val approveDecline by viewModel.approveDecline.collectAsStateWithLifecycle()
    val noShow by viewModel.noShow.collectAsStateWithLifecycle()
    val rsvp by viewModel.rsvp.collectAsStateWithLifecycle()
    val reschedule by rescheduleViewModel.state.collectAsStateWithLifecycle()
    val rescheduleCommitted by rescheduleViewModel.committed.collectAsStateWithLifecycle()
    val rescheduleNotice by rescheduleViewModel.notice.collectAsStateWithLifecycle()
    val cancel by cancelViewModel.state.collectAsStateWithLifecycle()
    val cancelCommitted by cancelViewModel.committed.collectAsStateWithLifecycle()
    val cancelNotice by cancelViewModel.notice.collectAsStateWithLifecycle()
    val toast by viewModel.toast.collectAsStateWithLifecycle()
    val openChat by viewModel.openChat.collectAsStateWithLifecycle()
    LaunchedEffect(toast) {
        toast?.let {
            delay(toastDurationMillis(it, minimumMillis = TOAST_MS))
            viewModel.toastConsumed()
        }
    }
    LaunchedEffect(openChat) {
        openChat?.let {
            viewModel.openChatConsumed()
            onOpenChat(it)
        }
    }

    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer =
            LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_RESUME) viewModel.start() }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    LaunchedEffect(rescheduleCommitted) {
        if (rescheduleCommitted) {
            viewModel.refresh()
            rescheduleViewModel.committedConsumed()
        }
    }
    LaunchedEffect(rescheduleNotice) {
        rescheduleNotice?.let {
            viewModel.showToast(it)
            rescheduleViewModel.noticeConsumed()
        }
    }
    LaunchedEffect(cancelCommitted) {
        if (cancelCommitted) {
            viewModel.refresh()
            cancelViewModel.committedConsumed()
        }
    }
    LaunchedEffect(cancelNotice) {
        cancelNotice?.let {
            viewModel.showToast(it)
            cancelViewModel.noticeConsumed()
        }
    }

    val data = (state as? BookingDetailUiState.Loaded)?.data
    var payLink by remember { mutableStateOf<BookingPayLink?>(null) }
    // A bill goes to the customer at once: asked first, as the web does.
    val collectAsk by viewModel.collectAsk.collectAsStateWithLifecycle()
    collectAsk?.let { CollectQuestion(it, onSend = viewModel::collectBalance, onLeave = viewModel::leaveCollect) }
    LaunchedEffect(data == null, data?.participant != null) {
        if (data == null || data.participant != null) {
            rescheduleViewModel.dismiss()
            cancelViewModel.dismiss()
        }
    }

    Box(
        modifier =
            Modifier.fillMaxSize().background(
                PantopusColors.appBg,
            ).testTag(BookingDetailTags.SCREEN),
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            DetailTopBar(
                data = data,
                onBack = onBack,
                onReschedule = { d ->
                    rescheduleViewModel.open(
                        d.owner,
                        d.pillar,
                        d.startUtc,
                        d.endUtc,
                        d.canReassign,
                        reassignOnly = false,
                        currentHostId = d.assignedUserId,
                        offered = d.reassignTo,
                        assigned = d.assignedOption,
                        reviewed = d.reviewed,
                        classId = d.classId,
                    )
                },
                onReassign = { d ->
                    rescheduleViewModel.open(
                        d.owner,
                        d.pillar,
                        d.startUtc,
                        d.endUtc,
                        allowReassign = true,
                        reassignOnly = true,
                        currentHostId = d.assignedUserId,
                        offered = d.reassignTo,
                        assigned = d.assignedOption,
                        reviewed = d.reviewed,
                    )
                },
                onCancel = { d ->
                    cancelViewModel.open(
                        d.owner,
                        d.pillar,
                        listOfNotNull("${d.eventName} · ${d.requesterName} · ${d.whenRange}", d.cancelText).joinToString("\n"),
                        // A business that cancels gives everything back; the server's line above says how much, or
                        // isn't there when nothing was paid.
                        hasPayment = d.hasPayment && d.pillar != SchedulingPillar.Business,
                        creditRedeemed = d.creditRedeemed,
                        alreadyCancelled =
                            d.status == BookingStatus.Cancelled ||
                                d.status == BookingStatus.Declined,
                        choices = d.cancelChoices,
                        reviewed = d.reviewed,
                    )
                },
                onDecline = viewModel::openDecline,
                onNoShow = viewModel::openNoShow,
                onSeats = { onNavigate(SchedulingRoutes.groupRoster(bookingId)) },
            )
            Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                when (val s = state) {
                    BookingDetailUiState.Loading -> DetailSkeleton()
                    is BookingDetailUiState.Error ->
                        // Design frame 10: cloud-off glyph on an error-red hero +
                        // "Couldn't load this booking" (mirrors iOS errorView).
                        EmptyState(
                            icon = PantopusIcon.CloudOff,
                            headline = "Couldn't load this booking",
                            subcopy = s.message,
                            ctaTitle = "Try again",
                            onCta = viewModel::load,
                            tint = PantopusColors.errorBg,
                            accent = PantopusColors.error,
                        )
                    is BookingDetailUiState.Loaded -> {
                        val collecting by viewModel.collecting.collectAsStateWithLifecycle()
                        val retrying by viewModel.retryingRefund.collectAsStateWithLifecycle()
                        val markingDone by viewModel.markingDone.collectAsStateWithLifecycle()
                        DetailContent(s.data, rsvp, viewModel::respond, viewModel::messageCustomer) {
                            BookingMoneyCard(
                                s.data,
                                collecting,
                                onCollect = viewModel::askCollect,
                                onPayLink = { payLink = it },
                                retrying = retrying,
                                onRetryRefund = viewModel::retryRefund,
                                done = BookingDone(markingDone, viewModel::markDone).takeIf { s.data.canMarkDone },
                            )
                        }
                    }
                }
            }
            if (data != null && data.participant == null) {
                if (data.hasConflict) {
                    ConflictBanner()
                }
                DetailDock(
                    data = data,
                    onMessage = viewModel::messageCustomer,
                    onApprove = viewModel::openApprove,
                    onDecline = viewModel::openDecline,
                    onRebook = { onNavigate(SchedulingRoutes.bookAgain(viewModel.businessId, data.id)) },
                    onReschedule = {
                        rescheduleViewModel.open(
                            data.owner,
                            data.pillar,
                            data.startUtc,
                            data.endUtc,
                            data.canReassign,
                            reassignOnly = false,
                            currentHostId = data.assignedUserId,
                            offered = data.reassignTo,
                            assigned = data.assignedOption,
                            reviewed = data.reviewed,
                            classId = data.classId,
                        )
                    },
                )
            }
        }
        toast?.let { Toast(text = it, modifier = Modifier.align(Alignment.TopCenter)) }
    }

    // ─── Sheets ───────────────────────────────────────────────────────────────
    payLink?.let { link ->
        BookingPayLinkSheet(
            businessId = viewModel.businessId,
            prefill = link,
            onDismiss = {
                payLink = null
                // The link is the booking's bill now, or someone else's was first.
                viewModel.refresh()
            },
            onOpenPayouts = { onNavigate(SchedulingRoutes.businessPayments(viewModel.businessId)) },
            onNotice = viewModel::showToast,
        )
    }
    noShow?.let { asked ->
        NoShowSheet(
            state = asked,
            onToggle = {},
            onNoteChange = {},
            onConfirm = viewModel::confirmNoShow,
            onDismiss = viewModel::dismissNoShow,
            body = "${data?.requesterName ?: "They"} didn't come. You can still message them.",
            keepLabel = "Not now",
        )
    }
    approveDecline?.let { sheet ->
        ApproveDeclineSheet(
            state = sheet,
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            onDismiss = viewModel::dismissApproveDecline,
            onApprove = viewModel::approve,
            onExpandDecline = viewModel::expandDecline,
            onSelectReason = viewModel::selectReason,
            onSetNote = viewModel::setNote,
            onDecline = viewModel::declineConfirm,
        )
    }

    reschedule?.let { rs ->
        val conflict = rs.conflict
        if (conflict != null) {
            ConflictAlternativesSheet(
                conflict = conflict,
                onPick = rescheduleViewModel::pickAlternative,
                onPickAnotherTime = rescheduleViewModel::dismissConflict,
                onDismiss = rescheduleViewModel::dismissConflict,
                sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
                accent = rs.pillar.accent,
                body = "Here are the nearest open times for this booking.",
                showSavedNote = false,
            )
        } else {
            RescheduleReassignSheet(
                state = rs,
                sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
                onDismiss = rescheduleViewModel::dismiss,
                onSelectDay = rescheduleViewModel::selectDay,
                onSelectSlot = rescheduleViewModel::selectSlot,
                onSelectMember = rescheduleViewModel::selectMember,
                onConfirm = rescheduleViewModel::confirm,
            )
        }
    }

    cancel?.let { cs ->
        CancelRefundSheet(
            state = cs,
            onDismiss = { cancelViewModel.dismiss(byPerson = true) },
            onSelectReason = cancelViewModel::selectReason,
            onSetOther = cancelViewModel::setOther,
            onSetNote = cancelViewModel::setNote,
            onSelectPreset = cancelViewModel::selectPreset,
            onToggleRestoreCredit = cancelViewModel::toggleRestoreCredit,
            onConfirm = cancelViewModel::confirm,
            onDone = cancelViewModel::done,
            onRetryRefund = cancelViewModel::retryRefund,
            onSelectChoice = cancelViewModel::selectChoice,
        )
    }
}

// ─── Top bar ──────────────────────────────────────────────────────────────────

@Composable
private fun DetailTopBar(
    data: BookingDetailData?,
    onBack: () -> Unit,
    onReschedule: (BookingDetailData) -> Unit,
    onReassign: (BookingDetailData) -> Unit,
    onCancel: (BookingDetailData) -> Unit,
    onDecline: () -> Unit,
    onNoShow: () -> Unit,
    onSeats: () -> Unit,
) {
    var menuOpen by remember { mutableStateOf(false) }
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.appSurface)
                .height(48.dp)
                .padding(horizontal = Spacing.s1),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier =
                Modifier.size(
                    40.dp,
                ).clip(CircleShape).clickable(onClickLabel = "Back", onClick = onBack),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.ChevronLeft,
                contentDescription = "Back",
                size = 21.dp,
                tint = PantopusColors.appText,
            )
        }
        Spacer(Modifier.weight(1f))
        if (data != null) {
            SchedulingStatusPill(status = data.pillStatus)
        }
        if (data != null && data.hasMenu) {
            Box {
                Box(
                    modifier =
                        Modifier.size(
                            40.dp,
                        ).clip(CircleShape).clickable(onClickLabel = "More actions") {
                            menuOpen = true
                        },
                    contentAlignment = Alignment.Center,
                ) {
                    PantopusIconImage(
                        icon = PantopusIcon.MoreVertical,
                        contentDescription = "More actions",
                        size = 19.dp,
                        tint = PantopusColors.appTextSecondary,
                    )
                }
                DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                    if (data.hasSeats) {
                        MenuItem(PantopusIcon.Users, "Seats and waitlist") {
                            menuOpen = false
                            onSeats()
                        }
                    }
                    if (data.canDecline) {
                        MenuItem(PantopusIcon.X, "Decline", danger = true) {
                            menuOpen = false
                            onDecline()
                        }
                    }
                    if (data.canReschedule) {
                        MenuItem(PantopusIcon.CalendarClock, "Reschedule") {
                            menuOpen = false
                            onReschedule(data)
                        }
                    }
                    if (data.canReassign) {
                        MenuItem(PantopusIcon.UserCheck, "Reassign") {
                            menuOpen = false
                            onReassign(data)
                        }
                    }
                    if (data.canMarkNoShow) {
                        MenuItem(PantopusIcon.UserX, "Mark no-show", danger = true) {
                            menuOpen = false
                            onNoShow()
                        }
                    }
                    if (data.canCancel) {
                        MenuItem(PantopusIcon.XCircle, "Cancel booking", danger = true) {
                            menuOpen = false
                            onCancel(data)
                        }
                    }
                }
            }
        }
    }
    HorizontalDivider(thickness = 1.dp, color = PantopusColors.appBorder)
}

@Composable
private fun MenuItem(
    icon: PantopusIcon,
    label: String,
    danger: Boolean = false,
    onClick: () -> Unit,
) {
    DropdownMenuItem(
        leadingIcon = {
            PantopusIconImage(
                icon = icon,
                contentDescription = null,
                size = 16.dp,
                tint = if (danger) PantopusColors.error else PantopusColors.appTextSecondary,
            )
        },
        text = {
            Text(
                text = label,
                fontSize = 13.sp,
                color = if (danger) PantopusColors.error else PantopusColors.appText,
            )
        },
        onClick = onClick,
    )
}

// ─── Content ──────────────────────────────────────────────────────────────────

@Composable
private fun DetailContent(
    data: BookingDetailData,
    rsvp: BookingRsvpUiState,
    onRespond: (String) -> Unit,
    onMessage: () -> Unit,
    moneyCard: @Composable () -> Unit = {},
) {
    Column(
        modifier =
            Modifier.fillMaxSize().verticalScroll(
                rememberScrollState(),
            ).padding(bottom = Spacing.s12),
    ) {
        Header(data)
        if (data.participant != null) {
            ParticipantCard(data, rsvp, onRespond)
        } else {
            StatusBanner(data)
            RequesterCard(data, onMessage)
            moneyCard()
            data.location?.let { LocationCard(it, data.pillar.accent) }
            data.assignedName?.let { AssignedMemberCard(it, data.pillar.accent) }
            data.reserved?.let { LocationCard(it, data.pillar.accent, title = "Reserved") }
            if (data.intakeAnswers.isNotEmpty()) {
                IntakeCard(data.intakeAnswers)
            }
            if (data.timeline.isNotEmpty()) {
                TimelineCard(data.timeline, data.pillar.accent)
            }
        }
        Spacer(Modifier.height(Spacing.s4))
    }
}

@Composable
private fun ParticipantCard(
    data: BookingDetailData,
    rsvp: BookingRsvpUiState,
    onRespond: (String) -> Unit,
) {
    val participant = data.participant ?: return
    Column(Modifier.fillMaxWidth().padding(Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        Text(
            if (participant.role == "assigned_host") "You're the assigned host" else "You're an attendee",
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
        )
        Text("Only your participation details are shown.", color = PantopusColors.appTextSecondary)
        if (participant.isRequired != null) {
            val response =
                when (participant.rsvpStatus) {
                    "going" -> "Going"
                    "maybe" -> "Maybe"
                    "declined" -> "Not going"
                    else -> "Not answered"
                }
            Text("Your response: $response", color = PantopusColors.appText)
            if (data.isActive) {
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                    listOf("going" to "Going", "maybe" to "Maybe", "declined" to "Not going").forEach { (value, label) ->
                        TextButton(onClick = { onRespond(value) }, enabled = !rsvp.busy) { Text(label) }
                    }
                }
            }
            if (rsvp.busy) Text("Saving your response…", color = PantopusColors.appTextSecondary)
            rsvp.error?.let { Text(it, color = PantopusColors.error) }
        }
    }
}

/**
 * The status-contextual banner above the cards (design frames 3/4/5).
 * Cancelled/declined → neutral circle-slash, the money being in the payment card; no-show →
 * error user-x with the requester's first name; completed → nothing to say.
 * Mirrors iOS `statusBanner`.
 */
@Composable
private fun StatusBanner(data: BookingDetailData) {
    when {
        data.status == BookingStatus.Cancelled || data.status == BookingStatus.Declined -> {
            val said =
                when {
                    data.status == BookingStatus.Declined -> "Declined"
                    data.cancelledByRequester -> "Cancelled by ${data.requesterName}"
                    else -> "Cancelled"
                }
            Banner(
                icon = PantopusIcon.CircleSlash,
                tint = PantopusColors.appTextSecondary,
                bg = PantopusColors.appSurfaceSunken,
                text = listOfNotNull(said, data.cancelledNote?.let { "“$it”" }).joinToString(" · "),
            )
        }
        data.status == BookingStatus.NoShow ->
            Banner(
                // The icon set carries no lucide `user-x`; `UserMinus` is the
                // nearest available no-show glyph (deferred: exact user-x).
                icon = PantopusIcon.UserMinus,
                tint = PantopusColors.error,
                bg = PantopusColors.errorBg,
                text = "Marked no-show · ${data.requesterFirstName} didn't attend",
            )
        data.status == BookingStatus.Completed -> Unit
        data.rescheduled ->
            Banner(
                icon = PantopusIcon.CalendarClock,
                tint = PantopusColors.primary600,
                bg = PantopusColors.primary50,
                text = "This booking was rescheduled",
            )
    }
}

@Composable
private fun Header(data: BookingDetailData) {
    Column(modifier = Modifier.padding(horizontal = Spacing.s4, vertical = Spacing.s4)) {
        Text(
            text = data.eventName,
            fontSize = 21.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
        )
        Text(
            text = data.whenRange,
            fontSize = 13.sp,
            color = PantopusColors.appTextSecondary,
            modifier = Modifier.padding(top = Spacing.s1),
        )
        Row(
            modifier =
                Modifier
                    .padding(top = Spacing.s3)
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(data.pillar.accentBg)
                    .padding(horizontal = Spacing.s3, vertical = Spacing.s1),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            Box(modifier = Modifier.size(7.dp).clip(CircleShape).background(data.pillar.accent))
            Text(
                text = data.ownerLabel,
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                color = data.pillar.accent,
            )
        }
    }
}

@Composable
private fun Banner(
    icon: PantopusIcon,
    tint: Color,
    bg: Color,
    text: String,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s4)
                .padding(bottom = Spacing.s3)
                .clip(RoundedCornerShape(Radii.lg))
                .background(bg)
                .padding(Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 16.dp, tint = tint)
        Text(text = text, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = tint)
    }
}

@Composable
private fun DetailCard(content: @Composable () -> Unit) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s4)
                .padding(bottom = Spacing.s3)
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .padding(Spacing.s3),
    ) {
        content()
    }
}

/** The payment link form every business has, filled in for a guest's booking (Wave C). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun BookingPayLinkSheet(
    businessId: String,
    prefill: BookingPayLink,
    onDismiss: () -> Unit,
    onOpenPayouts: () -> Unit,
    onNotice: (String) -> Unit,
    send: SendMoneyViewModel = hiltViewModel(key = "bookingPayLink"),
) {
    val canOpenPayouts by send.boundCanOpenPayouts.collectAsStateWithLifecycle()
    LaunchedEffect(businessId, prefill) {
        send.bind(businessId)
        send.openForBooking(prefill)
    }
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        SendMoneySheet(
            viewModel = send,
            canOpenPayouts = canOpenPayouts,
            onOpenPayouts = onOpenPayouts,
            onDismiss = onDismiss,
            onCopied = { onNotice("Link copied.") },
        )
    }
}

@Composable
private fun CollectQuestion(
    ask: CollectAsk,
    onSend: () -> Unit,
    onLeave: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onLeave,
        confirmButton = {
            TextButton(onClick = onSend, modifier = Modifier.testTag("bookingDetail.collect.confirm")) {
                Text("Send the bill", fontWeight = FontWeight.Bold)
            }
        },
        dismissButton = { TextButton(onClick = onLeave) { Text("Not yet") } },
        title = { Text(ask.title) },
        text = { Text(ask.text) },
    )
}

/** What was paid and what's left, and the one button that sends the bill for it. */
@Composable
private fun BookingMoneyCard(
    data: BookingDetailData,
    collecting: Boolean,
    onCollect: () -> Unit,
    onPayLink: (BookingPayLink) -> Unit,
    retrying: Boolean = false,
    onRetryRefund: () -> Unit = {},
    done: BookingDone? = null,
) {
    if (listOfNotNull(data.moneyText, data.collectText, data.payLink, data.refund).isEmpty()) {
        done?.let { DoneButton(it, Modifier.padding(horizontal = Spacing.s4).padding(bottom = Spacing.s3)) }
        return
    }
    DetailCard {
        CardOverline(icon = PantopusIcon.ReceiptText, text = "Payment", accent = data.pillar.accent)
        data.moneyText?.let { Text(text = it, fontSize = 14.sp, color = PantopusColors.appText) }
        data.refund?.let { refund ->
            if (data.moneyText != null) Spacer(Modifier.height(Spacing.s2))
            SupportLinkedText(
                text = refund.text,
                supportUrl = refund.supportUrl,
                style = TextStyle(fontSize = 14.sp),
                color = PantopusColors.appText,
                modifier = Modifier.testTag("bookingDetail.refund"),
            )
            if (refund.canRetry) {
                Spacer(Modifier.height(Spacing.s3))
                GhostButton(
                    title = "Try again",
                    onClick = onRetryRefund,
                    isLoading = retrying,
                    modifier = Modifier.testTag("bookingDetail.retryRefund"),
                )
            }
        }
        done?.let {
            Spacer(Modifier.height(Spacing.s3))
            DoneButton(it)
        }
        data.collectText?.let {
            Spacer(Modifier.height(Spacing.s3))
            PrimaryButton(title = it, onClick = onCollect, isLoading = collecting, modifier = Modifier.testTag("bookingDetail.collect"))
        }
        data.payLink?.takeIf { data.collectText == null }?.let { link ->
            Spacer(Modifier.height(Spacing.s3))
            PrimaryButton(
                title = if (link.atShop) "Show a payment code" else "Send a payment link",
                onClick = { onPayLink(link) },
                modifier = Modifier.testTag("bookingDetail.payLink"),
            )
        }
    }
}

@Composable
private fun CardOverline(
    icon: PantopusIcon,
    text: String,
    accent: Color,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        modifier = Modifier.padding(bottom = Spacing.s2),
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 13.dp, tint = accent)
        Text(
            text = text.uppercase(),
            fontSize = 10.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.8.sp,
            color = PantopusColors.appTextSecondary,
        )
    }
}

@Composable
private fun RequesterCard(
    data: BookingDetailData,
    onMessage: () -> Unit,
) {
    // The design uses "Attendee" once the booking is terminal/past, "Requester"
    // while it's live — mirrors iOS requesterOverline.
    val overline =
        when (data.status) {
            BookingStatus.Pending, BookingStatus.Confirmed -> "Requester"
            else -> "Attendee"
        }
    DetailCard {
        CardOverline(PantopusIcon.User, overline, data.pillar.accent)
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            BookingAvatar(pillar = data.pillar, initials = data.requesterInitials, size = 40.dp)
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = data.requesterName,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.appText,
                )
                Text(
                    text = data.requesterSub,
                    fontSize = 11.5.sp,
                    color = PantopusColors.appTextMuted,
                    modifier = Modifier.padding(top = 2.dp),
                )
            }
            // Design AttendeeRow trailing 36x36 outlined message-circle button
            // (brand blue). A guest with no account can't be messaged.
            if (data.requesterUserId != null) {
                Box(
                    modifier =
                        Modifier
                            .size(36.dp)
                            .clip(RoundedCornerShape(Radii.lg))
                            .background(PantopusColors.appSurface)
                            .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                            .clickable(onClickLabel = "Message", role = Role.Button, onClick = onMessage)
                            .testTag(BookingDetailTags.REQUESTER_MESSAGE),
                    contentAlignment = Alignment.Center,
                ) {
                    PantopusIconImage(
                        icon = PantopusIcon.MessageCircle,
                        contentDescription = "Message",
                        size = 17.dp,
                        tint = PantopusColors.primary600,
                    )
                }
            }
        }
        data.requesterPhone?.let { CallRow(phone = it, dial = data.requesterDial, name = data.requesterName) }
    }
}

/** Their number: a tap opens the phone's dialer with it, and calling is theirs to press. */
@Composable
private fun CallRow(
    phone: String,
    /** The number in [phone] to dial; without one the row is only read. */
    dial: String?,
    name: String,
) {
    val context = LocalContext.current
    val shown = remember(phone) { PhoneNumberUtils.formatNumber(phone, Locale.getDefault().country) ?: phone }
    val tint = if (dial == null) PantopusColors.appTextSecondary else PantopusColors.primary600
    val call =
        if (dial == null) {
            Modifier
        } else {
            Modifier.clickable(onClickLabel = "Call $name", role = Role.Button) {
                // A device with no phone does nothing.
                runCatching { context.startActivity(Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", dial, null))) }
            }
        }
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(top = Spacing.s2)
                .heightIn(min = 44.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .then(call)
                .testTag(BookingDetailTags.REQUESTER_CALL),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        // Under the picture, so the number lines up with the name.
        Box(modifier = Modifier.width(40.dp), contentAlignment = Alignment.Center) {
            PantopusIconImage(icon = PantopusIcon.Phone, contentDescription = null, size = 17.dp, tint = tint)
        }
        Text(text = shown, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = tint)
    }
}

/** Design frames 1/3/5 · vertical status timeline with done/not-done nodes. */
@Composable
private fun TimelineCard(
    steps: List<TimelineStep>,
    accent: Color,
) {
    DetailCard {
        CardOverline(PantopusIcon.Activity, "Status", accent)
        Column {
            steps.forEachIndexed { index, step ->
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Box(
                            modifier =
                                Modifier
                                    .size(18.dp)
                                    .clip(CircleShape)
                                    .background(
                                        if (step.done) {
                                            PantopusColors.success
                                        } else {
                                            PantopusColors.appSurface
                                        },
                                    )
                                    .then(
                                        if (step.done) {
                                            Modifier
                                        } else {
                                            Modifier.border(
                                                2.dp,
                                                PantopusColors.appBorderStrong,
                                                CircleShape,
                                            )
                                        },
                                    ),
                            contentAlignment = Alignment.Center,
                        ) {
                            if (step.done) {
                                PantopusIconImage(
                                    icon = PantopusIcon.Check,
                                    contentDescription = null,
                                    size = 11.dp,
                                    strokeWidth = 3f,
                                    tint = PantopusColors.appTextInverse,
                                )
                            }
                        }
                        if (index < steps.size - 1) {
                            Box(
                                modifier =
                                    Modifier
                                        .padding(vertical = 2.dp)
                                        .size(width = 2.dp, height = 22.dp)
                                        .background(
                                            if (step.done) {
                                                PantopusColors.successLight
                                            } else {
                                                PantopusColors.appBorder
                                            },
                                        ),
                            )
                        }
                    }
                    Column(
                        modifier =
                            Modifier.padding(
                                bottom = if (index < steps.size - 1) Spacing.s2 else 0.dp,
                            ),
                    ) {
                        Text(
                            text = step.label,
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            color =
                                if (step.done) {
                                    PantopusColors.appText
                                } else {
                                    PantopusColors.appTextMuted
                                },
                        )
                        step.time?.let {
                            Text(
                                text = it,
                                fontSize = 10.5.sp,
                                color = PantopusColors.appTextMuted,
                                modifier = Modifier.padding(top = 1.dp),
                            )
                        }
                    }
                }
            }
        }
    }
}

/** Design frame 6 · amber conflict banner above the dock ("This overlaps another booking"). */
@Composable
private fun ConflictBanner() {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.appSurface)
                .padding(horizontal = Spacing.s4)
                .padding(bottom = Spacing.s3)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.warningBg)
                .border(1.dp, PantopusColors.warningLight, RoundedCornerShape(Radii.lg))
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag(BookingDetailTags.CONFLICT_BANNER),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.TriangleAlert,
            contentDescription = null,
            size = 17.dp,
            tint = PantopusColors.warning,
        )
        // Design: "This slot overlaps a confirmed booking" (approve-decline-frames.jsx:117).
        Text(
            text = "This slot overlaps a confirmed booking",
            fontSize = 11.5.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.warning,
            modifier = Modifier.weight(1f),
        )
        Text(
            text = "View",
            fontSize = 11.5.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.warning,
            modifier = Modifier.clickable(onClickLabel = "View conflict") {},
        )
    }
}

@Composable
private fun AssignedMemberCard(
    name: String,
    accent: Color,
) {
    DetailCard {
        CardOverline(PantopusIcon.UserRound, "Assigned member", accent)
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            Box(
                modifier =
                    Modifier.size(
                        30.dp,
                    ).clip(CircleShape).background(PantopusColors.businessBg),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = initialsOf(name),
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.business,
                )
            }
            Text(
                text = name,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
                modifier = Modifier.weight(1f),
            )
        }
    }
}

@Composable
private fun LocationCard(
    location: LocationInfo,
    accent: Color,
    title: String = "Location",
) {
    DetailCard {
        CardOverline(location.icon, title, accent)
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Box(
                modifier =
                    Modifier.size(
                        34.dp,
                    ).clip(RoundedCornerShape(Radii.md)).background(PantopusColors.appSurfaceSunken),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = location.icon,
                    contentDescription = null,
                    size = 16.dp,
                    tint = accent,
                )
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = location.value,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                )
                location.sub?.let { sub ->
                    Text(
                        text = sub,
                        fontSize = 11.sp,
                        color = PantopusColors.appTextMuted,
                        modifier = Modifier.padding(top = 1.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun IntakeCard(answers: List<IntakeAnswer>) {
    var expanded by remember { mutableStateOf(false) }
    DetailCard {
        Row(
            modifier = Modifier.fillMaxWidth().clickable { expanded = !expanded },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            Box(
                modifier =
                    Modifier.size(
                        34.dp,
                    ).clip(RoundedCornerShape(Radii.md)).background(PantopusColors.appSurfaceSunken),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.ClipboardList,
                    contentDescription = null,
                    size = 16.dp,
                    tint = PantopusColors.appTextSecondary,
                )
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "Intake answers",
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                )
                Text(
                    text = "${answers.size} answers",
                    fontSize = 11.sp,
                    color = PantopusColors.appTextMuted,
                    modifier = Modifier.padding(top = 1.dp),
                )
            }
            PantopusIconImage(
                icon = if (expanded) PantopusIcon.ChevronUp else PantopusIcon.ChevronDown,
                contentDescription = null,
                size = 18.dp,
                tint = PantopusColors.appTextMuted,
            )
        }
        if (expanded) {
            Spacer(Modifier.height(Spacing.s2))
            answers.forEach { answer ->
                Column(modifier = Modifier.padding(top = Spacing.s2)) {
                    Text(
                        text = answer.label,
                        fontSize = 10.5.sp,
                        fontWeight = FontWeight.Bold,
                        color = PantopusColors.appTextSecondary,
                    )
                    Text(
                        text = answer.value,
                        fontSize = 12.5.sp,
                        color = PantopusColors.appText,
                        modifier = Modifier.padding(top = 1.dp),
                    )
                }
            }
        }
    }
}

// ─── Dock ─────────────────────────────────────────────────────────────────────

@Composable
private fun DetailDock(
    data: BookingDetailData,
    onMessage: () -> Unit,
    onApprove: () -> Unit,
    onDecline: () -> Unit,
    onRebook: () -> Unit,
    onReschedule: () -> Unit,
) {
    // The design's Follow up and Send rebook link have nothing behind them yet, so they aren't drawn; with no button
    // left there's no bar.
    val canMessage = data.requesterUserId != null
    val hasButtons =
        when (data.status) {
            BookingStatus.Pending -> data.canApprove || data.canDecline
            BookingStatus.Confirmed -> data.canReschedule || canMessage
            BookingStatus.NoShow -> canMessage || data.canBookAgain
            BookingStatus.Completed, BookingStatus.Cancelled, BookingStatus.Declined -> data.canBookAgain
        }
    if (!hasButtons) return
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.appSurface)
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3),
    ) {
        HorizontalDivider(
            thickness = 1.dp,
            color = PantopusColors.appBorder,
            modifier = Modifier.padding(bottom = Spacing.s3),
        )
        when (data.status) {
            BookingStatus.Pending ->
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    if (data.canDecline) {
                        DockGhostButton(
                            label = "Decline",
                            leadingIcon = PantopusIcon.X,
                            danger = true,
                            onClick = onDecline,
                            modifier = Modifier.weight(1f).testTag(BookingDetailTags.DECLINE),
                        )
                    }
                    if (data.canApprove) {
                        DockPrimaryButton(
                            label = "Approve",
                            leadingIcon = PantopusIcon.Check,
                            onClick = onApprove,
                            modifier = Modifier.weight(1f).testTag(BookingDetailTags.APPROVE),
                        )
                    }
                }
            BookingStatus.Confirmed ->
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    if (data.canReschedule) {
                        DockGhostButton(
                            label = "Reschedule",
                            leadingIcon = PantopusIcon.CalendarClock,
                            onClick = onReschedule,
                            modifier = Modifier.weight(1f).testTag(BookingDetailTags.RESCHEDULE),
                        )
                    }
                    if (canMessage) {
                        DockPrimaryButton(
                            label = "Message",
                            leadingIcon = PantopusIcon.MessageCircle,
                            onClick = onMessage,
                            modifier = Modifier.weight(1f).testTag(BookingDetailTags.MESSAGE),
                        )
                    }
                }
            BookingStatus.NoShow, BookingStatus.Completed, BookingStatus.Cancelled, BookingStatus.Declined ->
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    if (data.status == BookingStatus.NoShow && canMessage) {
                        DockGhostButton(
                            label = "Message",
                            leadingIcon = PantopusIcon.MessageCircle,
                            onClick = onMessage,
                            modifier = Modifier.weight(1f).testTag(BookingDetailTags.MESSAGE),
                        )
                    }
                    if (data.canBookAgain) {
                        DockPrimaryButton(
                            label = "Rebook",
                            leadingIcon = PantopusIcon.RefreshCw,
                            onClick = onRebook,
                            modifier = Modifier.weight(1f).testTag(BookingDetailTags.REBOOK),
                        )
                    }
                }
        }
    }
}

/**
 * Neutral / danger ghost dock button (design `BtnGhost`): outlined, surface
 * fill, `fg2`/error text. Always 46dp tall · Radii.lg.
 */
@Composable
private fun DockGhostButton(
    label: String,
    leadingIcon: PantopusIcon,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    danger: Boolean = false,
) {
    val fg = if (danger) PantopusColors.error else PantopusColors.appTextStrong
    Box(
        modifier =
            modifier
                .height(46.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(
                    1.dp,
                    if (danger) PantopusColors.errorLight else PantopusColors.appBorderStrong,
                    RoundedCornerShape(Radii.lg),
                )
                .clickable(onClickLabel = label, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            PantopusIconImage(icon = leadingIcon, contentDescription = null, size = 16.dp, tint = fg)
            Text(text = label, fontSize = 14.sp, fontWeight = FontWeight.Bold, color = fg)
        }
    }
}

/**
 * Filled primary dock button (design `BtnPrimary`): always the brand blue
 * `primary600`, never the owner accent. 46dp tall · Radii.lg.
 */
@Composable
private fun DockPrimaryButton(
    label: String,
    leadingIcon: PantopusIcon,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier =
            modifier
                .height(46.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.primary600)
                .clickable(onClickLabel = label, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            PantopusIconImage(
                icon = leadingIcon,
                contentDescription = null,
                size = 16.dp,
                tint = PantopusColors.appTextInverse,
            )
            Text(
                text = label,
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appTextInverse,
            )
        }
    }
}

// ─── Skeleton ─────────────────────────────────────────────────────────────────

@Composable
private fun DetailSkeleton() {
    Column(
        modifier = Modifier.fillMaxSize().padding(Spacing.s4),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Shimmer(width = 220.dp, height = 22.dp, cornerRadius = Radii.sm)
        Shimmer(width = 160.dp, height = 12.dp, cornerRadius = Radii.xs)
        Shimmer(width = 90.dp, height = 22.dp, cornerRadius = Radii.pill)
        Spacer(Modifier.height(Spacing.s2))
        repeat(3) {
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(Radii.xl))
                        .background(PantopusColors.appSurface)
                        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                        .padding(Spacing.s3),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
            ) {
                Shimmer(width = 40.dp, height = 40.dp, cornerRadius = Radii.pill)
                Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                    Shimmer(width = 140.dp, height = 11.dp, cornerRadius = Radii.xs)
                    Shimmer(width = 90.dp, height = 9.dp, cornerRadius = Radii.xs)
                }
            }
        }
    }
}
