package app.pantopus.android.data.upload

import okhttp3.RequestBody
import okio.Buffer
import okio.BufferedSink
import okio.ForwardingSink
import okio.buffer
import java.util.concurrent.atomic.AtomicLong

/** Counts what has left of an upload's files together, and says so as a part from 0 to 1. */
internal class UploadMeter(private val total: Long, private val onProgress: (Float) -> Unit) {
    private val sent = AtomicLong()

    fun counting(body: RequestBody): RequestBody =
        object : RequestBody() {
            override fun contentType() = body.contentType()

            override fun contentLength() = body.contentLength()

            override fun isOneShot() = body.isOneShot()

            override fun writeTo(sink: BufferedSink) {
                // A request sent again (a renewed sign-in) counts its files from the start.
                var counted = 0L
                val counting =
                    object : ForwardingSink(sink) {
                        override fun write(
                            source: Buffer,
                            byteCount: Long,
                        ) {
                            super.write(source, byteCount)
                            counted += byteCount
                            if (total > 0) onProgress((sent.addAndGet(byteCount).toFloat() / total).coerceAtMost(1f))
                        }
                    }.buffer()
                try {
                    body.writeTo(counting)
                    counting.flush()
                } catch (error: java.io.IOException) {
                    sent.addAndGet(-counted)
                    throw error
                }
            }
        }
}
