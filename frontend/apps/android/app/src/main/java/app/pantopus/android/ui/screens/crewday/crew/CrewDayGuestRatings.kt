package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import app.pantopus.android.data.api.models.crewday.CrewDayGuestRatingsDto
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

private const val STARS = 5

/** What guests without an account said of this crew: from three different ones on, in the server's order, which says nothing. */
@Composable
internal fun CrewDayGuestRatings(said: CrewDayGuestRatingsDto) {
    val words = if (said.ratings.isEmpty()) said.emptyText else said.text
    if (words.isNullOrBlank()) return
    CrewDayCard(title = "Ratings from guests", modifier = Modifier.testTag("crewDay.results.guests")) {
        CrewDayQuiet(words)
        said.ratings.forEachIndexed { at, one ->
            if (at > 0) HorizontalDivider(color = PantopusColors.appBorder)
            Column(modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s1).semantics(mergeDescendants = true) {}) {
                val stars = one.stars.coerceIn(0, STARS)
                Text(
                    "★".repeat(stars) + "☆".repeat(STARS - stars),
                    style = PantopusTextStyle.body,
                    color = PantopusColors.appText,
                    modifier = Modifier.semantics { contentDescription = "$stars of $STARS stars" },
                )
                one.comment?.takeIf(String::isNotBlank)?.let {
                    Text("“$it”", style = PantopusTextStyle.small, color = PantopusColors.appTextStrong)
                }
            }
        }
    }
}
