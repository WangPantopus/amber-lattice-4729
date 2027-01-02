@file:Suppress("MagicNumber", "TooManyFunctions")

package app.pantopus.android.data.moments

import android.content.ContentResolver
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import androidx.annotation.OptIn
import androidx.exifinterface.media.ExifInterface
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.BitmapOverlay
import androidx.media3.effect.OverlayEffect
import androidx.media3.effect.Presentation
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.ProgressHolder
import androidx.media3.transformer.Transformer
import androidx.media3.transformer.VideoEncoderSettings
import app.pantopus.android.data.api.models.moments.MomentLimitsResponse
import app.pantopus.android.ui.screens.compose.placepicker.MediaCaptureLocation
import app.pantopus.android.ui.screens.moments.compose.marks.MomentMarks
import app.pantopus.android.ui.screens.moments.compose.marks.MomentMarksPainter
import app.pantopus.android.ui.screens.moments.compose.marks.MomentPlacement
import com.google.common.collect.ImmutableList
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.UUID
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** A photo or video for a Moment, kept in the app's own folder until it has posted. */
sealed interface MomentMediaFile {
    val file: File

    data class Photo(
        override val file: File,
    ) : MomentMediaFile

    /** [recordedHere]: the in-app camera made it at about 720p H.264, so it uploads as it is. */
    data class Video(
        override val file: File,
        val durationMs: Long,
        val recordedHere: Boolean,
    ) : MomentMediaFile
}

/** Where and when a library photo or video was taken, read from the file itself (as Pulse photo posts do). */
data class MomentCapture(
    val takenAt: Instant?,
    val latitude: Double?,
    val longitude: Double?,
    /** Android hid the location from the app: it reads once `ACCESS_MEDIA_LOCATION` is allowed. */
    val hidden: Boolean = false,
)

/** A video ready to upload: about 720p H.264, its poster and two more frames for the picture check. */
data class PreparedVideo(
    val video: File,
    val poster: File,
    val frames: List<File>,
    /** How long it runs. */
    val durationMs: Long = 0L,
)

/**
 * What a Moment may be (`GET /api/moments/limits`, contract v3.11). The defaults are what a server from before it takes:
 * one Moment's video runs up to 30 seconds, and a longer one isn't posted.
 */
data class MomentLimits(
    /** The longest one Moment's video runs (the server answers `MEDIA_TOO_LONG` past it). */
    val videoMs: Long = 30_000L,
    /** How many Moments a longer library video may be posted as, one after another. */
    val parts: Int = 1,
    /** The largest video file an upload may be: 50 MB, or less when storage takes less. */
    val videoBytes: Long = 50L * 1024 * 1024,
    /** Moments a day (a video's later parts don't count). */
    val dailyLimit: Int = 20,
) {
    /** The longest library video: [parts] Moments of [videoMs]. */
    val longestMs: Long get() = videoMs * parts

    /** "Videos can be up to 5 minutes." */
    val tooLongMessage: String get() = "Videos can be up to ${spoken(longestMs)}."

    /** "1 minute", "30 seconds": how long [ms] is, as the camera and the notices say it. */
    fun spoken(ms: Long): String {
        val seconds = ms / 1000
        return when {
            seconds == 60L -> "1 minute"
            seconds > 60L && seconds % 60L == 0L -> "${seconds / 60} minutes"
            else -> "$seconds seconds"
        }
    }

    companion object {
        /** The server's answer; anything it leaves out or gets wrong keeps what an older server takes. */
        fun from(response: MomentLimitsResponse): MomentLimits {
            val old = MomentLimits()
            val video = response.video
            return MomentLimits(
                videoMs = video?.maxSeconds?.takeIf { it > 0 }?.let { (it * 1000).toLong() } ?: old.videoMs,
                parts = video?.maxParts?.takeIf { it >= 1 } ?: old.parts,
                videoBytes = video?.maxBytes?.takeIf { it > 0 } ?: old.videoBytes,
                dailyLimit = response.dailyLimit?.takeIf { it > 0 } ?: old.dailyLimit,
            )
        }
    }
}

/**
 * One part of a library video longer than one Moment (contract v3.11): where it starts and ends in the video, and
 * which part it is (1 first) of how many.
 */
