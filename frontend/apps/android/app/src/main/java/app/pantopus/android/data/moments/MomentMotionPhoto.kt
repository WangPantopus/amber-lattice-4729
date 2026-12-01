package app.pantopus.android.data.moments

import android.content.Context
import android.graphics.Bitmap
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.media.MediaMuxer
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import kotlin.math.max

/** A motion photo's clip, taken out of its photo: the MP4, how long it runs, and one or two frames for the picture check. */
data class MomentMotionClip(
    val file: File,
    val durationMs: Long,
    val frames: List<File>,
) {
    /** The clip and its frames leave the phone. */
    fun delete() {
        runCatching { file.delete() }
        frames.forEach { runCatching { it.delete() } }
    }
}

/**
 * "Pulse, reinvented" (PHASE-5 C, CONTRACT 10b): Android's motion photo, a JPEG whose clip is an MP4 stored after the
 * picture. Its XMP says so: Google's Motion Photo format (`GCamera:MotionPhoto="1"` with a `Container:Directory` whose
 * `MotionPhoto` item gives the clip's length) or the older micro video (`GCamera:MicroVideo="1"`, with
 * `GCamera:MicroVideoOffset`, the clip's length from the end of the file). Read on the phone; nothing is sent anywhere.
 */
object MomentMotionPhoto {
    /** CONTRACT 10b's limits: at most 4 s and 15 MB (a little over 4 s is read as the camera's rounding). */
    private const val LONGEST_MS = 4_000L
    private const val ROUNDING_MS = 150L
    private const val LARGEST_BYTES = 15L * 1024 * 1024

    /** The XMP block is near the start of the file. */
    private const val HEAD_BYTES = 256 * 1024

    private const val FRAME_LONG_EDGE = 720
    private const val FRAME_QUALITY = 80
    private const val US_PER_MS = 1_000L

