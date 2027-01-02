@file:Suppress("MagicNumber")

package app.pantopus.android.data.api.net

/**
 * Result of a network call — either a successful decoded body or a typed
 * [NetworkError]. Call sites switch on this rather than on raw HTTP codes.
 */
sealed interface NetworkResult<out T> {
    /** Successful response with a decoded body. */
    data class Success<T>(
        val data: T,
    ) : NetworkResult<T>

    /** Failure — carries the typed error for the UI to route on. */
    data class Failure(
        val error: NetworkError,
    ) : NetworkResult<Nothing>
}

/** Every failure mode of the Pantopus HTTP client. */
sealed class NetworkError(
    val code: Int?,
    override val message: String,
    override val cause: Throwable? = null,
) : Throwable(message, cause) {
    /** 401 — token missing or expired. Callers should redirect to sign-in. */
    data object Unauthorized : NetworkError(401, "Your session has expired.")

    /**
     * 403 — authenticated but not permitted. [message] is the server's own
     * sentence for the refusal when [body] carried one a person can read
     * (see [readableForbiddenMessage]), else the generic copy. Every 403
     * compares equal, as the old `data object` did, so the bodiless
     * companion `NetworkError.Forbidden` still matches any 403 in a `when`
     * branch, a `throw` or an assertion.
     */
    open class Forbidden(
        val body: String? = null,
    ) : NetworkError(403, readableForbiddenMessage(body) ?: FORBIDDEN_FALLBACK) {
        /** The server's readable sentence for the refusal, or null when the body had none. */
        val reason: String? get() = readableForbiddenMessage(body)

        override fun equals(other: Any?): Boolean = other is Forbidden

        override fun hashCode(): Int = 403

        override fun toString(): String = "Forbidden"

        /** The bodiless 403 that existing call sites name as `NetworkError.Forbidden`. */
        companion object : Forbidden()
    }

    /** 404 — resource not found. */
    data object NotFound : NetworkError(404, "We couldn't find what you were looking for.")

    /** 4xx with server-supplied message. */
    class ClientError(
        code: Int,
        val body: String?,
    ) : NetworkError(code, friendlyClientMessage(body) ?: plainClientMessage(code)) {
        companion object {
            /**
             * A short user-facing string from a 4xx body, or null when it holds
             * nothing a person should read (raw JSON, HTML, machine codes).
             */
            fun friendlyClientMessage(body: String?): String? {
                if (body.isNullOrBlank()) return null
                val json =
                    runCatching { org.json.JSONObject(body) }.getOrNull()
                        // A short plain-text body ("Too many requests, please try
                        // again later.") reads fine; an HTML page or a dump does not.
                        ?: return body.trim().takeIf { it.length <= MAX_PLAIN_BODY && !it.startsWith("<") }
                val details = json.optJSONArray("details")
                if (details != null) {
                    for (index in 0 until details.length()) {
                        val message = details.optJSONObject(index)?.optString("message").orEmpty()
                        if (message.isNotBlank()) return message
                    }
                }
                return json.optString("message").takeIf { it.isNotBlank() }
                    ?: json.optString("error").takeIf { it.isNotBlank() && !isMachineCode(it) }
            }

            /** `NOT_FOUND`, `SLOT_FULL`: a code for the app, not copy for people. */
            fun isMachineCode(value: String): Boolean = Regex("^[A-Z][A-Z0-9_]*$").matches(value)

            /** Plain copy for a 4xx whose body carries no readable message. */
            fun plainClientMessage(code: Int): String =
                when (code) {
                    413 -> "That file is too large."
                    429 -> "Too many attempts. Please wait a moment and try again."
                    else -> "Something went wrong. Please try again."
                }

            private const val MAX_PLAIN_BODY = 160
        }
    }

    /** 5xx after retries exhausted. */
    class Server(
        code: Int,
        val body: String?,
    ) : NetworkError(code, "Something went wrong on our side. Please try again.")

    /** Network-layer failure (offline, timeout, DNS). A write that left the phone may have arrived, and says so. */
    class Transport(
        cause: Throwable,
    ) : NetworkError(null, if (mayHaveArrived(cause)) MAY_HAVE_ARRIVED else CANT_REACH, cause)

    /** Response decoded into an unexpected shape. */
    class Decoding(
        cause: Throwable,
    ) : NetworkError(null, "Something went wrong loading this. Please try again.", cause)

    /** Retry loop exhausted without a 2xx. */
    data object RetriesExhausted :
        NetworkError(null, "The server is having trouble. Please try again.")
}

/** The server answered: with what was asked, or that the person has none here (a role, a switch that is off, an older server). */
internal val NetworkResult<*>.isAnswer: Boolean
    get() =
        when (this) {
            is NetworkResult.Success -> true
            is NetworkResult.Failure -> (error.code ?: 0) in 400..499 && error.code !in NOT_AN_ANSWER
        }

/** Signed out, timed out, asked too often: nothing is known from these. */
private val NOT_AN_ANSWER = setOf(401, 408, 429)

/** Instant Screens: a refused session, lost access or missing resource immediately retires its copy. */
internal val NetworkError?.refusesStoredCopy: Boolean
    get() = this?.code in setOf(401, 403, 404)

private const val CANT_REACH = "Can't reach Pantopus. Check your connection."

private const val MAY_HAVE_ARRIVED = "We didn't get an answer, so this may have gone through. Check before you send it again."

private fun mayHaveArrived(cause: Throwable): Boolean = generateSequence(cause) { it.cause }.any { it is WriteMayHaveArrivedException }

private const val FORBIDDEN_FALLBACK = "You don't have permission to do that."

private val MACHINE_TOKEN = Regex("[A-Za-z][.][A-Za-z]")

/**
 * The sentence a 403 body gives for the refusal, when it can be shown
 * as-is: the JSON `message` or `error`, four or more words and at most
 * 200 characters, with no machine vocabulary (`STEP_UP_REQUIRED`,
 * `vendors.manage`). Codes and fragments ("blocked", "Access denied",
 * "Not a participant") and non-JSON bodies keep the generic copy.
 * Mirrors iOS `APIError.readableForbiddenMessage`.
 */
internal fun readableForbiddenMessage(body: String?): String? {
    if (body.isNullOrBlank()) return null
    val json = runCatching { org.json.JSONObject(body) }.getOrNull() ?: return null
    return listOf("message", "error")
        .mapNotNull { key -> (json.opt(key) as? String)?.trim() }
        .firstOrNull { text ->
            text.split(Regex("\\s+")).size >= 4 &&
                text.length <= 200 &&
                '_' !in text &&
                !MACHINE_TOKEN.containsMatchIn(text)
        }
}

/** Anything but a plain no: no answer, or a fault of the server's own. What was sent may have gone through all the same. */
val NetworkError.mayHaveArrived: Boolean
    get() = code.let { it == null || it == REQUEST_TIMEOUT || it >= SERVER_FAULT }

private const val REQUEST_TIMEOUT = 408
private const val SERVER_FAULT = 500
