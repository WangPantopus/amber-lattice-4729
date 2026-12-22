@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "CyclomaticComplexMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Patterns
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.StartOffset
import androidx.compose.animation.core.StartOffsetType
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imeNestedScroll
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.core.routing.DeepLinkRouter
import app.pantopus.android.core.routing.ExternalLinks
import app.pantopus.android.core.security.AppLockManager
import app.pantopus.android.core.security.findFragmentActivity
import app.pantopus.android.core.security.rememberAppLockManager
import app.pantopus.android.data.ai.AIComposerDraft
import app.pantopus.android.data.ai.AIPdfCheck
import app.pantopus.android.data.api.models.businesses.InvoiceRecipientDto
import app.pantopus.android.data.links.LinkPreview
import app.pantopus.android.sharein.ShareInShortcuts
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.KeyboardResizeEffect
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.components.keepsKeyboardWhileScrolling
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.businesses.money.SendMoneySheet
import app.pantopus.android.ui.screens.businesses.money.SendMoneyViewModel
import app.pantopus.android.ui.screens.businesses.money.SendTab
import app.pantopus.android.ui.screens.inbox.conversation.ai.AiActionCard
import app.pantopus.android.ui.screens.inbox.conversation.ai.AiCapabilityChip
import app.pantopus.android.ui.screens.inbox.conversation.ai.AiContextStrip
import app.pantopus.android.ui.screens.inbox.conversation.ai.AiEstimateCard
import app.pantopus.android.ui.screens.inbox.conversation.ai.AiLinkButtons
import app.pantopus.android.ui.screens.inbox.conversation.ai.AiStarterRow
import app.pantopus.android.ui.screens.inbox.conversation.ai.ChatAiAvatar
import app.pantopus.android.ui.screens.inbox.conversation.ai.starterChips
import app.pantopus.android.ui.screens.mailbox.cards.ChristmasCardDoorsViewModel
import app.pantopus.android.ui.screens.mailbox.cards.ChristmasEnvelopeIcon
import app.pantopus.android.ui.screens.mailbox.cards.HolidayCardFront
import app.pantopus.android.ui.screens.moments.MomentOpenHolder
import app.pantopus.android.ui.screens.moments.components.MomentCardBackground
import app.pantopus.android.ui.screens.moments.components.MomentImages
import app.pantopus.android.ui.screens.moments.components.momentCardGradient
import app.pantopus.android.ui.screens.moments.components.momentsRing
import app.pantopus.android.ui.screens.moments.components.rememberMomentImage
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
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import coil.imageLoader
import coil.request.CachePolicy
import coil.request.ImageRequest
import coil.size.Scale
import com.stripe.android.paymentsheet.rememberPaymentSheet
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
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
    val activeCounterparty by viewModel.counterparty.collectAsStateWithLifecycle()
    val composerText by viewModel.composerText.collectAsStateWithLifecycle()
    val isSending by viewModel.isSending.collectAsStateWithLifecycle()
    val replyingTo by viewModel.replyingTo.collectAsStateWithLifecycle()
    val editingMessageId by viewModel.editingMessageId.collectAsStateWithLifecycle()
    val topics by viewModel.topics.collectAsStateWithLifecycle()
    val selectedTopicId by viewModel.selectedTopicId.collectAsStateWithLifecycle()
    val isCounterpartyTyping by viewModel.isCounterpartyTyping.collectAsStateWithLifecycle()
    val queuedAttachments by viewModel.queuedAttachments.collectAsStateWithLifecycle()
    val pendingScroll by viewModel.pendingScrollTarget.collectAsStateWithLifecycle()
    val showLatestMessages by viewModel.showLatestMessages.collectAsStateWithLifecycle()
    val olderPageFailed by viewModel.olderPageFailed.collectAsStateWithLifecycle()
    val sendLimitNotice by viewModel.sendLimitNotice.collectAsStateWithLifecycle()
    val composerClosedNote by viewModel.composerClosedNote.collectAsStateWithLifecycle()
    val isSelectionMode by viewModel.isSelectionMode.collectAsStateWithLifecycle()
    val selectedMessageIds by viewModel.selectedMessageIds.collectAsStateWithLifecycle()
    val isBlocking by viewModel.isBlocking.collectAsStateWithLifecycle()
    val isReporting by viewModel.isReporting.collectAsStateWithLifecycle()
    val reportNotice by viewModel.reportNotice.collectAsStateWithLifecycle()
    val actionFailure by viewModel.actionFailure.collectAsStateWithLifecycle()
    val openFile by viewModel.openFile.collectAsStateWithLifecycle()
    val linkPreviews by viewModel.linkPreviews.collectAsStateWithLifecycle()
    val isAiStreaming by viewModel.isAiStreaming.collectAsStateWithLifecycle()
    val isDeletingAi by viewModel.isDeletingAi.collectAsStateWithLifecycle()
    val aiContext by viewModel.aiContext.collectAsStateWithLifecycle()
    val aiStarters by viewModel.aiStarters.collectAsStateWithLifecycle()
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
    var showGigPicker by remember { mutableStateOf(false) }
    var showListingPicker by remember { mutableStateOf(false) }
    var showDetailsSheet by remember { mutableStateOf(false) }
    var showEmojiPanel by remember { mutableStateOf(false) }
    var showBlockConfirm by remember { mutableStateOf(false) }
    var showBlockFailed by remember { mutableStateOf(false) }
    var showReportSheet by remember { mutableStateOf(false) }
    var showReportFailed by remember { mutableStateOf(false) }
    var showBulkDeleteConfirm by remember { mutableStateOf(false) }
    var pendingDeleteId by remember { mutableStateOf<String?>(null) }
    var showAiDeleteConfirm by remember { mutableStateOf(false) }
    // Photos (and the tapped index) shown in the full-screen viewer.
    var viewerPhotos by remember { mutableStateOf<Pair<List<String>, Int>?>(null) }
    var viewerFile by remember { mutableStateOf<ChatOpenFile?>(null) }
    // Images and videos share the same private attachment upload and viewer.
    val photoPicker =
        rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(maxItems = 5)) { uris ->
            if (uris.isEmpty()) return@rememberLauncherForActivityResult
            scope.launch {
                uris.take(5).forEach { uri ->
                    withContext(Dispatchers.IO) {
                        val mimeType = context.contentResolver.getType(uri) ?: "image/jpeg"
                        val bytes =
                            readChatAttachment(context, uri, mimeType) ?: run {
                                snackbarHostState.showSnackbar(
                                    "Couldn’t read this file. Images: 10 MB, videos: 100 MB, documents: 25 MB maximum.",
                                )
                                return@withContext
                            }
                        val extension = mimeType.substringAfter('/', "jpg").substringBefore('+')
                        val isVideo = mimeType.startsWith("video/")
                        val name = if (isVideo) context.pickedFileName(uri) else null
                        viewModel.queueAttachment(
                            kind = if (isVideo) ChatQueuedAttachmentKind.Document else ChatQueuedAttachmentKind.Image,
                            filename = name ?: "chat-${UUID.randomUUID()}.$extension",
                            mimeType = mimeType,
                            bytes = bytes,
                            sourceUri = uri.toString(),
                        )
                    }
                }
            }
        }
    val attachmentPicker =
        rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
            if (uris.isEmpty()) return@rememberLauncherForActivityResult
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
            scope.launch {
                withContext(Dispatchers.IO) {
                    val bytes =
                        readChatAttachment(context, uri, "image/jpeg") ?: run {
                            snackbarHostState.showSnackbar("Couldn’t read this photo. Images must be under 10 MB.")
                            return@withContext
                        }
                    viewModel.queueAttachment(
                        kind = ChatQueuedAttachmentKind.Image,
                        filename = "camera-${UUID.randomUUID()}.jpg",
                        mimeType = "image/jpeg",
                        bytes = bytes,
                        sourceUri = uri.toString(),
                    )
                }
            }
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
        remember(viewModel, appLock, lockHost, momentsOn, christmasOver) {
            ChatAIReplyActions(
                onAction = viewModel::runAIAction,
                onDismiss = viewModel::dismissAIAction,
                onOpenLink = { url -> if (DeepLinkRouter.canRoute(url)) DeepLinkRouter.handle(url) },
                canOpen = DeepLinkRouter::canRoute,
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
                    onOpenDetails = { showDetailsSheet = true },
                    onOpenProfile = profileTapFor(args.mode, conversationMode, onOpenProfile),
                    momentsUserId =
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
            if (conversationMode == ChatConversationMode.AiAssistant) aiContext?.let { AiContextStrip(label = it.label) }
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
                            aiPrompts = viewModel.aiPrompts,
                            emptyChips = viewModel.emptyChips,
                            onChipTap = viewModel::tapPrompt,
                            conversationMode = conversationMode,
                            fanEntitlement = fanEntitlement,
                            onCapabilityTap = viewModel::sendCapabilityPrompt,
                            aiStarters = aiStarters,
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
                                aiPrompts = viewModel.aiPrompts,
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
                                onOpenLocation = { lat, lng ->
                                    val intent = Intent(Intent.ACTION_VIEW, Uri.parse("geo:$lat,$lng?q=$lat,$lng"))
                                    runCatching { context.startActivity(intent) }
                                },
                                onReact = viewModel::react,
                                linkPreviews = linkPreviews,
                                onResolveLink = viewModel::resolveLinkPreview,
                                // Links in messages and their previews are anyone's: they open only as web pages.
                                onOpenUrl = { url -> ExternalLinks.open(context, url) },
                                onOpenPhotos = { urls, index -> viewerPhotos = urls to index },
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
            if (queuedAttachments.isNotEmpty()) {
                PrefetchLocalPhotos(queuedAttachments)
                AttachmentStripView(
                    attachments = queuedAttachments,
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
                if (conversationMode == ChatConversationMode.AiAssistant && aiStarters.isNotEmpty() && aiThreadIdle) {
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

        if (showAttachSheet) {
            val billable = invoiceCustomer != null && invoiceBusinessId != null
            // What this person may send was read when the chat opened; a read that failed then is made again now.
            LaunchedEffect(invoiceBusinessId) { invoiceBusinessId?.let(quotes.viewModel::bindBusiness) }
            ChatAttachSheet(
                onDismiss = { showAttachSheet = false },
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
                    attachmentPicker.launch(if (args.mode is ChatThreadMode.Ai) arrayOf("application/pdf") else arrayOf("*/*"))
                },
                onLocation = { viewModel.sendCurrentLocation() },
                onGig = { showGigPicker = true },
                onListing = { showListingPicker = true },
                // Each shows only to someone on the team the server would let send it; Invoice as before until it says.
                onSendQuote = { quotes.compose() }.takeIf { billable && moneyHub?.canQuote == true },
                onSendInvoice = { showSendInvoice = true }.takeIf { billable && moneyHub?.canManage != false },
                onRequestMoney =
                    (personMoneyOffer as? PersonMoneyOffer.Known)?.takeIf { personMoneyUserId != null && it.showsRequest }?.let {
                        {
                            personMoney.open(PersonMoneyMode.Request)
                            showPersonMoney = true
                        }
                    },
                onPayPerson =
                    (personMoneyOffer as? PersonMoneyOffer.Known)?.takeIf { personMoneyUserId != null && it.showsPay }?.let {
                        {
                            personMoney.open(PersonMoneyMode.Pay)
                            showPersonMoney = true
                        }
                    },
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
        if (showGigPicker) {
            val shareGigs by viewModel.shareableGigs.collectAsStateWithLifecycle()
            val loadingShare by viewModel.isLoadingShareOptions.collectAsStateWithLifecycle()
            val shareError by viewModel.shareOptionsError.collectAsStateWithLifecycle()
            ChatShareGigPickerSheet(
                gigs = shareGigs,
                isLoading = loadingShare,
                error = shareError,
                onDismiss = { showGigPicker = false },
                onSelect = { gig ->
                    showGigPicker = false
                    viewModel.sendGigOffer(gig)
                },
                onLoad = viewModel::loadShareableGigs,
            )
        }
        if (showListingPicker) {
            val shareListings by viewModel.shareableListings.collectAsStateWithLifecycle()
            val loadingShare by viewModel.isLoadingShareOptions.collectAsStateWithLifecycle()
            val shareError by viewModel.shareOptionsError.collectAsStateWithLifecycle()
            ChatShareListingPickerSheet(
                listings = shareListings,
                isLoading = loadingShare,
                error = shareError,
                onDismiss = { showListingPicker = false },
                onSelect = { listing ->
                    showListingPicker = false
                    viewModel.sendListingOffer(listing)
                },
                onLoad = viewModel::loadShareableListings,
            )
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
                text = { Text(text = "You won't be able to message each other or see each other's posts. You can unblock them later.") },
                confirmButton = {
                    TextButton(
                        onClick = {
                            showBlockConfirm = false
                            viewModel.blockUser(onFailed = { showBlockFailed = true }) {
                                showDetailsSheet = false
                                onBack()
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
        // Failures surface as dialogs: the details / report sheets stay open
        // (keeping the typed report) and would cover the snackbar. iOS copy.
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
                        text =
                            "Pantopus AI won't remember it. Any earlier chats with Pantopus AI are deleted too. " +
                                "What Pantopus remembers stays until you delete it in Settings.",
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
                            url =
                                Uri.fromFile(
                                    opened.file,
                                ).toString(),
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
        viewerPhotos?.let { (urls, index) ->
            MediaViewerDialog(
                items = urls.mapIndexed { i, url -> PostMediaItem(id = "chat-photo-$i", kind = PostMediaKind.Image, url = url) },
                startIndex = index,
                onDismiss = { viewerPhotos = null },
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
): String =
    when {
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
                is ChatCounterparty.Group -> "Message ${c.displayName.firstWord()}…"
                is ChatCounterparty.Person -> "Message ${c.displayName.firstWord()}…"
            }
        }
    }

private fun String.firstWord(): String = split(" ").firstOrNull() ?: this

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

@Composable
internal fun ChatHeader(
    counterparty: ChatCounterparty,
    onBack: () -> Unit,
    conversationMode: ChatConversationMode = ChatConversationMode.Dm,
    creatorContext: ChatCreatorThreadContext = ChatCreatorThreadContext.defaults(),
    // Opens the conversation-details drawer (topics + safety actions).
    onOpenDetails: () -> Unit = {},
    // Opens the other person's profile from their avatar and name (person DMs only).
    onOpenProfile: (() -> Unit)? = null,
    // The other person of a person DM: their avatar wears the Moments ring while they have Moments to watch.
    momentsUserId: String? = null,
    // The assistant's "New chat" (AI thread only).
    onNewAiChat: () -> Unit = {},
    // The assistant's More menu: "Delete conversation" (AI thread only), and whether that delete is running.
    onDeleteAiChat: () -> Unit = {},
    isDeletingAiChat: Boolean = false,
    // A plan room's people (Nearby Plans, board A4): the second line reads "7 people" instead.
    planPeople: Int? = null,
) {
    val isAi = conversationMode == ChatConversationMode.AiAssistant || counterparty is ChatCounterparty.Ai
    val isFanThread = conversationMode == ChatConversationMode.FanThread
    val isCreator = conversationMode == ChatConversationMode.CreatorThread
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .height(if (isCreator) 64.dp else 56.dp)
                .background(PantopusColors.appSurface)
                .padding(horizontal = 10.dp, vertical = 6.dp)
                .testTag("chatConversationHeader"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            modifier =
                Modifier
                    .size(32.dp)
                    .clip(CircleShape)
                    .clickable(onClick = onBack),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.ChevronLeft,
                contentDescription = "Back",
                size = Radii.xl2,
                tint = PantopusColors.appText,
            )
        }
        Row(
            modifier =
                Modifier
                    .weight(1f)
                    .then(onOpenProfile?.let { Modifier.clickable(onClickLabel = "View profile", onClick = it) } ?: Modifier),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            HeaderAvatar(
                isAi = isAi,
                isFanThread = isFanThread,
                counterparty = counterparty,
                tierRank = if (isCreator) creatorContext.fanTierRank else null,
                momentsUserId = momentsUserId,
            )
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        text = counterparty.displayName,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Bold,
                        color = PantopusColors.appText,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (isAi) AiBadge()
                    if (isFanThread) PersonaPill()
                    if (isCreator) {
                        CreatorTierChip(name = creatorContext.fanTierName, rank = creatorContext.fanTierRank)
                    }
                }
                val presence =
                    when {
                        planPeople != null -> false to (if (planPeople == 1) "1 person" else "$planPeople people")
                        isFanThread -> presenceFor(counterparty, isFanThread = true)
                        // Drops the sub-line entirely when the membership
                        // detail isn't known rather than inventing one.
                        isCreator -> creatorContext.fanSubtitle?.let { (creatorContext.fanTierRank > 1) to it }
                        else -> presenceFor(counterparty)
                    }
                presence?.let { (online, text) ->
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                        if (online) {
                            Box(
                                modifier =
                                    Modifier
                                        .size(6.dp)
                                        .clip(CircleShape)
                                        .background(PantopusColors.success),
                            )
                        }
                        Text(
                            text = text,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Normal,
                            color = PantopusColors.appTextSecondary,
                            maxLines = 1,
                        )
                    }
                }
            }
        }
        when {
            isFanThread -> {
                Row {
                    HeaderIcon(PantopusIcon.ExternalLink)
                    HeaderIcon(PantopusIcon.MoreHorizontal)
                }
            }
            isCreator -> {
                Row {
                    HeaderIcon(PantopusIcon.User)
                    HeaderIcon(PantopusIcon.MoreHorizontal)
                }
            }
            // A15.3 AI header: "New chat" (lucide square-pen; closest token
            // icon is MessageSquarePlus) + overflow, whose menu deletes the conversation.
            isAi -> {
                Row {
                    Box(
                        modifier =
                            Modifier
                                .size(34.dp)
                                .clip(CircleShape)
                                .clickable(onClick = onNewAiChat)
                                .testTag("chatAINewChat")
                                .semantics { contentDescription = "New chat" },
                        contentAlignment = Alignment.Center,
                    ) {
                        PantopusIconImage(
                            icon = PantopusIcon.MessageSquarePlus,
                            contentDescription = null,
                            size = 18.dp,
                            tint = PantopusColors.appText,
                        )
                    }
                    AiMoreMenu(onDelete = onDeleteAiChat, enabled = !isDeletingAiChat)
                }
            }
            else ->
                when (counterparty) {
                    is ChatCounterparty.Person -> {
                        Row {
                            // A15 person header: info. The design's phone icon
                            // stays out until calling exists, so the header
                            // shows nothing that looks tappable but does nothing.
                            Box(
                                modifier =
                                    Modifier
                                        .size(34.dp)
                                        .clip(CircleShape)
                                        .clickable(onClick = onOpenDetails),
                                contentAlignment = Alignment.Center,
                            ) {
                                PantopusIconImage(
                                    icon = PantopusIcon.Info,
                                    contentDescription = "Conversation details",
                                    size = Spacing.s5,
                                    tint = PantopusColors.appTextSecondary,
                                )
                            }
                        }
                    }
                    is ChatCounterparty.Ai -> {
                        Row {
                            HeaderIcon(PantopusIcon.MessageSquarePlus)
                            HeaderIcon(PantopusIcon.MoreHorizontal)
                        }
                    }
                    // Group actions live in the inbox; no inactive overflow control in the header.
                    is ChatCounterparty.Group -> Unit
                }
        }
    }
    Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
}

/**
 * A15 `.ctx-strip` — pinned gig context under the header of a gig room.
 * Tapping opens the gig detail through the screen's [onOpenGig] callback.
 */
@Composable
private fun GigContextStrip(
    strip: ChatGigContextStrip,
    onTap: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.primary50)
                .border(1.dp, PantopusColors.primary200, RoundedCornerShape(Radii.lg))
                .clickable(onClick = onTap)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag("chatGigContextStrip"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Box(
            modifier =
                Modifier
                    .size(28.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.primary600),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Hammer,
                contentDescription = null,
                size = 14.dp,
                tint = PantopusColors.appTextInverse,
            )
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                text = strip.title,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (strip.meta.isNotEmpty()) {
                Text(
                    text = strip.meta,
                    fontSize = 10.5.sp,
                    color = PantopusColors.appTextSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        PantopusIconImage(
            icon = PantopusIcon.ChevronRight,
            contentDescription = null,
            size = 14.dp,
            tint = PantopusColors.primary600,
        )
    }
}

/** A15.3 `.ai-badge` — compact "AI" pill in the AI header name row. */
@Composable
private fun AiBadge() {
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.primary50)
                .padding(horizontal = 6.dp, vertical = 1.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.Sparkles,
            contentDescription = null,
            size = Radii.md,
            tint = PantopusColors.primary700,
        )
        Text(
            text = "AI",
            fontSize = 9.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.4.sp,
            color = PantopusColors.primary700,
        )
    }
}

@Composable
private fun PersonaPill() {
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.businessBg)
                .padding(horizontal = 6.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.Briefcase,
            contentDescription = null,
            size = 9.dp,
            tint = PantopusColors.business,
        )
        Text(
            text = "Persona",
            fontSize = 9.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.business,
        )
    }
}

@Composable
internal fun CreatorAudienceStrip(
    context: ChatCreatorThreadContext,
    onOpenAudienceProfile: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(start = Spacing.s3, top = 10.dp, end = Spacing.s3)
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.businessBg)
                .border(1.dp, PantopusColors.business.copy(alpha = 0.18f), RoundedCornerShape(Radii.lg))
                .clickable(onClick = onOpenAudienceProfile)
                .padding(horizontal = 10.dp, vertical = Spacing.s2)
                .testTag("chatCreatorAudienceStrip"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            modifier =
                Modifier
                    .size(28.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.business),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Users,
                contentDescription = null,
                size = 15.dp,
                strokeWidth = 2.4f,
                tint = PantopusColors.appTextInverse,
            )
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                text = context.personaName?.let { "CREATOR INBOX · ${it.uppercase()}" } ?: "CREATOR INBOX",
                fontSize = 11.5.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.business,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            // Reach / engagement line only when the caller has real
            // analytics — there is no per-thread analytics payload.
            context.audienceSummary?.let { summary ->
                Text(
                    text = summary,
                    fontSize = 11.sp,
                    color = PantopusColors.appTextSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        PantopusIconImage(
            icon = PantopusIcon.ChevronRight,
            contentDescription = "Open audience profile",
            size = Radii.xl,
            strokeWidth = 2.4f,
            tint = PantopusColors.business,
        )
    }
}

@Composable
internal fun CreatorQuotaMeter(quota: ChatCreatorQuota) {
    val progress =
        if (quota.total <= 0) {
            0f
        } else {
            (quota.used.toFloat() / quota.total.toFloat()).coerceIn(0f, 1f)
        }
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.appSurface)
                .padding(horizontal = 14.dp, vertical = 9.dp)
                .testTag(if (quota.isMaxed) "chatCreatorQuotaMeterMaxed" else "chatCreatorQuotaMeter"),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Row(
                modifier = Modifier.weight(1f),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.MessageSquare,
                    contentDescription = null,
                    size = 11.dp,
                    strokeWidth = 2.5f,
                    tint = PantopusColors.business,
                )
                Text(
                    text = "Replies this week",
                    fontSize = 11.sp,
                    color = PantopusColors.appTextSecondary,
                )
            }
            Text(
                text = "${quota.used} of ${quota.total} replies this week",
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                color = if (quota.isMaxed) PantopusColors.error else PantopusColors.appText,
            )
        }
        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .height(4.dp)
                    .clip(RoundedCornerShape(Radii.xs))
                    .background(PantopusColors.appSurfaceSunken),
        ) {
            Box(
                modifier =
                    Modifier
                        .fillMaxWidth(progress)
                        .height(4.dp)
                        .clip(RoundedCornerShape(Radii.xs))
                        .background(if (quota.isMaxed) PantopusColors.error else PantopusColors.primary600),
            )
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            PantopusIconImage(
                icon = PantopusIcon.RefreshCw,
                contentDescription = null,
                size = 10.dp,
                strokeWidth = 2.4f,
                tint = PantopusColors.appTextMuted,
            )
            Text(
                text = quota.resetCopy,
                fontSize = 10.sp,
                color = PantopusColors.appTextMuted,
            )
        }
    }
    Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
}

