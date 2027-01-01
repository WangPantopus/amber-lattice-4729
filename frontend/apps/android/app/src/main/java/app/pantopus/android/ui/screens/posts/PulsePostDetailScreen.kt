@file:Suppress("LongMethod", "LongParameterList", "MagicNumber", "PackageNaming", "TooManyFunctions", "CyclomaticComplexMethod")

package app.pantopus.android.ui.screens.posts

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.ai.AIScreenContext
import app.pantopus.android.data.api.models.posts.BusinessReplyAttachmentRequest
import app.pantopus.android.data.api.models.posts.BusinessReplyOptionDto
import app.pantopus.android.data.api.models.posts.PostDetailDto
import app.pantopus.android.data.api.models.posts.PostReactionEmoji
import app.pantopus.android.data.businesses.BusinessBeaconSource
import app.pantopus.android.data.plans.PlanFormat
import app.pantopus.android.data.posts.BusinessReplyRules
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.RefreshFailedLine
import app.pantopus.android.ui.components.RefreshNotice
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.components.rememberShareTextWithCompletion
import app.pantopus.android.ui.screens.businesses.BusinessActionLink
import app.pantopus.android.ui.screens.businesses.BusinessActionRoutes
import app.pantopus.android.ui.screens.businesses.rememberBusinessActionOpener
import app.pantopus.android.ui.screens.compose.pulse.PulseComposePurpose
import app.pantopus.android.ui.screens.compose.pulse.PulseLostFoundContactPref
import app.pantopus.android.ui.screens.compose.pulse.PulseLostFoundKind
import app.pantopus.android.ui.screens.compose.pulse.PulseSafetyAlertKind
import app.pantopus.android.ui.screens.feed.pulse.PULSE_ACTION_TOAST_MILLIS
import app.pantopus.android.ui.screens.feed.pulse.PostStatusPill
import app.pantopus.android.ui.screens.feed.pulse.PulseEventDetails
import app.pantopus.android.ui.screens.feed.pulse.PulsePostCopy
import app.pantopus.android.ui.screens.feed.pulse.PulsePostKind
import app.pantopus.android.ui.screens.feed.pulse.PulseQuotedPostCard
import app.pantopus.android.ui.screens.feed.pulse.PulseRepostChooserSheet
import app.pantopus.android.ui.screens.feed.pulse.PulseToastAction
import app.pantopus.android.ui.screens.feed.pulse.aroundTopicTitle
import app.pantopus.android.ui.screens.feed.pulse.pulseEventDetails
import app.pantopus.android.ui.screens.feed.pulse.pulseStory
import app.pantopus.android.ui.screens.feed.pulse.toastButton
import app.pantopus.android.ui.screens.inbox.items.SendInChat
import app.pantopus.android.ui.screens.insights.OwnInsights
import app.pantopus.android.ui.screens.pennames.PenNameCardSheet
import app.pantopus.android.ui.screens.pennames.PenNameChoiceViewModel
import app.pantopus.android.ui.screens.pennames.PenNameCopy
import app.pantopus.android.ui.screens.pennames.PenNameMarks
import app.pantopus.android.ui.screens.pennames.PenNameOnlyYouLine
import app.pantopus.android.ui.screens.pennames.PenNamePicture
import app.pantopus.android.ui.screens.pennames.PenNamePostAsRow
import app.pantopus.android.ui.screens.pennames.PenNamePostAsUi
import app.pantopus.android.ui.screens.pennames.PenNameSetupSheet
import app.pantopus.android.ui.screens.pennames.PenNameVoice
import app.pantopus.android.ui.screens.profile.ProfilePinCopy
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailShell
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBarAction
import app.pantopus.android.ui.screens.shared.content_detail.bodies.BodyReactionsBody
import app.pantopus.android.ui.screens.shared.content_detail.bodies.PostCommentRow
import app.pantopus.android.ui.screens.shared.content_detail.ctas.InlineReplyCta
import app.pantopus.android.ui.screens.shared.content_detail.headers.PostAuthorHeader
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

/** Report reasons mirrored from the iOS reasons dialog. */
private val reportReasons =
    listOf(
        "spam" to "Spam",
        "harassment" to "Harassment",
        "inappropriate" to "Inappropriate content",
        "misinformation" to "Misinformation",
        "safety" to "Safety concern",
        "other" to "Other",
    )

/**
 * An Event's when and where ("Sunday, Oct 18 · 7:00–9:00 PM", the place), as the web post page shows them;
 * null for other posts.
 */
internal fun eventDetails(post: PostDetailDto): PulseEventDetails? =
    pulseEventDetails(post.postType, post.eventDate, post.eventEndDate, post.eventVenue, post.isPlanPost, long = true)

/** A Deal’s business and expiry, matching the web detail’s calendar date. */
internal fun dealDetailLine(post: PostDetailDto): String? {
    if (post.postType != "deal") return null
    val business = post.dealBusinessName?.trim()?.takeIf { it.isNotEmpty() }
    val expiry =
        PlanFormat.instant(post.dealExpiresAt)
            ?.atZone(ZoneOffset.UTC)
            ?.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM))
            ?.let { "Expires $it" }
    return listOfNotNull(business, expiry).joinToString(" · ").ifEmpty { null }
}

/** What a Heads-up warns of. [newNames]: "Heads-up · Road hazard", as its card says it; nothing for "Other". */
internal fun alertDetailLine(
    post: PostDetailDto,
    newNames: Boolean = false,
): String? {
    if (post.postType != "alert") return null
    if (newNames) {
        val kind = PulsePostKind.of(post)
        return kind.line(answers = 0, going = 0).takeIf { it != kind.name }
    }
    val kind = post.safetyAlertKind?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    return "Alert type: ${PulseSafetyAlertKind.labelFor(kind)}"
}

/**
 * "Lost · Contact: Phone 5555550123" for a Lost & Found post, as the web card and post page show it;
 * null for other posts. The contact is stored as `dm`, `comment`, `phone` or `phone|<digits>`.
 */
