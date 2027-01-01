@file:Suppress("PackageNaming", "MagicNumber", "LongParameterList", "LongMethod", "CyclomaticComplexMethod")
@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package app.pantopus.android.ui.screens.scheduling.invitee.edge

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.scheduling.SlotDto
import app.pantopus.android.ui.components.DestructiveButton
import app.pantopus.android.ui.components.ErrorState
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.scheduling._shared.BookedBusiness
import app.pantopus.android.ui.screens.scheduling._shared.CancelRefund
import app.pantopus.android.ui.screens.scheduling._shared.FinishPaying
import app.pantopus.android.ui.screens.scheduling._shared.MOVE_SHEET_HEIGHT
import app.pantopus.android.ui.screens.scheduling._shared.MoveTimePicker
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingLoadingSkeleton
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingPillar
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingStatusPill
import app.pantopus.android.ui.screens.scheduling._shared.rememberOpenBill
import app.pantopus.android.ui.screens.scheduling.invitee.confirm.ManageQuoteJob
import app.pantopus.android.ui.screens.scheduling.invitee.confirm.QuoteJobBlock
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.time.Instant

const val MANAGE_POLICY_TAG = "schedulingManagePolicy"

/**
 * D10 — Reschedule / Cancel cutoff & policy-blocked, the customer's manage
 * surface. Reuses the Foundation slot picker for reschedule, the typed 409
 * decode for conflicts, and the terminal-state component when the link is
 * expired/cancelled. Reschedule/cancel/add-to-calendar present locally.
 */
@Composable
fun RescheduleCancelPolicyScreen(
    manageToken: String,
    onBack: () -> Unit,
    onNavigate: (String) -> Unit = {},
    onMessage: (BookedBusiness) -> Unit = {},
    /** Opened to pay for it. */
    payAtOnce: Boolean = false,
    viewModel: RescheduleCancelPolicyViewModel = hiltViewModel(key = "manage-$manageToken"),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val rescheduleState by viewModel.reschedule.collectAsStateWithLifecycle()
    val cancelState by viewModel.cancel.collectAsStateWithLifecycle()
    // Kept while the phone turns: the tap on Pay still brings the card sheet up once the booking is read.
    var startPaying by rememberSaveable(manageToken) { mutableStateOf(payAtOnce) }

    // Read at once: a screen opened on its own isn't resumed until its opening animation ends.
    LaunchedEffect(manageToken) { viewModel.start(manageToken) }
    // And each time it comes back into view after that: a bill may have been paid meanwhile.
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner, manageToken) {
        var opened = false
        val observer =
            LifecycleEventObserver { _, event ->
                if (event == Lifecycle.Event.ON_RESUME) {
                    if (opened) viewModel.start(manageToken)
                    opened = true
                }
            }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    Column(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag(MANAGE_POLICY_TAG)) {
        when (val s = state) {
            is ManageUiState.Terminal ->
                UnavailableExpiredScreen(state = s.state, onBack = onBack, modifier = Modifier.weight(1f))
            else -> {
                ManageTopBar(onBack = onBack)
                when (val current = state) {
                    is ManageUiState.Loading -> SchedulingLoadingSkeleton(modifier = Modifier.weight(1f), rows = 3)
                    is ManageUiState.Error ->
                        ErrorState(
                            message = current.message,
                            modifier = Modifier.weight(1f),
                            onRetry = viewModel::load,
                        )
                    is ManageUiState.Loaded ->
                        ManageContent(
                            view = current.view,
                            mode = current.mode,
                            modifier = Modifier.weight(1f),
                            onReschedule = viewModel::openReschedule,
                            onCancel = viewModel::openCancel,
                            onAccept = viewModel::acceptProposed,
                            onDecline = viewModel::declineProposed,
                            onKeep = onBack,
                            onMessage = onMessage,
                            onPay = rememberOpenBill(onNavigate),
                            finishPaying = { payNowText ->
                                FinishPaying(
                                    manageToken = manageToken,
                                    payNowText = payNowText,
                                    onChanged = viewModel::refresh,
                                    startNow = startPaying,
                                    onStarted = { startPaying = false },
                                )
                            },
                            quoteJob = { job -> QuoteJobBlock(job, viewModel.jobCancel) },
                        )
                    else -> Unit
                }
            }
        }
    }

    val view = (state as? ManageUiState.Loaded)?.view
    if (rescheduleState !is RescheduleSheetState.Hidden) {
        RescheduleSheet(
            state = rescheduleState,
            pillar = view?.pillar ?: SchedulingPillar.Personal,
            current = view?.whenLabel,
            onMove = viewModel::confirmReschedule,
            onDismiss = viewModel::closeReschedule,
        )
    }
    if (cancelState !is CancelSheetState.Hidden) {
        CancelSheet(
            state = cancelState,
            refund = view?.refund,
            onConfirm = viewModel::confirmCancel,
            onDismiss = viewModel::closeCancel,
        )
    }
}

