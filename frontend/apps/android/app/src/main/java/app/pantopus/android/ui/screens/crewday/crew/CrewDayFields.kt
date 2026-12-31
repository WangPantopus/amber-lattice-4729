@file:Suppress("LongParameterList")

package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.pantopus.android.data.api.models.crewday.CrewDayDateBody
import app.pantopus.android.data.api.models.crewday.CrewDayDatesBody
import app.pantopus.android.ui.components.FutureDatePickerDialog
import app.pantopus.android.ui.components.LocalHostedInTab
import app.pantopus.android.ui.components.TimeOnlyPickerDialog
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.util.Locale

// The crew's own fields: a date, a time of day, one of a list, and the dates to offer.

/** Business Mode's violet for a sheet, which is drawn outside its page. */
@Composable
internal fun CrewPane(content: @Composable () -> Unit) = CompositionLocalProvider(LocalHostedInTab provides true, content = content)

private val DAY = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.US)
private val CLOCK = DateTimeFormatter.ofPattern("h:mm a", Locale.US)

private val SHORT_DAY = DateTimeFormatter.ofPattern("MMM d", Locale.US)

/** "2027-01-14" as "Jan 14". */
internal fun shortDay(date: String): String = runCatching { LocalDate.parse(date).format(SHORT_DAY) }.getOrDefault(date)

/** "2027-01-14" as "Thu, Jan 14". */
internal fun dayWords(date: String): String = runCatching { LocalDate.parse(date).format(DAY) }.getOrDefault("")

/** "08:00" as "8:00 AM". */
internal fun clockWords(time: String): String = runCatching { LocalTime.parse(time).format(CLOCK) }.getOrDefault("")

/** A field that opens a picker: its words above, what is picked inside. */
@Composable
internal fun CrewDayPickField(
    label: String,
    value: String,
    placeholder: String,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
    icon: PantopusIcon = PantopusIcon.ChevronDown,
    hint: String? = null,
) {
    val shape = RoundedCornerShape(Radii.md)
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        // The field says these words itself, and what is picked with them.
        Text(label, style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary, modifier = Modifier.clearAndSetSemantics {})
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clip(shape)
                    .background(PantopusColors.appSurface)
                    .border(1.dp, PantopusColors.appBorder, shape)
                    .clickable(role = Role.Button, onClick = onOpen)
                    .semantics { contentDescription = "$label, ${value.ifEmpty { placeholder }}" }
                    .padding(horizontal = Spacing.s3, vertical = Spacing.s2),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            Text(
                value.ifEmpty { placeholder },
                style = PantopusTextStyle.body,
                color = if (value.isEmpty()) PantopusColors.appTextMuted else PantopusColors.appText,
                modifier = Modifier.weight(1f).clearAndSetSemantics {},
            )
            PantopusIconImage(icon, null, size = 18.dp, tint = PantopusColors.appTextSecondary)
        }
        hint?.let { Text(it, style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary) }
    }
}

@Composable
internal fun CrewDayDateField(
    label: String,
    date: String,
    onDate: (String) -> Unit,
    modifier: Modifier = Modifier,
    earliest: LocalDate? = null,
    latest: LocalDate? = null,
    hint: String? = null,
) {
    var picking by rememberSaveable { mutableStateOf(false) }
    CrewDayPickField(label, dayWords(date), "Pick a date", { picking = true }, modifier, PantopusIcon.CalendarDays, hint)
    if (picking) {
        FutureDatePickerDialog(
            // An old draft's date may have passed: the calendar opens on the first day that can still be picked.
            initial = runCatching { LocalDate.parse(date) }.getOrNull()?.coerceAtLeast(earliest ?: LocalDate.now()) ?: earliest,
            onSelect = {
                picking = false
                // The same day again is no change: a saved deadline keeps its hour.
                if (it.toString() != date) onDate(it.toString())
            },
            onDismiss = { picking = false },
            earliest = earliest,
            latest = latest,
            confirmLabel = "Done",
        )
    }
}

