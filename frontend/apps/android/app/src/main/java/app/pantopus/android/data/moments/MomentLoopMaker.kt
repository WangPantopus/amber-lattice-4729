package app.pantopus.android.data.moments

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Paint
import android.graphics.Rect
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.media.MediaMuxer
import android.net.Uri
import android.os.Build
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.Presentation
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import androidx.media3.transformer.VideoEncoderSettings
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.isActive
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/*
 * "Pulse, reinvented" (phase 0 step 5, DESIGN row 7; CONTRACT 7j; iPhone's `MomentsLoopMaker.swift`): makes a loop's file on
 * the phone: the span of a video, at about 720p (720 px on its short side, never scaled up), with no sound, and with
 * "Bounce" the same frames backwards after it, so the file itself is the loop. Every app plays it: the new viewers repeat
 * it, today's play it once as a short, silent video. Nothing is sent anywhere while it is made; today's export then makes
 * it ready to post like any video (the marks and Resize drawn in as on any video).
 */

/** A loop's file as made, and how long it runs. */
data class MomentLoopFile(
    val file: File,
    val durationMs: Long,
)

object MomentLoopMaker {
    /** A loop is half a second to six seconds (CONTRACT 7j). With Bounce the file is twice the span, so each way is three. */
    const val SHORTEST_MS = 500L
    const val LONGEST_MS = 6_000L
    const val LONGEST_BOUNCE_MS = 3_000L

    private const val SHORT_SIDE = 720
    private const val BITRATE = 5_000_000
    private const val FRAME_RATE_FALLBACK = 30
    private const val I_FRAME_SECONDS = 1

    /** The way back is read in pieces this many frames long, so only a few frames are held at a time. */
    private const val PIECE_FRAMES = 12
    private const val DRAIN_TIMEOUT_US = 10_000L
    private const val FASTEST_FPS = 60
    private const val SLACK_MS = 10L
    private const val QUARTER_TURN = 90
    private const val THREE_QUARTERS = 270
    private const val US_PER_MS = 1_000L
    private const val US_PER_SECOND = 1_000_000.0

    /** Failed to read the video, or to write the loop. */
    class Failure(
        message: String,
    ) : Exception(message)

    private fun failed(why: String): Nothing = throw Failure(why)

    /**
     * Writes [lengthMs] of the video at [source] from [startMs] to a new file, silent, and with [bounce] played back again
     * after it. A span longer than the video allows, or than a loop may be, is cut to fit.
     */
    @OptIn(UnstableApi::class)
    suspend fun make(
        context: Context,
        source: File,
        startMs: Long,
        lengthMs: Long,
        bounce: Boolean,
    ): MomentLoopFile {
        val duration = MomentMedia.videoDurationMs(source)
        if (duration < SHORTEST_MS) failed("too short")
        val from = startMs.coerceIn(0L, max(duration - SHORTEST_MS, 0L))
        val span = min(min(max(lengthMs, SHORTEST_MS), if (bounce) LONGEST_BOUNCE_MS else LONGEST_MS), duration - from)
        if (span < SHORTEST_MS - SLACK_MS) failed("too short")
        val forward = clip(context, source, from, span)
        if (!bounce) return MomentLoopFile(forward, MomentMedia.videoDurationMs(forward).takeIf { it > 0 } ?: span)
        val back = MomentMedia.newFile(context, "mp4")
        var written: Long? = null
        try {
            written = withContext(Dispatchers.IO) { forwardAndBack(forward, back) }
        } finally {
            forward.delete()
            // Not finished (it failed or was no longer wanted): the half-written file goes too.
            if (written == null) back.delete()
        }
        return MomentLoopFile(back, written ?: failed("not written"))
    }

