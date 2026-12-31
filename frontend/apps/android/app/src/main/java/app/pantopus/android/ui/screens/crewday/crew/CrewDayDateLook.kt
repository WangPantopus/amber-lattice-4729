package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.crewday.CrewDayDaylightDto
import app.pantopus.android.data.api.models.crewday.CrewDayTeamFreeDto
import app.pantopus.android.data.crewday.CrewDayForm
import app.pantopus.android.ui.screens.crewday.CrewDayCaution
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.theme.PantopusIcon

/** One date and its hours, as they were asked about. */
data class CrewDayAsked(
    val date: String,
    val start: String,
    val end: String,
    /** The team and its things the answer is for. */
    val team: String = "",
)

/** What the server said about them. It is shown only while the form still says them. */
data class CrewDayDateLook(
    val asked: CrewDayAsked,
    val daylight: CrewDayDaylightDto?,
    val team: CrewDayTeamFreeDto?,
)

/** The visit's date and hours, or the rain date's; null while one of them is missing. */
internal fun CrewDayForm.asked(rain: Boolean): CrewDayAsked? {
    val date = if (rain) rainDate else serviceDate
    val start = if (rain) rainStart.ifEmpty { windowStart } else windowStart
    val end = if (rain) rainEnd.ifEmpty { windowEnd } else windowEnd
    return if (date.isEmpty() || start.isEmpty() || end.isEmpty()) null else CrewDayAsked(date, start, end)
}

/** Daylight and the team, under the hours they are about. It only tells: nothing is held or refused. */
@Composable
internal fun CrewDayDateLookLines(
    look: CrewDayDateLook?,
    asked: CrewDayAsked?,
    tag: String,
) {
    val said = look?.takeIf { it.asked == asked } ?: return
    said.daylight?.let {
        val at = Modifier.testTag("$tag.daylight")
        if (it.fits == false) CrewDayCaution(it.text, at, PantopusIcon.Sun) else CrewDayQuiet(it.text, at)
    }
    said.team?.let {
        val at = Modifier.testTag("$tag.team")
        if (it.free) CrewDayQuiet(it.text, at) else CrewDayCaution(it.text, at, PantopusIcon.Users)
    }
}
