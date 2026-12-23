package app.pantopus.android.data.api.models.moments

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * "Pulse, reinvented" (CONTRACT 7j): a loop on a video Moment, for a reader whose switch is on: the span the new viewer
 * plays over and over, muted, fitted by the server to the stored file. Everyone else gets today's video Moment, played
 * once. Shorter than half a second is no loop (the server sends null then; [span] says so too).
 */
@JsonClass(generateAdapter = true)
data class MomentLoopDto(
    @Json(name = "from_ms") val fromMs: Long? = null,
    @Json(name = "to_ms") val toMs: Long? = null,
    val bounce: Boolean? = null,
) {
    /** The span to repeat in ms, or null when what is left is too short to be a loop. */
    val span: LongRange?
        get() {
            val from = (fromMs ?: 0L).coerceAtLeast(0L)
            val to = toMs ?: (from + LONGEST_MS)
            return (from until to).takeIf { to - from >= SHORTEST_MS }
        }

    companion object {
        /** A loop is half a second to six seconds (CONTRACT 7j). */
        const val SHORTEST_MS = 500L
        const val LONGEST_MS = 6_000L
    }
}

/**
 * `loop` on `POST /api/moments` from a phone (CONTRACT 7j): the whole file is the loop (made on the phone), [bounce] says
 * it plays back too. Sent only from the Studio while the switch is on.
 */
@JsonClass(generateAdapter = true)
data class MomentLoopBody(
    val bounce: Boolean,
)