data class MomentVideoPart(
    val startMs: Long,
    val endMs: Long,
    val index: Int,
    val count: Int,
) {
    val durationMs: Long get() = endMs - startMs
}

/**
 * Prepares what a Moment uploads, on the phone: photos re-encoded as JPEG (2048 px at most on the long side, which
 * also drops the camera's location and other details), videos exported to about 720p H.264 with AAC sound, and a
 * video's poster frame plus two more frames.
 */
object MomentMedia {
    /** Exporters round the last frame up: a 30.0 s clip can read 30.04 s (the server allows half a second too). */
    const val DURATION_SLACK_MS = 500L

    /** What the camera and the library leave in the working folder goes after a day (see [folder]). */
    const val LIBRARY_WINDOW_MS = 24 * 60 * 60 * 1000L

    private const val PHOTO_LONG_EDGE = 2048
    private const val PHOTO_QUALITY = 85
    private const val FRAME_LONG_EDGE = 720
    private const val FRAME_QUALITY = 80
    private const val VIDEO_SHORT_SIDE = 720
    private const val VIDEO_BITRATE = 4_000_000

    /** A video is never sized below this, however long: a part that would need less says it's too large instead. */
    private const val MIN_VIDEO_BITRATE = 1_500_000

    /** What the AAC sound takes (media3's encoder default, 128 Kibit/s), left out of the video's share. */
    private const val AUDIO_BITRATE = 131_072

    /** The share of the largest file a video is sized to fill: the rest is room for the container and the encoder. */
    private const val SIZE_SHARE = 0.92

    /** A library video of [durationMs] can be posted: as one Moment, or as up to [MomentLimits.parts] of them. */
    fun fits(
        durationMs: Long,
        limits: MomentLimits,
    ): Boolean = durationMs <= limits.longestMs + DURATION_SLACK_MS

    /**
     * How a video of [durationMs] posts (contract v3.11): one Moment while it fits one, else as few parts of equal
     * length as fit, never a short last part (130 seconds at 60 a Moment is three of 43.3), at most
     * [MomentLimits.parts].
     */
    fun parts(
        durationMs: Long,
        limits: MomentLimits,
    ): List<MomentVideoPart> {
        val count =
            if (durationMs <= limits.videoMs + DURATION_SLACK_MS) {
                1
            } else {
                ((durationMs + limits.videoMs - 1) / limits.videoMs).toInt().coerceIn(1, limits.parts)
            }
        return (0 until count).map { at ->
            MomentVideoPart(startMs = durationMs * at / count, endMs = durationMs * (at + 1) / count, index = at + 1, count = count)
        }
    }

    /**
     * The video bit rate that makes [durationMs] of video and its sound fit in [SIZE_SHARE] of [maxBytes]: 4 Mbit/s
     * when that fits, never under 1.5.
     */
    fun videoBitrate(
        durationMs: Long,
        maxBytes: Long,
    ): Int {
        val seconds = durationMs.coerceAtLeast(1_000L) / 1000.0
        val fits = (maxBytes * SIZE_SHARE * 8 / seconds - AUDIO_BITRATE).toLong()
        return fits.coerceIn(MIN_VIDEO_BITRATE.toLong(), VIDEO_BITRATE.toLong()).toInt()
    }

    /** The folder the camera and the library write into; cleared of anything older than a day on each new Moment. */
    fun folder(context: Context): File =
        File(context.filesDir, "moments").apply {
            mkdirs()
            listFiles()?.filter { System.currentTimeMillis() - it.lastModified() > LIBRARY_WINDOW_MS }?.forEach { it.delete() }
        }

    fun newFile(
        context: Context,
        extension: String,
    ): File = File(folder(context), "${UUID.randomUUID()}.$extension")

    /** Where the notes about uploads still to finish are kept (one small file per Moment), beside the media folder. */
    fun outbox(context: Context): File = File(context.filesDir, "moments-outbox").apply { mkdirs() }

    /** Sign-out: every photo, video and upload note of the account leaves the phone. */
    fun clear(context: Context) {
        runCatching { File(context.filesDir, "moments").deleteRecursively() }
        runCatching { File(context.filesDir, "moments-outbox").deleteRecursively() }
        runCatching { File(context.filesDir, MomentsUnsent.FOLDER).deleteRecursively() }
    }

