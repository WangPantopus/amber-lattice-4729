package app.pantopus.android.data.crewday

import app.pantopus.android.data.api.models.crewday.CrewDayDetailDto
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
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

    /** What was read since shows that it got there: the same words, or minutes, are meant anew from now on. */
    fun seen(of: String) {
        open.remove(of)
    }
}

/** A "Running late" that got no answer. [since]: when it was first said. [waiting]: what the page said then of each home that waited. */
data class CrewDayLateUnheard(
    val minutes: Int,
    val date: String,
    val since: Long,
    val waiting: Map<String, CrewDayToldTime> = emptyMap(),
) {
    /**
     * Every home that waited then was told of another time by now, or waits no more; one at least still does. One that only left the route
     * since, as with a card that failed, still waits, and its line there says nothing of the time.
     */
    fun isSeen(day: CrewDayDetailDto): Boolean {
        val now = day.waitingOn(date)
        val off = day.routes.filter { it.date == date }.flatMap { it.offRoute }.filter { it.status in WAITS && it.startedText == null }
        if (off.any { it.id in waiting }) return false
        return waiting.keys.any(now::containsKey) && waiting.all { (home, before) -> now[home]?.isLater(before) ?: true }
    }

    /** Said again by now it goes out with the same number. Later the same minutes would be a new delay. */
    fun isSamePress(now: Long = System.currentTimeMillis()): Boolean = now - since in 0 until LATE_AGAIN_MS
}

/**
 * What a home's line says of when the crew comes, as far as "Running late" changes it. Not its whole state: that its gate is ready, that it
 * wrote, or that its card needs something says nothing of a delay.
 */
data class CrewDayToldTime(
    val hours: String,
    /** "Told 10:15 to 10:45 AM", once the crew is on its way there. */
    val arrival: String?,
    /** The crew's last question about another time that day, and whether the home can still answer it. */
    val question: String?,
    val isAsked: Boolean,
    val isOutOfReach: Boolean,
) {
    /** Where a question was open [before], other hours may be the home's own yes to it, and no word of a new delay. */
    fun isLater(before: CrewDayToldTime): Boolean {
        val asked = question != null && question != before.question
        val missed = isOutOfReach && !before.isOutOfReach
        val told = arrival != null && before.arrival != null && arrival != before.arrival
        return asked || missed || (!before.isAsked && (told || hours != before.hours))
    }
}

private val WAITS = setOf("booked", "on_the_way")

/** What the page says of each home that waits for the crew on [date]. */
fun CrewDayDetailDto.waitingOn(date: String): Map<String, CrewDayToldTime> =
    routes
        .filter { it.date == date }
        .flatMap { it.stops }
        .filter { it.status in WAITS && it.startedText == null && it.stop == null }
        .associate { it.id to it.toldTime() }

private fun CrewDayHomeDto.toldTime(): CrewDayToldTime {
    val asked = asks.firstOrNull { it.kind == "date" && it.by == "crew" }
    return CrewDayToldTime(
        hours = visitText,
        arrival = state.line?.takeIf { status == "on_the_way" && it.startsWith("Told ") },
        question = asked?.id,
        isAsked = asked?.state == "offered",
        isOutOfReach = state.label == "Can't be reached today",
    )
}
