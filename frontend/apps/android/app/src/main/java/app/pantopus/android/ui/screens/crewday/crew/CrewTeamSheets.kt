package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import app.pantopus.android.data.api.models.crewday.CrewTeamsDto
import app.pantopus.android.ui.components.AddressSuggestionList
import app.pantopus.android.ui.components.rememberAddressSuggestions
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDaySheet
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing
import java.time.DayOfWeek
import java.time.format.TextStyle
import java.util.Locale

/** The foot of each sheet: what stopped it, then Save, which says what is missing when something is. */
@Composable
internal fun CrewSheetFoot(
    steps: CrewSheetSteps,
    missing: String?,
    tag: String,
    onSave: () -> Unit,
) {
    var pressed by rememberSaveable { mutableStateOf(false) }
    steps.inUse.forEach { CrewDayIconLine(PantopusIcon.Calendar, "${it.dateText}, ${it.title}") }
    CrewDayProblem(steps.problem ?: missing.takeIf { pressed })
    CrewDayButton(
        "Save",
        {
            pressed = true
            if (missing == null) onSave()
        },
        Modifier.testTag(tag),
        busy = steps.busy == CrewTeamsViewModel.SAVE,
        enabled = steps.busy == null || steps.busy == CrewTeamsViewModel.SAVE,
    )
}

/** Asked twice: a delete can't be undone. */
@Composable
internal fun CrewSheetDelete(
    steps: CrewSheetSteps,
    ask: String,
    question: String,
    yes: String,
    tag: String,
    onRemove: () -> Unit,
) {
    var asked by rememberSaveable { mutableStateOf(false) }
    if (!asked) {
        CrewDayButton(ask, { asked = true }, Modifier.testTag("$tag.delete"), CrewDayButtonStyle.Quiet, PantopusIcon.Trash2)
        return
    }
    CrewDayQuiet(question)
    CrewDayButton(
        yes,
        onRemove,
        Modifier.testTag("$tag.deleteYes"),
        CrewDayButtonStyle.Danger,
        busy = steps.busy == CrewTeamsViewModel.DELETE,
        enabled = steps.busy == null || steps.busy == CrewTeamsViewModel.DELETE,
    )
}

@Composable
internal fun CrewSheetHeading(words: String) =
    Text(words, style = PantopusTextStyle.body, color = PantopusColors.appText, modifier = Modifier.semantics { heading() })

@Composable
internal fun CrewTeamSheet(
    draft: CrewTeamDraft,
    page: CrewTeamsDto,
    steps: CrewSheetSteps,
    onChange: (CrewTeamDraft) -> Unit,
    onSave: () -> Unit,
    onRemove: () -> Unit,
    onClose: () -> Unit,
) {
    val new = draft.updatedAt == null
    CrewDaySheet(
        if (new) "Add a team" else "Edit team",
        onClose,
        "crewDay.team.sheet",
        foot = { CrewSheetFoot(steps, draft.missing, "crewDay.team.save", onSave) },
    ) {
        CrewDayField("Name", draft.name, { onChange(draft.copy(name = it)) }, max = TEAM_NAME, testTag = "crewDay.team.name")
        Who(draft, page, onChange)
        Work(draft, page, onChange)
        Reach(draft, page, onChange)
        CrewDayField(
            "Minutes between streets",
            draft.minutes,
            { typed -> onChange(draft.copy(minutes = typed.filter(Char::isDigit).take(MINUTE_DIGITS))) },
            hint = "How many minutes from one street to the next, packing up included?",
            testTag = "crewDay.team.minutes",
            keyboard = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
        )
        Hours(draft, onChange)
        DaysOff(draft, onChange)
        Area(draft, onChange)
        if (!new) {
            CrewSheetDelete(
                steps,
                "Delete this team",
                "Delete this team? Homes that reserved keep their visits.",
                "Delete the team",
                "crewDay.team",
                onRemove,
            )
        }
    }
}

@Composable
private fun Who(
    draft: CrewTeamDraft,
    page: CrewTeamsDto,
    onChange: (CrewTeamDraft) -> Unit,
) {
    CrewSheetHeading("Who is on it")
    // Somebody who left is still on the team until they are taken off.
    val gone = page.teams.firstOrNull { it.id == draft.id }?.people.orEmpty().filter { it.left }
    (page.people.map { it.id to it.name } + gone.map { it.id to "${it.name} (no longer in the business)" }).forEach { (id, name) ->
        val on = id in draft.people
        CrewDayChoice(on, { onChange(draft.copy(people = if (on) draft.people - id else draft.people + id)) }, name, multiple = true)
    }
    if (page.equipment.isEmpty()) return
    CrewSheetHeading("Its vehicles and equipment")
    page.equipment.forEach { one ->
        val on = one.id in draft.equipment
        CrewDayChoice(
            on,
            { onChange(draft.copy(equipment = if (on) draft.equipment - one.id else draft.equipment + one.id)) },
            one.name,
            multiple = true,
        )
    }
}

@Composable
private fun Work(
    draft: CrewTeamDraft,
    page: CrewTeamsDto,
    onChange: (CrewTeamDraft) -> Unit,
) {
    CrewSheetHeading("What it does")
    page.services.forEach { service ->
        val key = service.key
        val on = key in draft.work
        CrewDayChoice(
            on,
            { onChange(draft.copy(work = if (on) draft.work - key else draft.work + key, lasts = draft.lasts - key)) },
            service.label,
            multiple = true,
        )
        if (!on) return@forEach
        val last = draft.lasts[key]
        CrewDayChoice(
            last == null,
            { onChange(draft.copy(lasts = if (last == null) draft.lasts + (key to "") else draft.lasts - key)) },
            "No end date for ${service.label.lowercase()}",
            multiple = true,
        )
        if (last != null) CrewDayDateField("Last date", last, { onChange(draft.copy(lasts = draft.lasts + (key to it))) })
    }
}