@Composable
private fun ManageTopBar(onBack: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface).padding(horizontal = Spacing.s2, vertical = Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier.size(34.dp).clip(RoundedCornerShape(Radii.md)).clickable(onClickLabel = "Back", onClick = onBack),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = PantopusIcon.ChevronLeft, contentDescription = "Back", size = 20.dp, tint = PantopusColors.appText)
        }
        // Design frames.jsx line 55: fontSize 15, fontWeight 600, centered.
        Text(
            text = "Your booking",
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
            modifier = Modifier.weight(1f),
            textAlign = TextAlign.Center,
        )
        Box(modifier = Modifier.size(34.dp))
    }
}

@Composable
fun ManageContent(
    view: ManageView,
    mode: ManagePolicyMode,
    onReschedule: () -> Unit,
    onCancel: () -> Unit,
    onAccept: () -> Unit,
    onDecline: () -> Unit,
    onKeep: () -> Unit,
    modifier: Modifier = Modifier,
    @Suppress("UNUSED_PARAMETER") onAddToCalendar: () -> Unit = {},
    onMessage: (BookedBusiness) -> Unit = {},
    onPay: (bill: String) -> Unit = {},
    /** The button that pays for a booking left unpaid. */
    finishPaying: @Composable (payNowText: String) -> Unit = {},
    /** A dropped quote visit's job: its line, and Cancel job while it's there. */
    quoteJob: @Composable (ManageQuoteJob) -> Unit = {},
) {
    // Within-policy (baseline) shows the Manage rows inline with no dock; every
    // blocked / proposed mode pins its CTAs in a fixed bottom dock (spec Dock).
    // One that's over or under way has only Message, so a person's or a home's has none.
    val onlyMessage = mode == ManagePolicyMode.Over || mode == ManagePolicyMode.TooLate
    val showDock = mode != ManagePolicyMode.FreeToChange && (!onlyMessage || view.business != null)
    Box(modifier = modifier.fillMaxSize()) {
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            SchedulingStatusPill(status = view.status)
            BookingSummaryCard(
                eventName = view.eventName,
                hostLabel = view.hostLabel,
                pillar = view.pillar,
                whenLabel = view.whenLabel,
                tzLabel = view.tzLabel,
            )
            view.facts.forEach { Text(text = it, style = PantopusTextStyle.small, color = PantopusColors.appText) }
            if (view.closed) {
                Text(text = "This booking is closed.", style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary)
            }
            view.quoteJob?.let { quoteJob(it) }
            view.payNowText?.let { finishPaying(it) }
            view.bill?.let { bill ->
                PrimaryButton(title = listOfNotNull("Pay", view.billText).joinToString(" "), onClick = { onPay(bill) })
            }
            policyNote(mode, view)?.let { note ->
                PolicyNoteCard(tone = note.tone, icon = note.icon, title = note.title, body = note.body, still = note.still)
            }

            // Spec FrameRescheduleClosed adds an inline "Cancel instead" link below the note.
            if (mode == ManagePolicyMode.RescheduleClosed && view.canCancel) {
                CancelInsteadLink(pillar = view.pillar, onClick = onCancel)
            }

            if (mode == ManagePolicyMode.FreeToChange) {
                Text(
                    text = "MANAGE",
                    style = PantopusTextStyle.overline,
                    color = PantopusColors.appTextSecondary,
                    modifier = Modifier.padding(top = Spacing.s2),
                )
                Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    if (view.canReschedule) {
                        ManageActionRow(
                            icon = PantopusIcon.CalendarClock,
                            label = "Reschedule",
                            sub = "Pick a new time that works for you.",
                            pillar = view.pillar,
                            onClick = onReschedule,
                        )
                    }
                    if (view.canCancel) {
                        ManageActionRow(
                            icon = PantopusIcon.XCircle,
                            label = "Cancel booking",
                            sub = view.refund?.text ?: "Release this time.",
                            destructive = true,
                            pillar = view.pillar,
                            onClick = onCancel,
                        )
                    }
                    // A business's booking can always be talked about (api/booking.md §7), not only once it's too late.
                    view.business?.let { MessageButton(it, view.pillar, onMessage) }
                }
            }
            if (showDock) {
                // Leave clearance for the pinned dock so the scroll content isn't occluded.
                Box(modifier = Modifier.height(Spacing.s16))
            }
        }
        if (showDock) {
            ManageDock(
                mode = mode,
                view = view,
                onAccept = onAccept,
                onDecline = onDecline,
                onKeep = onKeep,
                onMessage = onMessage,
                modifier = Modifier.align(Alignment.BottomCenter),
            )
        }
    }
}