    /** The span with no sound, upright at about 720p, as today's export writes a video (Media3's Transformer). */
    @OptIn(UnstableApi::class)
    private suspend fun clip(
        context: Context,
        source: File,
        from: Long,
        span: Long,
    ): File {
        val out = MomentMedia.newFile(context, "mp4")
        val (width, height) = MomentMedia.exportSize(source)
        // Never scaled up: a video already 720 px or less on its short side keeps its size.
        val sized =
            if (width > 0 && height > 0 && min(width, height) <= SHORT_SIDE) emptyList() else listOf(Presentation.createForHeight(height))
        return withContext(Dispatchers.Main) {
            suspendCancellableCoroutine { continuation ->
                val transformer =
                    Transformer
                        .Builder(context)
                        .setVideoMimeType(MimeTypes.VIDEO_H264)
                        .setEncoderFactory(
                            DefaultEncoderFactory
                                .Builder(context)
                                .setRequestedVideoEncoderSettings(VideoEncoderSettings.Builder().setBitrate(BITRATE).build())
                                .build(),
                        ).addListener(
                            object : Transformer.Listener {
                                override fun onCompleted(
                                    composition: Composition,
                                    exportResult: ExportResult,
                                ) {
                                    if (continuation.isActive) continuation.resume(out)
                                }

                                override fun onError(
                                    composition: Composition,
                                    exportResult: ExportResult,
                                    exportException: ExportException,
                                ) {
                                    out.delete()
                                    if (continuation.isActive) continuation.resumeWithException(exportException)
                                }
                            },
                        ).build()
                val media =
                    MediaItem
                        .Builder()
                        .setUri(Uri.fromFile(source))
                        .setClippingConfiguration(
                            MediaItem.ClippingConfiguration
                                .Builder()
                                .setStartPositionMs(from)
                                .setEndPositionMs(from + span)
                                .build(),
                        ).build()
                val item =
                    EditedMediaItem
                        .Builder(media)
                        .setRemoveAudio(true)
                        .setEffects(Effects(emptyList(), sized))
                        .build()
                transformer.start(item, out.path)
                continuation.invokeOnCancellation {
                    transformer.cancel()
                    out.delete()
                }
            }
        }
    }

    /**
     * "Bounce": the clip's frames forwards, then backwards (without repeating the two ends), written with the phone's own
     * H.264 encoder at the clip's frame rate. Answers how long the file runs.
     */
    private suspend fun forwardAndBack(
        forward: File,
        out: File,
    ): Long {
        val frames = ClipFrames(forward)
        try {
            val count = frames.count
            if (count < 2) failed("no frames")
            val order = (0 until count) + (count - 2 downTo 1)
            val first = frames.read(0, 1).firstOrNull() ?: failed("no frames")
            val width = first.width and 1.inv()
            val height = first.height and 1.inv()
            first.recycle()
            val frameUs = (frames.durationUs / count).coerceAtLeast(1L)
            val fps = (US_PER_SECOND / frameUs).roundToInt().coerceIn(1, FASTEST_FPS)
            Encoder(out, width, height, fps, frames.orientationHint(width, height)).use { encoder ->
                coroutineScope {
                    val drained = async(Dispatchers.IO) { encoder.drain(frameUs) { isActive } }
                    var at = 0
                    while (at < order.size) {
                        ensureActive()
                        // A piece of frames in the order they play: read forwards, turned round on the way back.
                        val back = at >= count
                        val piece =
                            if (!back) {
                                frames.read(order[at], min(PIECE_FRAMES, count - at))
                            } else {
                                val last = order[at]
                                val firstIndex = max(1, last - PIECE_FRAMES + 1)
                                frames.read(firstIndex, last - firstIndex + 1).asReversed()
                            }
                        if (piece.isEmpty()) failed("unreadable frame")
                        piece.forEach { frame ->
                            encoder.draw(frame)
                            frame.recycle()
                            // Near the speed it plays, so the encoder spends its bits per frame as for any video.
                            delay(frameUs / US_PER_MS / 2)
                        }
                        at += piece.size
                    }
                    encoder.finish()
                    drained.await()
                }
            }
            return (order.size * frameUs + US_PER_MS - 1) / US_PER_MS
        } finally {
            frames.release()
        }
    }

