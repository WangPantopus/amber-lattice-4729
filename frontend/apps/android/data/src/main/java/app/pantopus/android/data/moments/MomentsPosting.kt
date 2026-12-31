@file:Suppress("MagicNumber", "TooGenericExceptionCaught", "TooManyFunctions")

package app.pantopus.android.data.moments

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.widget.Toast
import app.pantopus.android.data.api.models.moments.MomentAuthorDto
import app.pantopus.android.data.api.models.moments.MomentDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.sky.SkyWords
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.asRequestBody
import okio.BufferedSink
import okio.source
import org.json.JSONObject
import java.io.File
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import javax.inject.Inject
import javax.inject.Singleton

/** One Moment on its way up, as the map draws it (board P5: "Posting · 65%", then the ring appears). */
data class MomentPosting(
    /** The Moment's id: the server made it when Post was tapped. */
    val momentId: String,
    val kind: String,
    /** Where it pins; null for a Moment with no location (it shows only in the row of faces while it posts). */
    val latitude: Double?,
    val longitude: Double?,
    /** You, as your ring will show you, so the posting ring and the ring that follows it wear the same face. */
    val author: MomentAuthorDto? = null,
    /** 0 to 1: exporting a video is the first fifth, the upload the rest. */
    val progress: Float = 0f,
    val stage: Stage = Stage.PREPARING,
    /** What went wrong when [stage] is [Stage.FAILED]. */
    val message: String? = null,
) {
    /** [DONE]: it's live, and this stays on the map just until the map's own read has its ring, so nothing blinks. */
    enum class Stage { PREPARING, UPLOADING, CHECKING, DONE, FAILED }
}

/** What the person hears about a Moment that finished posting. */
sealed interface MomentPostingOutcome {
    data class Live(
        val moment: MomentDto,
    ) : MomentPostingOutcome

    /** The picture check or a review holds it before anyone sees it. */
    data class Held(
        val moment: MomentDto,
    ) : MomentPostingOutcome
}

/**
 * Uploads Moments' photos and videos in the background: it keeps going when the person leaves the camera or the
 * Moments tab, waits out a lost connection, and retries a failed upload a few times before it asks the person to try
 * again (brief: "Upload continues in the background with retries"). The Moment itself was made when Post was tapped,
 * so its location was checked while it was fresh; its time starts when the upload finishes.
 *
 * Each upload leaves a small note beside its file until it is in, so one the app was closed on is picked up at the
 * next launch for the same account ([resume]). Each also has a job with Android's WorkManager ([MomentUploadWorker]),
 * so it finishes after the app is swiped away too ([finishInBackground], REVIEW B7). Sign-out drops every upload, file,
 * note and job ([clearAccount]).
 */
