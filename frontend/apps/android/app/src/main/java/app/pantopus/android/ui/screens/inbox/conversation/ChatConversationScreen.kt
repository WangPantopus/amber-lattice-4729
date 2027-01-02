@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "CyclomaticComplexMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imeNestedScroll
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.core.routing.ExternalLinks
import app.pantopus.android.core.security.AppLockManager
import app.pantopus.android.core.security.findFragmentActivity
import app.pantopus.android.core.security.rememberAppLockManager
import app.pantopus.android.data.ai.AIPdfCheck
import app.pantopus.android.data.chats.ChatMediaPreparation
import app.pantopus.android.sharein.ShareInShortcuts
import app.pantopus.android.ui.components.InviteLinks
import app.pantopus.android.ui.components.KeyboardResizeEffect
import app.pantopus.android.ui.components.keepsKeyboardWhileScrolling
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.inbox.conversation.ai.AiAsksLine
import app.pantopus.android.ui.screens.inbox.conversation.ai.AiContextStrip
import app.pantopus.android.ui.screens.inbox.conversation.ai.AiStarterRow
import app.pantopus.android.ui.screens.inbox.group.GroupSheet
import app.pantopus.android.ui.screens.inbox.group.groupHeaderLine
import app.pantopus.android.ui.screens.inbox.items.ChatAskSheet
import app.pantopus.android.ui.screens.inbox.items.ChatSendItemSheet
import app.pantopus.android.ui.screens.inbox.items.LocalChatItems
import app.pantopus.android.ui.screens.inbox.items.rememberChatItemsHost
import app.pantopus.android.ui.screens.mailbox.cards.ChristmasCardDoorsViewModel
import app.pantopus.android.ui.screens.plans.chat.PlanChatClosedBar
import app.pantopus.android.ui.screens.plans.chat.PlanChatStrip
import app.pantopus.android.ui.screens.plans.chat.rememberPlanChat
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import app.pantopus.android.ui.screens.shared.media.MediaViewerDialog
import app.pantopus.android.ui.screens.shared.media.PostMediaItem
import app.pantopus.android.ui.screens.shared.media.PostMediaKind
import app.pantopus.android.ui.screens.wallet.personmoney.PersonMoneyEvent
import app.pantopus.android.ui.screens.wallet.personmoney.PersonMoneyMode
import app.pantopus.android.ui.screens.wallet.personmoney.PersonMoneyOffer
import app.pantopus.android.ui.screens.wallet.personmoney.PersonMoneySheet
import app.pantopus.android.ui.screens.wallet.personmoney.PersonMoneyViewModel
import app.pantopus.android.ui.theme.PantopusColors
import com.stripe.android.paymentsheet.rememberPaymentSheet
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.UUID
import kotlin.math.roundToInt

