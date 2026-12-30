package app.pantopus.android.ui.screens.crewday.visit

import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.crewday.CrewDayInsteadDto
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle

private const val PICK_DATE = "pick_date"
private const val BESIDE =
    "Take one of these, or pick the crew's new date above. Either one keeps your spot. Hiding a day doesn't answer the crew."

/** Other days this crew has open for the same work at the same total. Nothing moves without the home's own yes. */
@Composable
internal fun OtherDays(
    visit: CrewDayVisitDto,
    busy: String?,
    problem: String?,
    viewModel: CrewDayVisitViewModel,
) {
    // The very day that was read: a page that looks again by itself must not change it under the yes.
    var picked by remember { mutableStateOf<CrewDayInsteadDto?>(null) }
    LaunchedEffect(Unit) { viewModel.done.collect { if (it.key == CrewDayVisitViewModel.MOVE) picked = null } }
    val stands = !visit.visit.off
    if (visit.instead.isNotEmpty()) {
        CrewDayCard(title = "Other days ${visit.day.crew?.name ?: "this crew"} comes", modifier = Modifier.testTag("crewDay.instead")) {
            CrewDayQuiet(
                when {
                    stands -> "Your visit stays as it is unless you move it."
                    visit.actions.any { it.key == PICK_DATE } ->
                        BESIDE
                    else -> "You can take one of these in place of your visit."
                },
            )
            visit.instead.forEachIndexed { at, day ->
                if (at > 0) HorizontalDivider(color = PantopusColors.appBorder)
                CrewDayIconLine(PantopusIcon.CalendarDays, "${day.dateText}, ${day.windowText}")
                day.text?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
                CrewDayButton(
                    "Move to this day",
                    {
                        viewModel.clearProblem()
                        picked = day
                    },
                    Modifier.testTag("crewDay.instead.move.${day.code}"),
                    CrewDayButtonStyle.Secondary,
                    enabled = busy == null,
                )
                CrewDayButton(
                    "Not this one",
                    { viewModel.hideDay(day) },
                    Modifier.testTag("crewDay.instead.no.${day.code}"),
                    CrewDayButtonStyle.Quiet,
                    busy = busy == CrewDayVisitViewModel.HIDE + day.code,
                    enabled = busy == null,
                )
            }
        }
    }
    val day = picked ?: return
    val moving = busy == CrewDayVisitViewModel.MOVE
    // Once it is on its way, closing the sheet wouldn't stop it.
    CrewDaySheet("Move your visit to ${day.dateText}, ${day.windowText}?", { if (!moving) picked = null }, "crewDay.instead.sheet") {
        val said = listOfNotNull(day.text, day.priceText?.let { "$it." }).joinToString(" ")
        Text(said, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong)
        day.cardText?.let { Text(it, style = smallBold, color = PantopusColors.appText) }
        CrewDayProblem(problem)
        CrewDayButton("Yes, move it", { viewModel.moveTo(day) }, Modifier.testTag("crewDay.instead.yes"), busy = moving)
        CrewDayButton(
            if (stands) "Keep my day" else "Not now",
            { picked = null },
            style = CrewDayButtonStyle.Secondary,
            enabled = !moving,
        )
    }
}