    /** Copies a picked item into the app's folder (a picker's grant can lapse before the upload ends). */
    suspend fun copyIn(
        context: Context,
        uri: Uri,
        extension: String,
    ): File? =
        withContext(Dispatchers.IO) {
            runCatching {
                val out = newFile(context, extension)
                context.contentResolver.openInputStream(uri)?.use { input -> FileOutputStream(out).use { input.copyTo(it) } }
                    ?: return@runCatching null
                out
            }.getOrNull()
        }

    fun isVideo(
        context: Context,
        uri: Uri,
    ): Boolean = context.contentResolver.getType(uri)?.startsWith("video/") == true

    fun videoDurationMs(file: File): Long =
        runCatching {
            val retriever = MediaMetadataRetriever()
            try {
                retriever.setDataSource(file.path)
                retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
            } finally {
                retriever.release()
            }
        }.getOrDefault(0L)

    /**
     * When and where a picked item was taken: [located] is the place read from the picked file the way the Pulse
     * composer reads it (`readPickedPlace`), and the time is the file's own (EXIF for photos, the creation date for
     * videos), else the picker's "date taken". A location Android hides from the app reads as none, with [hidden].
     */
    suspend fun capture(
        context: Context,
        uri: Uri,
        copy: File,
        video: Boolean,
        located: MediaCaptureLocation?,
        hidden: Boolean,
    ): MomentCapture =
        withContext(Dispatchers.IO) {
            val time = located?.capturedAt ?: if (video) videoTime(copy) else photoTime(copy)
            MomentCapture(
                takenAt = time ?: pickerDateTaken(context, uri),
                latitude = located?.latitude,
                longitude = located?.longitude,
                hidden = hidden,
            )
        }

    /** A photo as it uploads: upright, at most 2048 px on its long side, JPEG, with no EXIF block. */
    suspend fun preparePhoto(
        context: Context,
        source: File,
    ): File =
        withContext(Dispatchers.IO) {
            val bitmap = decodeUpright(source, PHOTO_LONG_EDGE) ?: error("Couldn't read that photo.")
            val out = newFile(context, "jpg")
            FileOutputStream(out).use { bitmap.compress(Bitmap.CompressFormat.JPEG, PHOTO_QUALITY, it) }
            bitmap.recycle()
            out
        }

    /**
     * A video as it uploads, with [onProgress] from 0 to 1 while it exports: about 720p (720 px on its short side, never
     * scaled up) H.264 with AAC sound, at the bit rate that fits it in [maxBytes] ([videoBitrate]), unless the in-app
     * camera already recorded it that way and it fits. With [part], only that stretch of the video. With [marks] (Text
     * and Draw), they are laid over every frame, so a marked video is always exported. With [placement] (Resize), each
     * frame goes onto the 9:16 canvas at it, over the background, so a placed video is always exported too and never
     * posts without it. Then its poster frame (near the start) and two more frames (a third and two thirds in), which
     * carry the marks and the placement too.
     */
    @OptIn(UnstableApi::class)
    suspend fun prepareVideo(
        context: Context,
        source: MomentMediaFile.Video,
        part: MomentVideoPart? = null,
        maxBytes: Long = MomentLimits().videoBytes,
        marks: MomentMarks = MomentMarks(),
        placement: MomentPlacement? = null,
        onProgress: (Float) -> Unit,
    ): PreparedVideo {
        val unchanged = marks.isEmpty && placement == null
        val sourceBytes = if (unchanged && source.recordedHere && part == null) withContext(Dispatchers.IO) { source.file.length() } else 0L
        val asRecorded = unchanged && source.recordedHere && part == null && sourceBytes in 1..maxBytes
        val video =
            if (asRecorded) {
                source.file
            } else {
                val bitrate = videoBitrate(part?.durationMs ?: source.durationMs, maxBytes)
                val overlay =
                    if (unchanged) null else withContext(Dispatchers.Default) { overlay(source.file, marks, placement) }
                try {
                    export(context, source, part, bitrate, overlay, placement, onProgress)
                } finally {
                    overlay?.recycle()
                }
            }
        onProgress(1f)
        val duration = withContext(Dispatchers.IO) { videoDurationMs(video) }.takeIf { it > 0 } ?: part?.durationMs ?: source.durationMs
        val frames =
            withContext(Dispatchers.IO) {
                val retriever = MediaMetadataRetriever()
                try {
                    retriever.setDataSource(video.path)
                    val times = listOf(min(500L, duration / 4), duration / 3, duration * 2 / 3)
                    times.mapNotNull { ms ->
                        retriever.getFrameAtTime(ms * 1000, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)?.let { frame ->
                            val scaled = scaleDown(frame, FRAME_LONG_EDGE)
                            val out = newFile(context, "jpg")
                            FileOutputStream(out).use { scaled.compress(Bitmap.CompressFormat.JPEG, FRAME_QUALITY, it) }
                            if (scaled !== frame) scaled.recycle()
                            frame.recycle()
                            out
                        }
                    }
                } finally {
                    retriever.release()
                }
            }
        val poster = frames.firstOrNull() ?: error("Couldn't read that video.")
        return PreparedVideo(video = video, poster = poster, frames = frames.drop(1), durationMs = duration)
    }

