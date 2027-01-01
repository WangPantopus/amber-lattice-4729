@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.inbox.conversation

import androidx.compose.runtime.Immutable
import app.pantopus.android.data.api.models.chats.ChatAttachmentDto
import app.pantopus.android.ui.screens.shared.media.PostMediaItem
import app.pantopus.android.ui.screens.shared.media.PostMediaKind
import java.util.Locale
import kotlin.math.max
import kotlin.math.roundToLong

/** A photo or video of a message, as the group in its bubble and the full-screen viewer show it. */
@Immutable
internal data class ChatMediaItem(
    val id: String,
    val kind: PostMediaKind,
    val url: String,
    /** A small copy of a photo, or a video's first frame; null when a video has none. */
    val stillUrl: String?,
    val liveUrl: String? = null,
    /** Width over height, upright, when the server knows it. */
    val ratio: Float? = null,
    val durationMs: Long? = null,
    /** The same photo as picked on this phone. */
    val local: ChatLocalPhoto? = null,
) {
    val viewerItem get() = PostMediaItem(id = id, kind = kind, url = url, thumbnailUrl = stillUrl, liveVideoUrl = liveUrl)

    /** "0:07", "1:02:30" */
    val lengthLabel: String?
        get() {
            val ms = durationMs?.takeIf { kind == PostMediaKind.Video && it > 0 } ?: return null
            val total = max(1L, (ms / 1000.0).roundToLong())
            val (minutes, seconds) = total % 3600 / 60 to total % 60
            return if (total >= 3600) {
                String.format(Locale.US, "%d:%02d:%02d", total / 3600, minutes, seconds)
            } else {
                String.format(Locale.US, "%d:%02d", minutes, seconds)
            }
        }
}

/** What a message carries: photos and videos in the order they were sent, and the files that are neither. */
@Immutable
internal class ChatMedia(
    val items: List<ChatMediaItem>,
    val files: List<ChatAttachmentDto>,
) {
    val isEmpty get() = items.isEmpty() && files.isEmpty()
}

internal fun chatMediaOf(content: ChatBubbleContent): ChatMedia {
    val all = content.attachments
    val local = (content.body as? ChatBubbleBody.Image)?.local.orEmpty()
    // Still sending: the pictures just picked, from memory.
    if (all.isEmpty()) return ChatMedia(local.map { ChatMediaItem(it.id, PostMediaKind.Image, "", null, local = it) }, emptyList())
    // The moving half of a live photo goes with its still.
    val shown = all.filter { clip -> all.none { it.liveVideoFileId == clip.id && clip.livePhotoFileId == it.id } }
    val (media, files) = shown.partition { (it.isPhoto || it.isVideo) && ChatMediaUrl.resolve(it.fileUrl) != null }
    val photos = media.filter { it.isPhoto }
    return ChatMedia(
        items = media.map { file -> itemOf(file, all, local.takeIf { it.size == photos.size }?.getOrNull(photos.indexOf(file))) },
        files = files,
    )
}

private val ChatAttachmentDto.isPhoto get() = mimeType.orEmpty().startsWith("image/")
private val ChatAttachmentDto.isVideo get() = mimeType.orEmpty().startsWith("video/")

private fun itemOf(
    file: ChatAttachmentDto,
    all: List<ChatAttachmentDto>,
    local: ChatLocalPhoto?,
): ChatMediaItem {
    val url = ChatMediaUrl.resolve(file.fileUrl).orEmpty()
    val clip = all.firstOrNull { it.id == file.liveVideoFileId && it.livePhotoFileId == file.id }
    val live = clip?.takeIf { file.isPhoto }?.let { ChatMediaUrl.resolve(it.fileUrl) }
    val (width, height) = (file.width ?: 0) to (file.height ?: 0)
    return ChatMediaItem(
        id = file.id,
        kind =
            when {
                live != null -> PostMediaKind.LivePhoto
                file.isPhoto -> PostMediaKind.Image
                else -> PostMediaKind.Video
            },
        url = url,
        stillUrl = ChatMediaUrl.resolve(file.thumbnailUrl) ?: if (file.isPhoto) ChatMediaUrl.thumbnail(url) ?: url else null,
        liveUrl = live,
        ratio = if (width > 0 && height > 0) width.toFloat() / height else null,
        durationMs = file.durationMs,
        local = local,
    )
}

/** What a file is, for people: "PDF", "Spreadsheet", or its ending. */
internal val ChatAttachmentDto.kindLabel: String
    get() {
        val mime = mimeType.orEmpty()
        FILE_KINDS.firstOrNull { (part, _) -> part in mime }?.let { return it.second }
        val ending = originalFilename.orEmpty().substringAfterLast('.', "")
        return if (ending.length in 1..5) ending.uppercase(Locale.US) else "File"
    }

private val FILE_KINDS =
    listOf(
        "application/pdf" to "PDF",
        "wordprocessingml" to "Word document",
        "msword" to "Word document",
        "spreadsheetml" to "Spreadsheet",
        "ms-excel" to "Spreadsheet",
        "csv" to "Spreadsheet",
        "presentationml" to "Presentation",
        "powerpoint" to "Presentation",
        "audio/" to "Audio",
        "zip" to "Archive",
        "text/" to "Text",
    )

internal fun chatFileSize(bytes: Int): String =
    when {
        bytes >= 1_000_000 -> String.format(Locale.US, "%.1f MB", bytes / 1_000_000.0)
        bytes >= 1_000 -> "${bytes / 1_000} KB"
        else -> "$bytes B"
    }
