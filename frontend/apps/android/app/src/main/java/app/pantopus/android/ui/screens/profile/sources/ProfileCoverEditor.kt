@file:Suppress("LongMethod", "LongParameterList", "MagicNumber")

package app.pantopus.android.ui.screens.profile.sources

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.graphics.drawable.toBitmap
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.posts.PostCameraPhotos
import app.pantopus.android.data.profile.ProfileCoverRepository
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.screens.mailbox.cards.readUpright
import app.pantopus.android.ui.screens.profile.ProfileAvatar
import app.pantopus.android.ui.screens.profile.profileLargeText
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import coil.imageLoader
import coil.request.ImageRequest
import coil.request.SuccessResult
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import javax.inject.Inject
import kotlin.math.max
import kotlin.math.roundToInt
import coil.size.Size as CoilSize

// "Picture at the top" of your own profile: choose a photo or take one, then drag and pinch it in a window of the
// top's own shape, with your portrait where it will stand. Opened from the sky when there is no picture yet, and from
// the picture itself (ProfileCoverViewer) to change or adjust it.

data class ProfileCoverEditorState(
    val picture: Bitmap? = null,
    val crop: ProfileCoverCrop = ProfileCoverCrop(),
    /** The crop the window opened with: closing with another one asks first. */
    val opened: ProfileCoverCrop = ProfileCoverCrop(),
    /** The picture is new: it is sent with its frame. */
    val isNew: Boolean = false,
    val reading: Boolean = false,
    val saving: Boolean = false,
    val problem: String? = null,
    val saved: ProfileCover? = null,
) {
    val ratio: Float get() = picture?.let { it.width.toFloat() / it.height } ?: 1f
    val holdsWork: Boolean get() = saved == null && picture != null && (isNew || crop != opened)
}

@HiltViewModel
class ProfileCoverEditorViewModel
    @Inject
    constructor(
        private val covers: ProfileCoverRepository,
        @ApplicationContext private val context: Context,
    ) : ViewModel() {
        private val _state = MutableStateFlow(ProfileCoverEditorState())
        val state: StateFlow<ProfileCoverEditorState> = _state.asStateFlow()

        /** Opens the picture at the top now, placed as it stands there. */
        fun open(
            cover: ProfileCover,
            shape: Float,
        ) {
            if (_state.value.picture != null || _state.value.reading) return
            _state.update { it.copy(reading = true, problem = null) }
            viewModelScope.launch {
                val picture = fetch(cover.url)
                _state.update { s ->
                    when {
                        // One was chosen meanwhile.
                        s.picture != null -> s
                        picture == null ->
                            s.copy(
                                reading = false,
                                problem = "Couldn't open your picture. Check your connection, or choose another one.",
                            )
                        else -> {
                            val crop = ProfileCoverFit.cropShowing(cover, shape)
                            s.copy(picture = picture, crop = crop, opened = crop, reading = false)
                        }
                    }
                }
            }
        }

        private suspend fun fetch(url: String): Bitmap? {
            val request = ImageRequest.Builder(context).data(url).size(CoilSize.ORIGINAL).allowHardware(false).build()
            return (context.imageLoader.execute(request) as? SuccessResult)?.drawable?.toBitmap()
        }

        /** Reads a picked or taken picture; one that can't be read leaves the picture before it. */
        fun use(
            uri: Uri,
            then: () -> Unit = {},
        ) {
            _state.update { it.copy(reading = true, problem = null) }
            viewModelScope.launch {
                val picture = withContext(Dispatchers.IO) { readUpright(context, uri).also { then() } }
                _state.update { s ->
                    if (picture == null) {
                        s.copy(reading = false, problem = "Couldn't read that picture. Try another one.")
                    } else {
                        s.copy(picture = picture, crop = ProfileCoverCrop(), isNew = true, reading = false)
                    }
                }
            }
        }

        fun place(crop: ProfileCoverCrop) = _state.update { if (it.saving) it else it.copy(crop = crop) }

        fun cameraRefused() =
            _state.update { it.copy(problem = "Pantopus can't use the camera. You can allow it in your phone's settings.") }

        fun cameraMissing() = _state.update { it.copy(problem = "Couldn't open the camera. Choose a photo instead.") }

        /** Sends the picture and its frame, or only the frame. */
        fun save(shape: Float) {
            val s = _state.value
            val picture = s.picture ?: return
            if (s.saving || !s.holdsWork) return
            _state.update { it.copy(saving = true, problem = null) }
            viewModelScope.launch {
                val part = ProfileCoverFit.part(s.crop, s.ratio, shape)
                val result =
                    if (s.isNew) covers.save(withContext(Dispatchers.Default) { jpeg(picture) }, part) else covers.move(part)
                when (result) {
                    is NetworkResult.Success -> {
                        // Opened before the page draws it, so the top never shows an empty band.
                        val cover = result.data?.also { if (s.isNew) fetch(it.url) }
                        _state.update { it.copy(saving = cover != null, saved = cover, problem = SAVE_PROBLEM.takeIf { cover == null }) }
                    }
                    is NetworkResult.Failure ->
                        _state.update {
                            it.copy(saving = false, problem = (result.error as? NetworkError.ClientError)?.message ?: SAVE_PROBLEM)
                        }
                }
            }
        }

        /** At most 2400 px on its long side, as the server keeps it. */
        private fun jpeg(picture: Bitmap): ByteArray {
            val shrink = LONG_SIDE.toFloat() / max(picture.width, picture.height)
            val sent =
                if (shrink >= 1f) {
                    picture
                } else {
                    val width = max(1, (picture.width * shrink).roundToInt())
                    Bitmap.createScaledBitmap(picture, width, max(1, (picture.height * shrink).roundToInt()), true)
                }
            return ByteArrayOutputStream().also { sent.compress(Bitmap.CompressFormat.JPEG, 88, it) }.toByteArray()
        }

        private companion object {
            const val LONG_SIDE = 2400
            const val SAVE_PROBLEM = "Couldn't save your picture. Check your connection and try again."
        }
    }