    /**
     * The size a video exports at, its rotation applied: 720 px on its short side (a portrait video 720 across, a
     * landscape one 720 high), or as it is when it's no larger. A marks overlay is drawn at exactly this size.
     */
    fun exportSize(file: File): Pair<Int, Int> {
        val (width, height) = displaySize(file)
        if (min(width, height) <= VIDEO_SHORT_SIDE || width <= 0 || height <= 0) return width to height
        val targetHeight = exportHeight(width, height)
        return (width.toFloat() * targetHeight / height).roundToInt() to targetHeight
    }

    /** Presentation sizes by height: a portrait video keeps 720 px across, a landscape one is 720 high. */
    private fun exportHeight(
        width: Int,
        height: Int,
    ): Int = if (height > width) (VIDEO_SHORT_SIDE.toFloat() * height / width).roundToEven() else VIDEO_SHORT_SIDE

    /**
     * [marks] drawn on a clear picture the size the video exports at, to lay over every frame. Its labels break their
     * lines for the video's shown shape, as in the editor (its first frame), not the export size's rounded one. A placed
     * video's is the canvas's background around the frame, then the marks ([MomentVideoPlacing.overlay]).
     */
    private fun overlay(
        file: File,
        marks: MomentMarks,
        placement: MomentPlacement?,
    ): Bitmap {
        val (shownWidth, shownHeight) = displaySize(file)
        if (placement != null) return MomentVideoPlacing.overlay(file, shownWidth, shownHeight, marks, placement).straightAlpha()
        val (width, height) = exportSize(file)
        val overlay = Bitmap.createBitmap(width.coerceAtLeast(1), height.coerceAtLeast(1), Bitmap.Config.ARGB_8888)
        val shape = shownWidth.toFloat() / shownHeight.coerceAtLeast(1)
        MomentMarksPainter.draw(Canvas(overlay), marks, overlay.width.toFloat(), overlay.height.toFloat(), shape = shape)
        return overlay.straightAlpha()
    }

    /**
     * Media3's overlay mixes in straight alpha (colour × alpha), while a bitmap keeps its colour premultiplied: handed over
     * as it is, every soft edge (a letter's, a line's, a placed frame's) would be darkened twice. So the pixels go over
     * unpremultiplied.
     */
    private fun Bitmap.straightAlpha(): Bitmap {
        val pixels = IntArray(width * height)
        getPixels(pixels, 0, width, 0, 0, width, height)
        isPremultiplied = false
        setPixels(pixels, 0, width, 0, 0, width, height)
        return this
    }

