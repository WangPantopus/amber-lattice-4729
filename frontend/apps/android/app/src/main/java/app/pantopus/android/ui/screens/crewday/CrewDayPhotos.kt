package app.pantopus.android.ui.screens.crewday

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayPhotoDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.crewDayMessage
import app.pantopus.android.data.posts.PostCameraPhotos
import app.pantopus.android.ui.screens.compose.listing.ListingPhotoProcessor
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import coil.request.CachePolicy
import coil.request.ImageRequest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

/** One photo picked here: its [file] (already without its place or camera), then the [path] a write names it by. */
class CrewDayPicked(
    val key: String,
    val file: File,
    val path: String? = null,
    val problem: String? = null,
) {
    val sending: Boolean get() = path == null && problem == null

    fun sent(path: String) = CrewDayPicked(key, file, path)

    fun failed(why: String) = CrewDayPicked(key, file, problem = why)

    fun again() = CrewDayPicked(key, file)
}

/**
 * Photos sent one at a time as they are picked. One that fails says why and is sent again with a tap. They are [kept]
 * under [name] while the app is away: the camera often closes the app behind it, and the photos before that one stay.
 */
@Suppress("LongParameterList")
class CrewDayPhotoTray(
    private val scope: CoroutineScope,
    private val kept: SavedStateHandle,
    private val name: String,
    val max: Int,
    /** False: a photo that arrived leaves the tray, since the page itself shows it then. */
    private val keepsSent: Boolean = true,
    private val send: suspend (ByteArray) -> NetworkResult<String>,
) {
    private val _photos = MutableStateFlow(restored())
    val photos: StateFlow<List<CrewDayPicked>> = _photos.asStateFlow()

    /** They wait here to be looked at before one goes up. */
    val check = CrewDayPhotoCheck(scope, kept, "$name.check")

    /** Photos picked or taken that aren't in the list yet. */
    val reading: StateFlow<Int> = check.waiting

    /** One of the last ones couldn't be read. */
    val unread: StateFlow<Boolean> = check.unread

    val paths: List<String> get() = _photos.value.mapNotNull { it.path }

    init {
        _photos.value.filter { it.sending }.forEach(::upload)
    }

    /** Reads what was picked, or the camera's own [original], which is deleted once it is read. [stored]: already on the page. */
    fun take(
        context: Context,
        uris: List<Uri>,
        stored: Int = 0,
        original: File? = null,
    ) {
        check.take(context, uris, original, room = { max - stored - _photos.value.size })
    }

    /** They were looked at: now they go up. */
    fun useChecked() =
        check.use { file, _ ->
            val picked = CrewDayPicked(UUID.randomUUID().toString(), file)
            put(_photos.value + picked)
            upload(picked)
        }

    fun remove(key: String) {
        _photos.value.firstOrNull { it.key == key }?.file?.delete()
        put(_photos.value.filterNot { it.key == key })
    }

    fun retry(key: String) {
        val picked = _photos.value.firstOrNull { it.key == key && it.problem != null }?.again() ?: return
        replace(picked)
        upload(picked)
    }

    fun clear() {
        _photos.value.forEach { it.file.delete() }
        put(emptyList())
        check.clear()
    }

    private fun replace(picked: CrewDayPicked) = put(_photos.value.map { if (it.key == picked.key) picked else it })

    private fun put(photos: List<CrewDayPicked>) {
        _photos.value = photos
        val list = JSONArray(photos.map { JSONObject().put("key", it.key).put("file", it.file.path).put("path", it.path) })
        kept[name] = list.toString()
    }

    /** What was here when the app was closed. One that never arrived is sent again, if its file is still there. */
    private fun restored(): List<CrewDayPicked> =
        runCatching {
            val list = JSONArray(kept.get<String>(name) ?: return emptyList())
            List(list.length()) { list.getJSONObject(it) }
                .map { CrewDayPicked(it.getString("key"), File(it.getString("file")), it.optString("path").ifEmpty { null }) }
                .filter { it.path != null || it.file.exists() }
        }.getOrDefault(emptyList())

    private fun upload(picked: CrewDayPicked) {
        scope.launch {
            val jpeg = withContext(Dispatchers.IO) { runCatching { picked.file.readBytes() }.getOrNull() }
            if (jpeg == null) return@launch replace(picked.failed(CREW_DAY_UNREADABLE))
            when (val result = send(jpeg)) {
                is NetworkResult.Success -> if (keepsSent) replace(picked.sent(result.data)) else remove(picked.key)
                is NetworkResult.Failure -> replace(picked.failed(result.error.crewDayMessage))
            }
        }
    }
}

/**
 * Reads what was picked or taken and makes each one an upload: a JPEG 1,600 px at most, without where it was taken. They
 * lie beside a post's camera photos, which the app clears at sign-out and at a later launch.
 */
