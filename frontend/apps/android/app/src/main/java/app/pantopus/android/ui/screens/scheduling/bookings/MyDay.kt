@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.scheduling.bookings

import androidx.compose.runtime.Immutable
import app.pantopus.android.data.api.models.scheduling.MyDayDto
import app.pantopus.android.data.api.models.scheduling.MyDayVisitDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.scheduling.SchedulingOwner
import app.pantopus.android.data.scheduling.SchedulingRepository
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/*
 * What the two My day pages share: a day as read from the server, how it is read, and its words for dates and times. A
 * read answers for one person, one day and one time zone; anything else isn't shown.
 */

/** One line of the day: a visit, or ([visit] is null) time that is busy for a reason it doesn't say. */
@Immutable
data class MyDayRow(
    val id: String,
    val visit: MyDayVisitDto?,
    val start: Instant,
    val end: Instant,
) {
    val title: String
        get() = if (visit == null) "Busy" else visit.serviceName?.trim()?.takeIf { it.isNotEmpty() } ?: "Visit"
}

/** The day as read, in order of time. */
@Immutable
data class MyDay(
    val date: LocalDate,
    val zone: ZoneId,
    val rows: List<MyDayRow>,
) {
    /** "2 confirmed visits · 1 other busy period". */
    val summary: String
        get() {
            val visits = rows.count { it.visit != null }
            val busy = rows.size - visits
            return "$visits confirmed ${if (visits == 1) "visit" else "visits"} · " +
                "$busy other busy ${if (busy == 1) "period" else "periods"}"
        }

    /** The next visit that starts on this day, after [now]. */
    fun upcoming(now: Instant): MyDayRow? =
        rows.firstOrNull { it.visit != null && it.start > now && it.start.atZone(zone).toLocalDate() == date }

    companion object {
        /** Null when a time can't be read: half a day would look like a free one. */
        fun of(
            dto: MyDayDto,
            date: LocalDate,
            zone: ZoneId,
        ): MyDay? {
            val visits = dto.visits.map { row(it.id, it, it.startAt, it.endAt) }
            val busy = dto.busy.map { row("busy-${it.startAt}", null, it.startAt, it.endAt) }
            val rows = (visits + busy).filterNotNull()
            if (rows.size < visits.size + busy.size) return null
            return MyDay(date, zone, rows.sortedBy { it.start })
        }

        private fun row(
            id: String,
            visit: MyDayVisitDto?,
            startAt: String,
            endAt: String,
        ): MyDayRow? {
            val start = instant(startAt) ?: return null
            val end = instant(endAt) ?: return null
            return MyDayRow(id, visit, start, end)
        }

        private fun instant(value: String): Instant? = runCatching { OffsetDateTime.parse(value).toInstant() }.getOrNull()
    }
}

sealed interface MyDayAnswer {
    data class Day(val day: MyDay) : MyDayAnswer

    /** No seat on the team, or not one that has a day. */
    data object Denied : MyDayAnswer

    /** The server knows no such day or business. */
    data object Missing : MyDayAnswer

    /** No connection, or no answer that can be used. */
    data object Failed : MyDayAnswer
}

/** Reads the day for the person who opened the page, and nobody who signed in since. */
class MyDayReader(
    private val business: SchedulingOwner.Business?,
    private val repo: SchedulingRepository,
    private val auth: AuthRepository,
) {
    private val person = signedIn()

    fun isSamePerson(): Boolean = person != null && signedIn() == person

    private fun signedIn(): String? = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id

    suspend fun read(
        date: LocalDate,
        zone: ZoneId,
        visitId: String? = null,
    ): MyDayAnswer {
        if (business == null || !isSamePerson()) return MyDayAnswer.Denied
        val result = repo.myDay(business, date.toString(), zone.id, visitId)
        if (!isSamePerson()) return MyDayAnswer.Denied
        return when (result) {
            is NetworkResult.Success ->
                result.data
                    .takeIf { it.date == date.toString() && it.timezone == zone.id }
                    ?.let { MyDay.of(it, date, zone) }
                    ?.let(MyDayAnswer::Day) ?: MyDayAnswer.Failed
            is NetworkResult.Failure ->
                when (result.error.code) {
                    NetworkError.Forbidden.code -> MyDayAnswer.Denied
                    NetworkError.NotFound.code -> MyDayAnswer.Missing
                    else -> MyDayAnswer.Failed
                }
        }
    }
}

/** Words for the day's dates and times, in the time zone it was read in. */
internal object MyDayTime {
    private const val MINUTES_PER_HOUR = 60
    private val TIME = DateTimeFormatter.ofPattern("h:mm a", Locale.US)
    private val OTHER_DAY = DateTimeFormatter.ofPattern("EEE h:mm a", Locale.US)
    private val DAY = DateTimeFormatter.ofPattern("EEEE, MMM d", Locale.US)

    /** "10:45 AM", with the weekday when it isn't on [day]. */
    fun clock(
        at: Instant,
        day: LocalDate,
        zone: ZoneId,
    ): String {
        val local = at.atZone(zone)
        return local.format(if (local.toLocalDate() == day) TIME else OTHER_DAY)
    }

    /** "10:45 AM – 11:45 AM". */
    fun range(
        row: MyDayRow,
        day: LocalDate,
        zone: ZoneId,
    ): String = "${clock(row.start, day, zone)} – ${clock(row.end, day, zone)}"

    /** "1 hr 15 min". */
    fun length(row: MyDayRow): String {
        val minutes = Duration.between(row.start, row.end).toMinutes()
        val hours = minutes / MINUTES_PER_HOUR
        val rest = minutes % MINUTES_PER_HOUR
        return when {
            hours == 0L -> "$rest min"
            rest == 0L -> "$hours hr"
            else -> "$hours hr $rest min"
        }
    }

    /** "Tuesday, Jan 5". */
    fun name(day: LocalDate): String = day.format(DAY)

    /** "America/Los Angeles". */
    fun zoneName(zone: ZoneId): String = zone.id.replace('_', ' ')
}