    private val MOTION_ITEM = Regex("""<Container:Item[^>]*Item:Semantic="MotionPhoto"[^>]*>""")
    private val ITEM_LENGTH = Regex("""Item:Length="(\d+)"""")
    private val MICRO_OFFSET = Regex("""GCamera:MicroVideoOffset="(\d+)"""")

    /**
     * The clip in [photo], copied out with its frames, or null: not a motion photo, a clip past the limits, or one that
     * can't be read.
     */
    fun clipOf(
        context: Context,
        photo: File,
    ): MomentMotionClip? {
        val clip = MomentMedia.newFile(context, "mp4")
        val read =
            runCatching {
                val length = boundedClipLength(photo, LARGEST_BYTES) ?: return@runCatching null
                FileInputStream(photo).use { input ->
                    val extractor = MediaExtractor()
                    try {
                        extractor.setDataSource(input.fd, photo.length() - length, length)
                        writeStudioClip(extractor, clip, length.toInt())
                    } finally {
                        extractor.release()
                    }
                }
                if (clip.length() in 1..LARGEST_BYTES) readClip(context, clip) else null
            }.getOrNull()
        if (read == null) clip.delete()
        return read
    }

    /** Only the picture and sound tracks go in the new container. A location, camera name or metadata track stays on the device. */
    private fun writeStudioClip(
        extractor: MediaExtractor,
        clip: File,
        maxSampleBytes: Int,
    ) {
        val muxer = MediaMuxer(clip.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        try {
            val tracks = IntArray(extractor.trackCount)
            for (index in tracks.indices) {
                val format = extractor.getTrackFormat(index)
                val mime = format.getString(MediaFormat.KEY_MIME).orEmpty()
                if (!mime.startsWith("video/") && !mime.startsWith("audio/")) continue
                if (mime.startsWith("video/") && format.containsKey(MediaFormat.KEY_ROTATION)) {
                    muxer.setOrientationHint(format.getInteger(MediaFormat.KEY_ROTATION))
                }
                tracks[index] = muxer.addTrack(format)
                extractor.selectTrack(index)
            }
            muxer.start()
            copySamples(extractor, muxer, tracks, maxSampleBytes)
            muxer.stop()
        } finally {
            muxer.release()
        }
    }

    private fun copySamples(
        extractor: MediaExtractor,
        muxer: MediaMuxer,
        tracks: IntArray,
        maxSampleBytes: Int,
    ) {
        val sample = ByteBuffer.allocateDirect(maxSampleBytes)
        val info = MediaCodec.BufferInfo()
        while (extractor.sampleTrackIndex >= 0) {
            sample.clear()
            val size = extractor.readSampleData(sample, 0)
            if (size < 0) break
            val flags = extractor.sampleFlags
            val unsupported = MediaExtractor.SAMPLE_FLAG_ENCRYPTED or MediaExtractor.SAMPLE_FLAG_PARTIAL_FRAME
            check(flags and unsupported == 0)
            val sync = if (flags and MediaExtractor.SAMPLE_FLAG_SYNC != 0) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0
            info.set(0, size, extractor.sampleTime, sync)
            muxer.writeSampleData(tracks[extractor.sampleTrackIndex], sample, info)
            extractor.advance()
        }
    }

    /** Copy just the embedded video, keeping its sound. Each caller applies the limits of its own upload route. */
    fun copyVideo(
        photo: File,
        destination: File,
        maxBytes: Long,
    ): Boolean {
        val length = boundedClipLength(photo, maxBytes) ?: return false
        val size = photo.length()
        return try {
            FileInputStream(photo).use { input ->
                input.channel.position(size - length)
                destination.outputStream().use { output -> input.copyTo(output, DEFAULT_BUFFER) }
            }
            true
        } catch (_: IOException) {
            destination.delete()
            false
        }
    }

    private fun boundedClipLength(
        photo: File,
        maxBytes: Long,
    ): Long? = clipLength(photo)?.takeIf { it in 1 until photo.length() && it <= maxBytes }

    /** The clip's length in bytes, from the photo's XMP; null when it isn't a motion photo. */
    private fun clipLength(photo: File): Long? {
        val head = ByteArray(minOf(HEAD_BYTES.toLong(), photo.length()).toInt())
        RandomAccessFile(photo, "r").use { it.readFully(head) }
        if (head.size < 2 || head[0] != JPEG_0 || head[1] != JPEG_1) return null
        val text = String(head, Charsets.ISO_8859_1)
        return when {
            text.contains("""GCamera:MotionPhoto="1"""") ->
                MOTION_ITEM.find(text)?.value?.let { ITEM_LENGTH.find(it)?.groupValues?.get(1)?.toLongOrNull() }
            text.contains("""GCamera:MicroVideo="1"""") -> MICRO_OFFSET.find(text)?.groupValues?.get(1)?.toLongOrNull()
            else -> null
        }
    }

    /** The clip read back: a video within the limits, and its frames (its start and its middle). */
    private fun readClip(
        context: Context,
        clip: File,
    ): MomentMotionClip? {
        val retriever = MediaMetadataRetriever()
        try {
            retriever.setDataSource(clip.path)
            val video = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO) == "yes"
            val duration =
                retriever
                    .extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
                    ?.toLongOrNull()
                    ?.takeIf { video && it > 0 && it <= LONGEST_MS + ROUNDING_MS }
                    ?: return null
            val frames =
                listOf(0L, duration / 2).mapNotNull { at ->
                    retriever.getFrameAtTime(at * US_PER_MS, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)?.let { frame ->
                        frameFile(context, frame)
                    }
                }
            return frames.takeIf { it.isNotEmpty() }?.let { MomentMotionClip(clip, duration, it) }
        } finally {
            retriever.release()
        }
    }

    private fun frameFile(
        context: Context,
        frame: Bitmap,
    ): File {
        val long = max(frame.width, frame.height)
        val scaled =
            if (long <= FRAME_LONG_EDGE) {
                frame
            } else {
                val k = FRAME_LONG_EDGE.toFloat() / long
                Bitmap.createScaledBitmap(frame, (frame.width * k).toInt(), (frame.height * k).toInt(), true)
            }
        val out = MomentMedia.newFile(context, "jpg")
        FileOutputStream(out).use { scaled.compress(Bitmap.CompressFormat.JPEG, FRAME_QUALITY, it) }
        if (scaled !== frame) scaled.recycle()
        frame.recycle()
        return out
    }

    private const val DEFAULT_BUFFER = 64 * 1024
    private const val JPEG_0 = 0xFF.toByte()
    private const val JPEG_1 = 0xD8.toByte()
}
