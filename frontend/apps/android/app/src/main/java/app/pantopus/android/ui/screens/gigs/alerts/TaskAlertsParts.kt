package app.pantopus.android.ui.screens.gigs.alerts

import android.content.Context
import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import androidx.core.app.NotificationManagerCompat
import androidx.lifecycle.compose.LifecycleResumeEffect
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.CareTile
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.screens.plans.components.PlanChoice
import app.pantopus.android.ui.screens.plans.components.PlanChoiceGroup
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Spacing

@Composable
internal fun AlertHeading(
    text: String,
    isHeader: Boolean = true,
) = Text(
    text,
    fontSize = 15.sp,
    lineHeight = 20.sp,
    fontWeight = FontWeight.SemiBold,
    color = PantopusColors.appText,
    modifier = if (isHeader) Modifier.semantics { heading() } else Modifier,
)

@Composable
internal fun AlertLine(text: String) = Text(text, fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary)

@Composable
private fun AlertCard(
    tag: String,
    content: @Composable ColumnScope.() -> Unit,
) = CareCard(Modifier.testTag(tag)) {
    Column(modifier = Modifier.padding(Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s3), content = content)
}

/** Up to eight kinds, or any task. */
@Composable
internal fun AlertKindsCard(
    ui: TaskAlertsUi,
    onAny: () -> Unit,
    onKind: (String) -> Unit,
) = AlertCard("taskAlerts.kinds") {
    Column {
        AlertHeading("Pick the work you want")
        AlertLine("Up to ${TaskAlertsUi.MOST} kinds, or any task. We’ll let you know when something matches.")
    }
    PlanChoiceGroup(
        choices =
            listOf(PlanChoice(ANY, "Any task", enabled = !ui.busy)) +
                ui.offered.map { PlanChoice(it, TaskAlertKind.label(it), enabled = !ui.busy && (it in ui.kinds || !ui.isFull)) },
        isSelected = { if (it.id == ANY) ui.isAny else it.id in ui.kinds },
        onSelect = { if (it.id == ANY) onAny() else onKind(it.id) },
        multiSelect = true,
        tagPrefix = "taskAlerts.kind",
    )
    if (ui.isFull) AlertLine("That’s ${TaskAlertsUi.MOST}. Take one out to add another.")
}

@Composable
internal fun AlertAreaCard(
    ui: TaskAlertsUi,
    onArea: () -> Unit,
    onMiles: (Double) -> Unit,
) = AlertCard("taskAlerts.area") {
    val action = if (ui.center == null) "Choose" else "Change"
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        CareTile(PantopusIcon.MapPin, CareTone.Sky)
        Column(modifier = Modifier.weight(1f).semantics(mergeDescendants = true) {}) {
            AlertHeading(ui.center?.name ?: "Choose an area", isHeader = false)
            AlertLine("The center of your search")
        }
        CareTextAction(
            action,
            onArea,
            Modifier.testTag("taskAlerts.area.change"),
            enabled = !ui.busy,
            saidAs = "$action the center of your search",
        )
    }
    AlertHeading("Within")
    val miles = ui.offeredMiles.associateBy { "$it" }
    PlanChoiceGroup(
        choices = miles.map { (id, distance) -> PlanChoice(id, milesLabel(distance), enabled = !ui.busy) },
        isSelected = { miles[it.id] == ui.miles },
        onSelect = { miles[it.id]?.let(onMiles) },
        tagPrefix = "taskAlerts.within",
    )
}

/** Whether the phone says so, and what to know when it shows nothing from Pantopus. */
@Composable
internal fun AlertTellingCard(
    ui: TaskAlertsUi,
    onTells: (Boolean) -> Unit,
) = AlertCard("taskAlerts.telling") {
    val context = LocalContext.current
    var isSilenced by remember { mutableStateOf(false) }
    LifecycleResumeEffect(context) {
        isSilenced = !context.showsNotifications()
        onPauseOrDispose { }
    }
    AlertHeading("How we tell you")
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .toggleable(ui.tells, enabled = !ui.busy, role = Role.Switch, onValueChange = onTells)
                .testTag("taskAlerts.notify"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            AlertHeading("Notifications", isHeader = false)
            AlertLine("In Pantopus and on your phone")
        }
        Switch(
            checked = ui.tells,
            onCheckedChange = null,
            enabled = !ui.busy,
            colors = SwitchDefaults.colors(checkedTrackColor = PantopusColors.primary600, checkedThumbColor = Color.White),
            modifier = Modifier.clearAndSetSemantics {},
        )
    }
    if (ui.tells && isSilenced) {
        Text(
            "Notifications are off for Pantopus in your phone’s settings. You’ll find matches in Pantopus.",
            fontSize = 14.sp,
            lineHeight = 20.sp,
            color = PantopusColors.warning,
        )
        CareTextAction("Open Settings", { context.openNotificationSettings() }, Modifier.testTag("taskAlerts.settings"))
    }
}

/** One alert as a whole: "Handyman and Moving", "25 mi · Paused". */
@Composable
internal fun TaskAlertRow(
    alert: TaskAlert,
    enabled: Boolean,
    onEdit: () -> Unit,
    onNotify: (Boolean) -> Unit,
) = CareCard {
    Row(modifier = Modifier.padding(Spacing.s4), horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        CareTile(if (alert.isOn) PantopusIcon.Bell else PantopusIcon.BellOff, CareTone.Muted)
        Column(modifier = Modifier.weight(1f)) {
            AlertHeading(alert.title, isHeader = false)
            AlertLine(alert.line)
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s4)) {
                // More kinds than one alert can hold, saved one by one: they are changed in Saved.
                if (alert.searches.size <= TaskAlertsUi.MOST) {
                    CareTextAction("Edit", onEdit, enabled = enabled, saidAs = "Edit ${alert.title}")
                }
                val turn = if (alert.isOn) "Pause" else "Resume"
                CareTextAction(turn, { onNotify(!alert.isOn) }, enabled = enabled, saidAs = "$turn ${alert.title}")
            }
        }
    }
}

private fun Context.showsNotifications(): Boolean =
    runCatching { NotificationManagerCompat.from(this).areNotificationsEnabled() }.getOrDefault(true)

private fun Context.openNotificationSettings() {
    runCatching {
        startActivity(
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }
}

/** The choice beside the kinds; no kind has this name. */
private const val ANY = "any"