/** What the top holds after a change here, until the page has read itself again; null is the sky. */
internal class ProfileCoverSaved(
    val cover: ProfileCover?,
)

data class ProfileCoverRemovalState(
    val removing: Boolean = false,
    val problem: String? = null,
)

/** Taking the picture off, from the whole screen. */
@HiltViewModel
class ProfileCoverRemovalViewModel
    @Inject
    constructor(
        private val covers: ProfileCoverRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow(ProfileCoverRemovalState())
        val state: StateFlow<ProfileCoverRemovalState> = _state.asStateFlow()

        fun remove(onRemoved: () -> Unit) {
            if (_state.value.removing) return
            _state.value = ProfileCoverRemovalState(removing = true)
            viewModelScope.launch {
                when (covers.remove()) {
                    is NetworkResult.Success -> {
                        _state.value = ProfileCoverRemovalState()
                        onRemoved()
                    }
                    is NetworkResult.Failure ->
                        _state.value = ProfileCoverRemovalState(problem = "Couldn't remove it. Check your connection and try again.")
                }
            }
        }

        fun dismiss() {
            if (!_state.value.removing) _state.value = ProfileCoverRemovalState()
        }
    }

/** What the window opens with: nothing yet, the photo library or the camera (what was tapped on the whole screen). */
internal enum class ProfileCoverStart { None, Library, Camera }

/** Whether this phone has a camera, for "Take a photo". */
internal fun Context.hasCamera(): Boolean = packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)

@Composable
internal fun ProfileCoverEditor(
    /** One per opening: a new one starts afresh. */
    session: String,
    current: ProfileCover?,
    top: ProfileCoverTop,
    start: ProfileCoverStart,
    name: String,
    portraitUrl: String?,
    userId: String,
    /** The window goes: with the picture once it is saved, null when it was left. */
    onClose: (ProfileCover?) -> Unit,
) {
    val vm: ProfileCoverEditorViewModel = hiltViewModel(key = "coverEditor-$session")
    val s by vm.state.collectAsStateWithLifecycle()
    val shape = top.shape.coerceIn(ProfileCoverFit.SHAPES)
    LaunchedEffect(s.saved) { s.saved?.let(onClose) }
    var confirmLeave by remember { mutableStateOf(false) }
    val leave: () -> Unit = {
        when {
            s.saving -> Unit
            s.holdsWork -> confirmLeave = true
            else -> onClose(null)
        }
    }
    BackHandler(onBack = leave)

    val photos = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri -> uri?.let { vm.use(it) } }
    val choose = { photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
    val take = rememberCoverCamera(vm)
    var started by rememberSaveable(session) { mutableStateOf(false) }
    LaunchedEffect(session) {
        current?.let { vm.open(it, shape) }
        if (!started) {
            started = true
            when (start) {
                ProfileCoverStart.None -> Unit
                ProfileCoverStart.Library -> choose()
                ProfileCoverStart.Camera -> take()
            }
        }
    }

    Column(Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("profileCoverEditor")) {
        EditorTopBar(title = "Picture at the top", onClose = leave, onSaveDraft = null, draftEnabled = false)
        Column(
            Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Preview(s, shape, top.mark, name, portraitUrl, userId, onChoose = choose, onPlace = vm::place)
            if (s.picture != null) {
                // Cropping looks like hiding, and it isn't.
                Text(
                    "Only this part shows at the top. A tap shows the whole picture, including what you leave out here.",
                    style = SourcesType.secondary.copy(color = PantopusColors.appText),
                )
                ZoomSlider(s, shape, vm::place)
            }
            s.problem?.let {
                Text(
                    it,
                    style = SourcesType.secondary.copy(color = PantopusColors.error),
                    modifier = Modifier.testTag("profileCoverProblem"),
                )
            }
            Choices(s, onChoose = choose, onTake = take)
            if (s.picture == null) {
                Text(
                    "Anyone who opens your profile sees it at the top, and a tap shows them the whole picture.",
                    style = SourcesType.secondary,
                )
            }
        }
        if (s.picture != null) {
            Column(Modifier.fillMaxWidth().background(PantopusColors.appSurface).navigationBarsPadding().padding(16.dp)) {
                PrimaryButton(
                    title = if (s.saving) "Saving…" else "Save",
                    onClick = { vm.save(shape) },
                    isEnabled = s.holdsWork && !s.reading,
                    isLoading = s.saving,
                    modifier = Modifier.fillMaxWidth().testTag("profileCoverSave"),
                )
            }
        }
    }
    if (confirmLeave) {
        LeaveDialog(onLeave = { onClose(null) }, onDismiss = { confirmLeave = false })
    }
}

