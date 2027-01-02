package app.pantopus.android.ui.screens.scheduling.bookings.moveday

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.scheduling.DayVisitDto
import app.pantopus.android.data.api.models.scheduling.SlotDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.scheduling._shared.DayStrip
import app.pantopus.android.ui.screens.scheduling._shared.SlotTimeList
import app.pantopus.android.ui.screens.scheduling.bookings.slotLocalDate
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/** "Which day?", any day: one that has passed still shows who answered. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun MoveDayField(
    day: LocalDate,
    enabled: Boolean,
    onDay: (LocalDate) -> Unit,
) {
    var picking by rememberSaveable { mutableStateOf(false) }
    CareCard {
        Column(modifier = Modifier.padding(start = Spacing.s4, end = Spacing.s4, top = Spacing.s3)) {
            Text("Which day?", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
            CareTextAction(
                VisitTime.day(day),
                { picking = true },
                Modifier.testTag("moveDay.day"),
                enabled = enabled,
                saidAs = "Which day? ${VisitTime.day(day)}",
            )
        }
    }
    if (!picking) return
    val state = rememberDatePickerState(initialSelectedDateMillis = day.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli())
    DatePickerDialog(
        onDismissRequest = { picking = false },
        confirmButton = {
            TextButton(onClick = {
                picking = false
                state.selectedDateMillis?.let { onDay(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate()) }
            }) { Text("Done") }
        },
        dismissButton = { TextButton(onClick = { picking = false }) { Text("Cancel") } },
    ) { DatePicker(state = state) }
}

/** The free times of one visit's own service and person. A tap on one takes it; nobody is asked yet. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun MoveDayTimeSheet(
    picking: PickingTime,
    onPick: (SlotDto) -> Unit,
    onRetry: (DayVisitDto) -> Unit,
    onClose: () -> Unit,
) = ModalBottomSheet(
    onDismissRequest = onClose,
    sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    containerColor = PantopusColors.appSurface,
    modifier = Modifier.sheetKeyboardRules().testTag("moveDay.pick"),
) {
    Column(
        modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = Spacing.s4, vertical = Spacing.s2),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                "Pick a new time",
                fontSize = 17.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                modifier = Modifier.semantics { heading() },
            )
            DealNote("${picking.visit.customer}, now ${VisitTime.dayTime(picking.visit.startAt)}")
        }
        when {
            picking.loading ->
                Shimmer(width = 320.dp, height = 220.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
            picking.problem != null -> {
                DealProblem(picking.problem)
                CareButton("Try again", { onRetry(picking.visit) }, Modifier.fillMaxWidth(), kind = CareButtonKind.Outlined)
            }
            picking.slots.isEmpty() -> DealNote("No open times in the next two months.")
            else -> FreeTimes(picking, onPick)
        }
    }
}

@Composable
private fun FreeTimes(
    picking: PickingTime,
    onPick: (SlotDto) -> Unit,
) {
    val byDay =
        remember(picking.slots) {
            picking.slots.groupBy { slotLocalDate(it)?.toEpochDay() }.entries.mapNotNull { (day, slots) -> day?.let { it to slots } }
                .toMap().toSortedMap()
        }
    // It opens on the day of the new time it has now.
    var pickedDay by rememberSaveable { mutableStateOf(VisitTime.dayOf(picking.shown)?.toEpochDay()) }
    val day = pickedDay?.takeIf { it in byDay } ?: byDay.keys.firstOrNull() ?: return
    DayStrip(days = byDay.keys.toList(), selected = day, accent = PantopusColors.primary600, onSelect = { pickedDay = it })
    Text(
        VisitTime.day(LocalDate.ofEpochDay(day)),
        fontSize = 15.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.appText,
    )
    val shown = VisitTime.instant(picking.shown)
    SlotTimeList(
        slots = byDay.getValue(day),
        selectedStart = byDay.getValue(day).firstOrNull { shown != null && VisitTime.instant(it.start) == shown }?.start,
        onSelect = onPick,
    )
}
