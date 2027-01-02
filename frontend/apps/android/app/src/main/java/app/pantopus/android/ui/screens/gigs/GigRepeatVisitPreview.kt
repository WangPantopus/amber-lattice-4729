@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package app.pantopus.android.ui.screens.gigs

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import app.pantopus.android.data.api.models.gigs.GigDto
import app.pantopus.android.ui.components.ChipPicker
import app.pantopus.android.ui.components.ChipPickerOption
import app.pantopus.android.ui.components.ChipPickerStyle
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PantopusFieldState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.TimeOnlyPickerDialog
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.scheduling._shared.TimezonePickerSheet
import app.pantopus.android.ui.screens.scheduling._shared.defaultTimezoneOptions
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay
import java.math.BigDecimal
import java.text.NumberFormat
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val TAG = "gigDetail.repeat"
private const val MINUTES_PER_HOUR = 60
private const val CLOCK_CHECK_MS = 60_000L
private val captured = setOf("captured_hold", "transfer_scheduled", "transfer_pending", "transferred")
private val lengths = mapOf(30 to "30 minutes", 60 to "1 hour", 120 to "2 hours", 240 to "4 hours")
private val presets = listOf(6, 12, 26)
private val dateLabel = DateTimeFormatter.ofPattern("EEE, MMM d, uuuu", Locale.US)
private val timeLabel = DateTimeFormatter.ofPattern("h:mm a", Locale.US)

private fun recorded(value: String?) = !value.isNullOrBlank() && runCatching { Instant.parse(value) }.isSuccess

private fun GigDto.receiptName(viewer: String): String? {
    val person = acceptedHelper ?: return null
    val matches = person.type == "local" && !person.id.isNullOrBlank() && person.id == acceptedBy && person.id != viewer
    val confirmed = recorded(workerCompletedAt) && recorded(ownerConfirmedAt) && completionProblemAt == null
    val funded = !paymentId.isNullOrBlank() && paymentStatus in captured
    if (!matches || !confirmed || !funded) return null
    return person.displayName?.trim()?.takeIf { it.isNotBlank() && it != "Pantopus member" }
}

@Composable
internal fun GigRepeatVisitPreview(
    gig: GigDto?,
    taskId: String,
    viewer: String?,
) {
    if (gig == null || taskId.isBlank() || gig.id != taskId) return
    val poster = gig.creator
    val personal = !viewer.isNullOrBlank() && gig.userId == viewer && poster?.type == "local" && poster.id == viewer
    if (!personal || gig.status != "completed" || gig.blocked != null) return
    val name = gig.receiptName(requireNotNull(viewer))
    val inset = Modifier.padding(horizontal = Spacing.s4, vertical = Spacing.s2)
    if (name == null) {
        Text(
            "Repeat visits can’t be previewed from this receipt.",
            inset,
            style = PantopusTextStyle.small,
            color = PantopusColors.appTextSecondary,
        )
        return
    }
    // Remember only while this particular confirmed receipt is on screen. Nothing goes in saved state or a public task.
    key(viewer, taskId, gig.acceptedBy, gig.workerCompletedAt, gig.ownerConfirmedAt, gig.paymentId, gig.timeZone, gig.estimatedDuration) {
        val initial =
            remember {
                val zone = gig.timeZone?.takeIf { it in ZoneId.getAvailableZoneIds() }?.let(ZoneId::of)
                val minutes = gig.estimatedDuration?.times(MINUTES_PER_HOUR)
                GigVisitDraft(zone, lengths.keys.firstOrNull { it.toDouble() == minutes })
            }
        VisitEditor(name, initial, inset)
    }
}

