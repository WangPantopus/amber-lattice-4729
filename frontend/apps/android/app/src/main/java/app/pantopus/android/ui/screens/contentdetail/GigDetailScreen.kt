@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "TooManyFunctions")
@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package app.pantopus.android.ui.screens.contentdetail

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.core.security.SensitiveClipboard
import app.pantopus.android.data.api.models.offers.BidDto
import app.pantopus.android.data.homes.FinishedJob
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastAppearance
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.components.toastDurationMillis
import app.pantopus.android.ui.screens.deals.bid.BidPurpose
import app.pantopus.android.ui.screens.deals.compare.Covering
import app.pantopus.android.ui.screens.deals.compare.LocalCovering
import app.pantopus.android.ui.screens.gigs.again.BookAgainEntry
import app.pantopus.android.ui.screens.gigs.checkout.GigBidCheckoutHost
import app.pantopus.android.ui.screens.gigs.gigMoney
import app.pantopus.android.ui.screens.gigs.inquiry.TaskInquiryPanel
import app.pantopus.android.ui.screens.gigs.inquiry.TaskInquirySource
import app.pantopus.android.ui.screens.gigs.inquiry.withBusinessQuotes
import app.pantopus.android.ui.screens.gigs.offerWord
import app.pantopus.android.ui.screens.homes.finishedjob.FinishedJobHomeSave
import app.pantopus.android.ui.screens.inbox.items.SendInChat
import app.pantopus.android.ui.screens.insights.OwnInsights
import app.pantopus.android.ui.screens.my_bids.EditBidFailure
import app.pantopus.android.ui.screens.my_bids.EditBidSheetContent
import app.pantopus.android.ui.screens.my_bids.EditBidSheetTarget
import app.pantopus.android.ui.screens.root.NotYetAvailableView
import app.pantopus.android.ui.screens.saved.SavedDoor
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import com.stripe.android.paymentsheet.rememberPaymentSheet
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

