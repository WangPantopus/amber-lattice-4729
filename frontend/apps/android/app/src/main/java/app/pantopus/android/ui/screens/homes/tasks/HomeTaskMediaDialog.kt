package app.pantopus.android.ui.screens.homes.tasks

import android.content.Context
import android.text.format.Formatter
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.homes.HomeTaskMediaDto
import app.pantopus.android.data.homes.HOME_EVIDENCE_MIMES
import app.pantopus.android.ui.screens.homes.claim_evidence.PrivateHomeFilePreview
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import java.io.IOException
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val MEDIA_DIALOG_FRACTION = 0.94f

@Composable
fun HomeTaskMediaDialog(controller: HomeTaskMediaController) {
    val state by controller.state.collectAsStateWithLifecycle()
    var removing by remember { mutableStateOf<HomeTaskMediaDto?>(null) }
    val choose = rememberTaskMediaPicker(controller)
    HomeTaskResumeEffect(controller::resume, controller::pause)
    DisposableEffect(controller) { onDispose { controller.close() } }
    Dialog(
        onDismissRequest = controller::close,
        properties =
            DialogProperties(
                usePlatformDefaultWidth = false,
                securePolicy = SecureFlagPolicy.SecureOn,
            ),
    ) {
        Surface(Modifier.fillMaxWidth().fillMaxHeight(MEDIA_DIALOG_FRACTION).testTag("homeTaskMedia"), color = PantopusColors.appSurface) {
            Column(
                Modifier.padding(Spacing.s4).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(Spacing.s3),
            ) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("Photos and files")
                    TextButton(onClick = controller::close) { Text("Close") }
                }
                if (!state.active) {
                    Text(state.error ?: "The files are hidden.")
                } else {
                    choose.error?.let { Text(it, color = PantopusColors.error) }
                    TaskMediaContent(state, controller, choose.launch) { removing = it }
                }
            }
        }
    }
    removing?.let { record ->
        AlertDialog(
            onDismissRequest = { removing = null },
            title = { Text("Remove this file?") },
            text = { Text("Nobody can open it any more. The task still shows that it was there.") },
            confirmButton = {
                TextButton(onClick = {
                    removing = null
                    controller.remove(record)
                }) { Text("Remove") }
            },
            dismissButton = { TextButton(onClick = { removing = null }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun TaskMediaContent(
    state: HomeTaskMediaState,
    controller: HomeTaskMediaController,
    choose: () -> Unit,
    remove: (HomeTaskMediaDto) -> Unit,
) {
    val context = LocalContext.current
    Text("Photos, PDFs and text files up to 25 MB. Only people who can see this task can open them.")
    if (state.busy) CircularProgressIndicator()
    state.error?.let { Text(it, color = PantopusColors.error) }
    state.notice?.let { Text(it) }
    if (state.mayChoose) TextButton(onClick = choose, modifier = Modifier.testTag("homeTaskMedia.choose")) { Text("Add a photo or file") }
    TaskMediaPendingControls(state, controller::upload, controller::discardUnsent, controller::acknowledgeRemovedUpload)
    state.removing?.let { original ->
        Text("We couldn't tell whether it was removed.")
        TextButton(onClick = { controller.retryRemoval(original.id) }, enabled = state.mayRetryRemoval) { Text("Try again") }
    }
    state.media.forEach { record ->
        Text(taskFileName(record))
        Text(mediaStatus(context, record))
        if (record.available) TextButton(onClick = { controller.open(record) }, enabled = !state.busy) { Text("Open") }
        if (state.mayRemove(record)) {
            TextButton(onClick = { remove(record) }) {
                Text(if (record.cleanupPending == true) "Finish removing" else "Remove")
            }
        }
    }
    state.preview?.let { preview ->
        Text(taskFileName(preview.record))
        PrivateHomeFilePreview(preview.content.bytes, preview.content.mimeType)
        TextButton(onClick = controller::reload) { Text("Close file") }
    }
    TextButton(onClick = controller::reload, enabled = !state.busy) { Text("Reload") }
}

@Composable
internal fun TaskMediaPendingControls(
    state: HomeTaskMediaState,
    upload: (String) -> Unit,
    discard: (String) -> Unit,
    acknowledge: (String) -> Unit,
) {
    state.pending?.let { pending ->
        Text("Chosen: ${pending.localName}")
        if (state.mayAcknowledge) {
            Text("This file was removed. Clear it before you choose another one.")
            TextButton(onClick = { acknowledge(pending.id) }, modifier = Modifier.testTag("homeTaskMedia.clearRemoved")) {
                Text("Clear it")
            }
        } else {
            Text("It isn't saved yet. If saving doesn't go through, press Save again.")
            TextButton(
                onClick = { upload(pending.id) },
                enabled = state.mayRetryUpload,
                modifier = Modifier.testTag("homeTaskMedia.retry"),
            ) {
                Text("Save")
            }
            if (state.mayDiscard) TextButton(onClick = { discard(pending.id) }) { Text("Don't add it") }
        }
    }
}

/** A stored file is named after its upload (task-attachment-<id>.png), which says nothing to a person: "Photo, Dec 26, 7:34 AM". */
internal fun taskFileName(record: HomeTaskMediaDto): String {
    if (!record.fileName.startsWith("task-attachment-", ignoreCase = true)) return record.fileName
    val mime = record.mimeType.orEmpty()
    val kind =
        when {
            mime.startsWith("image/") -> "Photo"
            mime == "application/pdf" -> "PDF"
            mime.startsWith("text/") -> "Text file"
            else -> "File"
        }
    val added = record.createdAt?.let { runCatching { OffsetDateTime.parse(it).atZoneSameInstant(ZoneId.systemDefault()) }.getOrNull() }
    return if (added == null) kind else "$kind, ${added.format(ADDED_AT)}"
}

private val ADDED_AT = DateTimeFormatter.ofPattern("MMM d, h:mm a", Locale.US)

private fun mediaStatus(
    context: Context,
    record: HomeTaskMediaDto,
): String =
    when (record.state) {
        "legacy" -> "This older file can't be opened. Add it again."
        "reserved" -> "Saving didn't finish. Remove it, then add the file again."
        "retired" -> if (record.cleanupPending == true) "Removing it isn't finished." else "Removed"
        else -> Formatter.formatShortFileSize(context, record.fileSize)
    }

@Composable
private fun rememberTaskMediaPicker(controller: HomeTaskMediaController): TaskMediaPicker {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var revision by remember { mutableStateOf<Int?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    val picker =
        rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            val ticket = revision
            revision = null
            if (uri != null && ticket != null) {
                scope.launch {
                    try {
                        val file = readTaskMediaSelection(context, uri)
                        try {
                            // The system picker pauses the activity. Wait for the same panel's current access check.
                            controller.state.first {
                                val ready = it.active && !it.busy
                                !it.visible || it.error != null || ready
                            }
                            controller.picked(file.name, file.mimeType, file.bytes, ticket)
                        } finally {
                            file.bytes.fill(0)
                        }
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (failure: IOException) {
                        error = failure.message ?: "Could not read this file. Choose it again."
                    } catch (failure: IllegalArgumentException) {
                        error = failure.message ?: "Choose a supported file of 25 MB or less."
                    } catch (failure: SecurityException) {
                        error = failure.message ?: "The selected file is no longer available. Choose it again."
                    } catch (failure: IllegalStateException) {
                        error = failure.message ?: "Choose a supported file of 25 MB or less."
                    }
                }
            }
        }
    return TaskMediaPicker({
        controller.beginPick()?.let { ticket ->
            error = null
            revision = ticket
            picker.launch(HOME_EVIDENCE_MIMES.toTypedArray())
        }
    }, error)
}

private data class TaskMediaPicker(val launch: () -> Unit, val error: String?)
