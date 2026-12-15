@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.locations

import app.pantopus.android.data.api.models.businesses.BusinessHoursDto
import app.pantopus.android.data.api.models.businesses.SetBusinessHoursDayRequest
import java.util.Locale

/** One open time in a day, in minutes from midnight. A close before the open is after midnight. */
data class LocationShift(
    val open: Int,
    val close: Int,
)

/** A day of the week: its open times, or closed. Neither is a day nobody has set yet, which isn't sent. */
data class LocationDay(
    /** 0 is Sunday, as the server counts. */
    val day: Int,
    val closed: Boolean = false,
    val shifts: List<LocationShift> = emptyList(),
    val notes: String? = null,
) {
    val isSet: Boolean get() = closed || shifts.isNotEmpty()
}

/** A location's week as the editor holds it, and the rows the server keeps. */
internal object LocationWeek {
    /** The server's limit: three open times a day. */
    const val SHIFTS_A_DAY = 3
    private const val HOUR = 60
    private const val DAY = 24 * HOUR
    private const val NOON = 12
    private const val NEXT_SHIFT_HOURS = 4
    private val NINE_TO_FIVE = LocationShift(9 * HOUR, 17 * HOUR)
    private val NAMES = listOf("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday")

    /** Monday first, as owners think of a week. */
    private val ORDER = listOf(1, 2, 3, 4, 5, 6, 0)

    val empty: List<LocationDay> = ORDER.map { LocationDay(it) }

    fun name(day: Int): String = NAMES[day.coerceIn(0, NAMES.lastIndex)]

    fun of(rows: List<BusinessHoursDto>): List<LocationDay> =
        ORDER.map { day ->
            val mine = rows.filter { it.dayOfWeek == day }
            val shifts =
                mine
                    .filter { it.isClosed != true }
                    .mapNotNull { row ->
                        val open = minutes(row.openTime) ?: return@mapNotNull null
                        val close = minutes(row.closeTime) ?: return@mapNotNull null
                        LocationShift(open, close)
                    }.sortedBy { it.open }
            LocationDay(
                day = day,
                closed = shifts.isEmpty() && mine.any { it.isClosed == true },
                shifts = shifts,
                notes = mine.firstNotNullOfOrNull { it.notes?.takeIf(String::isNotBlank) },
            )
        }

    /** The whole week, which replaces what is saved. */
    fun rows(week: List<LocationDay>): List<SetBusinessHoursDayRequest> =
        week.flatMap { day ->
            when {
                day.shifts.isNotEmpty() ->
                    day.shifts.map { SetBusinessHoursDayRequest(day.day, api(it.open), api(it.close), isClosed = false, notes = day.notes) }
                day.closed -> listOf(SetBusinessHoursDayRequest(day.day, isClosed = true, notes = day.notes))
                else -> emptyList()
            }
        }

    /** The next open time to add to a day: 9 to 5 for its first, else a few hours after its last one. */
    fun nextShift(day: LocationDay): LocationShift {
        val last = day.shifts.maxByOrNull { it.close } ?: return NINE_TO_FIVE
        val open = (last.close + HOUR).coerceAtMost(DAY - 2 * HOUR)
        return LocationShift(open, (open + NEXT_SHIFT_HOURS * HOUR).coerceAtMost(DAY - 1))
    }

    /** "9 AM", "5:30 PM"; midnight at the end of a day is "Midnight". */
    fun label(minutes: Int): String {
        if (minutes >= DAY) return "Midnight"
        val hour = minutes / HOUR
        val minute = minutes % HOUR
        val suffix = if (hour < NOON) "AM" else "PM"
        val shown = if (hour % NOON == 0) NOON else hour % NOON
        return if (minute == 0) "$shown $suffix" else String.format(Locale.US, "%d:%02d %s", shown, minute, suffix)
    }

    fun minutes(time: String?): Int? {
        val parts = time?.split(":") ?: return null
        val hour = parts.getOrNull(0)?.toIntOrNull() ?: return null
        val minute = parts.getOrNull(1)?.toIntOrNull() ?: return null
        return hour * HOUR + minute
    }

    fun api(minutes: Int): String = String.format(Locale.US, "%02d:%02d", minutes / HOUR, minutes % HOUR)
}
