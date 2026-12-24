package app.pantopus.android.data.chats

import android.content.ContentResolver
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import androidx.exifinterface.media.ExifInterface
import timber.log.Timber
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.nio.ByteBuffer
import kotlin.math.max
import kotlin.math.roundToInt

/** A picked file, read and made ready to send. */
class PreparedChatFile(
    val mimeType: String,
    val filename: String,
    val bytes: ByteArray,
    /** A video's still, for the others in the chat to see before it plays. */
    val poster: ByteArray? = null,
)

sealed interface ChatFileResult {
    data class Ready(val file: PreparedChatFile) : ChatFileResult

    /** One plain sentence for the person who picked it. */
    data class Refused(val reason: String) : ChatFileResult
}

/**
 * What a picked file becomes before it waits to be sent: a photo small enough to go quickly, a video with a still. What
 * the server wouldn't take (`backend/services/s3Service.js`) is said here, when it is picked, not after a long upload.
 */
object ChatMediaPreparation {
    private const val MB = 1024 * 1024
    private const val IMAGE_LIMIT = 10 * MB
    private const val VIDEO_LIMIT = 100 * MB
    private const val DOCUMENT_LIMIT = 25 * MB

    // Sharp on any screen, zoomed in too, at a fraction of a 12 to 200 megapixel original's wait.
    private const val LONGEST_SIDE = 3072
    private const val SMALL_ENOUGH = 2_500_000
    private const val PHOTO_QUALITY = 86
    private const val POSTER_SIDE = 1280
    private const val POSTER_QUALITY = 80
    private const val POSTER_AT_US = 500_000L
    private const val TENTHS = 10

    // Read whole before it is made smaller: the largest phone photos are about 50 MB.
    private const val PHOTO_READ_LIMIT = 60 * MB
    private const val BUFFER_BYTES = 64 * 1024

    private val images = setOf("image/jpeg", "image/png", "image/gif", "image/webp", "image/avif", "image/heic", "image/heif")
    private val videos = setOf("video/mp4", "video/quicktime", "video/x-msvideo", "video/webm")
    private val documents =
        setOf(
            "application/pdf",
            "application/msword",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/vnd.ms-excel",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "text/plain",
        )

    /** For the file picker: only what a chat can send is offered. */
    val pickable: Array<String> = (documents + setOf("image/*", "video/*")).toTypedArray()

    /** Blocking: call it off the main thread. */
    @Suppress("ReturnCount") // Each refusal has its own sentence.
    fun read(
        context: Context,
        uri: Uri,
        mimeType: String,
        filename: String,
    ): ChatFileResult {
        val resolver = context.contentResolver
        val limit =
            when (mimeType) {
                in images -> PHOTO_READ_LIMIT
                in videos -> VIDEO_LIMIT
                in documents -> DOCUMENT_LIMIT
                else -> return refused("“$filename” can’t be sent. Photos, videos, PDF, Word, Excel and text files can.")
            }
        val size = sizeOf(resolver, uri)
        if (size != null && size > limit) return refused(tooLarge(filename, mimeType))
        val original =
            try {
                readAll(resolver, uri, size?.toInt(), limit) ?: return refused(tooLarge(filename, mimeType))
            } catch (_: OutOfMemoryError) {
                return refused("There isn’t enough free memory for “$filename”. Close other apps, or pick a shorter video.")
            } catch (error: java.io.IOException) {
                Timber.w("A picked chat file could not be read: %s", error.javaClass.simpleName)
                return refused("Couldn’t read “$filename”. Try picking it again.")
            } catch (_: SecurityException) {
                return refused("Couldn’t read “$filename”. Try picking it again.")
            }
        if (original.isEmpty()) return refused("“$filename” is empty.")
        if (mimeType in videos) return ChatFileResult.Ready(PreparedChatFile(mimeType, filename, original, poster(context, uri)))
        if (mimeType !in images) return ChatFileResult.Ready(PreparedChatFile(mimeType, filename, original))
        val photo = smaller(original, mimeType, filename)
        return if (photo.bytes.size > IMAGE_LIMIT) refused(tooLarge(filename, mimeType)) else ChatFileResult.Ready(photo)
    }

    private fun refused(reason: String) = ChatFileResult.Refused(reason)

    private fun tooLarge(
        filename: String,
        mimeType: String,
    ) = "“$filename” is too large. " +
        when (mimeType) {
            in images -> "Photos can be up to 10 MB."
            in videos -> "Videos can be up to 100 MB."
            else -> "Files can be up to 25 MB."
        }

    private fun sizeOf(
        resolver: ContentResolver,
        uri: Uri,
    ): Long? =
        runCatching {
            resolver.openAssetFileDescriptor(uri, "r")?.use { it.length }?.takeIf { it > 0 }
                ?: resolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { row ->
                    if (row.moveToFirst() && !row.isNull(0)) row.getLong(0).takeIf { it > 0 } else null
                }
        }.getOrNull()