    /** The clip's frames, read upright (as Android's frame reader gives them) by index. */
    private class ClipFrames(
        file: File,
    ) {
        private val retriever = MediaMetadataRetriever().apply { setDataSource(file.path) }
        val durationUs: Long =
            (retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L) * US_PER_MS
        private val counted: Int? =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_FRAME_COUNT)?.toIntOrNull()?.takeIf { it > 0 }
            } else {
                null
            }
        val count: Int = counted ?: (durationUs * FRAME_RATE_FALLBACK / US_PER_SECOND).roundToInt()
        private val rotation = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
        private val rawWidth = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0

        fun read(
            index: Int,
            many: Int,
        ): List<Bitmap> {
            if (many <= 0) return emptyList()
            if (counted != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                val read = runCatching { retriever.getFramesAtIndex(index, many) }.getOrNull().orEmpty()
                if (read.size == many) return read
                read.forEach { it.recycle() }
            }
            // By time where the file doesn't count its frames (or reading by index failed).
            return (index until index + many).mapNotNull { at ->
                val us = (at * durationUs.toDouble() / count).roundToLong()
                retriever.getFrameAtTime(us, MediaMetadataRetriever.OPTION_CLOSEST)
            }
        }

        /** Frames come upright; were they ever read as stored (sideways), the file says how to turn them instead. */
        fun orientationHint(
            width: Int,
            height: Int,
        ): Int {
            val sideways = rotation == QUARTER_TURN || rotation == THREE_QUARTERS
            val asStored = width == (rawWidth and 1.inv()) && width > height
            return if (sideways && asStored) rotation else 0
        }

        fun release() = runCatching { retriever.release() }
    }

    /** The phone's H.264 encoder, fed frames through its own surface, writing an MP4 with no sound. */
    private class Encoder(
        out: File,
        private val width: Int,
        private val height: Int,
        fps: Int,
        orientation: Int,
    ) : AutoCloseable {
        private val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
        private val muxer = MediaMuxer(out.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        private val surface: android.view.Surface
        private val paint = Paint(Paint.FILTER_BITMAP_FLAG)

        init {
            val format =
                MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height).apply {
                    setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
                    setInteger(MediaFormat.KEY_BIT_RATE, BITRATE)
                    setInteger(MediaFormat.KEY_FRAME_RATE, fps)
                    setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, I_FRAME_SECONDS)
                }
            codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            surface = codec.createInputSurface()
            if (orientation != 0) muxer.setOrientationHint(orientation)
            codec.start()
        }

        fun draw(frame: Bitmap) {
            val canvas = surface.lockHardwareCanvas()
            try {
                canvas.drawBitmap(frame, null, Rect(0, 0, width, height), paint)
            } finally {
                surface.unlockCanvasAndPost(canvas)
            }
        }

        fun finish() = codec.signalEndOfInputStream()

        /**
         * Writes what the encoder gives until its end, or until [alive] says the loop is no longer wanted; each frame's time
         * is its place in the loop ([frameUs] apart).
         */
        fun drain(
            frameUs: Long,
            alive: () -> Boolean,
        ) {
            val info = MediaCodec.BufferInfo()
            var track = -1
            var written = 0L
            while (alive()) {
                val at = codec.dequeueOutputBuffer(info, DRAIN_TIMEOUT_US)
                when {
                    at == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                        track = muxer.addTrack(codec.outputFormat)
                        muxer.start()
                    }
                    at >= 0 -> {
                        val buffer = codec.getOutputBuffer(at)
                        val frame = info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0 && info.size > 0
                        if (buffer != null && frame && track >= 0) {
                            info.presentationTimeUs = written * frameUs
                            muxer.writeSampleData(track, buffer, info)
                            written++
                        }
                        codec.releaseOutputBuffer(at, false)
                        if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return
                    }
                    else -> Unit
                }
            }
        }

        override fun close() {
            runCatching { codec.stop() }
            runCatching { codec.release() }
            runCatching { surface.release() }
            runCatching { muxer.stop() }
            runCatching { muxer.release() }
        }
    }
}
