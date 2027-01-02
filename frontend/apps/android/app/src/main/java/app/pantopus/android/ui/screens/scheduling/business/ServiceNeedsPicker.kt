package app.pantopus.android.ui.screens.scheduling.business

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.scheduling.BusinessResourceDto
import app.pantopus.android.data.api.models.scheduling.ServiceNeedDto
import app.pantopus.android.data.api.models.scheduling.ServiceNeedsDto
import app.pantopus.android.data.businesses.ResourceRefusal
import app.pantopus.android.ui.screens.orders.CommerceStepper
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing

/** What the person chose for a service, over what is saved. [changed] null: nothing touched yet. */
@Immutable
data class NeedsChoice(
    val needs: ServiceNeedsDto,
    val changed: List<ServiceNeedDto>? = null,
) {
    /** What is chosen now; a thing that left the list meanwhile isn't. */
    val value: List<ServiceNeedDto>
        get() = (changed ?: needs.needs).filter { need -> needs.resources.any { it.id == need.id } }

    /** The person chose something else. Of a service that moved, any choice is one, "nothing" too, and only theirs. */
    val isNew: Boolean
        get() = needs.available && changed != null && (needs.moved || value.associate { it.id to it.count } != saved)

    /** Of a service that moved: the person said that it needs nothing at its new place. */
    val isNothing: Boolean get() = changed != null && value.isEmpty()

    private val saved get() = needs.needs.associate { it.id to it.count }

    private val place: String? get() = needs.resources.firstOrNull { it.id == value.firstOrNull()?.id }?.locationId

    fun countOf(thing: BusinessResourceDto): Int? = value.firstOrNull { it.id == thing.id }?.count

    /** Once one is chosen, a thing of another place can't be. */
    fun isElsewhere(thing: BusinessResourceDto): Boolean = place != null && place != thing.locationId

    fun chosen(
        thing: BusinessResourceDto,
        on: Boolean,
    ): NeedsChoice = copy(changed = if (on) value + ServiceNeedDto(thing.id, 1) else value.filter { it.id != thing.id })

    fun nothing(on: Boolean): NeedsChoice = copy(changed = if (on) emptyList() else null)

    fun counted(
        thing: BusinessResourceDto,
        count: Int,
    ): NeedsChoice = copy(changed = value.map { if (it.id == thing.id) it.copy(count = count.coerceIn(1, thing.count)) else it })

    /** How many visits fit at once, when what there is limits them. */
    val atOnce: String?
        get() {
            val most = value.minOfOrNull { need -> (needs.resources.firstOrNull { it.id == need.id }?.count ?: 0) / need.count.coerceAtLeast(1) }
            return when {
                most == null || most < 1 -> null
                most == 1 -> "One visit at a time, even when more people are free."
                else -> "Up to $most visits at the same time, even when more people are free."
            }
        }
}

/** "Room 1, 2 × Chair", or what to show for nothing. */
internal fun ServiceNeedsDto.summary(): String {
    if (moved) return "Choose again: it’s done at another place now"
    val names =
        needs.mapNotNull { need ->
            resources.firstOrNull { it.id == need.id }?.name?.let { if (need.count > 1) "${need.count} × $it" else it }
        }
    return names.joinToString(", ").ifEmpty { "Nothing" }
}

