@file:Suppress("LongMethod", "TooManyFunctions", "MagicNumber", "LongParameterList")

package app.pantopus.android.ui.screens.profile.sources

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.exifinterface.media.ExifInterface
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.profile.ProfileShelfRepository
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.profile.profileLargeText
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import coil.compose.SubcomposeAsyncImage
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.util.UUID
import javax.inject.Inject

// The owner's shelf (CONTRACT P3.1, board 1's "On Maria's shelf"): up to five things, each a picture and a few words,
// in the order they stand. Pictures go through today's upload (`file_type=profile_shelf`, a kind the public portfolio
// grid never lists); the whole shelf is saved at once, so reordering is the order sent and removing is leaving one
// out. Moving and removing are buttons, so TalkBack does everything a finger does.

/** One thing on the shelf being edited. */
data class ShelfItem(
    val key: String,
    /** The picture's file id once uploaded (a shelf object's id is its picture's file id). */
    val fileId: String?,
    val pictureUrl: String?,
    /** The picked picture, shown while it uploads. */
    val local: Uri? = null,
    val caption: String,
    val uploading: Boolean = false,
    /** Uploaded in this sitting and not saved: deleted again if the shelf is left unsaved. */
    val fresh: Boolean = false,
)

data class ShelfEditorState(
    val loading: Boolean = true,
    val loadFailed: Boolean = false,
    val saving: Boolean = false,
    val items: List<ShelfItem> = emptyList(),
    val problem: String? = null,
    /** The first thing left without words, after a save that stopped for it (its caption takes the focus). */
    val missing: String? = null,
    val saved: Boolean = false,
    private val initial: List<String> = emptyList(),
) {
    val room: Int get() = (ProfileShelfRepository.MOST - items.size).coerceAtLeast(0)
    val dirty: Boolean get() = signature() != initial

    /** Leaving now would drop something, so it is asked about first. */
    val asksBeforeLeaving: Boolean get() = dirty && !saved

    fun signature(): List<String> = items.map { "${it.fileId ?: it.key}|${it.caption.trim()}" }

    fun withInitial(): ShelfEditorState = copy(initial = signature())
}

