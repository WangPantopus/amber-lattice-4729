@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "CyclomaticComplexMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.links.LinkPreview
import app.pantopus.android.ui.screens.shared.media.PostMediaItem
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/**
 * How many trailing items the viewport may be away from the end and still
 * count as "reading the bottom" for auto-scroll on append — covers the new
 * bubble itself plus a day divider landing with it.
 */
internal const val NEAR_BOTTOM_ROW_SLACK = 2

/** The key of a row the server wrote: a card, or the line it starts as. */
internal const val CARD_ROW_PREFIX = "system_"

/** How tall each card on screen is: the server's rows, and [others], the messages that carry one. */
internal fun LazyListState.cardSizes(others: Set<String> = emptySet()): Map<Any, Int> =
    layoutInfo.visibleItemsInfo
        .filter { it.key.toString().startsWith(CARD_ROW_PREFIX) || it.key in others }
        .associate { it.key to it.size }

/** The messages about something in Pantopus, whose card is read once they are on screen. */
private fun itemRowIds(rows: List<ChatTimelineRow>): Set<String> =
    rows.filter { it is ChatTimelineRow.Bubble && (it.content.body is ChatBubbleBody.Item || it.content.linkedItem != null) }
        .map { it.rowId }
        .toSet()

internal data class ChatPrependAnchor(val rowId: String, val scrollOffset: Int, val oldestMessageId: String)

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
    onOpenPhotos: ((List<PostMediaItem>, Int) -> Unit)? = null,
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
    uploadProgress: StateFlow<Map<String, Float>>? = null,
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
    val itemRows by rememberUpdatedState(remember(rows) { itemRowIds(rows) })
    LaunchedEffect(listState) {
        var sizes = emptyMap<Any, Int>()
        var wasAtBottom = false
        snapshotFlow { listState.cardSizes(itemRows) to !listState.canScrollForward }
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
                ChatTimelineRowView(row, moneyCardActions, quoteCardActions, reviewPrompt) { bubble ->
                    BubbleRow(
                        content = bubble,
                        incomingInitials = bubble.senderName?.initials() ?: incomingInitials,
                        onLockedAction = onLockedAction,
                        onLongPress = { onBubbleLongPress(bubble) },
                        isSelected = selectedMessageIds.contains(bubble.id),
                        onTap = { onBubbleTap(bubble) },
                        onUseAIDraft = onUseAIDraft,
                        aiReplyActions = aiReplyActions,
                        onOpenGig = onOpenGig,
                        onOpenListing = onOpenListing,
                        onOpenLocation = onOpenLocation,
                        onRetry = {
                            if (bubble.id.startsWith("client_")) onRetry(bubble.id)
                        },
                        onReact = { reaction -> onReact(bubble.id, reaction) },
                        linkPreviews = linkPreviews,
                        onResolveLink = onResolveLink,
                        onOpenUrl = onOpenUrl,
                        onOpenPhotos = onOpenPhotos.takeIf { selectedMessageIds.isEmpty() },
                        onOpenAttachment = onOpenAttachment.takeIf { selectedMessageIds.isEmpty() },
                        // While messages are being picked, a tap picks the message instead.
                        onOpenSender =
                            bubble.senderUserId
                                ?.takeIf { selectedMessageIds.isEmpty() }
                                ?.let { userId -> onOpenSender?.let { open -> { open(userId) } } },
                        uploadProgress = uploadProgress,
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