    @OptIn(UnstableApi::class)
    private suspend fun export(
        context: Context,
        source: MomentMediaFile.Video,
        part: MomentVideoPart?,
        bitrate: Int,
        overlay: Bitmap?,
        placement: MomentPlacement?,
        onProgress: (Float) -> Unit,
    ): File {
        val (dimensions, out) = withContext(Dispatchers.IO) { displaySize(source.file) to newFile(context, "mp4") }
        val (width, height) = dimensions
        val shortSide = min(width, height)
        val presentation =
            when {
                // Placed: each frame onto the 9:16 canvas at its placement (the canvas is the export's size).
                placement != null -> listOf(MomentVideoPlacing.frame(placement))
                shortSide > VIDEO_SHORT_SIDE && width > 0 && height > 0 -> listOf(Presentation.createForHeight(exportHeight(width, height)))
                else -> emptyList()
            }
        // The marks go over each frame once it is at its export size, the overlay exactly that size.
        val marked = overlay?.let { listOf(OverlayEffect(ImmutableList.of(BitmapOverlay.createStaticBitmapOverlay(it)))) }.orEmpty()
        return withContext(Dispatchers.Main) {
            suspendCancellableCoroutine { continuation ->
                var poll: kotlinx.coroutines.Job? = null
                val transformer =
                    Transformer
                        .Builder(context)
                        .setVideoMimeType(MimeTypes.VIDEO_H264)
                        .setAudioMimeType(MimeTypes.AUDIO_AAC)
                        .setEncoderFactory(
                            DefaultEncoderFactory
                                .Builder(context)
                                .setRequestedVideoEncoderSettings(VideoEncoderSettings.Builder().setBitrate(bitrate).build())
                                .build(),
                        ).addListener(
                            object : Transformer.Listener {
                                override fun onCompleted(
                                    composition: Composition,
                                    exportResult: ExportResult,
                                ) {
                                    poll?.cancel()
                                    if (continuation.isActive) continuation.resume(out)
                                }

                                override fun onError(
                                    composition: Composition,
                                    exportResult: ExportResult,
                                    exportException: ExportException,
                                ) {
                                    poll?.cancel()
                                    kotlinx.coroutines.CoroutineScope(Dispatchers.IO).launch { runCatching { out.delete() } }
                                    if (continuation.isActive) continuation.resumeWithException(exportException)
                                }
                            },
                        ).build()
                // Leave the end open only when the selected stretch reaches the end of the source.
                val clip =
                    part?.let {
                        MediaItem.ClippingConfiguration
                            .Builder()
                            .setStartPositionMs(it.startMs)
                            .apply { if (it.endMs < source.durationMs) setEndPositionMs(it.endMs) }
                            .build()
                    }
                val media =
                    MediaItem
                        .Builder()
                        .setUri(Uri.fromFile(source.file))
                        .apply { if (clip != null) setClippingConfiguration(clip) }
                        .build()
                val item =
                    EditedMediaItem
                        .Builder(media)
                        .setEffects(Effects(emptyList(), presentation + marked))
                        .build()
                transformer.start(item, out.path)
                val holder = ProgressHolder()
                poll =
                    kotlinx.coroutines.CoroutineScope(Dispatchers.Main).launch {
                        while (continuation.isActive) {
                            if (transformer.getProgress(holder) == Transformer.PROGRESS_STATE_AVAILABLE) onProgress(holder.progress / 100f)
                            delay(PROGRESS_POLL_MS)
                        }
                    }
                continuation.invokeOnCancellation {
                    poll?.cancel()
                    transformer.cancel()
                    kotlinx.coroutines.CoroutineScope(Dispatchers.IO).launch { runCatching { out.delete() } }
                }
            }
        }
    }

    private const val PROGRESS_POLL_MS = 250L

    private fun Float.roundToEven(): Int = (this / 2f).roundToInt() * 2

    /** A video's width and height as it plays (its rotation applied). */
    private fun displaySize(file: File): Pair<Int, Int> =
        runCatching {
            val retriever = MediaMetadataRetriever()
            try {
                retriever.setDataSource(file.path)
                val width = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
                val height = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
                val rotation = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
                if (rotation == 90 || rotation == 270) height to width else width to height
            } finally {
                retriever.release()
            }
        }.getOrDefault(0 to 0)

    /** A video's first frame, upright, at most [longEdge] px on its long side; null when it can't be read. */
    fun videoStill(
        file: File,
        longEdge: Int = PHOTO_LONG_EDGE,
    ): Bitmap? =
        runCatching {
            val retriever = MediaMetadataRetriever()
            try {
                retriever.setDataSource(file.path)
                retriever.getFrameAtTime(0)?.let { frame -> scaleDown(frame, longEdge).also { if (it !== frame) frame.recycle() } }
            } finally {
                retriever.release()
            }
        }.getOrNull()

