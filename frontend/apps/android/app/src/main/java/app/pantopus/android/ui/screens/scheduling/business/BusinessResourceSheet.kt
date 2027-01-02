package app.pantopus.android.ui.screens.scheduling.business

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.scheduling.BusinessResourceDto
import app.pantopus.android.data.api.models.scheduling.BusinessResourceListDto
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.screens.businesses.quotes.QuoteChoiceChip
import app.pantopus.android.ui.screens.orders.CommerceStepper
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing

private const val MAX_NAME = 60

/** Adds a room or a piece of equipment, or changes one: its name, what it is, how many and where. */
@Composable
internal fun BusinessResourceSheet(
    list: BusinessResourceListDto,
    draft: ResourceDraft,
    viewModel: BusinessResourcesViewModel,
    onNavigate: (route: String) -> Unit,
) {
    fun edit(next: ResourceDraft) {
        if (!draft.saving) viewModel.edit(next)
    }
    ResourceSheetFrame(title = draft.one?.name ?: "Add a room or equipment", saving = draft.saving, onDismiss = viewModel::close) {
        PantopusTextField(
            label = "Name",
            value = draft.name,
            onValueChange = { edit(draft.copy(name = it.take(MAX_NAME))) },
            placeholder = "Treatment room",
            enabled = !draft.saving,
            fieldTestTag = "resource.name",
            cursorAtEnd = true,
        )
        ChoiceChips("What it is", list.kinds.map { it.key to it.label }, draft.kind, "resource.kind") { edit(draft.copy(kind = it)) }
        HowMany(draft, list.maxCount) { edit(draft.copy(count = it)) }
        list.placeChoices(draft)?.let { places ->
            ChoiceChips("Where it is", places, draft.placeId, "resource.place") { edit(draft.copy(placeId = it)) }
        }
        draft.refusal?.let { refusal -> RefusalNote(refusal) { onNavigate(viewModel.visitRoute(it)) } }
        PrimaryButton(
            title = if (draft.one == null) "Add" else "Save",
            onClick = viewModel::save,
            isLoading = draft.saving,
            isEnabled = draft.canSave,
            modifier = Modifier.fillMaxWidth().testTag("resource.save"),
        )
        draft.one?.let { one ->
            AboutResource(
                one,
                enabled = !draft.saving,
                onService = { onNavigate(viewModel.serviceRoute(it)) },
                onRemove = viewModel::remove,
            )
        }
    }
}

/** Asked only where there is a choice; one at a place that is closed now says so, and can be moved. */
private fun BusinessResourceListDto.placeChoices(draft: ResourceDraft): List<Pair<String, String>>? {
    val open = places.map { it.id to it.name }
    val closed = draft.one?.locationId?.takeIf { id -> places.none { it.id == id } }
    val all = if (closed == null) open else listOf(closed to "A place you closed") + open
    return all.takeIf { it.size > 1 }
}

@Composable
private fun FieldLabel(text: String) {
    Text(
        text = text,
        color = PantopusColors.appText,
        fontSize = 14.sp,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier.semantics { heading() },
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ChoiceChips(
    label: String,
    choices: List<Pair<String, String>>,
    chosen: String?,
    tag: String,
    onPick: (String) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        FieldLabel(label)
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            choices.forEach { (key, words) -> QuoteChoiceChip(words, chosen == key, "$tag.$key") { onPick(key) } }
        }
    }
}

@Composable
private fun HowMany(
    draft: ResourceDraft,
    most: Int,
    onCount: (Int) -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            FieldLabel("How many you have")
            Text(
                text = "Count only what is the same. Give a different room its own name.",
                color = PantopusColors.appTextSecondary,
                fontSize = 12.5.sp,
            )
        }
        CommerceStepper(
            quantity = draft.count,
            name = draft.name.trim().ifEmpty { "of it" },
            onStep = { onCount((draft.count + it).coerceIn(1, most.coerceAtLeast(1))) },
            tag = "resource.count",
            max = most,
            removes = false,
        )
    }
}

/** The services that need it, the visits that hold it, and the way to take it off the list, which asks first. */
@Composable
private fun AboutResource(
    one: BusinessResourceDto,
    enabled: Boolean,
    onService: (eventTypeId: String) -> Unit,
    onRemove: () -> Unit,
) {
    var asks by rememberSaveable(one.id) { mutableStateOf(false) }
    Column {
        if (one.neededBy.isNotEmpty()) {
            FieldLabel("Needed by")
            one.neededBy.forEach { service ->
                TextButton(
                    onClick = { onService(service.eventTypeId) },
                    enabled = enabled,
                    modifier = Modifier.testTag("resource.service.${service.eventTypeId}"),
                ) { Text(text = service.name, color = PantopusColors.primary600, fontWeight = FontWeight.SemiBold) }
            }
        }
        if (one.comingVisits > 0) {
            Text(
                text = if (one.comingVisits == 1) "1 visit to come holds it." else "${one.comingVisits} visits to come hold it.",
                color = PantopusColors.appTextSecondary,
                fontSize = 13.sp,
            )
        }
        TextButton(onClick = { asks = true }, enabled = enabled, modifier = Modifier.testTag("resource.remove")) {
            Text(text = "Remove", color = PantopusColors.error, fontWeight = FontWeight.SemiBold)
        }
    }
    if (!asks) return
    AlertDialog(
        onDismissRequest = { asks = false },
        title = { Text("Remove ${one.name}?") },
        text = { Text("It leaves your list. Visits already booked stay booked.") },
        confirmButton = {
            TextButton(
                onClick = {
                    asks = false
                    onRemove()
                },
                modifier = Modifier.testTag("resource.remove.confirm"),
            ) { Text("Remove", color = PantopusColors.error, fontWeight = FontWeight.Bold) }
        },
        dismissButton = { TextButton(onClick = { asks = false }) { Text("Keep it") } },
    )
}
