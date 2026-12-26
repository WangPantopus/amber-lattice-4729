@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.deals.work

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.deals.DealWindowDto
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.FutureDatePickerDialog
import app.pantopus.android.ui.components.TimeOnlyPickerDialog
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.compose.gig.GigComposeCategory
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.deals.DealRowsCard
import app.pantopus.android.ui.screens.gigs.gigInstant
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val SAVE = "save"
private const val NOT_NOW = "close"
private const val MOST_KINDS = 8
private const val MOST_WINDOWS = 7

/** The kinds of jobs to look for: one to eight, by the names the app has for them. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun CategoriesSheet(
    chosen: List<String>,
    onSave: (List<String>) -> Unit,
    onClose: () -> Unit,
) {
    var picked by rememberSaveable { mutableStateOf(ArrayList(chosen)) }
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.Tag,
                tone = CareTone.Sky,
                title = "Which kinds of jobs?",
                subtitle = if (picked.isEmpty()) "Choose up to $MOST_KINDS." else "${picked.size} chosen, $MOST_KINDS at most.",
                primary = DecisionButton("Save", SAVE, enabled = picked.isNotEmpty()),
                quiet = listOf(DecisionButton("Not now", NOT_NOW)),
            ),
        onButton = { if (it.key == SAVE) onSave(picked) else onClose() },
        onClose = onClose,
        picture = {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                GigComposeCategory.entries.filter { it != GigComposeCategory.Other }.forEach { kind ->
                    val name = kind.backendLabel
                    val on = name in picked
                    WorkChip(kind.label, on, enabled = on || picked.size < MOST_KINDS, tag = "work.kind.${kind.key}") {
                        picked = ArrayList(if (on) picked - name else picked + name)
                    }
                }
            }
        },
    )
}

@Composable
@Suppress("LongParameterList")
private fun WorkChip(
    label: String,
    on: Boolean,
    tag: String,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    /** One of a whole row of short names. */
    tight: Boolean = false,
    /** Said in place of a short name: "Saturday". */
    says: String? = null,
    onToggle: () -> Unit,
) = Box(
    modifier =
        modifier
            .clip(CircleShape)
            .background(if (on) PantopusColors.primary600 else PantopusColors.appSurfaceSunken)
            .border(1.dp, if (on) PantopusColors.primary600 else PantopusColors.appBorderStrong, CircleShape)
            .toggleable(on, enabled = enabled, role = Role.Checkbox) { onToggle() }
            .heightIn(min = 46.dp)
            .widthIn(min = 46.dp)
            .padding(horizontal = if (tight) 2.dp else 14.dp, vertical = 8.dp)
            .testTag(tag),
    contentAlignment = Alignment.Center,
) {
    Text(
        label,
        fontSize = if (tight) 14.sp else 15.sp,
        lineHeight = 20.sp,
        maxLines = if (tight) 1 else 2,
        fontWeight = FontWeight.SemiBold,
        color =
            when {
                on -> PantopusColors.appTextInverse
                enabled -> PantopusColors.appText
                else -> PantopusColors.appTextMuted
            },
        modifier = Modifier.semantics { says?.let { contentDescription = it } },
    )
}

/** Which time of which window is being picked: "0f", "2t". */
private const val FROM = 'f'
private const val TO = 't'