/** What a service needs: the things, how many of each, and what that does to the times. Customers see none of it. */
@Composable
internal fun ServiceNeedsPicker(
    choice: NeedsChoice,
    enabled: Boolean,
    onChange: (NeedsChoice) -> Unit,
    onOpenResources: () -> Unit,
) {
    val needs = choice.needs
    if (!needs.available) {
        needs.whyNot?.let { NeedsNote(it) }
        return
    }
    Column(modifier = Modifier.testTag("serviceNeeds"), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        if (needs.moved) {
            Text(
                text = "This service is done at another place now. Choose what it needs there. Until you save, customers see no times.",
                color = PantopusColors.warning,
                fontSize = 13.sp,
            )
        }
        needs.resources.forEach { thing -> NeedRow(choice, thing, enabled, onChange) }
        if (needs.moved) {
            CheckRow(
                on = choice.isNothing,
                enabled = enabled,
                tag = "serviceNeeds.nothing",
                onChange = { onChange(choice.nothing(it)) },
            ) { Text(text = "Nothing at this place", color = PantopusColors.appText, fontSize = 14.sp) }
        }
        NeedsNote(
            when {
                needs.resources.isNotEmpty() ->
                    listOfNotNull(
                        choice.atOnce,
                        "People see a time only when everything chosen is free. They never see why it isn’t.",
                    ).joinToString(" ")
                else ->
                    "If this service needs a room, a chair or a tool you have only so many of, people see only the times it is free."
            },
        )
        TextButton(onClick = onOpenResources, modifier = Modifier.testTag("serviceNeeds.resources")) {
            Text(
                text = if (needs.resources.isEmpty()) "Add a room or equipment" else "Rooms & equipment",
                color = PantopusColors.business,
                fontWeight = FontWeight.SemiBold,
            )
        }
    }
}

@Composable
private fun NeedRow(
    choice: NeedsChoice,
    thing: BusinessResourceDto,
    enabled: Boolean,
    onChange: (NeedsChoice) -> Unit,
) {
    val count = choice.countOf(thing)
    val canChoose = enabled && (count != null || !choice.isElsewhere(thing))
    Column {
        CheckRow(
            on = count != null,
            enabled = canChoose,
            tag = "serviceNeeds.${thing.id}",
            onChange = { onChange(choice.chosen(thing, it)) },
        ) {
            Text(text = thing.name, color = PantopusColors.appText, fontSize = 14.sp)
            val about = listOfNotNull(thing.place, "You have ${thing.count}".takeIf { thing.count > 1 }).joinToString(" · ")
            if (about.isNotEmpty()) NeedsNote(about)
        }
        if (count != null && thing.count > 1) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(start = Spacing.s8),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                NeedsNote("How many each visit needs", Modifier.weight(1f))
                CommerceStepper(
                    quantity = count,
                    name = thing.name,
                    onStep = { if (enabled) onChange(choice.counted(thing, count + it)) },
                    tag = "serviceNeeds.count.${thing.id}",
                    max = if (enabled) thing.count else count,
                    removes = false,
                )
            }
        }
    }
}

@Composable
private fun CheckRow(
    on: Boolean,
    enabled: Boolean,
    tag: String,
    onChange: (Boolean) -> Unit,
    words: @Composable () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .toggleable(value = on, enabled = enabled, role = Role.Checkbox, onValueChange = onChange)
                .alpha(if (enabled || on) 1f else DIMMED)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        BizCheckbox(on = on)
        Column(modifier = Modifier.weight(1f)) { words() }
    }
}

@Composable
private fun NeedsNote(
    text: String,
    modifier: Modifier = Modifier,
) {
    Text(text = text, color = PantopusColors.appTextSecondary, fontSize = 12.5.sp, modifier = modifier)
}

/** Why a change was refused, in the server's words, and the visits in its way: each opens that booking. */
@Composable
internal fun RefusalNote(
    refusal: ResourceRefusal,
    onVisit: (bookingId: String) -> Unit,
) {
    Column {
        Text(
            text = refusal.message,
            color = PantopusColors.error,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("resources.refusal"),
        )
        refusal.visits.forEach { visit ->
            TextButton(onClick = { onVisit(visit.id) }, modifier = Modifier.testTag("resources.visit.${visit.id}")) {
                Text(
                    text = listOfNotNull(visit.whenText, visit.service?.takeIf { it.isNotBlank() }).joinToString(" · "),
                    color = PantopusColors.primary600,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
    }
}

private const val DIMMED = 0.5f
