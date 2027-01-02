package app.pantopus.android.ui.screens.crewday

import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.ui.screens.crewday.visit.missingCardReply

/** One such step: what the tap says ([sent]), how the page shows that this very step [arrived], and what is said then. */
class CrewDayOnce<T : Any>(
    val key: String,
    val sent: Any,
    val notice: (T) -> String?,
    val arrived: (T) -> Boolean,
)

/**
 * The last step that got no answer. The page is read then, and only what it shows of that very step ends it. Else the step may be sent again,
 * after one more look: nothing goes out where the page can't be read.
 */
class CrewDayUnheard<T : Any>(
    private val read: suspend () -> NetworkResult<T>,
) {
    private var open: CrewDayOnce<T>? = null

    fun forget() {
        open = null
    }

    /** What a read of its own found out. */
    fun late(now: T): CrewDayDone? {
        val step = open?.takeIf { it.arrived(now) } ?: return null
        open = null
        return CrewDayDone(step.key, step.notice(now), late = true)
    }

    /** [other]: the one before has arrived, and this tap said something else. It isn't sent. */
    suspend fun send(
        step: CrewDayOnce<T>,
        call: suspend () -> NetworkResult<T>,
        other: () -> Unit,
    ): NetworkResult<T> {
        val before = open?.takeIf { it.key == step.key }
        if (before != null) {
            val now = read()
            if (now !is NetworkResult.Success) return now
            if (before.arrived(now.data)) {
                open = null
                if (before.sent != step.sent) other()
                return now
            }
        }
        return heard(step, call())
    }

    private suspend fun heard(
        step: CrewDayOnce<T>,
        answer: NetworkResult<T>,
    ): NetworkResult<T> {
        open = step.takeIf { (answer as? NetworkResult.Failure)?.error?.missingCardReply == true }
        if (open == null) return answer
        val now = (read() as? NetworkResult.Success)?.takeIf { step.arrived(it.data) } ?: return answer
        open = null
        return now
    }
}
