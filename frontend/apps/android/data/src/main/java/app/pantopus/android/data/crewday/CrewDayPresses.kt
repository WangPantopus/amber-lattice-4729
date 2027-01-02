package app.pantopus.android.data.crewday

import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

private const val REQUEST_TIMEOUT = 408
private const val RATE_LIMITED = 429
private const val SERVER_FAULT = 500
private const val NANOS_IN_MS = 1_000_000L

/** A 409 with this code: something else was written in between. The page reads again, and the same press may go out once more. */
private const val CHANGED = "CHANGED"

/** So long after a press without an answer, the same words are meant to go out once more. */
private const val GIVEN_UP_MS = 30 * 60 * 1000L

/** Nobody can say from this whether the server did it. */
internal val NetworkError.isSilent: Boolean
    get() = code.let { it == null || it >= SERVER_FAULT || it == REQUEST_TIMEOUT || it == RATE_LIMITED }

/**
 * One press, one message to the homes. Its number goes with the request and stays while no answer came, so that pressing again, also minutes
 * later or from a page opened anew, says the same once. An answer ends it, and so do other words, minutes, another date or half an hour. In memory only.
 */
internal class CrewDayPresses {
    /** [said]: what went out, only as a fingerprint. */
    private data class Press(
        val said: UUID,
        val id: String,
        val at: Long = System.nanoTime() / NANOS_IN_MS,
    ) {
        val stands: Boolean get() = System.nanoTime() / NANOS_IN_MS - at < GIVEN_UP_MS
    }

    private val open = ConcurrentHashMap<String, Press>()

    suspend fun <T> once(
        /** Which button, of which day. */
        of: String,
        said: String,
        call: suspend (clientRequestId: String) -> NetworkResult<T>,
    ): NetworkResult<T> {
        val print = UUID.nameUUIDFromBytes(said.toByteArray())
        val press = open[of]?.takeIf { it.said == print && it.stands } ?: Press(print, UUID.randomUUID().toString())
        open[of] = press
        val answer = call(press.id)
        val error = (answer as? NetworkResult.Failure)?.error
        val stays = error != null && (error.isSilent || error.crewDayCode == CHANGED)
        if (!stays) open.remove(of, press)
        return answer
    }
}