    /** The whole file, or null past [limit]. A known size is read into one buffer: a growing one needs three times as much. */
    private fun readAll(
        resolver: ContentResolver,
        uri: Uri,
        size: Int?,
        limit: Int,
    ): ByteArray? {
        val stream = resolver.openInputStream(uri) ?: throw java.io.IOException("No stream")
        return stream.use { input ->
            if (size != null) {
                val bytes = ByteArray(size)
                DataInputStream(input).readFully(bytes)
                // A provider may understate it: only then is there more to read.
                val more = input.read()
                if (more < 0) return bytes
                val output = ByteArrayOutputStream(size + BUFFER_BYTES)
                output.write(bytes)
                output.write(more)
                return if (copy(input, output, limit)) output.toByteArray() else null
            }
            val output = ByteArrayOutputStream()
            if (copy(input, output, limit)) output.toByteArray() else null
        }
    }

    private fun copy(
        input: java.io.InputStream,
        output: ByteArrayOutputStream,
        limit: Int,
    ): Boolean {
        val buffer = ByteArray(BUFFER_BYTES)
        while (true) {
            val count = input.read(buffer)
            if (count < 0) return true
            if (output.size() + count > limit) return false
            output.write(buffer, 0, count)
        }
    }

    /** A photo made smaller, upright, as a JPEG; the original when that isn't needed or can't be done here. */
    fun smaller(
        original: ByteArray,
        mimeType: String,
        filename: String,
    ): PreparedChatFile {
        val asPicked = PreparedChatFile(mimeType, filename, original)
        val needed =
            when (mimeType) {
                "image/heic", "image/heif" -> true
                "image/jpeg" -> original.size > SMALL_ENOUGH
                "image/png", "image/webp" -> original.size > IMAGE_LIMIT
                else -> false
            }
        if (!needed) return asPicked
        val bitmap =
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) decode(original) else decodeOlder(original)
            } catch (_: java.io.IOException) {
                null
            } catch (_: OutOfMemoryError) {
                null
            } ?: return asPicked
        val output = ByteArrayOutputStream()
        val written = bitmap.compress(Bitmap.CompressFormat.JPEG, PHOTO_QUALITY, output)
        bitmap.recycle()
        if (!written || (output.size() >= original.size && mimeType == "image/jpeg")) return asPicked
        return PreparedChatFile("image/jpeg", filename.substringBeforeLast('.', filename) + ".jpg", output.toByteArray())
    }

    @androidx.annotation.RequiresApi(Build.VERSION_CODES.P)
    private fun decode(original: ByteArray): Bitmap =
        // Upright by itself, and decoded at the size it's needed.
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(original))) { decoder, info, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            val scale = LONGEST_SIDE.toFloat() / max(info.size.width, info.size.height)
            if (scale < 1f) decoder.setTargetSize((info.size.width * scale).roundToInt(), (info.size.height * scale).roundToInt())
        }

    private fun decodeOlder(original: ByteArray): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(original, 0, original.size, bounds)
        val longest = max(bounds.outWidth, bounds.outHeight).takeIf { it > 0 } ?: return null
        val options = BitmapFactory.Options().apply { inSampleSize = Integer.highestOneBit(max(1, longest / LONGEST_SIDE)) }
        val decoded = BitmapFactory.decodeByteArray(original, 0, original.size, options) ?: return null
        val turn =
            when (ExifInterface(ByteArrayInputStream(original)).rotationDegrees) {
                0 -> return decoded
                else -> Matrix().apply { postRotate(ExifInterface(ByteArrayInputStream(original)).rotationDegrees.toFloat()) }
            }
        return Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, turn, true)
    }

    @Suppress("TooGenericExceptionCaught") // MediaMetadataRetriever throws plain RuntimeExceptions for files it can't read.
    private fun poster(
        context: Context,
        uri: Uri,
    ): ByteArray? {
        val retriever = MediaMetadataRetriever()
        return try {
            retriever.setDataSource(context, uri)
            val length = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
            // The very first frame is often black.
            val at = minOf(POSTER_AT_US, length * 1000 / TENTHS)
            val frame = retriever.getFrameAtTime(at, MediaMetadataRetriever.OPTION_CLOSEST_SYNC) ?: return null
            val scale = POSTER_SIDE.toFloat() / max(frame.width, frame.height)
            val still =
                if (scale >= 1f) {
                    frame
                } else {
                    Bitmap.createScaledBitmap(frame, (frame.width * scale).roundToInt(), (frame.height * scale).roundToInt(), true)
                }
            ByteArrayOutputStream().also { still.compress(Bitmap.CompressFormat.JPEG, POSTER_QUALITY, it) }.toByteArray()
        } catch (_: RuntimeException) {
            null
        } finally {
            runCatching { retriever.release() }
        }
    }
}