internal fun lostFoundDetailLine(post: PostDetailDto): String? {
    if (post.postType != "lost_found") return null
    val kind = PulseLostFoundKind.entries.firstOrNull { it.key == post.lostFoundType }?.label
    val contact =
        post.lostFoundContactPref?.let { stored ->
            val pref = PulseLostFoundContactPref.entries.firstOrNull { it.key == stored.substringBefore('|') }
            val number = stored.substringAfter('|', "")
            when {
                pref == null -> null
                pref == PulseLostFoundContactPref.Phone && number.isNotEmpty() -> "Contact: ${pref.label} $number"
                else -> "Contact: ${pref.label}"
            }
        }
    return listOfNotNull(kind, contact).joinToString(" · ").ifEmpty { null }
}

/**
 * Pulse post detail screen. ViewModel reads the post id via the
 * nav-backstack [androidx.lifecycle.SavedStateHandle].
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PulsePostDetailScreen(
    onBack: () -> Unit,
    onOpenProfile: (String) -> Unit = {},
    onEdit: (String) -> Unit = {},
    /** "Nearby Providers" tap-through. Carries the business *username*. */
    onOpenBusiness: (String) -> Unit = {},
    /** Wave F: a business's name on a reply (a Pulse reply), so its page counts the visit as from there. */
    onOpenBusinessFromReply: (String) -> Unit = onOpenBusiness,
    /** Where the action chip on a business's reply leads (Wave B). */
    businessActions: BusinessActionRoutes = BusinessActionRoutes(),
    onContentLoaded: () -> Unit = {},
    /** Ask Pantopus about this post (AI assistant phase 1); null hides the button. */
    onAsk: ((AIScreenContext) -> Unit)? = null,
    /** Plans is on for the person, so Ask on an event that hasn't ended offers "Make this a plan". */
    plansOn: Boolean = false,
    /** Opens another post's page: the post this one quotes. */
    onOpenPost: (String) -> Unit = {},
    /** "Repost with your words": the composer with this post quoted. Null leaves it out of the Repost chooser. */
    onQuotePost: ((String) -> Unit)? = null,
    /** "View" on the "Saved." toast: My posts on its Saved tab. Null leaves the toast without it. */
    onOpenSavedPosts: (() -> Unit)? = null,
    /** Opened to reply (a card's "Reply" on Today's Around you): the reply box is ready to type in. */
    focusReply: Boolean = false,
    /** The new Pulse is on for the person: the kind goes by its name there ([PulsePostKind]). */
    newNames: Boolean = false,
    viewModel: PulsePostDetailViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val refreshing by viewModel.refreshing.collectAsStateWithLifecycle()
    val refreshNotice by viewModel.refreshNotice.collectAsStateWithLifecycle()
    app.pantopus.android.core.perf.ReportContentShown("post", state is PulsePostDetailUiState.Loaded)
    val composer by viewModel.composerText.collectAsStateWithLifecycle()
    val isSending by viewModel.isSendingComment.collectAsStateWithLifecycle()
    val toast by viewModel.toastMessage.collectAsStateWithLifecycle()
    val toastAction by viewModel.toastAction.collectAsStateWithLifecycle()
    val showsOverflow by viewModel.showsOverflowMenu.collectAsStateWithLifecycle()
    val confirmingClose by viewModel.confirmingClose.collectAsStateWithLifecycle()
    val didDelete by viewModel.didDeletePost.collectAsStateWithLifecycle()
    val likePending by viewModel.likePending.collectAsStateWithLifecycle()
    val savePending by viewModel.savePending.collectAsStateWithLifecycle()
    val isSaved by viewModel.isSaved.collectAsStateWithLifecycle()
    val isReposted by viewModel.isReposted.collectAsStateWithLifecycle()
    val replyTarget by viewModel.replyTarget.collectAsStateWithLifecycle()
    val nearbyProviders by viewModel.nearbyProviders.collectAsStateWithLifecycle()
    val commentsLoading by viewModel.commentsLoading.collectAsStateWithLifecycle()
    val businessReplyOptions by viewModel.businessReplyOptions.collectAsStateWithLifecycle()
    val selectedReplyBusinessId by viewModel.selectedReplyBusinessId.collectAsStateWithLifecycle()
    val selectedReplyAttachment by viewModel.selectedReplyAttachment.collectAsStateWithLifecycle()
    val openAction = rememberBusinessActionOpener(businessActions, onProblem = viewModel::showProblem)

    // Saveable, so an open Report, Delete or reply Delete dialog survives a theme, font-size or rotation change.
    var showsReportReasons by rememberSaveable { mutableStateOf(false) }
    var showsDeleteConfirm by rememberSaveable { mutableStateOf(false) }
    var commentPendingDeleteId by rememberSaveable { mutableStateOf<String?>(null) }
    var commentPendingReportId by rememberSaveable { mutableStateOf<String?>(null) }
    var showsRepostChooser by rememberSaveable { mutableStateOf(false) }
    // Made-up names: the small card a name opens (its id; whether it is the post's own, which Report covers), and the
    // reply box's "Post as".
    var openPenNameId by rememberSaveable { mutableStateOf<String?>(null) }
    var penNameIsPostAuthor by rememberSaveable { mutableStateOf(false) }
    val replyChoice: PenNameChoiceViewModel = hiltViewModel(key = "replyPenName")
    val replyPostAs by replyChoice.postAs.collectAsStateWithLifecycle()
    val replySetupOpen by replyChoice.setupOpen.collectAsStateWithLifecycle()
    val penNameNeeded by viewModel.penNameNeeded.collectAsStateWithLifecycle()
    LaunchedEffect(state) {
        val loaded = (state as? PulsePostDetailUiState.Loaded)?.content ?: return@LaunchedEffect
        // The server says where a reply may carry a made-up name (`takes_made_up_name_reply`).
        if (loaded.post.isRemovedByModerator || loaded.post.takesMadeUpNameReply != true) return@LaunchedEffect
        replyChoice.load()
        // One voice per conversation: once the person is in it, the reply box keeps that name.
        replyChoice.fixVoice(loaded.replyVoice)
    }
    LaunchedEffect(replyPostAs) { viewModel.setReplyUnderPenName(replyPostAs?.isMadeUp == true) }
    LaunchedEffect(penNameNeeded) {
        if (penNameNeeded) {
            replyChoice.needName()
            viewModel.consumePenNameNeeded()
        }
    }

    LifecycleResumeEffect(Unit) {
        viewModel.load()
        onPauseOrDispose { }
    }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            viewModel.postChanges.collect { viewModel.refetchInPlace() }
        }
    }
    LaunchedEffect(Unit) {
        viewModel.loadNearbyProviders()
        viewModel.loadBusinessReplyOptions()
    }
    LaunchedEffect(state) {
        val shown = state
        // Gone, or not theirs to see, has arrived too: opening it again at the next launch wouldn't help.
        if (shown is PulsePostDetailUiState.Loaded || (shown is PulsePostDetailUiState.Error && !shown.retryable)) onContentLoaded()
    }

    LaunchedEffect(didDelete) {
        if (didDelete) onBack()
    }

    // "View" on the "Saved." toast (contract §5), where there is a My posts to open.
    val shownToastAction =
        toastAction
            ?.takeIf { onOpenSavedPosts != null }
            .toastButton(toast) { action ->
                viewModel.dismissToast()
                if (action == PulseToastAction.ViewSaved) onOpenSavedPosts?.invoke()
            }
    LaunchedEffect(toast, toastAction) {
        if (toast != null) {
            // A toast with a button stays long enough to reach it.
            delay(if (shownToastAction != null) PULSE_ACTION_TOAST_MILLIS else 2_500L)
            viewModel.dismissToast()
        }
    }

    val shareTextWithCompletion = rememberShareTextWithCompletion()

    fun launchShareSheet() {
        viewModel.shareExternally { url, onCompleted ->
            lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) && shareTextWithCompletion(url, onCompleted)
        }
    }

    PullToRefreshBox(
        isRefreshing = refreshing,
        onRefresh = viewModel::refresh,
        modifier = Modifier.fillMaxSize().background(PantopusColors.appBg),
    ) {
        when (val s = state) {
            PulsePostDetailUiState.Loading -> LoadingLayout(onBack = onBack)
            is PulsePostDetailUiState.Error ->
                ErrorLayout(
                    message = s.message,
                    onRetry = if (s.retryable) ({ viewModel.refresh() }) else null,
                    onBack = onBack,
                )
            is PulsePostDetailUiState.Loaded -> {
                val content = s.content
                PulsePostDetailLoadedContent(
                    content = content,
                    isOwnPost = viewModel.isOwner,
                    actionPending = likePending || savePending,
                    refreshNotice = refreshNotice,
                    composerText = composer,
                    onComposerTextChange = { viewModel.setComposerText(it) },
                    isSending = isSending,
                    topBarAction =
                        ContentDetailTopBarAction(
                            icon = PantopusIcon.MoreHorizontal,
                            contentDescription = "Post options",
                            onClick = { viewModel.openOverflowMenu() },
                        ),
                    // Only its author still sees a post a moderator removed, so nothing offers to spread it.
                    topBarSecondaryAction =
                        if (!content.post.canSendInChat) {
                            null
                        } else {
                            ContentDetailTopBarAction(
                                icon = PantopusIcon.Share,
                                contentDescription = "Share post",
                                menu =
                                    listOfNotNull(
                                        "Send in a chat" to { SendInChat.open("post", content.post.id) },
                                        ("Share link" to { launchShareSheet() }).takeIf { content.post.canShareExternally },
                                    ),
                                onClick = {},
                            )
                        },
                    topBarTertiaryAction =
                        onAsk?.let { ask ->
                            ContentDetailTopBarAction(
                                icon = PantopusIcon.Sparkles,
                                contentDescription = "Ask Pantopus",
                                onClick = {
                                    val makesPlan = plansOn && isEventAhead(content.post)
                                    ask(AIScreenContext.post(content.post.id, postAskLabel(content.post), makesPlan))
                                },
                                testTag = "postAskPantopus",
                                tint = PantopusColors.magic,
                            )
                        },
                    onBack = onBack,
                    onOpenProfile = onOpenProfile,
                    nearbyProviders = nearbyProviders,
                    onOpenBusiness = onOpenBusiness,
                    onOpenBusinessFromReply = onOpenBusinessFromReply,
                    onReactionTap = { viewModel.tapReaction() },
                    onChooseReaction = viewModel::chooseReaction,
                    onSendTap = { viewModel.sendComment() },
                    ownName = viewModel.ownName,
                    ownPictureUrl = viewModel.ownPictureUrl,
                    onShowMoreReplies = { viewModel.showMoreReplies() },
                    replyingToName = replyTarget?.authorName,
                    onCancelReply = { viewModel.cancelReply() },
                    onCommentReply = { row -> viewModel.beginReply(row.id, row.authorName) },
                    onCommentLike = { row -> viewModel.toggleCommentLike(row.id) },
                    onCommentDelete = { row -> commentPendingDeleteId = row.id },
                    onCommentReport = { row -> commentPendingReportId = row.id },
                    commentsLoading = commentsLoading,
                    onOpenQuoted = { quotedId ->
                        viewModel.seedQuotedPost(quotedId)
                        onOpenPost(quotedId)
                    },
                    focusReply = focusReply,
                    // Already in the conversation under their own name: replies go out under it, as before.
                    replyPostAs = replyPostAs?.takeIf { it.fixedBy != PenNameVoice.Own && content.post.takesMadeUpNameReply == true },
                    onChooseReplyPostAs = replyChoice::choose,
                    onOpenPenName = { id, isPostAuthor ->
                        penNameIsPostAuthor = isPostAuthor
                        openPenNameId = id
                    },
                    businessReplyOptions = businessReplyOptions,
                    selectedReplyBusinessId = selectedReplyBusinessId,
                    selectedReplyAttachment = selectedReplyAttachment,
                    onSelectReplyBusiness = viewModel::selectReplyBusiness,
                    onSelectReplyAttachment = viewModel::selectReplyAttachment,
                    onOpenAction = openAction,
                    newNames = newNames,
                )
            }
        }
        toast?.let { message ->
            // Tinted by kind: a report sent, an Ask kept open or closed, a save or a repost is good news; the rest are
            // failures.
            Toast(
                message =
                    ToastMessage(
                        text = message,
                        kind = if (message in POST_DETAIL_SUCCESS_TOASTS) ToastKind.Success else ToastKind.Error,
                    ),
                modifier = Modifier.align(Alignment.BottomCenter).imePadding().padding(bottom = 100.dp),
                action = shownToastAction,
            )
        }
    }

    if (showsRepostChooser) {
        PulseRepostChooserSheet(
            isReposted = isReposted,
            onToggleRepost = {
                showsRepostChooser = false
                viewModel.toggleRepost()
            },
            onQuote =
                onQuotePost?.let { quote ->
                    {
                        showsRepostChooser = false
                        (state as? PulsePostDetailUiState.Loaded)?.let { quote(it.content.post.id) }
                    }
                },
            onDismiss = { showsRepostChooser = false },
        )
    }

    if (showsOverflow) {
        val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet(
            onDismissRequest = { viewModel.dismissOverflowMenu() },
            sheetState = sheetState,
        ) {
            Column(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState())
                        .padding(Spacing.s4),
                verticalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                Text(
                    text = "Post options",
                    fontSize = 20.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = PantopusColors.appText,
                )
                OverflowAction(
                    label = if (isSaved) PulsePostCopy.REMOVE_SAVED_LABEL else PulsePostCopy.SAVE_LABEL,
                    testTag = "pulsePostDetail-save",
                ) {
                    viewModel.dismissOverflowMenu()
                    viewModel.toggleSave()
                }
                val loaded = (state as? PulsePostDetailUiState.Loaded)?.content
                val isRemoved = loaded?.post?.isRemovedByModerator == true
                // Not on their own post under a made-up name, as on its card (PulsePostCardContent.canRepost).
                if (!isRemoved && (isReposted || loaded?.madeUp?.isYou != true)) {
                    // Opens the Repost chooser (contract §2).
                    OverflowAction(
                        label = if (isReposted) PulsePostCopy.UNDO_REPOST else PulsePostCopy.REPOST,
                        testTag = "pulsePostDetail-repost",
                    ) {
                        viewModel.dismissOverflowMenu()
                        showsRepostChooser = true
                    }
                }
                if (viewModel.canKeepOpen) {
                    OverflowAction(label = "Keep open 7 more days", testTag = "pulseAskKeepOpen") { viewModel.keepOpen() }
                }
                if (viewModel.canCloseAsk) {
                    OverflowAction(label = "Close", testTag = "pulseAskClose") { viewModel.beginCloseAsk() }
                }
                viewModel.profilePinned?.let { pinned ->
                    OverflowAction(
                        label = if (pinned) ProfilePinCopy.UNPIN else ProfilePinCopy.PIN,
                        testTag = "pulsePostDetail-profilePin",
                    ) { viewModel.toggleProfilePin() }
                }
                if (viewModel.isOwner && loaded != null) {
                    OverflowAction(label = "View insights", testTag = "pulsePostDetail-insights") {
                        viewModel.dismissOverflowMenu()
                        OwnInsights.open("${if (viewModel.isPlanPost) "plan" else "post"}/${loaded.post.id}")
                    }
                }
                if (viewModel.isOwner && viewModel.isPlanPost) {
                    // A plan's own post changes or is cancelled from its plan, which tells everyone.
                    OverflowAction(label = "Open plan", testTag = "pulsePostDetail-openPlan") { viewModel.openPlan() }
                } else if (viewModel.isOwner) {
                    OverflowAction(label = "Edit post", testTag = "pulsePostDetail-edit") {
                        viewModel.dismissOverflowMenu()
                        (state as? PulsePostDetailUiState.Loaded)?.let { onEdit(it.content.post.id) }
                    }
                    OverflowAction(
                        label = "Delete post",
                        testTag = "pulsePostDetail-delete",
                        isDestructive = true,
                    ) {
                        viewModel.dismissOverflowMenu()
                        showsDeleteConfirm = true
                    }
                } else {
                    OverflowAction(
                        label = "Report post",
                        testTag = "pulsePostDetail-report",
                        isDestructive = true,
                    ) {
                        viewModel.dismissOverflowMenu()
                        showsReportReasons = true
                    }
                }
                OverflowAction(label = "Cancel", testTag = "pulsePostDetail-overflowCancel") {
                    viewModel.dismissOverflowMenu()
                }
            }
        }
    }

    openPenNameId?.let { id ->
        PenNameCardSheet(
            penNameId = id,
            // Report is the post's own; replies have no report under any name.
            onReport = if (penNameIsPostAuthor && !viewModel.isOwner) ({ showsReportReasons = true }) else null,
            onDismiss = { openPenNameId = null },
        )
    }
    if (replySetupOpen) {
        PenNameSetupSheet(replace = false, onDone = replyChoice::onTaken, onDismiss = replyChoice::dismissSetup)
    }

    if (showsReportReasons) {
        AlertDialog(
            onDismissRequest = { showsReportReasons = false },
            title = { Text("Report this post?") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                    reportReasons.forEach { (key, label) ->
                        TextButton(
                            onClick = {
                                showsReportReasons = false
                                viewModel.reportPost(key)
                            },
                            modifier =
                                Modifier
                                    .fillMaxWidth()
                                    .testTag("pulsePostDetail-reportReason-$key"),
                        ) {
                            Text(label, color = PantopusColors.appText)
                        }
                    }
                }
            },
            confirmButton = {},
            dismissButton = {
                TextButton(onClick = { showsReportReasons = false }) { Text("Cancel") }
            },
        )
    }

    if (confirmingClose) {
        AlertDialog(
            onDismissRequest = { viewModel.cancelCloseAsk() },
            title = { Text("Close this question?") },
            text = { Text("It leaves Pulse. You can restore it from My posts.") },
            confirmButton = {
                TextButton(
                    onClick = { viewModel.closeAsk() },
                    modifier = Modifier.testTag("pulseAskCloseConfirm"),
                ) {
                    Text("Close", color = PantopusColors.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { viewModel.cancelCloseAsk() }) { Text("Cancel") }
            },
        )
    }

    if (showsDeleteConfirm) {
        AlertDialog(
            onDismissRequest = { showsDeleteConfirm = false },
            title = { Text("Delete this post?") },
            text = { Text("This can't be undone.") },
            confirmButton = {
                TextButton(
                    onClick = {
                        showsDeleteConfirm = false
                        viewModel.deletePost()
                    },
                    modifier = Modifier.testTag("pulsePostDetail-deleteConfirm"),
                ) {
                    Text("Delete", color = PantopusColors.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { showsDeleteConfirm = false }) { Text("Cancel") }
            },
        )
    }

    commentPendingReportId?.let { pendingId ->
        AlertDialog(
            onDismissRequest = { commentPendingReportId = null },
            title = { Text("Report this reply?") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                    reportReasons.forEach { (key, label) ->
                        TextButton(
                            onClick = {
                                commentPendingReportId = null
                                viewModel.reportComment(pendingId, key)
                            },
                            modifier =
                                Modifier
                                    .fillMaxWidth()
                                    .testTag("pulsePostDetail-commentReportReason-$key"),
                        ) {
                            Text(label, color = PantopusColors.appText)
                        }
                    }
                }
            },
            confirmButton = {},
            dismissButton = {
                TextButton(onClick = { commentPendingReportId = null }) { Text("Cancel") }
            },
        )
    }

    commentPendingDeleteId?.let { pendingId ->
        AlertDialog(
            onDismissRequest = { commentPendingDeleteId = null },
            title = { Text("Delete this reply?") },
            text = { Text("This can't be undone.") },
            confirmButton = {
                TextButton(
                    onClick = {
                        viewModel.deleteComment(pendingId)
                        commentPendingDeleteId = null
                    },
                    modifier = Modifier.testTag("pulsePostDetail-commentDeleteConfirm"),
                ) {
                    Text("Delete", color = PantopusColors.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { commentPendingDeleteId = null }) { Text("Cancel") }
            },
        )
    }
}

@Composable
private fun OverflowAction(
    label: String,
    testTag: String,
    isDestructive: Boolean = false,
    onClick: () -> Unit,
) {
    TextButton(
        onClick = onClick,
        modifier =
            Modifier
                .fillMaxWidth()
                .testTag(testTag),
    ) {
        Text(
            text = label,
            fontSize = 14.sp,
            fontWeight = FontWeight.Medium,
            color = if (isDestructive) PantopusColors.error else PantopusColors.appText,
            // A label that wraps at large text stays centered like the others.
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
fun PulsePostDetailLoadedContent(
    content: PulsePostDetailContent,
    composerText: String,
    onComposerTextChange: (String) -> Unit,
    isSending: Boolean,
    isOwnPost: Boolean = false,
    actionPending: Boolean = false,
    topBarAction: ContentDetailTopBarAction? = null,
    topBarSecondaryAction: ContentDetailTopBarAction? = null,
    topBarTertiaryAction: ContentDetailTopBarAction? = null,
    onBack: () -> Unit = {},
    onOpenProfile: (String) -> Unit = {},
    /** Organically matched local businesses — empty hides the card. */
    nearbyProviders: List<NearbyProviderRow> = emptyList(),
    onOpenBusiness: (String) -> Unit = {},
    onOpenBusinessFromReply: (String) -> Unit = onOpenBusiness,
    /** An Event's Going. */
    onReactionTap: () -> Unit = {},
    /** An emoji tapped under the post (a chip, or the picker's). */
    onChooseReaction: (PostReactionEmoji) -> Unit = {},
    onSendTap: () -> Unit = {},
    /** Whoever is signed in, as the reply box shows them: their picture, or the letters of their own name. */
    ownName: String = "You",
    ownPictureUrl: String? = null,
    onShowMoreReplies: () -> Unit = {},
    replyingToName: String? = null,
    onCancelReply: () -> Unit = {},
    onCommentReply: ((PostCommentRow) -> Unit)? = null,
    onCommentLike: ((PostCommentRow) -> Unit)? = null,
    onCommentDelete: ((PostCommentRow) -> Unit)? = null,
    onCommentReport: ((PostCommentRow) -> Unit)? = null,
    /** Instant Screens: the post shows from its feed card while its comments load. */
    commentsLoading: Boolean = false,
    refreshNotice: RefreshNotice? = null,
    /** Opens the quoted post's page, with its id; null leaves the quoted card still. */
    onOpenQuoted: ((String) -> Unit)? = null,
    /** Opened to reply: the reply box takes the keyboard when it first shows. */
    focusReply: Boolean = false,
    /** "Post as" above the reply box (made-up names); null hides it. */
    replyPostAs: PenNamePostAsUi? = null,
    onChooseReplyPostAs: (PenNameVoice) -> Unit = {},
    /** A made-up name's photo or name was tapped: its id, and whether it is the post's own author. */
    onOpenPenName: (String, Boolean) -> Unit = { _, _ -> },
    /** Wave B: verified businesses eligible to reply publicly on this Pulse post. */
    businessReplyOptions: List<BusinessReplyOptionDto> = emptyList(),
    selectedReplyBusinessId: String? = null,
    selectedReplyAttachment: BusinessReplyAttachmentRequest? = null,
    onSelectReplyBusiness: (String?) -> Unit = {},
    onSelectReplyAttachment: (BusinessReplyAttachmentRequest?) -> Unit = {},
    /** The action chip on a business's reply was tapped. */
    onOpenAction: (BusinessActionLink) -> Unit = {},
    /** The kind by the new Pulse's name for it ([PulsePostKind]); false keeps the older Pulse's. */
    newNames: Boolean = false,
) {
    // A story Today's Around you posted for an outlet: the page names the outlet and sets the headline apart from the
    // outlet's summary, as its card does. Null for every other post.
    val story = pulseStory(content.post.content, content.post.lifecycleMetadata?.sourceName, content.post.lifecycleMetadata?.aroundYou)
    ContentDetailShell(
        title = "Post",
        onBack = onBack,
        topBarAction = topBarAction,
        topBarSecondaryAction = topBarSecondaryAction,
        topBarTertiaryAction = topBarTertiaryAction,
        cta = { InlineReplyCta() },
        header = {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s4)) {
                refreshNotice?.let { RefreshFailedLine(it, Modifier.padding(horizontal = Spacing.s4)) }
                if (content.post.isRemovedByModerator) {
                    RemovedPostNotice(modifier = Modifier.padding(horizontal = Spacing.s4))
                }
                val businessAuthor = content.post.creator?.takeIf { it.identityType == "business" }
                val outlet = story?.outlet
                val madeUp = content.madeUp
                PostAuthorHeader(
                    // The writer's own made-up name says "(you)".
                    displayName =
                        outlet
                            ?: madeUp?.takeIf { it.isYou }?.let { PenNameCopy.you(content.authorDisplayName) }
                            ?: content.authorDisplayName,
                    avatarUrl = content.authorAvatarUrl,
                    isVerified = content.authorVerified,
                    identity = content.authorIdentity,
                    // The outlet published it; the curator account only brought it here.
                    timeAndLocality =
                        if (outlet != null) "via ${content.authorDisplayName} · ${content.timeAndLocality}" else content.timeAndLocality,
                    intent = content.intent,
                    intentLabel =
                        if (newNames) {
                            PulsePostKind.of(content.post).name
                        } else {
                            aroundTopicTitle(content.post.lifecycleMetadata?.aroundYou)
                                ?: PulseComposePurpose.entries.firstOrNull { it.postType == content.post.postType }?.label
                                ?: content.intent.label
                        },
                    // A business author opens its page, and only while it has a published one (the web links none).
                    onAvatarTap =
                        if (madeUp != null) {
                            // A made-up name opens its small card, never a profile.
                            { onOpenPenName(madeUp.penNameId, true) }
                        } else if (outlet != null) {
                            null
                        } else if (businessAuthor != null) {
                            businessAuthor.businessPageId?.let { businessId -> { onOpenBusiness(businessId) } }
                        } else {
                            { onOpenProfile(content.post.userId) }
                        },
                    momentsUserId =
                        when {
                            madeUp != null || outlet != null -> null
                            businessAuthor != null -> businessAuthor.businessPageId
                            else -> content.post.userId
                        },
                    placeIcon = PantopusIcon.FileText.takeIf { outlet != null },
                    avatar = madeUp?.let { { PenNamePicture(url = content.authorAvatarUrl, size = 44.dp) } },
                    subline =
                        madeUp?.let {
                            {
                                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                    PenNameMarks(verifiedHome = it.verifiedHome, testTagSuffix = "detail", meta = content.timeAndLocality)
                                    if (it.isYou) PenNameOnlyYouLine(testTagSuffix = "detail")
                                }
                            }
                        },
                    avatarTapLabel = madeUp?.let { "Open the made-up name ${content.authorDisplayName}" },
                )
                content.status?.let { status ->
                    PostStatusPill(
                        status = status,
                        postId = content.post.id,
                        modifier = Modifier.padding(horizontal = Spacing.s4),
                    )
                }
                content.post.title?.trim()?.takeIf { it.isNotEmpty() }?.let { title ->
                    Text(
                        text = title,
                        style = PantopusTextStyle.h3,
                        color = PantopusColors.appText,
                        modifier =
                            Modifier
                                .padding(horizontal = Spacing.s4)
                                .semantics { heading() }
                                .testTag("pulsePostDetail-title"),
                    )
                }
                if (actionPending) {
                    Text(
                        "Pending",
                        color = PantopusColors.appTextSecondary,
                        modifier = Modifier.padding(horizontal = Spacing.s4).testTag("postActionPending"),
                    )
                }
            }
        },
        body = {
            val selectedBizOption = selectedReplyBusinessId?.let { id -> businessReplyOptions.firstOrNull { it.businessId == id } }
            val aboveSlot: (@Composable () -> Unit)? =
                when {
                    businessReplyOptions.isNotEmpty() -> {
                        {
                            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                                BusinessReplyComposerControls(
                                    options = businessReplyOptions,
                                    selectedBusinessId = selectedReplyBusinessId,
                                    selectedAttachment = selectedReplyAttachment,
                                    composerLength = composerText.trim().length,
                                    isFollowup = replyingToName != null,
                                    onSelectBusiness = onSelectReplyBusiness,
                                    onSelectAttachment = onSelectReplyAttachment,
                                )
                                if (selectedBizOption == null) {
                                    replyPostAs?.let { row -> PenNamePostAsRow(state = row, onChoose = onChooseReplyPostAs) }
                                }
                            }
                        }
                    }
                    replyPostAs != null -> {
                        { PenNamePostAsRow(state = replyPostAs, onChoose = onChooseReplyPostAs) }
                    }
                    else -> null
                }
            BodyReactionsBody(
                body = story?.summary ?: content.post.content,
                headline = story?.headline,
                composerPlaceholder =
                    when {
                        selectedBizOption != null -> "Reply as ${selectedBizOption.name}…"
                        story != null -> "What do you think? People around here can read your reply…"
                        else -> null
                    },
                focusComposer = focusReply,
                detailLine =
                    dealDetailLine(content.post)
                        ?: lostFoundDetailLine(content.post)
                        ?: alertDetailLine(content.post, newNames),
                eventDetails = eventDetails(content.post),
                source = content.post.source,
                // "Pulse, reinvented" (PHASE-6 O): beside its picture in the new Pulse's window, the page leaves the media to it.
                media = if (app.pantopus.android.ui.screens.feed.reinvented.window.LocalPostPicture.current) emptyList() else content.media,
                intent = content.intent,
                reactions = content.reactions,
                onReactionTap = onReactionTap,
                onChooseReaction = onChooseReaction,
                composerAvatarUrl = ownPictureUrl,
                composerAvatarName = ownName,
                composerText = composerText,
                onComposerTextChange = onComposerTextChange,
                isSending = isSending,
                onSendTap = onSendTap,
                comments = content.comments,
                postedRecently = content.postedWithinHour,
                isOwnPost = isOwnPost,
                hiddenReplyCount = content.hiddenReplyCount,
                onShowMoreReplies = onShowMoreReplies,
                onCommentAvatarTap = onOpenProfile,
                onCommentBusinessTap = onOpenBusinessFromReply,
                onCommentActionTap = { row, attachment ->
                    (attachment.businessId ?: row.authorUserId)?.let { businessId ->
                        onOpenAction(
                            BusinessActionLink(
                                type = attachment.type,
                                id = attachment.planId ?: attachment.id,
                                businessId = businessId,
                                businessName = row.authorName,
                                href = attachment.href,
                                source = BusinessBeaconSource.PulseReply.key,
                            ),
                        )
                    }
                },
                mediaLocationBadge = content.post.locationName,
                replyingToName = replyingToName,
                onCancelReply = onCancelReply,
                onCommentReply = if (content.post.isRemovedByModerator) null else onCommentReply,
                onCommentLike = onCommentLike,
                onCommentDelete = onCommentDelete,
                onCommentReport = onCommentReport,
                repliesClosedNote = if (content.post.isRemovedByModerator) "Replies are off for this post." else null,
                commentsLoading = commentsLoading,
                loadingCommentCount = content.post.commentCount,
                aboveComposer = aboveSlot,
                onMadeUpAuthorTap = { id -> onOpenPenName(id, false) },
                // The post it quotes, under its own text and media (contract §8.3).
                belowMedia =
                    content.quoted?.let { quoted ->
                        { PulseQuotedPostCard(card = quoted, testTag = "pulseQuotedPost_${content.post.id}", onOpen = onOpenQuoted) }
                    },
                // Launch cuts #6/#4: "Nearby providers" is business discovery and broad provider search.
                belowReactions =
                    if (nearbyProviders.isEmpty() || !(LaunchFeatures.businessDirectory && LaunchFeatures.openGigs)) {
                        null
                    } else {
                        {
                            NearbyProvidersCard(
                                rows = nearbyProviders,
                                onOpenBusiness = onOpenBusiness,
                            )
                        }
                    },
            )
        },
    )
}