/**
 * Chat conversation screen (T2.2). Three frames: shimmer loading,
 * counterparty-specific empty state, populated thread. Composer has
 * attach + send discs; send is color-bound to text presence and
 * disabled while in flight.
 *
 * A15 design parity notes — intentionally NOT implemented (design-only,
 * no backend support yet): voice bubbles + mic button, and the A15.2
 * person preview card with stats in the empty state. A15.2 link-preview
 * card-bubbles ARE implemented (tappable URLs + a text-only card below
 * the bubble, read via [app.pantopus.android.data.links.LinkPreviewRepository]). The pinned gig context strip (`.ctx-strip`) renders for
 * gig rooms whose route carried a `gigId` (chat-list room rows); the
 * listing variant stays deferred — no listing id reaches the thread.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class, ExperimentalLayoutApi::class)
@Composable
fun ChatConversationScreen(
    args: ChatConversationRouteArgs,
    chrome: ChatConversationChrome = ChatConversationChrome(),
    onBack: () -> Unit = {},
    onUseAIDraft: (ChatAIDraftCard) -> Unit = {},
    onOpenToday: () -> Unit = {},
    onOpenGig: (String) -> Unit = {},
    onOpenListing: (String) -> Unit = {},
    onContentLoaded: () -> Unit = {},
    onOpenProfile: (String) -> Unit = {},
    onOpenPlan: (String) -> Unit = {},
    /** "Send a Christmas card" in a one-to-one chat's details menu: the card flow with this person chosen; null: none. */
    onSendCard: ((userId: String, name: String) -> Unit)? = null,
    /** "Set up payouts" in a business chat's send sheet: the business's Payments screen (business id). */
    onOpenBusinessPayouts: (String) -> Unit = {},
    /** A money card's Pay, or the card itself for the payer: the invoice's pay screen (invoice id). */
    onOpenInvoice: (String) -> Unit = {},
    /** "Set up payouts" before a person's first request: Settings → Payments & Payouts. */
    onOpenPersonalPayouts: () -> Unit = {},
    /** Moments are on for the person, so a Moment the assistant drafted has a composer to open in. */
    momentsOn: Boolean = true,
    viewModel: ChatConversationViewModel = hiltViewModel(),
    christmasCards: ChristmasCardDoorsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LaunchedEffect(state) {
        if (state is ChatConversationUiState.Loaded || state is ChatConversationUiState.Empty) {
            onContentLoaded()
        }
    }
    val openedCounterparty by viewModel.counterparty.collectAsStateWithLifecycle()
    // A group chat people started goes by its name now, not the one it was opened with.
    val group by viewModel.group.collectAsStateWithLifecycle()
    val activeCounterparty =
        group?.name?.takeIf { it.isNotBlank() }?.let { ChatCounterparty.Group(displayName = it, memberCount = group?.group?.memberCount) }
            ?: openedCounterparty
    val composerText by viewModel.composerText.collectAsStateWithLifecycle()
    val isSending by viewModel.isSending.collectAsStateWithLifecycle()
    val replyingTo by viewModel.replyingTo.collectAsStateWithLifecycle()
    val editingMessageId by viewModel.editingMessageId.collectAsStateWithLifecycle()
    val topics by viewModel.topics.collectAsStateWithLifecycle()
    val selectedTopicId by viewModel.selectedTopicId.collectAsStateWithLifecycle()
    val isCounterpartyTyping by viewModel.isCounterpartyTyping.collectAsStateWithLifecycle()
    val queuedAttachments by viewModel.queuedAttachments.collectAsStateWithLifecycle()
    val isPreparingFiles by viewModel.isPreparingFiles.collectAsStateWithLifecycle()
    val pendingScroll by viewModel.pendingScrollTarget.collectAsStateWithLifecycle()
    val showLatestMessages by viewModel.showLatestMessages.collectAsStateWithLifecycle()
    val olderPageFailed by viewModel.olderPageFailed.collectAsStateWithLifecycle()
    val sendLimitNotice by viewModel.sendLimitNotice.collectAsStateWithLifecycle()
    val composerClosedNote by viewModel.composerClosedNote.collectAsStateWithLifecycle()
    val isSelectionMode by viewModel.isSelectionMode.collectAsStateWithLifecycle()
    val selectedMessageIds by viewModel.selectedMessageIds.collectAsStateWithLifecycle()
    val isBlocking by viewModel.isBlocking.collectAsStateWithLifecycle()
    val isHidingChat by viewModel.isHidingChat.collectAsStateWithLifecycle()
    val hasBlockedThem by viewModel.hasBlockedThem.collectAsStateWithLifecycle()
    val mute by viewModel.mute.collectAsStateWithLifecycle()
    val isReporting by viewModel.isReporting.collectAsStateWithLifecycle()
    val reportNotice by viewModel.reportNotice.collectAsStateWithLifecycle()
    val actionFailure by viewModel.actionFailure.collectAsStateWithLifecycle()
    val openFile by viewModel.openFile.collectAsStateWithLifecycle()
    val linkPreviews by viewModel.linkPreviews.collectAsStateWithLifecycle()
    val isAiStreaming by viewModel.isAiStreaming.collectAsStateWithLifecycle()
    val isDeletingAi by viewModel.isDeletingAi.collectAsStateWithLifecycle()
    val aiContext by viewModel.aiContext.collectAsStateWithLifecycle()
    val aiStarters by viewModel.aiStarters.collectAsStateWithLifecycle()
    val aiAsks by viewModel.aiAsks.collectAsStateWithLifecycle()
    // Nearby Plans (A4): a plan room shows its plan under the header and closes after the plan.
    val planChat =
        rememberPlanChat(
            (args.mode as? ChatThreadMode.Room)?.id,
            (state as? ChatConversationUiState.Loaded)?.rows?.filterIsInstance<ChatTimelineRow.SystemNote>()?.lastOrNull()?.id,
        )
    val gigContext by viewModel.gigContext.collectAsStateWithLifecycle()
    // TABCARD §2c: a one-to-one chat with a person (not a group, plan, business or assistant chat) offers a card while
    // cards are open and the send flow could pick them by name.
    val cardsOpen by christmasCards.open.collectAsStateWithLifecycle()
    val cardGoesTo by christmasCards.sendableTo.collectAsStateWithLifecycle()
    // Once only thank-you cards are open (cards-next Wave 5), the row says so in the server's words.
    val thankYouOnly by christmasCards.thankYouOnly.collectAsStateWithLifecycle()
    val cardPersonId =
        (args.mode as? ChatThreadMode.Person)?.otherUserId?.takeIf {
            it.isNotBlank() && onSendCard != null && cardsOpen && chrome.mode == ChatConversationMode.Dm &&
                activeCounterparty is ChatCounterparty.Person
        }
    LaunchedEffect(cardPersonId) { cardPersonId?.let(christmasCards::checkPerson) }
    val sendCardTo = cardPersonId?.takeIf { it == cardGoesTo }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var showFanUpgradePrompt by remember { mutableStateOf(false) }
    // A15.4 — "Not now" on the upgrade-fan card hides it for the rest of
    // this visit. There is no server-side dismissal to persist to yet.
    var upgradeCardDismissed by remember { mutableStateOf(false) }
    var actionTarget by remember { mutableStateOf<ChatBubbleContent?>(null) }
    var showAttachSheet by remember { mutableStateOf(false) }
    // Money loop (Dec 3): a business's chat with a customer sends an invoice from here, that person chosen.
    val invoiceCustomer by viewModel.invoiceCustomer.collectAsStateWithLifecycle()
    val invoiceBusinessId = (args.mode as? ChatThreadMode.Room)?.asBusinessUserId
    var showSendInvoice by remember { mutableStateOf(false) }
    // Money between two people (money loop, Dec 3): a one-to-one chat with a person offers "Request money" and "Pay"
    // as the server allows; never a group, plan, business or assistant chat.
    val personMoneyUserId =
        (args.mode as? ChatThreadMode.Person)?.otherUserId?.takeIf {
            it.isNotBlank() && chrome.mode == ChatConversationMode.Dm && activeCounterparty is ChatCounterparty.Person
        }
    val personMoney: PersonMoneyViewModel = hiltViewModel(key = "personMoney")
    val personMoneyOffer by personMoney.offer.collectAsStateWithLifecycle()
    var showPersonMoney by remember { mutableStateOf(false) }
    LaunchedEffect(personMoneyUserId) { personMoneyUserId?.let(personMoney::load) }
    // Pay & Wallet's Pay or Request (nav simplification spec 2.3): once the server says what this person allows, the
    // asked-for sheet opens, once; where it isn't allowed the chat simply opens, as it would from the chat list.
    var openMoneyDone by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(personMoneyOffer, personMoneyUserId) {
        val mode = args.openMoney ?: return@LaunchedEffect
        val offer = personMoneyOffer as? PersonMoneyOffer.Known ?: return@LaunchedEffect
        if (openMoneyDone || personMoneyUserId == null) return@LaunchedEffect
        openMoneyDone = true
        if (if (mode == PersonMoneyMode.Pay) offer.showsPay else offer.showsRequest) {
            personMoney.open(mode)
            showPersonMoney = true
        }
    }
    val personPaymentSheet =
        rememberPaymentSheet { result -> personMoney.onCheckoutOutcome(StripePaymentSheets.checkoutOutcome(result)) }
    // A card's Decline, Cancel or Refund asks first: none can be undone.
    var moneyConfirm by remember { mutableStateOf<MoneyConfirm?>(null) }
    // Quotes (Wave C): their buttons, and the sheets they open over the chat.
    val quotes = rememberChatQuotes()
    val quotesBusy by quotes.viewModel.busy.collectAsStateWithLifecycle()
    val moneyHub by quotes.viewModel.hub.collectAsStateWithLifecycle()
    val quoteActions = remember(quotes, quotesBusy, viewModel) { quotes.actions(quotesBusy, context, viewModel::showMessage) }
    val snackbarHostState = remember { SnackbarHostState() }
    // Reviewing a business one has paid (Wave C): stars under its card.
    val reviewPrompt = rememberChatReviewPrompt((state as? ChatConversationUiState.Loaded)?.rows.orEmpty(), snackbarHostState)
    // Coming back (from paying, or after the other person acted) reads the cards in this chat again.
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.refreshMoneyCards() }
    var showSendItem by remember { mutableStateOf(false) }
    var showAsk by remember { mutableStateOf(false) }
    var showDetailsSheet by remember { mutableStateOf(false) }
    var showGroupSheet by remember { mutableStateOf(false) }
    var showEmojiPanel by remember { mutableStateOf(false) }
    var showBlockConfirm by remember { mutableStateOf(false) }
    var showBlockFailed by remember { mutableStateOf(false) }
    var taskAfterBlock by remember { mutableStateOf<app.pantopus.android.data.api.models.settings.BlockedTaskDto?>(null) }
    var showHideFailed by remember { mutableStateOf(false) }
    var showMuteFailed by remember { mutableStateOf(false) }
    var showReportSheet by remember { mutableStateOf(false) }
    var showReportFailed by remember { mutableStateOf(false) }
    var showBulkDeleteConfirm by remember { mutableStateOf(false) }
    var pendingDeleteId by remember { mutableStateOf<String?>(null) }
    var showAiDeleteConfirm by remember { mutableStateOf(false) }
    // Photos (and the tapped index) shown in the full-screen viewer.
    var viewerPhotos by remember { mutableStateOf<Pair<List<PostMediaItem>, Int>?>(null) }
    var viewerFile by remember { mutableStateOf<ChatOpenFile?>(null) }
    // The location open on the map.
    var shownLocation by rememberSaveable(stateSaver = ShownLocationSaver) { mutableStateOf<ChatLocationCard?>(null) }
    // Images and videos share the same private attachment upload and viewer.
    val photoPicker =
        rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(maxItems = 5)) { uris ->
            if (uris.isEmpty()) return@rememberLauncherForActivityResult
            val room = MAX_CHAT_FILES - viewModel.queuedAttachments.value.size
            viewModel.addPickedFiles { context.readPicked(uris, room, namePhotos = false) }
        }
    val attachmentPicker =
        rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
            if (uris.isEmpty()) return@rememberLauncherForActivityResult
            if (args.mode !is ChatThreadMode.Ai) {
                val room = MAX_CHAT_FILES - viewModel.queuedAttachments.value.size
                viewModel.addPickedFiles { context.readPicked(uris, room, namePhotos = true) }
                return@rememberLauncherForActivityResult
            }
            scope.launch {
                val attachments =
                    withContext(Dispatchers.IO) {
                        uris.take(5).mapNotNull { uri ->
                            val mimeType = context.contentResolver.getType(uri) ?: "application/octet-stream"
                            val bytes =
                                readChatAttachment(context, uri, mimeType) ?: run {
                                    snackbarHostState.showSnackbar(
                                        "Couldn’t read this file. Images: 10 MB, videos: 100 MB, documents: 25 MB maximum.",
                                    )
                                    return@mapNotNull null
                                }
                            val extension = mimeType.substringAfter('/', "bin").substringBefore('+')
                            val name = context.pickedFileName(uri) ?: "chat-${UUID.randomUUID()}.$extension"
                            uri to Triple(mimeType, name, bytes)
                        }
                    }
                attachments.forEach { (uri, picked) ->
                    val (mimeType, filename, bytes) = picked
                    // The assistant reads a PDF only within the server's limits: say which one it can't, at once.
                    if (args.mode is ChatThreadMode.Ai && mimeType == "application/pdf") {
                        val problem = withContext(Dispatchers.IO) { AIPdfCheck.problem(bytes, context.cacheDir) }
                        if (problem != null) {
                            viewModel.refuseAttachment(problem)
                            return@forEach
                        }
                    }
                    viewModel.queueAttachment(
                        kind = if (mimeType.startsWith("image/")) ChatQueuedAttachmentKind.Image else ChatQueuedAttachmentKind.Document,
                        filename = filename,
                        mimeType = mimeType,
                        bytes = bytes,
                        sourceUri = uri.toString(),
                    )
                }
            }
        }
    // Camera capture → the same queueAttachment flow as the photo picker.
    // The capture target is a cache-dir file exposed through the existing
    // FileProvider (`${applicationId}.fileprovider`, xml/file_paths.xml
    // cache-path). Saveable so a process death during capture still
    // resolves the URI on return.
    var pendingCameraUri by rememberSaveable { mutableStateOf<String?>(null) }
    val cameraCapture =
        rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { success ->
            val uri = pendingCameraUri?.let(Uri::parse)
            pendingCameraUri = null
            if (!success || uri == null) return@rememberLauncherForActivityResult
            val room = MAX_CHAT_FILES - viewModel.queuedAttachments.value.size
            viewModel.addPickedFiles { context.readPicked(listOf(uri), room, namePhotos = false) { "image/jpeg" } }
        }
    val launchCamera = {
        val photoFile = ChatMediaUrl.cameraFile(context.cacheDir)
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", photoFile)
        pendingCameraUri = uri.toString()
        // No camera app (or a broken resolver) must not crash the thread —
        // just drop the capture.
        runCatching { cameraCapture.launch(uri) }.onFailure { pendingCameraUri = null }
        Unit
    }
    // CAMERA is declared in the manifest, so the TakePicture intent
    // requires the runtime grant. Denial is graceful: skip the capture.
    val cameraPermission =
        rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) launchCamera()
        }
    val conversationMode = chrome.mode
    // No fixture fallback: an unreported allowance hides the fan chrome
    // rather than showing another member's tier / renewal / quota.
    val fanEntitlement = chrome.fanEntitlement
    val isFanThread = conversationMode == ChatConversationMode.FanThread
    val isFanReplyLocked = isFanThread && fanEntitlement != null && !fanEntitlement.canReply

    // A launcher shortcut's opening happens once, not again after a rotation or a restored process.
    var aiOpeningDone by rememberSaveable { mutableStateOf(false) }
    // So does a picture shared in from Today: after that it lives in the thread's draft.
    var sharedFileDone by rememberSaveable { mutableStateOf(false) }
    // And words from "Ask for a quote".
    var draftTextDone by rememberSaveable { mutableStateOf(false) }
    var focusComposer by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        viewModel.configure(
            args.mode,
            args.counterparty,
            args.currentUserId,
            args.scrollToMessageId,
            args.initialTopic,
            args.gigId,
            args.aiContext,
            args.aiNudgeId,
            args.aiConversationId,
        )
        viewModel.load()
        if (!aiOpeningDone) {
            aiOpeningDone = true
            focusComposer = args.aiOpening?.let(viewModel::openWith) == true
        }
        if (!sharedFileDone) {
            sharedFileDone = true
            args.sharedFile?.let(viewModel::attachShared)
        }
        if (!draftTextDone) {
            draftTextDone = true
            args.draftText?.let(viewModel::offerDraft)
        }
    }
    LifecycleStartEffect(viewModel) {
        viewModel.setForeground(true)
        onStopOrDispose { viewModel.setForeground(false) }
    }
    DisposableEffect(Unit) {
        onDispose { viewModel.teardown() }
    }
    val resolvedCreatorContext = chrome.creatorThread?.context ?: ChatCreatorThreadContext.defaults()
    val isCreatorThread = conversationMode == ChatConversationMode.CreatorThread
    val isCreatorQuotaLocked = isCreatorThread && resolvedCreatorContext.quota?.isMaxed == true

    // AI assistant phase 1: action cards send through the view model; links open with the deep-link router.
    // "Verify it's me" under a reply: the check Mail and the Wallet ask for (it needs the host activity), and once it
    // passes the view model sends the question again. A cancelled or failed check sends nothing.
    val appLock = rememberAppLockManager()
    val lockContext = LocalContext.current
    val lockHost = remember(lockContext) { lockContext.findFragmentActivity() }
    val identityScope = rememberCoroutineScope()
    val christmasOver by christmasCards.christmasOver.collectAsStateWithLifecycle()
    val aiReplyActions =
        remember(viewModel, appLock, lockHost, lockContext, momentsOn, christmasOver) {
            ChatAIReplyActions(
                onAction = viewModel::runAIAction,
                onDismiss = viewModel::dismissAIAction,
                onOpenLink = { url ->
                    when {
                        url == ChatAILink.PICKUP_SEARCH_URL -> ExternalLinks.open(lockContext, InviteLinks.publicPageUrl("/pickup"))
                        !DeepLinkRouter.canRoute(url) -> Unit
                        // "Find it for me" and "Find work for me" under a reply: Back returns to this chat.
                        DeepLinkRouter.isDeal(url) -> DeepLinkRouter.handleFromChat(url)
                        else -> DeepLinkRouter.handle(url)
                    }
                },
                canOpen = DeepLinkRouter::canRoute,
                onChangeAsk = { card, words ->
                    viewModel.changeAsk(card, words)
                    focusComposer = true
                },
                onVerifyIdentity = {
                    identityScope.launch {
                        if (!viewModel.canAskIdentity()) return@launch
                        // A tap asks every time, even right after a cancel.
                        appLock.forgetSensitiveCancel()
                        when (val outcome = appLock.verifySensitiveScreen(lockHost, AI_IDENTITY_REASON)) {
                            is AppLockManager.SensitiveActionOutcome.Verified -> viewModel.askAgainAfterIdentityCheck()
                            is AppLockManager.SensitiveActionOutcome.Cancelled -> Unit
                            is AppLockManager.SensitiveActionOutcome.Failed -> viewModel.noteIdentityCheckFailed(outcome.message)
                        }
                    }
                },
                momentsOn = momentsOn,
                christmasOver = christmasOver,
            )
        }

    // The chat sits on the keyboard: pad the bottom by the keyboard height
    // minus the space already below the chat (the system navigation area).
    KeyboardResizeEffect()
    val density = LocalDensity.current
    val rootView = LocalView.current.rootView
    val keyboardPx = WindowInsets.ime.getBottom(density)
    var belowChatPx by remember { mutableIntStateOf(0) }
    val focusManager = LocalFocusManager.current
    // Cards of things in Pantopus: read, answered and opened from here (`backend/services/chatItems`).
    val itemsHost = rememberChatItemsHost(viewModel, onSendQuote = { quotes.compose() }.takeIf { moneyHub?.canQuote == true })
    val sendsItems = conversationMode == ChatConversationMode.Dm && args.mode !is ChatThreadMode.Ai
    LifecycleStartEffect(itemsHost) {
        val watching = scope.launch { itemsHost.viewModel.keepFresh() }
        onStopOrDispose { watching.cancel() }
    }
    val composerFocusRequester = remember { FocusRequester() }
    val canShowComposer = !isSelectionMode && composerClosedNote == null && !planChat.closed
    val emojiPanelHeight by animateDpAsState(
        targetValue = if (showEmojiPanel && canShowComposer) 260.dp else 0.dp,
        animationSpec = tween(220),
        label = "chatEmojiPanelHeight",
    )
    val keyboardPadding = with(density) { (keyboardPx - belowChatPx).coerceAtLeast(0).toDp() }
    val dismissInput = {
        showEmojiPanel = false
        focusManager.clearFocus()
    }
    BackHandler(enabled = showEmojiPanel) { dismissInput() }
    LaunchedEffect(isSelectionMode, composerClosedNote, planChat.closed) {
        if (isSelectionMode || composerClosedNote != null || planChat.closed) dismissInput()
    }
    // A shortcut's words wait in the composer with the keyboard up (AI assistant phase 3 contract §8.4).
    val keyboard = LocalSoftwareKeyboardController.current
    LaunchedEffect(focusComposer, canShowComposer) {
        if (!focusComposer || !canShowComposer) return@LaunchedEffect
        withFrameNanos { }
        if (runCatching { composerFocusRequester.requestFocus() }.isSuccess) keyboard?.show()
        focusComposer = false
    }
    val emojiDismissScroll =
        remember {
            object : NestedScrollConnection {
                override fun onPreScroll(
                    available: Offset,
                    source: NestedScrollSource,
                ): Offset {
                    if (source == NestedScrollSource.UserInput && available.y > 0f) showEmojiPanel = false
                    return Offset.Zero
                }
            }
        }
    CompositionLocalProvider(LocalChatItems provides itemsHost) {
        Box(
            modifier =
                Modifier
                    .fillMaxSize()
                    .onGloballyPositioned { coords ->
                        belowChatPx = (rootView.height - coords.boundsInWindow().bottom.roundToInt()).coerceAtLeast(0)
                    }.background(PantopusColors.appSurface)
                    // During keyboard/panel handoff reserve the larger height, never their sum.
                    .padding(bottom = (keyboardPadding - emojiPanelHeight).coerceAtLeast(0.dp))
                    .imeNestedScroll()
                    .testTag("chatConversation"),
        ) {
            Column(modifier = Modifier.fillMaxSize()) {
                if (isSelectionMode) {
                    SelectionTopBar(
                        count = selectedMessageIds.size,
                        onCancel = viewModel::exitSelectionMode,
                    )
                } else {
                    ChatHeader(
                        conversationMode = conversationMode,
                        counterparty = activeCounterparty,
                        creatorContext = resolvedCreatorContext,
                        onBack = onBack,
                        onOpenDetails = {
                            viewModel.readMute()
                            showDetailsSheet = true
                        },
                        groupLine = group?.let(::groupHeaderLine),
                        // Someone who left keeps what was said, not who is in it now.
                        onOpenGroup = { showGroupSheet = true }.takeIf { group?.group?.role != null },
                        onOpenProfile = profileTapFor(args.mode, conversationMode, onOpenProfile),
                        momentsUserId =
                            (args.mode as? ChatThreadMode.Person)?.otherUserId?.takeIf { conversationMode == ChatConversationMode.Dm },
                        callUserId =
                            (args.mode as? ChatThreadMode.Person)?.otherUserId?.takeIf { conversationMode == ChatConversationMode.Dm },
                        onNewAiChat = viewModel::startNewAiConversation,
                        onDeleteAiChat = { showAiDeleteConfirm = true },
                        isDeletingAiChat = isDeletingAi,
                        // Nearby Plans (A4): a plan room counts everyone in, parties too ("7 people", as on iOS).
                        planPeople = planChat.plan?.people?.takeIf { it.isNotEmpty() }?.sumOf { it.partySize.coerceAtLeast(1) },
                    )
                }
                gigContext?.let { strip ->
                    GigContextStrip(strip = strip, onTap = { onOpenGig(strip.gigId) })
                }
                PlanChatStrip(state = planChat, onOpenPlan = onOpenPlan)
                // AI assistant phase 1: the screen Ask Pantopus was tapped on.
                if (conversationMode == ChatConversationMode.AiAssistant) {
                    aiContext?.let { AiContextStrip(label = it.label, isBusiness = it.businessId != null) }
                }
                if (conversationMode == ChatConversationMode.CreatorThread) {
                    CreatorAudienceStrip(
                        context = resolvedCreatorContext,
                        onOpenAudienceProfile = chrome.creatorThread?.onOpenAudienceProfile ?: {},
                    )
                    resolvedCreatorContext.quota?.let { quota ->
                        CreatorQuotaMeter(quota = quota)
                        if (quota.isMaxed) {
                            CreatorQuotaExhaustedPill(
                                tierName = resolvedCreatorContext.fanTierName,
                                fanName = activeCounterparty.displayName.firstWord(),
                                total = quota.total,
                            )
                            val offer = resolvedCreatorContext.upgradeOffer
                            if (offer != null && !upgradeCardDismissed) {
                                CreatorUpgradeFanCard(
                                    fanName = activeCounterparty.displayName.firstWord(),
                                    currentTierName = resolvedCreatorContext.fanTierName,
                                    offer = offer,
                                    onDismiss = { upgradeCardDismissed = true },
                                )
                            }
                        }
                    }
                }
                if (isFanThread && fanEntitlement != null) {
                    FanMembershipStripe(
                        entitlement = fanEntitlement,
                        onManage = { showFanUpgradePrompt = true },
                    )
                }
                if (topics.isNotEmpty()) {
                    TopicStrip(
                        topics = topics,
                        selectedTopicId = selectedTopicId,
                        onSelect = viewModel::selectTopic,
                    )
                }
                // A tap on the thread puts the keyboard away, so the whole conversation shows again, as on iOS; buttons,
                // links and cards keep their own taps. Scrolling still scrolls, and Back still closes the keyboard too.
                // Scrolling the thread leaves the keyboard to the chat (it follows the scroll at the newest message).
                Box(
                    modifier =
                        Modifier
                            .weight(1f)
                            .fillMaxWidth()
                            .keepsKeyboardWhileScrolling()
                            .nestedScroll(emojiDismissScroll)
                            .pointerInput(state is ChatConversationUiState.Loaded) {
                                // An empty conversation has no scrolling list to dismiss its input.
                                if (state !is ChatConversationUiState.Loaded) {
                                    var dragged = 0f
                                    detectVerticalDragGestures(
                                        onDragStart = { dragged = 0f },
                                        onVerticalDrag = { _, amount ->
                                            dragged += amount
                                            if (dragged > 36.dp.toPx()) dismissInput()
                                        },
                                    )
                                }
                            }
                            .pointerInput(focusManager) { detectTapGestures(onTap = { dismissInput() }) },
                ) {
                    when (val s = state) {
                        ChatConversationUiState.Loading -> LoadingFrame()
                        ChatConversationUiState.Empty ->
                            EmptyFrame(
                                counterparty = activeCounterparty,
                                emptyChips = viewModel.emptyChips,
                                onChipTap = viewModel::tapPrompt,
                                conversationMode = conversationMode,
                                fanEntitlement = fanEntitlement,
                                onCapabilityTap = viewModel::sendCapabilityPrompt,
                                aiStarters = aiStarters,
                                aiBusiness = aiContext?.takeIf { it.businessId != null }?.label,
                            )
                        is ChatConversationUiState.Loaded ->
                            // A topic switch is a new timeline: it opens at that topic's newest message, never at the
                            // previous topic's scroll anchor.
                            key(selectedTopicId) {
                                PopulatedFrame(
                                    rows = s.rows,
                                    onRetry = viewModel::retry,
                                    onLoadOlder = viewModel::loadOlder,
                                    olderPageFailed = olderPageFailed,
                                    onVisibleMessage = viewModel::markVisibleMessageRead,
                                    onViewport = viewModel::observeTimelineViewport,
                                    scrollToRowId = pendingScroll,
                                    onScrollConsumed = viewModel::consumePendingScroll,
                                    showLatestMessages = showLatestMessages,
                                    onLatestMessages = viewModel::returnToLatestMessages,
                                    conversationMode = conversationMode,
                                    incomingInitials = incomingInitialsFor(conversationMode, activeCounterparty),
                                    // What those draft is the person's own; a business's starters stand over the box.
                                    aiPrompts = if (aiContext?.businessId == null) viewModel.aiPrompts else emptyList(),
                                    onCapabilityTap = viewModel::sendCapabilityPrompt,
                                    onLockedAction = { showFanUpgradePrompt = true },
                                    onBubbleLongPress = {
                                        if (isSelectionMode) viewModel.toggleSelection(it.id) else actionTarget = it
                                    },
                                    selectedMessageIds = if (isSelectionMode) selectedMessageIds else emptySet(),
                                    // A message takes the tap itself, so it puts the keyboard away too.
                                    onBubbleTap = { if (isSelectionMode) viewModel.toggleSelection(it.id) else dismissInput() },
                                    // A pickup-days card saves here; once saved it opens Today. Other drafts open composers.
                                    onUseAIDraft = { draft ->
                                        when {
                                            draft.pickup == null -> onUseAIDraft(draft)
                                            draft.pickup.save == ChatAIPickupSave.Saved -> onOpenToday()
                                            else -> viewModel.savePickupSchedule(draft)
                                        }
                                    },
                                    aiReplyActions = aiReplyActions,
                                    onOpenGig = onOpenGig,
                                    onOpenListing = onOpenListing,
                                    onOpenLocation = { shownLocation = it },
                                    onReact = viewModel::react,
                                    linkPreviews = linkPreviews,
                                    onResolveLink = viewModel::resolveLinkPreview,
                                    // Links in messages and their previews are anyone's: they open only as web pages.
                                    // Pantopus's own page of a thing with a card opens as its card does.
                                    onOpenUrl = { url ->
                                        if (args.mode !is ChatThreadMode.Ai && DeepLinkRouter.hasChatCard(url)) {
                                            itemsHost.onOpen(url)
                                        } else {
                                            ExternalLinks.open(context, url)
                                        }
                                    },
                                    onOpenPhotos = { items, index -> viewerPhotos = items to index },
                                    onOpenAttachment = { attachment ->
                                        val folder = ChatMediaUrl.openedFilesFolder(context.cacheDir).apply { mkdirs() }
                                        viewModel.openAttachment(attachment, folder)
                                    },
                                    onOpenSender = onOpenProfile,
                                    timelineSession = viewModel.timelineSession,
                                    moneyCardActions =
                                        ChatMoneyCardActions(
                                            onPay = onOpenInvoice,
                                            onOpen = onOpenInvoice,
                                            onDecline = { id -> moneyConfirm = MoneyConfirm.Decline(id) },
                                            onCancel = { id -> moneyConfirm = MoneyConfirm.Cancel(id) },
                                            onRefund = { id -> moneyConfirm = MoneyConfirm.Refund(id) },
                                            onListBusiness = { DeepLinkRouter.handle("/businesses/new") },
                                        ),
                                    quoteCardActions = quoteActions,
                                    reviewPrompt = reviewPrompt,
                                    uploadProgress = viewModel.uploadProgress,
                                )
                            }
                        is ChatConversationUiState.Error -> ErrorFrame(message = s.message, onRetry = viewModel::refresh)
                    }
                }
                if (isCounterpartyTyping) {
                    val typingInitials =
                        incomingInitialsFor(conversationMode, activeCounterparty)
                            ?: activeCounterparty.displayName.initials()
                    TypingIndicator(
                        initials = typingInitials,
                        imageUrl = (activeCounterparty as? ChatCounterparty.Person)?.avatarUrl,
                    )
                }
                if (queuedAttachments.isNotEmpty() || isPreparingFiles) {
                    PrefetchLocalPhotos(queuedAttachments)
                    AttachmentStripView(
                        attachments = queuedAttachments,
                        isPreparing = isPreparingFiles,
                        onRemove = viewModel::removeQueuedAttachment,
                    )
                }
                if (isFanThread && fanEntitlement != null) {
                    FanQuotaGate(
                        entitlement = fanEntitlement,
                        onUpgrade = { showFanUpgradePrompt = true },
                    )
                }
                val closedNote = composerClosedNote
                if (planChat.closed) {
                    PlanChatClosedBar(planChat)
                } else if (closedNote != null) {
                    ChatClosedLine(text = closedNote)
                } else if (isSelectionMode) {
                    SelectionDeleteBar(
                        enabled = selectedMessageIds.isNotEmpty(),
                        onDelete = { showBulkDeleteConfirm = true },
                    )
                } else {
                    sendLimitNotice?.let { notice ->
                        SendLimitNoticeBanner(text = notice, onDismiss = viewModel::dismissSendLimitNotice)
                    }
                    ComposerContextBanner(
                        reply = replyingTo,
                        editing = editingMessageId != null,
                        onCancel = viewModel::cancelMessageAction,
                    )
                    // The empty thread offers them in its welcome instead.
                    val aiThreadIdle = state is ChatConversationUiState.Loaded && !isAiStreaming
                    val asks = aiAsks
                    if (asks != null) {
                        AiAsksLine(asks)
                    } else if (conversationMode == ChatConversationMode.AiAssistant && aiStarters.isNotEmpty() && aiThreadIdle) {
                        AiStarterRow(starters = aiStarters, onTap = viewModel::sendAiStarter)
                    }
                    Composer(
                        text = composerText,
                        placeholder =
                            composerPlaceholder(
                                conversationMode = conversationMode,
                                c = activeCounterparty,
                                fanEntitlement = fanEntitlement,
                                creatorQuota = if (isCreatorQuotaLocked) resolvedCreatorContext.quota else null,
                                isGroupChat = group != null,
                                aiBusiness = aiContext?.takeIf { it.businessId != null }?.label,
                            ),
                        // Attachment-only sends are valid — the VM substitutes
                        // "Attachment" text and sends as `file` (iOS parity).
                        canSend =
                            (composerText.isNotBlank() || queuedAttachments.isNotEmpty()) &&
                                !isSending &&
                                !isAiStreaming &&
                                !isCreatorQuotaLocked,
                        // The "−1" send-cost badge is a claim about the fan's
                        // quota — only shown once the allowance is known.
                        showsSendCost = isFanThread && fanEntitlement != null && !isFanReplyLocked,
                        isLockedAction = isFanReplyLocked || isCreatorQuotaLocked,
                        isAiStreaming = isAiStreaming,
                        takesFiles = aiContext?.businessId == null,
                        onTextChange = viewModel::setComposerText,
                        onSend = {
                            if (isFanReplyLocked) {
                                showFanUpgradePrompt = true
                            } else {
                                viewModel.send()
                                // The share sheet may offer this chat by name: a person's or a group's, never a
                                // business inbox's, a creator's or fan's thread, or the assistant's.
                                if (conversationMode == ChatConversationMode.Dm) {
                                    val app = lockContext.applicationContext
                                    val name = args.counterparty.displayName
                                    when (val thread = args.mode) {
                                        is ChatThreadMode.Person -> ShareInShortcuts.chatUsed(app, "person", thread.otherUserId, name)
                                        is ChatThreadMode.Room ->
                                            if (thread.asBusinessUserId == null) ShareInShortcuts.chatUsed(app, "room", thread.id, name)
                                        ChatThreadMode.Ai -> Unit
                                    }
                                }
                            }
                        },
                        onAttach = {
                            dismissInput()
                            showAttachSheet = true
                        },
                        onEmoji = {
                            if (showEmojiPanel) {
                                showEmojiPanel = false
                                composerFocusRequester.requestFocus()
                            } else {
                                focusManager.clearFocus()
                                showEmojiPanel = true
                            }
                        },
                        isEmojiPickerPresented = showEmojiPanel,
                        focusRequester = composerFocusRequester,
                        onFocused = { showEmojiPanel = false },
                        onStopAiStream = viewModel::cancelAiStream,
                    )
                    if (emojiPanelHeight > 0.dp) {
                        Box(Modifier.height(emojiPanelHeight).clipToBounds()) {
                            ChatEmojiPickerPanel(
                                onDismiss = dismissInput,
                                onPick = { emoji -> viewModel.setComposerText(viewModel.composerText.value + emoji) },
                            )
                        }
                    }
                    if (isCreatorQuotaLocked) {
                        CreatorQuotaLockRow(
                            tierName = resolvedCreatorContext.fanTierName,
                            fanName = activeCounterparty.displayName.firstWord(),
                        )
                    }
                }
            }

            val otherName = (activeCounterparty as? ChatCounterparty.Person)?.called
            if (showAttachSheet) {
                val billable = invoiceCustomer != null && invoiceBusinessId != null
                // What this person may send was read when the chat opened; a read that failed then is made again now.
                LaunchedEffect(invoiceBusinessId) { invoiceBusinessId?.let(quotes.viewModel::bindBusiness) }
                val moneyOffer = (personMoneyOffer as? PersonMoneyOffer.Known)?.takeIf { personMoneyUserId != null }
                ChatAttachSheet(
                    items =
                        chatAttachItems(
                            ChatAttachActions(
                                onCamera = {
                                    val granted =
                                        ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) ==
                                            PackageManager.PERMISSION_GRANTED
                                    if (granted) launchCamera() else cameraPermission.launch(Manifest.permission.CAMERA)
                                },
                                // The assistant reads photos and PDFs (AI assistant phase 2 §7.1): its thread's Photos picks photos and its
                                // Document picks PDFs.
                                onPhotos = {
                                    val media =
                                        if (args.mode is ChatThreadMode.Ai) {
                                            ActivityResultContracts.PickVisualMedia.ImageOnly
                                        } else {
                                            ActivityResultContracts.PickVisualMedia.ImageAndVideo
                                        }
                                    photoPicker.launch(PickVisualMediaRequest(media))
                                },
                                onDocument = {
                                    attachmentPicker.launch(
                                        if (args.mode is ChatThreadMode.Ai) arrayOf("application/pdf") else ChatMediaPreparation.pickable,
                                    )
                                },
                                onLocation = { viewModel.sendCurrentLocation() },
                                onPantopus = { showSendItem = true }.takeIf { sendsItems },
                                onAsk = { showAsk = true }.takeIf { sendsItems },
                                otherName = otherName,
                                // Each shows only to someone on the team the server would let send it; Invoice as before until it says.
                                onSendQuote = { quotes.compose() }.takeIf { billable && moneyHub?.canQuote == true },
                                onSendInvoice = { showSendInvoice = true }.takeIf { billable && moneyHub?.canManage != false },
                                onRequestMoney =
                                    moneyOffer?.takeIf { it.showsRequest }?.let {
                                        {
                                            personMoney.open(PersonMoneyMode.Request)
                                            showPersonMoney = true
                                        }
                                    },
                                onPayPerson =
                                    moneyOffer?.takeIf { it.showsPay }?.let {
                                        {
                                            personMoney.open(PersonMoneyMode.Pay)
                                            showPersonMoney = true
                                        }
                                    },
                            ),
                        ),
                    onDismiss = { showAttachSheet = false },
                )
            }
            LaunchedEffect(personMoney) {
                personMoney.events.collect { event ->
                    when (event) {
                        is PersonMoneyEvent.Done -> {
                            showPersonMoney = false
                            snackbarHostState.showSnackbar(event.message)
                            // The server wrote the card into this chat: read it in now rather than wait for the socket.
                            viewModel.refresh()
                        }
                        is PersonMoneyEvent.PresentCheckout ->
                            personPaymentSheet.presentWithPaymentIntent(
                                paymentIntentClientSecret = event.payment.clientSecret.orEmpty(),
                                configuration =
                                    StripePaymentSheets.paymentConfiguration(
                                        context = context,
                                        customerId = event.payment.customerId,
                                        ephemeralKey = event.payment.ephemeralKey,
                                        publishableKey = event.payment.publishableKey,
                                    ),
                            )
                        is PersonMoneyEvent.Notice -> snackbarHostState.showSnackbar(event.message)
                    }
                }
            }
            if (showPersonMoney && personMoneyUserId != null) {
                ModalBottomSheet(
                    modifier = Modifier.sheetKeyboardRules(),
                    onDismissRequest = { showPersonMoney = false },
                    sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
                    containerColor = PantopusColors.appBg,
                ) {
                    PersonMoneySheet(
                        viewModel = personMoney,
                        otherName = activeCounterparty.displayName,
                        onOpenPayouts = {
                            showPersonMoney = false
                            onOpenPersonalPayouts()
                        },
                    )
                }
            }
            moneyConfirm?.let { confirm ->
                MoneyConfirmDialog(
                    confirm = confirm,
                    onDismiss = { moneyConfirm = null },
                    onConfirm = {
                        moneyConfirm = null
                        when (confirm) {
                            is MoneyConfirm.Decline -> viewModel.declineMoney(confirm.invoiceId)
                            is MoneyConfirm.Cancel -> viewModel.cancelMoney(confirm.invoiceId)
                            is MoneyConfirm.Refund -> viewModel.refundMoney(confirm.invoiceId)
                        }
                    },
                )
            }
            ChatQuotesOverlay(
                state = quotes,
                businessId = invoiceBusinessId,
                customer = invoiceCustomer,
                actions = quoteActions,
                snackbar = snackbarHostState,
                // The server wrote the card into this chat: read it in now rather than wait for the socket.
                onSent = viewModel::refresh,
                onOpenPayouts = onOpenBusinessPayouts,
            )
            val sendTo = invoiceCustomer
            if (showSendInvoice && invoiceBusinessId != null && sendTo != null) {
                ChatSendInvoiceSheet(
                    businessId = invoiceBusinessId,
                    customer = sendTo,
                    onDismiss = { showSendInvoice = false },
                    onOpenPayouts = {
                        showSendInvoice = false
                        onOpenBusinessPayouts(invoiceBusinessId)
                    },
                    onNotice = { notice -> scope.launch { snackbarHostState.showSnackbar(notice) } },
                )
            }
            if (showSendItem) {
                ChatSendItemSheet(itemsHost, invoiceBusinessId, otherName, onDismiss = { showSendItem = false }) { card ->
                    showSendItem = false
                    itemsHost.viewModel.remember(card)
                    viewModel.sendItem(card)
                }
            }
            if (showAsk) {
                ChatAskSheet(itemsHost, invoiceBusinessId, otherName, onDismiss = { showAsk = false }) { ask, fields ->
                    showAsk = false
                    viewModel.sendAsk(ask, fields)
                }
            }

            if (showFanUpgradePrompt && fanEntitlement != null) {
                val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
                ModalBottomSheet(
                    onDismissRequest = { showFanUpgradePrompt = false },
                    sheetState = sheetState,
                    containerColor = PantopusColors.appSurface,
                ) {
                    FanTierUpgradePromptSheet(entitlement = fanEntitlement)
                }
            }
            actionTarget?.let { target ->
                val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
                ModalBottomSheet(
                    onDismissRequest = { actionTarget = null },
                    sheetState = sheetState,
                    containerColor = PantopusColors.appSurface,
                ) {
                    MessageActionSheet(
                        content = target,
                        canManageMessages = viewModel.canManageMessage(target.id),
                        canDiscardMessage = viewModel.canDiscardMessage(target.id),
                        onDiscard = {
                            viewModel.discardMessage(target.id)
                            actionTarget = null
                        },
                        onCopy = { actionTarget = null },
                        onReply = {
                            viewModel.beginReply(target.id)
                            actionTarget = null
                        },
                        onSelect = {
                            viewModel.enterSelectionMode(target.id)
                            actionTarget = null
                        },
                        onEdit = {
                            viewModel.beginEdit(target.id)
                            actionTarget = null
                        },
                        onDelete = {
                            // Deleting removes the message for everyone, so confirm
                            // it as bulk delete does.
                            pendingDeleteId = target.id
                            actionTarget = null
                        },
                        onReact = { reaction ->
                            viewModel.react(target.id, reaction)
                            actionTarget = null
                        },
                    )
                }
            }
            val shownGroup = group
            if (showGroupSheet && shownGroup?.group?.role != null) {
                GroupSheet(
                    roomId = (args.mode as? ChatThreadMode.Room)?.id.orEmpty(),
                    room = shownGroup,
                    currentUserId = args.currentUserId,
                    onChanged = viewModel::refreshGroup,
                    onOpenProfile = onOpenProfile,
                    onLeft = {
                        showGroupSheet = false
                        onBack()
                    },
                    onDismiss = { showGroupSheet = false },
                )
            }
            if (showDetailsSheet) {
                ConversationDetailsSheet(
                    counterpartyName = activeCounterparty.displayName,
                    sendCardWords = thankYouOnly?.entry ?: "Send a Christmas card",
                    onSendCard =
                        sendCardTo?.let { userId ->
                            {
                                showDetailsSheet = false
                                onSendCard?.invoke(userId, activeCounterparty.displayName)
                            }
                        },
                    // Launch cut #3 (Marketplace): listing topics are hidden.
                    topics = topics.filter { isTopicLaunchAvailable(it.topicType) },
                    isBlocking = isBlocking,
                    hasBlocked = hasBlockedThem,
                    mute = mute,
                    onMute = { viewModel.toggleMute { showMuteFailed = true } },
                    isHiding = isHidingChat,
                    onHide = {
                        viewModel.hideChat(onFailed = { showHideFailed = true }) {
                            showDetailsSheet = false
                            onBack()
                        }
                    },
                    onDismiss = { showDetailsSheet = false },
                    onReport = { showReportSheet = true },
                    onBlock = { showBlockConfirm = true },
                )
            }
            if (showReportSheet) {
                ChatReportUserSheet(
                    counterpartyName = activeCounterparty.displayName,
                    isSubmitting = isReporting,
                    onDismiss = { showReportSheet = false },
                    onSubmit = { reason, details ->
                        viewModel.reportUser(reason, details, onFailed = { showReportFailed = true }) {
                            showReportSheet = false
                            showDetailsSheet = false
                        }
                    },
                )
            }
            if (showBlockConfirm) {
                AlertDialog(
                    onDismissRequest = { showBlockConfirm = false },
                    containerColor = PantopusColors.appSurface,
                    title = { Text(text = "Block ${activeCounterparty.displayName}?") },
                    text = {
                        Text(
                            text = "You won't be able to message each other or see each other's posts. You can unblock them later.",
                        )
                    },
                    confirmButton = {
                        TextButton(
                            onClick = {
                                showBlockConfirm = false
                                viewModel.blockUser(onFailed = { showBlockFailed = true }) { task ->
                                    showDetailsSheet = false
                                    if (task == null) onBack() else taskAfterBlock = task
                                }
                            },
                            modifier = Modifier.testTag("chatBlockConfirm"),
                        ) {
                            Text(text = "Block", color = PantopusColors.error)
                        }
                    },
                    dismissButton = {
                        TextButton(onClick = { showBlockConfirm = false }) {
                            Text(text = "Cancel", color = PantopusColors.appTextSecondary)
                        }
                    },
                )
            }
            taskAfterBlock?.let { task ->
                AlertDialog(
                    onDismissRequest = onBack,
                    containerColor = PantopusColors.appSurface,
                    title = { Text(text = "You still have a task together") },
                    text = { Text(text = task.line.orEmpty()) },
                    confirmButton = {
                        TextButton(
                            onClick = {
                                taskAfterBlock = null
                                onOpenGig(task.id)
                            },
                            modifier = Modifier.testTag("chatBlockTask"),
                        ) { Text(text = task.label ?: "Open the task") }
                    },
                    dismissButton = {
                        TextButton(onClick = onBack) { Text(text = "Not now", color = PantopusColors.appTextSecondary) }
                    },
                )
            }
            // Failures surface as dialogs: the details / report sheets stay open
            // (keeping the typed report) and would cover the snackbar. iOS copy.
            if (showHideFailed) {
                AlertDialog(
                    onDismissRequest = { showHideFailed = false },
                    containerColor = PantopusColors.appSurface,
                    title = { Text(text = "Couldn't hide this chat") },
                    text = { Text(text = "Please try again.") },
                    confirmButton = {
                        TextButton(onClick = { showHideFailed = false }) { Text(text = "OK") }
                    },
                )
            }
            if (showMuteFailed) {
                AlertDialog(
                    onDismissRequest = { showMuteFailed = false },
                    containerColor = PantopusColors.appSurface,
                    title = { Text(text = "Couldn't change notifications") },
                    text = { Text(text = "Please try again.") },
                    confirmButton = {
                        TextButton(onClick = { showMuteFailed = false }) { Text(text = "OK") }
                    },
                )
            }
            if (showBlockFailed) {
                AlertDialog(
                    onDismissRequest = { showBlockFailed = false },
                    containerColor = PantopusColors.appSurface,
                    title = { Text(text = "Couldn't block ${activeCounterparty.displayName}") },
                    text = { Text(text = "Please try again.") },
                    confirmButton = {
                        TextButton(onClick = { showBlockFailed = false }) { Text(text = "OK") }
                    },
                )
            }
            if (showReportFailed) {
                AlertDialog(
                    onDismissRequest = { showReportFailed = false },
                    containerColor = PantopusColors.appSurface,
                    title = { Text(text = "Couldn't send your report") },
                    text = { Text(text = "Something went wrong on our end. Please try again.") },
                    confirmButton = {
                        TextButton(onClick = { showReportFailed = false }) { Text(text = "OK") }
                    },
                )
            }
            if (showBulkDeleteConfirm) {
                val count = selectedMessageIds.size
                AlertDialog(
                    onDismissRequest = { showBulkDeleteConfirm = false },
                    containerColor = PantopusColors.appSurface,
                    title = { Text(text = "Delete $count ${if (count == 1) "message" else "messages"}?") },
                    text = { Text(text = "Deleted messages are removed for everyone in the conversation.") },
                    confirmButton = {
                        TextButton(
                            onClick = {
                                showBulkDeleteConfirm = false
                                viewModel.deleteSelected()
                            },
                            modifier = Modifier.testTag("chatBulkDeleteConfirm"),
                        ) {
                            Text(text = "Delete", color = PantopusColors.error)
                        }
                    },
                    dismissButton = {
                        TextButton(onClick = { showBulkDeleteConfirm = false }) {
                            Text(text = "Cancel", color = PantopusColors.appTextSecondary)
                        }
                    },
                )
            }
            if (showAiDeleteConfirm) {
                AlertDialog(
                    onDismissRequest = { showAiDeleteConfirm = false },
                    containerColor = PantopusColors.appSurface,
                    title = { Text(text = "Delete this conversation?") },
                    text = {
                        Text(
                            text = aiDeleteWords(insideBusiness = aiContext?.businessId != null),
                        )
                    },
                    confirmButton = {
                        TextButton(
                            onClick = {
                                showAiDeleteConfirm = false
                                viewModel.deleteAiConversations()
                            },
                            modifier = Modifier.testTag("chatAIDeleteConfirm"),
                        ) {
                            Text(text = "Delete", color = PantopusColors.error)
                        }
                    },
                    dismissButton = {
                        TextButton(onClick = { showAiDeleteConfirm = false }) {
                            Text(text = "Cancel", color = PantopusColors.appTextSecondary)
                        }
                    },
                )
            }
            pendingDeleteId?.let { id ->
                AlertDialog(
                    onDismissRequest = { pendingDeleteId = null },
                    containerColor = PantopusColors.appSurface,
                    title = { Text(text = "Delete message?") },
                    text = { Text(text = "Deleted messages are removed for everyone in the conversation.") },
                    confirmButton = {
                        TextButton(
                            onClick = {
                                pendingDeleteId = null
                                viewModel.delete(id)
                            },
                            modifier = Modifier.testTag("chatDeleteConfirm"),
                        ) {
                            Text(text = "Delete", color = PantopusColors.error)
                        }
                    },
                    dismissButton = {
                        TextButton(onClick = { pendingDeleteId = null }) {
                            Text(text = "Cancel", color = PantopusColors.appTextSecondary)
                        }
                    },
                )
            }
            // One-shot report outcome toast (success or friendly failure).
            LaunchedEffect(reportNotice) {
                val notice = reportNotice ?: return@LaunchedEffect
                snackbarHostState.showSnackbar(notice)
                viewModel.dismissReportNotice()
            }
            // A failed delete, edit or reaction says so instead of rolling back silently.
            LaunchedEffect(actionFailure) {
                val failure = actionFailure ?: return@LaunchedEffect
                snackbarHostState.showSnackbar(failure)
                viewModel.dismissActionFailure()
            }
            // A downloaded attachment opens in the app that handles its type.
            LaunchedEffect(openFile) {
                val opened = openFile ?: return@LaunchedEffect
                viewModel.consumeOpenFile()
                if (opened.mimeType == "application/pdf" || opened.mimeType.startsWith("video/") || opened.liveFile != null) {
                    viewerFile = opened
                    return@LaunchedEffect
                }
                val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", opened.file)
                val intent =
                    Intent(Intent.ACTION_VIEW)
                        .setDataAndType(uri, opened.mimeType)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                intent.clipData = ClipData.newRawUri(opened.file.name, uri)
                try {
                    context.startActivity(intent)
                } catch (_: ActivityNotFoundException) {
                    snackbarHostState.showSnackbar("No app on this device can open this file.")
                }
            }
            viewerFile?.let { opened ->
                DisposableEffect(opened) { onDispose { opened.file.parentFile?.deleteRecursively() } }
                val kind =
                    when {
                        opened.liveFile != null -> PostMediaKind.LivePhoto
                        opened.mimeType == "application/pdf" -> PostMediaKind.Document
                        else -> PostMediaKind.Video
                    }
                MediaViewerDialog(
                    items =
                        listOf(
                            PostMediaItem(
                                id = opened.file.name,
                                kind = kind,
                                url = opened.streamUrl ?: Uri.fromFile(opened.file).toString(),
                                liveVideoUrl =
                                    opened.liveFile?.let {
                                        Uri.fromFile(it).toString()
                                    },
                            ),
                        ),
                    startIndex = 0,
                    localPdfFile = opened.file.takeIf { kind == PostMediaKind.Document },
                    onDismiss = { viewerFile = null },
                )
            }
            shownLocation?.let { ChatLocationMapDialog(card = it, onDismiss = { shownLocation = null }) }
            viewerPhotos?.let { (items, index) ->
                MediaViewerDialog(
                    items = items,
                    startIndex = index,
                    onDismiss = { viewerPhotos = null },
                    actions = { item -> ChatMediaActions(item, viewModel::readMedia) },
                )
            }
            SnackbarHost(
                hostState = snackbarHostState,
                modifier =
                    Modifier
                        .align(Alignment.BottomCenter)
                        .testTag("chatReportSnackbar"),
            )
        }
    }
}