@Composable
internal fun CreatorQuotaExhaustedPill(
    tierName: String,
    fanName: String,
    total: Int,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.warningBg)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag("chatCreatorQuotaExhaustedPill"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.AlertTriangle,
            contentDescription = null,
            size = 12.dp,
            strokeWidth = 2.4f,
            tint = PantopusColors.warning,
        )
        Text(
            text = "You've used your $total weekly $tierName replies with $fanName",
            fontSize = 11.sp,
            fontWeight = FontWeight.Medium,
            color = PantopusColors.appTextStrong,
        )
    }
}

/**
 * A15.4 `.upgrade-card` — head, optional creator-authored body, perk rows,
 * and the "Not now" / "Send offer" pair. Every string comes from
 * [ChatCreatorUpgradeOffer] (real tier data); nothing is synthesised here,
 * and the whole card is omitted upstream when the offer is null.
 */
@Composable
internal fun CreatorUpgradeFanCard(
    fanName: String,
    currentTierName: String,
    offer: ChatCreatorUpgradeOffer,
    onDismiss: () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s3, vertical = Spacing.s3)
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.warningBg)
                .border(1.dp, PantopusColors.warningLight, RoundedCornerShape(Radii.xl))
                .padding(14.dp)
                .testTag("chatCreatorUpgradeFanCard"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        CreatorUpgradeFanCardHead(fanName = fanName, currentTierName = currentTierName, offer = offer)
        offer.summary?.let { summary ->
            Text(
                text = summary,
                fontSize = 12.sp,
                lineHeight = 17.sp,
                color = PantopusColors.appTextStrong,
            )
        }
        if (offer.perks.isNotEmpty()) {
            Column(
                modifier = Modifier.testTag("chatCreatorUpgradeFanPerks"),
                verticalArrangement = Arrangement.spacedBy(Spacing.s1),
            ) {
                offer.perks.forEach { perk ->
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        PantopusIconImage(
                            icon = PantopusIcon.Check,
                            contentDescription = null,
                            size = 12.dp,
                            strokeWidth = 2.5f,
                            tint = PantopusColors.success,
                        )
                        Text(text = perk, fontSize = 11.5.sp, color = PantopusColors.appTextStrong)
                    }
                }
            }
        }
        CreatorUpgradeFanCardActions(canSendOffer = offer.canSendOffer, onDismiss = onDismiss)
        if (!offer.canSendOffer) {
            Text(
                text = "Sending upgrade offers isn't available yet.",
                fontSize = 10.5.sp,
                color = PantopusColors.appTextMuted,
                modifier = Modifier.testTag("chatCreatorUpgradeFanCardUnavailable"),
            )
        }
    }
}

@Composable
private fun CreatorUpgradeFanCardHead(
    fanName: String,
    currentTierName: String,
    offer: ChatCreatorUpgradeOffer,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Box(
            modifier =
                Modifier
                    .size(30.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.warningLight),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Crown,
                contentDescription = null,
                size = 15.dp,
                strokeWidth = 2.4f,
                tint = PantopusColors.warning,
            )
        }
        Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                text = "Invite $fanName to ${offer.tierName}",
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
            )
            // Price plus the fan's current tier — both known values, no
            // perk claim.
            offer.priceLabel?.let { price ->
                Text(
                    text = "$price · currently on $currentTierName",
                    fontSize = 11.sp,
                    color = PantopusColors.appTextSecondary,
                )
            }
        }
    }
}

@Composable
private fun CreatorUpgradeFanCardActions(
    canSendOffer: Boolean,
    onDismiss: () -> Unit,
) {
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(
            modifier =
                Modifier
                    .weight(1f)
                    .height(44.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.md))
                    .clickable(onClick = onDismiss)
                    .testTag("chatCreatorUpgradeFanDismiss"),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = "Not now",
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appTextStrong,
            )
        }
        // Enabled only once a creator→fan upgrade-offer endpoint exists;
        // there is none on the wire today.
        Row(
            modifier =
                Modifier
                    .weight(1f)
                    .height(44.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(if (canSendOffer) PantopusColors.warning else PantopusColors.appTextMuted)
                    .alpha(if (canSendOffer) 1f else 0.6f)
                    .clickable(enabled = canSendOffer) {}
                    .testTag("chatCreatorUpgradeFanSend"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp, Alignment.CenterHorizontally),
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Send,
                contentDescription = null,
                size = 13.dp,
                strokeWidth = 2.5f,
                tint = PantopusColors.appTextInverse,
            )
            Text(
                text = "Send offer",
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appTextInverse,
            )
        }
    }
}

/**
 * A15.4 `.lock-row` — sits under the composer while the creator's weekly
 * reply allowance for this fan is spent (iOS parity).
 */
@Composable
internal fun CreatorQuotaLockRow(
    tierName: String,
    fanName: String,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s3)
                .padding(bottom = Spacing.s2)
                .testTag("chatCreatorQuotaLockRow"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.AlertTriangle,
            contentDescription = null,
            size = 11.dp,
            strokeWidth = 2.4f,
            tint = PantopusColors.warning,
        )
        Text(
            text = "$tierName cap reached. Upgrade $fanName or wait for the reset.",
            fontSize = 10.5.sp,
            fontWeight = FontWeight.Medium,
            color = PantopusColors.appTextSecondary,
        )
    }
}

@Composable
private fun CreatorTierChip(
    name: String,
    rank: Int,
) {
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(creatorTierBgColor(rank))
                .padding(horizontal = 6.dp, vertical = 2.dp)
                .testTag("chatCreatorTierChip"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        val icon =
            when {
                rank >= 4 -> PantopusIcon.Crown
                rank >= 2 -> PantopusIcon.Shield
                else -> null
            }
        if (icon != null) {
            PantopusIconImage(
                icon = icon,
                contentDescription = null,
                size = 9.dp,
                strokeWidth = 2.4f,
                tint = creatorTierColor(rank),
            )
        }
        Text(
            text = name.uppercase(),
            fontSize = 9.sp,
            fontWeight = FontWeight.Bold,
            color = creatorTierColor(rank),
        )
    }
}

private fun creatorTierColor(rank: Int): Color =
    when (rank) {
        1 -> PantopusColors.appTextSecondary
        2 -> PantopusColors.warning
        3 -> PantopusColors.appTextStrong
        4 -> PantopusColors.warning
        else -> PantopusColors.appTextSecondary
    }

private fun creatorTierBgColor(rank: Int): Color =
    when (rank) {
        1 -> PantopusColors.appSurfaceSunken
        2 -> PantopusColors.warningBg
        3 -> PantopusColors.appSurfaceSunken
        4 -> PantopusColors.warningLight
        else -> PantopusColors.appSurfaceSunken
    }

private fun presenceFor(counterparty: ChatCounterparty): Pair<Boolean, String>? = presenceFor(counterparty, false)

private fun presenceFor(
    counterparty: ChatCounterparty,
    isFanThread: Boolean,
): Pair<Boolean, String>? =
    if (isFanThread) {
        val text =
            when (counterparty) {
                is ChatCounterparty.Person -> counterparty.locality?.let { "$it · creator" } ?: "Creator"
                else -> "Creator"
            }
        true to text
    } else {
        when (counterparty) {
            is ChatCounterparty.Person -> {
                // "Verified neighbor" only when the person's verified badge
                // says so; otherwise the locality alone, or no subtitle.
                val status =
                    when {
                        counterparty.online -> "Active now"
                        counterparty.verified -> "Verified home"
                        else -> null
                    }
                listOfNotNull(status, counterparty.locality)
                    .takeIf { it.isNotEmpty() }
                    ?.let { counterparty.online to it.joinToString(" · ") }
            }
            is ChatCounterparty.Group -> counterparty.memberCount?.let { false to "$it members" }
            is ChatCounterparty.Ai -> false to "Replies in seconds · powered by Pantopus AI"
        }
    }

@Composable
private fun HeaderIcon(icon: PantopusIcon) {
    Box(modifier = Modifier.size(34.dp), contentAlignment = Alignment.Center) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 18.dp, tint = PantopusColors.appText)
    }
}

/** The assistant header's More (overflow) button and its menu: "Delete conversation". */
@Composable
private fun AiMoreMenu(
    onDelete: () -> Unit,
    enabled: Boolean,
) {
    var open by remember { mutableStateOf(false) }
    Box {
        Box(
            modifier =
                Modifier
                    .size(34.dp)
                    .clip(CircleShape)
                    .clickable(enabled = enabled, onClickLabel = "More options") { open = true }
                    .testTag("chatAIMore")
                    .semantics { contentDescription = "More options" },
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = PantopusIcon.MoreHorizontal, contentDescription = null, size = 18.dp, tint = PantopusColors.appText)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            DropdownMenuItem(
                leadingIcon = {
                    PantopusIconImage(icon = PantopusIcon.Trash2, contentDescription = null, size = 16.dp, tint = PantopusColors.error)
                },
                text = { Text(text = "Delete conversation", fontSize = 13.sp, color = PantopusColors.error) },
                onClick = {
                    open = false
                    onDelete()
                },
                modifier = Modifier.testTag("chatAIDeleteConversation"),
            )
        }
    }
}

@Composable
private fun HeaderAvatar(
    isAi: Boolean,
    isFanThread: Boolean,
    counterparty: ChatCounterparty,
    tierRank: Int? = null,
    momentsUserId: String? = null,
) {
    when {
        isAi -> ChatAiAvatar(size = 36.dp)
        isFanThread -> FanPersonaAvatar(initials = fanInitials(counterparty), size = 36.dp)
        counterparty is ChatCounterparty.Person ->
            PersonAvatar(
                initials = counterparty.initials,
                avatarUrl = counterparty.avatarUrl,
                verified = counterparty.verified,
                online = counterparty.online,
                size = 36.dp,
                ringColor = tierRank?.let(::creatorTierColor),
                momentsUserId = momentsUserId,
            )
        counterparty is ChatCounterparty.Group ->
            PersonAvatar(
                initials = counterparty.displayName.initials(),
                verified = false,
                online = false,
                size = 36.dp,
                ringColor = tierRank?.let(::creatorTierColor),
            )
        else -> ChatAiAvatar(size = 36.dp)
    }
}

private fun fanInitials(counterparty: ChatCounterparty): String =
    when (counterparty) {
        is ChatCounterparty.Person -> counterparty.initials
        is ChatCounterparty.Group -> counterparty.displayName.initials()
        is ChatCounterparty.Ai -> "AI"
    }

private fun String.initials(): String = split(" ").take(2).mapNotNull { it.firstOrNull()?.toString() }.joinToString("").uppercase()

@Composable
private fun PersonAvatar(
    initials: String,
    verified: Boolean,
    online: Boolean,
    size: androidx.compose.ui.unit.Dp,
    ringColor: Color? = null,
    // Design `.vb` is 14px on the 36px header avatar and 24px on the 88px
    // empty-state avatar — callers scale it alongside [size].
    badgeSize: androidx.compose.ui.unit.Dp = 13.dp,
    avatarUrl: String? = null,
    momentsUserId: String? = null,
) {
    Box(modifier = Modifier.size(size + 4.dp), contentAlignment = Alignment.BottomEnd) {
        Box(
            modifier =
                Modifier
                    .momentsRing(momentsUserId)
                    .size(size)
                    .clip(CircleShape)
                    .background(PantopusColors.primary600),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = initials,
                fontSize = (size.value * 0.4f).sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appTextInverse,
            )
            if (!avatarUrl.isNullOrBlank()) {
                AsyncImage(
                    model = avatarUrl,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.matchParentSize(),
                )
            }
            if (ringColor != null) {
                Box(
                    modifier =
                        Modifier
                            .matchParentSize()
                            .border(2.dp, PantopusColors.appSurface, CircleShape)
                            .padding(2.dp)
                            .border(2.dp, ringColor, CircleShape),
                )
            }
        }
        if (verified) {
            Box(
                modifier =
                    Modifier
                        .size(badgeSize)
                        .clip(CircleShape)
                        // Design `.vb` is success-green (PantopusColors.success), not brand blue.
                        .background(PantopusColors.success)
                        .border(2.dp, PantopusColors.appSurface, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.Check,
                    contentDescription = null,
                    size = badgeSize * 0.55f,
                    tint = PantopusColors.appTextInverse,
                )
            }
        }
        if (online) {
            Box(
                modifier =
                    Modifier
                        .align(Alignment.TopEnd)
                        .size(9.dp)
                        .clip(CircleShape)
                        .background(PantopusColors.success)
                        .border(2.dp, PantopusColors.appSurface, CircleShape),
            )
        }
    }
}

@Composable
private fun FanPersonaAvatar(
    initials: String,
    size: androidx.compose.ui.unit.Dp,
) {
    Box(modifier = Modifier.size(size + 4.dp), contentAlignment = Alignment.BottomEnd) {
        Box(
            modifier =
                Modifier
                    .size(size)
                    .clip(CircleShape)
                    .background(PantopusColors.business),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = initials,
                fontSize = (size.value * 0.35f).sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appTextInverse,
            )
        }
        Box(
            modifier =
                Modifier
                    .size(13.dp)
                    .clip(CircleShape)
                    .background(PantopusColors.business)
                    .border(2.dp, PantopusColors.appSurface, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Check,
                contentDescription = null,
                size = 7.dp,
                tint = PantopusColors.appTextInverse,
            )
        }
    }
}

@Composable
private fun FanMembershipStripe(
    entitlement: ChatFanEntitlement,
    onManage: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .height(44.dp)
                .background(PantopusColors.appSurface)
                .padding(start = 14.dp, end = Spacing.s2)
                .testTag("chatFanMembershipStripe"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Row(
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(PantopusColors.warningBg)
                    .padding(horizontal = Spacing.s2, vertical = Spacing.s1),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            PantopusIconImage(icon = PantopusIcon.Crown, contentDescription = null, size = 10.dp, tint = PantopusColors.warning)
            Text(
                text = entitlement.currentTier.uppercase(),
                fontSize = 9.5.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.warning,
            )
        }
        PantopusIconImage(icon = PantopusIcon.Calendar, contentDescription = null, size = 11.dp, tint = PantopusColors.appTextMuted)
        Text(
            text = "renews ${entitlement.renewsOn}",
            fontSize = 11.sp,
            color = PantopusColors.appTextSecondary,
            modifier = Modifier.weight(1f),
        )
        Row(
            modifier =
                Modifier
                    .heightIn(min = 44.dp)
                    .clickable(onClick = onManage)
                    .padding(horizontal = 6.dp)
                    .testTag("chatFanManageMembership"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            Text(
                text = "Manage",
                fontSize = 10.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.primary600,
            )
            PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 11.dp, tint = PantopusColors.primary600)
        }
    }
    Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorderSubtle))
}