/** The fixed bottom dock the policy-blocked / proposed states pin their CTAs to (spec Dock). */
@Composable
private fun ManageDock(
    mode: ManagePolicyMode,
    view: ManageView,
    onAccept: () -> Unit,
    onDecline: () -> Unit,
    onKeep: () -> Unit,
    onMessage: (BookedBusiness) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .background(PantopusColors.appSurface)
                .border(width = 1.dp, color = PantopusColors.appBorder, shape = RoundedCornerShape(Radii.xs))
                .padding(horizontal = Spacing.s4, vertical = Spacing.s4),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        when (mode) {
            ManagePolicyMode.ProposedReschedule -> {
                PrimaryButton(title = "Accept new time", onClick = onAccept)
                GhostButton(title = "Keep my current time", onClick = onDecline)
                view.business?.let { MessageButton(it, view.pillar, onMessage) }
            }
            ManagePolicyMode.Over, ManagePolicyMode.TooLate -> view.business?.let { MessageButton(it, view.pillar, onMessage) }
            ManagePolicyMode.NotOnline -> {
                view.business?.let { PrimaryButton(title = "Message ${it.name}", onClick = { onMessage(it) }) }
                GhostButton(title = "Keep my booking", onClick = onKeep)
            }
            else -> {
                // Cancel/reschedule window closed: keep + message fallback.
                GhostButton(title = "Keep my booking", onClick = onKeep)
                view.business?.let { MessageButton(it, view.pillar, onMessage) }
            }
        }
    }
}

@Composable
private fun MessageButton(
    business: BookedBusiness,
    pillar: SchedulingPillar,
    onMessage: (BookedBusiness) -> Unit,
) = HostGhostButton(title = "Message ${business.name}", pillar = pillar, onClick = { onMessage(business) })

/** A pillar-tinted "host ghost" button (surface bg, pillar text, pillar-tint border) — spec hostGhost. */
@Composable
private fun HostGhostButton(
    title: String,
    pillar: SchedulingPillar,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, pillar.accent.copy(alpha = HOST_GHOST_BORDER_ALPHA), RoundedCornerShape(Radii.lg))
                .clickable(onClick = onClick)
                .padding(vertical = Spacing.s3),
        contentAlignment = Alignment.Center,
    ) {
        Text(text = title, style = PantopusTextStyle.body, color = pillar.accent, textAlign = TextAlign.Center)
    }
}

private const val HOST_GHOST_BORDER_ALPHA = 0.4f