/**
 * A15.4 / A15.5 composer placeholder. [creatorQuota] is non-null only when
 * the creator's weekly reply allowance for this fan is exhausted, which
 * swaps the placeholder for the locked copy (iOS parity).
 */
private fun composerPlaceholder(
    conversationMode: ChatConversationMode,
    c: ChatCounterparty,
    fanEntitlement: ChatFanEntitlement? = null,
    creatorQuota: ChatCreatorQuota? = null,
    /** A group chat people started: its name's first word says little ("Message The…"). */
    isGroupChat: Boolean = false,
    /** The business the assistant is asked inside, by name. */
    aiBusiness: String? = null,
): String =
    when {
        aiBusiness != null -> "Ask about $aiBusiness…"
        isGroupChat -> "Message the group…"
        conversationMode == ChatConversationMode.AiAssistant -> "Ask Pantopus AI…"
        creatorQuota != null ->
            "Out of replies until ${creatorQuota.resetCopy.replace("Resets ", "")}"
        conversationMode == ChatConversationMode.FanThread && fanEntitlement != null -> {
            val required = fanEntitlement.requiredReplyTier
            if (required != null) {
                "Upgrade to $required to reply…"
            } else {
                "Message ${c.displayName.firstWord()}… (uses 1 of ${fanEntitlement.messageLimit})"
            }
        }
        else -> {
            when (c) {
                is ChatCounterparty.Ai -> "Ask Pantopus AI…"
                // A business's name is said whole: its first word may be anybody's ("Message The…").
                is ChatCounterparty.Group -> "Message ${c.displayName}…"
                is ChatCounterparty.Person -> "Message ${c.called}…"
            }
        }
    }