@HiltViewModel
class ProfileShelfEditorViewModel
    @Inject
    constructor(
        private val shelf: ProfileShelfRepository,
        @ApplicationContext private val context: Context,
    ) : ViewModel() {
        private val _state = MutableStateFlow(ShelfEditorState())
        val state: StateFlow<ShelfEditorState> = _state.asStateFlow()

        /** The editor was left without saving: a picture still adding is deleted when its upload ends. */
        private var closed = false

        /** A save got no answer either way: it may have been kept, so leaving checks before it deletes ([discard]). */
        private var saveUnsure = false
        private val uploads = Mutex()

        fun load() {
            _state.update { it.copy(loading = true, loadFailed = false) }
            viewModelScope.launch {
                when (val result = shelf.mine()) {
                    is NetworkResult.Success ->
                        _state.update { s ->
                            s
                                .copy(
                                    loading = false,
                                    items =
                                        result.data.take(ProfileShelfRepository.MOST).map { o ->
                                            ShelfItem(key = o.id, fileId = o.id, pictureUrl = o.pictureUrl, caption = o.caption)
                                        },
                                ).withInitial()
                        }
                    is NetworkResult.Failure -> _state.update { it.copy(loading = false, loadFailed = true) }
                }
            }
        }

        /** Adds picked pictures, one upload at a time in the order picked; each stays on the shelf only once saved. */
        fun add(uris: List<Uri>) {
            if (closed) return
            uris.take(_state.value.room).forEach { uri ->
                val key = UUID.randomUUID().toString()
                _state.update {
                    it.copy(
                        items = it.items + ShelfItem(key, null, null, local = uri, caption = "", uploading = true, fresh = true),
                        problem = null,
                    )
                }
                viewModelScope.launch { uploads.withLock { upload(key, uri) } }
            }
        }

        private suspend fun upload(
            key: String,
            uri: Uri,
        ) {
            if (_state.value.items.none { it.key == key }) return
            val picture = withContext(Dispatchers.IO) { readPicture(uri) }
            if (picture == null) {
                _state.update { s ->
                    s.copy(items = s.items.filterNot { it.key == key }, problem = "Couldn't read that picture. Try another one.")
                }
                return
            }
            when (val result = shelf.upload(picture.name, picture.mime, picture.bytes)) {
                is NetworkResult.Success -> {
                    val file = result.data
                    if (closed || _state.value.items.none { it.key == key }) {
                        // Taken off, or the editor left, while it uploaded: nothing else would ever delete the file.
                        drop(listOf(file.fileId))
                        return
                    }
                    _state.update { s ->
                        val items =
                            s.items.map {
                                if (it.key == key) it.copy(fileId = file.fileId, pictureUrl = file.url, uploading = false) else it
                            }
                        // The line about waiting goes once the pictures are in.
                        s.copy(items = items, problem = s.problem.takeUnless { it == WAITING && items.none { item -> item.uploading } })
                    }
                }
                is NetworkResult.Failure ->
                    _state.update { s ->
                        s.copy(
                            items = s.items.filterNot { it.key == key },
                            problem = sentence(result.error, "Couldn't add that picture. Try another one."),
                        )
                    }
            }
        }

        fun setCaption(
            key: String,
            value: String,
        ) = _state.update { s ->
            s.copy(
                items = s.items.map { if (it.key == key) it.copy(caption = value.take(ProfileShelfRepository.CAPTION_MOST)) else it },
                missing = null,
            )
        }

        fun move(
            key: String,
            by: Int,
        ) = _state.update { s ->
            val from = s.items.indexOfFirst { it.key == key }
            val to = from + by
            if (from < 0 || to !in s.items.indices) {
                s
            } else {
                s.copy(items = s.items.toMutableList().apply { add(to, removeAt(from)) })
            }
        }

        fun remove(key: String) {
            val item = _state.value.items.firstOrNull { it.key == key } ?: return
            _state.update { s -> s.copy(items = s.items.filterNot { it.key == key }) }
            if (item.fresh) item.fileId?.let { drop(listOf(it)) }
        }

        fun dismissProblem() = _state.update { it.copy(problem = null) }

        /** Leaving unsaved: pictures uploaded here are deleted again (quietly; the file is unlisted anyway). */
        fun discard() {
            closed = true
            val fresh = _state.value.items.filter { it.fresh }.mapNotNull { it.fileId }
            if (fresh.isEmpty()) return
            if (!saveUnsure) {
                drop(fresh)
                return
            }
            // A save whose answer never came may have been kept all the same: the pictures the shelf now holds stay,
            // or the page would show empty frames. If the shelf can't be read either, nothing is deleted.
            viewModelScope.launch(NonCancellable) {
                val mine = (shelf.mine() as? NetworkResult.Success)?.data ?: return@launch
                val kept = mine.map { it.id.lowercase() }.toSet()
                fresh.filterNot { it.lowercase() in kept }.forEach { shelf.drop(it) }
            }
        }

        /** Saves the whole shelf; stops first for a picture still adding or a thing left without words. */
        fun save() {
            val s = _state.value
            if (s.saving) return
            if (s.items.any { it.uploading }) {
                _state.update { it.copy(problem = WAITING) }
                return
            }
            s.items.firstOrNull { it.caption.isBlank() }?.let { empty ->
                _state.update { it.copy(problem = "Write a few words under each picture.", missing = empty.key) }
                return
            }
            _state.update { it.copy(saving = true, problem = null) }
            val objects = s.items.mapNotNull { item -> item.fileId?.let { it to item.caption.trim().replace(SPACES, " ") } }
            viewModelScope.launch {
                when (val result = shelf.save(objects)) {
                    is NetworkResult.Success -> {
                        saveUnsure = false
                        _state.update { st ->
                            st.copy(saving = false, saved = true, items = st.items.map { it.copy(fresh = false) }).withInitial()
                        }
                    }
                    is NetworkResult.Failure -> {
                        // Only a refusal says nothing was saved; a lost connection or a server error can come after the
                        // save was kept, and that stays in doubt until a save is answered.
                        if (result.error !is NetworkError.ClientError) saveUnsure = true
                        _state.update { it.copy(saving = false, problem = sentence(result.error, "Couldn't save your shelf. Try again.")) }
                    }
                }
            }
        }

        private fun drop(fileIds: List<String>) {
            viewModelScope.launch(NonCancellable) { fileIds.forEach { shelf.drop(it) } }
        }

        private class Picture(
            val name: String,
            val mime: String,
            val bytes: ByteArray,
        )

        /** The picked picture as sent: a PNG, JPEG or WebP as it is (a cut-out keeps its clear background), else a JPEG. */
        private fun readPicture(uri: Uri): Picture? =
            runCatching {
                val resolver = context.contentResolver
                val mime = resolver.getType(uri).orEmpty().lowercase()
                if (!mime.startsWith("image/")) return null
                val bytes = resolver.openInputStream(uri)?.use { readBounded(it, MAX_BYTES) } ?: return null
                val stem = "shelf-${UUID.randomUUID().toString().take(8)}"
                when (mime) {
                    "image/png" -> Picture("$stem.png", mime, bytes)
                    "image/jpeg" -> Picture("$stem.jpg", mime, bytes)
                    "image/webp" -> Picture("$stem.webp", mime, bytes)
                    else -> decodeToJpeg(bytes)?.let { Picture("$stem.jpg", "image/jpeg", it) }
                }
            }.getOrNull()

        private fun readBounded(
            stream: InputStream,
            maxBytes: Int,
        ): ByteArray? {
            val out = ByteArrayOutputStream()
            val buf = ByteArray(READ_BUFFER_BYTES)
            var total = 0
            var read = stream.read(buf)
            while (read >= 0) {
                total += read
                if (total > maxBytes) return null
                out.write(buf, 0, read)
                read = stream.read(buf)
            }
            return out.toByteArray()
        }

        private fun decodeToJpeg(bytes: ByteArray): ByteArray? {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            val longest = maxOf(bounds.outWidth, bounds.outHeight)
            val options = BitmapFactory.Options().apply { inSampleSize = sampleSize(longest) }
            val decoded =
                if (bounds.outWidth > 0 && bounds.outHeight > 0) {
                    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
                } else {
                    null
                } ?: return null
            var oriented: Bitmap? = null
            return try {
                val target = orient(decoded, exifOrientation(bytes)).also { oriented = it }
                val out = ByteArrayOutputStream()
                val compressed = target.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out)
                out.toByteArray().takeIf { compressed && it.isNotEmpty() }
            } finally {
                if (oriented != null && oriented !== decoded) oriented?.recycle()
                decoded.recycle()
            }
        }

        private fun sampleSize(longestEdge: Int): Int {
            var sample = 1
            var edge = longestEdge
            while (edge > MAX_DECODE_DIMENSION) {
                sample *= 2
                edge /= 2
            }
            return sample
        }

        private data class ExifOrientation(
            val degrees: Int,
            val flipped: Boolean,
        )

        private fun exifOrientation(bytes: ByteArray): ExifOrientation =
            runCatching {
                ByteArrayInputStream(bytes).use {
                    val exif = ExifInterface(it)
                    ExifOrientation(degrees = exif.rotationDegrees, flipped = exif.isFlipped)
                }
            }.getOrDefault(ExifOrientation(degrees = 0, flipped = false))

        private fun orient(
            bitmap: Bitmap,
            orientation: ExifOrientation,
        ): Bitmap {
            val degrees = orientation.degrees % DEGREES_FULL_TURN
            if (degrees == 0 && !orientation.flipped) return bitmap
            val matrix =
                Matrix().apply {
                    if (orientation.flipped) postScale(-1f, 1f)
                    if (degrees != 0) postRotate(degrees.toFloat())
                }
            return Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
        }

        private fun sentence(
            error: NetworkError,
            otherwise: String,
        ): String = (error as? NetworkError.ClientError)?.message ?: otherwise

        private companion object {
            const val MAX_BYTES = 20 * 1024 * 1024
            const val READ_BUFFER_BYTES = 8 * 1024
            const val MAX_DECODE_DIMENSION = 2048
            const val DEGREES_FULL_TURN = 360
            const val JPEG_QUALITY = 85

            /** Said when Save comes before the pictures are in, and taken back once they are. */
            const val WAITING = "Wait for the pictures to finish adding."
            val SPACES = Regex("\\s+")
        }
    }