internal suspend fun Context.crewDayFiles(uris: List<Uri>): List<File> =
    withContext(Dispatchers.IO) {
        uris.mapNotNull { uri ->
            runCatching {
                val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() }
                val jpeg = bytes?.let { ListingPhotoProcessor.uploadData(it) }
                jpeg?.let { PostCameraPhotos.newFile(cacheDir).apply { writeBytes(it) } }
            }.getOrNull()
        }
    }

internal const val CREW_DAY_UNREADABLE = "That photo couldn't be read. Try another."

/** The photos so far, each removable, then "Take a photo" and "Choose photos" while there is room. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CrewDayPhotoPicker(
    photos: List<CrewDayPicked>,
    tray: CrewDayPhotoTray,
    modifier: Modifier = Modifier,
    /** Photos the page already has: they count too. */
    stored: Int = 0,
    enabled: Boolean = true,
) {
    val context = LocalContext.current
    val unread by tray.unread.collectAsStateWithLifecycle()
    val library =
        rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(tray.max.coerceAtLeast(2))) {
            tray.take(context, it, stored)
        }
    val camera = rememberCrewDayCamera { tray.take(context, listOf(Uri.fromFile(it)), stored, original = it) }
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        if (photos.isNotEmpty()) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                photos.forEachIndexed {
                        at,
                        photo,
                    ->
                    PickedPhoto(photo, at + 1, enabled, { tray.remove(photo.key) }, { tray.retry(photo.key) })
                }
            }
        }
        CrewDayProblem(photos.firstNotNullOfOrNull { it.problem } ?: CREW_DAY_UNREADABLE.takeIf { unread })
        CrewDayPhotoCheckHost(tray.check, tray::useChecked)
        val waiting by tray.reading.collectAsStateWithLifecycle()
        if (photos.size + stored + waiting < tray.max) {
            CrewDayButton(
                "Take a photo",
                onClick = camera,
                style = CrewDayButtonStyle.Secondary,
                icon = PantopusIcon.Camera,
                enabled = enabled,
                modifier = Modifier.testTag("crewDay.photos.camera"),
            )
            CrewDayButton(
                "Choose photos",
                onClick = { library.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                style = CrewDayButtonStyle.Secondary,
                icon = PantopusIcon.Image,
                enabled = enabled,
                modifier = Modifier.testTag("crewDay.photos.add"),
            )
        }
    }
}

/** Opens the phone's camera, asking to use it first where the person hasn't said yes. */
@Composable
internal fun rememberCrewDayCamera(onTaken: (File) -> Unit): () -> Unit {
    val context = LocalContext.current
    // Kept through the app being closed behind the camera.
    var waiting by rememberSaveable { mutableStateOf<String?>(null) }
    val camera =
        rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { taken ->
            // The camera's own file says where it was taken: it goes once it is read, or at once when nothing was taken.
            waiting?.let(::File)?.let { if (taken && it.exists()) onTaken(it) else it.delete() }
            waiting = null
        }

    fun open() {
        val file = PostCameraPhotos.newFile(context.cacheDir)
        waiting = file.path
        runCatching { camera.launch(FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)) }
            .onFailure {
                file.delete()
                waiting = null
            }
    }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { if (it) open() }
    return {
        val allowed = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        if (allowed) open() else ask.launch(Manifest.permission.CAMERA)
    }
}

@Composable
private fun PickedPhoto(
    photo: CrewDayPicked,
    number: Int,
    enabled: Boolean,
    onRemove: () -> Unit,
    onRetry: () -> Unit,
) {
    Box(modifier = Modifier.size(PICKED)) {
        AsyncImage(
            model = photo.file,
            contentDescription = "Photo $number",
            contentScale = ContentScale.Crop,
            modifier = Modifier.fillMaxSize().clip(RoundedCornerShape(Radii.lg)),
        )
        if (photo.path == null) {
            Box(
                modifier =
                    Modifier
                        .fillMaxSize()
                        .clip(RoundedCornerShape(Radii.lg))
                        .background(PantopusColors.sheetScrimDark)
                        .then(if (photo.problem != null) Modifier.clickable(role = Role.Button, onClick = onRetry) else Modifier),
                // The corner's 48 dp for × take in the middle of so small a picture: the arrow that sends it again stands below them.
                contentAlignment = if (photo.sending) Alignment.Center else Alignment.BottomCenter,
            ) {
                if (photo.sending) {
                    CircularProgressIndicator(
                        color = PantopusColors.appTextInverse,
                        strokeWidth = Spacing.s1 / 2,
                        modifier = Modifier.size(Spacing.s6),
                    )
                } else {
                    PantopusIconImage(
                        PantopusIcon.RefreshCw,
                        "Send photo $number again",
                        modifier = Modifier.padding(bottom = Spacing.s3),
                        size = Spacing.s6,
                        tint = PantopusColors.appTextInverse,
                    )
                }
            }
        }
        RemoveCorner(number, enabled, Modifier.align(Alignment.TopEnd), onRemove)
    }
}

