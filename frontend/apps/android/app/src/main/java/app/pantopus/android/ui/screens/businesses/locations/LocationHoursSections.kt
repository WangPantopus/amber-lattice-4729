@file:Suppress("PackageNaming", "MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.businesses.locations

import android.app.TimePickerDialog
import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.businesses.BusinessSpecialHoursDto
import app.pantopus.android.ui.components.FutureDatePickerDialog
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.businesses.money.MoneyCard
import app.pantopus.android.ui.screens.businesses.money.MoneySectionHeader
import app.pantopus.android.ui.screens.businesses.money.MoneySegmented
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

private val DAY_LABEL = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.US)
private val MONDAY_TO_FRIDAY = listOf(1, 2, 3, 4, 5)
private val EVERY_DAY = (0..6).toList()

/** The week: each day open or closed, with up to three open times (lunch and dinner, say). */
@Composable
internal fun LocationHoursSection(
    ui: LocationEditorUi,
    viewModel: BusinessLocationEditorViewModel,
) {
    MoneySectionHeader(title = "Weekly hours")
    MoneyCard(modifier = Modifier.testTag("locationEditor.hours")) {
        ui.week.forEachIndexed { index, day ->
            DayEditor(day = day, enabled = ui.canEditHours && !ui.savingHours, viewModel = viewModel)
            if (index != ui.week.lastIndex) HorizontalDivider(color = PantopusColors.appBorderSubtle)
        }
    }
    ui.hoursError?.let {
        Text(
            it,
            color = PantopusColors.error,
            fontSize = 13.sp,
            modifier = Modifier.padding(top = Spacing.s2).testTag("locationEditor.hoursError"),
        )
    }
    if (ui.hoursDirty) {
        PrimaryButton(
            title = "Save hours",
            onClick = viewModel::saveHours,
            isLoading = ui.savingHours,
            modifier = Modifier.fillMaxWidth().padding(top = Spacing.s3).testTag("locationEditor.saveHours"),
        )
    }
}

@Composable
private fun DayEditor(
    day: LocationDay,
    enabled: Boolean,
    viewModel: BusinessLocationEditorViewModel,
) {
    val name = LocationWeek.name(day.day)
    Column(modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s1)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(modifier = Modifier.weight(1f)) {
                Text(name, color = PantopusColors.appText, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                if (day.shifts.isEmpty()) {
                    Text(if (day.closed) "Closed" else "Not set", color = PantopusColors.appTextSecondary, fontSize = 12.sp)
                }
            }
            Switch(
                checked = day.shifts.isNotEmpty(),
                enabled = enabled,
                onCheckedChange = { viewModel.setOpen(day.day, it) },
                colors = SwitchDefaults.colors(checkedTrackColor = PantopusColors.business, checkedThumbColor = Color.White),
                modifier = Modifier.testTag("locationEditor.open.${day.day}").semantics { contentDescription = "$name open" },
            )
        }
        day.shifts.forEachIndexed { index, shift ->
            ShiftRow(
                shift = shift,
                name = name,
                tag = "locationEditor.shift.${day.day}.$index",
                enabled = enabled,
                onChange = { viewModel.changeShift(day.day, index, it) },
                onRemove = { viewModel.removeShift(day.day, index) }.takeIf { enabled && day.shifts.size > 1 },
            )
        }
        if (enabled && day.shifts.isNotEmpty()) {
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                if (day.shifts.size < LocationWeek.SHIFTS_A_DAY) {
                    LocationLink("Add hours", "locationEditor.addShift.${day.day}", onClick = { viewModel.addShift(day.day) })
                }
                if (day.day == 1) {
                    val copyTo = { days: List<Int> -> viewModel.copyTo(day.day, days) }
                    LocationLink("Copy to weekdays", "locationEditor.copyWeekdays", onClick = { copyTo(MONDAY_TO_FRIDAY) })
                    LocationLink("Copy to every day", "locationEditor.copyAll", onClick = { copyTo(EVERY_DAY) })
                }
            }
        }
    }
}

