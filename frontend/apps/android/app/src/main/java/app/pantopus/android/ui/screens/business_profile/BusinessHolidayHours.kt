@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.business_profile

import app.pantopus.android.data.api.models.businesses.BusinessHoursDto
import app.pantopus.android.data.api.models.businesses.BusinessSpecialHoursDto
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/** One coming day whose hours aren't the week's: "Fri, Dec 25 · Christmas Day" and "Closed". */
data class BusinessHolidayRow(
    val id: String,
    val dayLabel: String,
    val timeLabel: String,
    val isClosed: Boolean,
    val isToday: Boolean = false,
)

/** Holiday hours (`BusinessSpecialHours`) for the profile: the rows it lists, and what they do to "Open now". */
internal object BusinessHolidayHours {
    private val DAY = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.US)
    private val DATE = DateTimeFormatter.ofPattern("MMM d", Locale.US)

    /** Today and the five days after it: each falls on its own weekday, and none is yesterday's, whose night may still be open. */
    private const val DAYS_AHEAD = 5L

    /** The location's own days from [today] on, soonest first. Without a location, every one of them. */
    fun upcoming(
        rows: List<BusinessSpecialHoursDto>,
        locationId: String?,
        today: LocalDate,
    ): List<Pair<LocalDate, BusinessSpecialHoursDto>> =
        rows
            .filter { locationId == null || it.locationId == null || it.locationId == locationId }
            .mapNotNull { row -> dateOf(row)?.takeIf { !it.isBefore(today) }?.let { it to row } }
            .sortedBy { it.first }

    /** Days in a row that read the same are one row: "Dec 24 to Jan 1 · Winter break". */
    fun rows(
        upcoming: List<Pair<LocalDate, BusinessSpecialHoursDto>>,
        today: LocalDate,
        formatTime: (String) -> String,
    ): List<BusinessHolidayRow> {
        val runs = mutableListOf<MutableList<Pair<LocalDate, BusinessSpecialHoursDto>>>()
        for (day in upcoming) {
            val last = runs.lastOrNull()?.last()
            val follows = last != null && day.first == last.first.plusDays(1) && readsAs(day.second, last.second)
            if (follows) runs.last() += day else runs += mutableListOf(day)
        }
        return runs.map { run ->
            val (first, row) = run.first()
            val last = run.last().first
            val days = if (run.size == 1) DAY.format(first) else "${DATE.format(first)} to ${DATE.format(last)}"
            BusinessHolidayRow(
                id = row.id ?: row.date,
                dayLabel = listOfNotNull(days, row.label?.takeIf { it.isNotBlank() }).joinToString(" · "),
                timeLabel = timeOf(row, formatTime),
                isClosed = row.isClosed == true,
                isToday = !today.isBefore(first) && !today.isAfter(last),
            )
        }
    }

    private fun readsAs(
        one: BusinessSpecialHoursDto,
        other: BusinessSpecialHoursDto,
    ): Boolean =
        one.label.orEmpty() == other.label.orEmpty() && (one.isClosed == true) == (other.isClosed == true) &&
            one.openTime == other.openTime && one.closeTime == other.closeTime

    private fun timeOf(
        row: BusinessSpecialHoursDto,
        formatTime: (String) -> String,
    ): String {
        val open = row.openTime
        val close = row.closeTime
        return when {
            row.isClosed == true -> "Closed"
            open != null && close != null -> "${formatTime(open)} – ${formatTime(close)}"
            // Only the day's name: the week's hours stand.
            else -> "Usual hours"
        }
    }

    /** The week's rows with the coming days' own hours in place of their weekday's, so a closed holiday never reads "Open now". */
    fun inWeek(
        week: List<BusinessHoursDto>,
        upcoming: List<Pair<LocalDate, BusinessSpecialHoursDto>>,
        today: LocalDate,
    ): List<BusinessHoursDto> {
        val soon = upcoming.filter { (date, row) -> !date.isAfter(today.plusDays(DAYS_AHEAD)) && row.changesHours }
        if (soon.isEmpty() || week.isEmpty()) return week
        val days = soon.map { (date, _) -> date.dayOfWeek.value % DAYS_IN_WEEK }.toSet()
        return week.filterNot { it.dayOfWeek in days } +
            soon.map { (date, row) ->
                BusinessHoursDto(
                    id = row.id,
                    locationId = row.locationId,
                    dayOfWeek = date.dayOfWeek.value % DAYS_IN_WEEK,
                    openTime = row.openTime,
                    closeTime = row.closeTime,
                    isClosed = row.isClosed,
                )
            }
    }

    /** Closed, or hours of its own; a day with neither is only named. */
    private val BusinessSpecialHoursDto.changesHours: Boolean
        get() = isClosed == true || (openTime != null && closeTime != null)

    /**
     * Open or closed as the server says (`is_open_now`, holidays counted), where it says. What was worked out here keeps
     * its words ("Closes 6 PM") while the two agree.
     */
    fun asServerSays(
        status: BusinessOpenState?,
        openNow: Boolean?,
    ): BusinessOpenState? =
        when {
            status == null || openNow == null || status.isOpen == openNow -> status
            openNow -> BusinessOpenState(true, "Open now", "See the hours below", "Open now")
            else -> BusinessOpenState(false, "Closed now", "See the hours below", "Closed")
        }

    private const val DAYS_IN_WEEK = 7

    private fun dateOf(row: BusinessSpecialHoursDto): LocalDate? = runCatching { LocalDate.parse(row.date.take(ISO_DATE)) }.getOrNull()

    private const val ISO_DATE = 10
}