@Singleton
class MomentsPosting
    @Inject
    constructor(
        @ApplicationContext private val context: Context,
        private val repository: MomentsRepository,
        private val network: NetworkMonitor,
    ) {
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        private val diskMutex = Mutex()
        private val jobs = ConcurrentHashMap<String, Job>()
        private val media = ConcurrentHashMap<String, MomentMediaFile>()
        private val prepared = ConcurrentHashMap<String, Prepared>()
        private val resuming = AtomicBoolean(false)

        /** Uploads the server refused for good (too long, unreadable, ended): a background job doesn't try them again. */
        private val refused = ConcurrentHashMap.newKeySet<String>()

        /** The parts of longer videos still to go up, by Moment (contract v3.11). */
        private val seriesParts = ConcurrentHashMap<String, Part>()

        /** Counts each upload note removed: a part waiting for the parts before it looks again. */
        private val notesChanged = MutableStateFlow(0)

        private val _posts = MutableStateFlow<List<MomentPosting>>(emptyList())

        /** Moments still posting, oldest first. */
        val posts: StateFlow<List<MomentPosting>> = _posts.asStateFlow()

        private val _outcomes = MutableSharedFlow<MomentPostingOutcome>(extraBufferCapacity = 4)

        /** Moments that finished posting: the map reads the area again and says so. */
        val outcomes: SharedFlow<MomentPostingOutcome> = _outcomes.asSharedFlow()

        /** Moment ids whose live ring is already shown by another map (such as Reinvented Pulse). */
        private val shownOnMap = MutableStateFlow<Set<String>>(emptySet())

        /** Moments made from the new Pulse's + in this run: once live, its list shows them first. */
        private val fromPulse = ConcurrentHashMap.newKeySet<String>()

        /** [momentId] was made from the new Pulse's +; told before it is started or posted. */
        fun madeFromPulse(momentId: String) {
            fromPulse += momentId
        }

        fun isFromPulse(momentId: String): Boolean = momentId in fromPulse

        /** Tells the posting ring that the map already carries [momentId], so the placeholder clears without blinking. */
        fun markShown(momentId: String) {
            shownOnMap.update { it + momentId }
        }

        /**
         * Starts uploading [file] for the Moment [moment], made a moment ago with `POST /api/moments`; [ready] is the video
         * as posting already prepared it (sized, with its poster and frames). The parts of a longer video are started in
         * order, and each goes up only once the parts before it are in (contract v3.11). [account] is the person posting:
         * a Business Moment's author is the business, and its upload still belongs to the person.
         */
        fun start(
            moment: MomentDto,
            file: MomentMediaFile,
            latitude: Double?,
            longitude: Double?,
            ready: PreparedVideo? = null,
            account: String? = null,
        ) {
            media[moment.id] = file
            ready?.let { prepared[moment.id] = Prepared(it.video, MP4, it.poster, it.frames) }
            moment.series?.let { seriesParts[moment.id] = Part(it.id, it.index) }
            val note = Note.of(moment, file, latitude, longitude, account)
            _posts.update { list ->
                list.filterNot { it.momentId == moment.id } +
                    MomentPosting(moment.id, moment.kind, latitude, longitude, author = moment.author)
            }
            run(moment.id, note)
            MomentUploadWorker.schedule(context, moment.id)
        }

        /** A text card has nothing to upload: it's live the moment it's posted. */
        fun posted(moment: MomentDto) {
            repository.announceChange()
            if (!waitsToShare(moment)) _outcomes.tryEmit(MomentPostingOutcome.Live(moment))
        }

        /**
         * The Sky's "Share later": a Moment waiting for its time is on no map yet, so nothing says it's live; a short note
         * says when it shares ("Your Moment shares at 6:40 pm."). True for such a Moment.
         */
        private fun waitsToShare(moment: MomentDto): Boolean {
            if (moment.state != "scheduled") return false
            val at = moment.shareAt?.let { runCatching { Instant.parse(it.replace("+00:00", "Z")) }.getOrNull() }
            if (at != null) {
                Handler(Looper.getMainLooper()).post { Toast.makeText(context, SkyWords.scheduledNotice(at), Toast.LENGTH_LONG).show() }
            }
            return true
        }

        /** "Try again" on a Moment that couldn't post. */
        fun retry(momentId: String) {
            if (media[momentId] == null) return
            refused.remove(momentId)
            update(momentId) { it.copy(stage = MomentPosting.Stage.PREPARING, progress = 0f, message = null) }
            run(momentId)
            MomentUploadWorker.schedule(context, momentId)
        }

        /**
         * Gives up on a Moment that couldn't post, or is still posting: the server's copy (still uploading, so nobody saw
         * it) goes too. For a part of a longer video, the parts after it go as well; the ones before it stay.
         */
        fun discard(momentId: String) {
            val part = seriesParts[momentId]
            if (part != null) dropLaterParts(part)
            drop(momentId)
            scope.launch {
                val diskPart = part ?: diskMutex.withLock { readNotes() }.firstOrNull { it.momentId == momentId }?.part
                if (diskPart != null) dropLaterPartsAsync(diskPart)
            }
        }

        private fun drop(momentId: String) {
            jobs.remove(momentId)?.cancel()
            MomentUploadWorker.cancel(context, momentId)
            fromPulse.remove(momentId)
            val removedMedia = media.remove(momentId)
            val removedPrepared = prepared.remove(momentId)
            refused.remove(momentId)
            seriesParts.remove(momentId)
            _posts.update { list -> list.filterNot { it.momentId == momentId } }
            scope.launch {
                diskMutex.withLock {
                    // A part not picked up yet after a restart has only its note and its file.
                    readNotes().firstOrNull { it.momentId == momentId }?.let { dropNote(it, deleteFile = true) }
                    deleteMediaFiles(removedMedia, removedPrepared)
                    removeNote(momentId)
                }
                repository.delete(momentId)
            }
        }

        /** A part that won't go up: the parts of its video after it go too (contract v3.11), the ones before it stay. */
        private fun dropLaterParts(part: Part) {
            val later = seriesParts.filterValues { it.after(part) }.keys.toSet()
            later.forEach(::drop)
        }

        private suspend fun dropLaterPartsAsync(part: Part) {
            val later =
                seriesParts.filterValues { it.after(part) }.keys +
                    diskMutex.withLock { readNotes() }.filter { it.part?.after(part) == true }.map { it.momentId }
            later.toSet().forEach(::drop)
        }

        /** A part of a longer video waits until the parts before it are in: they go up one after another, in order. */
        private suspend fun awaitTurn(momentId: String) {
            val part = seriesParts[momentId] ?: return
            notesChanged.first { diskMutex.withLock { readNotes() }.none { note -> note.part?.let { part.after(it) } == true } }
        }

        /**
         * Picks up the uploads the app was closed on, for the account [userId] that made them: a Moment the server still
         * has as "uploading" goes back on the map as a posting ring and its file goes up; one that got in, ended or was
         * deleted meanwhile just has its file and note removed. Safe to call on every launch and foreground.
         */
        fun resume(userId: String) {
            if (!resuming.compareAndSet(false, true)) return
            scope.launch {
                try {
                    val notes = diskMutex.withLock { readNotes() }
                    // Another account's leftovers never go up as this one (sign-out clears them; this is the belt).
                    diskMutex.withLock { notes.filter { it.userId != userId }.forEach { dropNote(it, deleteFile = true) } }
                    // A longer video's parts come back in part order, whatever order the folder lists their notes in.
                    val pending =
                        notes
                            .filter { it.userId == userId && !media.containsKey(it.momentId) }
                            .sortedWith(compareBy({ it.seriesId ?: it.momentId }, { it.seriesIndex }))
                    if (pending.isEmpty()) return@launch
                    val lists = pending.map { it.businessId }.distinct().associateWith { ownOrBusiness(it) }
                    pending.forEach { note ->
                        val mine = lists[note.businessId]
                        val server = mine?.firstOrNull { it.id == note.momentId }
                        val file = File(note.path)
                        when {
                            !file.exists() -> {
                                diskMutex.withLock { dropNote(note, deleteFile = false) }
                                if (server?.state == UPLOADING) repository.delete(note.momentId)
                                note.part?.let { dropLaterPartsAsync(it) }
                            }
                            mine != null && server?.state != UPLOADING -> {
                                diskMutex.withLock { dropNote(note, deleteFile = true) }
                                // Deleted or ended meanwhile, never in: the parts after it don't go up on their own.
                                if (server == null) note.part?.let { dropLaterPartsAsync(it) }
                            }
                            else -> restore(note, file, server?.author)
                        }
                    }
                } finally {
                    resuming.set(false)
                }
            }
        }

        /** The person's own Moments, or the ones of the business a Moment was posted as; null when they couldn't be read. */
        private suspend fun ownOrBusiness(businessId: String?): List<MomentDto>? =
            (repository.mine(businessId) as? NetworkResult.Success)?.data

        /** Sign-out: stops every upload and removes the account's photos, videos and upload notes from the phone. */
        fun clearAccount() {
            jobs.values.forEach { it.cancel() }
            jobs.clear()
            MomentUploadWorker.cancelAll(context)
            media.clear()
            prepared.clear()
            refused.clear()
            seriesParts.clear()
            fromPulse.clear()
            shownOnMap.value = emptySet()
            _posts.value = emptyList()
            scope.launch { diskMutex.withLock { MomentMedia.clear(context) } }
        }

        private fun restore(
            note: Note,
            file: File,
            author: MomentAuthorDto?,
        ) {
            if (media.putIfAbsent(note.momentId, note.mediaFile(file)) != null) return
            val part = note.part
            part?.let { seriesParts[note.momentId] = it }
            _posts.update { list ->
                val others = list.filterNot { it.momentId == note.momentId }
                val posting = MomentPosting(note.momentId, note.kind, note.latitude, note.longitude, author = author)
                // A part picked up on its own (a background job) still shows before the later parts of its video.
                val before = part?.let { p -> others.indexOfFirst { seriesParts[it.momentId]?.after(p) == true } } ?: -1
                if (before < 0) others + posting else others.take(before) + posting + others.drop(before)
            }
            run(note.momentId)
            MomentUploadWorker.schedule(context, note.momentId)
        }

        /** What a background job found when it saw an upload through (REVIEW B7). */
        enum class BackgroundUpload { DONE, TRY_LATER, GAVE_UP }

        /**
         * The background job's side of an upload (REVIEW B7): it waits for the upload this process is doing, or, when
         * Android started the app for the job after it was closed, picks the upload up from its note as [resume] does, and
         * waits for it to end. An upload that failed earlier in this run of the app goes once more.
         */
        suspend fun finishInBackground(
            momentId: String,
            userId: String,
        ): BackgroundUpload {
            if (jobs[momentId]?.isActive != true) {
                if (media.containsKey(momentId)) {
                    if (momentId in refused) return BackgroundUpload.GAVE_UP
                    retry(momentId)
                } else {
                    pickUp(momentId, userId)?.let { return it }
                }
            }
            // "Try again" replaces the job: follow the newest one until the upload is over.
            var waits = 0
            var following = true
            while (following) {
                val job = jobs[momentId]
                following =
                    when {
                        job != null -> {
                            job.join()
                            val newest = jobs[momentId]
                            newest != null && newest !== job
                        }
                        // Between the note being read and the upload starting.
                        media.containsKey(momentId) && stageOf(momentId) == MomentPosting.Stage.PREPARING && waits++ < PICKUP_WAITS -> {
                            delay(PICKUP_POLL_MS)
                            true
                        }
                        else -> false
                    }
            }
            return when {
                stageOf(momentId) != MomentPosting.Stage.FAILED -> BackgroundUpload.DONE
                momentId in refused -> BackgroundUpload.GAVE_UP
                else -> BackgroundUpload.TRY_LATER
            }
        }

        /**
         * A job with no upload in this process: [momentId]'s note, if it is still [userId]'s and its Moment still waits
         * for the file, goes back up (null: wait for it); otherwise the answer is final.
         */
        private suspend fun pickUp(
            momentId: String,
            userId: String,
        ): BackgroundUpload? {
            val note = diskMutex.withLock { readNotes() }.firstOrNull { it.momentId == momentId } ?: return BackgroundUpload.DONE
            if (note.userId != userId) return BackgroundUpload.GAVE_UP
            val file = File(note.path)
            // No answer about it: try again once the job runs again.
            val mine = ownOrBusiness(note.businessId) ?: return BackgroundUpload.TRY_LATER
            val server = mine.firstOrNull { it.id == momentId }
            return when {
                !file.exists() -> {
                    diskMutex.withLock { dropNote(note, deleteFile = false) }
                    if (server?.state == UPLOADING) repository.delete(momentId)
                    note.part?.let { dropLaterPartsAsync(it) }
                    BackgroundUpload.GAVE_UP
                }
                // It got in, ended or was deleted meanwhile.
                server?.state != UPLOADING -> {
                    diskMutex.withLock { dropNote(note, deleteFile = true) }
                    BackgroundUpload.DONE
                }
                else -> {
                    restore(note, file, server?.author)
                    null
                }
            }
        }

        private fun stageOf(momentId: String): MomentPosting.Stage? = _posts.value.firstOrNull { it.momentId == momentId }?.stage

        private fun run(
            momentId: String,
            noteToWrite: Note? = null,
        ) {
            jobs[momentId]?.cancel()
            jobs[momentId] =
                scope.launch {
                    noteToWrite?.let { diskMutex.withLock { writeNote(it) } }
                    val file = media[momentId] ?: return@launch
                    try {
                        upload(momentId, file)
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (failure: Exception) {
                        timber.log.Timber.tag("Moments").w(failure, "posting failed")
                        fail(momentId, "Couldn't post your Moment.")
                    }
                }
        }

        private suspend fun upload(
            momentId: String,
            file: MomentMediaFile,
        ) {
            // Prepared once: a retry after the upload failed starts from the prepared files.
            val parts =
                prepared[momentId] ?: when (file) {
                    is MomentMediaFile.Photo -> {
                        val photo = MomentMedia.preparePhoto(context, file.file)
                        Prepared(photo, JPEG, null, emptyList())
                    }
                    is MomentMediaFile.Video -> {
                        // Posting prepares a video before its Moment is made: this is one picked up after a restart.
                        val video =
                            MomentMedia.prepareVideo(context, file, maxBytes = repository.knownLimits.videoBytes) { exported ->
                                update(momentId) { it.copy(progress = exported * EXPORT_SHARE) }
                            }
                        Prepared(video.video, MP4, video.poster, video.frames)
                    }
                }.also { prepared[momentId] = it }
            awaitTurn(momentId)
            var attempt = 0
            while (true) {
                if (!network.isOnline.value) network.isOnline.first { it }
                update(momentId) { it.copy(stage = MomentPosting.Stage.UPLOADING, progress = EXPORT_SHARE) }
                val body =
                    ProgressBody(parts.file, parts.type) { sent ->
                        // Bytes handed to the network aren't yet bytes the server has: the ring stops just short of full
                        // until the server answers.
                        update(momentId) { it.copy(progress = EXPORT_SHARE + (UPLOAD_CAP - EXPORT_SHARE) * sent) }
                    }
                val filePart = MultipartBody.Part.createFormData("file", parts.file.name, body)
                val posterPart = parts.poster?.let { MultipartBody.Part.createFormData("poster", it.name, it.asRequestBody(JPEG)) }
                val frameParts = parts.frames.map { MultipartBody.Part.createFormData(FRAMES_FIELD, it.name, it.asRequestBody(JPEG)) }
                when (val result = repository.uploadMedia(momentId, filePart, posterPart, frameParts)) {
                    is NetworkResult.Success -> {
                        // The file is in: nothing is left to pick up after a restart, and the next part may go up.
                        diskMutex.withLock { removeNote(momentId) }
                        finish(momentId, result.data)
                        return
                    }
                    is NetworkResult.Failure -> {
                        attempt++
                        if (gaveUp(momentId, result.error, attempt)) return
                        delay(BACKOFF_MS * (1L shl (attempt - 1)))
                    }
                }
            }
        }

        /**
         * After a refusal for good (too long, unreadable, ended) or the last try, the posting ring says what went wrong:
         * true when the upload gave up.
         */
        private suspend fun gaveUp(
            momentId: String,
            error: NetworkError,
            attempt: Int,
        ): Boolean {
            val lasting = !error.isRetryable()
            if (!lasting && attempt < MAX_ATTEMPTS) return false
            if (lasting) refused += momentId
            fail(momentId, error.postingMessage(repository.knownLimits))
            // Refused for good: the parts of its video after it won't go up either (contract v3.11).
            if (error.code in ENDS_PARTS) seriesParts[momentId]?.let { dropLaterPartsAsync(it) }
            return true
        }

        /** The file is in: live now, or the picture check runs first (a few seconds), or a review holds it. */
        private suspend fun finish(
            momentId: String,
            uploaded: MomentDto,
        ) {
            var moment = uploaded
            update(momentId) { it.copy(stage = MomentPosting.Stage.CHECKING, progress = 1f) }
            var waited = 0L
            while (moment.state == "checking" && waited < CHECK_WAIT_MS) {
                delay(CHECK_POLL_MS)
                waited += CHECK_POLL_MS
                (repository.moment(momentId) as? NetworkResult.Success)?.data?.let { moment = it }
            }
            forget(momentId)
            jobs.remove(momentId)
            val held = moment.state == "held"
            if (!held) update(momentId) { it.copy(stage = MomentPosting.Stage.DONE, progress = 1f) }
            repository.announceChange()
            val waits = !held && waitsToShare(moment)
            if (!waits) _outcomes.tryEmit(if (held) MomentPostingOutcome.Held(moment) else MomentPostingOutcome.Live(moment))
            if (!held && !waits) {
                // The posting ring stands in until the map's own read brings the Moment's ring, so nothing blinks.
                withTimeoutOrNull(RING_WAIT_MS) {
                    combine(repository.rings, shownOnMap) { rings, shown ->
                        momentId in shown || rings.any { ring -> ring.mine && ring.moments.any { it.id == momentId } }
                    }.first { it }
                }
            }
            _posts.update { list -> list.filterNot { it.momentId == momentId } }
            shownOnMap.update { it - momentId }
        }

        private fun fail(
            momentId: String,
            message: String,
        ) {
            update(momentId) { it.copy(stage = MomentPosting.Stage.FAILED, message = message) }
        }

        private fun update(
            momentId: String,
            change: (MomentPosting) -> MomentPosting,
        ) {
            _posts.update { list -> list.map { if (it.momentId == momentId) change(it) else it } }
        }

        /** The upload is over, one way or another: its files and its note leave the phone. */
        private suspend fun forget(momentId: String) {
            refused.remove(momentId)
            seriesParts.remove(momentId)
            val removedMedia = media.remove(momentId)
            val removedPrepared = prepared.remove(momentId)
            diskMutex.withLock {
                deleteMediaFiles(removedMedia, removedPrepared)
                removeNote(momentId)
            }
        }

        private fun deleteMediaFiles(
            removedMedia: MomentMediaFile?,
            removedPrepared: Prepared?,
        ) {
            removedMedia?.let { runCatching { it.file.delete() } }
            removedPrepared?.let { files ->
                runCatching { (listOfNotNull(files.file, files.poster) + files.frames).forEach { it.delete() } }
            }
        }

        private fun noteFile(momentId: String): File = File(MomentMedia.outbox(context), "$momentId.json")

        private fun removeNote(momentId: String) {
            runCatching { noteFile(momentId).delete() }
            notesChanged.update { it + 1 }
        }

        private fun writeNote(note: Note) {
            runCatching { noteFile(note.momentId).writeText(note.toJson()) }
                .onFailure { timber.log.Timber.tag("Moments").w(it, "couldn't note the upload") }
        }

        private fun readNotes(): List<Note> =
            MomentMedia.outbox(context).listFiles().orEmpty().mapNotNull { file ->
                runCatching { Note.fromJson(file.readText()) }.getOrNull() ?: run {
                    file.delete()
                    null
                }
            }

        private fun dropNote(
            note: Note,
            deleteFile: Boolean,
        ) {
            removeNote(note.momentId)
            if (deleteFile) runCatching { File(note.path).delete() }
        }

        /** A part of a longer video: its video's [seriesId] and which part it is, 1 first (contract v3.11). */
        private data class Part(
            val seriesId: String,
            val index: Int,
        ) {
            /** A later part of the same video as [other]. */
            fun after(other: Part): Boolean = seriesId == other.seriesId && index > other.index
        }

        private data class Prepared(
            val file: File,
            val type: MediaType,
            val poster: File?,
            val frames: List<File>,
        )

        /** What an upload needs to start again after the app was closed: whose it is, the file, and where it pins. */
        private data class Note(
            val momentId: String,
            val userId: String,
            val kind: String,
            val path: String,
            val durationMs: Long,
            val recordedHere: Boolean,
            val latitude: Double?,
            val longitude: Double?,
            /** A part of a longer video: its video and which part (0: not a part). */
            val seriesId: String? = null,
            val seriesIndex: Int = 0,
            /** The business it was posted as (Wave B); null for the person's own. */
            val businessId: String? = null,
        ) {
            val part: Part? get() = seriesId?.takeIf { seriesIndex > 0 }?.let { Part(it, seriesIndex) }

            fun mediaFile(file: File): MomentMediaFile =
                if (kind == "video") MomentMediaFile.Video(file, durationMs, recordedHere) else MomentMediaFile.Photo(file)

            fun toJson(): String =
                JSONObject()
                    .put("momentId", momentId)
                    .put("userId", userId)
                    .put("kind", kind)
                    .put("path", path)
                    .put("durationMs", durationMs)
                    .put("recordedHere", recordedHere)
                    .put("latitude", latitude)
                    .put("longitude", longitude)
                    .put("seriesId", seriesId)
                    .put("seriesIndex", seriesIndex)
                    .put("businessId", businessId)
                    .toString()

            companion object {
                fun of(
                    moment: MomentDto,
                    file: MomentMediaFile,
                    latitude: Double?,
                    longitude: Double?,
                    account: String?,
                ): Note {
                    val video = file as? MomentMediaFile.Video
                    return Note(
                        momentId = moment.id,
                        userId = account ?: moment.author.id,
                        kind = if (video != null) "video" else "photo",
                        path = file.file.path,
                        durationMs = video?.durationMs ?: 0L,
                        recordedHere = video?.recordedHere ?: false,
                        latitude = latitude,
                        longitude = longitude,
                        seriesId = moment.series?.id,
                        seriesIndex = moment.series?.index ?: 0,
                        businessId = moment.business?.id,
                    )
                }

                fun fromJson(text: String): Note {
                    val json = JSONObject(text)
                    return Note(
                        momentId = json.getString("momentId"),
                        userId = json.getString("userId"),
                        kind = json.getString("kind"),
                        path = json.getString("path"),
                        durationMs = json.optLong("durationMs"),
                        recordedHere = json.optBoolean("recordedHere"),
                        latitude = if (!json.isNull("latitude")) json.getDouble("latitude") else null,
                        longitude = if (!json.isNull("longitude")) json.getDouble("longitude") else null,
                        seriesId = if (!json.isNull("seriesId")) json.getString("seriesId") else null,
                        seriesIndex = json.optInt("seriesIndex"),
                        businessId = if (!json.isNull("businessId")) json.getString("businessId") else null,
                    )
                }
            }
        }

        private companion object {
            val JPEG = "image/jpeg".toMediaType()
            val MP4 = "video/mp4".toMediaType()

            /** The multipart name of the video's extra frames (QUESTIONS 11-08 21:05Z: `frames`, sent up to twice). */
            const val FRAMES_FIELD = "frames"
            const val UPLOADING = "uploading"
            const val EXPORT_SHARE = 0.2f
            const val UPLOAD_CAP = 0.97f
            const val MAX_ATTEMPTS = 5
            const val BACKOFF_MS = 2_000L
            const val CHECK_POLL_MS = 2_000L
            const val CHECK_WAIT_MS = 30_000L
            const val RING_WAIT_MS = 4_000L
            const val PICKUP_POLL_MS = 500L
            const val PICKUP_WAITS = 20

            /** Refusals that end a longer video at that part: too large, wrong type, unreadable, ended, gone. */
            val ENDS_PARTS = setOf(404, 410, 413, 415, 422)
        }
    }

/** Worth another try: no connection, a timeout, the server busy or briefly failing. */
private fun NetworkError.isRetryable(): Boolean =
    this is NetworkError.Transport || this is NetworkError.Server || this == NetworkError.RetriesExhausted || code == 408 || code == 429

/** What the posting ring says when the upload gave up. */
private fun NetworkError.postingMessage(limits: MomentLimits): String =
    when (serverCode) {
        "MEDIA_TOO_LONG" -> "A Moment's video can be up to ${limits.spoken(limits.videoMs)}."
        "MEDIA_TOO_LARGE" -> "That file is too large."
        "PHOTO_UNREADABLE", "VIDEO_UNREADABLE" -> "That file couldn't be read."
        "MOMENT_ENDED" -> "That Moment has ended."
        else -> "Couldn't post your Moment."
    }

/** A file body that reports how much of it has been sent, 0 to 1. */
internal class ProgressBody(
    private val file: File,
    private val type: MediaType,
    private val onProgress: (Float) -> Unit,
) : RequestBody() {
    override fun contentType(): MediaType = type

    override fun contentLength(): Long = file.length()

    override fun writeTo(sink: BufferedSink) {
        val total = contentLength().coerceAtLeast(1L)
        var sent = 0L
        var reported = 0f
        file.source().use { source ->
            while (true) {
                val read = source.read(sink.buffer, CHUNK)
                if (read == -1L) break
                sink.flush()
                sent += read
                val now = sent.toFloat() / total
                if (now - reported >= 0.01f || sent == total) {
                    reported = now
                    onProgress(now)
                }
            }
        }
    }

    private companion object {
        const val CHUNK = 64L * 1024L
    }
}