/** "Choose a photo" and "Take a photo", one under the other: "Choose another photo" doesn't fit half a phone's width. */
@Composable
private fun Choices(
    s: ProfileCoverEditorState,
    onChoose: () -> Unit,
    onTake: () -> Unit,
) {
    val context = LocalContext.current
    val ready = !s.saving && !s.reading
    val wide = Modifier.fillMaxWidth()
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (s.picture == null) {
            PrimaryButton("Choose a photo", onChoose, wide.testTag("profileCoverChoose"), isEnabled = ready)
        } else {
            GhostButton("Choose another photo", onChoose, wide.testTag("profileCoverChoose"), isEnabled = ready)
        }
        if (remember { context.hasCamera() }) {
            GhostButton("Take a photo", onTake, wide.testTag("profileCoverTake"), isEnabled = ready)
        }
    }
}

@Composable
private fun LeaveDialog(
    onLeave: () -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Leave without saving your picture?") },
        confirmButton = {
            TextButton(onClick = {
                onDismiss()
                onLeave()
            }) { Text("Leave without saving", color = PantopusColors.error) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Keep changing") } },
    )
}

/** Opens the phone's camera app, asking for the camera first when it has to; the photo's file goes once it is read. */
@Composable
private fun rememberCoverCamera(vm: ProfileCoverEditorViewModel): () -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    // Saveable, so the photo still lands if the app was stopped while the camera was open.
    var pending by rememberSaveable { mutableStateOf<String?>(null) }
    val camera =
        rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { taken ->
            val file = pending?.let(::File)
            pending = null
            when {
                file == null -> Unit
                taken -> vm.use(Uri.fromFile(file)) { file.delete() }
                else -> scope.launch(Dispatchers.IO) { file.delete() }
            }
        }
    val shoot = {
        val file = PostCameraPhotos.newFile(context.cacheDir)
        pending = file.path
        runCatching { camera.launch(FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)) }
            .onFailure {
                pending = null
                vm.cameraMissing()
            }
        Unit
    }
    val permission =
        rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) shoot() else vm.cameraRefused()
        }
    return {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            shoot()
        } else {
            permission.launch(Manifest.permission.CAMERA)
        }
    }
}