/** The × in a photo's corner: small to look at, 48 dp to touch. */
@Composable
internal fun RemoveCorner(
    number: Int,
    enabled: Boolean,
    modifier: Modifier,
    onRemove: () -> Unit,
) {
    Box(
        modifier = modifier.size(Spacing.s12).clickable(enabled = enabled, role = Role.Button, onClick = onRemove),
        contentAlignment = Alignment.TopEnd,
    ) {
        Box(
            modifier = Modifier.padding(Spacing.s1).size(Spacing.s6).clip(CircleShape).background(PantopusColors.sheetScrimDark),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(PantopusIcon.X, "Remove photo $number", size = Spacing.s4, tint = PantopusColors.appTextInverse)
        }
    }
}

/** Offered over a photo in full, on a page that provides it: [paths] are a sent report's photos, which may be taken out again. */
class CrewDayPhotoOut(
    val paths: List<String>,
    val ask: (String) -> Unit,
)

val LocalCrewDayPhotoOut = compositionLocalOf<CrewDayPhotoOut?> { null }

/**
 * Photos the server sent, on links signed for a short time and new with every read: kept under the photo's own path, so a
 * page that reads itself again doesn't blink, and in memory only. [lead]: the first one takes the full width.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CrewDayPhotos(
    photos: List<CrewDayPhotoDto>,
    label: String,
    modifier: Modifier = Modifier,
    lead: Boolean = false,
    onRemove: ((String) -> Unit)? = null,
) {
    val shown = photos.filter { it.url.isNotBlank() }
    if (shown.isEmpty()) return
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        if (lead) {
            StoredPhoto(
                shown.first(),
                "$label 1",
                ContentScale.FillWidth,
                Modifier.fillMaxWidth().heightIn(
                    min = LEAD_MIN,
                    max = LEAD_MAX,
                ).clickable(role = Role.Button) { open = shown.first().path },
            )
        }
        val rest = if (lead) shown.drop(1) else shown
        if (rest.isNotEmpty()) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                rest.forEach { photo ->
                    val number = shown.indexOf(photo) + 1
                    Box(modifier = Modifier.size(PICKED)) {
                        StoredPhoto(
                            photo,
                            "$label $number",
                            ContentScale.Crop,
                            Modifier.fillMaxSize().clickable(role = Role.Button) { open = photo.path },
                        )
                        onRemove?.let { RemoveCorner(number, true, Modifier.align(Alignment.TopEnd)) { it(photo.path) } }
                    }
                }
            }
        }
    }
    shown.firstOrNull { it.path == open }?.let { photo ->
        Dialog(onDismissRequest = { open = null }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
            Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appText), contentAlignment = Alignment.Center) {
                AsyncImage(
                    rememberStored(photo),
                    contentDescription = label,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier.fillMaxSize(),
                )
                Box(
                    modifier =
                        Modifier
                            .align(Alignment.TopEnd)
                            .statusBarsPadding()
                            .padding(Spacing.s2)
                            .size(Spacing.s12)
                            .clip(CircleShape)
                            .background(PantopusColors.sheetScrimDark)
                            .clickable(role = Role.Button) { open = null },
                    contentAlignment = Alignment.Center,
                ) { PantopusIconImage(PantopusIcon.X, "Close", tint = PantopusColors.appTextInverse) }
                LocalCrewDayPhotoOut.current?.takeIf { photo.path in it.paths }?.let { out ->
                    CrewDayButton(
                        "Take this photo out",
                        onClick = {
                            open = null
                            out.ask(photo.path)
                        },
                        modifier = Modifier.align(Alignment.BottomCenter).padding(Spacing.s4).testTag("crewDay.photo.takeOut"),
                        style = CrewDayButtonStyle.Secondary,
                    )
                }
            }
        }
    }
}

@Composable
private fun StoredPhoto(
    photo: CrewDayPhotoDto,
    label: String,
    scale: ContentScale,
    modifier: Modifier,
) {
    AsyncImage(
        rememberStored(photo),
        contentDescription = "$label, opens in full",
        contentScale = scale,
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurfaceSunken)
                .border(HAIRLINE, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .then(modifier),
    )
}

@Composable
private fun rememberStored(photo: CrewDayPhotoDto): ImageRequest {
    val context = LocalContext.current
    return remember(photo.url) {
        ImageRequest
            .Builder(context)
            .data(photo.url)
            .memoryCacheKey(photo.path)
            .placeholderMemoryCacheKey(photo.path)
            .diskCachePolicy(CachePolicy.DISABLED)
            .build()
    }
}

private val PICKED = 88.dp
private val LEAD_MIN = 160.dp
private val LEAD_MAX = 320.dp
private val HAIRLINE = 1.dp
