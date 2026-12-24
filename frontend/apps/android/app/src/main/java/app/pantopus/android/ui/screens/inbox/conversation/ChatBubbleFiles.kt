@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "CyclomaticComplexMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing

/** Videos, files and live photos, each with its own way of opening. */
@Composable
internal fun ChatBubbleScope.InlineAttachmentsBubble() {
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
}

@Composable
internal fun ChatBubbleScope.PhotoBody(body: ChatBubbleBody.Image) {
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
                Column(modifier = Modifier.widthIn(max = maxWidth)) {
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

@Composable
@OptIn(ExperimentalFoundationApi::class)
internal fun ChatBubbleScope.FileBody(body: ChatBubbleBody.Attachment) {
    Bubble {
        val openFile = onOpenAttachment?.takeIf { body.fileUrl != null }
        Column(
            modifier = Modifier.widthIn(max = maxWidth),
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
}