@Composable
private fun FanQuotaGate(
    entitlement: ChatFanEntitlement,
    onUpgrade: () -> Unit,
) {
    val gateColor = if (entitlement.canReply) PantopusColors.primary700 else PantopusColors.warning
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .height(50.dp)
                .background(if (entitlement.canReply) PantopusColors.appSurface else PantopusColors.warningBg)
                .padding(start = 14.dp, end = Spacing.s2)
                .testTag("chatFanQuotaGate"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Row(
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(if (entitlement.canReply) PantopusColors.infoBg else PantopusColors.appSurface)
                    .border(
                        1.dp,
                        if (entitlement.canReply) PantopusColors.infoLight else PantopusColors.warningLight,
                        RoundedCornerShape(Radii.pill),
                    )
                    .padding(horizontal = 9.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            PantopusIconImage(icon = PantopusIcon.MessageSquare, contentDescription = null, size = 11.dp, tint = gateColor)
            Text(
                text = "${entitlement.messagesLeft} of ${entitlement.messageLimit} left",
                fontSize = 10.5.sp,
                fontWeight = FontWeight.Bold,
                color = gateColor,
            )
        }
        Text(
            text = entitlement.requiredReplyTier?.let { "$it required" } ?: entitlement.resetCopy,
            fontSize = 10.5.sp,
            fontWeight = FontWeight.Medium,
            color = PantopusColors.appTextSecondary,
            maxLines = 1,
            modifier = Modifier.weight(1f),
        )
        Row(
            modifier =
                Modifier
                    .heightIn(min = 44.dp)
                    .clickable(onClick = onUpgrade)
                    .padding(horizontal = 6.dp)
                    .testTag("chatFanQuotaUpgrade"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            Text(
                text = "Upgrade",
                fontSize = 10.5.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.primary600,
            )
            PantopusIconImage(icon = PantopusIcon.ArrowUpRight, contentDescription = null, size = 11.dp, tint = PantopusColors.primary600)
        }
    }
}

// MARK: - Frames

@Composable
private fun LoadingFrame() {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .padding(Spacing.s4)
                .semantics { contentDescription = "Loading conversation" }
                .testTag("chatConversationLoading"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        repeat(6) { index ->
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement =
                    if (index % 2 == 0) Arrangement.End else Arrangement.Start,
            ) {
                Shimmer(
                    width = if (index % 2 == 0) 220.dp else 180.dp,
                    height = if (index % 3 == 0) 60.dp else 40.dp,
                    cornerRadius = Radii.xl,
                )
            }
        }
    }
}

@Composable
internal fun EmptyFrame(
    counterparty: ChatCounterparty,
    aiPrompts: List<ChatPromptChip>,
    emptyChips: List<ChatPromptChip>,
    onChipTap: (ChatPromptChip) -> Unit,
    conversationMode: ChatConversationMode = ChatConversationMode.Dm,
    fanEntitlement: ChatFanEntitlement? = null,
    onCapabilityTap: (ChatPromptChip) -> Unit = {},
    aiStarters: List<String> = emptyList(),
) {
    val isAi = conversationMode == ChatConversationMode.AiAssistant || counterparty is ChatCounterparty.Ai
    when {
        isAi -> AiWelcomeFrame(onCapabilityTap = onCapabilityTap, starters = aiStarters)
        conversationMode == ChatConversationMode.FanThread ->
            FanEmptyFrame(
                counterparty = counterparty,
                entitlement = fanEntitlement,
                onOpenerTap = { label -> onChipTap(ChatPromptChip(id = "fan-opener", label = label, icon = PantopusIcon.MessageSquare)) },
            )
        counterparty is ChatCounterparty.Person ->
            PersonEmptyFrame(counterparty = counterparty, chips = emptyChips, onChipTap = onChipTap)
        counterparty is ChatCounterparty.Group ->
            PersonEmptyFrame(
                counterparty =
                    ChatCounterparty.Person(
                        displayName = counterparty.displayName,
                        initials = counterparty.displayName.initials(),
                    ),
                chips = emptyChips,
                onChipTap = onChipTap,
            )
        else -> AiWelcomeFrame(onCapabilityTap = onCapabilityTap)
    }
}

@Composable
private fun PersonEmptyFrame(
    counterparty: ChatCounterparty.Person,
    chips: List<ChatPromptChip>,
    onChipTap: (ChatPromptChip) -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .padding(horizontal = Spacing.s6)
                .testTag("chatConversationEmpty"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        PersonAvatar(
            initials = counterparty.initials,
            avatarUrl = counterparty.avatarUrl,
            verified = counterparty.verified,
            online = counterparty.online,
            size = 88.dp,
            badgeSize = 22.dp,
        )
        Spacer(modifier = Modifier.size(Spacing.s4))
        Text(
            text = "Say hi",
            fontSize = 22.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
            modifier = Modifier.semantics { heading() },
        )
        Spacer(modifier = Modifier.size(6.dp))
        // No verification claim: the thread doesn't know the viewer's own.
        Text(
            text =
                counterparty.locality?.let {
                    "This is the start of your conversation with ${counterparty.displayName.firstWord()} from $it."
                } ?: "This is the start of your conversation with ${counterparty.displayName.firstWord()}.",
            fontSize = 13.sp,
            lineHeight = 18.sp,
            color = PantopusColors.appTextSecondary,
            textAlign = TextAlign.Center,
        )
        Spacer(modifier = Modifier.size(10.dp))
        TrustPill(text = "Private conversation")
        Spacer(modifier = Modifier.size(18.dp))
        Column(
            modifier = Modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            chips.forEach { chip ->
                QuickChip(chip = chip, onTap = onChipTap)
            }
        }
    }
}

/**
 * A15.5 empty fan thread. The design's "Auto-welcome · free" card is
 * intentionally absent: personas have no welcome-message field on the wire
 * (`backend/routes/personaDms.js` / `serializeMembershipForFan`), and the
 * design's literal fixture ("Welcome to the Diary, Maria." — "— Wynn")
 * would ship one creator's name to every fan.
 */
@Composable
private fun FanEmptyFrame(
    counterparty: ChatCounterparty,
    entitlement: ChatFanEntitlement?,
    onOpenerTap: (String) -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(top = 14.dp, start = 14.dp, end = 14.dp, bottom = Spacing.s4)
                .testTag("chatConversationFanEmpty"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Text(
            text = "Start a conversation",
            fontSize = 20.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
            modifier = Modifier.semantics { heading() },
        )
        val name = counterparty.displayName.firstWord()
        Text(
            text =
                entitlement?.let {
                    "You can message $name directly. " +
                        "Each send uses one of your monthly ${it.currentTier} replies."
                } ?: "You can message $name directly.",
            fontSize = 12.5.sp,
            color = PantopusColors.appTextSecondary,
        )
        entitlement?.let { FanQuotaHero(it) }
        FanOpeners(onOpenerTap = onOpenerTap)
    }
}

@Composable
private fun FanQuotaHero(entitlement: ChatFanEntitlement) {
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.infoBg)
                .border(1.dp, PantopusColors.infoLight, RoundedCornerShape(Radii.pill))
                .padding(horizontal = Spacing.s3, vertical = 6.dp)
                .testTag("chatFanQuotaHero"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        PantopusIconImage(icon = PantopusIcon.MessageSquare, contentDescription = null, size = 13.dp, tint = PantopusColors.primary700)
        Text(
            text = "${entitlement.messageLimit} messages this period",
            fontSize = 12.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.primary700,
        )
        Text(text = "·", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = PantopusColors.primary300)
        Text(text = entitlement.resetCopy, fontSize = 12.sp, fontWeight = FontWeight.Medium, color = PantopusColors.primary600)
    }
}

@Composable
private fun FanOpeners(onOpenerTap: (String) -> Unit) {
    // Persona-neutral openers. The design's copy is sourdough-specific
    // fixture text; there is no per-persona suggested-prompt payload on the
    // wire, so these stay generic rather than pretending to know what this
    // creator is about.
    val openers =
        listOf(
            FanOpener("question", PantopusIcon.HelpCircle, "Ask a question", "I have a question about"),
            FanOpener("photo", PantopusIcon.Image, "Share something", "Sending a photo for your feedback"),
            FanOpener("hello", PantopusIcon.MessageSquare, "Say hi", "Just joined — happy to be here!"),
        )
    Column(
        modifier = Modifier.fillMaxWidth().testTag("chatFanOpeners"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        openers.forEach { opener ->
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 50.dp)
                        .clip(RoundedCornerShape(Radii.lg))
                        .background(PantopusColors.appSurface)
                        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                        .clickable { onOpenerTap(opener.title) }
                        .padding(horizontal = Spacing.s3)
                        .testTag("chatFanOpener_${opener.id}"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Box(
                    modifier =
                        Modifier
                            .size(30.dp)
                            .clip(RoundedCornerShape(Radii.md))
                            .background(PantopusColors.businessBg),
                    contentAlignment = Alignment.Center,
                ) {
                    PantopusIconImage(icon = opener.icon, contentDescription = null, size = 14.dp, tint = PantopusColors.business)
                }
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        text = opener.label.uppercase(),
                        fontSize = 9.5.sp,
                        fontWeight = FontWeight.Bold,
                        color = PantopusColors.appTextMuted,
                    )
                    Text(
                        text = opener.title,
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.Medium,
                        color = PantopusColors.appText,
                    )
                }
                PantopusIconImage(
                    icon = PantopusIcon.ChevronRight,
                    contentDescription = null,
                    size = 14.dp,
                    tint = PantopusColors.appTextMuted,
                )
            }
        }
    }
}

/**
 * A15 `.sug` — full-width white suggestion card that fills the composer
 * on tap (via the existing prompt-chip plumbing).
 */
@Composable
private fun QuickChip(
    chip: ChatPromptChip,
    onTap: (ChatPromptChip) -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .shadow(elevation = 1.dp, shape = RoundedCornerShape(14.dp), clip = false)
                .clip(RoundedCornerShape(14.dp))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(14.dp))
                .clickable { onTap(chip) }
                .padding(horizontal = 14.dp)
                .heightIn(min = 44.dp)
                .testTag("chatQuickChip_${chip.id}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            text = chip.label,
            fontSize = 13.sp,
            color = PantopusColors.appText,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        PantopusIconImage(
            icon = PantopusIcon.ArrowUpRight,
            contentDescription = null,
            size = 14.dp,
            tint = PantopusColors.appTextMuted,
        )
    }
}

/** A15 `.trust` / A15.3 `.ai-trust .row` — success-shield trust pill. */
@Composable
private fun TrustPill(text: String) {
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                .padding(horizontal = 10.dp, vertical = Spacing.s1),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.ShieldCheck,
            contentDescription = null,
            size = 11.dp,
            strokeWidth = 2.5f,
            tint = PantopusColors.success,
        )
        Text(
            text = text,
            fontSize = 11.sp,
            color = PantopusColors.appTextSecondary,
        )
    }
}

/** The reason on the system sheet when "Verify it's me" under an assistant reply is tapped. Mirrors iOS `identityAskReason`. */
private const val AI_IDENTITY_REASON = "Verify it\u2019s you so Pantopus AI can look in your Mail and Wallet"

/** A15.3 "Empty AI" frame: big avatar, the headline (what the assistant is for), trust pill, 2×2 prompt grid. */
@Composable
private fun AiWelcomeFrame(
    onCapabilityTap: (ChatPromptChip) -> Unit,
    starters: List<String> = emptyList(),
) {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Spacing.s6, vertical = Spacing.s5)
                .testTag("chatConversationAI"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        ChatAiAvatar(size = 88.dp)
        Spacer(modifier = Modifier.size(Spacing.s4))
        Text(
            text = "Ask about your home and what\u2019s nearby",
            fontSize = 22.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
            textAlign = TextAlign.Center,
            modifier = Modifier.semantics { heading() },
        )
        Spacer(modifier = Modifier.size(6.dp))
        // Launch cuts #3 (Marketplace) / #4 (Open Gigs) / #10 (Mailbox): it names only what can be looked into and drafted.
        Text(
            text = aiWelcomeLine(),
            fontSize = 13.sp,
            lineHeight = 18.sp,
            color = PantopusColors.appTextSecondary,
            textAlign = TextAlign.Center,
        )
        Spacer(modifier = Modifier.size(10.dp))
        TrustPill(text = "Private to your account · never shown to other people")
        Spacer(modifier = Modifier.size(18.dp))
        Column(
            modifier = Modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            // Opened with Ask Pantopus: the starter prompts of the screen it was tapped on.
            starterChips(starters).forEach { chip ->
                AiCapabilityChip(
                    chip = chip,
                    onTap = onCapabilityTap,
                    modifier = Modifier.fillMaxWidth(),
                    testTag = "chatAIStarter_${chip.id}",
                )
            }
            // Launch cut #3 (Marketplace): a Home prompt takes the Marketplace card's place.
            if (starters.isEmpty()) {
                launchPromptCards().chunked(2).forEach { rowCards ->
                    Row(
                        // The two cards of a row are as tall as the taller one, whatever their questions' lengths.
                        modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Min),
                        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                    ) {
                        rowCards.forEach { card ->
                            AiPromptCard(
                                card = card,
                                onTap = { tapped ->
                                    // Tapping sends the full question as the
                                    // thread's first message (iOS parity).
                                    onCapabilityTap(
                                        ChatPromptChip(id = tapped.id, label = tapped.question, icon = tapped.icon),
                                    )
                                },
                                modifier = Modifier.weight(1f).fillMaxHeight(),
                            )
                        }
                        if (rowCards.size == 1) Spacer(modifier = Modifier.weight(1f))
                    }
                }
            }
        }
    }
}

/**
 * A15.3 empty-state prompt-grid fixture — mirrors iOS `aiPromptCards`
 * (ids, categories, and question copy must stay identical across
 * platforms).
 */
private data class AiPromptCardFixture(
    val id: String,
    val category: String,
    val question: String,
    val icon: PantopusIcon,
)

private val AI_PROMPT_CARDS =
    listOf(
        AiPromptCardFixture("tasks", "Tasks", "What's a fair price to mount a 55\" TV?", PantopusIcon.Hammer),
        AiPromptCardFixture("pulse", "Pulse", "Draft a post asking for a dog-sitter this weekend.", PantopusIcon.Pencil),
        // It looks in their Mail (after the app's identity check).
        AiPromptCardFixture("mailbox", "Mail", "What\u2019s due in my mail?", PantopusIcon.Mailbox),
        AiPromptCardFixture("marketplace", "Marketplace", "Price my mid-century sofa for a quick sale.", PantopusIcon.ShoppingBag),
    )

/**
 * Launch cuts #3 (Marketplace) and #4 (Open Gigs): those prompts give way to
 * Home and Nearby ones (the seasonal checklist stays), keeping the 2×2 grid
 * whole. Mirrors iOS `launchPromptCards`.
 */
private fun launchPromptCards(): List<AiPromptCardFixture> =
    AI_PROMPT_CARDS.map { card ->
        when {
            card.id == "marketplace" && !LaunchFeatures.marketplace ->
                AiPromptCardFixture("home", "Home", "What should I check around my home before winter?", PantopusIcon.Home)
            card.id == "tasks" && !LaunchFeatures.openGigs ->
                AiPromptCardFixture("nearby", "Nearby", "What's happening near my home?", PantopusIcon.MapPin)
            // Launch cut #10 (Mailbox): the question is about a paper letter, so it stays without the Mailbox label.
            card.id == "mailbox" && !LaunchFeatures.mailbox -> card.copy(category = "Letters", icon = PantopusIcon.Mail)
            else -> card
        }
    }

/**
 * What the assistant looks into and drafts, under the empty thread's headline. Mail is named only while the Mailbox is
 * on (launch cut #10). Mirrors iOS `aiWelcomeLine`.
 */
private fun aiWelcomeLine(): String {
    val looks = if (LaunchFeatures.mailbox) "your mail, your wallet and the days ahead" else "your wallet and the days ahead"
    return "I can look in $looks, and draft ${aiDraftables()} for you."
}

/**
 * First-launch scope: what the assistant can draft (launch cut #4 hides open
 * tasks and #3 listings; the backend drops those draft tools too). Mirrors
 * iOS `aiDraftables`.
 */
private fun aiDraftables(): String =
    when {
        LaunchFeatures.openGigs && LaunchFeatures.marketplace -> "tasks, listings, and posts"
        LaunchFeatures.openGigs -> "tasks and posts"
        LaunchFeatures.marketplace -> "listings and posts"
        else -> "posts"
    }

/** A15.3 `.prompt-grid .pc` — white prompt card with a colored icon square. */
@Composable
private fun AiPromptCard(
    card: AiPromptCardFixture,
    onTap: (AiPromptCardFixture) -> Unit,
    modifier: Modifier = Modifier,
) {
    // Category tints mirror iOS: warning / primary / home / success.
    val accent =
        when (card.id) {
            "tasks" -> PantopusColors.warning
            "pulse" -> PantopusColors.primary600
            "mailbox" -> PantopusColors.home
            // Launch cut #3 (Marketplace): the Home card in its place keeps the success tint.
            "marketplace", "home" -> PantopusColors.success
            else -> PantopusColors.primary600
        }
    Column(
        modifier =
            modifier
                .shadow(elevation = 1.dp, shape = RoundedCornerShape(14.dp), clip = false)
                .clip(RoundedCornerShape(14.dp))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(14.dp))
                .clickable { onTap(card) }
                .padding(10.dp)
                .testTag("chatAIPromptCard_${card.id}"),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(
            modifier =
                Modifier
                    .size(26.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(accent),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = card.icon,
                contentDescription = null,
                size = 14.dp,
                tint = PantopusColors.appTextInverse,
            )
        }
        Text(
            text = card.category.uppercase(),
            fontSize = 9.5.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.6.sp,
            color = PantopusColors.appTextMuted,
        )
        Text(
            text = card.question,
            fontSize = 12.5.sp,
            fontWeight = FontWeight.Medium,
            lineHeight = 16.sp,
            color = PantopusColors.appText,
        )
    }
}

/**
 * A15.3 `.ai-welcome` capability card — pinned at the top of the populated
 * AI thread (the empty frame uses the prompt grid instead).
 */
@Composable
private fun AiWelcomeCard(
    prompts: List<ChatPromptChip>,
    onCapabilityTap: (ChatPromptChip) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.primary50)
                .border(1.dp, PantopusColors.primary200, RoundedCornerShape(Radii.xl))
                .padding(14.dp)
                .testTag("chatAIWelcomeCard"),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            ChatAiAvatar(size = 32.dp)
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                Text(
                    text = "Hi — I'm Pantopus AI",
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.appText,
                )
                // Launch cuts #3 (Marketplace) / #4 (Open Gigs): it names only what can still be drafted.
                Text(
                    text = "I can draft ${aiDraftables()}, and use your saved places to help.",
                    fontSize = 11.sp,
                    color = PantopusColors.appTextSecondary,
                )
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            prompts.chunked(2).forEach { rowChips ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    rowChips.forEach { chip ->
                        AiCapabilityChip(
                            chip = chip,
                            onTap = onCapabilityTap,
                            modifier = Modifier.weight(1f),
                        )
                    }
                    if (rowChips.size == 1) Spacer(modifier = Modifier.weight(1f))
                }
            }
        }
    }
}

/**
 * How many trailing items the viewport may be away from the end and still
 * count as "reading the bottom" for auto-scroll on append — covers the new
 * bubble itself plus a day divider landing with it.
 */
private const val NEAR_BOTTOM_ROW_SLACK = 2

/** The key of a row the server wrote: a card, or the line it starts as. */
private const val CARD_ROW_PREFIX = "system_"

/** How tall each card on screen is. */
private fun LazyListState.cardSizes(): Map<Any, Int> =
    layoutInfo.visibleItemsInfo
        .filter { it.key.toString().startsWith(CARD_ROW_PREFIX) }
        .associate { it.key to it.size }

private val PHOTO_BUBBLE_WIDTH = 200.dp
private val PHOTO_BUBBLE_HEIGHT = 130.dp

/** A send that is accepted sooner shows "Sending..." and then its check, without a spinner flashing in between. */
private const val SENDING_INDICATOR_DELAY_MS = 600L

private data class ChatPrependAnchor(val rowId: String, val scrollOffset: Int, val oldestMessageId: String)

