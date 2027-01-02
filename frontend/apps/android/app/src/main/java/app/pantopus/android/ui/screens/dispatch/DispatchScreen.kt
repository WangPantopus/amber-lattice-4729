package app.pantopus.android.ui.screens.dispatch

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.dispatch.DispatchCancelReason
import app.pantopus.android.data.api.models.dispatch.DispatchDto
import app.pantopus.android.ui.components.DestructiveButton
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.ErrorState
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.businesses.quotes.QuoteSheet
import app.pantopus.android.ui.screens.businesses.quotes.QuoteSheetViewModel
import app.pantopus.android.ui.screens.homes.finishedjob.FinishedJobHomeSave
import app.pantopus.android.ui.screens.homes.finishedjob.finishedJob
import app.pantopus.android.ui.screens.place.components.placeSurface
import app.pantopus.android.ui.screens.place.detail.TodayHairline
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import com.stripe.android.paymentsheet.rememberPaymentSheet

/** The widest the page reads on a tablet or an unfolded phone; the quotes use it all. */
private val PAGE_WIDTH = 760.dp

/** How someone gets in, in the order the approve sheet offers them. */
private val ACCESS_KINDS = listOf("exterior_only", "person_present", "porch_pickup", "gate_code", "smart_lock_token")

/**
 * One "What do you need?" request (Track A 2A), drawn for whoever opens it: the requester, a business asked to quote,
 * a business it went past, or the business doing the job. [onOpenRoom] opens a Wave C conversation (as the business
 * when [asBusinessId] is set).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DispatchScreen(
    onBack: () -> Unit,
    onOpenRoom: (roomId: String, name: String, asBusinessId: String?) -> Unit,
    /** 2B: a Crew Day's homes, for the crew. */
    onOpenCrewDay: (groupId: String, businessId: String?) -> Unit = { _, _ -> },
    /** 2C: the request is an item; its own page takes over. */
    onOpenItem: (String) -> Unit = {},
    /** The requester's own profile, when "Save to my home" misses their date of birth. */
    onEditProfile: () -> Unit = {},
    viewModel: DispatchViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    val context = LocalContext.current
    val uri = LocalUriHandler.current
    val paymentSheet = rememberPaymentSheet { result -> viewModel.onCheckoutOutcome(StripePaymentSheets.checkoutOutcome(result)) }
    LifecycleResumeEffect(Unit) {
        viewModel.load()
        onPauseOrDispose { }
    }
    LaunchedEffect(viewModel) {
        viewModel.events.collect { event ->
            when (event) {
                is DispatchEvent.Notice -> toast.show(event.message)
                is DispatchEvent.OpenUrl -> runCatching { uri.openUri(event.url) }
                is DispatchEvent.PresentHold ->
                    paymentSheet.presentWithPaymentIntent(
                        paymentIntentClientSecret = event.sheet.clientSecret.orEmpty(),
                        configuration =
                            StripePaymentSheets.paymentConfiguration(
                                context = context,
                                customerId = event.sheet.customerId,
                                ephemeralKey = event.sheet.ephemeralKey,
                                publishableKey = event.sheet.publishableKey,
                            ),
                    )
                is DispatchEvent.PresentCheckout ->
                    paymentSheet.presentWithPaymentIntent(
                        paymentIntentClientSecret = event.payment.clientSecret.orEmpty(),
                        configuration =
                            StripePaymentSheets.paymentConfiguration(
                                context = context,
                                customerId = event.payment.customerId,
                                ephemeralKey = event.payment.ephemeralKey,
                                publishableKey = event.payment.publishableKey,
                            ),
                    )
            }
        }
    }
    val dispatch = ui.dispatch
    LaunchedEffect(dispatch?.dispatchKind) { if (dispatch?.dispatchKind == "item") onOpenItem(dispatch.id) }
    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("dispatch")) {
        Column(modifier = Modifier.fillMaxSize()) {
            ContentDetailTopBar(title = pageTitle(dispatch?.viewerRole, asked = dispatch?.invite?.pool != null), onBack = onBack)
            when {
                ui.gone ->
                    EmptyState(
                        icon = PantopusIcon.Info,
                        headline = "This request isn't here",
                        subcopy = "It may have closed, or it isn't yours to see.",
                        ctaTitle = "Back",
                        onCta = onBack,
                    )
                dispatch == null && ui.loadError != null ->
                    ErrorState(message = ui.loadError.orEmpty(), onRetry = viewModel::load)
                dispatch == null -> PagePlaceholder()
                else ->
                    PullToRefreshBox(isRefreshing = false, onRefresh = viewModel::load, modifier = Modifier.fillMaxSize()) {
                        PageBody(dispatch, ui, viewModel, onOpenRoom, onBack, onOpenCrewDay, onEditProfile)
                    }
            }
        }
        ToastHost(controller = toast)
    }
    DispatchSheets(ui, viewModel)
}