/**
 * "Your shelf" over the page: the pictures with their words, moved and taken off with buttons, "Add a picture" and
 * Save shelf. [onClose] says whether the shelf was saved, so the page is read again.
 */
@Composable
internal fun ProfileShelfEditor(
    session: String,
    onClose: (saved: Boolean) -> Unit,
) {
    val vm: ProfileShelfEditorViewModel = hiltViewModel(key = "shelfEditor-$session")
    LaunchedEffect(session) { if (vm.state.value.loading) vm.load() }
    val s by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(s.saved) { if (s.saved) onClose(true) }
    var confirmLeave by remember { mutableStateOf(false) }
    val leave: () -> Unit = {
        when {
            // Only this page says when it couldn't be saved.
            s.saving -> Unit
            s.asksBeforeLeaving -> confirmLeave = true
            else -> {
                vm.discard()
                onClose(false)
            }
        }
    }
    BackHandler(onBack = leave)
    val focus = LocalFocusManager.current
    val captions = remember { mutableMapOf<String, FocusRequester>() }
    LaunchedEffect(s.missing) { s.missing?.let { key -> runCatching { captions[key]?.requestFocus() } } }

    // More than one picture at a time while there is room for more than one (the system picker needs two or more).
    val pickMany =
        rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(ProfileShelfRepository.MOST)) { uris ->
            vm.add(uris)
        }
    val pickOne = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri -> uri?.let { vm.add(listOf(it)) } }
    val onAdd: () -> Unit = {
        val request = PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
        if (s.room > 1) pickMany.launch(request) else pickOne.launch(request)
    }

    Column(Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("profileSources.shelfEditor")) {
        EditorTopBar(title = "Your shelf", onClose = leave, onSaveDraft = null, draftEnabled = false)
        Column(
            Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .imePadding()
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            when {
                s.loading -> {
                    Box(Modifier.semantics { contentDescription = "Opening your shelf" }) {
                        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            repeat(2) { Shimmer(height = 104.dp, cornerRadius = 16.dp, modifier = Modifier.fillMaxWidth()) }
                        }
                    }
                }
                s.loadFailed ->
                    Column(
                        Modifier.fillMaxWidth().padding(vertical = 24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Text("Couldn't open your shelf.", style = SourcesType.body.copy(color = PantopusColors.appTextSecondary))
                        GhostButton(title = "Try again", onClick = vm::load)
                    }
                else -> {
                    Text(
                        "Up to five things, each a picture and a few words, in the order they stand. " +
                            "Who sees your shelf is set in Share your profile.",
                        style = SourcesType.body.copy(color = PantopusColors.appTextSecondary),
                    )
                    s.items.forEachIndexed { index, item ->
                        ShelfEditorRow(
                            item = item,
                            index = index,
                            count = s.items.size,
                            saving = s.saving,
                            focus = captions.getOrPut(item.key) { FocusRequester() },
                            onCaption = { vm.setCaption(item.key, it) },
                            onMove = { by -> vm.move(item.key, by) },
                            onRemove = { vm.remove(item.key) },
                        )
                    }
                    if (s.room > 0) {
                        AddPictureButton(count = s.items.size, enabled = !s.saving, onClick = onAdd)
                    } else {
                        Text("Your shelf holds five things. Take one off to add another.", style = SourcesType.caption)
                    }
                }
            }
        }
        Column(
            Modifier
                .fillMaxWidth()
                .background(PantopusColors.appBg)
                .navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            s.problem?.let {
                Text(
                    it,
                    style = SourcesType.secondary.copy(color = PantopusColors.error),
                    modifier = Modifier.testTag("profileSources.shelfEditor.problem"),
                )
            }
            PrimaryButton(
                title = if (s.saving) "Saving…" else "Save shelf",
                onClick = {
                    focus.clearFocus()
                    vm.save()
                },
                isEnabled = !s.loading && !s.loadFailed,
                isLoading = s.saving,
                modifier = Modifier.fillMaxWidth().testTag("profileSources.shelfEditor.save"),
            )
        }
    }
    if (confirmLeave) {
        AlertDialog(
            onDismissRequest = { confirmLeave = false },
            title = { Text("Leave without saving your shelf?") },
            confirmButton = {
                TextButton(onClick = {
                    confirmLeave = false
                    vm.discard()
                    onClose(false)
                }) { Text("Leave without saving", color = PantopusColors.error) }
            },
            dismissButton = { TextButton(onClick = { confirmLeave = false }) { Text("Keep changing") } },
        )
    }
}