@Composable
internal fun PopulatedFrame(
    rows: List<ChatTimelineRow>,
    onRetry: (String) -> Unit,
    onLoadOlder: () -> Unit,
    olderPageFailed: Boolean = false,
    onVisibleMessage: (String) -> Unit = {},
    onViewport: (String?, Boolean) -> Unit = { _, _ -> },
    scrollToRowId: String? = null,
    onScrollConsumed: () -> Unit = {},
    showLatestMessages: Boolean = false,
    onLatestMessages: () -> Unit = {},
    conversationMode: ChatConversationMode = ChatConversationMode.Dm,
    incomingInitials: String? = null,
    aiPrompts: List<ChatPromptChip> = emptyList(),
    onCapabilityTap: (ChatPromptChip) -> Unit = {},
    onLockedAction: () -> Unit = {},
    onBubbleLongPress: (ChatBubbleContent) -> Unit = {},
    selectedMessageIds: Set<String> = emptySet(),
    onBubbleTap: (ChatBubbleContent) -> Unit = {},
    onUseAIDraft: (ChatAIDraftCard) -> Unit = {},
    aiReplyActions: ChatAIReplyActions = ChatAIReplyActions(),
    onOpenGig: (String) -> Unit = {},
    onOpenListing: (String) -> Unit = {},
    onOpenLocation: (Double, Double) -> Unit = { _, _ -> },
    onReact: (String, String) -> Unit = { _, _ -> },
    linkPreviews: Map<String, LinkPreview?> = emptyMap(),
    onResolveLink: (String) -> Unit = {},
    onOpenUrl: (String) -> Unit = {},
    onOpenPhotos: ((List<String>, Int) -> Unit)? = null,
    onOpenAttachment: ((ChatBubbleBody.Attachment) -> Unit)? = null,
    /** Opens the profile of a room message's sender, from their name and photo; null leaves them plain. */
    onOpenSender: ((String) -> Unit)? = null,
    timelineSession: String? = null,
    /** What a money card's buttons do (money loop, Dec 3). */
    moneyCardActions: ChatMoneyCardActions = ChatMoneyCardActions(),
    /** What a quote card's buttons do (Wave C). */
    quoteCardActions: ChatQuoteCardActions = ChatQuoteCardActions(),
    /** The one card that asks "How was it?" (Wave C); null: none does. */
    reviewPrompt: ChatReviewPrompt? = null,
) {
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()
    var newMessageCount by rememberSaveable { mutableIntStateOf(0) }
    var previousNewestId by rememberSaveable { mutableStateOf<String?>(null) }
    var previousTailKeys by remember { mutableStateOf<Set<String>>(emptySet()) }
    var previousRowCount by remember { mutableIntStateOf(0) }
    var prependAnchor by remember { mutableStateOf<ChatPrependAnchor?>(null) }
    val oldestMessageId = rows.firstOrNull { it.messageId != null }?.rowId
    // Leading non-row items (pagination spacer + any pinned welcome card)
    // offset row indices inside the LazyColumn.
    val headerCount =
        1 + (if (conversationMode == ChatConversationMode.AiAssistant && aiPrompts.isNotEmpty()) 1 else 0)
    // Set once the first non-empty projection has been positioned — gates
    // the load-older trigger so it can't fire while the list still sits at
    // the top pre-scroll.
    // A saved position belongs to the view model whose rows it indexed. After the process was stopped, the new one's
    // rows open at their newest message instead of at that unrelated saved row index.
    var initialScrollDone by rememberSaveable(key = timelineSession?.let { "chatTimelinePositioned-$it" }) {
        mutableStateOf(false)
    }
    // The first non-empty timeline is measured at its newest message in this same frame, so opening a thread never
    // flashes its oldest loaded rows or lays them out twice. The effect below then marks the initial scroll done.
    if (!initialScrollDone && rows.isNotEmpty() && scrollToRowId == null) {
        SideEffect { listState.requestScrollToItem(headerCount + rows.lastIndex) }
    }
    LaunchedEffect(rows.size, rows.lastOrNull()?.rowId, oldestMessageId) {
        if (rows.isEmpty()) return@LaunchedEffect
        val lastIndex = headerCount + rows.lastIndex
        val previousIndex = rows.indexOfLast { it.rowId == previousNewestId }
        val appended = if (previousIndex >= 0) rows.drop(previousIndex + 1).count { it.messageId != null } else 0
        val oldTailKeys = previousTailKeys
        val addedRows = rows.size - previousRowCount
        previousRowCount = rows.size
        previousTailKeys = rows.takeLast(NEAR_BOTTOM_ROW_SLACK + 1).map { it.rowId }.toSet()
        previousNewestId = rows.lastOrNull { it.messageId != null }?.rowId
        if (!initialScrollDone) {
            // Open at the latest message. A Chat Search deep-link owns the
            // first scroll instead (the effect below lands on the match).
            if (scrollToRowId == null) listState.scrollToItem(lastIndex)
            newMessageCount = 0
            initialScrollDone = true
            return@LaunchedEffect
        }
        // A day divider can keep the same key when older bubbles are inserted below it. Restore the
        // visible bubble explicitly so that keeping that divider at the top cannot jump a whole page.
        prependAnchor?.takeIf { it.oldestMessageId != oldestMessageId }?.let { anchor ->
            prependAnchor = null
            val anchorIndex = rows.indexOfFirst { it.rowId == anchor.rowId }
            if (anchorIndex >= 0) {
                listState.scrollToItem(anchorIndex + headerCount, anchor.scrollOffset)
                return@LaunchedEffect
            }
        }
        // Follow appended rows (own sends, incoming messages) only when the
        // user is already reading near the bottom — never yank them out of
        // scrolled-back history. Prepends keep their anchor via the rows'
        // stable keys, so they fail this check and preserve position.
        val layoutInfo = listState.layoutInfo
        val lastVisible = layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: return@LaunchedEffect
        // A recovered batch can grow the measured list before this effect runs, including before a pending bubble.
        // Visible keys from the previous tail retain the reader's position relative to the old bottom.
        val wasNearBottom = layoutInfo.visibleItemsInfo.any { it.key in oldTailKeys }
        if (wasNearBottom || lastVisible >= layoutInfo.totalItemsCount - 1 - NEAR_BOTTOM_ROW_SLACK) {
            newMessageCount = 0
            if (addedRows > NEAR_BOTTOM_ROW_SLACK) {
                listState.scrollToItem(lastIndex)
            } else {
                listState.animateScrollToItem(lastIndex)
            }
        } else {
            newMessageCount += appended
        }
    }
    val rowsByKey = remember(rows) { rows.associateBy { it.rowId } }
    LaunchedEffect(listState, rowsByKey) {
        snapshotFlow { listState.layoutInfo.visibleItemsInfo.map { it.key } to !listState.canScrollForward }
            .collect { (visibleKeys, atBottom) ->
                // Cards and the server's lines are messages too: a chat that ends in one is read once it's on screen.
                val visibleMessages =
                    visibleKeys.mapNotNull { key -> rowsByKey[key]?.messageId?.takeUnless { it.startsWith("client_") } }
                if (initialScrollDone) onViewport(visibleMessages.firstOrNull(), atBottom)
                // A person thread can interleave several rooms. Report every visible room's messages so
                // reading its newest bubble cannot acknowledge a different room's unseen history.
                visibleMessages.forEach(onVisibleMessage)
            }
    }
    LaunchedEffect(listState) {
        snapshotFlow { !listState.canScrollForward }.collect { atBottom ->
            if (atBottom) newMessageCount = 0
        }
    }
    // The keyboard shortens the list from the bottom. A reader who was at the
    // newest message stays there instead of losing it behind the composer, so
    // the follow check above still sees them at the bottom on the next send.
    LaunchedEffect(listState) {
        var lastHeight = 0
        var wasAtBottom = true
        snapshotFlow { listState.layoutInfo.viewportSize.height to !listState.canScrollForward }
            .collect { (height, atBottom) ->
                if (height < lastHeight && wasAtBottom && initialScrollDone) {
                    listState.scrollToItem((listState.layoutInfo.totalItemsCount - 1).coerceAtLeast(0))
                } else {
                    wasAtBottom = atBottom
                }
                lastHeight = height
            }
    }
    // A card arrives as its one line and grows once it's read, and can gain a button or its stars later. A reader at the
    // newest message stays there, and sees all of it.
    LaunchedEffect(listState) {
        var sizes = emptyMap<Any, Int>()
        var wasAtBottom = false
        snapshotFlow { listState.cardSizes() to !listState.canScrollForward }
            .collect { (now, atBottom) ->
                val grew = now.any { (key, size) -> size > (sizes[key] ?: size) }
                if (grew && wasAtBottom && !atBottom) {
                    listState.scrollToItem((listState.layoutInfo.totalItemsCount - 1).coerceAtLeast(0))
                } else {
                    wasAtBottom = atBottom
                }
                sizes = now
            }
    }
    // Backwards pagination: fetch an older page only when the FIRST item
    // actually becomes visible after the initial scroll-to-bottom. The old
    // composition-scoped trigger fired on first paint and chain-fired on
    // every prepend, auto-fetching the entire history on open.
    val shouldLoadOlder by remember {
        derivedStateOf { initialScrollDone && listState.firstVisibleItemIndex <= 1 }
    }
    val loadOlderAnchored: () -> Unit = {
        val visibleMessages = listState.layoutInfo.visibleItemsInfo.filter { rowsByKey[it.key]?.messageId != null }
        // The oldest bubble can lose its sender heading when its preceding bubble arrives. Anchor a
        // following visible message, whose contents keep the same height, whenever one is available.
        val firstMessage = visibleMessages.firstOrNull { it.key != oldestMessageId } ?: visibleMessages.firstOrNull()
        prependAnchor =
            firstMessage?.let { message ->
                oldestMessageId?.let { ChatPrependAnchor(message.key.toString(), -message.offset, it) }
            }
        onLoadOlder()
    }
    LaunchedEffect(shouldLoadOlder, oldestMessageId) {
        if (shouldLoadOlder) {
            // A gesture can reach the top while the prior cursor is still in flight. Reconsider after
            // its page changes, but let the prepend anchor settle before deciding whether to fetch again.
            withFrameNanos { }
            if (initialScrollDone && listState.firstVisibleItemIndex <= 1 && !olderPageFailed) loadOlderAnchored()
        }
    }
    // Chat Search deep-link: animate to the matched row once it lands in
    // the list, then clear the target. The [headerCount] offset skips the
    // leading pagination spacer (and any pinned welcome card). Compose
    // honors the system "remove animations" setting, so this is instant
    // under reduced motion.
    LaunchedEffect(scrollToRowId, rows) {
        val target = scrollToRowId ?: return@LaunchedEffect
        val index = rows.indexOfFirst { it.rowId == target }
        if (index >= 0) {
            listState.animateScrollToItem(index + headerCount)
            onScrollConsumed()
        }
    }
    Box(modifier = Modifier.fillMaxSize()) {
        LazyColumn(
            state = listState,
            modifier = Modifier.fillMaxSize().testTag("chatConversationContent"),
            contentPadding = PaddingValues(horizontal = Spacing.s3, vertical = Spacing.s3),
        ) {
            item(key = "chat_pagination_top_spacer") {
                if (olderPageFailed) {
                    TextButton(onClick = loadOlderAnchored, modifier = Modifier.fillMaxWidth()) {
                        Text("Couldn't load earlier messages. Retry")
                    }
                } else {
                    Spacer(modifier = Modifier.size(1.dp))
                }
            }
            // A15.5's "Auto-welcome · free" card is omitted: no persona
            // welcome-message exists on the wire, and the design's copy is
            // fixture identity.
            // A15.3: the `.ai-welcome` capability card doubles as the AI
            // thread's pinned system message at the top of the timeline.
            if (conversationMode == ChatConversationMode.AiAssistant && aiPrompts.isNotEmpty()) {
                item(key = "ai_welcome_card") {
                    AiWelcomeCard(
                        prompts = aiPrompts,
                        onCapabilityTap = onCapabilityTap,
                        modifier = Modifier.padding(bottom = Spacing.s3),
                    )
                }
            }
            items(items = rows, key = { it.rowId }, contentType = { it.javaClass }) { row ->
                when (row) {
                    is ChatTimelineRow.DayDivider -> DayDividerRow(label = row.divider.label)
                    is ChatTimelineRow.TopicDivider -> TopicDividerRow(label = row.label)
                    is ChatTimelineRow.BroadcastReference -> BroadcastReferenceCard(reference = row.reference)
                    is ChatTimelineRow.SystemNote -> SystemNoteRow(text = row.text)
                    is ChatTimelineRow.MoneyCard ->
                        ChatMoneyCardRow(row.model, moneyCardActions, footer = reviewPrompt.footerFor(row.model.card.invoiceId))
                    is ChatTimelineRow.QuoteCard ->
                        ChatQuoteCardRow(row.card, quoteCardActions, footer = reviewPrompt.footerFor(row.card.id))
                    is ChatTimelineRow.Bubble ->
                        BubbleRow(
                            content = row.content,
                            incomingInitials = row.content.senderName?.initials() ?: incomingInitials,
                            onLockedAction = onLockedAction,
                            onLongPress = { onBubbleLongPress(row.content) },
                            isSelected = selectedMessageIds.contains(row.content.id),
                            onTap = { onBubbleTap(row.content) },
                            onUseAIDraft = onUseAIDraft,
                            aiReplyActions = aiReplyActions,
                            onOpenGig = onOpenGig,
                            onOpenListing = onOpenListing,
                            onOpenLocation = onOpenLocation,
                            onRetry = {
                                if (row.content.id.startsWith("client_")) onRetry(row.content.id)
                            },
                            onReact = { reaction -> onReact(row.content.id, reaction) },
                            linkPreviews = linkPreviews,
                            onResolveLink = onResolveLink,
                            onOpenUrl = onOpenUrl,
                            onOpenPhotos = onOpenPhotos.takeIf { selectedMessageIds.isEmpty() },
                            onOpenAttachment = onOpenAttachment.takeIf { selectedMessageIds.isEmpty() },
                            // While messages are being picked, a tap picks the message instead.
                            onOpenSender =
                                row.content.senderUserId
                                    ?.takeIf { selectedMessageIds.isEmpty() }
                                    ?.let { userId -> onOpenSender?.let { open -> { open(userId) } } },
                        )
                }
            }
        }
        if (newMessageCount > 0 || showLatestMessages) {
            TextButton(
                onClick = {
                    newMessageCount = 0
                    if (showLatestMessages) {
                        onLatestMessages()
                    } else {
                        scope.launch { listState.animateScrollToItem((listState.layoutInfo.totalItemsCount - 1).coerceAtLeast(0)) }
                    }
                },
                modifier =
                    Modifier.align(Alignment.BottomCenter).padding(bottom = Spacing.s2)
                        .clip(RoundedCornerShape(Radii.pill)).background(PantopusColors.appSurface)
                        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                        .testTag("chatNewMessages"),
            ) {
                Text(
                    if (showLatestMessages) {
                        "Latest messages ↓"
                    } else if (newMessageCount == 1) {
                        "1 new message ↓"
                    } else {
                        "$newMessageCount new messages ↓"
                    },
                    color = PantopusColors.appText,
                )
            }
        }
    }
}

@Composable
private fun BroadcastReferenceCard(reference: ChatBroadcastReference) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(vertical = 6.dp)
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.business.copy(alpha = 0.18f), RoundedCornerShape(Radii.xl))
                .padding(Spacing.s3)
                .testTag("chatBroadcastReference_${reference.id}"),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            modifier =
                Modifier
                    .size(30.dp)
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.businessBg),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.RadioTower,
                contentDescription = null,
                size = 15.dp,
                strokeWidth = 2.5f,
                tint = PantopusColors.business,
            )
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            Text(
                text = "BROADCAST REFERENCED",
                fontSize = 10.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.business,
                maxLines = 1,
            )
            Text(
                text = reference.title,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = reference.subtitle,
                fontSize = 11.5.sp,
                color = PantopusColors.appTextSecondary,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = reference.metric,
                fontSize = 10.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appTextStrong,
                maxLines = 1,
            )
        }
    }
}

/** A server line in the room (board A4 "sysmsg"): centered, small, on a sunken pill. */
@Composable
private fun SystemNoteRow(text: String) {
    Box(modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp), contentAlignment = Alignment.Center) {
        Text(
            text = text,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            color = PantopusColors.appTextSecondary,
            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(PantopusColors.appSurfaceSunken)
                    .padding(horizontal = Spacing.s3, vertical = 5.dp),
        )
    }
}

@Composable
private fun DayDividerRow(label: String) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(modifier = Modifier.weight(1f).height(1.dp).background(PantopusColors.appBorder))
        Text(
            text = label.uppercase(),
            fontSize = 10.5.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.6.sp,
            color = PantopusColors.appTextMuted,
        )
        Box(modifier = Modifier.weight(1f).height(1.dp).background(PantopusColors.appBorder))
    }
}

/**
 * Topic-change marker on the unfiltered person thread — same geometry as
 * [DayDividerRow] but primary-tinted so it reads as a topic, not a date.
 */
@Composable
private fun TopicDividerRow(label: String) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(modifier = Modifier.weight(1f).height(1.dp).background(PantopusColors.appBorder))
        Text(
            text = label,
            fontSize = 10.5.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.6.sp,
            color = PantopusColors.primary600,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Box(modifier = Modifier.weight(1f).height(1.dp).background(PantopusColors.appBorder))
    }
}