/** The top as it will look: the picture in the top's shape, and the portrait where it stands, so nothing hides behind it. */
@Composable
private fun Preview(
    s: ProfileCoverEditorState,
    shape: Float,
    markShare: Float,
    name: String,
    portraitUrl: String?,
    userId: String,
    onChoose: () -> Unit,
    onPlace: (ProfileCoverCrop) -> Unit,
) {
    val corners = RoundedCornerShape(20.dp)
    BoxWithConstraints(
        Modifier
            .fillMaxWidth()
            .clip(corners)
            .background(PantopusColors.appSurface)
            .border(1.dp, PantopusColors.appBorder, corners),
    ) {
        val mark = maxWidth * markShare.coerceIn(0.24f, 0.4f)
        val topHeight = maxWidth / shape
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Box(Modifier.fillMaxWidth().height(topHeight + mark / 2), contentAlignment = Alignment.TopCenter) {
                Box(Modifier.fillMaxWidth().height(topHeight).background(PantopusColors.appSurfaceSunken)) {
                    val picture = s.picture
                    if (picture != null) {
                        CropWindow(picture, s, shape, onPlace)
                    } else {
                        Column(
                            Modifier
                                .fillMaxSize()
                                .clickable(enabled = !s.reading, role = Role.Button, onClick = onChoose)
                                .semantics(mergeDescendants = true) { contentDescription = "No picture yet. Choose a photo" }
                                // Above the portrait, which stands over the lower half.
                                .padding(bottom = mark / 2)
                                .testTag("profileCoverEmpty"),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterVertically),
                        ) {
                            PantopusIconImage(
                                icon = PantopusIcon.Image,
                                contentDescription = null,
                                size = 28.dp,
                                tint = PantopusColors.appTextSecondary,
                            )
                            if (!profileLargeText()) Text("No picture yet", style = SourcesType.secondary)
                        }
                    }
                    if (s.reading) {
                        Box(
                            Modifier.fillMaxSize().background(PantopusColors.appSurfaceSunken.copy(alpha = 0.6f)),
                            contentAlignment = Alignment.Center,
                        ) {
                            CircularProgressIndicator(
                                color = PantopusColors.primary600,
                                modifier = Modifier.size(32.dp).semantics { contentDescription = "Opening the picture" },
                            )
                        }
                    }
                }
                Box(
                    Modifier
                        .align(Alignment.BottomCenter)
                        .size(mark)
                        .clip(CircleShape)
                        .background(PantopusColors.appSurface)
                        .clearAndSetSemantics { },
                    contentAlignment = Alignment.Center,
                ) {
                    ProfileAvatar(name = name, photoUrl = portraitUrl, seed = userId, size = mark * 0.62f)
                }
            }
            Text(
                name,
                style = SourcesType.name,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp).clearAndSetSemantics { },
            )
        }
    }
}

@Composable
private fun CropWindow(
    picture: Bitmap,
    s: ProfileCoverEditorState,
    shape: Float,
    onPlace: (ProfileCoverCrop) -> Unit,
) {
    val painter = remember(picture) { BitmapPainter(picture.asImageBitmap()) }
    val now by rememberUpdatedState(s)
    val place by rememberUpdatedState(onPlace)
    val nudge = { dx: Float, dy: Float ->
        place(now.crop.changed(now.ratio, shape, dx = dx, dy = dy))
        true
    }
    Box(
        Modifier
            .fillMaxSize()
            .clipToBounds()
            .pointerInput(picture, shape) {
                // One finger moves it, two enlarge it; the page under it stays still.
                detectTransformGestures { _, pan, zoom, _ ->
                    place(now.crop.changed(now.ratio, shape, zoom, pan.x / size.width, pan.y / size.height))
                }
            }.drawBehind { drawPart(painter, ProfileCoverFit.part(now.crop, now.ratio, shape)) }
            .semantics {
                contentDescription = "Your picture. The slider below makes it larger."
                customActions =
                    listOf(
                        CustomAccessibilityAction("Show more of the left") { nudge(0.2f, 0f) },
                        CustomAccessibilityAction("Show more of the right") { nudge(-0.2f, 0f) },
                        CustomAccessibilityAction("Show more of the top") { nudge(0f, 0.2f) },
                        CustomAccessibilityAction("Show more of the bottom") { nudge(0f, -0.2f) },
                    )
            }.testTag("profileCoverCrop"),
    )
}

@Composable
private fun ZoomSlider(
    s: ProfileCoverEditorState,
    shape: Float,
    onPlace: (ProfileCoverCrop) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(
            "Drag to move it. Pinch or use the slider to make it larger.",
            style = SourcesType.secondary,
            modifier = Modifier.clearAndSetSemantics { },
        )
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            PantopusIconImage(PantopusIcon.Image, contentDescription = null, size = 14.dp, tint = PantopusColors.appTextSecondary)
            Slider(
                value = s.crop.zoom,
                onValueChange = { onPlace(s.crop.changed(s.ratio, shape, scale = it / s.crop.zoom)) },
                valueRange = ProfileCoverCrop.ZOOMS,
                enabled = !s.saving,
                colors =
                    SliderDefaults.colors(
                        thumbColor = PantopusColors.primary600,
                        activeTrackColor = PantopusColors.primary600,
                        inactiveTrackColor = PantopusColors.appBorderStrong,
                    ),
                modifier =
                    Modifier
                        .weight(1f)
                        .semantics { contentDescription = "How large the picture is" }
                        .testTag("profileCoverZoom"),
            )
            PantopusIconImage(PantopusIcon.Image, contentDescription = null, size = 22.dp, tint = PantopusColors.appTextSecondary)
        }
    }
}
