package app.pantopus.android.ui.screens.shared.media

import android.content.Context
import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.BaseDataSource
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSourceException
import androidx.media3.datasource.DataSpec
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import app.pantopus.android.PantopusApplication
import app.pantopus.android.data.api.net.ApiOrigin
import dagger.hilt.android.EntryPointAccessors
import okhttp3.Call
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.IOException
import java.io.InputStream

private const val HTTP_RANGE_NOT_SATISFIABLE = 416
private const val HTTP_PARTIAL = 206

/**
 * A chat's video, played as it arrives: the player asks for the parts it needs through the app's own client, so the
 * sign-in stays in a header, goes only to our server, and is renewed when it runs out. It used to be fetched whole, up to
 * 100 MB, before the first picture.
 */
@OptIn(UnstableApi::class)
private class ChatVideoSource(private val client: OkHttpClient) : BaseDataSource(true) {
    private var spec: DataSpec? = null
    private var call: Call? = null
    private var response: Response? = null
    private var input: InputStream? = null
    private var remaining = 0L
    private var opened = false

    override fun open(dataSpec: DataSpec): Long {
        spec = dataSpec
        transferInitializing(dataSpec)
        val end = if (dataSpec.length == C.LENGTH_UNSET.toLong()) "" else (dataSpec.position + dataSpec.length - 1).toString()
        val request = Request.Builder().url(dataSpec.uri.toString()).header("Range", "bytes=${dataSpec.position}-$end").build()
        val answer =
            try {
                client.newCall(request).also { call = it }.execute()
            } catch (error: IOException) {
                throw DataSourceException(error, PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED)
            }
        response = answer
        if (answer.code == HTTP_RANGE_NOT_SATISFIABLE) {
            throw DataSourceException(PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE)
        }
        val body = answer.body
        if (!answer.isSuccessful || body == null) throw DataSourceException(PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS)
        val stream = body.byteStream()
        // A server that ignores ranges sends the file from its start.
        if (answer.code != HTTP_PARTIAL && dataSpec.position > 0) {
            var skip = dataSpec.position
            while (skip > 0) {
                val skipped = stream.skip(skip)
                if (skipped <= 0) throw DataSourceException(PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE)
                skip -= skipped
            }
        }
        input = stream
        remaining =
            when {
                dataSpec.length != C.LENGTH_UNSET.toLong() -> dataSpec.length
                body.contentLength() < 0 -> C.LENGTH_UNSET.toLong()
                answer.code == HTTP_PARTIAL -> body.contentLength()
                else -> body.contentLength() - dataSpec.position
            }
        opened = true
        transferStarted(dataSpec)
        return remaining
    }

    override fun read(
        buffer: ByteArray,
        offset: Int,
        length: Int,
    ): Int {
        if (length == 0) return 0
        if (remaining == 0L) return C.RESULT_END_OF_INPUT
        val wanted = if (remaining == C.LENGTH_UNSET.toLong()) length else minOf(remaining, length.toLong()).toInt()
        val count =
            try {
                checkNotNull(input).read(buffer, offset, wanted)
            } catch (error: IOException) {
                throw DataSourceException(error, PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED)
            }
        if (count < 0) return C.RESULT_END_OF_INPUT
        if (remaining != C.LENGTH_UNSET.toLong()) remaining -= count
        bytesTransferred(count)
        return count
    }

    override fun getUri(): Uri? = spec?.uri

    override fun close() {
        input = null
        // Not read to its end: the player moved on, or left.
        call?.cancel()
        call = null
        response?.close()
        response = null
        if (opened) {
            opened = false
            transferEnded()
        }
    }
}

/** Whether this address is a file in one of our chats, which only the app's own client may ask for. */
internal fun isChatVideo(url: String): Boolean =
    url.toHttpUrlOrNull()?.let { ApiOrigin().matches(it) && it.encodedPath.startsWith("/api/chat/files/") } == true

/**
 * A player for [url] that starts before all of the video is here. A chat's file goes through the app's client, which sends
 * the person's sign-in to our server alone; any other address gets none.
 */
@OptIn(UnstableApi::class)
fun mediaPlayer(
    context: Context,
    url: String,
): ExoPlayer {
    val builder = ExoPlayer.Builder(context)
    if (isChatVideo(url)) {
        val entry = PantopusApplication.CoilNetworkEntryPoint::class.java
        val client = EntryPointAccessors.fromApplication(context.applicationContext, entry).okHttpClient()
        builder.setMediaSourceFactory(DefaultMediaSourceFactory(DataSource.Factory { ChatVideoSource(client) }))
    }
    return builder.build()
}
