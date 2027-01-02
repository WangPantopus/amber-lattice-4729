package app.pantopus.android.data.crewday

import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

private const val REQUEST_TIMEOUT = 408
private const val RATE_LIMITED = 429
private const val SERVER_FAULT = 500

/** A 409 with this code: something else was written in between. The page reads again, and the same press may go out once more. */
internal const val CHANGED = "CHANGED"

/** So long after the last press without an answer, the same words of a message are meant to go out once more. */
internal const val WORDS_AGAIN_MS = 30 * 60 * 1000L

/** So long after its first press "Running late" is the same delay; later, the same minutes are a new one. */
internal const val LATE_AGAIN_MS = 15 * 60 * 1000L

/** Nobody can say from this whether the server did it. */
val NetworkError.isSilent: Boolean
    get() = code.let { it == null || it >= SERVER_FAULT || it == REQUEST_TIMEOUT || it == RATE_LIMITED }

/**
 * One press, one message to the homes. Its number goes with the request and stays while no answer came, so that pressing again, also minutes
 * later or from a page opened anew, says the same once. An answer ends it, and so do other words, minutes or another date. In memory only.
 */
internal class CrewDayPresses {
    /** [said]: what went out, only as a fingerprint. */
    private data class Press(
        val said: UUID,
        val id: String,
        /** When it was last sent, by the clock: a phone that sleeps counts too. */
        val at: Long,
        /** When it was first sent. */
        val began: Long,
    )

    private val open = ConcurrentHashMap<String, Press>()

    suspend fun <T> once(
        /** Which button, of which day. */
        of: String,
        said: String,
        /** So long it stays without an answer; null for as long as none comes. */
        lasts: Long? = null,
        /** [lasts] counts from the first press, so that pressing again doesn't make it longer. */
        fromFirst: Boolean = false,
        call: suspend (clientRequestId: String) -> NetworkResult<T>,
    ): NetworkResult<T> {
        val print = UUID.nameUUIDFromBytes(said.toByteArray())
        val now = System.currentTimeMillis()
        val before = open[of]?.takeIf { it.said == print && (lasts == null || now - (if (fromFirst) it.began else it.at) in 0 until lasts) }
        val press = Press(print, before?.id ?: UUID.randomUUID().toString(), now, before?.began ?: now)
        open[of] = press
        val answer = call(press.id)
        val error = (answer as? NetworkResult.Failure)?.error
        val stays = error != null && (error.isSilent || error.crewDayCode == CHANGED)
        if (!stays) open.remove(of, press)
        return answer
    }
}

/** A "Running late" that got no answer. [since]: when it was first said. */
data class CrewDayLateUnheard(
    val minutes: Int,
    val date: String,
    val since: Long,
) {
    /** Said again by now it goes out with the same number. Later the same minutes would be a new delay. */
    fun isSamePress(now: Long = System.currentTimeMillis()): Boolean = now - since in 0 until LATE_AGAIN_MS
}
