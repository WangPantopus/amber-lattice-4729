@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.inbox.conversation

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.MediaStore
import android.widget.Toast
import androidx.annotation.RequiresApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import app.pantopus.android.ui.screens.shared.media.PostMediaItem
import app.pantopus.android.ui.screens.shared.media.PostMediaKind
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/** The full-screen viewer's Save and Share: the file is read with the person's sign-in, then kept or handed on. */
@Composable
internal fun ChatMediaActions(
    item: PostMediaItem,
    read: suspend (PostMediaItem, File) -> File?,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember(item.id) { mutableStateOf<String?>(null) }

    fun run(
        name: String,
        use: suspend (File) -> String?,
    ) {
        if (busy != null) return
        busy = name
        scope.launch {
            val file = read(item, ChatMediaUrl.openedFilesFolder(context.cacheDir))
            val said = if (file == null) "Couldn\u2019t read this. Check your connection and try again." else use(file)
            said?.let { Toast.makeText(context, it, Toast.LENGTH_SHORT).show() }
            busy = null
        }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        // Before Android 10 the gallery needs a permission of its own; Share still hands the file to a gallery app.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ViewerButton(PantopusIcon.Download, "Save", busy == "save") { run("save") { saveToGallery(context, it, item) } }
        }
        ViewerButton(PantopusIcon.Share, "Share", busy == "share") { run("share") { share(context, it, item) } }
    }
}

@Composable
private fun ViewerButton(
    icon: PantopusIcon,
    label: String,
    busy: Boolean,
    onClick: () -> Unit,
) {
    Box(
        Modifier
            .size(BUTTON)
            .background(Color.Black.copy(alpha = GROUND), CircleShape)
            .clickable(enabled = !busy, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label }
            .testTag("mediaViewer$label"),
        contentAlignment = Alignment.Center,
    ) {
        if (busy) {
            CircularProgressIndicator(Modifier.size(ICON), color = Color.White, strokeWidth = 2.dp)
        } else {
            PantopusIconImage(icon, contentDescription = null, size = ICON, tint = Color.White)
        }
    }
}

private val BUTTON = 36.dp
private val ICON = 18.dp
private const val GROUND = 0.45f

private val PostMediaItem.mime get() = if (kind == PostMediaKind.Video) "video/mp4" else "image/jpeg"

private fun share(
    context: Context,
    file: File,
    item: PostMediaItem,
): String? {
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
    val send =
        Intent(Intent.ACTION_SEND)
            .setType(item.mime)
            .putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            .apply { clipData = ClipData.newRawUri(null, uri) }
    return try {
        context.startActivity(Intent.createChooser(send, null))
        null
    } catch (_: ActivityNotFoundException) {
        "No app here can take this."
    }
}

/** Into Pictures or Movies, in a Pantopus folder. A half-written file is never left behind. */
@RequiresApi(Build.VERSION_CODES.Q)
private suspend fun saveToGallery(
    context: Context,
    file: File,
    item: PostMediaItem,
): String =
    withContext(NonCancellable + Dispatchers.IO) {
        val isVideo = item.kind == PostMediaKind.Video
        val resolver = context.contentResolver
        val values =
            ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, "pantopus-${System.currentTimeMillis()}${if (isVideo) ".mp4" else ".jpg"}")
                put(MediaStore.MediaColumns.MIME_TYPE, item.mime)
                put(MediaStore.MediaColumns.RELATIVE_PATH, if (isVideo) "Movies/Pantopus" else "Pictures/Pantopus")
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            }
        val table = if (isVideo) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        val row = runCatching { resolver.insert(table, values) }.getOrNull()
        val saved =
            row != null &&
                runCatching {
                    checkNotNull(resolver.openOutputStream(row)).use { out -> file.inputStream().use { it.copyTo(out) } }
                    resolver.update(row, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
                }.isSuccess
        if (!saved && row != null) runCatching { resolver.delete(row, null, null) }
        if (saved) "Saved to your gallery." else "Couldn\u2019t save it. Check that your phone has free space, then try again."
    }