/** 1,600 m is not a team's own distance: Pantopus's yes lets one day have it. */
@Composable
private fun Reach(
    draft: CrewTeamDraft,
    page: CrewTeamsDto,
    onChange: (CrewTeamDraft) -> Unit,
) {
    CrewSheetHeading("How far it goes along a street")
    Column(modifier = Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        page.reaches.filterNot { it.needsYes }.forEach { reach ->
            CrewDayChoice(draft.reachM == reach.meters, { onChange(draft.copy(reachM = reach.meters)) }, reach.label)
        }
    }
}

@Composable
private fun Hours(
    draft: CrewTeamDraft,
    onChange: (CrewTeamDraft) -> Unit,
) {
    CrewSheetHeading("When it works")
    CrewDayChoice(
        draft.anyDay,
        { onChange(draft.copy(anyDay = !draft.anyDay)) },
        "Any day, any hour",
        Modifier.testTag("crewDay.team.anyHours"),
        multiple = true,
    )
    if (draft.anyDay) return
    DayOfWeek.entries.forEach { weekday ->
        val name = weekday.getDisplayName(TextStyle.FULL, Locale.US)
        Day(name, draft.hours[weekday.value].orEmpty()) { onChange(draft.copy(hours = draft.hours + (weekday.value to it))) }
    }
}

@Composable
private fun Day(
    name: String,
    spans: List<CrewSpan>,
    onChange: (List<CrewSpan>) -> Unit,
) {
    CrewSheetHeading(name)
    spans.forEachIndexed { at, span ->
        CrewDayHours(span.start, span.end) { start, end -> onChange(spans.toMutableList().also { it[at] = CrewSpan(start, end) }) }
        CrewDayButton("Remove these hours", { onChange(spans.filterIndexed { i, _ -> i != at }) }, style = CrewDayButtonStyle.Quiet)
    }
    if (spans.size >= MOST_SPANS) return
    CrewDayButton(
        if (spans.isEmpty()) "Add hours on $name" else "More hours on $name",
        { onChange(spans + CrewSpan("09:00", "17:00")) },
        style = CrewDayButtonStyle.Quiet,
        icon = PantopusIcon.Plus,
    )
}

@Composable
private fun DaysOff(
    draft: CrewTeamDraft,
    onChange: (CrewTeamDraft) -> Unit,
) {
    CrewSheetHeading("Days off")
    draft.daysOff.forEachIndexed { at, off ->
        fun put(next: CrewStretch) = onChange(draft.copy(daysOff = draft.daysOff.toMutableList().also { it[at] = next }))
        CrewDayDateField("First day off", off.from, { put(off.copy(from = it, to = off.to.takeIf { end -> end >= it } ?: it)) })
        CrewDayDateField("Last day off", off.to, { put(off.copy(to = it)) })
        CrewDayButton(
            "Remove these days off",
            { onChange(draft.copy(daysOff = draft.daysOff.filterIndexed { i, _ -> i != at })) },
            style = CrewDayButtonStyle.Quiet,
        )
    }
    CrewDayButton(
        "Add days off",
        { onChange(draft.copy(daysOff = draft.daysOff + CrewStretch())) },
        Modifier.testTag("crewDay.team.addOff"),
        CrewDayButtonStyle.Quiet,
        PantopusIcon.Plus,
    )
}

@Composable
private fun Area(
    draft: CrewTeamDraft,
    onChange: (CrewTeamDraft) -> Unit,
) {
    CrewDayChoice(
        draft.hasArea,
        { onChange(draft.copy(hasArea = !draft.hasArea)) },
        "Only in one area",
        Modifier.testTag("crewDay.team.hasArea"),
        detail = "A street outside it can't be planned for this team.",
        multiple = true,
    )
    if (!draft.hasArea) return
    val suggestions = rememberAddressSuggestions()
    CrewDayField(
        "The middle of the area",
        draft.typed,
        { typed ->
            if (typed != draft.typed) {
                onChange(draft.copy(typed = typed, center = null))
                suggestions?.onTextChanged(typed)
            }
        },
        placeholder = "Address or street",
        hint = if (draft.center == null) "Pick an address from the list." else "The team works around this place.",
        max = 200,
        testTag = "crewDay.team.address",
        keyboard = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Done),
    )
    AddressSuggestionList(suggestions, "crewDay.team.address", keepAboveKeyboard = true) { picked ->
        val latitude = picked.latitude ?: return@AddressSuggestionList
        val longitude = picked.longitude ?: return@AddressSuggestionList
        onChange(draft.copy(typed = picked.address ?: draft.typed, center = CrewPoint(latitude, longitude)))
    }
    val radii = (RADII + draft.radiusM).distinct().sorted()
    CrewDaySelect(
        "How far around it",
        radii.map { it to if (it % METERS_IN_KM == 0) "${it / METERS_IN_KM} km" else "$it meters" },
        draft.radiusM,
        { onChange(draft.copy(radiusM = it)) },
    )
}

private val RADII = listOf(1000, 2000, 5000, 10000, 20000)
private const val METERS_IN_KM = 1000
private const val TEAM_NAME = 40
private const val MINUTE_DIGITS = 3
private const val MOST_SPANS = 4
