@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.deals.learning

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import app.pantopus.android.data.api.models.deals.DealProblemDto
import app.pantopus.android.ui.components.FutureDatePickerDialog
import app.pantopus.android.ui.components.TimeOnlyPickerDialog
import app.pantopus.android.ui.screens.deals.ChoiceKind
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNumberRow
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.deals.DealSegments
import app.pantopus.android.ui.screens.deals.bid.cleanDollars
import app.pantopus.android.ui.screens.deals.bid.digits
import app.pantopus.android.ui.screens.deals.work.time
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

private val EVERY =
    listOf(
        RepeatDraft.WEEK to "Every week",
        RepeatDraft.TWO_WEEKS to "Every two weeks",
        RepeatDraft.MONTH to "Every month",
    )
private val DAY = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.US)
private val DAY_OF_ANOTHER_YEAR = DateTimeFormatter.ofPattern("EEE, MMM d, yyyy", Locale.US)

/** "Sat, Dec 26", and with its year once that is another one: an end may be half a year away. */
private fun LocalDate.words(): String = format(if (year == LocalDate.now().year) DAY else DAY_OF_ANOTHER_YEAR)

private val HOUR = DateTimeFormatter.ofPattern("h:mm a", Locale.US)
private val WIRE_TIME = DateTimeFormatter.ofPattern("HH:mm")

/** What is being picked over the fields. */
private enum class Picking { Starts, Until, QuietFrom, QuietTo }

/** "Repeat this" (69): off at first, and then its clock and its caps. */
@Composable
fun RepeatFields(
    role: RepeatRole,
    draft: RepeatDraft,
    onChange: (RepeatDraft) -> Unit,
    /** The server's, whose clock fields are named `repeat.until` and so on. */
    problems: List<DealProblemDto>,
    /** It is the form of something that repeats: there is nothing to turn on. */
    always: Boolean = false,
) {
    var picking by rememberSaveable { mutableStateOf<Picking?>(null) }
    val wrong = draft.wrong()
    val said: (String) -> String? = { field -> wrong[field] ?: problems.firstOrNull { it.field == "repeat.$field" }?.line }
    DealGroup(Modifier.testTag("repeat")) {
        if (!always) {
            DealChoice(
                "Repeat this",
                role.line,
                chosen = draft.on,
                onChoose = { onChange(draft.copy(on = !draft.on)) },
                modifier = Modifier.testTag("repeat.on"),
                kind = ChoiceKind.Toggle,
            )
        }
        if (draft.on) {
            DealLabel("How often")
            DealSegments(EVERY, draft.every, { onChange(draft.copy(every = it)) }, tag = "repeat.every")
            RepeatRows(role, draft, onChange, said) { picking = it }
            listOf("every", "starts", "until").mapNotNull(said).forEach { DealProblem(it, Modifier.testTag("repeat.problem")) }
            role.capNote?.let { DealNote(it) }
            QuietHours(draft, onChange, said("quiet")) { picking = it }
        }
    }
    RepeatPickers(picking, draft, onChange) { picking = null }
}

@Composable
private fun RepeatRows(
    role: RepeatRole,
    draft: RepeatDraft,
    onChange: (RepeatDraft) -> Unit,
    said: (String) -> String?,
    onPick: (Picking) -> Unit,
) = DealRowsCard(
    rows =
        listOfNotNull(
            {
                DealRow(
                    "Starts",
                    draft.starts?.words() ?: "Today",
                    Modifier.testTag("repeat.starts"),
                    onClick = { onPick(Picking.Starts) },
                )
            },
            {
                DealRow(
                    "Ends",
                    draft.until?.words() ?: "In twelve weeks",
                    Modifier.testTag("repeat.until"),
                    onClick = { onPick(Picking.Until) },
                )
            },
            {
                DealNumberRow(
                    "At most, each time",
                    draft.mostEach,
                    { onChange(draft.copy(mostEach = it.digits(2))) },
                    after = if (draft.mostEach == "1") role.one else role.many,
                    placeholder = "1",
                    problem = said("most_each"),
                    tag = "repeat.mostEach",
                )
            },
            {
                DealNumberRow(
                    "At most, in all",
                    draft.most,
                    { onChange(draft.copy(most = it.digits(3))) },
                    after = if (draft.most == "1") role.one else role.many,
                    problem = said("most"),
                    tag = "repeat.most",
                )
            },
            role.cap?.let { label ->
                {
                    DealNumberRow(
                        label,
                        draft.cap,
                        { onChange(draft.copy(cap = cleanDollars(it))) },
                        before = "$",
                        decimal = true,
                        problem = said("cap_cents"),
                        tag = "repeat.cap",
                    )
                }
            },
        ),
)

@Composable
private fun QuietHours(
    draft: RepeatDraft,
    onChange: (RepeatDraft) -> Unit,
    problem: String?,
    onPick: (Picking) -> Unit,
) {
    DealChoice(
        "Quiet hours",
        if (draft.quiet) "Nothing is looked for or told in them." else "Off: I may tell you at any hour.",
        chosen = draft.quiet,
        onChoose = { onChange(draft.copy(quiet = !draft.quiet)) },
        modifier = Modifier.testTag("repeat.quiet"),
        kind = ChoiceKind.Toggle,
    )
    if (draft.quiet) {
        DealRowsCard(
            rows =
                listOf(
                    {
                        DealRow(
                            "From",
                            draft.from.time().format(HOUR),
                            Modifier.testTag("repeat.quietFrom"),
                            onClick = { onPick(Picking.QuietFrom) },
                        )
                    },
                    {
                        DealRow(
                            "To",
                            draft.to.time().format(HOUR),
                            Modifier.testTag("repeat.quietTo"),
                            onClick = { onPick(Picking.QuietTo) },
                        )
                    },
                ),
        )
    }
    problem?.let { DealProblem(it) }
}

@Composable
private fun RepeatPickers(
    picking: Picking?,
    draft: RepeatDraft,
    onChange: (RepeatDraft) -> Unit,
    onDone: () -> Unit,
) {
    when (picking) {
        Picking.Starts, Picking.Until ->
            FutureDatePickerDialog(
                initial = if (picking == Picking.Starts) draft.starts else draft.until ?: LocalDate.now().plusWeeks(TWELVE),
                onSelect = { day: LocalDate ->
                    onChange(if (picking == Picking.Starts) draft.copy(starts = day) else draft.copy(until = day))
                    onDone()
                },
                onDismiss = onDone,
                confirmLabel = "Done",
            )
        Picking.QuietFrom, Picking.QuietTo ->
            TimeOnlyPickerDialog(
                initial = (if (picking == Picking.QuietFrom) draft.from else draft.to).time(),
                onSelect = { time ->
                    val said = time.format(WIRE_TIME)
                    onChange(if (picking == Picking.QuietFrom) draft.copy(from = said) else draft.copy(to = said))
                    onDone()
                },
                onDismiss = onDone,
            )
        null -> Unit
    }
}

private const val TWELVE = 12L
