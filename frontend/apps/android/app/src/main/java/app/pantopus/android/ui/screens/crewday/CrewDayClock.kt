package app.pantopus.android.ui.screens.crewday

import android.os.SystemClock
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import app.pantopus.android.data.api.models.crewday.CrewDayExtraDto
import kotlinx.coroutines.delay
import java.time.Duration
import java.time.OffsetDateTime

private const val TICK_MS = 1_000L
private const val SECONDS = 60

/** What is left to answer. The server alone decides when it is over; this only shows it. */
data class CrewDayLeft(
    val seconds: Long,
) {
    val over: Boolean get() = seconds <= 0

    /** Whole minutes until the last one, so a screen reader isn't told every second. */
    val said: String
        get() =
            when {
                over -> "Time is up"
                seconds >= SECONDS -> "${(seconds + SECONDS - 1) / SECONDS} minutes left"
                else -> "Less than a minute left"
            }
}

/**
 * Counts down from the server's own clock as it answered ([CrewDayExtraDto.serverNow]) with the phone's running time, so a
 * phone set to the wrong hour shows the same. [onOver] is called once when it reaches zero.
 */
@Composable
fun rememberCrewDayLeft(
    extra: CrewDayExtraDto,
    onOver: (() -> Unit)? = null,
): CrewDayLeft? {
    val total = extra.left() ?: return null
    val left by produceState(CrewDayLeft(total), extra.id, extra.serverNow) {
        val began = SystemClock.elapsedRealtime()
        while (true) {
            value = CrewDayLeft(total - (SystemClock.elapsedRealtime() - began) / TICK_MS)
            if (value.over) break
            delay(TICK_MS)
        }
        onOver?.invoke()
    }
    return left
}

private fun CrewDayExtraDto.left(): Long? =
    runCatching { Duration.between(OffsetDateTime.parse(serverNow), OffsetDateTime.parse(expiresAt)).seconds.coerceAtLeast(0) }.getOrNull()