@Composable
private fun ShiftRow(
    shift: LocationShift,
    name: String,
    tag: String,
    enabled: Boolean,
    onChange: (LocationShift) -> Unit,
    onRemove: (() -> Unit)?,
) {
    val context = LocalContext.current
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        TimeButton(LocationWeek.label(shift.open), "$name opens", "$tag.open", enabled) {
            context.pickTime(shift.open) { onChange(shift.copy(open = it)) }
        }
        Text("to", color = PantopusColors.appTextSecondary, fontSize = 13.sp)
        TimeButton(LocationWeek.label(shift.close), "$name closes", "$tag.close", enabled) {
            context.pickTime(shift.close) { onChange(shift.copy(close = it)) }
        }
        if (shift.close < shift.open) Text("next day", color = PantopusColors.appTextSecondary, fontSize = 12.sp)
        Box(modifier = Modifier.weight(1f))
        onRemove?.let {
            Box(
                modifier =
                    Modifier
                        .size(44.dp)
                        .clickable(role = Role.Button, onClick = it)
                        .semantics { contentDescription = "Remove these hours on $name" }
                        .testTag("$tag.remove"),
                contentAlignment = Alignment.Center,
            ) {
                PantopusIconImage(icon = PantopusIcon.X, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextSecondary)
            }
        }
    }
}

@Composable
private fun TimeButton(
    text: String,
    label: String,
    tag: String,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .heightIn(min = 44.dp)
                .clickable(role = Role.Button, enabled = enabled, onClick = onClick)
                .semantics { contentDescription = "$label $text" }
                .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = text,
            color = PantopusColors.appText,
            fontSize = 13.5.sp,
            fontWeight = FontWeight.SemiBold,
            modifier =
                Modifier
                    .clip(RoundedCornerShape(Radii.sm))
                    .background(PantopusColors.appSurfaceSunken)
                    .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.sm))
                    .padding(horizontal = Spacing.s3, vertical = 7.dp),
        )
    }
}

private fun Context.pickTime(
    minutes: Int,
    onPicked: (Int) -> Unit,
) = TimePickerDialog(this, { _, hour, minute -> onPicked(hour * 60 + minute) }, (minutes / 60) % 24, minutes % 60, false).show()

/** The days ahead that don't follow the week: closed, or hours of their own. */
@Composable
internal fun LocationHolidaySection(
    ui: LocationEditorUi,
    viewModel: BusinessLocationEditorViewModel,
) {
    MoneySectionHeader(
        title = "Holiday hours",
        actionLabel = "Add".takeIf { ui.canEditHours },
        onAction = viewModel::addHoliday,
        modifier = Modifier.testTag("locationEditor.holidays"),
    )
    MoneyCard {
        if (ui.holidays.isEmpty()) {
            Text(
                "Closed for a holiday, or open other hours? Add the day and your page says so from 30 days ahead.",
                color = PantopusColors.appTextSecondary,
                fontSize = 12.5.sp,
            )
        }
        ui.holidays.forEach { row -> HolidayRow(row, onOpen = { viewModel.openHoliday(row) }.takeIf { ui.canEditHours }) }
        if (ui.canEditHours) LocationLink("Add a day", "locationEditor.addHoliday", onClick = viewModel::addHoliday)
    }
}

@Composable
private fun HolidayRow(
    row: BusinessSpecialHoursDto,
    onOpen: (() -> Unit)?,
) {
    val date = runCatching { LocalDate.parse(row.date.take(10)) }.getOrNull()
    val open = LocationWeek.minutes(row.openTime)
    val close = LocationWeek.minutes(row.closeTime)
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 44.dp)
                .then(if (onOpen != null) Modifier.clickable(role = Role.Button, onClick = onOpen) else Modifier)
                .testTag("locationEditor.holiday.${row.date.take(10)}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(date?.format(DAY_LABEL) ?: row.date, color = PantopusColors.appText, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            row.label?.takeIf { it.isNotBlank() }?.let { Text(it, color = PantopusColors.appTextSecondary, fontSize = 12.sp) }
        }
        Text(
            text =
                when {
                    row.isClosed == true -> "Closed"
                    open != null && close != null -> "${LocationWeek.label(open)} to ${LocationWeek.label(close)}"
                    else -> "Usual hours"
                },
            color = PantopusColors.appTextStrong,
            fontSize = 13.sp,
        )
        if (onOpen != null) {
            PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextMuted)
        }
    }
}

