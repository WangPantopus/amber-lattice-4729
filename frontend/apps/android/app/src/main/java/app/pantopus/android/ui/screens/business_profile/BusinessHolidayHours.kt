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

    fun rows(
        upcoming: List<Pair<LocalDate, BusinessSpecialHoursDto>>,
        today: LocalDate,
        formatTime: (String) -> String,
    ): List<BusinessHolidayRow> =
        upcoming.map { (date, row) ->
            val open = row.openTime
            val close = row.closeTime
            BusinessHolidayRow(
                id = row.id ?: row.date,
                dayLabel = listOfNotNull(DAY.format(date), row.label?.takeIf { it.isNotBlank() }).joinToString(" · "),
                timeLabel =
                    when {
                        row.isClosed == true -> "Closed"
                        open != null && close != null -> "${formatTime(open)} – ${formatTime(close)}"
                        else -> "Hours vary"
                    },
                isClosed = row.isClosed == true,
                isToday = date == today,
            )
        }

    /** The week's rows with the coming days' own hours in place of their weekday's, so a closed holiday never reads "Open now". */
    fun inWeek(
        week: List<BusinessHoursDto>,
        upcoming: List<Pair<LocalDate, BusinessSpecialHoursDto>>,
        today: LocalDate,
    ): List<BusinessHoursDto> {
        val soon = upcoming.filter { (date, _) -> !date.isAfter(today.plusDays(DAYS_AHEAD)) }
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

    private const val DAYS_IN_WEEK = 7

    private fun dateOf(row: BusinessSpecialHoursDto): LocalDate? = runCatching { LocalDate.parse(row.date.take(ISO_DATE)) }.getOrNull()

    private const val ISO_DATE = 10
}