@Composable
internal fun CrewDayTimeField(
    label: String,
    time: String,
    onTime: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    var picking by rememberSaveable { mutableStateOf(false) }
    CrewDayPickField(label, clockWords(time), "Pick a time", { picking = true }, modifier, PantopusIcon.Clock)
    if (picking) {
        TimeOnlyPickerDialog(
            initial = runCatching { LocalTime.parse(time) }.getOrDefault(LocalTime.of(MORNING, 0)),
            onSelect = {
                picking = false
                onTime(String.format(Locale.US, "%02d:%02d", it.hour, it.minute))
            },
            onDismiss = { picking = false },
        )
    }
}

private const val MORNING = 8

/** "From" and "Until", one above the other where large text needs the room. */
@Composable
internal fun CrewDayHours(
    start: String,
    end: String,
    onHours: (start: String, end: String) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        CrewDayTimeField("From", start, { onHours(it, end) })
        CrewDayTimeField("Until", end, { onHours(start, it) })
    }
}

/** One of a list, in a menu. */
@Composable
internal fun <T> CrewDaySelect(
    label: String,
    options: List<Pair<T, String>>,
    picked: T,
    onPick: (T) -> Unit,
    modifier: Modifier = Modifier,
    hint: String? = null,
) {
    var open by remember { mutableStateOf(false) }
    Box(modifier = modifier) {
        CrewDayPickField(label, options.firstOrNull { it.first == picked }?.second.orEmpty(), "Pick one", { open = true }, hint = hint)
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            options.forEach { (value, words) ->
                DropdownMenuItem(
                    text = { Text(words, style = PantopusTextStyle.body, color = PantopusColors.appText) },
                    onClick = {
                        open = false
                        onPick(value)
                    },
                )
            }
        }
    }
}

private data class OfferedDate(
    val date: String,
    val start: String,
    val end: String,
)

/** Keeps the dates picked so far when the phone turns, folds or closes the app behind it. */
private val OFFERED =
    listSaver<List<OfferedDate>, String>(
        save = { dates -> dates.flatMap { listOf(it.date, it.start, it.end) } },
        restore = { kept -> kept.chunked(PARTS).map { (date, start, end) -> OfferedDate(date, start, end) } },
    )
private const val PARTS = 3

/** New dates to offer: two or three for a whole day, one to three for one home. Each home answers for itself. */
@Composable
internal fun CrewDayDatesForm(
    min: Int,
    windowStart: String,
    windowEnd: String,
    words: String,
    submitLabel: String,
    busy: Boolean,
    problem: String?,
    onSubmit: (CrewDayDatesBody) -> Unit,
) {
    var dates by rememberSaveable(stateSaver = OFFERED) {
        mutableStateOf(List(min) { OfferedDate("", windowStart, windowEnd) })
    }
    var note by rememberSaveable { mutableStateOf(words) }

    fun set(
        at: Int,
        change: (OfferedDate) -> OfferedDate,
    ) {
        dates = dates.mapIndexed { i, date -> if (i == at) change(date) else date }
    }
    dates.forEachIndexed { at, date ->
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                    .padding(Spacing.s3),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            CrewDayDateField(
                "Date ${at + 1}",
                date.date,
                { picked -> set(at) { it.copy(date = picked) } },
                earliest = LocalDate.now().plusDays(1),
            )
            CrewDayHours(date.start, date.end) { start, end -> set(at) { it.copy(start = start, end = end) } }
            if (dates.size > min) {
                CrewDayButton(
                    "Remove date ${at + 1}",
                    { dates = dates.filterIndexed { i, _ -> i != at } },
                    style = CrewDayButtonStyle.Quiet,
                    icon = PantopusIcon.Trash2,
                )
            }
        }
    }
    if (dates.size < MOST_DATES) {
        CrewDayButton(
            "Add a date",
            { dates = dates + OfferedDate("", windowStart, windowEnd) },
            style = CrewDayButtonStyle.Secondary,
            icon = PantopusIcon.Plus,
        )
    }
    CrewDayField("A short note (optional)", note, { note = it }, lines = 2, max = 300)
    CrewDayProblem(problem)
    val missing = dates.any { it.date.isEmpty() }
    if (missing) Text(if (min > 1) "Pick each date." else "Pick the date.", style = smallBold, color = PantopusColors.appTextSecondary)
    CrewDayButton(
        submitLabel,
        { onSubmit(CrewDayDatesBody(dates.map { CrewDayDateBody(it.date, it.start, it.end) }, note.trim().ifEmpty { null })) },
        busy = busy,
        enabled = !missing,
    )
}

private const val MOST_DATES = 3