@Composable
private fun VisitEditor(
    name: String,
    initial: GigVisitDraft,
    inset: Modifier,
) {
    var open by remember { mutableStateOf(false) }
    var draft by remember { mutableStateOf(initial) }
    var budget by remember { mutableStateOf("") }
    var skip by remember { mutableStateOf<Int?>(null) }
    GhostButton("Preview repeat visits with $name", { open = true }, modifier = inset.testTag(TAG))
    if (!open) return

    val projection = remember(draft) { draft.project() }
    val dates = (projection as? VisitProjection.Ready)?.visits
    val chosen = skip?.let { dates?.getOrNull(it) }
    val now = previewClock(dates?.firstOrNull(), chosen)
    val today = draft.zone?.let { now.atZone(it).toLocalDate() }
    val cents = remember(budget) { visitBudgetCents(budget) }
    val edit: (GigVisitDraft) -> Unit = { next ->
        if (next != draft) {
            skip = null
            draft = next
        }
    }
    ModalBottomSheet(
        onDismissRequest = { open = false },
        modifier = Modifier.sheetKeyboardRules().testTag("$TAG.sheet"),
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().imePadding().verticalScroll(rememberScrollState()).padding(Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
        ) {
            Text("Visits with $name", style = PantopusTextStyle.h2, color = PantopusColors.appText)
            Note("Private draft. Nothing is sent, booked or charged. Availability hasn’t been checked.")
            Note("You can reopen this preview while you stay on this task.")
            VisitCard {
                FirstVisit(draft, today, edit)
                PantopusTextField(
                    label = "Budget per visit (USD, optional)",
                    value = budget,
                    onValueChange = { budget = it },
                    keyboardType = KeyboardType.Decimal,
                    fieldTestTag = "$TAG.budget",
                    state =
                        if (budget.isNotBlank() && cents == null) {
                            PantopusFieldState.Error("Enter a positive amount up to $999,999.99.")
                        } else {
                            PantopusFieldState.Default
                        },
                )
            }
            VisitCard { RepeatTerms(draft, today, edit) }
            when {
                projection is VisitProjection.Problem -> VisitCard { Note(projection.message) }
                dates != null && dates.first().start.toInstant() > now ->
                    VisitSummary(name, draft.cadence, dates, now, cents, skip, onSkip = { skip = it })
                else -> VisitCard { Note("Choose a first visit in the future.") }
            }
            PrimaryButton("Close preview", { open = false }, modifier = Modifier.testTag("$TAG.close"))
        }
    }
}