/** Says why the author still sees a post that a moderator removed. */
@Composable
private fun RemovedPostNotice(modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(Radii.lg)
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.warningBg)
                .border(1.dp, PantopusColors.warningLight, shape)
                .padding(Spacing.s3)
                .semantics(mergeDescendants = true) {}
                .testTag("pulsePostDetail-removedNotice"),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(
            icon = PantopusIcon.ShieldAlert,
            contentDescription = null,
            size = 16.dp,
            tint = PantopusColors.warning,
            modifier = Modifier.padding(top = 1.dp),
        )
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            Text(
                text = "Removed by a moderator",
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.warning,
            )
            Text(
                text = "Only you can see this post. Others can't see it or reply.",
                fontSize = 13.sp,
                color = PantopusColors.appText,
            )
        }
    }
}

@Composable
private fun LoadingLayout(onBack: () -> Unit) {
    Column(modifier = Modifier.fillMaxSize()) {
        ContentDetailTopBar(title = "Post", onBack = onBack, action = null)
        Column(
            modifier = Modifier.fillMaxWidth().padding(Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Shimmer(width = 220.dp, height = 22.dp, cornerRadius = Radii.sm)
            Shimmer(width = 320.dp, height = 16.dp, cornerRadius = Radii.sm)
            Shimmer(width = 320.dp, height = 16.dp, cornerRadius = Radii.sm)
            Shimmer(width = 320.dp, height = 160.dp, cornerRadius = Radii.lg)
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                Shimmer(width = 80.dp, height = 32.dp, cornerRadius = Radii.pill)
                Shimmer(width = 80.dp, height = 32.dp, cornerRadius = Radii.pill)
                Shimmer(width = 80.dp, height = 32.dp, cornerRadius = Radii.pill)
            }
        }
    }
}

