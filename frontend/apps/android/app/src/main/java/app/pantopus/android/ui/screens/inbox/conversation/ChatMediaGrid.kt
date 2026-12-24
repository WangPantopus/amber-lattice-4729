@file:Suppress("MagicNumber", "PackageNaming", "LongMethod", "LongParameterList")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.annotation.OptIn
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import app.pantopus.android.data.api.models.chats.ChatAttachmentDto
import app.pantopus.android.ui.screens.shared.media.LocalMediaHeaders
import app.pantopus.android.ui.screens.shared.media.PostMediaKind
import app.pantopus.android.ui.screens.shared.media.mediaPlayer
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import coil.compose.AsyncImage

private val GROUP_WIDTH = 248.dp
private val GAP = 2.dp

/** A message with something attached: its photos and videos in one group, then its files, then its words. */
@Composable
internal fun ChatBubbleScope.MediaMessage(media: ChatMedia) {
    Column(
        horizontalAlignment = if (isOut) Alignment.End else Alignment.Start,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        if (media.items.isNotEmpty()) {
            val open =
                onOpenPhotos?.takeIf { !content.id.startsWith("client_") }
                    ?.let { show -> { index: Int -> show(media.items.map { it.viewerItem }, index) } }
            ChatMediaGrid(media.items, open, onLongPress)
        }
        media.files.forEach { file -> Bubble { ChatFileRow(file, isOut, onOpenAttachment, onLongPress) } }
        val caption =
            when (val body = content.body) {
                is ChatBubbleBody.Image -> body.caption
                is ChatBubbleBody.Attachment -> body.caption
                else -> null
            }
        caption?.let { words ->
            Bubble {
                Box(Modifier.widthIn(max = maxWidth)) {
                    LinkifiedBubbleText(text = words, isOut = isOut, textColor = textColor, onOpenUrl = onOpenUrl)
                }
            }
        }
    }
}

/**
 * The photos and videos of a message in one neat group: one keeps its own shape, two sit side by side, three put the
 * first over two, four make a square and more say how many. A tap opens them all full screen, at the one tapped; a
 * video alone plays where it is.
 */
@Composable
internal fun ChatMediaGrid(
    items: List<ChatMediaItem>,
    // Null while the message is on its way, or while messages are being picked.
    onOpen: ((Int) -> Unit)?,
    onLongPress: () -> Unit,
) {
    val single = items.singleOrNull()
    Box(Modifier.clip(RoundedCornerShape(18.dp)).testTag("chatMediaGrid")) {
        when {
            single != null && single.kind == PostMediaKind.Video && onOpen != null -> {
                val (width, height) = sizeOf(single)
                ChatInlineVideo(single, Modifier.size(width, height)) { onOpen(0) }
            }
            single != null -> {
                val (width, height) = sizeOf(single)
                Tile(items, 0, Modifier.size(width, height), onOpen, onLongPress)
            }
            else -> {
                val half = (GROUP_WIDTH - GAP) / 2
                Column(verticalArrangement = Arrangement.spacedBy(GAP)) {
                    val rows = if (items.size == 3) listOf(listOf(0), listOf(1, 2)) else items.indices.take(4).chunked(2)
                    rows.forEach { row ->
                        Row(horizontalArrangement = Arrangement.spacedBy(GAP)) {
                            row.forEach { index ->
                                Tile(items, index, Modifier.size(if (row.size == 1) GROUP_WIDTH else half, half), onOpen, onLongPress)
                            }
                        }
                    }
                }
            }
        }
    }
}

/** Its own shape, within what a bubble holds. */
private fun sizeOf(item: ChatMediaItem): Pair<Dp, Dp> {
    val ratio = (item.ratio ?: (4f / 3f)).coerceIn(0.6f, 1.9f)
    return if (ratio >= 1f) GROUP_WIDTH to GROUP_WIDTH / ratio else 290.dp * ratio to 290.dp
}

@kotlin.OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Tile(
    items: List<ChatMediaItem>,
    index: Int,
    modifier: Modifier,
    onOpen: ((Int) -> Unit)?,
    onLongPress: () -> Unit,
) {
    val item = items[index]
    val more = if (index == 3) items.size - 4 else 0
    val kind = if (item.kind == PostMediaKind.Video) "Video" else "Photo"
    val label = if (items.size > 1) "$kind ${index + 1} of ${items.size}" else kind
    Box(
        modifier
            .then(
                if (onOpen != null) {
                    Modifier.combinedClickable(onClickLabel = "Open full screen", onClick = { onOpen(index) }, onLongClick = onLongPress)
                } else {
                    Modifier
                },
            ).semantics { contentDescription = label }
            .testTag("chatMediaTile_$index"),
    ) {
        ChatMediaStill(item, Modifier.fillMaxSize())
        if (item.kind == PostMediaKind.Video) PlayMark(item.lengthLabel)
        if (item.kind == PostMediaKind.LivePhoto) {
            Text(
                "LIVE",
                fontSize = 10.sp,
                fontWeight = FontWeight.Bold,
                color = Color.White,
                modifier =
                    Modifier
                        .align(Alignment.TopStart)
                        .padding(6.dp)
                        .background(Color.Black.copy(alpha = 0.55f), CircleShape)
                        .padding(horizontal = 6.dp, vertical = 2.dp),
            )
        }
        if (more > 0) {
            Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.55f)), contentAlignment = Alignment.Center) {
                Text("+$more", fontSize = 22.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
            }
        }
    }
}

