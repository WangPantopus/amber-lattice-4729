@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions")

package app.pantopus.android.ui.screens.orders

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.orders.OrderReminderDto
import app.pantopus.android.ui.components.FutureDatePickerDialog
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.time.LocalDate

private val OFTEN = listOf(7 to "Every week", 14 to "Every two weeks", 28 to "Every four weeks")

/** In the server's order: 1 is Monday. */
private val DAY_NAMES = listOf("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")

/**
 * "Remind me to order this again" under the order's buttons, on an order that was picked up: how often, which day and until
 * when; then skip once, pause, change or end. The words and the states are docs/product/order-again-reminder/api.md, the same
 * as on the web and the iPhone.
 */
@Composable
internal fun OrderReminderCard(
    viewModel: OrderReminderViewModel,
    onOpenOrder: (orderId: String) -> Unit,
    onOpenTakenCare: () -> Unit,
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val answer = ui.shown ?: return
    var asksEnd by rememberSaveable { mutableStateOf(false) }
    CommerceCard(modifier = Modifier.testTag("orderReminder")) {
        Heading(choose = if (answer.reminder == null && !ui.choosing) viewModel::choose else null)
        if (ui.choosing) {
            Form(ui, viewModel, onOpenOrder)
        } else {
            val reminder = answer.reminder
            if (reminder != null) {
                Standing(reminder, answer.everythingPaused, ui.busy, viewModel, onOpenTakenCare, onEnd = { asksEnd = true })
            } else if (ui.ended) {
                Words("That was the last one.", commercePalette.textSecondary)
            }
            Refusal(ui, viewModel::tryAgain)
            Five(ui.five, onOpenOrder)
        }
    }
    if (asksEnd) {
        AlertDialog(
            onDismissRequest = { asksEnd = false },
            title = { Text("End this reminder?") },
            text = { Text("Pantopus won’t remind you to order this again.") },
            confirmButton = {
                TextButton(
                    onClick = {
                        asksEnd = false
                        viewModel.end()
                    },
                    modifier = Modifier.testTag("orderReminder.end.confirm"),
                ) { Text("End it", color = PantopusColors.error) }
            },
            dismissButton = { TextButton(onClick = { asksEnd = false }) { Text("Keep it") } },
        )
    }
}

@Composable
private fun Heading(choose: (() -> Unit)?) {
    val title: @Composable (Modifier) -> Unit = { modifier ->
        Row(modifier = modifier, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            PantopusIconImage(icon = PantopusIcon.Bell, contentDescription = null, size = 18.dp, tint = commercePalette.accent)
            Text(
                text = "Remind me to order this again",
                color = commercePalette.text,
                fontSize = 16.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.semantics { heading() },
            )
        }
    }
    val button: @Composable () -> Unit = {
        choose?.let {
            CommerceButton(
                title = "Choose",
                onClick = it,
                style = CommerceButtonStyle.Outline,
                minHeight = 44.dp,
                modifier = Modifier.testTag("orderReminder.choose"),
            )
        }
    }
    // At the largest text sizes "Choose" goes under the title.
    if (largestText) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            title(Modifier.fillMaxWidth())
            button()
        }
    } else {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
            title(Modifier.weight(1f))
            button()
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
@Suppress("LongParameterList")
private fun Standing(
    reminder: OrderReminderDto,
    everythingPaused: Boolean,
    busy: Boolean,
    viewModel: OrderReminderViewModel,
    onOpenTakenCare: () -> Unit,
    onEnd: () -> Unit,
) {
    val stopped = reminder.isPaused || everythingPaused
    Column(
        modifier = Modifier.semantics(mergeDescendants = true) {},
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Words(reminder.line, commercePalette.text)
        Words(
            reminder.nextLine,
            if (stopped) commercePalette.text else commercePalette.textSecondary,
            weight = if (stopped) FontWeight.SemiBold else FontWeight.Normal,
        )
    }
    if (everythingPaused) LinkButton("Open Taken care of", "takenCare", onClick = onOpenTakenCare)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        val change: @Composable (String, String, () -> Unit, CommerceButtonStyle) -> Unit = { title, tag, onClick, style ->
            CommerceButton(
                title = title,
                onClick = onClick,
                style = style,
                enabled = !busy,
                minHeight = 44.dp,
                modifier = Modifier.testTag("orderReminder.$tag"),
            )
        }
        if (reminder.isPaused) {
            change("Resume", "resume", viewModel::resume, CommerceButtonStyle.Outline)
        } else {
            change("Skip once", "skip", viewModel::skip, CommerceButtonStyle.Outline)
            change("Pause", "pause", viewModel::pause, CommerceButtonStyle.Outline)
        }
        change("Change", "change", viewModel::choose, CommerceButtonStyle.Outline)
        change("End", "end", onEnd, CommerceButtonStyle.Danger)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Form(
    ui: OrderReminderUi,
    viewModel: OrderReminderViewModel,
    onOpenOrder: (String) -> Unit,
) {
    HorizontalDivider(color = commercePalette.border)
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Label("How often")
        FlowRow(
            modifier = Modifier.selectableGroup(),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            OFTEN.forEach { (days, words) ->
                CommerceChip(
                    text = words,
                    selected = ui.every == days,
                    onClick = { viewModel.every(days) },
                    filled = false,
                    modifier = Modifier.testTag("orderReminder.every.$days"),
                )
            }
        }
    }
    Day(ui.weekday, viewModel::day)
    Until(ui, viewModel::until)
    Column(modifier = Modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Words(ui.firstLine, commercePalette.text, weight = FontWeight.SemiBold)
        Words("One notice each time. Nothing is ordered by itself.", commercePalette.textSecondary)
    }
    Refusal(ui, viewModel::tryAgain)
    CommerceButton(
        title =
            when {
                ui.problem?.code != "REMINDER_CHANGED" -> "Remind me"
                ui.shown?.reminder == null -> "Restart reminder"
                else -> "Apply my changes"
            },
        onClick = viewModel::remind,
        loading = ui.busy,
        modifier = Modifier.fillMaxWidth().testTag("orderReminder.remind"),
    )
    LinkButton("Cancel", "cancel", Modifier.fillMaxWidth(), viewModel::cancel)
    Five(ui.five, onOpenOrder)
}

/** A label beside what is chosen; one above the other at the largest text sizes. */
@Composable
private fun Field(
    label: String,
    content: @Composable () -> Unit,
) {
    if (largestText) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            Label(label)
            content()
        }
    } else {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            Label(label, Modifier.weight(1f))
            content()
        }
    }
}

