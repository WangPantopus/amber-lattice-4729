package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import app.pantopus.android.data.api.models.crewday.CrewDayDetailDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors

private val RUNS = setOf("open", "in_progress")
private const val MOST_DIGITS = 3

/**
 * Whether homes may join on the day itself, and the minutes the crew keeps for itself after each. Off until the crew turns it
 * on, and only for this date; [CrewDayDetailDto.walkUps] says why it can't be turned on yet.
 */
@Composable
internal fun WalkUps(
    day: CrewDayDetailDto,
    busy: String?,
    problem: String?,
    onSave: (on: Boolean, spare: Int) -> Unit,
) {
    val now = day.walkUps?.takeIf { day.canEdit && day.status in RUNS } ?: return
    // Off, and nothing the crew could do about it: a day that can't take place.
    if (!now.on && !now.canChange && now.why == null) return
    // A refusal is said here too: the page's own place for it is far above.
    var tried by rememberSaveable { mutableStateOf(false) }
    val save = { on: Boolean, spare: Int ->
        tried = true
        onSave(on, spare)
    }
    CrewDayCard(title = now.title, modifier = Modifier.testTag("crewDay.walkUps")) {
        CrewDayChoice(
            now.on,
            { save(!now.on, now.spareMinutes) },
            "Let homes join on the day",
            Modifier.testTag("crewDay.walkUps.switch"),
            detail = now.text,
            multiple = true,
            enabled = now.canChange && busy == null,
        )
        now.why?.let { why ->
            val where = if (day.minutesPerHome == null) " It's under Edit." else ""
            Text(why + where, style = smallBold, color = PantopusColors.appText)
        }
        if (now.on && now.why == null) {
            var typed by rememberSaveable(now.spareMinutes) { mutableStateOf(now.spareMinutes.toString()) }
            val minutes = typed.trim().toIntOrNull()
            CrewDayField(
                "Minutes to keep spare",
                typed,
                { typed = it },
                hint = "Added to the ${day.minutesPerHome ?: 0} minutes a home takes, before one more can join.",
                max = MOST_DIGITS,
                testTag = "crewDay.walkUps.spare",
                keyboard = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
            )
            if (minutes != now.spareMinutes) {
                CrewDayButton(
                    "Save",
                    { minutes?.let { save(true, it) } },
                    Modifier.testTag("crewDay.walkUps.save"),
                    CrewDayButtonStyle.Secondary,
                    busy = busy == CrewDayBoardViewModel.WALK_UPS,
                    enabled = minutes != null && minutes >= 0,
                )
            }
        }
        CrewDayProblem(problem.takeIf { tried })
    }
}