/** One thing: its picture, "Words under it" with its count, and Move earlier · Move later · Take off. */
@Composable
private fun ShelfEditorRow(
    item: ShelfItem,
    index: Int,
    count: Int,
    saving: Boolean,
    focus: FocusRequester,
    onCaption: (String) -> Unit,
    onMove: (Int) -> Unit,
    onRemove: () -> Unit,
) {
    val name = item.caption.trim().ifEmpty { "Picture ${index + 1}" }
    val large = profileLargeText()
    val fields: @Composable (Modifier) -> Unit = { modifier ->
        Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Words under it", style = SourcesType.title, modifier = Modifier.weight(1f))
                Text(
                    "${item.caption.length} of ${ProfileShelfRepository.CAPTION_MOST}",
                    style = SourcesType.caption,
                    modifier =
                        Modifier.semantics {
                            contentDescription = "${item.caption.length} of ${ProfileShelfRepository.CAPTION_MOST} characters"
                        },
                )
            }
            OutlinedTextField(
                value = item.caption,
                onValueChange = onCaption,
                singleLine = true,
                placeholder = { Text("A ladder to borrow") },
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .focusRequester(focus)
                        .semantics { contentDescription = "Words under $name" }
                        .testTag("profileSources.shelfEditor.caption.$index"),
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                ShelfIconButton(PantopusIcon.ArrowUp, "Move $name earlier", enabled = index > 0 && !saving) { onMove(-1) }
                ShelfIconButton(PantopusIcon.ArrowDown, "Move $name later", enabled = index < count - 1 && !saving) { onMove(1) }
                Spacer(Modifier.weight(1f))
                ShelfIconButton(
                    PantopusIcon.X,
                    "Take $name off your shelf",
                    enabled = !saving,
                    tag = "profileSources.shelfEditor.remove.$index",
                    onClick = onRemove,
                )
            }
        }
    }
    val card =
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(PantopusColors.appSurface)
            .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(16.dp))
            .padding(12.dp)
    if (large) {
        // At the largest text sizes the words get the whole width: the picture stands above them.
        Column(card, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            ShelfEditorPicture(item)
            fields(Modifier.fillMaxWidth())
        }
    } else {
        Row(card, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            ShelfEditorPicture(item)
            fields(Modifier.weight(1f))
        }
    }
}