    /** Decodes [file] turned upright, about [longEdge] px on its long side at most. */
    fun decodeUpright(
        file: File,
        longEdge: Int,
    ): Bitmap? =
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                // ImageDecoder applies the EXIF orientation itself and reads HEIC.
                ImageDecoder.decodeBitmap(ImageDecoder.createSource(file)) { decoder, info, _ ->
                    decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                    val size = info.size
                    val scale = min(1f, longEdge.toFloat() / max(size.width, size.height))
                    if (scale < 1f) decoder.setTargetSize((size.width * scale).roundToInt(), (size.height * scale).roundToInt())
                }
            } else {
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeFile(file.path, bounds)
                var sample = 1
                while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= longEdge) sample *= 2
                val decoded = BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
                val scaled = scaleDown(decoded, longEdge)
                val degrees =
                    when (ExifInterface(file.path).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
                        ExifInterface.ORIENTATION_ROTATE_90 -> 90f
                        ExifInterface.ORIENTATION_ROTATE_180 -> 180f
                        ExifInterface.ORIENTATION_ROTATE_270 -> 270f
                        else -> 0f
                    }
                if (degrees == 0f) {
                    scaled
                } else {
                    Bitmap.createBitmap(scaled, 0, 0, scaled.width, scaled.height, Matrix().apply { postRotate(degrees) }, true)
                }
            }
        }.getOrNull()

    private fun scaleDown(
        bitmap: Bitmap,
        longEdge: Int,
    ): Bitmap {
        val scale = longEdge.toFloat() / max(bitmap.width, bitmap.height)
        if (scale >= 1f) return bitmap
        return Bitmap.createScaledBitmap(bitmap, (bitmap.width * scale).roundToInt(), (bitmap.height * scale).roundToInt(), true)
    }

    /** The camera's capture time, in its recorded offset when there is one, else the phone's zone. */
    private fun photoTime(file: File): Instant? =
        runCatching {
            val exif = ExifInterface(file.path)
            val raw = exif.getAttribute(ExifInterface.TAG_DATETIME_ORIGINAL) ?: exif.getAttribute(ExifInterface.TAG_DATETIME)
            val local = LocalDateTime.parse(raw, EXIF_TIME)
            val offset = exif.getAttribute(ExifInterface.TAG_OFFSET_TIME_ORIGINAL)?.let { runCatching { ZoneOffset.of(it) }.getOrNull() }
            if (offset != null) local.toInstant(offset) else local.atZone(ZoneId.systemDefault()).toInstant()
        }.getOrNull()

    /** A video's creation date ("20261102T180431.000Z"). */
    private fun videoTime(file: File): Instant? =
        runCatching {
            val retriever = MediaMetadataRetriever()
            try {
                retriever.setDataSource(file.path)
                val raw = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DATE)?.trim() ?: return@runCatching null
                VIDEO_TIMES
                    .firstNotNullOfOrNull { format ->
                        runCatching { LocalDateTime.parse(raw, format).toInstant(ZoneOffset.UTC) }.getOrNull()
                    }
                    // "19040101T000000.000Z" is what a writer leaves when it has no date.
                    ?.takeIf { it.isAfter(Instant.parse("2000-01-01T00:00:00Z")) }
            } finally {
                retriever.release()
            }
        }.getOrNull()

    /** The photo picker's "date taken" for its item (milliseconds since 1970). */
    private fun pickerDateTaken(
        context: Context,
        uri: Uri,
    ): Instant? {
        if (uri.scheme != ContentResolver.SCHEME_CONTENT) return null
        return runCatching {
            context.contentResolver.query(uri, arrayOf(DATE_TAKEN_COLUMN), null, null, null)?.use { cursor ->
                if (!cursor.moveToFirst()) return@use null
                val millis = cursor.getLong(0)
                if (millis > 0) Instant.ofEpochMilli(millis) else null
            }
        }.getOrNull()
    }

    /** `MediaStore.MediaColumns.DATE_TAKEN` ("datetaken"), which the photo picker also answers. */
    private const val DATE_TAKEN_COLUMN = "datetaken"

    private val EXIF_TIME: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy:MM:dd HH:mm:ss")
    private val VIDEO_TIMES: List<DateTimeFormatter> =
        listOf(
            DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss.SSS'Z'"),
            DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z'"),
        )
}