/** The top bar says whose page it is; the job's own name is the header under it. */
private fun pageTitle(
    role: String?,
    asked: Boolean,
): String =
    when (role) {
        // A person asked for a favor or paid help is asked for a yes, never a quote.
        DispatchViewModel.ROLE_INVITED, DispatchViewModel.ROLE_RELEASED -> if (asked) "Help request" else "Quote request"
        DispatchViewModel.ROLE_FULFILLER -> "Job"
        DispatchViewModel.ROLE_REQUESTER -> "Your request"
        else -> "Request"
    }

@Composable
private fun PagePlaceholder() {
    Column(modifier = Modifier.fillMaxWidth().padding(Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        Shimmer(width = 220.dp, height = 28.dp)
        Shimmer(width = 140.dp, height = 22.dp, cornerRadius = Radii.pill)
        Shimmer(width = 328.dp, height = 64.dp, cornerRadius = Radii.md, modifier = Modifier.fillMaxWidth())
        Shimmer(width = 328.dp, height = 180.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
    }
}

@Composable
private fun PageBody(
    dispatch: DispatchDto,
    ui: DispatchPageUi,
    viewModel: DispatchViewModel,
    onOpenRoom: (roomId: String, name: String, asBusinessId: String?) -> Unit,
    onBack: () -> Unit,
    onOpenCrewDay: (groupId: String, businessId: String?) -> Unit,
    onEditProfile: () -> Unit,
) {
    Box(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
        Column(
            modifier = Modifier.widthIn(max = PAGE_WIDTH).fillMaxWidth().padding(Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            DispatchJobHeader(dispatch)
            // 2B: the shared day of a Crew Day; the crew can open its homes.
            val crewGroup = dispatch.crewDay?.groupId
            CrewDayLine(
                dispatch,
                onOpenDay =
                    crewGroup?.takeIf { dispatch.viewerRole != DispatchViewModel.ROLE_REQUESTER }?.let { group ->
                        { onOpenCrewDay(group, viewModel.actingBusinessId) }
                    },
            )
            when (dispatch.viewerRole) {
                DispatchViewModel.ROLE_REQUESTER -> RequesterBody(dispatch, ui, viewModel, onOpenRoom, onEditProfile)
                DispatchViewModel.ROLE_INVITED ->
                    if (dispatch.invite?.pool != null) {
                        HelperInviteAnswer(
                            dispatch,
                            busy = ui.busy != null,
                            onAccept = viewModel::accept,
                            onDecline = { viewModel.decline(onBack) },
                        )
                    } else {
                        InviteAnswer(
                            dispatch,
                            busy = ui.busy != null,
                            onQuote = viewModel::openQuote,
                            onDecline = { viewModel.decline(onBack) },
                        )
                    }
                DispatchViewModel.ROLE_RELEASED -> ReleasedLine(dispatch)
                DispatchViewModel.ROLE_FULFILLER -> FulfillerBody(dispatch, ui, viewModel, onOpenRoom)
            }
            AttentionAndCancel(dispatch, ui, viewModel) { room ->
                onOpenRoom(room, (dispatch.fulfiller?.name ?: dispatch.fulfillerPerson?.name).orEmpty(), null)
            }
            Spacer(Modifier.height(Spacing.s10))
        }
    }
}

@Composable
private fun RequesterBody(
    dispatch: DispatchDto,
    ui: DispatchPageUi,
    viewModel: DispatchViewModel,
    onOpenRoom: (roomId: String, name: String, asBusinessId: String?) -> Unit,
    onEditProfile: () -> Unit,
) {
    val quotes = dispatch.quotes.orEmpty()
    val pending = dispatch.pendingApproval?.pay != null
    MovedDayApproval(dispatch, busy = ui.busy == DispatchViewModel.BUSY_APPROVE, onApprove = viewModel::approveChange)
    val helper = dispatch.fulfiller?.name ?: dispatch.fulfillerPerson?.name
    when {
        pending -> PendingDeposit(dispatch, busy = ui.busy == DispatchViewModel.BUSY_APPROVE, onPay = viewModel::payPendingDeposit)
        helper != null ->
            BookedJob(
                dispatch,
                onMessage =
                    dispatch.roomId?.takeIf { it.isNotBlank() }?.let { room ->
                        { onOpenRoom(room, helper, null) }
                    },
                onEditAccess = viewModel::openAccess.takeIf { dispatch.status in setOf("scheduled", "in_motion") },
                onRemoveAccess = viewModel::removeAccessNote.takeIf { dispatch.status in setOf("scheduled", "in_motion") },
            )
        quotes.isNotEmpty() ->
            QuoteComparison(
                quotes,
                canApprove = dispatch.actions?.approve == true,
                onApprove = viewModel::openApprove,
                onMessage = { quote -> quote.roomId?.let { onOpenRoom(it, quote.business?.name.orEmpty(), null) } },
            )
        dispatch.status in setOf("routing", "offers_ready") ->
            if (dispatch.routeMode in setOf("favor", "individual_paid")) AskingPeople() else WaitingForQuotes(dispatch)
    }
    PaymentLines(dispatch.payment.orEmpty())
    RailActions(dispatch, ui.busy, onPay = viewModel::pay, onRefund = viewModel::refund)
    ProofCard(dispatch)
    if (dispatch.actions?.confirm == true) {
        PrimaryButton(
            title = "Confirm complete",
            onClick = viewModel::confirm,
            isLoading = ui.busy == DispatchViewModel.BUSY_CONFIRM,
            modifier = Modifier.fillMaxWidth().testTag("dispatch.confirm"),
        )
    }
    dispatch.finishedJob(addressText(dispatch.address)?.replace("\n", ", "))?.let { job ->
        FinishedJobHomeSave(job, onEditProfile, isSaved = dispatch.homeLogId != null, onSaved = viewModel::load)
    }
}

@Composable
private fun FulfillerBody(
    dispatch: DispatchDto,
    ui: DispatchPageUi,
    viewModel: DispatchViewModel,
    onOpenRoom: (roomId: String, name: String, asBusinessId: String?) -> Unit,
) {
    ui.run?.let { run -> RunPickupCard(run, busy = ui.busy == DispatchViewModel.BUSY_COLLECTED, onCollected = viewModel::collected) }
    BusinessJob(
        dispatch,
        onMessage =
            dispatch.roomId?.takeIf { it.isNotBlank() }?.let { room ->
                { onOpenRoom(room, dispatch.customer?.name.orEmpty(), viewModel.actingBusinessId) }
            },
    )
    PaymentLines(dispatch.payment.orEmpty())
    ProofCard(dispatch)
    JobActions(dispatch, busy = ui.busy != null, onTheWay = viewModel::onTheWay, onDone = viewModel::openReport)
    RailActions(dispatch, ui.busy, onPay = viewModel::pay, onRefund = viewModel::refund)
}

/** "Something's wrong" (one tap, then the team's mail link) and cancel (asked once), for whoever the server allows. */
@Composable
private fun ColumnScope.AttentionAndCancel(
    dispatch: DispatchDto,
    ui: DispatchPageUi,
    viewModel: DispatchViewModel,
    /** The conversation with the business (the paid-deposit refusal's other door). */
    onMessage: (roomId: String) -> Unit,
) {
    var cancelling by rememberSaveable { mutableStateOf(false) }
    dispatch.attention?.supportUrl?.takeIf { it.isNotBlank() }?.let {
        Text(
            "We've paused this job and told the Pantopus team. Write to them about what happened:",
            fontSize = 13.sp,
            lineHeight = 18.sp,
            color = PantopusColors.appTextSecondary,
        )
        GhostButton(
            title = "Contact Pantopus support",
            onClick = viewModel::openSupport,
            modifier = Modifier.fillMaxWidth().testTag("dispatch.support"),
        )
    }
    if (dispatch.actions?.attention == true) {
        GhostButton(
            title = "Something's wrong",
            onClick = viewModel::attention,
            isLoading = ui.busy == DispatchViewModel.BUSY_ATTENTION,
            modifier = Modifier.fillMaxWidth().testTag("dispatch.attention"),
        )
    }
    if (dispatch.actions?.cancel == true) {
        val business = dispatch.viewerRole == DispatchViewModel.ROLE_FULFILLER
        Text(
            if (business) "Cancel job" else "Cancel request",
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.error,
            modifier =
                Modifier
                    .align(Alignment.CenterHorizontally)
                    .clickable(role = Role.Button) { cancelling = true }
                    .padding(Spacing.s3)
                    .testTag("dispatch.cancel"),
        )
    }
    if (cancelling) {
        CancelDialog(dispatch, onKeep = { cancelling = false }) { reason ->
            cancelling = false
            viewModel.cancel(reason)
        }
    }
    ui.depositPaid?.let { refused -> DepositPaidDialog(refused, viewModel, onMessage) }
}

/** Asked once. The requester may also say why, or not: only they read it again. */
@Composable
private fun CancelDialog(
    dispatch: DispatchDto,
    onKeep: () -> Unit,
    onCancel: (DispatchCancelReason?) -> Unit,
) {
    val doesTheJob = dispatch.viewerRole == DispatchViewModel.ROLE_FULFILLER
    var reason by rememberSaveable { mutableStateOf<DispatchCancelReason?>(null) }
    AlertDialog(
        onDismissRequest = onKeep,
        title = { Text(if (doesTheJob) "Cancel this job?" else "Cancel this request?") },
        text = {
            Column(modifier = Modifier.verticalScroll(rememberScrollState())) {
                Text(cancelWords(dispatch))
                if (!doesTheJob) {
                    Text(
                        "Why, if you’d like to say. Only you see it here.",
                        fontSize = 13.sp,
                        color = PantopusColors.appTextSecondary,
                        modifier = Modifier.padding(top = Spacing.s3, bottom = Spacing.s1),
                    )
                    DispatchCancelReason.entries.forEach { option ->
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier =
                                Modifier
                                    .fillMaxWidth()
                                    .heightIn(min = 48.dp)
                                    // Tapped again, a chosen one is taken back: none is needed.
                                    .selectable(selected = reason == option, role = Role.RadioButton) {
                                        reason = option.takeIf { it != reason }
                                    }.testTag("dispatch.cancel.${option.wireValue}"),
                        ) {
                            RadioButton(selected = reason == option, onClick = null)
                            Text(option.label, modifier = Modifier.padding(start = Spacing.s3))
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = { onCancel(reason) }) { Text("Cancel it", color = PantopusColors.error) } },
        dismissButton = { TextButton(onClick = onKeep) { Text("Keep it") } },
    )
}

/** A cancel refused because the deposit is paid: the server's words and both doors (the business, or the team). */
@Composable
private fun DepositPaidDialog(
    refused: DispatchDepositPaidUi,
    viewModel: DispatchViewModel,
    onMessage: (roomId: String) -> Unit,
) {
    AlertDialog(
        onDismissRequest = viewModel::closeDepositPaid,
        title = { Text("Your deposit is paid") },
        text = { Text(refused.message) },
        confirmButton = {
            TextButton(onClick = {
                viewModel.closeDepositPaid()
                viewModel.attention()
            }) { Text("Something's wrong") }
        },
        dismissButton = {
            val room = refused.roomId
            if (room != null) {
                TextButton(onClick = {
                    viewModel.closeDepositPaid()
                    onMessage(room)
                }) { Text("Message the business") }
            } else {
                TextButton(onClick = viewModel::closeDepositPaid) { Text("OK") }
            }
        },
    )
}

private fun cancelWords(dispatch: DispatchDto): String =
    when {
        dispatch.viewerRole == DispatchViewModel.ROLE_FULFILLER -> "The customer is told. A deposit they paid is refunded in full first."
        dispatch.fulfiller != null -> "The business is told, and your address and access note lock again at once."
        else -> "The businesses you asked won't be able to quote on it any more."
    }

/** The sheets: approve (with the access note), the access note while booked, "Mark done", and the business's quote. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DispatchSheets(
    ui: DispatchPageUi,
    viewModel: DispatchViewModel,
) {
    ui.approving?.let { sheet ->
        DispatchSheet(onDismiss = viewModel::closeApprove, tag = "dispatch.approveSheet") {
            ApproveSheetBody(sheet, ui.dispatch?.routeMode == "crew_day", ui.busy == DispatchViewModel.BUSY_APPROVE, viewModel)
        }
    }
    ui.editingAccess?.let { sheet ->
        DispatchSheet(onDismiss = viewModel::closeAccess, tag = "dispatch.accessSheet") {
            Text("Getting in", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
            AccessFields(sheet, viewModel)
            sheet.error?.let { Text(it, fontSize = 13.sp, color = PantopusColors.error) }
            PrimaryButton(
                title = "Save",
                onClick = viewModel::saveAccess,
                isLoading = ui.busy == DispatchViewModel.BUSY_ACCESS,
                modifier = Modifier.fillMaxWidth().testTag("dispatch.accessSheet.save"),
            )
        }
    }
    if (ui.reporting) {
        val photos by viewModel.proofPhotos.photos.collectAsStateWithLifecycle()
        val pick = rememberDispatchPhotoPicker(viewModel.proofPhotos::add)
        DispatchSheet(onDismiss = viewModel::closeReport, tag = "dispatch.reportSheet") {
            Text("Mark the job done", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
            Text(
                "Before and after photos help them confirm. They're saved with the job.",
                fontSize = 13.sp,
                color = PantopusColors.appTextSecondary,
            )
            DispatchPhotoRow(photos, onAdd = pick, onRemove = viewModel.proofPhotos::remove, onRetry = viewModel.proofPhotos::retry)
            PantopusTextField(
                label = "What you did (optional)",
                value = ui.reportNotes,
                onValueChange = viewModel::setReportNotes,
                minLines = 3,
                fieldTestTag = "dispatch.reportSheet.notes",
                modifier = Modifier.fillMaxWidth(),
            )
            PrimaryButton(
                title = "Mark done",
                onClick = viewModel::reportDone,
                isLoading = ui.busy == DispatchViewModel.BUSY_STATUS,
                modifier = Modifier.fillMaxWidth().testTag("dispatch.reportSheet.send"),
            )
        }
    }
    val dispatch = ui.dispatch
    val inviteId = dispatch?.invite?.id
    val businessId = viewModel.actingBusinessId
    val quotingInvite = inviteId?.takeIf { ui.quoting }
    if (dispatch != null && quotingInvite != null && businessId != null) {
        val sheet: QuoteSheetViewModel = hiltViewModel(key = "dispatchQuoteSheet")
        val about = listOfNotNull(dispatch.scope?.categoryLabel, dispatch.areaLabel).filter { it.isNotBlank() }.joinToString(" in ")
        LaunchedEffect(quotingInvite) {
            sheet.openForInvite(businessId, quotingInvite, about, changing = dispatch.invite?.status == "quoted")
        }
        ModalBottomSheet(
            modifier = Modifier.sheetKeyboardRules(),
            onDismissRequest = viewModel::closeQuote,
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = PantopusColors.appBg,
        ) {
            QuoteSheet(viewModel = sheet, taxOffered = false, canOpenPayouts = false, onOpenPayouts = {}, onSent = viewModel::quoteSent)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DispatchSheet(
    onDismiss: () -> Unit,
    tag: String,
    content: @Composable () -> Unit,
) {
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .imePadding()
                    .navigationBarsPadding()
                    .padding(horizontal = Spacing.s4)
                    .padding(bottom = Spacing.s5)
                    .testTag(tag),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) { content() }
    }
}

/** The terms the person binds to (D2-INV-5), how the business gets in, and Approve (with the deposit by card). */
@Composable
private fun ApproveSheetBody(
    sheet: DispatchApproveUi,
    isCrewDay: Boolean,
    busy: Boolean,
    viewModel: DispatchViewModel,
) {
    val quote = sheet.quote
    val business = quote.business?.name?.takeIf { it.isNotBlank() } ?: "this business"
    Text("Choose $business", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
    Column(modifier = Modifier.fillMaxWidth().placeSurface().padding(horizontal = 14.dp)) {
        val rows =
            listOf(
                "Price" to quote.totalText,
                "Deposit" to quote.depositText?.takeIf { (quote.depositCents ?: 0) > 0 },
                "When" to windowText(quote.proposedWindow),
                "Notes" to quote.scopeNotes,
            ).mapNotNull { (label, value) -> value?.takeIf { it.isNotBlank() }?.let { label to it } }
        rows.forEachIndexed { index, (label, value) ->
            if (index > 0) TodayHairline()
            DetailRow(label, value)
        }
    }
    Text(
        "You're agreeing to these terms. If $business changes them, you'll be asked again.",
        fontSize = 12.5.sp,
        color = PantopusColors.appTextSecondary,
    )
    if (isCrewDay && sheet.error == null) {
        Text(
            "If this group day still takes reservations, you can place a hold on your card for the quoted price. " +
                "Your card is charged when you confirm the work. If you don't answer or report a problem within a day " +
                "after it's marked done, it counts as confirmed.",
            fontSize = 12.5.sp,
            color = PantopusColors.appTextSecondary,
        )
    }
    AccessFields(sheet, viewModel)
    sheet.error?.let {
        Text(
            it,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.error,
            modifier = Modifier.testTag("dispatch.approveSheet.error"),
        )
    }
    val deposit = quote.depositText?.takeIf { (quote.depositCents ?: 0) > 0 }
    PrimaryButton(
        title = if (deposit != null) "Choose and pay $deposit deposit" else "Choose $business",
        onClick = { viewModel.approve() },
        isLoading = busy,
        modifier = Modifier.fillMaxWidth().testTag("dispatch.approveSheet.approve"),
    )
    if (sheet.noteRefused) {
        DestructiveButton(
            title = "Choose without the note",
            onClick = { viewModel.approve(withoutNote = true) },
            isEnabled = !busy,
            modifier = Modifier.fillMaxWidth().testTag("dispatch.approveSheet.withoutNote"),
        )
    }
    PrivacyLine("They see your address and note only from a day before the visit until a day after, and never after the job is done.")
}

/** How someone gets in, and a note for gate codes and the like; optional. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AccessFields(
    sheet: DispatchApproveUi,
    viewModel: DispatchViewModel,
) {
    Text("How do they get in? (optional)", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        ACCESS_KINDS.forEach { kind ->
            val chosen = sheet.accessKind == kind
            AccessChip(accessKindWords(kind).orEmpty(), chosen, "dispatch.access.$kind") {
                viewModel.setAccessKind(if (chosen) null else kind)
            }
        }
    }
    if (sheet.accessKind != null) {
        PantopusTextField(
            label = "Access note (optional)",
            value = sheet.accessNote,
            onValueChange = viewModel::setAccessNote,
            placeholder = "Gate code, where the key is, the dog's name…",
            minLines = 2,
            fieldTestTag = "dispatch.access.note",
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

@Composable
internal fun AccessChip(
    label: String,
    chosen: Boolean,
    tag: String,
    onClick: () -> Unit,
) {
    Text(
        text = label,
        color = if (chosen) PantopusColors.appTextInverse else PantopusColors.appText,
        fontSize = 13.sp,
        fontWeight = FontWeight.SemiBold,
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(if (chosen) PantopusColors.primary600 else PantopusColors.appSurface)
                .border(1.dp, if (chosen) PantopusColors.primary600 else PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                .clickable(role = Role.RadioButton, onClick = onClick)
                .semantics { selected = chosen }
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag(tag),
    )
}
