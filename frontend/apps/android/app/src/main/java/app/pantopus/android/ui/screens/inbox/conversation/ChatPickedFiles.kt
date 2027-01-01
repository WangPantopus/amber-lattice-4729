package app.pantopus.android.ui.screens.inbox.conversation

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import app.pantopus.android.data.chats.ChatFileResult
import app.pantopus.android.data.chats.ChatMediaPreparation
import app.pantopus.android.data.chats.PreparedChatFile
import java.util.UUID

/** How many files a message can hold. */
internal const val MAX_CHAT_FILES = 5

internal class PickedChatFile(val source: Uri, val file: PreparedChatFile)

/**
 * The files of one pick, read and made ready in their order, and one sentence about any that can't be sent. Blocking.
 * A photo's own name stays on the phone (`namePhotos` false): cameras put the time and more in it.
 */
internal fun Context.readPicked(
    uris: List<Uri>,
    room: Int,
    namePhotos: Boolean,
    typeOf: (Uri) -> String? = contentResolver::getType,
): Pair<List<PickedChatFile>, String?> {
    val files = mutableListOf<PickedChatFile>()
    val problems = mutableListOf<String>()
    uris.take(room).forEach { uri ->
        val name = nameOf(uri)
        val byName = MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.orEmpty().substringAfterLast('.', ""))
        val type = typeOf(uri) ?: byName ?: "image/jpeg"
        val extension = type.substringAfter('/', "bin").substringBefore('+')
        val shown = name.takeIf { namePhotos || !type.startsWith("image/") } ?: "chat-${UUID.randomUUID()}.$extension"
        when (val result = ChatMediaPreparation.read(this, uri, type, shown)) {
            is ChatFileResult.Ready -> files += PickedChatFile(uri, result.file)
            is ChatFileResult.Refused -> problems += result.reason
        }
    }
    if (uris.size > room) problems += "A message can hold $MAX_CHAT_FILES files."
    return files to problems.joinToString(" ").ifEmpty { null }
}

private fun Context.nameOf(uri: Uri): String? =
    runCatching {
        contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { row ->
            if (row.moveToFirst()) row.getString(0)?.takeIf { it.isNotBlank() } else null
        }
    }.getOrNull()
