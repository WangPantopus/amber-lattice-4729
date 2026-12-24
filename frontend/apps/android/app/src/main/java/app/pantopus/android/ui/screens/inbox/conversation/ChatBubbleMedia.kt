@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "CyclomaticComplexMethod", "TooManyFunctions", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import android.content.Context
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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

internal val PHOTO_BUBBLE_WIDTH = 200.dp

internal val PHOTO_BUBBLE_HEIGHT = 130.dp

@Composable
@OptIn(ExperimentalFoundationApi::class)
internal fun PhotoBubble(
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
internal fun inlinePhotoRequest(url: String): ImageRequest {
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
internal fun localPhotoRequest(photo: ChatLocalPhoto): ImageRequest {
    val context = LocalContext.current
    val size = photoBubbleSize()
    return remember(context, photo.id, size) { localPhotoRequest(context, photo, size) }
}

internal fun localPhotoRequest(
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
internal fun photoBubbleSize(): IntSize {
    val density = LocalDensity.current
    return with(density) { IntSize(PHOTO_BUBBLE_WIDTH.roundToPx(), PHOTO_BUBBLE_HEIGHT.roundToPx()) }
}

/** Photos queued in the composer are decoded for their bubble while the message is still being written. */
@Composable
internal fun PrefetchLocalPhotos(attachments: List<ChatQueuedAttachment>) {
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
internal fun PhotoPlaceholder(modifier: Modifier = Modifier) {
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

/** A document sent to the assistant, inside the person's bubble: the file's icon, name and size, as a chat file shows. */
@Composable
internal fun SentFileChip(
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

/** Every logical attachment remains reachable, including mixed photo/video/document sends. */
@Composable
internal fun ChatAttachmentRows(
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
