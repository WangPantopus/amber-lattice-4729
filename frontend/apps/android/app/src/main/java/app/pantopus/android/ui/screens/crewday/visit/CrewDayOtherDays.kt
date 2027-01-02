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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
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
    viewModel: CrewDayVisitViewModel,
    modifier: Modifier = Modifier,
) {
    val note by viewModel.payNote.collectAsStateWithLifecycle()
    val hiding by viewModel.hiding.collectAsStateWithLifecycle()
    val putAway by viewModel.putAway.collectAsStateWithLifecycle()
    // The very day that was read: a page that looks again by itself must not change it under the yes.
    var picked by remember { mutableStateOf<CrewDayInsteadDto?>(null) }
    LaunchedEffect(Unit) { viewModel.done.collect { if (it.key == CrewDayVisitViewModel.MOVE) picked = null } }
    val stands = !visit.visit.off
    val days = visit.otherDays.filter { it.code != hiding?.code && it.code !in putAway }
    if (days.isNotEmpty() || hiding != null) {
        CrewDayCard(title = "Other days ${visit.day.crew?.name ?: "this crew"} comes", modifier = modifier.testTag("crewDay.instead")) {
            if (days.isNotEmpty()) {
                CrewDayQuiet(
                    when {
                        stands -> "Your visit stays as it is unless you move it."
                        visit.actions.any { it.key == PICK_DATE } -> BESIDE
                        else -> "You can take one of these in place of your visit."
                    },
                )
            }
            days.forEachIndexed { at, day ->
                if (at > 0) HorizontalDivider(color = PantopusColors.appBorder)
                OneDay(day, busy == null && note == null, { viewModel.hideDay(day) }) { picked = day }
            }
            hiding?.let {
                CrewDayQuiet("We don't show ${it.dateText} any more.")
                CrewDayButton("Undo", viewModel::keepShowing, Modifier.testTag("crewDay.instead.undo"), CrewDayButtonStyle.Quiet)
            }
        }
    }
    picked?.let { MoveQuestion(it, stands, it in visit.otherDays, busy == CrewDayVisitViewModel.MOVE, viewModel) { picked = null } }
}

@Composable
private fun OneDay(
    day: CrewDayInsteadDto,
    enabled: Boolean,
    onHide: () -> Unit,
    onMove: () -> Unit,
) {
    CrewDayIconLine(PantopusIcon.CalendarDays, "${day.dateText}, ${day.windowText}")
    day.text?.let { Text(it, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong) }
    CrewDayButton(
        "Move to this day",
        onMove,
        Modifier.testTag("crewDay.instead.move.${day.code}"),
        CrewDayButtonStyle.Secondary,
        enabled = enabled,
    )
    CrewDayButton(
        "Not this one",
        onHide,
        Modifier.testTag("crewDay.instead.no.${day.code}"),
        CrewDayButtonStyle.Quiet,
        enabled = enabled,
    )
}

/** For exactly the day, the hours, the total and the words about the card that stood there when it was opened. */
@Composable
private fun MoveQuestion(
    day: CrewDayInsteadDto,
    stands: Boolean,
    /** It still is there, word for word. */
    same: Boolean,
    moving: Boolean,
    viewModel: CrewDayVisitViewModel,
    onClose: () -> Unit,
) {
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    val old by viewModel.termsOld.collectAsStateWithLifecycle()
    val note by viewModel.payNote.collectAsStateWithLifecycle()
    val checking by viewModel.checking.collectAsStateWithLifecycle()
    // Once the yes is on its way, closing the sheet wouldn't stop it.
    CrewDaySheet("Move your visit to ${day.dateText}, ${day.windowText}?", { if (!moving) onClose() }, "crewDay.instead.sheet") {
        val terms = listOfNotNull(day.text, day.priceText?.let { "$it." }).joinToString(" ")
        Text(terms, style = PantopusTextStyle.small, color = PantopusColors.appTextStrong)
        day.cardText?.let { Text(it, style = smallBold, color = PantopusColors.appText) }
        CrewDayProblem(problem)
        when {
            old || note != null -> TermsAgain(checking, viewModel::checkAgain)
            // What was read isn't there any more in these words: no yes to it.
            !same && !moving -> CrewDayQuiet("This day just changed. Close this and look at it again.")
            else -> CrewDayButton("Yes, move it", { viewModel.moveTo(day) }, Modifier.testTag("crewDay.instead.yes"), busy = moving)
        }
        CrewDayButton(if (stands) "Keep my day" else "Not now", onClose, style = CrewDayButtonStyle.Secondary, enabled = !moving)
    }
}