/** What "Delete conversation" takes: inside a business, only what was asked there. */
private fun aiDeleteWords(insideBusiness: Boolean): String =
    if (insideBusiness) {
        "Pantopus AI won't remember it. All your chats inside this business are deleted, closed ones too. Your own chats stay."
    } else {
        "Pantopus AI won't remember it. Any earlier chats with Pantopus AI are deleted too. " +
            "What Pantopus remembers stays until you delete it in Settings."
    }

internal fun String.firstWord(): String = split(" ").firstOrNull() ?: this

private fun incomingInitialsFor(
    conversationMode: ChatConversationMode,
    counterparty: ChatCounterparty,
): String? =
    if (conversationMode != ChatConversationMode.Dm) {
        null
    } else {
        when (counterparty) {
            is ChatCounterparty.Person -> counterparty.initials
            is ChatCounterparty.Group -> null
            is ChatCounterparty.Ai -> null
        }
    }

// MARK: - Header

/** A person DM's header opens that person's profile, as web's does; other threads have none. */
private fun profileTapFor(
    mode: ChatThreadMode,
    conversationMode: ChatConversationMode,
    onOpenProfile: (String) -> Unit,
): (() -> Unit)? {
    val userId = (mode as? ChatThreadMode.Person)?.otherUserId?.takeIf { it.isNotBlank() } ?: return null
    return if (conversationMode == ChatConversationMode.Dm) ({ onOpenProfile(userId) }) else null
}

// MARK: - Frames

// MARK: - Selection mode chrome

// MARK: - Closed conversation line

// MARK: - Pre-bid send limit banner

// MARK: - Conversation details

// MARK: - Emoji picker
