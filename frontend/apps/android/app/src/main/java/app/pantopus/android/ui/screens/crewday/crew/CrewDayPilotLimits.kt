package app.pantopus.android.ui.screens.crewday.crew

import app.pantopus.android.data.api.models.crewday.CrewDayPilotDayDto
import app.pantopus.android.data.api.models.crewday.CrewDayPilotDto

// Which days and hours the first paid days run is the server's to say, for each date by itself: nothing here compares a weekday
// or an hour, and nothing here refuses. A draft may say anything; the server looks when it opens.

/** The first paid days' limits for the form, or null: a crew that doesn't take part only drafts, and is told nothing of days and hours. */
internal val CrewDayEditorUi.limits: CrewDayPilotDto? get() = list.pilot?.takeIf { it.on && it.takesPart }

/** One line for the form. */
internal fun CrewDayPilotDto.line(): String = "For now, Crew Days run $daysText, $hoursText, up to $maxRadiusM meters from the street."

internal val CrewDayEditorUi.otherService: String?
    get() =
        limits?.let { pilot ->
            "This kind of work isn't part of the first paid days.".takeIf { pilot.services.isNotEmpty() && form.service !in pilot.services }
        }

/** What the server says about one date somebody picked. */
data class CrewDayPickedDay(
    val date: String,
    val says: CrewDayPilotDayDto,
) {
    val hours: Pair<String, String>? get() = says.from?.let { from -> says.to?.let { from to it } }
}

/** What it says while [date] is still the one that is picked. */
internal fun CrewDayPickedDay?.about(date: String): CrewDayPilotDayDto? = this?.takeIf { it.date == date }?.says

/** The hours of [date] by the list that came with the form, to start with when nobody could be asked about the date itself. */
internal fun CrewDayPilotDto.usual(date: String): CrewDayPilotDayDto? =
    hours.firstOrNull { (it.first == null || it.first!! <= date) && (it.last == null || date <= it.last!!) }
        ?.let { CrewDayPilotDayDto(ok = true, from = it.from, to = it.to, hoursText = it.text) }