@Suppress("CyclomaticComplexMethod", "LongParameterList")
@Composable
fun GigDetailScreen(
    onBack: () -> Unit = {},
    onOpenChat: (
        roomId: String,
        displayName: String,
        initials: String,
        verified: Boolean,
        asBusinessUserId: String?,
    ) -> Unit = { _, _, _, _, _ -> },
    onOpenPayouts: () -> Unit = {},
    people: GigPersonRoutes = GigPersonRoutes(),
    /** Wave 4 (Step 6b): opens Create Business from the post-Gig 60-second worker prompt. */
    onCreateBusiness: () -> Unit = {},
    /** Your own profile, when "Save to my home" misses your date of birth. */
    onEditProfile: () -> Unit = {},
    /** What a job includes, Compare bids and the one sheet (`gig_scope`); null while it is off. */
    deals: GigDealRoutes? = null,
    viewModel: GigDetailViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val tipScope = rememberCoroutineScope()
    val tipRecovery = remember(viewModel, tipScope) { viewModel.createTipRecovery(tipScope) }
    val tipStatus by tipRecovery.status.collectAsStateWithLifecycle()
    val tipState by tipRecovery.state.collectAsStateWithLifecycle()
    val saved by viewModel.saved.collectAsStateWithLifecycle()
    val stopState by viewModel.taskStop.state.collectAsStateWithLifecycle()
    // What a bid says they read is what stands on this page.
    SideEffect { deals?.readKey = { viewModel.gigSnapshot()?.readKey } }
    // What changed while the app was away, an automatic booking for one.
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { viewModel.left() }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.returned() }
    val covering = remember { Covering() }
    // Bidder side — the viewer's own live bid, if any.
    val viewerBid by viewModel.viewerBid.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var sheetTarget by remember { mutableStateOf<EditBidSheetTarget?>(null) }
    var deliveryTarget by remember { mutableStateOf<DeliveryProofTarget?>(null) }
    var showTipSheet by remember { mutableStateOf(false) }
    var showReportSheet by remember { mutableStateOf(false) }
    val shownTask by viewModel.gig.collectAsStateWithLifecycle()
    val suggestion = viewModel.newTimeTarget(shownTask)
    var showRescheduleSheet by remember(viewModel, suggestion) { mutableStateOf(false) }
    var showSuggestSheet by remember { mutableStateOf(false) }
    var showPayoutPrompt by remember { mutableStateOf(false) }
    var toastText by remember { mutableStateOf<String?>(null) }
    // Failures use the error colour; everything else keeps the success pill.
    var toastIsError by remember { mutableStateOf(false) }
    val showToast: (String, Boolean) -> Unit = { text, isError ->
        toastText = text
        toastIsError = isError
    }
    SideEffect { covering.isUp = toastText != null }
    val formSaid = deals?.said?.collectAsStateWithLifecycle()?.value
    LaunchedEffect(formSaid) {
        formSaid?.let {
            showToast(it, false)
            deals.onSaid()
        }
    }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val deliverySheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val tipSheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val reportSheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val rescheduleSheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    tipState.presentation?.let { original ->
        key(original.token) {
            val tipPaymentSheet =
                rememberPaymentSheet { result ->
                    tipRecovery.onOutcome(original.token, StripePaymentSheets.checkoutOutcome(result))
                }
            LaunchedEffect(original.token) {
                val params = tipRecovery.claimSheet(original.token) ?: return@LaunchedEffect
                showTipSheet = false
                tipPaymentSheet.presentWithPaymentIntent(
                    paymentIntentClientSecret = params.clientSecret.orEmpty(),
                    configuration =
                        StripePaymentSheets.paymentConfiguration(
                            context,
                            params.customer,
                            params.ephemeralKey,
                            params.publishableKey,
                        ),
                )
            }
        }
    }
    LaunchedEffect(tipRecovery) { tipRecovery.prepare(retainedOnly = true) }
    LaunchedEffect(tipState.invalidated) { if (tipState.invalidated) showTipSheet = false }
    DisposableEffect(tipRecovery) {
        onDispose { tipRecovery.retire() }
    }

    // Phase 5 — second PaymentSheet for accept-bid / instant-accept checkouts.
    val lifecyclePaymentSheet =
        rememberPaymentSheet { result ->
            viewModel.onLifecycleCheckoutOutcome(StripePaymentSheets.checkoutOutcome(result))
        }

    GigBidCheckoutHost(viewModel.bidCheckout)
    app.pantopus.android.ui.screens.gigs.refunds.GigRefundSheet(viewModel.refunds)
    app.pantopus.android.ui.screens.gigs.authorization.GigAssignedAuthorizationHost(viewModel.assignedAuthorization)
    app.pantopus.android.ui.screens.gigs.stop.GigStopSheet(
        viewModel.taskStop,
        onReschedule = if (viewModel.canSuggestNewTime()) ({ showRescheduleSheet = true }) else null,
        priceStyle = viewModel.gigSnapshot()?.priceStyle,
        privateVisit = viewModel.gigSnapshot()?.privateVisit == true,
    )

    androidx.lifecycle.compose.LifecycleResumeEffect(viewModel) {
        viewModel.resumeDetail()
        onPauseOrDispose { viewModel.pauseDetail() }
    }
    // Phase 5 — join the gig:<id> realtime room while the screen is visible.
    DisposableEffect(Unit) {
        viewModel.joinRealtime()
        onDispose { viewModel.leaveRealtime() }
    }
    LaunchedEffect(Unit) {
        viewModel.lifecycleEvents.collect { event ->
            when (event) {
                is GigLifecycleEvent.Toast -> showToast(event.text, event.isError)
                GigLifecycleEvent.SetUpPayouts -> showPayoutPrompt = true
                is GigLifecycleEvent.PresentPaymentSheet ->
                    lifecyclePaymentSheet.presentWithPaymentIntent(
                        paymentIntentClientSecret = event.params.clientSecret.orEmpty(),
                        configuration =
                            StripePaymentSheets.paymentConfiguration(
                                context = context,
                                customerId = event.params.customer,
                                ephemeralKey = event.params.ephemeralKey,
                                publishableKey = event.params.publishableKey,
                            ),
                    )
            }
        }
    }
    LaunchedEffect(Unit) {
        viewModel.openChatEvents.collect { event ->
            onOpenChat(event.roomId, event.displayName, event.initials, event.verified, event.asBusinessUserId)
        }
    }
    // A freshly minted status link goes straight to the clipboard — RN's
    // `ETATracker` copies and never opens the system share sheet
    // (`components/gig-detail-v2/ETATracker.tsx:57`).
    LaunchedEffect(Unit) {
        viewModel.liveStatusEvents.collect { event ->
            SensitiveClipboard.copy(context, "Live status link", event.url)
            showToast("Live status link copied — it expires in 24 hours.", false)
        }
    }
    // Tip success → toast (PaymentSheet itself surfaces decline / SCA errors).
    LaunchedEffect(tipStatus) {
        when (val status = tipStatus) {
            TipStatus.Succeeded -> showToast("Tip sent — thank you!", false)
            TipStatus.Canceled -> showToast("The original tip is canceled with no charge.", false)
            is TipStatus.Failed -> showToast(status.message, true)
            else -> Unit
        }
    }

    val openChat: () -> Unit = { viewModel.openGigChat() }

    LaunchedEffect(toastText) {
        if (toastText != null) {
            // "Saved." has a button, so it stays long enough to reach it.
            val shown = if (toastText == SavedDoor.SAVED) SavedDoor.TOAST_MILLIS else 2_500L
            kotlinx.coroutines.delay(toastDurationMillis(toastText.orEmpty(), minimumMillis = shown))
            toastText = null
        }
    }

    // Phase 5 work item 6 — share via the system sheet with the web link.
    val shareGig: () -> Unit = {
        val url = GigDetailViewModel.shareUrl(viewModel.currentGigId())
        val title = viewModel.gigSnapshot()?.title
        val intent =
            android.content.Intent(android.content.Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(
                    android.content.Intent.EXTRA_TEXT,
                    if (title.isNullOrEmpty()) url else "$title — $url",
                )
            }
        context.startActivity(android.content.Intent.createChooser(intent, "Share task"))
    }

    val overflowItems =
        buildList {
            viewModel.insightsPath()?.takeIf { LaunchFeatures.openGigs }?.let { path ->
                add(ContentDetailOverflowItem(label = "View insights", testTag = "gigDetail.insights") { OwnInsights.open(path) })
            }
            // Poster or assigned helper on a live task can mint a 24h public
            // status link (`POST /api/gigs/:gigId/share-status`); the link is
            // copied, not shared through the system sheet.
            if (viewModel.canShareLiveStatus()) {
                add(
                    ContentDetailOverflowItem(
                        label = "Share live status",
                        testTag = "gigDetail.shareLiveStatus",
                        onClick = { viewModel.shareLiveStatus() },
                    ),
                )
            }
            // Launch cut #4 (Open Gigs): no public task link to share.
            if (LaunchFeatures.openGigs) {
                add(
                    ContentDetailOverflowItem(label = "Send in a chat", testTag = "gigDetail.sendInChat") {
                        SendInChat.open("task", viewModel.currentGigId())
                    },
                )
                add(ContentDetailOverflowItem(label = "Share", testTag = "gigDetail.share", onClick = shareGig))
            }
            add(
                ContentDetailOverflowItem(
                    label = "Report task",
                    testTag = "gigDetail.report",
                    onClick = { showReportSheet = true },
                ),
            )
            // Launch cut #4 (Open Gigs): "Replace worker" reopens bidding.
            if (viewModel.canReplaceWorker() && LaunchFeatures.openGigs) {
                add(
                    ContentDetailOverflowItem(
                        label = "Replace worker",
                        testTag = "gigDetail.replaceWorker",
                        onClick = { viewModel.openTaskStop("reopen_bidding") },
                    ),
                )
            }
            if (stopState.recoveryAvailable) {
                add(
                    ContentDetailOverflowItem(
                        label = "Task action status",
                        testTag = "gigDetail.stopRecovery",
                        onClick = { viewModel.openTaskStopRecovery() },
                    ),
                )
            }
            // Open and assigned actions share the same durable stop gateway.
            if (viewModel.canCloseTask()) {
                add(
                    ContentDetailOverflowItem(
                        label = "Close task",
                        testTag = "gigDetail.close",
                        onClick = { viewModel.openTaskStop("close") },
                    ),
                )
            }
            if (viewModel.canSuggestNewTime()) {
                add(
                    ContentDetailOverflowItem(
                        label = "Suggest a new time",
                        testTag = "gigDetail.reschedule",
                        onClick = { showRescheduleSheet = true },
                    ),
                )
            }
            if (viewModel.canCancelTask()) {
                add(
                    ContentDetailOverflowItem(
                        label = "Cancel task",
                        testTag = "gigDetail.cancel",
                        onClick = { viewModel.openTaskStop("cancel") },
                    ),
                )
            }
        }

    LaunchedEffect(stopState.recoveryError) { stopState.recoveryError?.let { showToast(it, true) } }

    var proofAssignment by remember { mutableStateOf<GigDetailViewModel.DeliveryAssignment?>(null) }
    val proofLost = deliveryTarget != null && viewModel.deliveryAssignmentLost(proofAssignment)
    if (proofLost) {
        LaunchedEffect(deliveryTarget) {
            viewModel.retireDeliveryProof()
            deliveryTarget = null
            proofAssignment = null
        }
    }

    // Launch cut #4 (Open Gigs): a task the viewer neither posted nor works is open-task
    // browsing, hidden for the first launch; the detail and lifecycle of their own tasks stay,
    // and a business's owner and staff see its tasks.
    if (!LaunchFeatures.openGigs && state is ContentDetailUiState.Loaded && !viewModel.viewerIsPartOfTask()) {
        NotYetAvailableView(tabName = "Open tasks", icon = PantopusIcon.Info, onBack = onBack)
        return
    }

    val asked = viewModel.gigSnapshot()?.askedOfHelpers ?: 0
    // Retained originals keep the existing tip action reachable even if task terms changed.
    val myTalks = deals?.let { hiltViewModel<MyTalkViewModel>() }
    val myTalk = myTalks?.let { MyTalkOf(it, state, viewModel.canDiscuss(), deals, showToast) }
    val task by viewModel.gig.collectAsStateWithLifecycle()
    val inquiry = TaskInquirySource.of(task, viewModel.viewerIsOwner())
    val detailState = tipRecoveryDetailState(state, tipState).withTerms(myTalk?.start).withBusinessQuotes(inquiry)
    CompositionLocalProvider(LocalCovering provides covering) {
        ContentDetailShell(
            state = detailState,
            onBack = onBack,
            onPrimaryAction = {
                val gig = (state as? ContentDetailUiState.Loaded)?.content?.hero
                when {
                    (detailState as? ContentDetailUiState.Loaded)?.content?.dock?.primary?.enabled != true -> Unit
                    // Poster on a completed gig → Send-a-tip sheet (Block 3D).
                    viewModel.canTip() || tipState.originalAmount != null -> {
                        showTipSheet = true
                        tipRecovery.prepare()
                    }
                    // Assigned worker on an in-progress task → Delivery Proof sheet.
                    viewModel.canMarkDelivered() -> {
                        proofAssignment = viewModel.deliveryAssignment() ?: return@ContentDetailShell
                        deliveryTarget =
                            DeliveryProofTarget(
                                id = "deliver",
                                gigId = viewModel.currentGigId(),
                                gigTitle = gig?.title ?: "this task",
                                paid = viewModel.isPaidTask(),
                                photoRequired = viewModel.gigSnapshot()?.deliveryProofRequired == true,
                            )
                    }
                    // Assigned worker → start the task (the Task progress panel's action).
                    viewModel.canStartTask() -> viewModel.startTask()
                    // Phase 5 work item 3 — instant accept claims the task directly.
                    viewModel.canInstantAccept() -> viewModel.instantAccept()
                    // The bid form asks what they provide; a yes to a price does too, once the task asks for something.
                    deals != null && viewModel.canSayYes() && asked > 0 -> deals.onBid(BidPurpose.Yes)
                    // A set price: one tap says yes to it.
                    viewModel.canSayYes() -> viewModel.sayYesToPrice()
                    deals != null -> deals.onBid(BidPurpose.Bid)
                    // The viewer already bid → the same sheet in edit mode,
                    // pre-filled; `bidId != null` flips submit to a PUT update.
                    viewModel.viewerCanEditBid() ->
                        sheetTarget = editBidTarget(viewModel, viewerBid, gig?.title)
                    else -> {
                        viewModel.formOpened()
                        sheetTarget =
                            EditBidSheetTarget(
                                id = "new-bid",
                                gigId = viewModel.currentGigId(),
                                gigTitle = gig?.title ?: "this task",
                                bidId = null,
                                word = offerWord(viewModel.gigSnapshot()?.priceStyle, category = viewModel.gigSnapshot()?.category),
                            )
                    }
                }
            },
            onSecondaryAction = openChat,
            onQuietAction = {
                when {
                    myTalk?.start != null -> myTalks?.suggest()
                    deals != null && asked > 0 -> deals.onBid(BidPurpose.Suggest)
                    else -> {
                        viewModel.formOpened()
                        showSuggestSheet = true
                    }
                }
            },
            onRetry = { viewModel.load() },
            onMessageCounterparty = openChat,
            onOpenCounterparty = people.onProfile,
            overflowItems = overflowItems,
            // P1.C — bookmark toggle in the top bar; optimistic flip with
            // revert + toast on failure.
            topBarAccessory = {
                // Launch cut #4 (Open Gigs): no task bookmarks.
                if (LaunchFeatures.openGigs) {
                    GigSaveToggle(
                        saved = saved,
                        onToggle = { viewModel.toggleSave(showToast) },
                    )
                }
            },
            notice = {
                if (state is ContentDetailUiState.Loaded) {
                    GigNewTime(viewModel, asked = true) { showRescheduleSheet = true }
                    GigPayoutSetup(viewModel, showToast)
                    deals?.let { ways ->
                        // The discussion first, then their bid.
                        myTalk?.item?.let { MyTalkNotice(it, ways) }
                        BidOutdated(viewModel, ways)
                    }
                }
            },
            scrollFooter = {
                if (state is ContentDetailUiState.Loaded) {
                    GigLifecycleSections(viewModel, deals, onSuggestNewTime = { showRescheduleSheet = true })
                    TaskInquiryPanel(inquiry, people.onQuote)
                    if (viewModel.isCompletedWorker()) {
                        app.pantopus.android.ui.components.GigWorkerBusinessPromptCard(
                            onCreateBusiness = onCreateBusiness,
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
                        )
                    }
                    if (viewModel.isCompletedOwner()) {
                        shownTask?.id?.let { BookAgainEntry(it, people.onVisit, Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) }
                        FinishedJobHomeSave(
                            FinishedJob.Task(viewModel.currentGigId()),
                            onEditProfile,
                            Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
                        )
                        app.pantopus.android.ui.components.GigOwnerInviteWorkerCard(
                            workerName = null,
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
                        )
                    }
                    // Bidder side — "Your bid" with Update / Withdraw and,
                    // while a counter-offer is live, Accept / Decline.
                    // Launch cut #4 (Open Gigs): bids and task Q&A are hidden.
                    if (viewModel.isSetPrice()) {
                        if (LaunchFeatures.openGigs && !viewModel.viewerIsPartOfTask()) GigMyOfferPanel(viewModel, deals)
                    } else if (viewModel.showViewerBidPanel() && LaunchFeatures.openGigs) {
                        val heroTitle = (state as? ContentDetailUiState.Loaded)?.content?.hero?.title
                        GigViewerBidPanel(
                            viewModel = viewModel,
                            onEditBid = {
                                if (deals != null) {
                                    deals.onBid(
                                        BidPurpose.Bid,
                                    )
                                } else {
                                    sheetTarget = editBidTarget(viewModel, viewerBid, heroTitle)
                                }
                            },
                        )
                    }
                    if (LaunchFeatures.openGigs) {
                        GigQuestionsSection(viewModel) { message -> showToast(message, true) }
                    }
                }
            },
        )
    }

    // Phase 5 — invisible anchor for the instant-accept dock CTA.
    if (viewModel.canInstantAccept()) {
        Box(modifier = Modifier.size(0.dp).testTag("gigDetail.instantAccept"))
    }

    if (showSuggestSheet) {
        PriceAskSheet(
            copy =
                PriceAskCopy(
                    title = "Suggest a different price",
                    amountLabel = "Your price ($)",
                    hint = "You can do this once. They'll say yes or pass.",
                    verb = "Suggest",
                    submit = { "Suggest ${gigMoney(it)}" },
                ),
            above = viewModel.gigSnapshot()?.price ?: 0.0,
            onSubmit = { amount, why, submit ->
                viewModel.suggestPrice(amount, why, onFailure = submit::fail) { ok ->
                    submit.end()
                    if (ok) showSuggestSheet = false
                }
            },
            onDismiss = { showSuggestSheet = false },
        )
    }

    if (showPayoutPrompt) {
        PayoutsFirstDialog(
            onSetUp = {
                showPayoutPrompt = false
                showSuggestSheet = false
                onOpenPayouts()
            },
            onDismiss = { showPayoutPrompt = false },
        )
    }

    if (showReportSheet) {
        val submit = remember { SheetSubmit() }
        ModalBottomSheet(
            modifier = Modifier.sheetKeyboardRules(),
            onDismissRequest = { showReportSheet = false },
            sheetState = reportSheetState,
        ) {
            GigReportSheetContent(
                onSubmit = { reason, details ->
                    if (submit.begin()) {
                        viewModel.submitReport(reason, details, onFailure = submit::fail) { ok ->
                            submit.end()
                            if (ok) showReportSheet = false
                        }
                    }
                },
                onCancel = { showReportSheet = false },
                errorText = submit.error,
            )
        }
    }

    // A new time for a booked task goes to the helper as a suggestion.
    if (showRescheduleSheet && suggestion != null) {
        val submit = remember(suggestion) { SheetSubmit() }
        ModalBottomSheet(
            modifier = Modifier.sheetKeyboardRules(),
            onDismissRequest = { showRescheduleSheet = false },
            sheetState = rescheduleSheetState,
        ) {
            GigRescheduleSheetContent(
                initialStart =
                    viewModel.gigSnapshot()?.scheduledStart?.let { iso ->
                        runCatching {
                            java.time.Instant
                                .parse(iso)
                                .atZone(java.time.ZoneId.systemDefault())
                                .toLocalDateTime()
                        }.getOrNull()
                    },
                onConfirm = { start, note ->
                    if (submit.begin()) {
                        viewModel.suggestNewTime(
                            target = suggestion,
                            startIso =
                                start
                                    .atZone(java.time.ZoneId.systemDefault())
                                    .toInstant()
                                    .toString(),
                            note = note,
                            onFailure = submit::fail,
                        ) { ok ->
                            submit.end()
                            if (ok || viewModel.newTimeTarget() != suggestion) showRescheduleSheet = false
                        }
                    }
                },
                onCancel = { showRescheduleSheet = false },
                errorText = submit.error,
                rule = viewModel.gigSnapshot()?.newTime?.rule,
            )
        }
    }

    val target = sheetTarget
    if (target != null) {
        val bidFailure = remember(target.id) { EditBidFailure() }
        ModalBottomSheet(
            modifier = Modifier.sheetKeyboardRules(),
            onDismissRequest = { sheetTarget = null },
            sheetState = sheetState,
        ) {
            EditBidSheetContent(
                target = target,
                onSubmit = { draft ->
                    // `target.bidId != null` ⇒ the viewer already has a bid
                    // here, so this is a PUT update rather than a new POST.
                    val ok =
                        suspendCancellableCoroutine<Boolean> { cont ->
                            if (target.isEditing) {
                                viewModel.updateViewerBid(
                                    amount = draft.amount,
                                    message = draft.message,
                                    proposedTime = draft.proposedTime,
                                    onFailure = bidFailure::record,
                                ) { result -> cont.resume(result) }
                            } else {
                                viewModel.placeBid(
                                    amount = draft.amount,
                                    message = draft.message,
                                    proposedTime = draft.proposedTime,
                                    onFailure = bidFailure::record,
                                ) { result -> cont.resume(result) }
                            }
                        }
                    if (ok) {
                        sheetTarget = null
                        val sent = if (target.word == "bid") "submitted" else "sent"
                        showToast("${viewModel.viewerOfferWord()} ${if (target.isEditing) "updated" else sent}.", false)
                    }
                    ok
                },
                onCancel = { sheetTarget = null },
                failure = bidFailure,
                onSetUpPayouts = {
                    sheetTarget = null
                    onOpenPayouts()
                },
            )
        }
    }

    val delivery = deliveryTarget
    if (delivery != null && !proofLost) {
        val verified = state is ContentDetailUiState.Loaded && proofAssignment == viewModel.deliveryAssignment()
        ModalBottomSheet(
            modifier = Modifier.sheetKeyboardRules(),
            onDismissRequest = {
                viewModel.retireDeliveryProof()
                deliveryTarget = null
            },
            sheetState = deliverySheetState,
        ) {
            // Keep the Activity Result registration in composition across the photo picker.
            // Hide the existing form until the same assignment is confirmed.
            val focus = LocalFocusManager.current
            LaunchedEffect(verified) { if (!verified) focus.clearFocus(force = true) }
            val concealed =
                Modifier
                    .size(0.dp)
                    .clipToBounds()
                    .focusProperties { canFocus = false }
                    .clearAndSetSemantics {}
            Box(if (verified) Modifier else concealed) {
                DeliveryProofSheet(
                    target = delivery,
                    onSubmit = { photos, note ->
                        if (!verified || viewModel.deliveryAssignmentLost(proofAssignment)) return@DeliveryProofSheet false
                        suspendCancellableCoroutine<Boolean> { cont ->
                            cont.invokeOnCancellation { viewModel.retireDeliveryProof() }
                            viewModel.submitDeliveryProof(photos, note) { result -> if (cont.isActive) cont.resume(result) }
                        }
                    },
                    onDismiss = {
                        viewModel.retireDeliveryProof()
                        deliveryTarget = null
                    },
                )
            }
            if (!verified) {
                Column(Modifier.fillMaxWidth().padding(Spacing.s4), horizontalAlignment = Alignment.CenterHorizontally) {
                    if (state is ContentDetailUiState.Error) {
                        Text("Couldn’t check this assignment.")
                        TextButton(onClick = { viewModel.load() }) { Text("Try again") }
                    } else {
                        Text("Checking assignment…")
                    }
                    TextButton(onClick = {
                        viewModel.retireDeliveryProof()
                        deliveryTarget = null
                    }) { Text("Discard and close") }
                }
            }
        }
    }

    if (showTipSheet) {
        ModalBottomSheet(
            modifier = Modifier.sheetKeyboardRules(),
            onDismissRequest = { showTipSheet = false },
            sheetState = tipSheetState,
        ) {
            TipAmountSheet(
                recovery = tipState,
                onSelect = { cents ->
                    showTipSheet = false
                    tipRecovery.send(cents, viewModel.gigSnapshot())
                },
                onCancel = {
                    showTipSheet = false
                    if (tipState.canCancel) tipRecovery.cancel()
                },
            )
        }
    }

    TipMarkers(canTip = viewModel.canTip(), tipStatus = tipStatus)

    toastText?.let { text ->
        Box(
            modifier = Modifier.fillMaxWidth(),
            contentAlignment = Alignment.BottomCenter,
        ) {
            Toast(
                text = text,
                appearance =
                    ToastAppearance(
                        background = if (toastIsError) PantopusColors.error else PantopusColors.success,
                        foreground = PantopusColors.appTextInverse,
                        textStyle = PantopusTextStyle.small,
                        sideMargin = 0.dp,
                    ),
                action = SavedDoor.toastAction(text, "tasks"),
                modifier =
                    Modifier
                        .padding(Spacing.s4)
                        .testTag("gig-detail-toast"),
            )
        }
    }
}

