package app.pantopus.android.ui.screens.scheduling.bookings.moveday

import app.pantopus.android.data.api.models.scheduling.AskedNewTimeDto
import app.pantopus.android.data.api.models.scheduling.BookingDto
import app.pantopus.android.data.api.models.scheduling.DayVisitDto
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

internal enum class AskedTone { Waiting, Good, Quiet, Problem }

/**
 * What became of a new time a business asked its customer about, in the business's words. Until a yes, the old time stands.
 * Mirrors iOS `AskedNewTimeWords` and the website.
 */
internal data class AskedNewTimeWords(
    val label: String,
    val line: String,
    val tone: AskedTone,
) {
    companion object {
        /** Null for a state this app doesn't know. */
        fun of(
            asked: AskedNewTimeDto,
            startAt: String,
        ): AskedNewTimeWords? {
            val from = VisitTime.dayTime(asked.from)
            val to = VisitTime.dayTime(asked.to)
            return when (asked.state) {
                "asked" -> AskedNewTimeWords("Waiting", "Asked about $to. No answer yet, so it stays $from.", AskedTone.Waiting)
                "not_told" ->
                    AskedNewTimeWords("Not delivered", "We couldn’t send the question about $to. It stays $from.", AskedTone.Problem)
                "agreed" -> AskedNewTimeWords("Moved", "Said yes to $to. It was $from.", AskedTone.Good)
                "moved" ->
                    AskedNewTimeWords("Moved", "Moved to another time, ${VisitTime.dayTime(startAt)}. It was $from.", AskedTone.Good)
                "kept" -> AskedNewTimeWords("Said no", "Said no to $to. It stays $from.", AskedTone.Quiet)
                "taken" ->
                    AskedNewTimeWords(
                        "Time taken",
                        "Said yes to $to, but that time isn’t free any more. It stays $from.",
                        AskedTone.Problem,
                    )
                "unanswered" -> AskedNewTimeWords("No answer", "Didn’t answer about $to. It stays $from.", AskedTone.Problem)
                "canceled" -> AskedNewTimeWords("Canceled", "This visit was canceled.", AskedTone.Quiet)
                else -> null
            }
        }

        /** The same line in the list of bookings, while the visit is still to come. */
        fun lineFor(booking: BookingDto): String? {
            val asked = booking.asked?.takeIf { it.state != "canceled" } ?: return null
            val startAt = booking.startAt ?: return null
            if (VisitTime.instant(startAt)?.isAfter(Instant.now()) != true) return null
            return of(asked, startAt)?.line
        }
    }
}

/** Who the visit is for. */
internal val DayVisitDto.customer: String get() = name?.trim()?.ifEmpty { null } ?: "Guest"

/** "Gutters · $145" */
internal val DayVisitDto.what: String get() = listOfNotNull(serviceName, priceText).filter { it.isNotBlank() }.joinToString(" · ")

/** A visit's times as a sentence says them, on the phone's clock. */
internal object VisitTime {
    private val DAY = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.US)
    private val TIME = DateTimeFormatter.ofPattern("h:mm a", Locale.US)
    private val DAY_TIME = DateTimeFormatter.ofPattern("EEE, MMM d, h:mm a", Locale.US)

    fun instant(iso: String?): Instant? =
        iso?.let { raw ->
            runCatching { Instant.parse(raw) }.recoverCatching { OffsetDateTime.parse(raw).toInstant() }.getOrNull()
        }

    /** "Mon, Jan 11, 1:00 PM" */
    fun dayTime(iso: String): String = written(iso, DAY_TIME)

    /** "1:00 PM" */
    fun time(iso: String): String = written(iso, TIME)

    /** "Fri, Jan 8" */
    fun day(day: LocalDate): String = day.format(DAY)

    fun dayOf(iso: String?): LocalDate? = instant(iso)?.atZone(ZoneId.systemDefault())?.toLocalDate()

    private fun written(
        iso: String,
        format: DateTimeFormatter,
    ): String = instant(iso)?.atZone(ZoneId.systemDefault())?.format(format) ?: "—"
}
