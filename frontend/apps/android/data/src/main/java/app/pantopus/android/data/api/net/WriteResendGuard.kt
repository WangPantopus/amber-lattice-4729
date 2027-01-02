package app.pantopus.android.data.api.net

import okhttp3.Connection
import okhttp3.Interceptor
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.internal.http2.ConnectionShutdownException
import okhttp3.internal.http2.ErrorCode
import okhttp3.internal.http2.StreamResetException
import java.io.IOException
import java.io.InterruptedIOException
import java.net.ProtocolException
import java.net.SocketTimeoutException

/**
 * One press sends one write.
 *
 * OkHttp re-sends a request on its own when the connection fails after the
 * request went out (`retryOnConnectionFailure`, on by default). The server may
 * have done the work and only its answer got lost, so a note, a payment or a
 * message went out twice. Installed as a **network** interceptor, which runs
 * only once a connection stands: a failure from here on means the request may
 * have arrived, and for anything but GET and HEAD it becomes a
 * [WriteMayHaveArrivedException], which OkHttp doesn't recover from and the app
 * shows as any other network failure. Turning `retryOnConnectionFailure` off
 * would also end the safe retries: a connection that never stood, the server's
 * other addresses, the HTTP/2 refusals in [provenUnprocessed], and a kept
 * connection the server has closed since ([closedByServer]).
 */
class WriteResendGuard : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        if (request.method == "GET" || request.method == "HEAD") return chain.proceed(request)
        val connection = chain.connection()
        if (connection != null && closedByServer(connection)) {
            // Closed here too, nothing can leave on it: this attempt fails unsent and OkHttp opens a fresh connection.
            runCatching { connection.socket().close() }
            return chain.proceed(request)
        }
        return try {
            chain.proceed(request)
        } catch (timeout: InterruptedIOException) {
            // OkHttp never re-sends after a timeout once the request went out, and it keeps its own kind.
            throw timeout
        } catch (error: IOException) {
            if (provenUnprocessed(error) || chain.call().isCanceled()) throw error
            throw WriteMayHaveArrivedException(error)
        }
    }

    /**
     * The server closes a connection that is idle for a few seconds. OkHttp looks for that only after ten, and its
     * re-send covered the rest. An idle HTTP/1 connection has nothing to read, so a read that waits means it is open.
     * HTTP/2 announces its end and OkHttp hears it.
     */
    private fun closedByServer(connection: Connection): Boolean {
        if (connection.protocol() != Protocol.HTTP_1_1 && connection.protocol() != Protocol.HTTP_1_0) return false
        val socket = connection.socket()
        return try {
            val usual = socket.soTimeout
            try {
                socket.soTimeout = 1
                socket.getInputStream().read()
                true
            } finally {
                socket.soTimeout = usual
            }
        } catch (_: SocketTimeoutException) {
            false
        } catch (_: IOException) {
            true
        }
    }

    /** HTTP/2 says so itself: the server refused the stream, or the connection had closed before this request. */
    private fun provenUnprocessed(error: IOException): Boolean =
        error is ConnectionShutdownException || (error is StreamResetException && error.errorCode == ErrorCode.REFUSED_STREAM)
}

/** The connection failed after a write went out. A [ProtocolException], because OkHttp never re-sends after one. */
class WriteMayHaveArrivedException(
    cause: IOException,
) : ProtocolException(cause.message) {
    init {
        initCause(cause)
    }
}