/**
 * The shared bid sheet in *edit* mode, pre-filled with the viewer's live
 * bid. `bidId != null` is what flips the submit path to
 * `PUT /api/gigs/:gigId/bids/:bidId`.
 */
private fun editBidTarget(
    viewModel: GigDetailViewModel,
    viewerBid: BidDto?,
    gigTitle: String?,
): EditBidSheetTarget? {
    val bid = viewerBid ?: return null
    viewModel.formOpened()
    return EditBidSheetTarget(
        id = "edit-bid-${bid.id}",
        gigId = viewModel.currentGigId(),
        gigTitle = gigTitle ?: "this task",
        bidId = bid.id,
        initialAmount = bid.bidAmount,
        initialMessage = bid.message,
        initialProposedTime = bid.proposedTime,
        word = offerWord(viewModel.gigSnapshot()?.priceStyle, category = viewModel.gigSnapshot()?.category),
    )
}

/** A helper is paid through their Wallet, so taking a paid task starts there. */
@Composable
private fun PayoutsFirstDialog(
    onSetUp: () -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add your bank account first.") },
        confirmButton = {
            TextButton(onClick = onSetUp, modifier = Modifier.testTag("gigDetail.setUpPayouts")) { Text("Go to Wallet") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Not now") } },
    )
}

/** P1.C — top-bar bookmark toggle; primary600 fill when saved. */
@Composable
private fun GigSaveToggle(
    saved: Boolean,
    onToggle: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .size(36.dp)
                .clip(CircleShape)
                .clickable(onClick = onToggle)
                .testTag("gigDetail.save"),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(
            icon = PantopusIcon.Bookmark,
            contentDescription = if (saved) "Saved — tap to remove" else "Save this task",
            size = 19.dp,
            strokeWidth = 2f,
            tint = if (saved) PantopusColors.primary600 else PantopusColors.appTextSecondary,
        )
    }
}

