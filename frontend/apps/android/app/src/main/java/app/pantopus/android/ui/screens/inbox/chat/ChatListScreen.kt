@file:Suppress("MagicNumber", "PackageNaming", "LongMethod")

package app.pantopus.android.ui.screens.inbox.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.core.perf.ReportContentShown
import app.pantopus.android.ui.components.RefreshOnStoreChange
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.ToastAction
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.ToastHost
import app.pantopus.android.ui.screens.root.PullToRefreshUnderHeader
import app.pantopus.android.ui.screens.root.ScrollAwayHeaderLayout
import app.pantopus.android.ui.screens.root.ScrollAwayHeaderPage
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * Chat list (Inbox tab) screen. Three frames: shimmer skeleton,
 * verified-floor empty state, populated list. Underline filter tabs,
 * compose action on the top bar + empty-state CTA, row tap dispatches
 * to [onOpenConversation].
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatListScreen(
    onOpenConversation: (ConversationRowContent) -> Unit = {},
    onCompose: () -> Unit = {},
    onOpenSearch: () -> Unit = {},
    /**
     * Back to the tab Messages was opened from, by the chat button (founder decision 2026-11-08); null hides it.
     * [backLabel] names that tab beside the arrow.
     */
    onBack: (() -> Unit)? = null,
    backLabel: String = "",
    viewModel: ChatListViewModel = hiltViewModel(),
    unsentMessages: UnsentMessagesViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val unsent by unsentMessages.lines.collectAsStateWithLifecycle()
    ReportContentShown("messages", state is ChatListUiState.Loaded || state == ChatListUiState.Empty)
    val activeFilter by viewModel.activeFilter.collectAsStateWithLifecycle()
    val unreadByFilter by viewModel.unreadByFilter.collectAsStateWithLifecycle()
    val refreshing by viewModel.refreshing.collectAsStateWithLifecycle()
    val actionError by viewModel.actionError.collectAsStateWithLifecycle()
    val paging by viewModel.paging.collectAsStateWithLifecycle()
    actionError?.let { error ->
        AlertDialog(
            onDismissRequest = viewModel::dismissActionError,
            title = { Text(error.title) },
            text = { Text(error.message) },
            confirmButton = { TextButton(onClick = viewModel::dismissActionError) { Text("OK") } },
        )
    }

    LaunchedEffect(Unit) { viewModel.load() }
    RefreshOnStoreChange(viewModel::load)
    DisposableEffect(Unit) {
        onDispose { viewModel.teardown() }
    }

    // The title, search and filters slide away while the list scrolls down, and come back near its top (founder
    // request 2026-11-07, as on iPhone).
    ScrollAwayHeaderLayout(
        header = {
            Column {
                TopBar(onCompose = onCompose, onBack = onBack, backLabel = backLabel)
                SearchBar(skeleton = state is ChatListUiState.Loading, onTap = onOpenSearch)
                FilterTabs(
                    active = activeFilter,
                    unreadByFilter = unreadByFilter,
                    skeleton = state is ChatListUiState.Loading,
                    onSelect = viewModel::selectFilter,
                )
            }
        },
        modifier =
            Modifier
                .fillMaxSize()
                .background(PantopusColors.appSurface)
                .testTag("chatList"),
        headerBackground = PantopusColors.appSurface,
    ) { top ->
        when (val s = state) {
            ChatListUiState.Loading -> LoadingFrame(top)
            ChatListUiState.Empty ->
                EmptyFrame(
                    onCompose = onCompose,
                    aiRow = viewModel.aiRow,
                    onOpenAssistant = { onOpenConversation(viewModel.aiRow) },
                    top = top,
                )
            is ChatListUiState.Loaded ->
                // Pull to re-read the list, as on iOS; it can go stale if the
                // live connection drops.
                PullToRefreshUnderHeader(
                    isRefreshing = refreshing,
                    onRefresh = viewModel::refresh,
                    top = top,
                    modifier = Modifier.fillMaxSize(),
                ) {
                    PopulatedFrame(
                        // A message that still waits on this phone stands where the last one does.
                        rows =
                            remember(s.rows, unsent) {
                                s.rows.map { row -> unsent[row.storageKey]?.let { row.copy(preview = it) } ?: row }
                            },
                        onTap = onOpenConversation,
                        onMute = viewModel::toggleMute,
                        onHide = viewModel::hideConversation,
                        emptyFilter = s.emptyFilter,
                        onViewAll = { viewModel.selectFilter(ChatFilter.All) },
                        paging = paging,
                        onLoadMore = viewModel::loadMore,
                        top = top,
                    )
                }
            is ChatListUiState.Error -> ErrorFrame(message = s.message, onRetry = viewModel::refresh, top = top)
        }
        HiddenChatToast(viewModel)
        MuteToast(viewModel)
    }
}

