@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "CyclomaticComplexMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.screens.inbox.items.chatItemShows
import app.pantopus.android.ui.screens.shared.media.PostMediaItem
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage

/** What a bubble's kind is drawn with: the message, its side and width, and what its taps do. */
internal class ChatBubbleScope(
    val content: ChatBubbleContent,
    val isOut: Boolean,
    val maxWidth: Dp,
    val onLockedAction: () -> Unit,
    val onLongPress: () -> Unit,
    val onUseAIDraft: (ChatAIDraftCard) -> Unit,
    val aiReplyActions: ChatAIReplyActions,
    val onOpenGig: (String) -> Unit,
    val onOpenListing: (String) -> Unit,
    val onOpenLocation: (ChatLocationCard) -> Unit,
    val onOpenUrl: (String) -> Unit,
    val onOpenPhotos: ((List<PostMediaItem>, Int) -> Unit)?,
    val onOpenAttachment: ((ChatBubbleBody.Attachment) -> Unit)?,
) {
    // Incoming bubbles are white with a hairline border; outgoing are solid blue.
    val bubbleColor get() = if (isOut) PantopusColors.primary600 else PantopusColors.appSurface
    val textColor get() = if (isOut) PantopusColors.appTextInverse else PantopusColors.appText

    /** The bubble itself, around what a kind draws, with the fan-tier lock over it when the message is locked. */
    @Composable
    fun Bubble(content: @Composable () -> Unit) {
        val message = this.content
        BubbleContainer(
            isOut = isOut,
            hasTail = message.hasTail,
            isContinuation = message.isContinuation,
            bubbleColor = bubbleColor,
            lockedTier = message.lockedTier?.takeIf { !isOut },
            onLockedAction = onLockedAction,
            contentId = message.id,
            inner = content,
        )
    }
}

@Composable
internal fun ChatBubbleScope.TextBody(body: ChatBubbleBody.Text) {
    if (isEmojiOnly(body.text) && content.replyPreview == null) {
        // Emoji-only messages render large with no bubble (RN).
        Text(
            text = body.text,
            fontSize = 48.sp,
            lineHeight = 56.sp,
            color = textColor,
        )
    } else {
        Bubble {
            Column(modifier = Modifier.widthIn(max = maxWidth)) {
                ReplyPreview(preview = content.replyPreview, isOut = isOut)
                LinkifiedBubbleText(
                    text = wordsAroundCard(body.text, content.linkedItem),
                    isOut = isOut,
                    textColor = textColor,
                    onOpenUrl = onOpenUrl,
                )
            }
        }
    }
}

/** With its card under them, the words don't need the address of the same thing. */
@Composable
private fun wordsAroundCard(
    text: String,
    linked: ChatItemBubble?,
): String {
    val link = linked?.takeIf { chatItemShows(it) }?.let { firstHttpUrl(text) } ?: return text
    return text.replaceFirst(link, "").trim().ifEmpty { text }
}

@Composable
internal fun ChatBubbleScope.TextWithImagesBody(body: ChatBubbleBody.TextWithImages) {
    Bubble {
        Column(
            modifier = Modifier.widthIn(max = maxWidth),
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
}
