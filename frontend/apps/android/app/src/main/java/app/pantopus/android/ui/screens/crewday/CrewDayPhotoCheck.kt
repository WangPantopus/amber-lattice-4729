package app.pantopus.android.ui.screens.crewday

import android.content.Context
import android.net.Uri
import androidx.lifecycle.SavedStateHandle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.io.File

/**
 * Photos that were picked or taken and wait to be looked at, on this phone only: nothing goes up or into a report before the
 * person says so. A part can be covered here, and then the first photo never leaves the phone. They are [kept] under [name]
 * while the app is away.
 */
class CrewDayPhotoCheck(
    private val scope: CoroutineScope,
    private val kept: SavedStateHandle,
    private val name: String,
) {
    private val _photos = MutableStateFlow(kept.get<ArrayList<String>>(name).orEmpty().map(::File).filter { it.exists() })
    val photos: StateFlow<List<File>> = _photos.asStateFlow()

    private val reading = MutableStateFlow(0)

    /** Being read, or waiting to be looked at: what is sent now would go without them. */
    val waiting: StateFlow<Int> =
        combine(reading, _photos) { read, photos -> read + photos.size }.stateIn(scope, SharingStarted.Eagerly, _photos.value.size)

    /** What a photo shows, by its path, where the page asks for named ones. */
    private var shown: Map<String, String> = kept.get<HashMap<String, String>>("$name.shows").orEmpty()

    private val _seen = MutableStateFlow(kept.get<ArrayList<String>>("$name.seen").orEmpty().toSet())

    /** The paths of those that were in front once. The others can't be used. */
    val seen: StateFlow<Set<String>> = _seen.asStateFlow()

    private val _open = MutableStateFlow(false)

    /** "Check this photo" is in front. Left without an answer, the photos wait behind a button. */
    val open: StateFlow<Boolean> = _open.asStateFlow()

    private val _unread = MutableStateFlow(false)

    /** One of the last ones couldn't be read. */
    val unread: StateFlow<Boolean> = _unread.asStateFlow()

    /**
     * Reads what was picked, or the camera's own [original], which is deleted once it is read. [room]: how many still fit.
     * [shows]: what these show, which stays with each of them.
     */
    fun take(
        context: Context,
        uris: List<Uri>,
        original: File?,
        room: () -> Int,
        shows: String? = null,
        onTooMany: () -> Unit = {},
    ) {
        if (uris.isEmpty()) return
        reading.update { it + 1 }
        val app = context.applicationContext
        scope.launch {
            val files = app.crewDayFiles(uris)
            original?.delete()
            _unread.value = files.size < uris.size
            val free = (room() - _photos.value.size).coerceAtLeast(0)
            files.drop(free).forEach { it.delete() }
            if (files.size > free) onTooMany()
            put(_photos.value + files.take(free))
            shows?.let { what -> putShown(shown + files.take(free).associate { it.path to what }) }
            reading.update { it - 1 }
            _open.value = _photos.value.isNotEmpty()
        }
    }

    fun look() {
        _open.value = _photos.value.isNotEmpty()
    }

    fun later() {
        _open.value = false
    }

    fun saw(photo: File) = putSeen(_seen.value + photo.path)

    fun leaveOut(photo: File) {
        photo.delete()
        put(_photos.value - photo)
    }

    /** The covered photo takes the place of the first one, which is deleted here and now. False: nothing changed. */
    suspend fun cover(
        context: Context,
        photo: File,
        boxes: List<CrewDayCover>,
        color: Int,
    ): Boolean {
        val made = context.applicationContext.crewDayCovered(photo, boxes, color) ?: return false
        putSeen(_seen.value + made.path)
        val what = shown[photo.path]
        put(_photos.value.map { if (it == photo) made else it })
        what?.let { putShown(shown + (made.path to it)) }
        photo.delete()
        return true
    }

    /** Each one was looked at: from here on they are the caller's. They count as [waiting] until [into] has each one. */
    fun use(into: suspend (File, String?) -> Unit) {
        val files = _photos.value
        if (files.isEmpty() || files.any { it.path !in _seen.value }) return
        reading.update { it + 1 }
        val what = shown
        put(emptyList())
        scope.launch {
            files.forEach { into(it, what[it.path]) }
            reading.update { it - 1 }
        }
    }

    fun clear() {
        _photos.value.forEach { it.delete() }
        put(emptyList())
        _unread.value = false
    }

    private fun put(photos: List<File>) {
        _photos.value = photos
        kept[name] = ArrayList(photos.map { it.path })
        putSeen(_seen.value.filterTo(mutableSetOf()) { path -> photos.any { it.path == path } })
        putShown(shown.filterKeys { path -> photos.any { it.path == path } })
        if (photos.isEmpty()) _open.value = false
    }

    private fun putShown(byPath: Map<String, String>) {
        shown = byPath
        kept["$name.shows"] = HashMap(byPath)
    }

    private fun putSeen(paths: Set<String>) {
        _seen.value = paths
        kept["$name.seen"] = ArrayList(paths)
    }
}
