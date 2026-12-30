package app.pantopus.android.ui.screens.crewday.crew

import app.pantopus.android.data.api.models.crewday.CrewDayPilotDto
import app.pantopus.android.data.crewday.CrewDayForm
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.format.TextStyle
import java.util.Locale

/** The first paid days' limits for the form, or null: a crew that doesn't take part only drafts, and is told nothing of days and hours. */
internal val CrewDayEditorUi.limits: CrewDayPilotDto? get() = list.pilot?.takeIf { it.on && it.takesPart }

internal val CrewDayEditorUi.outside: CrewDayOutside? get() = limits?.let { CrewDayOutside(it, form) }

/** One line for the form. */
internal fun CrewDayPilotDto.line(): String = "For now, Crew Days run $daysText, $hoursText, up to $maxRadiusM meters from the street."

/** What a day doesn't keep to, in words. A draft may; the server has the last word when it opens. */
internal class CrewDayOutside(
    pilot: CrewDayPilotDto,
    form: CrewDayForm,
) {
    private val hours = "Keep it inside ${pilot.hoursText}."

    val service =
        "This kind of work isn't part of the first paid days.".takeIf {
            pilot.services.isNotEmpty() && form.service !in pilot.services
        }

    val date = "Pick a day from ${pilot.daysText}.".takeUnless { fits(pilot.days, form.serviceDate) }

    val window = hours.takeUnless { pilot.holds(form.windowStart, form.windowEnd) }

    val rainDate = "Pick a day from ${span(pilot.rainDays)}.".takeUnless { fits(pilot.rainDays, form.rainDate) }

    val rainWindow =
        hours.takeUnless {
            form.rainDate.isEmpty() || pilot.holds(form.rainStart.ifEmpty { form.windowStart }, form.rainEnd.ifEmpty { form.windowEnd })
        }

    private fun fits(
        days: List<Int>,
        date: String,
    ): Boolean {
        val on = runCatching { LocalDate.parse(date) }.getOrNull() ?: return true
        return days.isEmpty() || on.dayOfWeek.value in days
    }

    private fun span(days: List<Int>): String {
        val ends = listOfNotNull(days.minOrNull(), days.maxOrNull())
        return ends.distinct().joinToString(" to ", transform = ::name)
    }

    private fun name(day: Int): String = DayOfWeek.of(day).getDisplayName(TextStyle.FULL, Locale.US)
}

/** Hours as "08:00", which also compare as text. */
internal fun CrewDayPilotDto.holds(
    start: String,
    end: String,
): Boolean = (from.isEmpty() || start.take(HOUR) >= from) && (to.isEmpty() || end.take(HOUR) <= to)

private const val HOUR = 5