/** Re-evaluate a selected skip at the exact cutoff and on returning from another app. */
@Composable
private fun previewClock(
    first: ProposedVisit?,
    selected: ProposedVisit?,
): Instant {
    var now by remember(first, selected) { mutableStateOf(Instant.now()) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { now = Instant.now() }
    LaunchedEffect(now, first, selected) {
        val next = listOfNotNull(first?.start?.toInstant(), selected?.cutoffInstant()).filter { it > now }.minOrNull()
        val wait = next?.let { Duration.between(Instant.now(), it).toMillis() } ?: CLOCK_CHECK_MS
        delay(wait.coerceIn(1L, CLOCK_CHECK_MS))
        now = Instant.now()
    }
    return now
}

@Composable
private fun FirstVisit(
    draft: GigVisitDraft,
    today: LocalDate?,
    edit: (GigVisitDraft) -> Unit,
) {
    var pickZone by remember { mutableStateOf(false) }
    var pickTime by remember { mutableStateOf(false) }
    val zone = draft.zone?.id?.replace('_', ' ')
    GhostButton(zone?.let { "Visit time zone · $it · Change" } ?: "Choose a visit time zone", { pickZone = true })
    if (pickZone) {
        var query by remember { mutableStateOf("") }
        TimezonePickerSheet(
            options = remember { defaultTimezoneOptions() },
            selectedId = draft.zone?.id,
            query = query,
            onQueryChange = { query = it },
            onSelect = {
                edit(draft.copy(zone = ZoneId.of(it.id)))
                pickZone = false
            },
            onDismiss = { pickZone = false },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        )
    }
    VisitDate("First visit", draft.day, today) { edit(draft.copy(day = it)) }
    GhostButton(
        draft.time?.let { "Start time · ${it.format(timeLabel)}" } ?: "Choose a start time",
        { pickTime = true },
        modifier = Modifier.testTag("$TAG.time"),
    )
    if (pickTime) {
        TimeOnlyPickerDialog(
            initial = draft.time ?: LocalTime.NOON,
            onSelect = {
                edit(draft.copy(time = it))
                pickTime = false
            },
            onDismiss = { pickTime = false },
        )
    }
    SectionTitle("Length of each visit")
    ChipPicker(
        options = lengths.map { (minutes, text) -> ChipPickerOption(minutes.toString(), text) },
        selectedId = draft.minutes?.toString(),
        onSelectionChange = { it?.let { id -> edit(draft.copy(minutes = id.toInt())) } },
        style = ChipPickerStyle.Tinted,
        testTag = "$TAG.length",
    )
}

@Composable
private fun RepeatTerms(
    draft: GigVisitDraft,
    today: LocalDate?,
    edit: (GigVisitDraft) -> Unit,
) {
    SectionTitle("How often")
    ChipPicker(
        options = VisitCadence.entries.map { ChipPickerOption(it.name, it.label) },
        selectedId = draft.cadence.name,
        onSelectionChange = { it?.let { id -> edit(draft.copy(cadence = VisitCadence.valueOf(id))) } },
        style = ChipPickerStyle.Tinted,
        testTag = "$TAG.cadence",
    )
    val alternative = draft.day?.withDayOfMonth(LAST_MONTHLY_DAY)?.takeIf { today != null && it >= today }
    if (draft.shortMonth && alternative != null) {
        GhostButton("Use the 28th of each month", { edit(draft.copy(day = alternative)) })
    }
    SectionTitle("For how long")
    ChipPicker(
        options = presets.map { ChipPickerOption(it.toString(), "$it visits") } + ChipPickerOption("end", "End date"),
        selectedId = draft.count?.toString() ?: "end",
        onSelectionChange = { it?.let { id -> edit(draft.copy(count = id.toIntOrNull(), through = null)) } },
        style = ChipPickerStyle.Tinted,
        testTag = "$TAG.term",
    )
    if (draft.count == null) {
        val earliest = draft.day?.takeIf { today != null && it >= today }
        VisitDate("Last day to include", draft.through, earliest, draft.lastAllowed) { edit(draft.copy(through = it)) }
    } else {
        VisitMenu("Number of visits · ${draft.count}", (2..MAX_VISITS).map { "$it visits" }) {
            edit(draft.copy(count = it + 2))
        }
    }
}

// FutureDatePickerDialog also clamps to the phone's day. A visit can be across the date line.
@Composable
private fun VisitDate(
    label: String,
    value: LocalDate?,
    earliest: LocalDate?,
    latest: LocalDate? = null,
    onSelect: (LocalDate) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    GhostButton(value?.let { "$label · ${it.format(dateLabel)}" } ?: label, { open = true }, isEnabled = earliest != null)
    if (!open || earliest == null) return
    val first = earliest.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()
    val last = latest?.atStartOfDay(ZoneOffset.UTC)?.toInstant()?.toEpochMilli() ?: Long.MAX_VALUE
    key(first, last) {
        val dates =
            remember {
                object : SelectableDates {
                    override fun isSelectableDate(utcTimeMillis: Long): Boolean = utcTimeMillis in first..last
                }
            }
        val picked = value?.atStartOfDay(ZoneOffset.UTC)?.toInstant()?.toEpochMilli()
        val state =
            rememberDatePickerState(initialSelectedDateMillis = picked?.takeIf { it in first..last } ?: first, selectableDates = dates)
        val selected = state.selectedDateMillis?.takeIf { it in first..last }
        DatePickerDialog(
            onDismissRequest = { open = false },
            confirmButton = {
                TextButton(
                    onClick = {
                        selected?.let { onSelect(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate()) }
                        open = false
                    },
                    enabled = selected != null,
                ) { Text("Done") }
            },
            dismissButton = { TextButton(onClick = { open = false }) { Text("Cancel") } },
        ) { DatePicker(state = state) }
    }
}

@Composable
private fun VisitSummary(
    name: String,
    cadence: VisitCadence,
    visits: List<ProposedVisit>,
    now: Instant,
    cents: Long?,
    skip: Int?,
    onSkip: (Int?) -> Unit,
) {
    val total = visits.size
    val selected = skip?.let { visits.getOrNull(it) }
    val skipped = selected?.takeIf { it.beforeCutoff(now) }
    // Keep the original visit numbers and term even when the first or last date is skipped.
    val kept = visits.filterNot { it == skipped }
    val lastDay = visits.last().day
    val choices = visits.mapIndexed { index, visit -> "Visit ${index + 1} · ${visit.day}" }
    VisitCard {
        VisitRange(cadence, visits, kept)
        Note("The local start time stays the same when clocks change. No automatic renewal.")
        SectionTitle("Try one free skip")
        VisitMenu(skip?.let { choices[it] } ?: "Keep all visits", listOf("Keep all visits") + choices) { index ->
            onSkip((index - 1).takeIf { it >= 0 })
        }
        when {
            selected == null -> Note("Either person could skip for free more than 24 hours before a visit if no money is on hold.")
            skipped == null -> Note("The free skip deadline was ${selected.cutoff}. All dates remain in this preview.")
            skip != null -> {
                Note("Visit ${skip + 1} would be free to skip before ${selected.cutoff} if no money is on hold.")
                val next = visits.getOrNull(skip + 1)
                SectionTitle(
                    next?.let { "After the skip, visit ${skip + 2} of $total would be ${it.day}, ${it.hours}." }
                        ?: "The last visit would be ${kept.last().day}. No new date would be added.",
                )
                val left = if (kept.size == 1) "1 visit" else "${kept.size} visits"
                Note("$left would remain. The schedule would still end $lastDay.")
            }
        }
    }
    if (cents != null) {
        VisitCard {
            SectionTitle("Your budget")
            BudgetLine("Per visit", cents)
            BudgetLine("If all $total happen", cents * total)
            if (skipped != null) BudgetLine("With one skip", cents * (total - 1))
            BudgetLine("Charged today", 0L)
            Note("You and $name would still need to agree on the work, dates and price.")
        }
    }
    VisitCard {
        SectionTitle("Visit dates")
        visits.forEachIndexed { index, visit ->
            HorizontalDivider(color = PantopusColors.appBorder)
            val status = if (visit == skipped) "Skipped in preview" else "Proposed"
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                SectionTitle("Visit ${index + 1} · $status")
                Note(visit.day)
                Note(visit.hours)
            }
        }
    }
}

