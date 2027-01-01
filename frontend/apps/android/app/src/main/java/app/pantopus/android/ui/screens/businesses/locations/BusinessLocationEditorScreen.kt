@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions", "LongMethod")

package app.pantopus.android.ui.screens.businesses.locations

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.AddressSuggestionList
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.components.rememberAddressSuggestions
import app.pantopus.android.ui.screens.businesses.money.MoneyCard
import app.pantopus.android.ui.screens.businesses.money.MoneySectionHeader
import app.pantopus.android.ui.screens.businesses.money.MoneySwitchRow
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay

private const val NOTICE_MS = 2_500L

/** Adds or changes one of a business's locations, with its weekly and holiday hours. */
@Composable
fun BusinessLocationEditorScreen(
    onBack: () -> Unit,
    viewModel: BusinessLocationEditorViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val holiday by viewModel.holiday.collectAsStateWithLifecycle()
    var notice by remember { mutableStateOf<String?>(null) }
    var leaving by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { viewModel.notices.collect { notice = it } }
    LaunchedEffect(Unit) { viewModel.closed.collect { onBack() } }
    LaunchedEffect(notice) {
        if (notice != null) {
            delay(NOTICE_MS)
            notice = null
        }
    }
    val back = { if (ui.hasChanges) leaving = true else onBack() }
    BackHandler(onBack = back)

    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("locationEditor")) {
        Column(modifier = Modifier.fillMaxSize()) {
            ContentDetailTopBar(title = if (ui.isNew) "Add a location" else "Location", onBack = back)
            val loadError = ui.loadError
            when {
                ui.loading ->
                    Column(modifier = Modifier.padding(Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                        repeat(4) { Shimmer(width = 328.dp, height = 56.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth()) }
                    }
                loadError != null ->
                    EmptyState(
                        icon = PantopusIcon.AlertCircle,
                        headline = "Couldn't load this location",
                        subcopy = loadError,
                        ctaTitle = "Try again",
                        onCta = viewModel::load,
                        tint = PantopusColors.businessBg,
                        accent = PantopusColors.business,
                    )
                else ->
                    Column(
                        modifier =
                            Modifier
                                .fillMaxSize()
                                .verticalScroll(rememberScrollState())
                                .imePadding()
                                .padding(horizontal = Spacing.s4)
                                .padding(bottom = Spacing.s10),
                    ) {
                        AddressSection(ui, viewModel)
                        KindSection(ui, viewModel)
                        SaveSection(ui, onSave = viewModel::save)
                        if (!ui.isNew && ui.showsHours) {
                            LocationHoursSection(ui, viewModel)
                            LocationHolidaySection(ui, viewModel)
                        }
                        if (!ui.isNew && ui.canRemove) {
                            TextButton(
                                onClick = { removing = true },
                                modifier = Modifier.fillMaxWidth().padding(top = Spacing.s5).testTag("locationEditor.remove"),
                            ) {
                                Text("Remove this location", color = PantopusColors.error, fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }
            }
        }
        notice?.let {
            Toast(
                message = ToastMessage(text = it, kind = ToastKind.Success),
                modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = Spacing.s8),
            )
        }
    }
    holiday?.let { HolidayHoursSheet(it, viewModel) }
    // The location is gone by then: any way out of this closes the editor.
    ui.leftToDo?.let { left ->
        AlertDialog(
            onDismissRequest = onBack,
            title = { Text("Location removed") },
            text = { Text(left) },
            confirmButton = {
                TextButton(onClick = onBack, modifier = Modifier.testTag("locationEditor.removed.ok")) { Text("OK") }
            },
        )
    }
    if (leaving) {
        AlertDialog(
            onDismissRequest = { leaving = false },
            title = { Text("Leave without saving?") },
            text = { Text("Your changes to this location aren't saved yet.") },
            confirmButton = { TextButton(onClick = onBack) { Text("Leave", color = PantopusColors.error) } },
            dismissButton = { TextButton(onClick = { leaving = false }) { Text("Keep editing") } },
        )
    }
    if (removing) {
        AlertDialog(
            onDismissRequest = { removing = false },
            title = { Text("Remove this location?") },
            text = {
                Text(
                    "It comes off your page, with its hours." +
                        if (ui.saved.isPrimary) " Another location becomes your main one." else "",
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        removing = false
                        viewModel.remove()
                    },
                    modifier = Modifier.testTag("locationEditor.remove.confirm"),
                ) { Text("Remove", color = PantopusColors.error) }
            },
            dismissButton = { TextButton(onClick = { removing = false }) { Text("Keep it") } },
        )
    }
}

@Composable
private fun AddressSection(
    ui: LocationEditorUi,
    viewModel: BusinessLocationEditorViewModel,
) {
    val form = ui.form
    val suggestions = rememberAddressSuggestions()
    MoneySectionHeader(title = "Where it is")
    MoneyCard {
        PantopusTextField(
            label = "Name",
            value = form.label,
            onValueChange = { text -> viewModel.edit { it.copy(label = text.take(100)) } },
            placeholder = "Main shop",
            enabled = ui.canType,
            fieldTestTag = "locationEditor.label",
        )
        PantopusTextField(
            label = "Street address",
            value = form.street,
            onValueChange = { text ->
                viewModel.edit { it.copy(street = text, placeId = null) }
                suggestions?.onTextChanged(text)
            },
            enabled = ui.canType,
            isRequired = true,
            fieldTestTag = "locationEditor.street",
        )
        AddressSuggestionList(suggestions, testTagPrefix = "locationEditor.suggestion", onPicked = viewModel::picked)
        PantopusTextField(
            label = "Suite or unit",
            value = form.suite,
            onValueChange = { text -> viewModel.edit { it.copy(suite = text) } },
            enabled = ui.canType,
            fieldTestTag = "locationEditor.suite",
        )
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            PantopusTextField(
                label = "City",
                value = form.city,
                onValueChange = { text -> viewModel.edit { it.copy(city = text) } },
                enabled = ui.canType,
                isRequired = true,
                fieldTestTag = "locationEditor.city",
                modifier = Modifier.weight(2f),
            )
            PantopusTextField(
                label = "State",
                value = form.state,
                onValueChange = { text -> viewModel.edit { it.copy(state = text) } },
                enabled = ui.canType,
                fieldTestTag = "locationEditor.state",
                modifier = Modifier.weight(1f),
            )
            PantopusTextField(
                label = "ZIP",
                value = form.zip,
                onValueChange = { text -> viewModel.edit { it.copy(zip = text) } },
                enabled = ui.canType,
                keyboardType = KeyboardType.Number,
                fieldTestTag = "locationEditor.zip",
                modifier = Modifier.weight(1.2f),
            )
        }
        PantopusTextField(
            label = "Phone for this location",
            value = form.phone,
            onValueChange = { text -> viewModel.edit { it.copy(phone = text.take(20)) } },
            enabled = ui.canType,
            keyboardType = KeyboardType.Phone,
            fieldTestTag = "locationEditor.phone",
        )
        // There is always a main one: it stops being it when another one starts.
        MoneySwitchRow(
            title = "Main location",
            subtitle = "Its address and hours lead your page.",
            checked = form.isPrimary,
            onCheckedChange = { on -> viewModel.edit { it.copy(isPrimary = on) } },
            testTag = "locationEditor.primary",
            enabled = ui.canType && !ui.saved.isPrimary,
        )
    }
}

