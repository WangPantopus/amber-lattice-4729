package app.pantopus.android.ui.screens.dispatch

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.dispatch.DispatchPhotoDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.dispatch.DispatchRepository
import app.pantopus.android.data.files.FilesRepository
import app.pantopus.android.ui.screens.compose.listing.ListingPhotoProcessor
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import coil.compose.AsyncImage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.UUID

/** One photo picked for a request or a job's proof: its bytes (already re-encoded, so no location), and its upload. */
data class DispatchUpload(
    val key: String,
    val bytes: ByteArray,
    val fileId: String? = null,
    val failed: Boolean = false,
) {
    val uploading: Boolean get() = fileId == null && !failed

    override fun equals(other: Any?): Boolean =
        other is DispatchUpload && other.key == key && other.fileId == fileId && other.failed == failed

    override fun hashCode(): Int = key.hashCode()
}

/**
 * Photos for a dispatch, each uploaded the moment it is picked with the existing `POST /api/files/upload`
 * (`file_type=general`; contract addendum, `ta-core` H). A failed one shows so and can be tapped to try again.
 */
class DispatchPhotoUploads(
    private val files: FilesRepository,
    private val scope: CoroutineScope,
) {
    private val _photos = MutableStateFlow<List<DispatchUpload>>(emptyList())
    val photos: StateFlow<List<DispatchUpload>> = _photos.asStateFlow()

    /** The ids to send, once every photo is up. */
    val fileIds: List<String> get() = _photos.value.mapNotNull { it.fileId }

    val busy: Boolean get() = _photos.value.any { it.uploading }

    fun add(picked: List<ByteArray>) {
        val room = DispatchRepository.MAX_PHOTOS - _photos.value.size
        picked.take(room.coerceAtLeast(0)).forEach { bytes ->
            val upload = DispatchUpload(key = UUID.randomUUID().toString(), bytes = bytes)
            _photos.update { it + upload }
            send(upload)
        }
    }

    fun remove(key: String) = _photos.update { list -> list.filterNot { it.key == key } }

    fun retry(key: String) {
        val upload = _photos.value.firstOrNull { it.key == key && it.failed } ?: return
        val again = upload.copy(failed = false)
        _photos.update { list -> list.map { if (it.key == key) again else it } }
        send(again)
    }

    fun clear() {
        _photos.value = emptyList()
    }

    private fun send(upload: DispatchUpload) {
        scope.launch {
            val result =
                files.uploadFile(
                    filename = "dispatch-${upload.key.take(NAME_KEY_LENGTH)}.jpg",
                    mimeType = "image/jpeg",
                    bytes = upload.bytes,
                    fileType = DispatchRepository.PHOTO_FILE_TYPE,
                )
            _photos.update { list ->
                list.map {
                    when {
                        it.key != upload.key -> it
                        result is NetworkResult.Success -> it.copy(fileId = result.data.file.id)
                        else -> it.copy(failed = true)
                    }
                }
            }
        }
    }
}

/** Opens the photo picker; what is picked is re-encoded (dropping location data) and handed to [onPicked]. */
@Composable
fun rememberDispatchPhotoPicker(onPicked: (List<ByteArray>) -> Unit): () -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val launcher =
        rememberLauncherForActivityResult(
            contract = ActivityResultContracts.PickMultipleVisualMedia(maxItems = DispatchRepository.MAX_PHOTOS),
        ) { uris ->
            if (uris.isEmpty()) return@rememberLauncherForActivityResult
            scope.launch {
                val processed =
                    withContext(Dispatchers.IO) {
                        uris.mapNotNull { uri ->
                            runCatching { context.contentResolver.openInputStream(uri)?.use { it.readBytes() } }
                                .getOrNull()
                                ?.let { ListingPhotoProcessor.uploadData(it) }
                        }
                    }
                if (processed.isNotEmpty()) onPicked(processed)
            }
        }
    return { launcher.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
}

/** The picked photos in a row, each removable, a failed one tappable to try again, then "Add photos" while room is left. */
@Composable
fun DispatchPhotoRow(
    photos: List<DispatchUpload>,
    onAdd: () -> Unit,
    onRemove: (String) -> Unit,
    onRetry: (String) -> Unit,
    modifier: Modifier = Modifier,
    addLabel: String = "Add photos",
) {
    Row(
        modifier = modifier.horizontalScroll(rememberScrollState()).testTag("dispatch.photos"),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        photos.forEach { photo -> PickedPhoto(photo, onRemove, onRetry) }
        if (photos.size < DispatchRepository.MAX_PHOTOS) {
            Column(
                modifier =
                    Modifier
                        .size(PHOTO_SIZE)
                        .clip(RoundedCornerShape(12.dp))
                        .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(12.dp))
                        .background(PantopusColors.appSurface)
                        .clickable(role = Role.Button, onClick = onAdd)
                        .testTag("dispatch.photos.add"),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                PantopusIconImage(PantopusIcon.Camera, null, size = 20.dp, tint = PantopusColors.appTextSecondary)
                Text(addLabel, fontSize = 11.sp, fontWeight = FontWeight.Medium, color = PantopusColors.appTextSecondary)
            }
        }
    }
}

@Composable
private fun PickedPhoto(
    photo: DispatchUpload,
    onRemove: (String) -> Unit,
    onRetry: (String) -> Unit,
) {
    Box(
        modifier =
            Modifier
                .size(PHOTO_SIZE)
                .clip(RoundedCornerShape(12.dp))
                .then(if (photo.failed) Modifier.clickable(onClickLabel = "Try again") { onRetry(photo.key) } else Modifier),
    ) {
        AsyncImage(
            model = photo.bytes,
            contentDescription = "Photo",
            contentScale = ContentScale.Crop,
            modifier = Modifier.size(PHOTO_SIZE),
        )
        when {
            photo.uploading ->
                Box(Modifier.size(PHOTO_SIZE).background(PantopusColors.sheetScrimDark), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = PantopusColors.appTextInverse, strokeWidth = 2.dp, modifier = Modifier.size(20.dp))
                }
            photo.failed ->
                Box(Modifier.size(PHOTO_SIZE).background(PantopusColors.sheetScrimDark), contentAlignment = Alignment.Center) {
                    PantopusIconImage(PantopusIcon.RefreshCw, "Try again", size = 20.dp, tint = PantopusColors.appTextInverse)
                }
        }
        Box(
            modifier =
                Modifier
                    .align(Alignment.TopEnd)
                    .padding(4.dp)
                    .size(22.dp)
                    .clip(CircleShape)
                    .background(PantopusColors.sheetScrimDark)
                    .clickable(role = Role.Button, onClickLabel = "Remove photo") { onRemove(photo.key) },
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(PantopusIcon.XCircle, "Remove photo", size = 14.dp, tint = PantopusColors.appTextInverse)
        }
    }
}

/** Photos the server sent (already without location), in a row. */
@Composable
fun DispatchServerPhotos(
    photos: List<DispatchPhotoDto>,
    modifier: Modifier = Modifier,
) {
    val shown = photos.filter { !it.url.isNullOrBlank() }
    if (shown.isEmpty()) return
    Row(modifier = modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        shown.forEach { photo ->
            AsyncImage(
                model = photo.url,
                contentDescription = "Photo",
                contentScale = ContentScale.Crop,
                modifier = Modifier.size(PHOTO_SIZE).clip(RoundedCornerShape(12.dp)),
            )
        }
    }
}

private val PHOTO_SIZE = 76.dp

/** How much of a photo's key names its upload. */
private const val NAME_KEY_LENGTH = 8