/** What muting or unmuting a chat did. */
@Composable
private fun MuteToast(viewModel: ChatListViewModel) {
    val notice by viewModel.muteNotice.collectAsStateWithLifecycle()
    val toasts = remember { ToastController() }
    LaunchedEffect(notice) {
        notice?.let {
            toasts.show(it)
            viewModel.muteNoticeSaid()
        }
    }
    ToastHost(controller = toasts)
}

/** What hiding a chat did, here or in the conversation's details, with Undo. */
@Composable
private fun HiddenChatToast(viewModel: ChatListViewModel) {
    val justHidden by viewModel.justHidden.collectAsStateWithLifecycle()
    val toasts = remember { ToastController() }
    var person by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(justHidden) {
        justHidden?.let {
            person = it
            toasts.show("Chat hidden, not deleted. It comes back with a new message.")
            viewModel.justHiddenSaid()
        }
    }
    ToastHost(
        controller = toasts,
        action = {
            person?.let { id ->
                ToastAction(
                    label = "Undo",
                    onClick = {
                        person = null
                        toasts.dismiss()
                        viewModel.bringBack(id) { toasts.error("Couldn't bring the chat back. Search still finds it.") }
                    },
                    testTag = "chatHiddenUndo",
                )
            }
        },
    )
}

@Composable
private fun TopBar(
    onCompose: () -> Unit,
    onBack: (() -> Unit)? = null,
    backLabel: String = "",
) {
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.appSurface)
                // The Back button's 48 dp keep the bar's height with less padding above it.
                .padding(start = Spacing.s1, end = Spacing.s3, top = if (onBack != null) Spacing.s1 else 10.dp, bottom = Spacing.s1),
    ) {
        Text(
            // Messages opens from the chat button at the top right of every tab but Mail (founder decision 2026-11-08).
            text = "Messages",
            fontSize = 18.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
            modifier = Modifier.align(Alignment.Center).semantics { heading() },
        )
        Row(
            modifier = Modifier.fillMaxWidth().align(Alignment.Center),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            onBack?.let { back ->
                Row(
                    modifier =
                        Modifier
                            .heightIn(min = Spacing.s12)
                            .clip(RoundedCornerShape(Radii.md))
                            .clickable(onClickLabel = "Back to $backLabel", onClick = back)
                            .padding(end = Spacing.s2)
                            .testTag("messages.back"),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    PantopusIconImage(
                        icon = PantopusIcon.ChevronLeft,
                        contentDescription = null,
                        size = Spacing.s6,
                        tint = PantopusColors.primary600,
                    )
                    Text(text = backLabel, fontSize = 16.sp, color = PantopusColors.primary600, maxLines = 1)
                }
            }
            Spacer(modifier = Modifier.weight(1f))
            Box(
                modifier =
                    Modifier
                        .size(36.dp)
                        .clip(CircleShape)
                        .clickable(onClick = onCompose)
                        .testTag("chatListComposeButton"),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.Edit2,
                    contentDescription = "New message",
                    size = Radii.xl2,
                    tint = PantopusColors.appText,
                )
            }
        }
    }
}

@Composable
private fun SearchBar(
    skeleton: Boolean,
    onTap: () -> Unit,
) {
    Box(modifier = Modifier.fillMaxWidth().background(PantopusColors.appSurface).padding(horizontal = Spacing.s4, vertical = Spacing.s1)) {
        if (skeleton) {
            Shimmer(width = 328.dp, height = 44.dp, cornerRadius = Radii.md, modifier = Modifier.fillMaxWidth())
        } else {
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(Radii.md))
                        .background(PantopusColors.appSurfaceSunken)
                        .clickable(onClick = onTap)
                        .padding(horizontal = 14.dp)
                        .heightIn(min = 44.dp)
                        .testTag("chatListSearchButton"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                PantopusIconImage(
                    icon = PantopusIcon.Search,
                    contentDescription = null,
                    size = 17.dp,
                    tint = PantopusColors.appTextSecondary,
                )
                Text(
                    text = "Search people and messages",
                    fontSize = 13.5.sp,
                    fontWeight = FontWeight.Medium,
                    color = PantopusColors.appTextSecondary,
                )
            }
        }
    }
}