/** "Edit availability": the days and hours, and the day the search ends. */
@Composable
@Suppress("LongMethod")
internal fun AvailabilitySheet(
    terms: WorkTerms,
    until: String?,
    onSave: (WorkTerms) -> Unit,
    onClose: () -> Unit,
) {
    // Kept as the form's own text, so a rotation doesn't lose half a change.
    var kept by rememberSaveable { mutableStateOf(terms.toJson()) }
    val now = remember(kept) { WorkTerms.fromJson(kept) ?: terms }
    var picking by rememberSaveable { mutableStateOf<String?>(null) }
    var pickingUntil by rememberSaveable { mutableStateOf(false) }
    val setWindows: (List<DealWindowDto>) -> Unit = { kept = now.copy(windows = it).toJson() }
    val wrong = now.windows.any { it.from >= it.to || it.days.isEmpty() } || now.windows.isEmpty()
    val zone = ZoneId.systemDefault()
    val end = gigInstant(now.until ?: until)?.atZone(zone)?.toLocalDate()
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.CalendarClock,
                tone = CareTone.Sky,
                title = "When are you available?",
                primary = DecisionButton("Save", SAVE, enabled = !wrong),
                quiet = listOf(DecisionButton("Not now", NOT_NOW)),
            ),
        onButton = { if (it.key == SAVE) onSave(now) else onClose() },
        onClose = onClose,
        picture = {
            Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                now.windows.forEachIndexed { index, window ->
                    WindowEditor(
                        index,
                        window,
                        canRemove = now.windows.size > 1,
                        onChange = { changed -> setWindows(now.windows.mapIndexed { at, one -> if (at == index) changed else one }) },
                        onRemove = { setWindows(now.windows.filterIndexed { at, _ -> at != index }) },
                        onPick = { side -> picking = "$index$side" },
                    )
                }
                if (now.windows.size < MOST_WINDOWS) {
                    CareTextAction(
                        "Add another time",
                        { setWindows(now.windows + DealWindowDto(listOf(1, 2, 3, 4, 5), "18:00", "20:00")) },
                        Modifier.testTag("work.addWindow"),
                    )
                }
                DealGroup {
                    DealRowsCard(
                        rows =
                            listOf(
                                {
                                    DealRow(
                                        "Search ends",
                                        end?.format(DateTimeFormatter.ofPattern("EEE, MMM d", Locale.US)) ?: "Choose",
                                        Modifier.testTag("work.until"),
                                        onClick = { pickingUntil = true },
                                    )
                                },
                            ),
                    )
                    DealNote("At most 60 days. Nothing starts again by itself.")
                }
            }
        },
    )
    picking?.let { which ->
        val index = which.dropLast(1).toInt()
        val window = now.windows.getOrNull(index) ?: return@let
        TimeOnlyPickerDialog(
            initial = (if (which.last() == FROM) window.from else window.to).time(),
            onSelect = { time ->
                val said = time.format(DateTimeFormatter.ofPattern("HH:mm"))
                val changed = if (which.last() == FROM) window.copy(from = said) else window.copy(to = said)
                setWindows(now.windows.mapIndexed { at, one -> if (at == index) changed else one })
                picking = null
            },
            onDismiss = { picking = null },
        )
    }
    if (pickingUntil) {
        FutureDatePickerDialog(
            initial = end,
            onSelect = { day: LocalDate ->
                pickingUntil = false
                kept = now.copy(until = day.atTime(LAST_HOUR).atZone(zone).toInstant().toString()).toJson()
            },
            onDismiss = { pickingUntil = false },
            confirmLabel = "Done",
        )
    }
}

/** The end of a search's last day, as the server sets it. */
private val LAST_HOUR: LocalTime = LocalTime.of(21, 0)
private val CLOCK = DateTimeFormatter.ofPattern("h:mm a", Locale.US)

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun WindowEditor(
    index: Int,
    window: DealWindowDto,
    canRemove: Boolean,
    onChange: (DealWindowDto) -> Unit,
    onRemove: () -> Unit,
    onPick: (Char) -> Unit,
) = DealGroup(Modifier.testTag("work.window.$index")) {
    val days: @Composable (Modifier) -> Unit = { place ->
        for (day in 1..7) {
            val on = day in window.days
            WorkChip(dayShort(day), on, tag = "work.window.$index.day.$day", modifier = place, tight = !largestText, says = dayLong(day)) {
                onChange(window.copy(days = (if (on) window.days - day else window.days + day).sorted()))
            }
        }
    }
    if (largestText) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) { days(Modifier) }
    } else {
        // The whole week on one line.
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) { days(Modifier.weight(1f)) }
    }
    DealRowsCard(
        rows =
            listOf(
                {
                    DealRow(
                        "From",
                        window.from.time().format(CLOCK),
                        Modifier.testTag("work.window.$index.from"),
                        onClick = { onPick(FROM) },
                    )
                },
                { DealRow("To", window.to.time().format(CLOCK), Modifier.testTag("work.window.$index.to"), onClick = { onPick(TO) }) },
            ),
    )
    if (window.days.isEmpty()) DealProblem("Choose at least one day.")
    if (window.from >= window.to) DealProblem("A day has to end after it starts. For a night, add two times.")
    if (canRemove) CareTextAction("Remove this time", onRemove, Modifier.testTag("work.window.$index.remove"))
}
