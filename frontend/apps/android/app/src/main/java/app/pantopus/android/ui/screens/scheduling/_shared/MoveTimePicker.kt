@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.scheduling._shared

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.scheduling.SlotDto
import app.pantopus.android.ui.screens.scheduling.bookings.PillarFilledButton
import app.pantopus.android.ui.screens.scheduling.bookings.dayChipLabels
import app.pantopus.android.ui.screens.scheduling.bookings.slotLocalDate
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

private val LONG_DAY: DateTimeFormatter = DateTimeFormatter.ofPattern("EEEE, MMMM d", Locale.US)
private val SHORT_DAY: DateTimeFormatter = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.US)

/** How much of the screen a sheet with [MoveTimePicker] takes, whatever a day has free: the days stay under the finger. */
const val MOVE_SHEET_HEIGHT = 0.9f

/** The days that have a time free, one of them chosen. [days] are epoch days. */
@Composable
fun DayStrip(
    days: List<Long>,
    selected: Long?,
    accent: Color,
    onSelect: (Long) -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        days.forEach { epoch ->
            val on = epoch == selected
            val (weekday, dayNum) = dayChipLabels(epoch)
            Column(
                modifier =
                    Modifier
                        .size(width = 48.dp, height = 58.dp)
                        .clip(RoundedCornerShape(Radii.lg))
                        .background(if (on) accent else PantopusColors.appSurface)
                        .then(
                            if (on) Modifier else Modifier.border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg)),
                        )
                        .clickable { onSelect(epoch) }
                        .semantics(mergeDescendants = true) {
                            contentDescription = LocalDate.ofEpochDay(epoch).format(LONG_DAY)
                            this.selected = on
                        },
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                Text(
                    text = weekday,
                    fontSize = 10.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = if (on) PantopusColors.appTextInverse else PantopusColors.appTextSecondary,
                )
                Text(
                    text = dayNum,
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Bold,
                    color = if (on) PantopusColors.appTextInverse else PantopusColors.appText,
                )
            }
        }
    }
}

/**
 * A customer moving their booking: a day, a time on it, then a button that names both. Nothing moves until the button
 * is pressed. The times scroll and the button stays in sight, so [modifier] gives it the height that is left.
 */
@Composable
fun MoveTimePicker(
    slots: List<SlotDto>,
    accent: Color,
    onMove: (SlotDto) -> Unit,
    modifier: Modifier = Modifier,
    moving: Boolean = false,
) {
    val byDay =
        remember(slots) {
            slots.mapNotNull { slot -> slotLocalDate(slot)?.let { it.toEpochDay() to slot } }
                .groupBy({ it.first }, { it.second })
                .toSortedMap()
        }
    var pickedDay by rememberSaveable { mutableStateOf<Long?>(null) }
    var pickedStart by rememberSaveable { mutableStateOf<String?>(null) }
    val day = pickedDay?.takeIf { it in byDay } ?: byDay.keys.firstOrNull() ?: return
    val times = byDay.getValue(day)
    // Only a time on the day that shows: what the button says is always on screen.
    val picked = times.firstOrNull { it.start == pickedStart }
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        DayStrip(days = byDay.keys.toList(), selected = day, accent = accent, onSelect = { pickedDay = it })
        Text(
            text = LocalDate.ofEpochDay(day).format(LONG_DAY),
            style = PantopusTextStyle.small,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
        )
        key(day) {
            SlotTimeList(
                slots = times,
                selectedStart = picked?.start,
                onSelect = { pickedStart = it.start },
                modifier = Modifier.weight(1f).verticalScroll(rememberScrollState()),
                accent = accent,
            )
        }
        PillarFilledButton(
            label = picked?.let { "Move to ${LocalDate.ofEpochDay(day).format(SHORT_DAY)} · ${slotTimeLabel(it)}" } ?: "Pick a time",
            accent = accent,
            onClick = { picked?.let(onMove) },
            modifier = Modifier.testTag("moveBooking"),
            leadingIcon = PantopusIcon.CalendarCheck.takeIf { picked != null },
            loading = moving,
            enabled = picked != null,
        )
    }
}