@Composable
@OptIn(ExperimentalFoundationApi::class)
private fun BubbleRow(
    content: ChatBubbleContent,
    incomingInitials: String? = null,
    onLockedAction: () -> Unit,
    onLongPress: () -> Unit,
    isSelected: Boolean = false,
    onTap: () -> Unit = {},
    onUseAIDraft: (ChatAIDraftCard) -> Unit,
    aiReplyActions: ChatAIReplyActions = ChatAIReplyActions(),
    onOpenGig: (String) -> Unit,
    onOpenListing: (String) -> Unit,
    onOpenLocation: (Double, Double) -> Unit,
    onRetry: () -> Unit,
    onReact: (String) -> Unit = {},
    linkPreviews: Map<String, LinkPreview?> = emptyMap(),
    onResolveLink: (String) -> Unit = {},
    onOpenUrl: (String) -> Unit = {},
    // Null while selecting messages, so a tap selects instead of opening.
    onOpenPhotos: ((List<String>, Int) -> Unit)? = null,
    onOpenAttachment: ((ChatBubbleBody.Attachment) -> Unit)? = null,
    // A room's sender's profile, from their name and photo; null while selecting and in one-to-one threads.
    onOpenSender: (() -> Unit)? = null,
) {
    val isOut = content.side == ChatMessageSide.Outgoing
    // A15.2 link bubbles: first http(s) URL in a plain text body drives
    // the preview card under the bubble (AI drafts / rich cards excluded).
    val firstLinkUrl =
        when (val body = content.body) {
            is ChatBubbleBody.Text -> firstHttpUrl(body.text)
            is ChatBubbleBody.TextWithImages -> firstHttpUrl(body.text)
            else -> null
        }
    LaunchedEffect(firstLinkUrl) { firstLinkUrl?.let(onResolveLink) }
    // Incoming bubbles are white with a hairline border; outgoing are
    // solid blue. The design caps a bubble at 78% of the row width —
    // derive it from the screen minus the list's horizontal padding
    // (12dp each side).
    val bubbleColor = if (isOut) PantopusColors.primary600 else PantopusColors.appSurface
    val textColor = if (isOut) PantopusColors.appTextInverse else PantopusColors.appText
    val bubbleMaxWidth = ((LocalConfiguration.current.screenWidthDp - 24) * 0.78f).dp
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .then(if (isSelected) Modifier.background(PantopusColors.primary50) else Modifier)
                .combinedClickable(onClick = onTap, onLongClick = onLongPress)
                .padding(top = if (content.isContinuation) 2.dp else Spacing.s1, bottom = if (content.stamp == null) 3.dp else 0.dp),
        verticalAlignment = Alignment.Bottom,
        horizontalArrangement = if (isOut) Arrangement.End else Arrangement.Start,
    ) {
        if (isOut) {
            if (isSelected) {
                // Selection-mode checkmark in the slot the outgoing layout
                // already reserves on the leading edge.
                Box(modifier = Modifier.size(44.dp), contentAlignment = Alignment.Center) {
                    PantopusIconImage(
                        icon = PantopusIcon.CheckCircle,
                        contentDescription = "Selected",
                        size = 18.dp,
                        strokeWidth = 2.4f,
                        tint = PantopusColors.primary600,
                    )
                }
            } else {
                Spacer(modifier = Modifier.size(44.dp))
            }
        } else if (incomingInitials != null && !content.body.isRichCard) {
            MiniAvatar(
                initials = incomingInitials,
                hidden = content.isContinuation,
                imageUrl = content.senderAvatarUrl,
                modifier =
                    if (onOpenSender != null && !content.isContinuation) {
                        Modifier
                            .clickable(onClickLabel = "Open profile", role = Role.Button, onClick = onOpenSender)
                            .semantics { contentDescription = "Open ${content.senderName ?: "the sender"}'s profile" }
                            .testTag("chatSenderAvatar_${content.id}")
                            .momentsRing(content.senderUserId, stroke = 1.5.dp, gap = 1.5.dp)
                    } else {
                        Modifier
                    },
            )
            Spacer(modifier = Modifier.size(6.dp))
        }
        Column(horizontalAlignment = if (isOut) Alignment.End else Alignment.Start) {
            if (!isOut && !content.isContinuation) {
                content.senderName?.let { name ->
                    Text(
                        text = name,
                        fontSize = 12.sp,
                        color = PantopusColors.appTextSecondary,
                        modifier =
                            onOpenSender?.let { open ->
                                Modifier
                                    .clickable(onClickLabel = "Open profile", role = Role.Button, onClick = open)
                                    .testTag("chatSenderName_${content.id}")
                            } ?: Modifier,
                    )
                }
            }
            content.momentQuote?.let { quote -> MomentReplyQuote(quote = quote, outgoing = isOut) }
            val canViewAttachments = content.lockedTier == null || isOut
            if (content.body !is ChatBubbleBody.Text && content.replyPreview != null && canViewAttachments) {
                BubbleContainer(
                    isOut = isOut,
                    hasTail = false,
                    isContinuation = content.isContinuation,
                    bubbleColor = bubbleColor,
                    contentId = content.id,
                ) {
                    Column(modifier = Modifier.widthIn(max = bubbleMaxWidth)) {
                        ReplyPreview(preview = content.replyPreview, isOut = isOut)
                    }
                }
            }
            // Reactions float as pills overlapping the bubble's bottom
            // corner (design `.reaction { bottom: -10; left/right: 8 }`).
            Box {
                val hasInlineAttachments =
                    content.attachments.any {
                        !it.mimeType.orEmpty().startsWith("image/") || it.liveVideoFileId != null
                    }
                if (hasInlineAttachments && canViewAttachments) {
                    BubbleContainer(
                        isOut = isOut,
                        hasTail = content.hasTail,
                        isContinuation = content.isContinuation,
                        bubbleColor = bubbleColor,
                        lockedTier = null,
                        onLockedAction = onLockedAction,
                        contentId = content.id,
                    ) {
                        ChatAttachmentRows(content, isOut, textColor, onOpenAttachment, onOpenPhotos, onOpenUrl)
                    }
                } else {
                    when (val body = content.body) {
                        is ChatBubbleBody.Text ->
                            if (isEmojiOnly(body.text) && content.replyPreview == null) {
                                // Emoji-only messages render large with no bubble (RN).
                                Text(
                                    text = body.text,
                                    fontSize = 48.sp,
                                    lineHeight = 56.sp,
                                    color = textColor,
                                )
                            } else {
                                BubbleContainer(
                                    isOut = isOut,
                                    hasTail = content.hasTail,
                                    isContinuation = content.isContinuation,
                                    bubbleColor = bubbleColor,
                                    lockedTier = content.lockedTier?.takeIf { !isOut },
                                    onLockedAction = onLockedAction,
                                    contentId = content.id,
                                ) {
                                    Column(modifier = Modifier.widthIn(max = bubbleMaxWidth)) {
                                        ReplyPreview(preview = content.replyPreview, isOut = isOut)
                                        LinkifiedBubbleText(
                                            text = body.text,
                                            isOut = isOut,
                                            textColor = textColor,
                                            onOpenUrl = onOpenUrl,
                                        )
                                    }
                                }
                            }
                        is ChatBubbleBody.TextWithImages ->
                            BubbleContainer(
                                isOut = isOut,
                                hasTail = content.hasTail,
                                isContinuation = content.isContinuation,
                                bubbleColor = bubbleColor,
                                lockedTier = content.lockedTier?.takeIf { !isOut },
                                onLockedAction = onLockedAction,
                                contentId = content.id,
                            ) {
                                Column(
                                    modifier = Modifier.widthIn(max = bubbleMaxWidth),
                                    verticalArrangement = Arrangement.spacedBy(Spacing.s2),
                                ) {
                                    if (body.text.isNotBlank()) {
                                        LinkifiedBubbleText(
                                            text = body.text,
                                            isOut = isOut,
                                            textColor = textColor,
                                            onOpenUrl = onOpenUrl,
                                        )
                                    }
                                    if (body.imageUrls.isNotEmpty()) {
                                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                            body.imageUrls.take(3).forEach { url ->
                                                AsyncImage(
                                                    model = inlinePhotoRequest(url),
                                                    contentDescription = "AI prompt image",
                                                    contentScale = ContentScale.Crop,
                                                    modifier =
                                                        Modifier
                                                            .size(72.dp)
                                                            .clip(RoundedCornerShape(Radii.md)),
                                                )
                                            }
                                        }
                                    }
                                    // Documents sent to the assistant: a chip each, as a file in a chat shows.
                                    body.files.forEach { file -> SentFileChip(file = file, isOut = isOut, textColor = textColor) }
                                }
                            }
                        is ChatBubbleBody.Image -> {
                            val photos = listOfNotNull(body.url) + body.moreUrls
                            val lockedTier = content.lockedTier?.takeIf { !isOut }
                            Column(
                                horizontalAlignment = if (isOut) Alignment.End else Alignment.Start,
                                verticalArrangement = Arrangement.spacedBy(2.dp),
                            ) {
                                PhotoBubble(
                                    url = body.url,
                                    local = body.local.firstOrNull(),
                                    isOut = isOut,
                                    hasTail = content.hasTail && body.caption == null,
                                    isContinuation = content.isContinuation,
                                    lockedTier = lockedTier,
                                    onLockedAction = onLockedAction,
                                    contentId = content.id,
                                    moreCount = maxOf(body.moreUrls.size, body.local.size - 1),
                                    onOpen =
                                        onOpenPhotos
                                            ?.takeIf { photos.isNotEmpty() && lockedTier == null }
                                            ?.let { open -> { open(photos, 0) } },
                                    onLongPress = onLongPress,
                                )
                                if (body.caption != null && lockedTier == null) {
                                    BubbleContainer(
                                        isOut = isOut,
                                        hasTail = content.hasTail,
                                        isContinuation = true,
                                        bubbleColor = bubbleColor,
                                        contentId = content.id,
                                    ) {
                                        Column(modifier = Modifier.widthIn(max = bubbleMaxWidth)) {
                                            LinkifiedBubbleText(
                                                text = body.caption,
                                                isOut = isOut,
                                                textColor = textColor,
                                                onOpenUrl = onOpenUrl,
                                            )
                                        }
                                    }
                                }
                            }
                        }
                        is ChatBubbleBody.Attachment ->
                            BubbleContainer(
                                isOut = isOut,
                                hasTail = content.hasTail,
                                isContinuation = content.isContinuation,
                                bubbleColor = bubbleColor,
                                lockedTier = content.lockedTier?.takeIf { !isOut },
                                onLockedAction = onLockedAction,
                                contentId = content.id,
                            ) {
                                val openFile = onOpenAttachment?.takeIf { body.fileUrl != null }
                                Column(
                                    modifier = Modifier.widthIn(max = bubbleMaxWidth),
                                    verticalArrangement = Arrangement.spacedBy(Spacing.s1),
                                ) {
                                    Row(
                                        modifier =
                                            if (openFile != null) {
                                                Modifier
                                                    .combinedClickable(
                                                        onClickLabel = "Open ${body.filename}",
                                                        onClick = { openFile(body) },
                                                        onLongClick = onLongPress,
                                                    ).testTag("chatAttachmentOpen")
                                            } else {
                                                Modifier
                                            },
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                                    ) {
                                        PantopusIconImage(
                                            icon = PantopusIcon.File,
                                            contentDescription = null,
                                            size = 18.dp,
                                            tint = if (isOut) PantopusColors.appTextInverse else PantopusColors.primary600,
                                        )
                                        Column {
                                            Text(
                                                text = body.filename,
                                                fontSize = 13.sp,
                                                fontWeight = FontWeight.SemiBold,
                                                color = textColor,
                                            )
                                            body.sizeLabel?.let { size ->
                                                Text(
                                                    text = size,
                                                    fontSize = 11.sp,
                                                    color = textColor.copy(alpha = 0.75f),
                                                )
                                            }
                                        }
                                    }
                                    body.caption?.let { caption ->
                                        LinkifiedBubbleText(
                                            text = caption,
                                            isOut = isOut,
                                            textColor = textColor,
                                            onOpenUrl = onOpenUrl,
                                        )
                                    }
                                }
                            }
                        is ChatBubbleBody.SystemLink -> SystemLinkPill(body)
                        is ChatBubbleBody.LocationCard ->
                            ChatLocationCardView(
                                card = body.card,
                                isOutgoing = isOut,
                                onOpen = { onOpenLocation(body.card.latitude, body.card.longitude) },
                            )
                        is ChatBubbleBody.GigOfferCard ->
                            ChatGigOfferCardView(
                                card = body.card,
                                isOutgoing = isOut,
                                onOpen = { body.card.gigId.takeIf { it.isNotBlank() }?.let(onOpenGig) },
                            )
                        is ChatBubbleBody.ListingOfferCard ->
                            ChatListingOfferCardView(
                                card = body.card,
                                isOutgoing = isOut,
                                onOpen = { body.card.listingId.takeIf { it.isNotBlank() }?.let(onOpenListing) },
                            )
                        is ChatBubbleBody.AiReply ->
                            AiReplyBubble(body = body, hasTail = content.hasTail, onUseDraft = onUseAIDraft, actions = aiReplyActions)
                    }
                }
                if (content.reactions.isNotEmpty()) {
                    // Tapping a pill toggles the reaction (iOS parity).
                    ReactionRow(
                        reactions = content.reactions,
                        onReact = onReact,
                        modifier =
                            Modifier
                                .align(if (isOut) Alignment.BottomStart else Alignment.BottomEnd)
                                .offset(x = if (isOut) Spacing.s2 else -Spacing.s2, y = 10.dp),
                    )
                }
            }
            if (content.reactions.isNotEmpty()) {
                // Clearance for the reaction pill overhanging the bubble so
                // it doesn't collide with the stamp or the next row.
                Spacer(modifier = Modifier.height(10.dp))
            }
            // A15.2 `.link-bubble`: preview card for the first URL, in the
            // same column as the bubble. Renders only once metadata has
            // resolved — no skeleton, and nothing at all on failure.
            firstLinkUrl?.let { url ->
                linkPreviews[url]?.let { preview ->
                    LinkPreviewCard(
                        preview = preview,
                        maxWidth = bubbleMaxWidth,
                        onOpen = { onOpenUrl(preview.url) },
                    )
                }
            }
            if (content.sentSupportTier != null && isOut) {
                PaidSupportFooter(tier = content.sentSupportTier, contentId = content.id)
            }
            if (content.stamp != null) {
                StampRow(content = content, onRetry = onRetry)
            }
        }
        if (!isOut) {
            Spacer(modifier = Modifier.size(44.dp))
        }
    }
}

@Composable
private fun ReplyPreview(
    preview: ChatReplyPreview?,
    isOut: Boolean,
) {
    if (preview == null) return
    Row(
        modifier = Modifier.padding(bottom = 5.dp),
        horizontalArrangement = Arrangement.spacedBy(7.dp),
    ) {
        Box(
            modifier =
                Modifier
                    .widthIn(min = 3.dp, max = 3.dp)
                    .height(34.dp)
                    .clip(RoundedCornerShape(Radii.xs))
                    .background(if (isOut) PantopusColors.appTextInverse.copy(alpha = 0.45f) else PantopusColors.primary600),
        )
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = preview.senderName,
                fontSize = 10.5.sp,
                fontWeight = FontWeight.Bold,
                color = if (isOut) PantopusColors.appTextInverse.copy(alpha = 0.9f) else PantopusColors.primary600,
                maxLines = 1,
            )
            Text(
                text = preview.text,
                fontSize = 11.sp,
                color = if (isOut) PantopusColors.appTextInverse.copy(alpha = 0.72f) else PantopusColors.appTextSecondary,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/**
 * Detect web links and discard surrounding punctuation, including schemeless domains.
 */
private fun chatLinks(text: String): List<Triple<Int, String, String>> {
    val links = mutableListOf<Triple<Int, String, String>>()
    val matcher = Patterns.WEB_URL.matcher(text)
    while (matcher.find()) {
        var raw = matcher.group().trimEnd('.', ',', ';', ':', '!', '?')
        for ((open, close) in listOf('(' to ')', '[' to ']', '{' to '}')) {
            while (raw.endsWith(close) && raw.count { it == close } > raw.count { it == open }) raw = raw.dropLast(1)
        }
        val http = raw.startsWith("http://", true) || raw.startsWith("https://", true)
        if (raw.isNotBlank() && (http || !raw.contains("://"))) links += Triple(matcher.start(), raw, if (http) raw else "https://$raw")
    }
    return links
}

private fun firstHttpUrl(text: String): String? = chatLinks(text).firstOrNull()?.third

/**
 * Bubble body text with http(s) URLs rendered as tappable, underlined
 * links (A15.2). Link tint stays readable per side: inverse-on-blue for
 * outgoing, primary for incoming.
 */
@Composable
private fun LinkifiedBubbleText(
    text: String,
    isOut: Boolean,
    textColor: Color,
    onOpenUrl: (String) -> Unit,
) {
    val linkColor = if (isOut) PantopusColors.appTextInverse else PantopusColors.primary600
    val annotated =
        remember(text, isOut) {
            buildAnnotatedString {
                var cursor = 0
                for ((start, match, url) in chatLinks(text)) {
                    append(text.substring(cursor, start))
                    withLink(
                        LinkAnnotation.Url(
                            url = url,
                            styles =
                                TextLinkStyles(
                                    style =
                                        SpanStyle(
                                            color = linkColor,
                                            textDecoration = TextDecoration.Underline,
                                        ),
                                ),
                            linkInteractionListener = { onOpenUrl(url) },
                        ),
                    ) { append(match) }
                    cursor = start + match.length
                }
                append(text.substring(cursor))
            }
        }
    Text(
        text = annotated,
        fontSize = 13.5.sp,
        lineHeight = 18.sp,
        color = textColor,
    )
}

/**
 * A15.2 `.link-bubble` preview card under a text bubble: site overline,
 * title, description. Text only: the page's own image would load from a
 * host the sender picked, showing it the recipient's IP address. Tapping
 * opens the URL.
 */
@Composable
private fun LinkPreviewCard(
    preview: LinkPreview,
    maxWidth: Dp,
    onOpen: () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .padding(top = Spacing.s1)
                .widthIn(max = maxWidth)
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .clickable(onClick = onOpen)
                .testTag("chatLinkPreview_${preview.url.hashCode()}")
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(
            text = preview.site.uppercase(),
            fontSize = 9.5.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.5.sp,
            color = PantopusColors.appTextMuted,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        preview.title?.let { title ->
            Text(
                text = title,
                fontSize = 12.5.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        preview.description?.let { description ->
            Text(
                text = description,
                fontSize = 11.sp,
                color = PantopusColors.appTextSecondary,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/**
 * True when [raw] is 1–N emoji and nothing else — those render large
 * with no bubble (RN / iOS parity). Mirrors the iOS `isEmojiOnly`:
 * non-empty, <= 30 chars, every code point an emoji (allowing variation
 * selectors, ZWJ, and skin-tone modifiers as connective glue).
 */
private fun isEmojiOnly(raw: String): Boolean {
    val trimmed = raw.trim()
    if (trimmed.isEmpty() || trimmed.length > 30) return false
    var sawEmoji = false
    var index = 0
    while (index < trimmed.length) {
        val cp = trimmed.codePointAt(index)
        index += Character.charCount(cp)
        when {
            isEmojiCodePoint(cp) -> sawEmoji = true
            // Glue that may appear between emoji: VS16, ZWJ, skin tones.
            cp == 0xFE0F || cp == 0x200D || cp in 0x1F3FB..0x1F3FF -> Unit
            else -> return false
        }
    }
    return sawEmoji
}

private fun isEmojiCodePoint(cp: Int): Boolean =
    cp in 0x1F300..0x1FAFF || // symbols & pictographs, supplemental, extended-A
        cp in 0x1F1E6..0x1F1FF || // regional indicators (flags)
        cp in 0x2600..0x27BF || // misc symbols + dingbats
        cp in 0x2300..0x23FF || // misc technical (⌚ ⏰ …)
        cp == 0x2B50 || cp == 0x2B55 || // ⭐ ⭕
        cp in 0x2190..0x21FF // arrows used as emoji

@Composable
private fun BubbleContainer(
    isOut: Boolean,
    hasTail: Boolean,
    bubbleColor: Color,
    isContinuation: Boolean = false,
    lockedTier: String? = null,
    onLockedAction: () -> Unit = {},
    contentId: String = "",
    inner: @Composable () -> Unit,
) {
    // Design: 18dp radius, 6dp tail corner, and a tightened 6dp top corner
    // on the sender's side for continuation bubbles (`.bubble.cont`).
    val shape =
        RoundedCornerShape(
            topStart = if (!isOut && isContinuation) Radii.sm else 18.dp,
            topEnd = if (isOut && isContinuation) Radii.sm else 18.dp,
            bottomEnd = if (isOut && hasTail) Radii.sm else 18.dp,
            bottomStart = if (!isOut && hasTail) Radii.sm else 18.dp,
        )
    Box(
        modifier =
            Modifier
                // Design shadow-sm (0 1 3 @4%) — a hair of elevation, clip
                // disabled so the reaction pill can overhang.
                .shadow(elevation = 1.dp, shape = shape, clip = false)
                .clip(shape)
                .background(bubbleColor)
                .then(
                    if (!isOut) Modifier.border(1.dp, PantopusColors.appBorder, shape) else Modifier,
                ),
    ) {
        Box(modifier = Modifier.padding(start = Spacing.s3, end = Spacing.s3, top = Spacing.s2, bottom = 9.dp)) {
            inner()
        }
        if (lockedTier != null) {
            LockedPaywallOverlay(
                tier = lockedTier,
                contentId = contentId,
                onLockedAction = onLockedAction,
                modifier = Modifier.fillMaxSize(),
            )
        }
    }
}

@Composable
private fun ComposerContextBanner(
    reply: ChatReplyPreview?,
    editing: Boolean,
    onCancel: () -> Unit,
) {
    if (reply == null && !editing) return
    // RN reply/edit bars: tinted bar with a 3dp accent stripe.
    val accent = if (editing) PantopusColors.success else PantopusColors.primary600
    val barBackground = if (editing) PantopusColors.successBg else PantopusColors.primary50
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .height(50.dp)
                .keepsKeyboard()
                .background(barBackground)
                .padding(start = Spacing.s3, end = Spacing.s1)
                .testTag("chatComposerContext"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Box(
            modifier =
                Modifier
                    .width(3.dp)
                    .height(32.dp)
                    .clip(RoundedCornerShape(2.dp))
                    .background(accent),
        )
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                text = if (editing) "Editing message" else "Replying to ${reply?.senderName.orEmpty()}",
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = accent,
                maxLines = 1,
            )
            Text(
                text = if (editing) "Make your changes, then send." else reply?.text.orEmpty(),
                fontSize = 13.sp,
                color = PantopusColors.appTextSecondary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Box(
            modifier = Modifier.size(44.dp).clip(CircleShape).clickable(onClick = onCancel),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.X,
                contentDescription = "Cancel message action",
                size = 14.dp,
                tint = PantopusColors.appTextSecondary,
            )
        }
    }
    Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
}

@Composable
private fun TopicStrip(
    topics: List<ChatConversationTopic>,
    selectedTopicId: String?,
    onSelect: (String?) -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .background(PantopusColors.appSurface)
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                .testTag("chatTopicStrip"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        TopicChip(title = "All", icon = PantopusIcon.MessageCircle, selected = selectedTopicId == null) {
            onSelect(null)
        }
        topics.forEach { topic ->
            TopicChip(
                title = topic.title,
                icon = topicIcon(topic.topicType),
                selected = selectedTopicId == topic.id,
            ) {
                onSelect(topic.id)
            }
        }
    }
    Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
}

@Composable
private fun TopicChip(
    title: String,
    icon: PantopusIcon,
    selected: Boolean,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .height(30.dp)
                .clip(RoundedCornerShape(Radii.pill))
                .background(if (selected) PantopusColors.primary50 else PantopusColors.appSurfaceSunken)
                // RN: only the active chip carries a border (primary200).
                .then(
                    if (selected) {
                        Modifier.border(1.dp, PantopusColors.primary200, RoundedCornerShape(Radii.pill))
                    } else {
                        Modifier
                    },
                )
                .clickable(onClick = onClick)
                .padding(horizontal = Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        val color = if (selected) PantopusColors.primary600 else PantopusColors.appTextSecondary
        PantopusIconImage(icon = icon, contentDescription = null, size = Radii.lg, strokeWidth = 2.4f, tint = color)
        Text(
            text = title,
            fontSize = 12.sp,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
            color = color,
            maxLines = 1,
        )
    }
}

private fun topicIcon(type: String): PantopusIcon =
    when (type) {
        "task" -> PantopusIcon.Briefcase
        "listing" -> PantopusIcon.Tag
        "home" -> PantopusIcon.Home
        "business" -> PantopusIcon.Building2
        else -> PantopusIcon.MessageCircle
    }

/** Raw text for the clipboard — `null` hides the Copy action for non-text bodies. */
private val ChatBubbleBody.copyableText: String?
    get() =
        when (this) {
            is ChatBubbleBody.Text -> text.takeIf { it.isNotBlank() }
            is ChatBubbleBody.TextWithImages -> text.takeIf { it.isNotBlank() }
            is ChatBubbleBody.AiReply -> text.takeIf { it.isNotBlank() }
            else -> null
        }

@Composable
private fun MessageActionSheet(
    content: ChatBubbleContent,
    canManageMessages: Boolean,
    canDiscardMessage: Boolean,
    onDiscard: () -> Unit,
    // Invoked after the text has landed on the clipboard — dismisses the sheet.
    onCopy: () -> Unit,
    onReply: () -> Unit,
    onSelect: () -> Unit,
    onEdit: () -> Unit,
    onDelete: () -> Unit,
    onReact: (String) -> Unit,
) {
    val clipboard = LocalClipboardManager.current
    val copyText = content.body.copyableText
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s4, vertical = Spacing.s3),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            listOf("👍", "❤️", "😂", "🔥").forEach { reaction ->
                Box(
                    modifier =
                        Modifier
                            .size(44.dp)
                            .clip(CircleShape)
                            .background(PantopusColors.appSurfaceSunken)
                            .clickable { onReact(reaction) },
                    contentAlignment = Alignment.Center,
                ) {
                    Text(text = reaction, fontSize = 20.sp)
                }
            }
        }
        if (copyText != null) {
            MessageActionRow(
                label = "Copy",
                icon = PantopusIcon.Copy,
                onClick = {
                    clipboard.setText(AnnotatedString(copyText))
                    onCopy()
                },
            )
        }
        MessageActionRow(label = "Reply", icon = PantopusIcon.Reply, onClick = onReply)
        // Select/Edit/Delete hit per-message server endpoints — hide them
        // for rows with no server id: in-flight optimistic sends
        // (`client_`) and AI-thread local rows (`ai_user_` /
        // `ai_assistant_`), whose edits/deletes can only ever 404.
        if (canDiscardMessage) {
            MessageActionRow(label = "Stop retrying", icon = PantopusIcon.Trash2, destructive = true, onClick = onDiscard)
        }
        val isPersistedMessage = !content.id.startsWith("client_") && !content.id.startsWith("ai_")
        if (canManageMessages && content.side == ChatMessageSide.Outgoing && isPersistedMessage) {
            MessageActionRow(label = "Select", icon = PantopusIcon.CheckCircle, onClick = onSelect)
            MessageActionRow(label = "Edit", icon = PantopusIcon.Pencil, onClick = onEdit)
            MessageActionRow(label = "Delete", icon = PantopusIcon.Trash2, destructive = true, onClick = onDelete)
        }
    }
}

@Composable
private fun MessageActionRow(
    label: String,
    icon: PantopusIcon,
    destructive: Boolean = false,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .height(48.dp)
                .clip(RoundedCornerShape(Radii.lg))
                .clickable(onClick = onClick)
                .padding(horizontal = Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        val color = if (destructive) PantopusColors.error else PantopusColors.appTextStrong
        PantopusIconImage(icon = icon, contentDescription = null, size = 18.dp, tint = color)
        Text(text = label, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = color)
    }
}

// MARK: - Selection mode chrome

@Composable
private fun SelectionTopBar(
    count: Int,
    onCancel: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .height(56.dp)
                .background(PantopusColors.appSurface)
                .padding(horizontal = Spacing.s4)
                .testTag("chatSelectionTopBar"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = "$count selected",
            modifier = Modifier.weight(1f),
            fontSize = 16.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
        )
        Text(
            text = "Cancel",
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.md))
                    .clickable(onClick = onCancel)
                    .padding(Spacing.s2)
                    .testTag("chatSelectionCancel"),
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.primary600,
        )
    }
    Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
}

@Composable
private fun SelectionDeleteBar(
    enabled: Boolean,
    onDelete: () -> Unit,
) {
    Box(modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface)) {
        Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = Spacing.s4, vertical = Spacing.s3)
                    .heightIn(min = 44.dp)
                    .clip(RoundedCornerShape(Radii.lg))
                    .background(if (enabled) PantopusColors.error else PantopusColors.appSurfaceSunken)
                    .clickable(enabled = enabled, onClick = onDelete)
                    .padding(vertical = Spacing.s3)
                    .testTag("chatSelectionDelete"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Trash2,
                contentDescription = null,
                size = 18.dp,
                tint = if (enabled) PantopusColors.appTextInverse else PantopusColors.appTextMuted,
            )
            Spacer(modifier = Modifier.width(6.dp))
            Text(
                text = "Delete",
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (enabled) PantopusColors.appTextInverse else PantopusColors.appTextMuted,
            )
        }
    }
}

