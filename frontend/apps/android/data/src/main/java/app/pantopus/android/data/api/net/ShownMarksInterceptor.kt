package app.pantopus.android.data.api.net

import app.pantopus.android.data.orders.ShownMarks
import okhttp3.Interceptor
import okhttp3.Response
import okio.ByteString.Companion.encodeUtf8

/** Picks up the server's marks ([ShownMarks]) from the answers that show shops. One without a mark costs a look for the word, and nothing else. */
class ShownMarksInterceptor(private val origin: ApiOrigin) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val response = chain.proceed(chain.request())
        val url = chain.request().url
        if (!response.isSuccessful || !origin.matches(url) || ANSWERS.none(url.encodedPath::startsWith)) return response
        val body = response.body ?: return response
        if (body.contentType()?.subtype != "json") return response
        // The answer stays where it is, for whoever asked: this only looks at it.
        val source = body.source()
        source.request(Long.MAX_VALUE)
        if (source.buffer.indexOf(WORD) >= 0) runCatching { ShownMarks.note(source.buffer.clone().readUtf8()) }
        return response
    }

    private companion object {
        val ANSWERS = listOf("/api/businesses/", "/api/identity/search", "/api/moments", "/api/posts/")
        val WORD = ShownMarks.WORD.encodeUtf8()
    }
}