@Composable
private fun ErrorLayout(
    message: String,
    onRetry: (() -> Unit)?,
    onBack: () -> Unit,
) {
    // Keeps the top bar (and Back) the loading state has; a post that is
    // gone offers "Go back" instead of a retry that can't succeed.
    Column(modifier = Modifier.fillMaxSize()) {
        ContentDetailTopBar(title = "Post", onBack = onBack, action = null)
        EmptyState(
            icon = PantopusIcon.AlertCircle,
            headline = "Couldn't load this post",
            subcopy = message,
            ctaTitle = if (onRetry != null) "Try again" else "Go back",
            onCta = onRetry ?: onBack,
        )
    }
}

/**
 * An event that hasn't ended: its end, else its start, is still ahead. Composers post the poster's wall clock
 * labelled UTC, so it compares with the phone's own wall clock read the same way (`pulseEventDetails`); a plan's own
 * post holds real moments, which compare with now.
 */
private fun isEventAhead(
    post: PostDetailDto,
    now: Instant = Instant.now(),
): Boolean {
    if (post.postType != "event") return false
    val last = PlanFormat.instant(post.eventEndDate) ?: PlanFormat.instant(post.eventDate) ?: return true
    if (post.isPlanPost) return last.isAfter(now)
    return last.isAfter(now.plusSeconds(ZoneId.systemDefault().rules.getOffset(now).totalSeconds.toLong()))
}