@Composable
internal fun FilterTabs(
    active: ChatFilter,
    unreadByFilter: Map<ChatFilter, Int>,
    skeleton: Boolean,
    onSelect: (ChatFilter) -> Unit,
) {
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.appSurface)
                .padding(start = Spacing.s4, top = Spacing.s3),
    ) {
        Row(modifier = Modifier.horizontalScroll(rememberScrollState())) {
            // Launch cut: only the filter tabs the first launch shows.
            if (skeleton) {
                repeat(ChatFilter.launchEntries.size) {
                    Shimmer(width = 48.dp, height = 14.dp, cornerRadius = Radii.xs)
                    Spacer(modifier = Modifier.size(24.dp))
                }
            } else {
                ChatFilter.launchEntries.forEach { filter ->
                    FilterTab(
                        filter = filter,
                        active = filter == active,
                        badge = unreadByFilter[filter] ?: 0,
                        onClick = { onSelect(filter) },
                    )
                    Spacer(modifier = Modifier.size(24.dp))
                }
            }
        }
        Box(
            modifier =
                Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .height(1.dp)
                    .background(PantopusColors.appBorder),
        )
    }
}

@Composable
private fun FilterTab(
    filter: ChatFilter,
    active: Boolean,
    badge: Int,
    onClick: () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .clickable(onClick = onClick)
                .padding(bottom = Spacing.s3)
                .testTag("chatListFilter_${filter.key}"),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                text = filter.label,
                fontSize = 13.5.sp,
                fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
                color = if (active) PantopusColors.appText else PantopusColors.appTextSecondary,
            )
            if (filter == ChatFilter.Unread && badge > 0) {
                Box(
                    modifier =
                        Modifier
                            .heightIn(min = 16.dp)
                            .clip(RoundedCornerShape(Radii.pill))
                            .background(if (active) PantopusColors.primary600 else PantopusColors.appSurfaceSunken)
                            .padding(horizontal = 5.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = "$badge",
                        fontSize = 10.sp,
                        fontWeight = FontWeight.Bold,
                        color = if (active) PantopusColors.appTextInverse else PantopusColors.appTextSecondary,
                    )
                }
            }
        }
        if (active) {
            Box(
                modifier =
                    Modifier
                        .padding(top = Spacing.s2)
                        .height(2.dp)
                        .background(PantopusColors.primary600)
                        .fillMaxWidth(),
            )
        }
    }
}

@Composable
internal fun LoadingFrame(top: Dp = 0.dp) {
    LazyColumn(
        modifier = Modifier.fillMaxSize().testTag("chatListLoading"),
        contentPadding = PaddingValues(top = top),
    ) {
        items(6) {
            SkeletonRow()
        }
    }
}

@Composable
private fun SkeletonRow() {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s4, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Shimmer(width = 44.dp, height = 44.dp, cornerRadius = 22.dp)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(7.dp)) {
            Shimmer(width = 140.dp, height = 12.dp, cornerRadius = Radii.xs)
            Shimmer(width = 220.dp, height = 10.dp, cornerRadius = Radii.xs)
        }
        Shimmer(width = 26.dp, height = 9.dp, cornerRadius = Radii.xs)
    }
}

@Composable
internal fun EmptyFrame(
    onCompose: () -> Unit,
    aiRow: ConversationRowContent? = null,
    onOpenAssistant: () -> Unit = {},
    /** The title, search and filters drawn over the top of the frame. */
    top: Dp = 0.dp,
) {
    Column(modifier = Modifier.fillMaxSize().padding(top = top).testTag("chatListEmpty")) {
        // Pantopus AI stays reachable before the first conversation.
        if (aiRow != null) ConversationRow(content = aiRow, onTap = onOpenAssistant)
        EmptyMessage(onCompose = onCompose, modifier = Modifier.weight(1f))
    }
}

@Composable
private fun EmptyMessage(
    onCompose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .padding(Spacing.s5),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Box(
            modifier =
                Modifier
                    .size(72.dp)
                    .clip(CircleShape)
                    .background(PantopusColors.primary50),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                icon = PantopusIcon.Send,
                contentDescription = null,
                size = 30.dp,
                tint = PantopusColors.primary600,
            )
        }
        Spacer(modifier = Modifier.size(Spacing.s3))
        Text(
            text = "No conversations yet",
            fontSize = 20.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
        )
        Spacer(modifier = Modifier.size(Spacing.s2))
        Text(
            text = "Message someone to get started.",
            fontSize = 13.5.sp,
            color = PantopusColors.appTextSecondary,
        )
        Spacer(modifier = Modifier.size(Spacing.s3))
        Box(
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.pill))
                    .background(PantopusColors.primary600)
                    .clickable(onClick = onCompose)
                    .padding(horizontal = 22.dp)
                    .heightIn(min = 44.dp)
                    .testTag("chatListNewMessage"),
            contentAlignment = Alignment.Center,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                PantopusIconImage(
                    icon = PantopusIcon.Edit2,
                    contentDescription = null,
                    size = 15.dp,
                    tint = PantopusColors.appTextInverse,
                )
                Text(
                    text = "New message",
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.appTextInverse,
                )
            }
        }
        Spacer(modifier = Modifier.size(Spacing.s4))
        Row(
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.md))
                    .background(PantopusColors.appSurfaceMuted)
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.md))
                    .padding(horizontal = 14.dp, vertical = 10.dp)
                    .testTag("chatListVerifiedFloor"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            PantopusIconImage(
                icon = PantopusIcon.ShieldCheck,
                contentDescription = null,
                size = 13.dp,
                tint = PantopusColors.primary600,
            )
            Text(
                text = "People you block can't message you",
                fontSize = 11.5.sp,
                fontWeight = FontWeight.Medium,
                color = PantopusColors.appTextSecondary,
            )
        }
    }
}