@Composable
private fun Day(
    weekday: Int,
    onDay: (Int) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    val chosen = DAY_NAMES[(weekday - 1).coerceIn(0, DAY_NAMES.lastIndex)]
    Field("Day") {
        Box {
            CommerceButton(
                title = chosen,
                onClick = { open = true },
                style = CommerceButtonStyle.Outline,
                icon = PantopusIcon.ChevronDown,
                minHeight = 44.dp,
                modifier = Modifier.testTag("orderReminder.day").semantics { contentDescription = "Day, $chosen" },
            )
            DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                DAY_NAMES.forEachIndexed { index, name ->
                    DropdownMenuItem(
                        text = { Text(name) },
                        onClick = {
                            open = false
                            onDay(index + 1)
                        },
                        modifier = Modifier.testTag("orderReminder.day.${index + 1}"),
                    )
                }
            }
        }
    }
}

@Composable
private fun Until(
    ui: OrderReminderUi,
    onUntil: (String) -> Unit,
) {
    var picking by rememberSaveable { mutableStateOf(false) }
    val aboutEnd = ui.problem?.isAboutEnd == true
    val chosen = runCatching { LocalDate.parse(ui.chosenEnd) }.getOrNull()
    Field("Until") {
        val ring =
            if (aboutEnd) {
                Modifier.border(1.dp, CommerceTone.Bad.colors().ink, RoundedCornerShape(Radii.lg))
            } else {
                Modifier
            }
        val words = reminderDay(ui.chosenEnd)
        CommerceButton(
            title = words,
            onClick = { picking = true },
            style = CommerceButtonStyle.Outline,
            icon = PantopusIcon.CalendarDays,
            minHeight = 44.dp,
            modifier = ring.testTag("orderReminder.until").semantics { contentDescription = "Until, $words" },
        )
    }
    if (picking) {
        FutureDatePickerDialog(
            initial = chosen,
            onSelect = {
                picking = false
                onUntil(it.toString())
            },
            onDismiss = { picking = false },
            earliest = ui.firstDate?.let { runCatching { LocalDate.parse(it) }.getOrNull() },
            latest = runCatching { LocalDate.parse(ui.latestEnd) }.getOrNull(),
            confirmLabel = "Done",
        )
    }
}

@Composable
private fun Refusal(
    ui: OrderReminderUi,
    onRetry: () -> Unit,
) {
    val problem = ui.problem ?: return
    Column {
        Words(
            problem.words,
            CommerceTone.Bad.colors().ink,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive }.testTag("orderReminder.problem"),
        )
        // Over the form, "this is how it stands now" needs the lines themselves.
        if (ui.choosing && problem.code == "REMINDER_CHANGED") {
            val reminder = ui.shown?.reminder
            Words(reminder?.line ?: "This reminder has ended.", commercePalette.text)
            reminder?.let { Words(it.nextLine, commercePalette.text) }
        }
        if (problem.canRetry) LinkButton("Try again", "retry", enabled = !ui.busy, onClick = onRetry)
    }
}

/** The five there are, with the refusal at five: each leads to its order. */
@Composable
private fun Five(
    five: List<OrderReminderDto>,
    onOpenOrder: (String) -> Unit,
) {
    if (five.isEmpty()) return
    Column {
        five.forEach { one ->
            HorizontalDivider(color = commercePalette.border)
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clickable(role = Role.Button) { onOpenOrder(one.orderId) }
                        .heightIn(min = 48.dp)
                        .padding(vertical = Spacing.s2),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
            ) {
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Words(one.shopName ?: "a shop", commercePalette.accent, weight = FontWeight.SemiBold)
                    one.what?.let { Words(it, commercePalette.text) }
                    Words(one.line, commercePalette.textSecondary)
                }
                PantopusIconImage(
                    icon = PantopusIcon.ChevronRight,
                    contentDescription = null,
                    size = 16.dp,
                    tint = commercePalette.textSecondary,
                )
            }
        }
    }
}

@Composable
private fun Words(
    text: String,
    color: Color,
    modifier: Modifier = Modifier,
    weight: FontWeight = FontWeight.Normal,
) = Text(text = text, color = color, fontSize = 14.sp, lineHeight = 19.sp, fontWeight = weight, modifier = modifier)

@Composable
private fun Label(
    text: String,
    modifier: Modifier = Modifier,
) = Words(text, commercePalette.text, modifier, FontWeight.SemiBold)

@Composable
private fun LinkButton(
    title: String,
    tag: String,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
    enabled: Boolean = true,
) = TextButton(onClick = onClick, enabled = enabled, modifier = modifier.testTag("orderReminder.$tag")) {
    Text(title, color = commercePalette.accent, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
}