// MARK: - Closed conversation line

/**
 * In place of the composer when the conversation takes no messages from you, in the server's words (a direct chat
 * with a draft or closed business), as iOS shows its closed line.
 */
@Composable
private fun ChatClosedLine(text: String) {
    Column(modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface).testTag("chatClosedLine")) {
        Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
        Text(
            text = text,
            modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s4, vertical = 14.dp),
            fontSize = 13.sp,
            color = PantopusColors.appTextSecondary,
            textAlign = TextAlign.Center,
        )
    }
}

// MARK: - Pre-bid send limit banner

@Composable
private fun SendLimitNoticeBanner(
    text: String,
    onDismiss: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.warningBg)
                .padding(start = Spacing.s3)
                .testTag("chatSendLimitNotice"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.AlertTriangle,
            contentDescription = null,
            size = 15.dp,
            tint = PantopusColors.warning,
        )
        Text(
            text = text,
            modifier = Modifier.weight(1f).padding(vertical = Spacing.s2),
            fontSize = 13.sp,
            color = PantopusColors.warning,
        )
        Box(
            modifier =
                Modifier
                    .size(44.dp)
                    .clip(CircleShape)
                    .clickable(onClick = onDismiss)
                    .testTag("chatSendLimitNoticeDismiss"),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.X,
                contentDescription = "Dismiss notice",
                size = 14.dp,
                tint = PantopusColors.warning,
            )
        }
    }
    Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
}

// MARK: - Conversation details

/**
 * Conversation-details drawer (person threads): topics filed under the
 * conversation plus the Safety section (Report + Block). Mirrors the RN
 * drawer (`apps/mobile/src/app/chat/conversation/[otherUserId].tsx`).
 * Report posts to `POST /api/users/:userId/report` (route
 * `backend/routes/users.js:4153`, validator `:4137`).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ConversationDetailsSheet(
    counterpartyName: String,
    /** The card row's words: "Send a Christmas card", or thank-you cards' entry once only they are open (Wave 5). */
    sendCardWords: String,
    /** "Send a Christmas card", the menu's first row (it has no profile row: the header opens the profile). */
    onSendCard: (() -> Unit)?,
    topics: List<ChatConversationTopic>,
    isBlocking: Boolean,
    onDismiss: () -> Unit,
    onReport: () -> Unit,
    onBlock: () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = PantopusColors.appSurface,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = Spacing.s4)
                    .padding(bottom = Spacing.s6)
                    .testTag("chatDetailsSheet"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            Text(
                text = "Conversation details",
                modifier = Modifier.fillMaxWidth(),
                fontSize = 17.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                textAlign = TextAlign.Center,
            )
            onSendCard?.let { send ->
                Row(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .height(48.dp)
                            .clip(RoundedCornerShape(Radii.lg))
                            .clickable(onClick = send)
                            .padding(horizontal = Spacing.s1)
                            .testTag("chat.menu.sendCard"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
                ) {
                    ChristmasEnvelopeIcon(size = 20.dp)
                    Text(
                        text = sendCardWords,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = PantopusColors.appText,
                    )
                }
            }
            Text(
                text = "TOPICS",
                modifier = Modifier.padding(top = Spacing.s2),
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appTextSecondary,
            )
            if (topics.isEmpty()) {
                Text(
                    // Launch cuts #4 (Open Gigs) / #3 (Marketplace): task and listing shares are hidden.
                    text =
                        if (LaunchFeatures.openGigs && LaunchFeatures.marketplace) {
                            "Topics appear when you chat about a task or listing."
                        } else {
                            "No topics yet."
                        },
                    fontSize = 14.sp,
                    color = PantopusColors.appTextMuted,
                )
            } else {
                topics.forEach { topic -> DetailsTopicRow(topic = topic) }
            }
            Text(
                text = "SAFETY",
                modifier = Modifier.padding(top = Spacing.s3),
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appTextSecondary,
            )
            // Report — non-destructive, above Block (design order).
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .height(48.dp)
                        .clip(RoundedCornerShape(Radii.lg))
                        .clickable(onClick = onReport)
                        .padding(horizontal = Spacing.s1)
                        .testTag("chatDetailsReport"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.Flag,
                    contentDescription = null,
                    size = 18.dp,
                    tint = PantopusColors.appTextSecondary,
                )
                Text(
                    text = "Report $counterpartyName",
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                )
            }
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .height(48.dp)
                        .clip(RoundedCornerShape(Radii.lg))
                        .clickable(enabled = !isBlocking, onClick = onBlock)
                        .padding(horizontal = Spacing.s1)
                        .testTag("chatDetailsBlock"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.Ban,
                    contentDescription = null,
                    size = 18.dp,
                    tint = PantopusColors.error,
                )
                Text(
                    text = "Block $counterpartyName",
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.error,
                )
                if (isBlocking) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(14.dp),
                        strokeWidth = 2.dp,
                        color = PantopusColors.error,
                    )
                }
            }
        }
    }
}

/**
 * Backend-accepted report reasons (`backend/routes/users.js:4137` Joi
 * schema: `spam · harassment · inappropriate · misinformation · safety ·
 * other`) with the friendly labels from the design.
 */
private val CHAT_REPORT_REASONS =
    listOf(
        "spam" to "Spam",
        "harassment" to "Harassment or bullying",
        "inappropriate" to "Inappropriate content",
        "misinformation" to "Misinformation",
        "safety" to "Safety concern",
        "other" to "Something else",
    )

/**
 * Report reason picker for the conversation Safety section: one of the
 * six backend reasons plus an optional details field. Submits via
 * [ChatConversationViewModel.reportUser] →
 * `POST /api/users/:userId/report` (`backend/routes/users.js:4153`).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ChatReportUserSheet(
    counterpartyName: String,
    isSubmitting: Boolean,
    onDismiss: () -> Unit,
    onSubmit: (reason: String, details: String?) -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var selectedReason by remember { mutableStateOf<String?>(null) }
    var details by remember { mutableStateOf("") }
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = PantopusColors.appSurface,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = Spacing.s4)
                    .padding(bottom = Spacing.s6)
                    .testTag("chatReportSheet"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            Text(
                text = "Report $counterpartyName",
                modifier = Modifier.fillMaxWidth(),
                fontSize = 17.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                textAlign = TextAlign.Center,
            )
            Text(
                text = "Tell us what's going on. Our moderators review every report.",
                fontSize = 13.sp,
                color = PantopusColors.appTextSecondary,
            )
            CHAT_REPORT_REASONS.forEach { (key, label) ->
                val isSelected = selectedReason == key
                Row(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .height(44.dp)
                            .clip(RoundedCornerShape(Radii.lg))
                            .then(
                                if (isSelected) {
                                    Modifier
                                        .background(PantopusColors.primary50)
                                        .border(1.dp, PantopusColors.primary600, RoundedCornerShape(Radii.lg))
                                } else {
                                    Modifier.border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                                },
                            ).clickable(enabled = !isSubmitting) { selectedReason = key }
                            .padding(horizontal = Spacing.s3)
                            .testTag("chatReportReason_$key"),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = label,
                        fontSize = 14.sp,
                        fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Medium,
                        color = if (isSelected) PantopusColors.primary600 else PantopusColors.appText,
                    )
                }
            }
            Box(
                modifier =
                    Modifier
                        .keepsKeyboard()
                        .fillMaxWidth()
                        .heightIn(min = 72.dp)
                        .clip(RoundedCornerShape(Radii.md))
                        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.md))
                        .padding(Spacing.s3),
            ) {
                BasicTextField(
                    value = details,
                    onValueChange = { details = it.take(1000) },
                    enabled = !isSubmitting,
                    textStyle = TextStyle(fontSize = 14.sp, color = PantopusColors.appText),
                    cursorBrush = SolidColor(PantopusColors.primary600),
                    minLines = 3,
                    modifier = Modifier.fillMaxWidth().testTag("chatReportDetails"),
                    decorationBox = { inner ->
                        if (details.isEmpty()) {
                            Text(
                                text = "Add anything that helps (optional)",
                                fontSize = 14.sp,
                                color = PantopusColors.appTextMuted,
                            )
                        }
                        inner()
                    },
                )
            }
            PrimaryButton(
                title = "Submit report",
                onClick = { selectedReason?.let { onSubmit(it, details.trim().takeIf { d -> d.isNotEmpty() }) } },
                isEnabled = selectedReason != null && !isSubmitting,
                isLoading = isSubmitting,
                modifier = Modifier.fillMaxWidth().testTag("chatReportSubmit"),
            )
            GhostButton(
                title = "Cancel",
                onClick = onDismiss,
                isEnabled = !isSubmitting,
                modifier = Modifier.fillMaxWidth().testTag("chatReportCancel"),
            )
        }
    }
}

@Composable
private fun DetailsTopicRow(topic: ChatConversationTopic) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .padding(horizontal = Spacing.s1, vertical = Spacing.s2)
                .testTag("chatDetailsTopic_${topic.id}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        PantopusIconImage(
            icon = topicIcon(topic.topicType),
            contentDescription = null,
            size = 18.dp,
            tint = PantopusColors.primary600,
        )
        Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                text = topic.title,
                fontSize = 15.sp,
                fontWeight = FontWeight.Medium,
                color = PantopusColors.appText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            topic.status?.takeIf { it.isNotBlank() }?.let { status ->
                Text(
                    text = status.replaceFirstChar { it.uppercase() },
                    fontSize = 12.sp,
                    color = PantopusColors.appTextSecondary,
                    maxLines = 1,
                )
            }
        }
    }
}

// MARK: - Emoji picker

/** Curated quick-picker set for the composer (8 columns × 8 rows). */
private val CHAT_COMPOSER_EMOJI =
    listOf(
        "😀", "😃", "😄", "😁", "😆", "😅", "😂", "🤣",
        "😊", "😇", "🙂", "😉", "😍", "🥰", "😘", "😎",
        "🤩", "🥳", "😏", "😴", "🤔", "🤨", "😬", "🙄",
        "😢", "😭", "😤", "😡", "🤯", "😱", "🥺", "😳",
        "👍", "👎", "👏", "🙏", "🤝", "💪", "✌️", "🤞",
        "👋", "🙌", "👐", "🤲", "🤜", "🤛", "✊", "👊",
        "❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "💕",
        "🎉", "🎊", "🔥", "✨", "⭐", "💯", "✅", "🙈",
    )

/**
 * Compact emoji grid for the composer's emoji button. Picking appends to
 * the visible composer text and keeps the panel open for multi-pick.
 */
@Composable
private fun ChatEmojiPickerPanel(
    onDismiss: () -> Unit,
    onPick: (String) -> Unit,
) {
    Column(Modifier.fillMaxWidth().height(260.dp).background(PantopusColors.appSurface)) {
        Row(
            modifier =
                Modifier.fillMaxWidth().padding(horizontal = Spacing.s3)
                    .pointerInput(Unit) {
                        var dragged = 0f
                        detectVerticalDragGestures(
                            onDragStart = { dragged = 0f },
                            onVerticalDrag = { _, amount ->
                                dragged += amount
                                if (dragged > 36.dp.toPx()) onDismiss()
                            },
                        )
                    },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Emoji", color = PantopusColors.appText, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            PantopusIconImage(
                icon = PantopusIcon.ChevronDown,
                contentDescription = "Hide emoji",
                size = 20.dp,
                tint = PantopusColors.appTextMuted,
                modifier = Modifier.size(44.dp).clickable(onClick = onDismiss).testTag("chatEmojiDismiss"),
            )
        }
        LazyVerticalGrid(
            columns = GridCells.Fixed(8),
            modifier =
                Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .padding(horizontal = Spacing.s3)
                    .padding(bottom = Spacing.s4)
                    .testTag("chatEmojiPicker"),
        ) {
            items(CHAT_COMPOSER_EMOJI.size) { index ->
                val emoji = CHAT_COMPOSER_EMOJI[index]
                Box(
                    modifier =
                        Modifier
                            .height(44.dp)
                            .clip(RoundedCornerShape(Radii.md))
                            .clickable { onPick(emoji) },
                    contentAlignment = Alignment.Center,
                ) {
                    Text(text = emoji, fontSize = 22.sp)
                }
            }
        }
    }
}

/**
 * Design `.reaction` — floating white pills that overlap the bubble's
 * bottom corner. Positioned by the caller via [modifier] (BottomStart for
 * outgoing / BottomEnd for incoming, ~10dp below the bubble edge).
 */
@Composable
private fun ReactionRow(
    reactions: List<ChatBubbleReaction>,
    onReact: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier.testTag("chatReactions"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        reactions.forEach { reaction ->
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(3.dp),
                modifier =
                    Modifier
                        .shadow(elevation = 1.dp, shape = RoundedCornerShape(Radii.pill), clip = false)
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(if (reaction.reactedByMe) PantopusColors.primary50 else PantopusColors.appSurface)
                        .border(
                            1.dp,
                            if (reaction.reactedByMe) PantopusColors.primary600 else PantopusColors.appBorder,
                            RoundedCornerShape(Radii.pill),
                        )
                        .clickable { onReact(reaction.reaction) }
                        .padding(horizontal = 6.dp, vertical = 1.dp),
            ) {
                Text(text = reaction.reaction, fontSize = 11.sp)
                Text(
                    text = reaction.count.toString(),
                    fontSize = 9.5.sp,
                    fontWeight = FontWeight.Bold,
                    color = if (reaction.reactedByMe) PantopusColors.primary600 else PantopusColors.appTextSecondary,
                )
            }
        }
    }
}

@Composable
private fun LockedPaywallOverlay(
    tier: String,
    contentId: String,
    onLockedAction: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier =
            modifier
                .background(
                    Brush.verticalGradient(
                        colors =
                            listOf(
                                PantopusColors.appSurface.copy(alpha = 0.15f),
                                PantopusColors.appSurface.copy(alpha = 0.96f),
                            ),
                    ),
                )
                .testTag("chatPaywallOverlay_$contentId"),
        contentAlignment = Alignment.BottomCenter,
    ) {
        Row(
            modifier =
                Modifier
                    .padding(horizontal = 10.dp, vertical = 5.dp)
                    .heightIn(min = 44.dp)
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(PantopusColors.appSurface)
                    .clickable(onClick = onLockedAction)
                    .padding(horizontal = 10.dp)
                    .testTag("chatLockedUpgrade_$contentId"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            PantopusIconImage(icon = PantopusIcon.Lock, contentDescription = null, size = Radii.lg, tint = PantopusColors.primary600)
            Text(
                text = "Upgrade to read",
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.primary600,
            )
            Text(
                text = tier,
                fontSize = 10.5.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appTextSecondary,
            )
        }
    }
}

@Composable
private fun PaidSupportFooter(
    tier: String,
    contentId: String,
) {
    Row(
        modifier =
            Modifier
                .padding(top = Spacing.s1)
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.warningBg)
                .padding(horizontal = 9.dp, vertical = Spacing.s1)
                .testTag("chatPaidSupportFooter_$contentId"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        PantopusIconImage(icon = PantopusIcon.Crown, contentDescription = null, size = 10.dp, tint = PantopusColors.warning)
        Text(
            text = "Sent with $tier support",
            fontSize = 10.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.warning,
        )
    }
}

@Composable
private fun MiniAvatar(
    initials: String,
    hidden: Boolean,
    modifier: Modifier = Modifier,
    imageUrl: String? = null,
) {
    Box(
        modifier =
            modifier
                .size(22.dp)
                .clip(CircleShape)
                .background(if (hidden) Color.Transparent else PantopusColors.primary600),
        contentAlignment = Alignment.Center,
    ) {
        if (!hidden) {
            Text(
                text = initials,
                fontSize = 9.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appTextInverse,
            )
            // The sender's photo over their initials.
            if (!imageUrl.isNullOrBlank()) {
                AsyncImage(
                    model = imageUrl,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.matchParentSize(),
                )
            }
        }
    }
}