@Composable
@Suppress("LongParameterList") // Existing row actions and the paging footer share this list.
internal fun PopulatedFrame(
    rows: List<ConversationRowContent>,
    onTap: (ConversationRowContent) -> Unit,
    onMute: (String) -> Unit = {},
    onHide: (String) -> Unit = {},
    emptyFilter: ChatFilter? = null,
    onViewAll: () -> Unit = {},
    paging: ChatListPaging = ChatListPaging(),
    onLoadMore: () -> Unit = {},
    /** The title, search and filters drawn over the top of the list: its first row starts below them. */
    top: Dp = 0.dp,
) {
    val listState = rememberLazyListState()
    ScrollAwayHeaderPage(listState)
    LazyColumn(
        state = listState,
        modifier = Modifier.fillMaxSize().testTag("chatListContent"),
        contentPadding = PaddingValues(top = top),
    ) {
        items(items = rows, key = { it.storageKey }) { row ->
            if (row.variant == ConversationRowVariant.AiAssistant) {
                ConversationRow(content = row, onTap = { onTap(row) })
            } else {
                SwipeableConversationRow(
                    content = row,
                    onTap = { onTap(row) },
                    onMute = { onMute(row.storageKey) },
                    onHide = { onHide(row.storageKey) },
                )
            }
        }
        if (paging.hasMore) {
            item(key = "loadMore") {
                LaunchedEffect(rows.size, paging.loading, paging.error) {
                    if (!paging.loading && paging.error == null) onLoadMore()
                }
                Box(Modifier.fillMaxWidth().padding(Spacing.s3), contentAlignment = Alignment.Center) {
                    if (paging.error != null) {
                        TextButton(onClick = onLoadMore) { Text("Couldn't load more. Try again") }
                    } else {
                        CircularProgressIndicator(Modifier.size(24.dp))
                    }
                }
            }
        }
        if (emptyFilter != null && !paging.hasMore) {
            item(key = "filterEmpty") { FilterEmptyLine(filter = emptyFilter, onViewAll = onViewAll) }
        }
    }
}

/** Per-filter copy for a filter with no matches, under the AI row. */
@Composable
private fun FilterEmptyLine(
    filter: ChatFilter,
    onViewAll: () -> Unit,
) {
    val (headline, subcopy) =
        when (filter) {
            ChatFilter.Unread -> "No unread messages" to "You’re all caught up."
            ChatFilter.Gigs -> "No gig conversations" to "Conversations about gigs show up here."
            ChatFilter.Market -> "No Market conversations" to "Conversations about Market listings show up here."
            ChatFilter.All -> "No conversations yet" to "Message someone to get started."
        }
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .padding(horizontal = Spacing.s5, vertical = Spacing.s6)
                .testTag("chatListFilterEmpty"),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            text = headline,
            fontSize = 16.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
        )
        Spacer(modifier = Modifier.size(Spacing.s1))
        Text(
            text = subcopy,
            fontSize = 13.5.sp,
            color = PantopusColors.appTextSecondary,
        )
        Spacer(modifier = Modifier.size(Spacing.s3))
        Text(
            text = "View all",
            fontSize = 14.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.primary600,
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.pill))
                    .clickable(onClick = onViewAll)
                    .padding(horizontal = Spacing.s3, vertical = Spacing.s2)
                    .testTag("chatListFilterViewAll"),
        )
    }
}

@Composable
private fun ErrorFrame(
    message: String,
    onRetry: () -> Unit,
    top: Dp,
) {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .padding(top = top)
                .padding(Spacing.s5)
                .testTag("chatListError"),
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
            text = "Couldn't load chat",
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
                    .heightIn(min = 44.dp)
                    .testTag("chatListRetry"),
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