@Composable
private fun ShelfEditorPicture(item: ShelfItem) {
    Box(
        Modifier
            .size(80.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(PantopusColors.appSurfaceSunken)
            .clearAndSetSemantics { },
        contentAlignment = Alignment.BottomCenter,
    ) {
        val model: Any? = item.local ?: item.pictureUrl
        if (model != null) {
            SubcomposeAsyncImage(
                model = model,
                contentDescription = null,
                contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxSize().alpha(if (item.uploading) 0.6f else 1f),
            )
        }
        if (item.uploading) {
            Text(
                "Adding…",
                style = SourcesType.caption.copy(color = PantopusColors.appTextInverse, fontWeight = FontWeight.SemiBold),
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().background(PantopusColors.appText.copy(alpha = 0.6f)).padding(vertical = 2.dp),
            )
        }
    }
}

@Composable
private fun ShelfIconButton(
    icon: PantopusIcon,
    label: String,
    enabled: Boolean,
    tag: String? = null,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .size(48.dp)
                .clip(RoundedCornerShape(24.dp))
                .clickable(enabled = enabled, role = Role.Button, onClickLabel = null, onClick = onClick)
                .semantics { contentDescription = label }
                .then(if (tag != null) Modifier.testTag(tag) else Modifier)
                .alpha(if (enabled) 1f else 0.4f),
        contentAlignment = Alignment.Center,
    ) {
        PantopusIconImage(icon = icon, contentDescription = null, size = 20.dp, tint = PantopusColors.appTextSecondary)
    }
}

/** "Add a picture · 2 of 5" in a dashed frame. */
@Composable
private fun AddPictureButton(
    count: Int,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    val border = PantopusColors.appBorderStrong
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 52.dp)
                .clip(RoundedCornerShape(16.dp))
                .drawBehind {
                    drawRoundRect(
                        color = border,
                        cornerRadius = CornerRadius(16.dp.toPx()),
                        style = Stroke(width = 2.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 4.dp.toPx()))),
                    )
                }.clickable(enabled = enabled, role = Role.Button, onClick = onClick)
                .padding(horizontal = 16.dp, vertical = 12.dp)
                .semantics(mergeDescendants = true) { }
                .testTag("profileSources.shelfEditor.add"),
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PantopusIconImage(icon = PantopusIcon.Image, contentDescription = null, size = 20.dp, tint = PantopusColors.appText)
        Text("Add a picture", style = SourcesType.title)
        Text("$count of ${ProfileShelfRepository.MOST}", style = SourcesType.body.copy(color = PantopusColors.appTextMuted))
    }
}

/** The blocks the owner's own shelf stands before when the server sent none (where the server would put it). */
private val SHELF_BEFORE = setOf("prompts", "pinned_posts", "with_others", "links", "rows")

/**
 * The owner's own first tab with a shelf to fill where the server sent none (it sends the shelf only when it holds
 * something): an empty shelf block, drawn only on the owner's page as "Add to your shelf".
 */
internal fun ProfilePage.withOwnShelf(): ProfilePage {
    val first = tabs.firstOrNull()?.takeIf { it.key == "person" } ?: return this
    if (first.blocks.any { it is ProfileBlock.Shelf }) return this
    val at = first.blocks.indexOfFirst { it.id in SHELF_BEFORE }.takeIf { it >= 0 } ?: first.blocks.size
    val blocks = first.blocks.toMutableList().apply { add(at, ProfileBlock.Shelf("shelf", "On ${header.firstName}'s shelf", emptyList())) }
    return copy(tabs = listOf(first.copy(blocks = blocks)) + tabs.drop(1))
}
