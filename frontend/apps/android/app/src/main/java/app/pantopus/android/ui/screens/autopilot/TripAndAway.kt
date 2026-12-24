@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.screens.autopilot

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareRow
import app.pantopus.android.ui.components.CareRowDivider
import app.pantopus.android.ui.components.CareRows
import app.pantopus.android.ui.components.CareSectionTitle
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.screens.settings.rules.CareRowUi
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage

/** One stop of the trip, under its date. */
data class TripStop(
    val key: String,
    val weekday: String,
    val day: String,
    val title: String,
    val words: String,
)

/**
 * A trip is a plan (07-ui-design-spec.md, section 9). It ends with "Home while you're away": who has the dog, who has the
 * packages, what is off until when, and who has been told.
 */
@Composable
fun TripContent(
    stops: List<TripStop>,
    onStop: (TripStop) -> Unit,
    home: List<CareRowUi>,
    onHome: (CareRowUi) -> Unit,
    /** "We've told only Sam and Priya.": who was told, not who knows. */
    told: String,
) {
    CareCard(Modifier.testTag("trip.stops")) {
        stops.forEachIndexed { index, stop ->
            if (index > 0) CareRowDivider()
            TripStopRow(stop) { onStop(stop) }
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        CareSectionTitle("Home while you're away")
        CareRows(home, Modifier.testTag("trip.home")) { row ->
            CareRow(row.icon, row.tone, row.title, row.words, { onHome(row) }, Modifier.testTag("trip.home.${row.id}"))
        }
        Row(
            modifier = Modifier.padding(horizontal = 2.dp).semantics(mergeDescendants = true) {},
            horizontalArrangement = Arrangement.spacedBy(9.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            PantopusIconImage(PantopusIcon.Lock, null, size = 16.dp, strokeWidth = 2f, tint = PantopusColors.appTextSecondary)
            Text(told, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary)
        }
    }
}

@Composable
private fun TripStopRow(
    stop: TripStop,
    onOpen: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button, onClick = onOpen)
                .heightIn(min = 64.dp)
                .padding(horizontal = 16.dp, vertical = 11.dp)
                .testTag("trip.stop.${stop.key}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (!largestText) {
            Column(modifier = Modifier.width(38.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(stop.weekday, fontSize = 12.sp, lineHeight = 15.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appTextMuted)
                Text(stop.day, fontSize = 20.sp, lineHeight = 24.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
            }
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            if (largestText) {
                Text(
                    "${stop.weekday} ${stop.day}",
                    fontSize = 13.sp,
                    lineHeight = 17.sp,
                    fontWeight = FontWeight.Bold,
                    color = PantopusColors.appTextMuted,
                )
            }
            Text(stop.title, fontSize = 16.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
            Text(stop.words, fontSize = 14.sp, lineHeight = 19.sp, color = PantopusColors.appTextSecondary)
        }
        PantopusIconImage(PantopusIcon.ChevronRight, null, size = 18.dp, tint = PantopusColors.appTextMuted)
    }
}

/**
 * Today while away: the free time first, then one line for home. Offline, [offline] says how old the page is, and nothing
 * here needs the network to be read.
 */
@Composable
fun AwayTodayContent(
    offline: String?,
    now: IdeaUi,
    homeTitle: String,
    homeWords: String,
    onHome: () -> Unit,
    /** "7:02 AM at home", over the sky of the place they are in. */
    timeAtHome: String,
    sky: @Composable () -> Unit,
) {
    val skyWithTime: @Composable () -> Unit = {
        Box {
            sky()
            Text(
                timeAtHome,
                fontSize = 13.sp,
                lineHeight = 17.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appTextInverse,
                modifier =
                    Modifier
                        .align(Alignment.BottomStart)
                        .padding(16.dp)
                        .clip(RoundedCornerShape(16.dp))
                        .background(PantopusColors.appText.copy(alpha = 0.55f))
                        .padding(horizontal = 11.dp, vertical = 5.dp),
            )
        }
    }
    Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        offline?.let { WarningNote(DecisionFact(PantopusIcon.WifiOff, it), Modifier.testTag("away.offline")) }
        if (!largestText) skyWithTime()
        IdeaSection(now, onButton = {}, heading = null)
        CareCard(Modifier.testTag("away.home")) {
            CareRow(PantopusIcon.Home, CareTone.Home, homeTitle, homeWords, onHome, Modifier.padding(vertical = 6.dp))
        }
        if (largestText) skyWithTime()
    }
}