@Composable
private fun VisitRange(
    cadence: VisitCadence,
    visits: List<ProposedVisit>,
    kept: List<ProposedVisit>,
) {
    val first = kept.first()
    val total = visits.size
    val all = kept.size == total
    val count = if (all) "$total" else "${kept.size} of $total"
    val firstLabel = if (all) "First visit" else "Visit ${visits.indexOf(first) + 1} of $total"
    SectionTitle("${cadence.label} · $count visits")
    Note(if (kept.size == 1) first.day else "${first.day} to ${kept.last().day}")
    Note("$firstLabel · ${first.hours}")
}

@Composable
private fun VisitMenu(
    title: String,
    options: List<String>,
    onSelect: (Int) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Box {
        GhostButton(title, { open = true })
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            options.forEachIndexed { index, label ->
                DropdownMenuItem(
                    text = { Text(label) },
                    onClick = {
                        onSelect(index)
                        open = false
                    },
                )
            }
        }
    }
}

@Composable
private fun BudgetLine(
    label: String,
    cents: Long,
) {
    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Text(label, modifier = Modifier.weight(1f), style = PantopusTextStyle.body, color = PantopusColors.appTextSecondary)
        Text(
            NumberFormat.getCurrencyInstance(Locale.US).format(BigDecimal.valueOf(cents, 2)),
            style = PantopusTextStyle.body,
            color = PantopusColors.appText,
        )
    }
}

@Composable
private fun VisitCard(content: @Composable ColumnScope.() -> Unit) {
    Surface(shape = RoundedCornerShape(Radii.lg), color = PantopusColors.appSurface) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(Spacing.s4),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
            content = content,
        )
    }
}

@Composable
private fun SectionTitle(text: String) {
    Text(text, style = PantopusTextStyle.h3, color = PantopusColors.appText)
}

@Composable
private fun Note(text: String) {
    Text(text, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
}
