package app.pantopus.android.data.api.net

import okhttp3.Connection
import okhttp3.Interceptor
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.internal.http2.ConnectionShutdownException
import okhttp3.internal.http2.ErrorCode
import okhttp3.internal.http2.StreamResetException
import java.io.IOException
import java.net.HttpURLConnection.HTTP_CLIENT_TIMEOUT
import java.net.HttpURLConnection.HTTP_UNAVAILABLE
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
 * shows with words of its own ([NetworkError.Transport]). OkHttp also re-sends after the answers 408 and 503 when they name
no wait; [withAWait] ends that for a write. Turning `retryOnConnectionFailure` off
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
            withAWait(chain.proceed(request))
        } catch (error: IOException) {
            if (provenUnprocessed(error) || chain.call().isCanceled()) throw error
            throw WriteMayHaveArrivedException(error)
        }
    }

    /** OkHttp sends a request again after a 408 without a wait, and after a 503 with `Retry-After: 0`. With a wait it hands the answer on. */
    private fun withAWait(response: Response): Response {
        val wait = response.header(RETRY_AFTER)
        val sentAgain = (response.code == HTTP_CLIENT_TIMEOUT && wait == null) || (response.code in TRY_AGAIN && wait?.trim() == "0")
        return if (sentAgain) response.newBuilder().header(RETRY_AFTER, "1").build() else response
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

    private companion object {
        const val RETRY_AFTER = "Retry-After"
        val TRY_AGAIN = setOf(HTTP_CLIENT_TIMEOUT, HTTP_UNAVAILABLE)
    }
}

/** The connection failed, or no answer came, after a write went out. A [ProtocolException], because OkHttp never re-sends after one. */
class WriteMayHaveArrivedException(
    cause: IOException,
) : ProtocolException(cause.message) {
    init {
        initCause(cause)
    }
}