/** Adds a holiday (one day, or every day up to another), or changes a saved one. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun HolidayHoursSheet(
    draft: HolidayDraft,
    viewModel: BusinessLocationEditorViewModel,
) {
    var picksFrom by remember { mutableStateOf(false) }
    var picksTo by remember { mutableStateOf(false) }
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = viewModel::closeHoliday,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .imePadding()
                    .navigationBarsPadding()
                    .padding(horizontal = Spacing.s4)
                    .padding(bottom = Spacing.s5)
                    .testTag("holidaySheet"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Text(
                if (draft.id == null) "Holiday hours" else "Change holiday hours",
                color = PantopusColors.appText,
                fontSize = 17.sp,
                fontWeight = FontWeight.Bold,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalAlignment = Alignment.CenterVertically) {
                TimeButton(draft.from?.format(DAY_LABEL) ?: "Pick a day", "Day", "holidaySheet.from", !draft.saving) { picksFrom = true }
                // A saved day is one row of its own; only a new one can run over several.
                if (draft.id == null && draft.from != null) {
                    Text("to", color = PantopusColors.appTextSecondary, fontSize = 13.sp)
                    TimeButton((draft.to ?: draft.from).format(DAY_LABEL), "Last day", "holidaySheet.to", !draft.saving) { picksTo = true }
                }
            }
            PantopusTextField(
                label = "What it's for",
                value = draft.label,
                onValueChange = { text -> viewModel.editHoliday { it.copy(label = text.take(100)) } },
                placeholder = "Christmas Day",
                fieldTestTag = "holidaySheet.label",
            )
            MoneySegmented(
                options = HolidayKind.entries.map { it.label },
                selectedIndex = draft.kind.ordinal,
                onSelect = { index -> viewModel.editHoliday { it.copy(kind = HolidayKind.entries[index]) } },
                testTagPrefix = "holidaySheet.kind",
            )
            if (draft.kind == HolidayKind.OwnHours) {
                ShiftRow(
                    shift = draft.shift,
                    name = "This day",
                    tag = "holidaySheet.shift",
                    enabled = !draft.saving,
                    onChange = { shift -> viewModel.editHoliday { it.copy(shift = shift) } },
                    onRemove = null,
                )
            }
            draft.error?.let { Text(it, color = PantopusColors.error, fontSize = 13.sp, modifier = Modifier.testTag("holidaySheet.error")) }
            PrimaryButton(
                title = "Save",
                onClick = viewModel::saveHoliday,
                isLoading = draft.saving,
                isEnabled = draft.from != null,
                modifier = Modifier.fillMaxWidth().testTag("holidaySheet.save"),
            )
            if (draft.id != null) {
                TextButton(
                    onClick = viewModel::removeHoliday,
                    enabled = !draft.saving,
                    modifier = Modifier.fillMaxWidth().testTag("holidaySheet.remove"),
                ) {
                    Text("Remove this day", color = PantopusColors.error, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
    if (picksFrom) {
        FutureDatePickerDialog(
            initial = draft.from,
            onSelect = { date ->
                picksFrom = false
                viewModel.editHoliday { it.copy(from = date, to = it.to?.takeIf { to -> to.isAfter(date) }) }
            },
            onDismiss = { picksFrom = false },
            confirmLabel = "Done",
        )
    }
    if (picksTo) {
        FutureDatePickerDialog(
            initial = draft.to ?: draft.from,
            onSelect = { date ->
                picksTo = false
                viewModel.editHoliday { it.copy(to = date) }
            },
            onDismiss = { picksTo = false },
            earliest = draft.from,
            confirmLabel = "Done",
        )
    }
}