/** A photo's small copy, a video's first frame, or the picture just picked while its message is on its way. */
@Composable
private fun ChatMediaStill(
    item: ChatMediaItem,
    modifier: Modifier,
) {
    val still = item.stillUrl
    val model =
        when {
            item.local != null -> localPhotoRequest(item.local)
            still != null -> inlinePhotoRequest(still)
            else -> null
        }
    val ground = if (item.kind == PostMediaKind.Video) Color.Black.copy(alpha = 0.85f) else PantopusColors.appSurfaceSunken
    Box(modifier.background(ground)) {
        if (model != null) AsyncImage(model, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
    }
}

@Composable
private fun PlayMark(length: String?) {
    Box(Modifier.fillMaxSize().clearAndSetSemantics {}) {
        Box(
            Modifier.align(Alignment.Center).size(46.dp).background(Color.Black.copy(alpha = 0.5f), CircleShape),
            contentAlignment = Alignment.Center,
        ) { PantopusIconImage(PantopusIcon.Play, contentDescription = null, size = 20.dp, tint = Color.White) }
        length?.let {
            Text(
                it,
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium,
                color = Color.White,
                modifier =
                    Modifier
                        .align(Alignment.BottomEnd)
                        .padding(6.dp)
                        .background(Color.Black.copy(alpha = 0.55f), RoundedCornerShape(Radii.xs))
                        .padding(horizontal = 5.dp, vertical = 1.dp),
            )
        }
    }
}

/** A video in its bubble: its first frame and length, playing where it is on a tap, without waiting for all of it. */
@OptIn(UnstableApi::class)
@Composable
private fun ChatInlineVideo(
    item: ChatMediaItem,
    modifier: Modifier,
    onOpen: () -> Unit,
) {
    var playing by remember(item.id) { mutableStateOf(false) }
    if (!playing) {
        val label = listOfNotNull("Play video", item.lengthLabel).joinToString(", ")
        Box(
            modifier
                .clickable(role = Role.Button) { playing = true }
                .semantics { contentDescription = label }
                .testTag("chatVideoPlay"),
        ) {
            ChatMediaStill(item, Modifier.fillMaxSize())
            PlayMark(item.lengthLabel)
        }
        return
    }
    val context = LocalContext.current
    val headers = LocalMediaHeaders.current
    var player by remember(item.id) { mutableStateOf<ExoPlayer?>(null) }
    LifecycleStartEffect(item.id) {
        val made =
            mediaPlayer(context, headers).apply {
                setMediaItem(MediaItem.fromUri(item.url))
                playWhenReady = true
                prepare()
            }
        player = made
        onStopOrDispose {
            made.release()
            player = null
            playing = false
        }
    }
    Box(modifier.background(Color.Black)) {
        AndroidView(
            factory = {
                PlayerView(it).apply {
                    setShowNextButton(false)
                    setShowPreviousButton(false)
                    setShowRewindButton(false)
                    setShowFastForwardButton(false)
                }
            },
            update = { it.player = player },
            modifier = Modifier.fillMaxSize(),
        )
        Box(
            Modifier
                .align(Alignment.TopEnd)
                .padding(6.dp)
                .size(36.dp)
                .background(Color.Black.copy(alpha = 0.5f), CircleShape)
                .clickable {
                    playing = false
                    onOpen()
                }.semantics {
                    contentDescription = "Open full screen"
                    role = Role.Button
                },
            contentAlignment = Alignment.Center,
        ) { PantopusIconImage(PantopusIcon.Maximize, contentDescription = null, size = 16.dp, tint = Color.White) }
    }
}

/** A file: its name, kind and size; a tap opens it. */
@kotlin.OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ChatFileRow(
    file: ChatAttachmentDto,
    isOut: Boolean,
    onOpen: ((ChatBubbleBody.Attachment) -> Unit)?,
    onLongPress: () -> Unit,
) {
    val name = file.originalFilename ?: "Attachment"
    val ink = if (isOut) PantopusColors.appTextInverse else PantopusColors.appText
    Row(
        Modifier
            .width(220.dp)
            .then(
                if (onOpen != null) {
                    Modifier.combinedClickable(
                        onClickLabel = "Open $name",
                        onClick = { onOpen(ChatBubbleBody.Attachment(filename = name, fileUrl = file.fileUrl, mimeType = file.mimeType)) },
                        onLongClick = onLongPress,
                    )
                } else {
                    Modifier
                },
            ).testTag("chatAttachmentOpen"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            Modifier
                .size(38.dp)
                .clip(RoundedCornerShape(Radii.md))
                .background(if (isOut) PantopusColors.appTextInverse.copy(alpha = 0.18f) else PantopusColors.primary50),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(
                PantopusIcon.FileText,
                contentDescription = null,
                size = 19.dp,
                tint = if (isOut) ink else PantopusColors.primary600,
            )
        }
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(name, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            val about = listOfNotNull(file.kindLabel, file.fileSize?.let(::chatFileSize)).joinToString(" \u00B7 ")
            Text(about, fontSize = 12.sp, color = ink.copy(alpha = 0.8f))
        }
    }
}