@Composable
private fun KindSection(
    ui: LocationEditorUi,
    viewModel: BusinessLocationEditorViewModel,
) {
    val form = ui.form
    var confirmsExact by remember { mutableStateOf(false) }
    MoneySectionHeader(title = "What customers see")
    MoneyCard {
        LocationKind.entries.forEach { kind ->
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .selectable(
                            selected = form.kind == kind,
                            enabled = ui.canType,
                            role = Role.RadioButton,
                            onClick = { viewModel.pickKind(kind) },
                        )
                        .testTag("locationEditor.kind.${kind.name}"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                RadioButton(
                    selected = form.kind == kind,
                    onClick = null,
                    enabled = ui.canType,
                    colors = RadioButtonDefaults.colors(selectedColor = PantopusColors.business),
                )
                Column(modifier = Modifier.weight(1f)) {
                    Text(kind.title, color = PantopusColors.appText, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                    Text(kind.detail, color = PantopusColors.appTextSecondary, fontSize = 12.sp)
                }
            }
        }
        if (form.kind == LocationKind.Home) {
            MoneySwitchRow(
                title = "Show my street address",
                subtitle = "Off: customers see your city and a spot nearby.",
                checked = form.showExact,
                onCheckedChange = { on -> if (on) confirmsExact = true else viewModel.edit { it.copy(showExact = false) } },
                testTag = "locationEditor.showExact",
                enabled = ui.canType,
            )
        }
        if (form.kind == LocationKind.ServiceArea || form.kind == LocationKind.Home) {
            PantopusTextField(
                label = "Miles you travel",
                value = form.miles,
                onValueChange = { text -> viewModel.edit { it.copy(miles = text.filter(Char::isDigit).take(3)) } },
                placeholder = "15",
                enabled = ui.canType,
                keyboardType = KeyboardType.Number,
                fieldTestTag = "locationEditor.miles",
            )
        }
    }
    if (confirmsExact) {
        AlertDialog(
            onDismissRequest = { confirmsExact = false },
            title = { Text("Show your home address?") },
            text = { Text("Anyone who opens your page will see your street and an exact pin on the map.") },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirmsExact = false
                        viewModel.edit { it.copy(showExact = true) }
                    },
                ) { Text("Show it") }
            },
            dismissButton = { TextButton(onClick = { confirmsExact = false }) { Text("Keep it private") } },
        )
    }
}

@Composable
private fun SaveSection(
    ui: LocationEditorUi,
    onSave: () -> Unit,
) {
    if (!ui.canEdit) {
        Text(
            "You can see this location but not change it.",
            color = PantopusColors.appTextSecondary,
            fontSize = 12.5.sp,
            modifier = Modifier.padding(top = Spacing.s3),
        )
        return
    }
    ui.error?.let {
        Text(
            it,
            color = PantopusColors.error,
            fontSize = 13.sp,
            modifier = Modifier.padding(top = Spacing.s3).testTag("locationEditor.error"),
        )
    }
    if (ui.isNew || ui.isDirty) {
        PrimaryButton(
            title = if (ui.isNew) "Add location" else "Save location",
            onClick = onSave,
            isLoading = ui.saving,
            isEnabled = ui.canSave,
            modifier = Modifier.fillMaxWidth().padding(top = Spacing.s3).testTag("locationEditor.save"),
        )
    }
}

/** A small link in a section. */
@Composable
internal fun LocationLink(
    text: String,
    tag: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Text(
        text = text,
        color = PantopusColors.business,
        fontSize = 12.5.sp,
        fontWeight = FontWeight.SemiBold,
        modifier =
            modifier
                .clickable(role = Role.Button, onClick = onClick)
                .padding(vertical = Spacing.s2, horizontal = Spacing.s1)
                .testTag(tag),
    )
}