@Composable
@OptIn(ExperimentalFoundationApi::class)
private fun PhotoBubble(
    url: String?,
    isOut: Boolean,
    // The same photo as picked on this phone: shown at once while it sends, and kept once it is sent.
    local: ChatLocalPhoto? = null,
    hasTail: Boolean,
    isContinuation: Boolean = false,
    lockedTier: String? = null,
    onLockedAction: () -> Unit = {},
    contentId: String = "",
    // Further photos in the same message; shown as a "+N" badge.
    moreCount: Int = 0,
    // Opens the full-screen viewer; null keeps the row's own tap behavior.
    onOpen: (() -> Unit)? = null,
    onLongPress: () -> Unit = {},
) {
    val shape =
        RoundedCornerShape(
            topStart = if (!isOut && isContinuation) Radii.sm else 18.dp,
            topEnd = if (isOut && isContinuation) Radii.sm else 18.dp,
            bottomEnd = if (isOut && hasTail) Radii.sm else 18.dp,
            bottomStart = if (!isOut && hasTail) Radii.sm else 18.dp,
        )
    Box(
        modifier =
            Modifier
                .size(PHOTO_BUBBLE_WIDTH, PHOTO_BUBBLE_HEIGHT)
                .clip(shape)
                .background(PantopusColors.appSurfaceSunken)
                .border(1.dp, if (isOut) Color.Transparent else PantopusColors.appBorder, shape)
                .then(
                    if (onOpen != null) {
                        Modifier.combinedClickable(onClickLabel = "Open photo", onClick = onOpen, onLongClick = onLongPress)
                    } else {
                        Modifier
                    },
                ).testTag("chatPhotoBubble"),
    ) {
        if (local != null) {
            AsyncImage(
                model = localPhotoRequest(local),
                contentDescription = "Photo attachment",
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        } else if (url != null) {
            AsyncImage(
                model = inlinePhotoRequest(url),
                contentDescription = "Photo attachment",
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        } else {
            PhotoPlaceholder(modifier = Modifier.fillMaxSize())
        }
        if (moreCount > 0) {
            Text(
                text = "+$moreCount",
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                color = Color.White,
                modifier =
                    Modifier
                        .align(Alignment.BottomEnd)
                        .padding(Spacing.s2)
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(Color.Black.copy(alpha = 0.55f))
                        .padding(horizontal = Spacing.s2, vertical = 2.dp)
                        .semantics { contentDescription = "$moreCount more photos" },
            )
        }
        if (lockedTier != null) {
            LockedPaywallOverlay(
                tier = lockedTier,
                contentId = contentId,
                onLockedAction = onLockedAction,
                modifier = Modifier.fillMaxSize(),
            )
        }
    }
}

@Composable
private fun inlinePhotoRequest(url: String): ImageRequest {
    val context = LocalContext.current
    return remember(context, url) {
        val thumbnail = ChatMediaUrl.thumbnail(url)
        ImageRequest.Builder(context)
            .data(thumbnail ?: url)
            .diskCachePolicy(if (thumbnail != null) CachePolicy.ENABLED else CachePolicy.READ_ONLY)
            .build()
    }
}

/**
 * A picked photo decodes from its bytes in this process; nothing is written to disk. Its decoded thumbnail is kept in
 * memory under the attachment id at the bubble's size, so the sending bubble (decoded ahead while the message is being
 * written) and the sent bubble that replaces it show it without decoding again.
 */
@Composable
private fun localPhotoRequest(photo: ChatLocalPhoto): ImageRequest {
    val context = LocalContext.current
    val size = photoBubbleSize()
    return remember(context, photo.id, size) { localPhotoRequest(context, photo, size) }
}

private fun localPhotoRequest(
    context: Context,
    photo: ChatLocalPhoto,
    size: IntSize,
): ImageRequest =
    ImageRequest.Builder(context)
        .data(photo.bytes)
        .memoryCacheKey("chat-local-photo:${photo.id}")
        .diskCachePolicy(CachePolicy.DISABLED)
        .size(size.width, size.height)
        .scale(Scale.FILL)
        .crossfade(false)
        .build()

@Composable
private fun photoBubbleSize(): IntSize {
    val density = LocalDensity.current
    return with(density) { IntSize(PHOTO_BUBBLE_WIDTH.roundToPx(), PHOTO_BUBBLE_HEIGHT.roundToPx()) }
}

/** Photos queued in the composer are decoded for their bubble while the message is still being written. */
@Composable
private fun PrefetchLocalPhotos(attachments: List<ChatQueuedAttachment>) {
    val context = LocalContext.current
    val size = photoBubbleSize()
    val photos =
        attachments.mapNotNull { queued ->
            queued.bytes?.takeIf { queued.mimeType.startsWith("image/") }?.let { ChatLocalPhoto(queued.id, it) }
        }
    LaunchedEffect(photos, size) {
        photos.forEach { photo -> context.imageLoader.enqueue(localPhotoRequest(context, photo, size)) }
    }
}

@Composable
private fun PhotoPlaceholder(modifier: Modifier = Modifier) {
    Box(modifier = modifier.background(PantopusColors.appSurfaceSunken)) {
        Row(
            modifier = Modifier.fillMaxSize().padding(start = Spacing.s2),
            horizontalArrangement = Arrangement.spacedBy(9.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            repeat(6) { index ->
                Box(
                    modifier =
                        Modifier
                            .size(width = 18.dp, height = 150.dp)
                            .clip(RoundedCornerShape(Radii.xs))
                            .background(
                                if (index % 2 == 0) {
                                    PantopusColors.appBorder
                                } else {
                                    PantopusColors.appBorderStrong
                                },
                            ),
                )
            }
        }
        Box(
            modifier =
                Modifier
                    .align(Alignment.BottomStart)
                    .padding(start = 10.dp, bottom = Spacing.s2)
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(PantopusColors.appSurface.copy(alpha = 0.72f))
                    .padding(horizontal = 7.dp, vertical = 2.dp),
        ) {
            Text(
                text = "Photo",
                fontSize = 10.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appTextSecondary,
            )
        }
    }
}

@Composable
private fun AiReplyBubble(
    body: ChatBubbleBody.AiReply,
    hasTail: Boolean,
    onUseDraft: (ChatAIDraftCard) -> Unit,
    actions: ChatAIReplyActions = ChatAIReplyActions(),
) {
    val shape =
        RoundedCornerShape(
            topStart = 18.dp,
            topEnd = 18.dp,
            bottomEnd = 18.dp,
            bottomStart = if (hasTail) Radii.sm else 18.dp,
        )
    val isThinking = body.text.isEmpty() && body.estimate == null && body.drafts.isEmpty() && body.links.isEmpty()
    Column(
        modifier =
            Modifier
                .widthIn(max = 300.dp)
                .shadow(elevation = 1.dp, shape = shape, clip = false)
                .clip(shape)
                // A15.3 `.bubble.in.ai` — white incoming bubble with hairline border.
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(horizontal = Spacing.s3, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        if (isThinking) {
            // A15.3 `.thinking` — streaming has produced no text yet.
            AiThinkingRow(status = body.status)
        } else {
            AiTag()
            Text(text = body.text, fontSize = 13.5.sp, lineHeight = 18.sp, color = PantopusColors.appText)
            body.estimate?.let { AiEstimateCard(estimate = it, modifier = Modifier.fillMaxWidth()) }
            body.drafts.forEach { draft ->
                val card = draft.action
                if (card != null) {
                    AiActionCard(
                        card = card,
                        onAction = { scope, action -> actions.onAction(draft, scope, action) },
                        onDismiss = { actions.onDismiss(draft) },
                        onOpenLink = actions.onOpenLink,
                        canOpen = actions.canOpen,
                    )
                } else {
                    AiDraftCard(draft = draft, onUse = onUseDraft, actions = actions)
                }
            }
            if (body.links.isNotEmpty()) {
                AiLinkButtons(links = body.links, onOpen = actions.onOpenLink, onVerifyIdentity = actions.onVerifyIdentity)
            }
        }
    }
}

/**
 * Pulsing sparkles + muted "Thinking…" shown while the AI stream has no text yet, or what the
 * assistant is doing ("Drafting your post…") once it says.
 */
@Composable
private fun AiThinkingRow(status: String? = null) {
    val transition = rememberInfiniteTransition(label = "aiThinking")
    val sparkAlpha by transition.animateFloat(
        initialValue = 0.45f,
        targetValue = 1f,
        animationSpec =
            infiniteRepeatable(
                animation = tween(durationMillis = 800),
                repeatMode = RepeatMode.Reverse,
            ),
        label = "aiThinkingSpark",
    )
    Row(
        modifier = Modifier.testTag("chatAiThinking"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.Sparkles,
            contentDescription = null,
            size = 14.dp,
            tint = PantopusColors.primary600,
            modifier = Modifier.alpha(sparkAlpha),
        )
        Text(
            text = status ?: "Thinking…",
            fontSize = 12.5.sp,
            fontWeight = FontWeight.Medium,
            color = PantopusColors.appTextMuted,
        )
    }
}

@Composable
private fun AiDraftCard(
    draft: ChatAIDraftCard,
    onUse: (ChatAIDraftCard) -> Unit,
    actions: ChatAIReplyActions,
) {
    // An old thread's Christmas card: sending is over for the year, so it opens nothing.
    val closed = draft.opens is AIComposerDraft.ChristmasCard && actions.christmasOver
    val accent =
        when (draft.type) {
            "listing", "pickup_schedule" -> PantopusColors.success
            "mail_summary" -> PantopusColors.warning
            else -> PantopusColors.magic
        }
    val background =
        when (draft.type) {
            "listing", "pickup_schedule" -> PantopusColors.successBg
            "mail_summary" -> PantopusColors.warningBg
            else -> PantopusColors.magicBg
        }
    val icon =
        when (draft.type) {
            "gig" -> PantopusIcon.Hammer
            "listing" -> PantopusIcon.Tag
            "post" -> PantopusIcon.Pencil
            "support_train" -> PantopusIcon.Utensils
            "pickup_schedule" -> PantopusIcon.Calendar
            "mail_summary" -> PantopusIcon.Mailbox
            "moment" -> PantopusIcon.Camera
            "letter" -> PantopusIcon.Mail
            "christmas_card" -> PantopusIcon.Gift
            else -> PantopusIcon.Sparkles
        }
    val label =
        when (draft.type) {
            "gig" -> "Task Draft"
            "listing" -> "Listing Draft"
            "post" -> "Post Draft"
            "support_train" -> "Support Train"
            "pickup_schedule" -> "Pickup days"
            "mail_summary" -> "Mail Summary"
            "moment" -> "Moment"
            "letter" -> "Letter"
            "christmas_card" -> "Christmas card"
            else -> "Draft"
        }
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, accent.copy(alpha = 0.22f), RoundedCornerShape(Radii.lg))
                .padding(Spacing.s3)
                .testTag("chatAIDraft_${draft.type}"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            PantopusIconImage(
                icon = icon,
                contentDescription = null,
                size = 14.dp,
                tint = accent,
                modifier =
                    Modifier
                        .size(26.dp)
                        .clip(RoundedCornerShape(Radii.md))
                        .background(background)
                        .padding(6.dp),
            )
            Text(text = label.uppercase(), fontSize = 10.sp, fontWeight = FontWeight.Bold, color = accent)
            Spacer(modifier = Modifier.weight(1f))
            if (draft.valid && !closed) {
                Text(text = "Draft ready", fontSize = 10.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.success)
            }
        }
        // A Christmas card shows its picture, with the words printed under it.
        (draft.opens as? AIComposerDraft.ChristmasCard)?.let { card ->
            HolidayCardFront(
                design = card.design,
                caption = card.caption,
                paper = null,
                year = cardYear(card.design),
                thumb = true,
                modifier = Modifier.width(AI_CARD_PICTURE_WIDTH).testTag("chatAIDraftCardPicture"),
            )
        }
        Text(
            text = draft.title,
            fontSize = 13.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
            // A Moment's words are the card itself (up to 200 characters): all of them show.
            maxLines = if (draft.opens is AIComposerDraft.Moment) Int.MAX_VALUE else 2,
        )
        if (!draft.summary.isNullOrBlank() && draft.summary != draft.title) {
            Text(
                text = draft.summary,
                fontSize = 11.5.sp,
                color = PantopusColors.appTextSecondary,
                maxLines =
                    when {
                        // The card's note (up to 300 characters) shows whole; a letter shows how it starts.
                        draft.pickup != null || draft.opens is AIComposerDraft.ChristmasCard -> Int.MAX_VALUE
                        draft.opens is AIComposerDraft.Letter -> AI_LETTER_LINES
                        else -> 3
                    },
                overflow = TextOverflow.Ellipsis,
            )
        }
        draft.details.forEach { line ->
            Text(text = line, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appTextSecondary)
        }
        (draft.pickup?.save as? ChatAIPickupSave.Failed)?.let {
            Text(text = it.message, fontSize = 11.5.sp, color = PantopusColors.error, modifier = Modifier.testTag("chatAIPickupError"))
        }
        draft.priceLabel?.let {
            Text(text = it, fontSize = 12.sp, fontWeight = FontWeight.Bold, color = accent)
        }
        if (closed) {
            Text(
                text = "Christmas cards are done for this year.",
                fontSize = 11.5.sp,
                color = PantopusColors.appTextSecondary,
                modifier = Modifier.testTag("chatAIDraftClosed"),
            )
        } else if (draft.hasComposer(actions.momentsOn)) {
            Row(
                modifier =
                    Modifier
                        .heightIn(min = 34.dp)
                        .clickable(enabled = draft.pickup?.save != ChatAIPickupSave.Saving) { onUse(draft) }
                        .testTag("chatAIDraftUse_${draft.type}"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                Text(text = draftActionTitle(draft), fontSize = 12.sp, fontWeight = FontWeight.Bold, color = accent)
                PantopusIconImage(icon = PantopusIcon.ArrowRight, contentDescription = null, size = 11.dp, tint = accent)
            }
        }
    }
}

/**
 * Launch cuts #4 (Open Gigs) / #3 (Marketplace), and Moments off for the person: a task, a listing or a Moment stays
 * readable but can't open the hidden composers.
 */
private fun ChatAIDraftCard.hasComposer(momentsOn: Boolean): Boolean =
    when {
        type == "mail_summary" -> false
        opens is AIComposerDraft.Moment -> momentsOn
        else -> isLaunchAvailable
    }

private fun draftActionTitle(draft: ChatAIDraftCard): String =
    when (draft.type) {
        "gig" -> "Use in task composer"
        "listing" -> "Use in listing composer"
        "post" -> "Use in Pulse composer"
        "support_train" -> "Set up the Support Train"
        "moment" -> "Open in Moments"
        "letter" -> "Open in Mail"
        "christmas_card" -> "Open the card"
        "pickup_schedule" ->
            when (draft.pickup?.save) {
                ChatAIPickupSave.Saving -> "Saving…"
                ChatAIPickupSave.Saved -> "Saved. See them on Today"
                is ChatAIPickupSave.Failed -> "Try again"
                null -> "Save to my home"
            }
        else -> "Use draft"
    }

/** The year printed on a card, from its design ("christmas-2026-16"); this year when the id names none. */
private fun cardYear(design: String): Int = CARD_YEAR.find(design)?.groupValues?.get(1)?.toIntOrNull() ?: java.time.Year.now().value

private val CARD_YEAR = Regex("-(\\d{4})-")

/** A Christmas card's picture on its draft card. */
private val AI_CARD_PICTURE_WIDTH = 132.dp

/** How many lines of a letter its draft card shows. */
private const val AI_LETTER_LINES = 6

/** A15.3 `.ai-tag` — sparkles + "PANTOPUS AI" pill at the top of AI reply bubbles. */
@Composable
private fun AiTag() {
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.primary50)
                .padding(horizontal = 6.dp, vertical = 1.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        PantopusIconImage(icon = PantopusIcon.Sparkles, contentDescription = null, size = 9.dp, tint = PantopusColors.primary600)
        Text(
            text = "PANTOPUS AI",
            fontSize = 9.5.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.6.sp,
            color = PantopusColors.primary600,
        )
    }
}

@Composable
private fun SystemLinkPill(body: ChatBubbleBody.SystemLink) {
    val fg =
        when (body.accent) {
            ChatSystemLinkAccent.Primary -> PantopusColors.primary600
            ChatSystemLinkAccent.Success -> PantopusColors.success
            ChatSystemLinkAccent.Warning -> PantopusColors.warning
            ChatSystemLinkAccent.Error -> PantopusColors.error
        }
    val bg =
        when (body.accent) {
            ChatSystemLinkAccent.Primary -> PantopusColors.primary50
            ChatSystemLinkAccent.Success -> PantopusColors.successBg
            ChatSystemLinkAccent.Warning -> PantopusColors.warningBg
            ChatSystemLinkAccent.Error -> PantopusColors.errorBg
        }
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(vertical = Spacing.s1)
                .clip(RoundedCornerShape(Radii.pill))
                .background(bg)
                .border(1.dp, fg.copy(alpha = 0.2f), RoundedCornerShape(Radii.pill))
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Box(
            modifier =
                Modifier
                    .size(24.dp)
                    .clip(CircleShape)
                    .background(fg),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Info,
                contentDescription = null,
                size = Radii.lg,
                tint = PantopusColors.appTextInverse,
            )
        }
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
            modifier = Modifier.weight(1f),
        ) {
            Text(
                text = body.label,
                fontSize = 11.5.sp,
                fontWeight = FontWeight.Medium,
                color = PantopusColors.appTextSecondary,
            )
            Text(
                text = body.sub,
                fontSize = 11.5.sp,
                fontWeight = FontWeight.Bold,
                color = fg,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 13.dp, tint = fg)
    }
}

/**
 * The sending spinner, in its place from the start, turns only once a send takes noticeably long: a spinning frame on
 * every display refresh would also compete with the save and the request it is waiting for.
 */
@Composable
private fun SendingIndicator(id: String) {
    val spinning by produceState(initialValue = false, id) {
        delay(SENDING_INDICATOR_DELAY_MS)
        value = true
    }
    Box(modifier = Modifier.padding(start = Spacing.s1).size(10.dp)) {
        if (spinning) {
            CircularProgressIndicator(
                modifier = Modifier.fillMaxSize(),
                strokeWidth = 1.5.dp,
                color = PantopusColors.appTextSecondary,
            )
        }
    }
}

@Composable
private fun StampRow(
    content: ChatBubbleContent,
    onRetry: () -> Unit,
) {
    val stamp = content.stamp ?: return
    val raw =
        when (content.deliveryState) {
            ChatDeliveryState.Read -> "Read $stamp"
            // Delivered is conveyed by the small check icon, not a loud word (RN).
            ChatDeliveryState.Sent, ChatDeliveryState.Delivered -> stamp
            ChatDeliveryState.Sending -> "Sending..."
            ChatDeliveryState.Queued -> "Queued · retrying"
            ChatDeliveryState.Failed -> "Failed to send"
            ChatDeliveryState.Refused -> "Not sent"
            null -> stamp
        }
    Row(
        modifier = Modifier.fillMaxWidth().padding(top = 2.dp, bottom = Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement =
            if (content.side == ChatMessageSide.Outgoing) Arrangement.End else Arrangement.Start,
    ) {
        if (content.side == ChatMessageSide.Outgoing && content.deliveryState == ChatDeliveryState.Read) {
            ReadReceipt(timestamp = stamp)
        } else {
            Text(
                text = raw,
                fontSize = 10.sp,
                fontWeight = FontWeight.Normal,
                color = PantopusColors.appTextMuted,
            )
        }
        if (content.side == ChatMessageSide.Outgoing && content.deliveryState != ChatDeliveryState.Read) {
            when (content.deliveryState) {
                ChatDeliveryState.Read, ChatDeliveryState.Queued -> Unit
                ChatDeliveryState.Sent, ChatDeliveryState.Delivered ->
                    PantopusIconImage(
                        icon = PantopusIcon.Check,
                        contentDescription = if (content.deliveryState == ChatDeliveryState.Sent) "Sent" else "Delivered",
                        size = 10.dp,
                        tint = PantopusColors.appTextMuted,
                        modifier = Modifier.padding(start = Spacing.s1),
                    )
                ChatDeliveryState.Sending -> SendingIndicator(content.id)
                ChatDeliveryState.Failed ->
                    Row(
                        modifier =
                            Modifier
                                .padding(start = 6.dp)
                                .clickable(onClick = onRetry)
                                .testTag("chatRetry_${content.id}"),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(3.dp),
                    ) {
                        PantopusIconImage(
                            icon = PantopusIcon.AlertCircle,
                            contentDescription = null,
                            size = 11.dp,
                            tint = PantopusColors.error,
                        )
                        Text(
                            text = "Retry",
                            fontSize = 10.sp,
                            fontWeight = FontWeight.Normal,
                            textDecoration = TextDecoration.Underline,
                            color = PantopusColors.error,
                        )
                    }
                ChatDeliveryState.Refused ->
                    PantopusIconImage(
                        icon = PantopusIcon.AlertCircle,
                        contentDescription = null,
                        size = 11.dp,
                        tint = PantopusColors.error,
                        modifier = Modifier.padding(start = 6.dp).testTag("chatNotSent_${content.id}"),
                    )
                null -> Unit
            }
        }
    }
}

@Composable
private fun ReadReceipt(timestamp: String) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        Text(
            text = "Read $timestamp",
            fontSize = 10.sp,
            fontWeight = FontWeight.Normal,
            color = PantopusColors.appTextMuted,
        )
        PantopusIconImage(
            icon = PantopusIcon.CheckCheck,
            contentDescription = null,
            // 12dp double-check in primary-500, per `.ts.out svg`.
            size = Radii.lg,
            strokeWidth = 2.5f,
            tint = PantopusColors.primary500,
        )
    }
}

@Composable
internal fun TypingIndicator(
    initials: String,
    imageUrl: String? = null,
) {
    val transition = rememberInfiniteTransition(label = "typingDots")
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(start = 14.dp, top = Spacing.s2, end = 14.dp, bottom = 6.dp)
                .testTag("chatTypingIndicator"),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        MiniAvatar(initials = initials, hidden = false, imageUrl = imageUrl)
        Row(
            modifier =
                Modifier
                    .clip(
                        RoundedCornerShape(
                            topStart = Radii.xl,
                            topEnd = Radii.xl,
                            bottomEnd = Radii.xl,
                            bottomStart = Radii.xs,
                        ),
                    )
                    .background(PantopusColors.appSurfaceSunken)
                    .border(
                        1.dp,
                        PantopusColors.appBorder,
                        RoundedCornerShape(
                            topStart = Radii.xl,
                            topEnd = Radii.xl,
                            bottomEnd = Radii.xl,
                            bottomStart = Radii.xs,
                        ),
                    )
                    .padding(horizontal = Spacing.s3, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        ) {
            repeat(3) { index ->
                val opacity by transition.animateFloat(
                    initialValue = 0.3f,
                    targetValue = 1f,
                    animationSpec =
                        infiniteRepeatable(
                            animation = tween(durationMillis = 600),
                            repeatMode = RepeatMode.Reverse,
                            initialStartOffset =
                                StartOffset(
                                    offsetMillis = index * 180,
                                    offsetType = StartOffsetType.Delay,
                                ),
                        ),
                    label = "typingDot$index",
                )
                Box(
                    modifier =
                        Modifier
                            .size(6.dp)
                            .clip(CircleShape)
                            .background(PantopusColors.appTextSecondary.copy(alpha = opacity)),
                )
            }
        }
        Spacer(modifier = Modifier.weight(1f))
    }
}

