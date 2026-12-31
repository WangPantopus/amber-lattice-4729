@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.businesses.mail_offers.ResultsRow
import app.pantopus.android.ui.screens.businesses.mail_offers.Rule
import app.pantopus.android.ui.screens.businesses.mail_offers.hugeText
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

/** Closed when Completed is left or the orders can't be read; read again when a finished order changes. */
@Composable
internal fun DayCountFollows(
    ui: BusinessOrdersUi,
    count: BusinessDayCountViewModel = hiltViewModel(),
) {
    val left = ui.tab != OrdersQueueTab.Completed || ui.failed != null
    LaunchedEffect(left) { if (left) count.close() }
    LaunchedEffect(ui.closed) { count.readAgain() }
}

/** One pickup day counted: a line that opens, the day, and the server's own title, rows and note. */
@Composable
internal fun BusinessDayCount(count: BusinessDayCountViewModel = hiltViewModel()) {
    val ui by count.ui.collectAsStateWithLifecycle()
    val shape = RoundedCornerShape(Radii.xl)
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape),
    ) {
        DayCountHeader(ui.open, count::toggle)
        if (ui.open) {
            Rule()
            DayRead(ui, count)
        }
    }
}

@Composable
private fun DayCountHeader(
    open: Boolean,
    onToggle: () -> Unit,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        modifier =
            Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button, onClickLabel = if (open) "Close it" else "Open it", onClick = onToggle)
                .semantics { stateDescription = if (open) "Open" else "Closed" }
                .heightIn(min = 48.dp)
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3)
                .testTag("businessOrders.dayCount"),
    ) {
        Text(
            "Count one pickup day",
            color = PantopusColors.appText,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.weight(1f),
        )
        PantopusIconImage(
            icon = if (open) PantopusIcon.ChevronUp else PantopusIcon.ChevronDown,
            contentDescription = null,
            size = 16.dp,
            tint = PantopusColors.appTextSecondary,
        )
    }
}

@Composable
private fun DayRead(
    ui: BusinessDayCountUi,
    count: BusinessDayCountViewModel,
) {
    var picking by rememberSaveable { mutableStateOf(false) }
    val shown = ui.day
    val today = ui.today
    Column(
        // A label and its number stay close on a wide card.
        modifier = Modifier.widthIn(max = 448.dp).fillMaxWidth().padding(horizontal = Spacing.s4, vertical = Spacing.s3),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        if (shown != null && today != null) DayField(shown) { picking = true }
        val failure = ui.failure
        val answer = ui.answer
        when {
            failure != null -> {
                Text(
                    failure,
                    color = PantopusColors.appText,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                )
                CommerceButton(
                    title = "Try again",
                    onClick = { count.read() },
                    style = CommerceButtonStyle.Outline,
                    modifier = Modifier.testTag("businessOrders.dayCount.retry"),
                )
            }
            answer != null -> {
                Text(
                    answer.title,
                    color = PantopusColors.appText,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.semantics { heading() },
                )
                answer.rows.forEach { ResultsRow(it) }
                Text(answer.note, color = PantopusColors.appTextSecondary, fontSize = 12.5.sp, lineHeight = 18.sp)
            }
            else ->
                Column(
                    verticalArrangement = Arrangement.spacedBy(Spacing.s2),
                    modifier = Modifier.clearAndSetSemantics { contentDescription = "Loading" },
                ) {
                    repeat(3) { Shimmer(height = 18.dp, modifier = Modifier.fillMaxWidth()) }
                }
        }
    }
    if (picking && shown != null && today != null) {
        PickDay(
            shown = shown,
            latest = today,
            onPick = {
                picking = false
                count.pick(it)
            },
            onDismiss = { picking = false },
        )
    }
}

/** "Pickup day" and the day, which opens the calendar; one under the other at the largest text sizes. */
@Composable
private fun DayField(
    day: LocalDate,
    onOpen: () -> Unit,
) {
    val words = DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).format(day)
    val field: @Composable () -> Unit = {
        // The button says both to TalkBack.
        Text("Pickup day", color = PantopusColors.appText, fontSize = 14.sp, modifier = Modifier.clearAndSetSemantics {})
        CommerceButton(
            title = words,
            onClick = onOpen,
            style = CommerceButtonStyle.Outline,
            icon = PantopusIcon.Calendar,
            modifier = Modifier.semantics { contentDescription = "Pickup day, $words" }.testTag("businessOrders.dayCount.day"),
        )
    }
    if (hugeText()) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) { field() }
    } else {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) { field() }
    }
}

/** A calendar with no day after the shop's today. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PickDay(
    shown: LocalDate,
    latest: LocalDate,
    onPick: (LocalDate) -> Unit,
    onDismiss: () -> Unit,
) {
    val upToToday =
        remember(latest) {
            object : SelectableDates {
                override fun isSelectableDate(utcTimeMillis: Long): Boolean = !utcDay(utcTimeMillis).isAfter(latest)

                override fun isSelectableYear(year: Int): Boolean = year <= latest.year
            }
        }
    val state =
        rememberDatePickerState(
            initialSelectedDateMillis = shown.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
            selectableDates = upToToday,
        )
    DatePickerDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            TextButton(onClick = { state.selectedDateMillis?.let { onPick(utcDay(it)) } ?: onDismiss() }) { Text("Choose") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    ) {
        DatePicker(state = state)
    }
}

/** The calendar counts its days as midnights in UTC. */
private fun utcDay(millis: Long): LocalDate = Instant.ofEpochMilli(millis).atZone(ZoneOffset.UTC).toLocalDate()
