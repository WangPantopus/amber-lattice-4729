package app.pantopus.android.data.api.net

import app.pantopus.android.data.orders.ShownMarks
import okhttp3.Interceptor
import okhttp3.Response
import okio.ByteString.Companion.encodeUtf8

/** Picks up the server's marks ([ShownMarks]) from the answers that show shops. One without a mark costs a look for the word, and nothing else. */
class ShownMarksInterceptor(private val origin: ApiOrigin) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val askedAt = ShownMarks.signIn
        val response = chain.proceed(chain.request())
        val url = chain.request().url
        if (response.isSuccessful && origin.matches(url) && ANSWERS.any(url.encodedPath::startsWith)) look(response, askedAt)
        return response
    }

    /** The answer stays where it is, for whoever asked: this only looks at it. A larger one goes on without a mark. */
    private fun look(
        response: Response,
        askedAt: Int,
    ) {
        val body = response.body?.takeIf { it.contentType()?.subtype == "json" && it.contentLength() <= MOST_BYTES } ?: return
        val source = body.source()
        // True: there is more than that.
        if (source.request(MOST_BYTES + 1)) return
        if (source.buffer.indexOf(WORD) >= 0) runCatching { ShownMarks.note(source.buffer.clone().readUtf8(), askedAt) }
    }

    private companion object {
        /** The most that is held in memory to look for a mark. */
        const val MOST_BYTES = 2L * 1024 * 1024
        val ANSWERS = listOf("/api/businesses/", "/api/identity/search", "/api/moments", "/api/posts/")
        val WORD = ShownMarks.WORD.encodeUtf8()
    }
}
