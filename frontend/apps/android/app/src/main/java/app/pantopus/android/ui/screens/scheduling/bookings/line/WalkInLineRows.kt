package app.pantopus.android.ui.screens.scheduling.bookings.line

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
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
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.scheduling.LinePersonDto
import app.pantopus.android.data.api.models.scheduling.WalkInLineDto
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.screens.plans.components.PlanChoice
import app.pantopus.android.ui.screens.plans.components.PlanChoiceGroup
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

@Composable
internal fun LineNote(
    text: String,
    modifier: Modifier = Modifier,
) = Text(text, fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary, modifier = modifier)

@Composable
internal fun LineTitle(
    text: String,
    modifier: Modifier = Modifier,
) = Text(
    text,
    fontSize = 15.sp,
    lineHeight = 20.sp,
    fontWeight = FontWeight.SemiBold,
    color = PantopusColors.appText,
    modifier = modifier,
)

/** "3 waiting, about 25 min", the day and its clock, and who is being served. */
@Composable
internal fun LineNowCard(
    line: WalkInLineDto,
    onOpenBooking: (String) -> Unit,
) = CareCard(Modifier.testTag("walkInLine.now")) {
    Column(modifier = Modifier.padding(vertical = Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        Text(
            line.headline,
            fontSize = 22.sp,
            lineHeight = 28.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
            modifier =
                Modifier.padding(horizontal = Spacing.s4).semantics {
                    heading()
                    liveRegion = LiveRegionMode.Polite
                },
        )
        LineNote(
            if (line.wait.setByShop) "You set this wait for today." else "A guess from today’s free times.",
            Modifier.padding(horizontal = Spacing.s4),
        )
        LineFact(line.dayText, line.nowText)
        line.served.forEach { visit ->
            LineFact(
                visit.host?.let { "With $it" } ?: "Being served",
                "${visit.name}, since ${visit.sinceText}",
                Modifier.testTag("walkInLine.with.${visit.bookingId}"),
            ) { onOpenBooking(visit.bookingId) }
        }
    }
}

@Composable
private fun LineFact(
    title: String,
    value: String,
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
) = Row(
    modifier =
        modifier
            .fillMaxWidth()
            .then(if (onClick == null) Modifier else Modifier.clickable(role = Role.Button, onClick = onClick).heightIn(min = 48.dp))
            .padding(horizontal = Spacing.s4, vertical = Spacing.s1)
            .semantics(mergeDescendants = true) {},
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
) {
    Text(title, fontSize = 15.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary, modifier = Modifier.weight(1f))
    Text(
        value,
        fontSize = 15.sp,
        lineHeight = 20.sp,
        textAlign = TextAlign.End,
        color = if (onClick == null) PantopusColors.appText else PantopusColors.primary600,
        modifier = Modifier.weight(1f),
    )
}

/** "Beard trim, joined 1:48" */
internal val LinePersonDto.line: String get() = listOfNotNull(service, "joined $joinedText").joinToString(", ")

@Composable
internal fun LinePersonRow(
    person: LinePersonDto,
    enabled: Boolean,
    onClick: () -> Unit,
) = Row(
    modifier =
        Modifier
            .fillMaxWidth()
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .heightIn(min = 60.dp)
            .padding(horizontal = Spacing.s4, vertical = Spacing.s3)
            .testTag("walkInLine.person.${person.number}"),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
) {
    Box(
        modifier = Modifier.defaultMinSize(34.dp, 34.dp).clip(CircleShape).background(PantopusColors.appSurfaceSunken).padding(6.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text("${person.number}", fontSize = 14.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appTextStrong)
    }
    Column(modifier = Modifier.weight(1f)) {
        LineTitle(person.name)
        LineNote(person.line)
    }
    if (person.state == "here") {
        Text(
            "Here",
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.success,
            modifier = Modifier.clip(CircleShape).background(PantopusColors.successBg).padding(horizontal = 10.dp, vertical = 3.dp),
        )
    }
}

// ─── The day's settings ───────────────────────────────────────────────────────

@Composable
internal fun LineWaitCard(
    ui: WalkInLineUi,
    onSet: (Int?) -> Unit,
) = CareCard(Modifier.testTag("walkInLine.wait")) {
    Column(modifier = Modifier.padding(Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        LineTitle("Change the wait", Modifier.semantics { heading() })
        // No number: the server works it out.
        val waits = ui.offeredWaits.associateBy { "$it" }
        PlanChoiceGroup(
            choices =
                waits.map { (id, minutes) -> PlanChoice(id, "$minutes min", enabled = !ui.busy) } +
                    PlanChoice("auto", "Work it out", enabled = !ui.busy),
            isSelected = { waits[it.id] == ui.chosenWait },
            onSelect = { onSet(waits[it.id]) },
            tagPrefix = "walkInLine.wait",
        )
    }
}

/** The whole card is the switch. */
@Composable
internal fun LineOpenCard(
    open: Boolean,
    enabled: Boolean,
    onChange: (Boolean) -> Unit,
) = CareCard {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .toggleable(open, enabled = enabled, role = Role.Switch, onValueChange = onChange)
                .padding(Spacing.s4)
                .testTag("walkInLine.open"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            LineTitle(if (open) "Line is open" else "Line is closed for today")
            LineNote(if (open) "You can add people who come in" else "Nobody new can join. Whoever waits keeps their place.")
        }
        Switch(
            checked = open,
            onCheckedChange = null,
            enabled = enabled,
            colors = SwitchDefaults.colors(checkedTrackColor = PantopusColors.primary600, checkedThumbColor = Color.White),
            modifier = Modifier.clearAndSetSemantics {},
        )
    }
}

@Composable
internal fun LineAddRow(
    hasServices: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
) = CareCard {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clickable(enabled = enabled && hasServices, role = Role.Button, onClick = onClick)
                .alpha(if (hasServices) 1f else NOT_YET)
                .padding(Spacing.s4)
                .testTag("walkInLine.add"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Box(
            modifier = Modifier.size(36.dp).clip(RoundedCornerShape(Radii.md)).background(PantopusColors.appSurfaceSunken),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(PantopusIcon.Plus, contentDescription = null, size = 18.dp, tint = PantopusColors.appTextStrong)
        }
        Column(modifier = Modifier.weight(1f)) {
            LineTitle("Add someone at the door")
            LineNote(
                if (hasServices) {
                    "Just a first name"
                } else {
                    "First switch on a service that is done here, for one customer at a time"
                },
            )
        }
        PantopusIconImage(PantopusIcon.ChevronRight, contentDescription = null, size = 18.dp, tint = PantopusColors.appTextMuted)
    }
}

/** One of a few by name, in a menu under its words. */
@Composable
internal fun LineChoice(
    label: String,
    options: List<Pair<String, String>>,
    chosen: String?,
    tag: String,
    enabled: Boolean,
    onPick: (String) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    val name = options.firstOrNull { it.first == chosen }?.second.orEmpty()
    Column {
        LineNote(label)
        Box {
            CareTextAction("$name ▾", { open = true }, Modifier.testTag(tag), enabled = enabled, saidAs = "$label, $name")
            DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                options.forEach { (id, words) ->
                    DropdownMenuItem(
                        text = { Text(words) },
                        onClick = {
                            open = false
                            onPick(id)
                        },
                    )
                }
            }
        }
    }
}

/** How faint the row is while there is no service to add somebody for. */
private const val NOT_YET = 0.6f
