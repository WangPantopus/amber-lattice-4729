@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "CyclomaticComplexMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.links.LinkPreview
import app.pantopus.android.ui.screens.inbox.items.ChatItemMessage
import app.pantopus.android.ui.screens.moments.components.momentsRing
import app.pantopus.android.ui.screens.shared.media.PostMediaItem
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.flow.StateFlow

@Composable
@OptIn(ExperimentalFoundationApi::class)
internal fun BubbleRow(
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
    onOpenLocation: (ChatLocationCard) -> Unit,
    onRetry: () -> Unit,
    onReact: (String) -> Unit = {},
    linkPreviews: Map<String, LinkPreview?> = emptyMap(),
    onResolveLink: (String) -> Unit = {},
    onOpenUrl: (String) -> Unit = {},
    // Null while selecting messages, so a tap selects instead of opening.
    onOpenPhotos: ((List<PostMediaItem>, Int) -> Unit)? = null,
    onOpenAttachment: ((ChatBubbleBody.Attachment) -> Unit)? = null,
    // A room's sender's profile, from their name and photo; null while selecting and in one-to-one threads.
    onOpenSender: (() -> Unit)? = null,
    // How much of each waiting message's files has left, by client id.
    uploadProgress: StateFlow<Map<String, Float>>? = null,
) {
    val isOut = content.side == ChatMessageSide.Outgoing
    // A15.2 link bubbles: first http(s) URL in a plain text body drives
    // the preview card under the bubble (AI drafts / rich cards excluded).
    val firstLinkUrl =
        when (val body = content.body.takeIf { content.linkedItem == null }) {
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
    val bubbleMaxWidth = ((LocalConfiguration.current.screenWidthDp - 24) * 0.78f).dp
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .then(if (isSelected) Modifier.background(PantopusColors.primary50) else Modifier)
                .combinedClickable(onClick = onTap, onLongClick = onLongPress)
                .padding(
                    top =
                        if (content.body is ChatBubbleBody.Item) {
                            Spacing.s2
                        } else if (content.isContinuation) {
                            2.dp
                        } else {
                            Spacing.s1
                        },
                    bottom = if (content.stamp == null) 3.dp else 0.dp,
                ),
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
                val media = remember(content.attachments, content.body) { chatMediaOf(content) }
                val scope =
                    ChatBubbleScope(
                        content = content,
                        isOut = isOut,
                        maxWidth = bubbleMaxWidth,
                        onLockedAction = onLockedAction,
                        onLongPress = onLongPress,
                        onUseAIDraft = onUseAIDraft,
                        aiReplyActions = aiReplyActions,
                        onOpenGig = onOpenGig,
                        onOpenListing = onOpenListing,
                        onOpenLocation = onOpenLocation,
                        onOpenUrl = onOpenUrl,
                        onOpenPhotos = onOpenPhotos,
                        onOpenAttachment = onOpenAttachment,
                    )
                if (!media.isEmpty && canViewAttachments) {
                    scope.MediaMessage(media)
                } else {
                    scope.BubbleBody(content.body)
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
            content.linkedItem?.takeIf { content.body !is ChatBubbleBody.Item }?.let { item ->
                Box(Modifier.padding(top = Spacing.s1)) { ChatItemMessage(item, isOut) }
            }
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
                StampRow(content = content, onRetry = onRetry, uploadProgress = uploadProgress)
            }
        }
        if (!isOut) {
            Spacer(modifier = Modifier.size(44.dp))
        }
    }
}

@Composable
internal fun BubbleContainer(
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