/** The assistant thread's "About: …" line for a post: its headline, or the start of its text. */
private fun postAskLabel(post: PostDetailDto): String =
    post.title?.trim()?.ifEmpty { null }
        ?: post.content.trim().lineSequence().firstOrNull()?.take(POST_ASK_LABEL_MAX)?.ifEmpty { null }
        ?: "This post"

private const val POST_ASK_LABEL_MAX = 60

/** Why this business may reply here, and what it costs of the week's replies. */
private fun BusinessReplyOptionDto.basisLine(isFollowup: Boolean): String =
    when {
        replyBasis == "mention" -> "Mentions your business"
        replyBasis == "place_tag" -> "Tagged at your business"
        replyBasis == "thread_followup" || (isFollowup && totalRepliesOnPost > 0) -> "Following up in your own thread is free"
        else -> "${weeklyReplies.used} of ${weeklyReplies.limit} replies to local matches used this week"
    }

/** Why the server would turn this business's reply down, said before it is written; null when it wouldn't. */
private fun BusinessReplyOptionDto.refusal(isFollowup: Boolean): String? =
    when {
        if (isFollowup) canReplyFollowup || canReply else canReply -> null
        totalRepliesOnPost > 0 && !canReplyFollowup -> "$name has sent all its replies on this post."
        alreadyReplied -> "$name already replied. Tap Reply under a comment to answer it."
        else -> "$name has used its ${weeklyReplies.limit} replies to local matches this week."
    }

