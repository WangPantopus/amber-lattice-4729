package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import app.pantopus.android.data.api.models.crewday.CrewDayResultDto
import app.pantopus.android.data.api.models.crewday.CrewDaySeasonsDto
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.semibold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

/** What the day's number doesn't show by itself: tries that came to nothing, the way between homes, money given back, and which fee held. */
@Composable
internal fun Beyond(day: CrewDayResultDto) {
    val lines = listOfNotNull(day.tries?.text, day.between?.text) + day.given.map { it.text }
    if (lines.isEmpty() && day.fees.isEmpty()) return
    CrewDayCard(title = "Behind the number", modifier = Modifier.testTag("crewDay.results.beyond")) {
        lines.forEach { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
        CrewDayRows(day.fees.map { CrewDayRowText(it.text, homes(it.homes)) })
    }
}

/** The day beside one home of it and beside staying home, or how to get there; then what nobody said or measured. */
@Composable
internal fun Compared(day: CrewDayResultDto) {
    val compare = day.compare.orEmpty()
    if (compare.isEmpty() && day.compareText == null && day.assumed.isEmpty()) return
    CrewDayCard(title = "Was it worth it?", modifier = Modifier.testTag("crewDay.results.compare")) {
        compare.forEach { one ->
            Column(modifier = Modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                Text(one.text, style = PantopusTextStyle.body, color = PantopusColors.appText)
                one.perHourCents?.let { CrewDayQuiet("${exactDollars(it)} for each hour") }
            }
        }
        day.compareText?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
        day.assumed.forEach { CrewDayQuiet(it) }
    }
}

/** Finished days by season; absent with an older server. */
@Composable
internal fun Seasons(seasons: CrewDaySeasonsDto?) {
    if (seasons == null) return
    CrewDayCard(title = "By season", modifier = Modifier.testTag("crewDay.results.seasons")) {
        seasons.seasons.forEach { season ->
            Column(modifier = Modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                CrewDayRows(listOf(CrewDayRowText(season.label, exactDollars(season.resultCents), strong = true)))
                CrewDayQuiet(season.text)
            }
        }
        if (seasons.seasons.isEmpty()) {
            seasons.emptyText?.let { Text(it, style = semibold, color = PantopusColors.appText) }
        } else {
            CrewDayQuiet(seasons.text)
        }
    }
}
