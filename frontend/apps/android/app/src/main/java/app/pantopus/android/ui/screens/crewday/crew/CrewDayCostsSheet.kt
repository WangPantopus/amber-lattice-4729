package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import app.pantopus.android.data.api.models.crewday.CrewDayOwnCostsBody
import app.pantopus.android.data.api.models.crewday.CrewDayOwnCostsDto
import app.pantopus.android.data.api.models.crewday.CrewDayResultDto
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.screens.crewday.crewCents
import app.pantopus.android.ui.screens.crewday.crewDollarsTyped
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import java.math.BigDecimal
import java.math.RoundingMode

private const val HOUR = 60
private const val NOTE_MAX = 200
private val NOTHING = Regex("0+(\\.0{1,2})?")
private val HOURS = Regex("\\d{1,4}([.,]\\d{0,2})?|[.,]\\d{1,2}")

/** What a day cost as it is typed. [on]: what stood there when the form opened, so an older draft isn't put over a newer word. */
internal data class CrewDayCostsDraft(
    val dayId: String,
    val on: String,
    val work: String,
    val trip: String,
    val hours: String,
    val note: String,
) {
    fun isFor(day: CrewDayResultDto): Boolean = dayId == day.id && on == day.ownCosts.words()

    val workCents: Int? get() = cents(work)
    val tripCents: Int? get() = cents(trip)

    /** "5.5" or "5,5" as minutes. */
    val minutes: Int?
        get() =
            hours.trim().takeIf(HOURS::matches)?.replace(',', '.')?.toBigDecimalOrNull()
                ?.multiply(BigDecimal(HOUR))?.setScale(0, RoundingMode.HALF_UP)?.toInt()

    val workWrong: Boolean get() = work.isNotBlank() && workCents == null
    val tripWrong: Boolean get() = trip.isNotBlank() && tripCents == null
    val hoursWrong: Boolean get() = hours.isNotBlank() && minutes == null

    fun body() = CrewDayOwnCostsBody(workCents, tripCents, minutes, note.trim().ifEmpty { null })

    companion object {
        fun of(day: CrewDayResultDto): CrewDayCostsDraft =
            with(day.ownCosts) {
                val hours = minutes?.toBigDecimal()?.divide(BigDecimal(HOUR), 2, RoundingMode.HALF_UP)
                CrewDayCostsDraft(
                    dayId = day.id,
                    on = words(),
                    work = crewDollarsTyped(workCents),
                    trip = crewDollarsTyped(tripCents),
                    hours = hours?.stripTrailingZeros()?.toPlainString().orEmpty(),
                    note = note.orEmpty(),
                )
            }

        /** Nothing at all is a real cost here. */
        private fun cents(typed: String): Int? = crewCents(typed) ?: 0.takeIf { NOTHING.matches(typed.trim().removePrefix("$")) }

        private fun CrewDayOwnCostsDto.words() = "$workCents|$tripCents|$minutes|$note"

        val Saver =
            listSaver<CrewDayCostsDraft?, String>(
                save = { draft -> draft?.run { listOf(dayId, on, work, trip, hours, note) }.orEmpty() },
                restore = { kept ->
                    var at = 0
                    if (kept.isEmpty()) {
                        null
                    } else {
                        CrewDayCostsDraft(kept[at++], kept[at++], kept[at++], kept[at++], kept[at++], kept[at])
                    }
                },
            )
    }
}

private val AMOUNT = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Next)

/** What a day cost the crew, in its own words: for whoever sees its money, and nobody else. */
@Composable
internal fun CrewDayCostsSheet(
    day: CrewDayResultDto,
    typed: CrewDayCostsDraft,
    onTyped: (CrewDayCostsDraft) -> Unit,
    saving: Boolean,
    problem: String?,
    onSave: (CrewDayOwnCostsBody) -> Unit,
    onClose: () -> Unit,
) {
    var pressed by rememberSaveable { mutableStateOf(false) }
    var sure by rememberSaveable { mutableStateOf(false) }
    val body = typed.body()
    val nothing = body == CrewDayOwnCostsBody()
    val wrong = typed.workWrong || typed.tripWrong || typed.hoursWrong
    val change = { next: CrewDayCostsDraft ->
        pressed = false
        onTyped(next)
    }
    CrewDaySheet(
        "What this day cost you",
        onClose,
        "crewDay.costs",
        subhead = "${day.streetText}, ${day.dateText}",
        foot = {
            CrewDayProblem(problem ?: "Enter at least one of these.".takeIf { pressed && nothing && !wrong && day.ownCosts.isEmpty })
            if (sure) {
                TakeAway(saving, { onSave(CrewDayOwnCostsBody()) }) {
                    sure = false
                    onTyped(CrewDayCostsDraft.of(day))
                }
            } else {
                CrewDayButton(
                    "Save",
                    {
                        pressed = true
                        if (!wrong && nothing) sure = !day.ownCosts.isEmpty
                        if (!wrong && !nothing) onSave(body)
                    },
                    Modifier.testTag("crewDay.costs.save"),
                    busy = saving,
                )
                if (!day.ownCosts.isEmpty) {
                    CrewDayButton(
                        "Take these away",
                        { sure = true },
                        Modifier.testTag("crewDay.costs.clear"),
                        CrewDayButtonStyle.Quiet,
                        enabled = !saving,
                    )
                }
            }
        },
    ) {
        CostFields(typed, pressed, change)
        CrewDayIconLine(PantopusIcon.Lock, day.ownCosts.text, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
    }
}

/** What is wrong with a field is said beside it, once Save was [pressed]. */
@Composable
private fun CostFields(
    typed: CrewDayCostsDraft,
    pressed: Boolean,
    onTyped: (CrewDayCostsDraft) -> Unit,
) {
    CrewDayField(
        "Work, in dollars",
        typed.work,
        { onTyped(typed.copy(work = it)) },
        hint = "What you paid your people, and materials.",
        error = "Enter an amount, like $425.".takeIf { pressed && typed.workWrong },
        testTag = "crewDay.costs.work",
        keyboard = AMOUNT,
    )
    CrewDayField(
        "The trip, in dollars",
        typed.trip,
        { onTyped(typed.copy(trip = it)) },
        hint = "Fuel, dumping, the truck.",
        error = "Enter an amount, like $150.".takeIf { pressed && typed.tripWrong },
        testTag = "crewDay.costs.trip",
        keyboard = AMOUNT,
    )
    CrewDayField(
        "Hours for the crew",
        typed.hours,
        { onTyped(typed.copy(hours = it)) },
        hint = "All people together, like 5.5.",
        error = "Enter hours as a number, like 5.5.".takeIf { pressed && typed.hoursWrong },
        testTag = "crewDay.costs.hours",
        keyboard = AMOUNT,
    )
    CrewDayField(
        "A note for yourself (optional)",
        typed.note,
        { onTyped(typed.copy(note = it)) },
        lines = 2,
        max = NOTE_MAX,
        testTag = "crewDay.costs.note",
    )
}

@Composable
private fun TakeAway(
    saving: Boolean,
    onYes: () -> Unit,
    onNo: () -> Unit,
) {
    Text("Take this day's costs away for good? Nothing of them is kept.", style = smallBold, color = PantopusColors.appText)
    CrewDayButton("Take them away", onYes, Modifier.testTag("crewDay.costs.clear.yes"), CrewDayButtonStyle.Secondary, busy = saving)
    CrewDayButton("Keep them", onNo, style = CrewDayButtonStyle.Quiet, enabled = !saving)
}