/** Wave B: Business reply identity switcher, weekly quota status, and single action chip picker above the composer. */
@Composable
private fun BusinessReplyComposerControls(
    options: List<BusinessReplyOptionDto>,
    selectedBusinessId: String?,
    selectedAttachment: BusinessReplyAttachmentRequest?,
    composerLength: Int,
    isFollowup: Boolean,
    onSelectBusiness: (String?) -> Unit,
    onSelectAttachment: (BusinessReplyAttachmentRequest?) -> Unit,
) {
    val selected = selectedBusinessId?.let { id -> options.firstOrNull { it.businessId == id } }
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState())
                    .testTag("pulsePostDetail-businessReplySwitcher"),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            BusinessReplyChip(
                label = "Personal",
                selected = selected == null,
                isBusiness = false,
                tag = "pulsePostDetail-replyAs-personal",
                onClick = { onSelectBusiness(null) },
            )
            options.forEach { option ->
                BusinessReplyChip(
                    label = option.name,
                    selected = selected?.businessId == option.businessId,
                    isBusiness = true,
                    tag = "pulsePostDetail-replyAs-${option.businessId}",
                    onClick = { onSelectBusiness(option.businessId) },
                )
            }
        }
        if (selected != null) {
            val refusal = selected.refusal(isFollowup)
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = refusal ?: selected.basisLine(isFollowup),
                    fontSize = 11.5.sp,
                    lineHeight = 15.sp,
                    fontWeight = FontWeight.Medium,
                    color = if (refusal != null) PantopusColors.warning else PantopusColors.business,
                    modifier = Modifier.weight(1f).testTag("pulsePostDetail-businessReplyNote"),
                )
                Text(
                    text = "$composerLength / ${BusinessReplyRules.MAX_CHARS}",
                    fontSize = 11.5.sp,
                    color = if (composerLength > BusinessReplyRules.MAX_CHARS) PantopusColors.error else PantopusColors.appTextMuted,
                )
            }
            val choices = selected.attachmentChoices
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState())
                        .testTag("pulsePostDetail-businessReplyActions"),
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                BusinessReplyChip(
                    label = "No action",
                    selected = selectedAttachment == null,
                    isBusiness = false,
                    tag = "pulsePostDetail-replyAction-none",
                    onClick = { onSelectAttachment(null) },
                )
                BusinessReplyChip(
                    label = "Business page",
                    selected = selectedAttachment?.type == "business_page",
                    isBusiness = true,
                    tag = "pulsePostDetail-replyAction-page",
                    onClick = { onSelectAttachment(BusinessReplyAttachmentRequest(type = "business_page")) },
                )
                BusinessReplyChip(
                    label = "Message for a quote",
                    selected = selectedAttachment?.type == "message_quote",
                    isBusiness = true,
                    tag = "pulsePostDetail-replyAction-quote",
                    onClick = { onSelectAttachment(BusinessReplyAttachmentRequest(type = "message_quote")) },
                )
                choices?.catalogItems.orEmpty().forEach { item ->
                    BusinessReplyChip(
                        label = item.label.ifBlank { item.name },
                        selected = selectedAttachment?.type == "catalog_item" && selectedAttachment.id == item.id,
                        isBusiness = true,
                        tag = "pulsePostDetail-replyAction-catalog-${item.id}",
                        onClick = {
                            onSelectAttachment(BusinessReplyAttachmentRequest(type = "catalog_item", id = item.id))
                        },
                    )
                }
                choices?.plans.orEmpty().forEach { plan ->
                    BusinessReplyChip(
                        label = plan.title,
                        selected = selectedAttachment?.type == "plan" && selectedAttachment.planId == plan.planId,
                        isBusiness = true,
                        tag = "pulsePostDetail-replyAction-plan-${plan.planId}",
                        onClick = {
                            onSelectAttachment(BusinessReplyAttachmentRequest(type = "plan", planId = plan.planId))
                        },
                    )
                }
                choices?.bookingLinks.orEmpty().forEach { link ->
                    BusinessReplyChip(
                        label = link.name,
                        selected = selectedAttachment?.type == "booking_link" && selectedAttachment.eventTypeId == link.eventTypeId,
                        isBusiness = true,
                        tag = "pulsePostDetail-replyAction-booking-${link.eventTypeId}",
                        onClick = {
                            onSelectAttachment(BusinessReplyAttachmentRequest(type = "booking_link", eventTypeId = link.eventTypeId))
                        },
                    )
                }
            }
        }
    }
}

@Composable
private fun BusinessReplyChip(
    label: String,
    selected: Boolean,
    isBusiness: Boolean,
    tag: String,
    onClick: () -> Unit,
) {
    val activeBg = if (isBusiness) PantopusColors.business else PantopusColors.primary600
    val shape = RoundedCornerShape(Radii.pill)
    Text(
        text = label,
        fontSize = 12.sp,
        fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
        color = if (selected) PantopusColors.appTextInverse else PantopusColors.appText,
        modifier =
            Modifier
                .clip(shape)
                .background(if (selected) activeBg else PantopusColors.appSurface)
                .border(1.dp, if (selected) activeBg else PantopusColors.appBorder, shape)
                .selectable(selected = selected, role = Role.RadioButton, onClick = onClick)
                .padding(horizontal = 10.dp, vertical = 6.dp)
                .testTag(tag),
    )
}