/** The centered primary "Cancel instead" inline link (spec FrameRescheduleClosed). */
@Composable
private fun CancelInsteadLink(
    pillar: SchedulingPillar,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick).padding(Spacing.s1),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PantopusIconImage(
            icon = PantopusIcon.XCircle,
            contentDescription = null,
            size = 14.dp,
            tint = pillar.accent,
            modifier = Modifier.padding(end = Spacing.s1),
        )
        Text(
            text = "Cancel instead",
            style = PantopusTextStyle.small,
            fontWeight = FontWeight.Bold,
            color = pillar.accent,
        )
    }
}

@Composable
private fun ManageActionRow(
    icon: PantopusIcon,
    label: String,
    sub: String,
    onClick: () -> Unit,
    pillar: SchedulingPillar = SchedulingPillar.Personal,
    destructive: Boolean = false,
) {
    val accent = if (destructive) PantopusColors.error else pillar.accent
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, if (destructive) PantopusColors.errorLight else PantopusColors.appBorderStrong, RoundedCornerShape(Radii.lg))
                .clickable(onClick = onClick)
                .padding(Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Box(
            modifier =
                Modifier.size(
                    32.dp,
                ).clip(
                    RoundedCornerShape(Radii.md),
                ).background(if (destructive) PantopusColors.errorBg else pillar.accentBg),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = icon, contentDescription = null, size = 16.dp, tint = accent)
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = label,
                style = PantopusTextStyle.small,
                fontWeight = FontWeight.Bold,
                color = if (destructive) PantopusColors.error else PantopusColors.appText,
            )
            Text(text = sub, style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary)
        }
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextMuted)
    }
}

private data class PolicyNote(
    val tone: EdgeTone,
    val icon: PantopusIcon,
    val title: String,
    val body: String,
    val still: String?,
)

private fun policyNote(
    mode: ManagePolicyMode,
    view: ManageView,
): PolicyNote? {
    val freeUntil = view.freeCancelUntilLabel?.let { " until $it" } ?: ""
    val costs = view.refund?.takeIf { !it.isFree }
    val rescheduleBy = view.rescheduleDeadlineLabel?.let { " ended $it" } ?: " has ended"
    return when (mode) {
        ManagePolicyMode.Over -> null
        ManagePolicyMode.FreeToChange ->
            if (costs == null) {
                PolicyNote(
                    EdgeTone.Success,
                    PantopusIcon.ShieldCheck,
                    "You're free to change this",
                    if (view.canCancel) "Reschedule or cancel at no charge$freeUntil." else "Reschedule at no charge.",
                    null,
                )
            } else {
                refundNote(costs)
            }
        ManagePolicyMode.RescheduleClosed ->
            PolicyNote(
                EdgeTone.Warn,
                PantopusIcon.Clock,
                "Reschedule window has closed",
                "Free reschedules$rescheduleBy.",
                listOfNotNull("You can still cancel.", view.refund?.text).joinToString(" "),
            )
        ManagePolicyMode.TooLate ->
            PolicyNote(
                EdgeTone.Warn,
                PantopusIcon.Clock,
                "It's too late to change this",
                if (hasStarted(view)) "It has already started." else "It can't be changed online any more.",
                view.business?.let { "Message ${it.name} about any change." },
            )
        ManagePolicyMode.NotOnline ->
            PolicyNote(
                EdgeTone.Warn,
                PantopusIcon.FileWarning,
                "This booking can't be changed online",
                "Your host handles reschedules and cancellations directly.",
                "Message your host and they'll sort out any change with you.",
            )
        ManagePolicyMode.ProposedReschedule ->
            PolicyNote(
                EdgeTone.Info,
                PantopusIcon.CalendarClock,
                "Your host proposed a new time",
                view.proposedWhenLabel ?: view.whenLabel,
                "Accept to confirm, or keep your current time.",
            )
    }
}

/** Nothing at all while it isn't known what cancelling costs. */
private fun refundNote(refund: CancelRefund): PolicyNote? =
    refund.text?.let {
        PolicyNote(
            if (refund.isNone) EdgeTone.Warn else EdgeTone.Info,
            PantopusIcon.FileWarning,
            "If you cancel now",
            it,
            "You can still move it to another time.",
        )
    }