@Composable
internal fun Composer(
    text: String,
    placeholder: String,
    canSend: Boolean,
    showsSendCost: Boolean = false,
    isLockedAction: Boolean = false,
    // A15.3: while the AI stream is in flight the send disc becomes a
    // stop button that cancels the stream.
    isAiStreaming: Boolean = false,
    onTextChange: (String) -> Unit,
    onSend: () -> Unit,
    onAttach: () -> Unit = {},
    onEmoji: () -> Unit = {},
    isEmojiPickerPresented: Boolean = false,
    focusRequester: FocusRequester = remember { FocusRequester() },
    onFocused: () -> Unit = {},
    onStopAiStream: () -> Unit = {},
) {
    // Send, attach and emoji are used while typing: a tap on them never puts the keyboard away by itself.
    Box(modifier = Modifier.fillMaxWidth().keepsKeyboard().background(PantopusColors.appSurface)) {
        Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
        Row(
            modifier = Modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, top = Spacing.s2, bottom = Spacing.s4),
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            Box(
                modifier =
                    Modifier
                        .size(44.dp)
                        .clip(CircleShape)
                        .clickable(onClick = onAttach)
                        .testTag("chatComposerAttach"),
                contentAlignment = Alignment.Center,
            ) {
                // Design `.composer .plus` — 36dp sunken disc, 19dp plus.
                Box(
                    modifier =
                        Modifier
                            .size(36.dp)
                            .clip(CircleShape)
                            .background(PantopusColors.appSurfaceSunken),
                    contentAlignment = Alignment.Center,
                ) {
                    PantopusIconImage(
                        icon = PantopusIcon.Plus,
                        contentDescription = "Attach",
                        size = 19.dp,
                        strokeWidth = 2f,
                        tint = PantopusColors.appTextStrong,
                    )
                }
            }
            // Design `.composer .input` — sunken pill with the smile glyph
            // docked at its right edge.
            Row(
                modifier =
                    Modifier
                        .weight(1f)
                        .heightIn(min = 36.dp)
                        .clip(RoundedCornerShape(18.dp))
                        .background(PantopusColors.appSurfaceSunken)
                        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(18.dp))
                        .padding(horizontal = Spacing.s3, vertical = Spacing.s2),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                Box(modifier = Modifier.weight(1f)) {
                    if (text.isEmpty()) {
                        Text(
                            text = placeholder,
                            fontSize = 13.5.sp,
                            color = PantopusColors.appTextMuted,
                        )
                    }
                    BasicTextField(
                        value = text,
                        onValueChange = onTextChange,
                        maxLines = 4,
                        textStyle =
                            TextStyle(
                                fontSize = 13.5.sp,
                                color = PantopusColors.appText,
                            ),
                        cursorBrush = SolidColor(PantopusColors.primary600),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                        keyboardActions = KeyboardActions(onSend = { if (canSend) onSend() }),
                        modifier =
                            Modifier
                                .fillMaxWidth()
                                .focusRequester(focusRequester)
                                .onFocusChanged { if (it.isFocused) onFocused() }
                                .semantics { contentDescription = "Message" },
                    )
                }
                PantopusIconImage(
                    icon = if (isEmojiPickerPresented) PantopusIcon.Keyboard else PantopusIcon.Smile,
                    contentDescription = if (isEmojiPickerPresented) "Keyboard" else "Emoji",
                    size = 17.dp,
                    tint = PantopusColors.appTextMuted,
                    modifier =
                        Modifier
                            .clip(CircleShape)
                            .clickable(onClick = onEmoji)
                            .testTag("chatComposerEmoji"),
                )
            }
            if (isAiStreaming) {
                // A15.3 `.composer .stop` — white disc, error border, filled square.
                Box(
                    modifier =
                        Modifier
                            .size(44.dp)
                            .clip(CircleShape)
                            .clickable(onClick = onStopAiStream)
                            .testTag("chatComposerStop"),
                    contentAlignment = Alignment.Center,
                ) {
                    Box(
                        modifier =
                            Modifier
                                .size(36.dp)
                                .clip(CircleShape)
                                .background(PantopusColors.appSurface)
                                .border(1.5.dp, PantopusColors.error, CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        Box(
                            modifier =
                                Modifier
                                    .size(Radii.lg)
                                    .clip(RoundedCornerShape(2.dp))
                                    .background(PantopusColors.error)
                                    .semantics { contentDescription = "Stop generating" },
                        )
                    }
                }
            } else {
                Box(
                    modifier =
                        Modifier
                            .size(44.dp)
                            .clip(CircleShape)
                            .clickable(enabled = canSend, onClick = onSend)
                            .testTag("chatComposerSend"),
                    contentAlignment = Alignment.Center,
                ) {
                    // Design `.composer .send` — 36dp primary disc, arrow-up,
                    // soft primary shadow.
                    Box(
                        modifier =
                            Modifier
                                .then(
                                    if (canSend && !isLockedAction) {
                                        Modifier.shadow(
                                            elevation = 6.dp,
                                            shape = CircleShape,
                                            ambientColor = PantopusColors.primary600,
                                            spotColor = PantopusColors.primary600,
                                        )
                                    } else {
                                        Modifier
                                    },
                                )
                                .size(36.dp)
                                .clip(CircleShape)
                                .background(sendBackground(canSend = canSend, isLockedAction = isLockedAction)),
                        contentAlignment = Alignment.Center,
                    ) {
                        PantopusIconImage(
                            icon = if (isLockedAction) PantopusIcon.Lock else PantopusIcon.ArrowUp,
                            contentDescription = "Send",
                            size = 18.dp,
                            strokeWidth = 2.5f,
                            tint = if (canSend) PantopusColors.appTextInverse else PantopusColors.appTextMuted,
                        )
                    }
                    if (showsSendCost && canSend) {
                        Box(
                            modifier =
                                Modifier
                                    .align(Alignment.TopEnd)
                                    .clip(RoundedCornerShape(Radii.pill))
                                    .background(PantopusColors.appSurface)
                                    .border(1.dp, PantopusColors.primary600, RoundedCornerShape(Radii.pill))
                                    .padding(horizontal = 5.dp, vertical = 1.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                text = "-1",
                                fontSize = 9.sp,
                                fontWeight = FontWeight.ExtraBold,
                                color = PantopusColors.primary700,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun AttachmentStripView(
    attachments: List<ChatQueuedAttachment>,
    onRemove: (String) -> Unit,
) {
    Box(modifier = Modifier.fillMaxWidth().keepsKeyboard().background(PantopusColors.appSurface).testTag("chatAttachmentStrip")) {
        Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
        Row(
            modifier =
                Modifier
                    .horizontalScroll(rememberScrollState())
                    .padding(start = Spacing.s3, end = Spacing.s3, top = 10.dp, bottom = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            attachments.forEach { attachment ->
                AttachmentTile(attachment = attachment, onRemove = onRemove)
            }
        }
    }
}

/** A document sent to the assistant, inside the person's bubble: the file's icon, name and size, as a chat file shows. */
@Composable
private fun SentFileChip(
    file: ChatSentFile,
    isOut: Boolean,
    textColor: Color,
) {
    Row(
        modifier = Modifier.semantics(mergeDescendants = true) {}.testTag("chatAISentFile"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.FileText,
            contentDescription = null,
            size = 18.dp,
            tint = if (isOut) PantopusColors.appTextInverse else PantopusColors.primary600,
        )
        Column {
            Text(
                text = file.name,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                color = textColor,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            file.sizeLabel?.let { size ->
                Text(text = size, fontSize = 11.sp, color = textColor.copy(alpha = 0.75f))
            }
        }
    }
}

@Composable
private fun AttachmentTile(
    attachment: ChatQueuedAttachment,
    onRemove: (String) -> Unit,
) {
    Box(modifier = Modifier.size(64.dp)) {
        Box(
            modifier =
                Modifier
                    .matchParentSize()
                    .clip(RoundedCornerShape(Radii.lg))
                    .background(PantopusColors.appSurfaceSunken)
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg)),
            contentAlignment = Alignment.Center,
        ) {
            when (attachment.kind) {
                ChatQueuedAttachmentKind.Image -> PhotoPlaceholder(modifier = Modifier.fillMaxSize())
                ChatQueuedAttachmentKind.Document ->
                    Column(
                        modifier = Modifier.fillMaxSize().background(PantopusColors.appSurface),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center,
                    ) {
                        PantopusIconImage(
                            icon = PantopusIcon.FileText,
                            contentDescription = null,
                            size = 22.dp,
                            tint = PantopusColors.primary600,
                        )
                        Text(
                            text = attachment.filename,
                            fontSize = 9.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = PantopusColors.appTextStrong,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
            }
        }
        Box(
            modifier =
                Modifier
                    .align(Alignment.TopEnd)
                    .size(44.dp)
                    .clickable { onRemove(attachment.id) }
                    .testTag("chatAttachmentRemove_${attachment.id}"),
            contentAlignment = Alignment.TopEnd,
        ) {
            Box(
                modifier =
                    Modifier
                        .padding(top = 3.dp, end = 3.dp)
                        .size(18.dp)
                        .clip(CircleShape)
                        .background(PantopusColors.appText.copy(alpha = 0.78f)),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.X,
                    contentDescription = "Remove ${attachment.filename}",
                    size = 11.dp,
                    strokeWidth = 3f,
                    tint = PantopusColors.appTextInverse,
                )
            }
        }
    }
}

private fun sendBackground(
    canSend: Boolean,
    isLockedAction: Boolean,
): Color =
    when {
        !canSend -> PantopusColors.appSurfaceSunken
        isLockedAction -> PantopusColors.warning
        else -> PantopusColors.primary600
    }

@Composable
internal fun FanTierUpgradePromptSheet(entitlement: ChatFanEntitlement) {
    val targetTier = entitlement.requiredReplyTier ?: "Silver"
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.appSurface)
                .padding(start = Spacing.s5, end = Spacing.s5, top = Spacing.s3, bottom = Spacing.s6)
                .testTag("chatFanUpgradePromptSheet"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            Box(
                modifier = Modifier.size(44.dp).clip(CircleShape).background(PantopusColors.primary50),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(icon = PantopusIcon.Lock, contentDescription = null, size = Radii.xl2, tint = PantopusColors.primary600)
            }
            Column(verticalArrangement = Arrangement.spacedBy(3.dp), modifier = Modifier.weight(1f)) {
                Text(
                    text = "Upgrade to $targetTier",
                    fontSize = 20.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.appText,
                    modifier = Modifier.semantics { heading() },
                )
                Text(
                    text = "Your ${entitlement.currentTier} support does not unlock this reply yet.",
                    fontSize = 12.5.sp,
                    color = PantopusColors.appTextSecondary,
                )
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            FanUpgradeBenefit(icon = PantopusIcon.MessageSquare, title = "Read tier-locked replies")
            FanUpgradeBenefit(icon = PantopusIcon.ArrowUpRight, title = "Reply without the current tier gate")
            FanUpgradeBenefit(icon = PantopusIcon.Crown, title = "Keep supporting this creator")
        }
        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .height(48.dp)
                    .clip(RoundedCornerShape(Radii.lg))
                    .background(PantopusColors.primary600)
                    .clickable {}
                    .testTag("chatFanUpgradeConfirm"),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = "Upgrade membership",
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appTextInverse,
            )
        }
    }
}

@Composable
private fun FanUpgradeBenefit(
    icon: PantopusIcon,
    title: String,
) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Box(
            modifier = Modifier.size(28.dp).clip(CircleShape).background(PantopusColors.primary50),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = icon, contentDescription = null, size = 14.dp, tint = PantopusColors.primary600)
        }
        Text(
            text = title,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appTextStrong,
        )
    }
}

@Composable
private fun ErrorFrame(
    message: String,
    onRetry: () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .padding(Spacing.s6)
                .testTag("chatConversationError"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        PantopusIconImage(
            icon = PantopusIcon.AlertCircle,
            contentDescription = null,
            size = 40.dp,
            tint = PantopusColors.error,
        )
        Spacer(modifier = Modifier.size(Spacing.s3))
        Text(
            text = "Couldn't load this conversation",
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
        )
        Spacer(modifier = Modifier.size(Spacing.s2))
        Text(text = message, fontSize = 13.5.sp, color = PantopusColors.appTextSecondary)
        Spacer(modifier = Modifier.size(Spacing.s4))
        Box(
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(PantopusColors.primary600)
                    .clickable(onClick = onRetry)
                    .padding(horizontal = 22.dp)
                    .heightIn(min = 44.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = "Try again",
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appTextInverse,
            )
        }
    }
}

/** A picked file's own name ("Lease.pdf"), which the file bubble shows, or null. */
private fun Context.pickedFileName(uri: Uri): String? =
    contentResolver
        .query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
        ?.use { cursor -> if (cursor.moveToFirst()) cursor.getString(0) else null }
        ?.takeIf(String::isNotBlank)

/** Every logical attachment remains reachable, including mixed photo/video/document sends. */
@Composable
private fun ChatAttachmentRows(
    content: ChatBubbleContent,
    isOut: Boolean,
    textColor: Color,
    onOpenAttachment: ((ChatBubbleBody.Attachment) -> Unit)?,
    onOpenPhotos: ((List<String>, Int) -> Unit)?,
    onOpenUrl: (String) -> Unit,
) {
    val files = content.attachments
    val logical = files.filter { clip -> files.none { it.liveVideoFileId == clip.id && clip.livePhotoFileId == it.id } }
    Column(modifier = Modifier.widthIn(max = 240.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        logical.forEach { file ->
            val clip = files.firstOrNull { it.id == file.liveVideoFileId && it.livePhotoFileId == file.id }
            val mime = file.mimeType.orEmpty()
            val image = mime.startsWith("image/")
            val label =
                when {
                    clip != null -> "LIVE · Tap to play"
                    mime.startsWith("video/") -> "Video · Tap to play"
                    mime == "application/pdf" -> "PDF · Tap to read"
                    else -> file.originalFilename ?: "Attachment"
                }
            Column(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(Radii.md)).background(PantopusColors.appSurfaceSunken).clickable {
                    if (image && clip == null) {
                        ChatMediaUrl.resolve(file.fileUrl)?.let { onOpenPhotos?.invoke(listOf(it), 0) }
                    } else {
                        onOpenAttachment?.invoke(
                            ChatBubbleBody.Attachment(
                                filename = file.originalFilename ?: "Attachment",
                                fileUrl = file.fileUrl,
                                mimeType = file.mimeType,
                                liveVideoFileId = clip?.id,
                            ),
                        )
                    }
                }.padding(8.dp),
            ) {
                if (image) {
                    ChatMediaUrl.resolve(file.fileUrl)?.let { url ->
                        AsyncImage(
                            model = inlinePhotoRequest(url),
                            contentDescription = "Photo",
                            contentScale = ContentScale.Fit,
                            modifier = Modifier.fillMaxWidth().height(140.dp),
                        )
                    }
                }
                Text(label, color = PantopusColors.appText, fontSize = 13.sp)
            }
        }
        val caption =
            when (val body = content.body) {
                is ChatBubbleBody.Image -> body.caption
                is ChatBubbleBody.Attachment -> body.caption
                else -> null
            }
        caption?.let { LinkifiedBubbleText(text = it, isOut = isOut, textColor = textColor, onOpenUrl = onOpenUrl) }
    }
}

/** Bound picker reads before allocating media bytes; remote uploads use the same limits. */
private fun readChatAttachment(
    context: Context,
    uri: Uri,
    mime: String,
): ByteArray? =
    runCatching {
        val limit =
            when {
                mime.startsWith("video/") -> 100 * 1024 * 1024
                mime.startsWith("image/") -> 10 * 1024 * 1024
                else -> 25 * 1024 * 1024
            }
        context.contentResolver.openInputStream(uri)?.use { stream ->
            val output = java.io.ByteArrayOutputStream()
            val buffer = ByteArray(8192)
            while (true) {
                val count = stream.read(buffer)
                if (count < 0) break
                require(output.size() + count <= limit)
                output.write(buffer, 0, count)
            }
            output.toByteArray().takeIf { it.isNotEmpty() }
        }
    }.getOrNull()

/**
 * The Moment a message replies to (Pantopus Moments contract "Chat"): the line ("Replied to your Moment") and a small
 * picture of it above the bubble, on the bubble's side, or "Moment ended" with no picture once it has. While Moments
 * is on, a tap opens that Moment in the viewer; one that turns out to have ended says so here instead.
 */
@Composable
private fun MomentReplyQuote(
    quote: ChatMomentQuote,
    outgoing: Boolean,
) {
    var gone by remember(quote.momentId) { mutableStateOf(false) }
    val ended = quote.ended || gone
    val open = MomentOpenHolder.current?.takeIf { !ended }
    Column(
        modifier =
            Modifier
                .padding(bottom = Spacing.s1)
                .then(
                    if (open != null) {
                        Modifier.clickable(onClickLabel = "Open the Moment", role = Role.Button) { open(quote.momentId) { gone = true } }
                    } else {
                        Modifier
                    },
                ).testTag("chat.momentQuote")
                .semantics(mergeDescendants = true) {},
        horizontalAlignment = if (outgoing) Alignment.End else Alignment.Start,
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Text(
            text = if (gone) "Moment ended" else quote.label,
            fontSize = 12.5.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appTextSecondary,
        )
        val excerpt = quote.excerpt
        if (!ended && quote.kind == "text" && excerpt != null) {
            // A live text card: its own color with its first words, two lines at most, as wide as its words (v3.2).
            Text(
                text = excerpt,
                color = Color.White,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                lineHeight = 17.sp,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier =
                    Modifier
                        .widthIn(max = 200.dp)
                        .heightIn(min = 44.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .momentCardGradient(MomentCardBackground.fromWire(quote.background))
                        .padding(horizontal = 10.dp, vertical = Spacing.s2),
            )
        } else if (!ended) {
            Box(
                modifier =
                    Modifier
                        .size(width = 60.dp, height = 80.dp)
                        .clip(RoundedCornerShape(Radii.md))
                        .background(MomentCardBackground.fromWire(quote.background).top),
                contentAlignment = Alignment.Center,
            ) {
                // A text card has no picture: its mark on the card's color (teal from a server that doesn't say).
                PantopusIconImage(icon = PantopusIcon.CircleDashed, contentDescription = null, size = 22.dp, tint = Color.White)
                // The picture's link is signed and short-lived: memory only, never the image cache on disk.
                rememberMomentImage(quote.thumbUrl, MomentImages.thumbKey(quote.momentId))?.let { picture ->
                    AsyncImage(
                        model = picture,
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.matchParentSize(),
                    )
                }
            }
        }
    }
}

/**
 * "Send invoice" in a business's chat with a customer (money loop, Dec 3): the business's own send sheet over the chat,
 * on a named invoice with [customer] chosen. The card for the invoice reaches this chat from the server once it is sent.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ChatSendInvoiceSheet(
    businessId: String,
    customer: ChatInvoiceCustomer,
    onDismiss: () -> Unit,
    onOpenPayouts: () -> Unit,
    onNotice: (String) -> Unit,
    send: SendMoneyViewModel = hiltViewModel(key = "chatSendInvoice"),
) {
    val canOpenPayouts by send.boundCanOpenPayouts.collectAsStateWithLifecycle()
    LaunchedEffect(businessId, customer) {
        send.bind(businessId)
        send.open(
            SendTab.Named,
            prefill = InvoiceRecipientDto(id = customer.userId, name = customer.name, username = "", relation = "messaged"),
        )
    }
    LaunchedEffect(send) { send.sent.collect { onNotice(it) } }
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

/** Which of a money card's lasting actions is waiting for a yes. */
private sealed interface MoneyConfirm {
    val invoiceId: String

    data class Decline(override val invoiceId: String) : MoneyConfirm

    data class Cancel(override val invoiceId: String) : MoneyConfirm

    data class Refund(override val invoiceId: String) : MoneyConfirm
}

@Composable
private fun MoneyConfirmDialog(
    confirm: MoneyConfirm,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    val (title, body, action) =
        when (confirm) {
            is MoneyConfirm.Decline -> Triple("Decline this request?", "They'll see that you declined it.", "Decline")
            is MoneyConfirm.Cancel -> Triple("Cancel this request?", "They won't be able to pay it any more.", "Cancel request")
            is MoneyConfirm.Refund ->
                Triple("Refund this payment?", "All of it goes back to their card. This can't be undone.", "Refund")
        }
    AlertDialog(
        onDismissRequest = onDismiss,
        modifier = Modifier.testTag("chatMoneyCard.confirm"),
        title = { Text(title) },
        text = { Text(body) },
        confirmButton = {
            TextButton(onClick = onConfirm, modifier = Modifier.testTag("chatMoneyCard.confirm.yes")) { Text(action) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Not now") } },
    )
}
