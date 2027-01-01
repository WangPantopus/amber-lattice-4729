@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.screens.place.today

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareRow
import app.pantopus.android.ui.components.CareRowDivider
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.screens.autopilot.ideas.FirstVisitToday
import app.pantopus.android.ui.screens.autopilot.ideas.IdeaRoutes
import app.pantopus.android.ui.screens.autopilot.ideas.IdeasViewModel
import app.pantopus.android.ui.theme.PantopusIcon

/** "Finding things" on Today, while both switches are on: the four choices' answer, and Around you's card. */
class TodayIdeas(
    val today: IdeasViewModel,
    val around: IdeasViewModel,
    val routes: IdeaRoutes,
)

/** Null while either switch is off: then nothing is asked and Today is what it was. */
@Composable
fun rememberTodayIdeas(simpler: SimplerTodayRoutes?): TodayIdeas? {
    if (simpler == null) return null
    val today: IdeasViewModel = hiltViewModel(key = "today.ideas")
    val around: IdeasViewModel = hiltViewModel(key = "around.ideas")
    val on by today.on.collectAsStateWithLifecycle()
    LaunchedEffect(on) {
        if (!on) {
            today.close()
            around.close()
        }
    }
    val ideas = remember(today, around, simpler.ideas) { TodayIdeas(today, around, simpler.ideas) }
    return ideas.takeIf { on }
}

/**
 * Today for someone with no address: what waits for them if anything does, the question with its four answers, and the
 * two ways to a Today of their own that the start card had.
 */
@Composable
fun FirstVisitPage(
    simplerToday: SimplerToday,
    ideas: TodayIdeas,
    locating: Boolean,
    refused: Boolean,
    onUseLocation: () -> Unit,
    onTypeAddress: () -> Unit,
    /** "Sell something" and "Find help", under "Or say it in your own words". */
    starts: @Composable () -> Unit = {},
) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 32.dp).testTag("firstVisit.page"),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        // Before the question only what can't wait; a letter comes after it.
        if (simplerToday.cantWait) simplerToday.Card(Modifier, onlyWaiting = true)
        FirstVisitToday(ideas.today, ideas.routes, underAsk = starts)
        if (!simplerToday.cantWait) simplerToday.Card(Modifier, onlyWaiting = true)
        CareCard {
            CareRow(
                PantopusIcon.Sun,
                CareTone.Amber,
                "Today starts where you are",
                when {
                    locating -> "Finding your city…"
                    refused -> "We can't see where you are. You can type your address instead."
                    else -> "See the sun, weather and air for your city now."
                },
                if (locating) null else onUseLocation,
                Modifier.testTag("today.areaStart.useLocation"),
            )
            CareRowDivider()
            CareRow(
                PantopusIcon.Home,
                CareTone.Home,
                "Add your address",
                "Pickup day, tax deadlines and alerts for your street.",
                onTypeAddress,
                Modifier.testTag("today.areaStart.typeAddress"),
            )
        }
    }
}