private fun hasStarted(view: ManageView): Boolean = parseInstant(view.startUtc)?.isAfter(Instant.now()) == false

// ─── Reschedule sheet ───────────────────────────────────────────────────────

@Composable
private fun RescheduleSheet(
    state: RescheduleSheetState,
    pillar: SchedulingPillar,
    current: String?,
    onMove: (SlotDto) -> Unit,
    onDismiss: () -> Unit,
) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheet,
        containerColor = PantopusColors.appSurface,
        modifier = Modifier.sheetKeyboardRules(),
    ) {
        val picking = state !is RescheduleSheetState.Error && state !is RescheduleSheetState.NoSlots
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .then(if (picking) Modifier.fillMaxHeight(MOVE_SHEET_HEIGHT) else Modifier)
                    .padding(horizontal = Spacing.s4)
                    .padding(bottom = Spacing.s6),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Column {
                Text(text = "Pick a new time", style = PantopusTextStyle.h3, color = PantopusColors.appText)
                current?.let { Text(text = "Now $it", style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary) }
            }
            when (state) {
                is RescheduleSheetState.Loading, is RescheduleSheetState.Saving -> SchedulingLoadingSkeleton(rows = 3)
                is RescheduleSheetState.NoSlots ->
                    EdgeHalo(
                        tone = EdgeTone.Warn,
                        icon = PantopusIcon.CalendarX,
                        title = "No open times in this range",
                        body = "Widen the window or check back soon — availability changes often.",
                    )
                is RescheduleSheetState.Slots -> MoveTimePicker(state.slots, pillar.accent, onMove, Modifier.weight(1f))
                is RescheduleSheetState.Conflict -> {
                    EdgeHalo(
                        tone = EdgeTone.Warn,
                        icon = PantopusIcon.CalendarX,
                        title = "That time was just taken",
                        body = "These are still open.",
                    )
                    MoveTimePicker(state.alternatives, pillar.accent, onMove, Modifier.weight(1f))
                }
                is RescheduleSheetState.Error ->
                    Text(text = state.message, style = PantopusTextStyle.small, color = PantopusColors.error)
                is RescheduleSheetState.Hidden -> Unit
            }
        }
    }
}

// ─── Cancel sheet ───────────────────────────────────────────────────────────

@Composable
private fun CancelSheet(
    state: CancelSheetState,
    refund: CancelRefund?,
    onConfirm: (String?) -> Unit,
    onDismiss: () -> Unit,
) {
    val sheet = rememberModalBottomSheetState()
    var reason by remember { mutableStateOf("") }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheet,
        containerColor = PantopusColors.appSurface,
        modifier = Modifier.sheetKeyboardRules(),
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s4).padding(bottom = Spacing.s6),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            EdgeHalo(
                tone = EdgeTone.Error,
                icon = PantopusIcon.XCircle,
                title = "Cancel this booking?",
                body = refund?.text ?: "This releases your time.",
            )
            Box(
                modifier =
                    Modifier
                        .keepsKeyboard()
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(Radii.md))
                        .background(PantopusColors.appSurfaceSunken)
                        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.md))
                        .padding(Spacing.s3),
            ) {
                if (reason.isEmpty()) {
                    Text(text = "Add a reason (optional)", style = PantopusTextStyle.small, color = PantopusColors.appTextMuted)
                }
                BasicTextField(
                    value = reason,
                    onValueChange = { reason = it },
                    textStyle = PantopusTextStyle.small.copy(color = PantopusColors.appText),
                    modifier = Modifier.fillMaxWidth().testTag("cancelReasonField"),
                )
            }
            when (state) {
                is CancelSheetState.Saving -> SchedulingLoadingSkeleton(rows = 1)
                is CancelSheetState.Error -> Text(text = state.message, style = PantopusTextStyle.small, color = PantopusColors.error)
                else -> Unit
            }
            DestructiveButton(title = "Cancel booking", onClick = { onConfirm(reason) }, isLoading = state is CancelSheetState.Saving)
            GhostButton(title = "Keep my booking", onClick = onDismiss)
        }
    }
}
