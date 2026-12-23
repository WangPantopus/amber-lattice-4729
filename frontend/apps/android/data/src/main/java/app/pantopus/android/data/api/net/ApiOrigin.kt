package app.pantopus.android.data.api.net

import app.pantopus.android.data.BuildConfig
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Interceptor
import okhttp3.Response
import javax.inject.Inject

/**
 * The Pantopus API's origin (scheme, host and port of `PANTOPUS_API_BASE_URL`).
 *
 * The bearer token and the device headers go only to requests for this origin. The
 * main OkHttp client also loads every Coil image, and image URLs can name any host:
 * a chat link preview's `og:image`, a URL in a message's metadata, a storage URL.
 * Those requests go out without credentials.
 */
class ApiOrigin(private val base: HttpUrl) {
    @Inject
    constructor() : this(BuildConfig.PANTOPUS_API_BASE_URL.toHttpUrl())

    fun matches(url: HttpUrl): Boolean = url.scheme == base.scheme && url.host == base.host && url.port == base.port
}

/**
 * Network interceptor: a request for any host but the API's goes out without the API's credential and device headers.
 *
 * The application interceptors add them to API requests only, but OkHttp builds a redirect's next request from the
 * previous one and drops only `Authorization` when the host changes. This runs on every network attempt, redirect hops
 * included, so the DPoP proof, a step-up token and the device id stay with the API too.
 */
class ApiOriginHeaderGuard(private val origin: ApiOrigin) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        if (origin.matches(request.url) || API_ONLY_HEADERS.none { request.header(it) != null }) {
            return chain.proceed(request)
        }
        val stripped = request.newBuilder().apply { API_ONLY_HEADERS.forEach { removeHeader(it) } }.build()
        return chain.proceed(stripped)
    }

    companion object {
        /** Headers only the API may see: the bearer, the DPoP proof, a step-up token and the device's identity. */
        val API_ONLY_HEADERS = listOf("Authorization", "DPoP", "X-Step-Up", "X-Device-Id", "X-Client-Platform")
    }
}
