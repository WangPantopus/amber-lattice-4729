package app.pantopus.android.ui.screens.crewday.visit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.crewday.CrewDayReminderDto
import app.pantopus.android.data.api.models.crewday.CrewDayVisitDto
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.theme.Spacing

private const val USUAL = "We ask first. Nothing is ever booked for you."

/**
 * What a home may be written about after its visit: the same work again, and this crew's next days nearby. Each is off until the
 * home turns it on, and can be turned off again as long as it stands there.
 */
@Composable
internal fun Later(
    visit: CrewDayVisitDto,
    busy: String?,
    viewModel: CrewDayVisitViewModel,
) {
    val reminder = visit.reminder
    if (reminder != null) {
        Reminder(reminder, busy == null, viewModel::setReminder)
    } else if (visit.status == "paid" && visit.receipts == null) {
        // An older server: one switch, for a year.
        CrewDayChoice(
            checked = visit.remindNextSeason,
            onPick = { viewModel.remind(!visit.remindNextSeason) },
            title = "Remind me next season",
            detail = USUAL,
            multiple = true,
        )
    }
    visit.hearAgain?.let { crew ->
        CrewDayChoice(
            crew.on,
            { viewModel.setHearAgain(!crew.on) },
            crew.title,
            Modifier.testTag("crewDay.hearAgain"),
            detail = crew.text,
            multiple = true,
            enabled = busy == null,
        )
    }
}

@Composable
private fun Reminder(
    now: CrewDayReminderDto,
    enabled: Boolean,
    onSet: (on: Boolean, months: Int?) -> Unit,
) {
    val picked = now.choices.firstOrNull { it.months == now.months } ?: now.choices.lastOrNull()
    CrewDayChoice(
        now.on,
        { onSet(!now.on, picked?.months.takeUnless { now.on }) },
        "Remind me next season",
        Modifier.testTag("crewDay.reminder"),
        detail = now.text ?: USUAL,
        multiple = true,
        enabled = enabled,
    )
    if (!now.on) return
    Column(
        modifier = Modifier.padding(start = Spacing.s4).selectableGroup(),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        now.choices.forEach { choice ->
            CrewDayChoice(
                choice.months == now.months,
                { if (choice.months != now.months) onSet(true, choice.months) },
                choice.label,
                Modifier.testTag("crewDay.reminder.${choice.months}"),
                detail = choice.text,
                enabled = enabled,
            )
        }
    }
}