/** Send-a-tip amount picker (Block 3D). Preset amounts in cents. */
@Composable
internal fun TipAmountSheet(
    recovery: GigTipState,
    onSelect: (Int) -> Unit,
    onCancel: () -> Unit,
) {
    val sending = recovery.busy || recovery.invalidated
    var customAmount by remember { mutableStateOf("") }
    LaunchedEffect(recovery.originalAmount) {
        customAmount = recovery.originalAmount?.let { String.format(java.util.Locale.US, "%.2f", it / 100.0) }.orEmpty()
    }
    val customCents = recovery.originalAmount ?: tipAmountCents(customAmount)
    val canSubmit = customCents != null && !sending && (recovery.canChoose || recovery.canContinue)
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(Spacing.s5)
                .testTag("tip.amount"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.HandCoins,
            contentDescription = null,
            size = 32.dp,
            tint = PantopusColors.primary600,
        )
        // Sheet-surface text follows the theme: identical to appText/appTextSecondary in light mode,
        // and legible on the dark ModalBottomSheet surface.
        Text(
            text = "Send a tip",
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.onSurface,
        )
        Text(
            text = recovery.message,
            fontSize = 13.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            listOf(500, 1000, 2000).forEach { cents ->
                Box(
                    modifier =
                        Modifier
                            .weight(1f)
                            .heightIn(min = 48.dp)
                            .clip(RoundedCornerShape(Radii.lg))
                            .background(PantopusColors.primary50)
                            .clickable(enabled = recovery.canChoose && !sending) { onSelect(cents) }
                            .testTag("tip.amount.$cents"),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = "\$${cents / 100}",
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Bold,
                        color = PantopusColors.primary600,
                    )
                }
            }
        }
        Column(
            modifier = Modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            Text(
                text = "Custom amount",
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Row(
                modifier =
                    Modifier
                        .keepsKeyboard()
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .clip(RoundedCornerShape(Radii.md))
                        .background(PantopusColors.appSurfaceSunken)
                        .padding(horizontal = Spacing.s3),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                Text(
                    text = "$",
                    fontSize = 16.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appTextSecondary,
                )
                BasicTextField(
                    value = customAmount,
                    onValueChange = { customAmount = it },
                    enabled = recovery.canChoose && !sending,
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    textStyle =
                        androidx.compose.ui.text.TextStyle(
                            color = PantopusColors.appText,
                            fontSize = 16.sp,
                            fontWeight = FontWeight.SemiBold,
                        ),
                    cursorBrush = SolidColor(PantopusColors.primary600),
                    modifier =
                        Modifier
                            .weight(1f)
                            .testTag("tip.amount.customInput"),
                    decorationBox = { inner ->
                        if (customAmount.isEmpty()) {
                            Text(
                                text = "0.00",
                                fontSize = 16.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = PantopusColors.appTextMuted,
                            )
                        }
                        inner()
                    },
                )
            }
        }
        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 46.dp)
                    .clip(RoundedCornerShape(Radii.lg))
                    .background(
                        if (!canSubmit) {
                            PantopusColors.appSurfaceSunken
                        } else {
                            PantopusColors.primary600
                        },
                    )
                    .clickable(enabled = canSubmit) {
                        customCents?.let(onSelect)
                    }
                    .testTag("tip.amount.customSubmit"),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = if (recovery.originalAmount != null) recovery.actionTitle else "Send custom tip",
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                color =
                    if (!canSubmit) {
                        PantopusColors.appTextMuted
                    } else {
                        PantopusColors.appTextInverse
                    },
            )
        }
        Text(
            text = if (recovery.canCancel) "Cancel tip" else "Not now",
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.clickable(enabled = !sending, onClick = onCancel),
        )
    }
}

/** Invisible test anchors for the tip stages. */
@Composable
private fun TipMarkers(
    canTip: Boolean,
    tipStatus: TipStatus,
) {
    if (canTip) Box(modifier = Modifier.size(0.dp).testTag("tip.affordance"))
    if (tipStatus is TipStatus.Sending) Box(modifier = Modifier.size(0.dp).testTag("tip.paymentSheet"))
    if (tipStatus is TipStatus.Succeeded) Box(modifier = Modifier.size(0.dp).testTag("tip.success"))
}
