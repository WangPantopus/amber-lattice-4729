@file:Suppress("PackageNaming", "TooManyFunctions")
@file:OptIn(ExperimentalFoundationApi::class)

package app.pantopus.android.ui.screens.businesses.orders

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.DeliveryHoursDto
import app.pantopus.android.ui.components.keepsKeyboard
import app.pantopus.android.ui.components.rememberTyped
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.CommerceChip
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.util.Locale

/** How long before its time an order has to be in, in minutes: an hour to a week. */
private val NOTICES = listOf(60, 120, 240, 720, 1_440, 2_880, 4_320, 5_760, 7_200, 10_080)

/** The shop's own answers: on or off with the reason, what it costs, how far, when, the items it brings, when it is free, the seal. */
@Composable
internal fun DeliverySettingsForm(
    ui: DeliverySettingsUi,
    viewModel: DeliverySettingsViewModel,
) {
    CommerceCard {
        OnOrOff(ui) { on -> viewModel.change(DeliveryField.Enabled) { it.copy(on = on) } }
        HorizontalDivider(color = commercePalette.border)
        ui.switchNote?.let { Note(it) }
        if (ui.canEdit && !ui.canEditMoney) {
            SettingSmall(
                "You can change how far and when. Only someone who manages the money can change prices or turn this on.",
                Modifier.testTag("deliverySettings.noMoney"),
            )
        }
        Beside(
            { Typed(ui, viewModel, TypedBox.Fee) },
            { Typed(ui, viewModel, TypedBox.Miles) },
        )
        Beside({ Typed(ui, viewModel, TypedBox.Least) }, { Days(ui, viewModel) })
        if (ui.daysOpen) DeliveryDays(ui, viewModel)
        Beside({ Notice(ui, viewModel) }, { Items(ui, viewModel::chooseItems) })
        SettingSmall("Miles are counted in a straight line from your shop. Least notice is how long before its time an order has to be in.")
        FreeFrom(ui, viewModel)
        if (ui.knowsSeal) Seal(ui) { on -> viewModel.change(DeliveryField.Seal) { it.copy(seals = on) } }
    }
}

// ---- on or off ----

@Composable
private fun OnOrOff(
    ui: DeliverySettingsUi,
    onChange: (Boolean) -> Unit,
) {
    SettingSwitch(
        title = "Local delivery",
        detail = "You or your staff bring it",
        on = ui.form.on,
        enabled = ui.canSwitch && !ui.saving,
        tag = "deliverySettings.on",
        modifier = Modifier.comesUp(ui, DeliveryField.Enabled),
        onChange = onChange,
    )
}

@Composable
private fun Note(words: String) {
    val palette = commercePalette
    Text(
        words,
        color = palette.text,
        fontSize = 13.sp,
        lineHeight = 18.sp,
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(palette.sunken)
                .padding(Spacing.s3)
                .testTag("deliverySettings.whyNot"),
    )
}

/** The whole line switches it. */
@Composable
internal fun SettingSwitch(
    title: String,
    on: Boolean,
    enabled: Boolean,
    tag: String,
    modifier: Modifier = Modifier,
    detail: String? = null,
    onChange: (Boolean) -> Unit,
) {
    val palette = commercePalette
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .toggleable(value = on, enabled = enabled, role = Role.Switch, onValueChange = onChange)
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, color = palette.text, fontSize = 15.sp, fontWeight = FontWeight.Bold)
            detail?.let { SettingSmall(it) }
        }
        Switch(
            checked = on,
            onCheckedChange = null,
            enabled = enabled,
            colors = SwitchDefaults.colors(checkedTrackColor = PantopusColors.success, checkedThumbColor = Color.White),
        )
    }
}

// ---- the boxes ----

/** Two beside each other, as drawn. */
@Composable
private fun Beside(
    first: @Composable () -> Unit,
    second: @Composable () -> Unit,
) {
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Box(Modifier.weight(1f)) { first() }
        Box(Modifier.weight(1f)) { second() }
    }
}

private enum class TypedBox(
    val field: DeliveryField,
    val label: String,
    val placeholder: String,
    val keyboard: KeyboardType = KeyboardType.Decimal,
    val unit: String? = null,
) {
    Fee(DeliveryField.Fee, "You charge", "$0.00"),
    Miles(DeliveryField.Miles, "As far as", "", KeyboardType.Number, "miles"),
    Least(DeliveryField.Least, "Smallest order", "None"),
    Other(DeliveryField.Line, "Free delivery from, another amount", "$60.00"),
    ;

    fun of(form: DeliveryForm): String =
        when (this) {
            Fee -> form.fee
            Miles -> form.miles
            Least -> form.least
            Other -> form.other
        }

    fun with(
        form: DeliveryForm,
        typed: String,
    ): DeliveryForm =
        when (this) {
            Fee -> form.copy(fee = typed)
            Miles -> form.copy(miles = typed)
            Least -> form.copy(least = typed)
            Other -> form.copy(other = typed)
        }
}

@Composable
private fun Typed(
    ui: DeliverySettingsUi,
    viewModel: DeliverySettingsViewModel,
    box: TypedBox,
) {
    Labelled(box.label, ui.said(box.field), box.field) { TypedAmount(ui, viewModel, box) }
}

/** Its box is the text field: a tap on its edge types too. Left, "5" becomes "$5.00"; refused, it takes the cursor. */
@Composable
private fun TypedAmount(
    ui: DeliverySettingsUi,
    viewModel: DeliverySettingsViewModel,
    box: TypedBox,
) {
    val palette = commercePalette
    val value = box.of(ui.form)
    val enabled = ui.mayChange(box.field) && !ui.saving
    val said = ui.said(box.field)
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    val (typed, onType) = rememberTyped(value, cursorAtEnd = true) { new -> viewModel.change(box.field) { box.with(it, new) } }
    val focus = remember { FocusRequester() }
    var hadFocus by remember { mutableStateOf(false) }
    LaunchedEffect(ui.refusals) { if (ui.refusals > 0 && ui.problems.firstOrNull()?.field == box.field) focus.requestFocus() }
    SettingBox(wrong = said != null, focused = focused, modifier = Modifier.keepsKeyboard()) {
        BasicTextField(
            value = typed,
            onValueChange = onType,
            enabled = enabled,
            singleLine = true,
            textStyle = TextStyle(color = if (enabled) palette.text else palette.textSecondary, fontSize = 16.sp),
            cursorBrush = SolidColor(palette.accent),
            interactionSource = source,
            keyboardOptions = KeyboardOptions(keyboardType = box.keyboard),
            modifier =
                Modifier
                    .weight(1f)
                    .focusRequester(focus)
                    .onFocusChanged {
                        if (hadFocus && !it.isFocused) viewModel.tidy(box.field)
                        hadFocus = it.isFocused
                    }.semantics {
                        contentDescription = listOfNotNull(box.label, box.unit?.let { "in $it" }).joinToString(", ")
                        said?.let { error(it) }
                    }.testTag("deliverySettings.${box.field.key}"),
            decorationBox = { inner ->
                if (value.isEmpty()) Text(box.placeholder, color = palette.textSecondary, fontSize = 16.sp)
                inner()
            },
        )
        box.unit?.let { Text(it, color = palette.textSecondary, fontSize = 16.sp, modifier = Modifier.clearAndSetSemantics {}) }
    }
}

@Composable
private fun Days(
    ui: DeliverySettingsUi,
    viewModel: DeliverySettingsViewModel,
) {
    val words = deliveryDaysWords(ui.form.times)
    Labelled("Days", ui.said(DeliveryField.Times).takeUnless { ui.daysOpen }, DeliveryField.Times) {
        Chosen(
            "Days",
            words ?: "Choose days",
            tag = "deliverySettings.days",
            icon = if (ui.daysOpen) PantopusIcon.ChevronUp else PantopusIcon.ChevronDown,
            state = if (ui.daysOpen) "Open" else "Closed",
            quiet = words == null,
            onClick = viewModel::toggleDays,
        )
    }
}

@Composable
private fun Notice(
    ui: DeliverySettingsUi,
    viewModel: DeliverySettingsViewModel,
) {
    var open by remember { mutableStateOf(false) }
    Labelled("Least notice", ui.said(DeliveryField.Notice), DeliveryField.Notice, Modifier.comesUp(ui, DeliveryField.Notice)) {
        Box {
            Chosen(
                "Least notice",
                lengthWords(ui.form.notice),
                tag = "deliverySettings.notice",
                icon = PantopusIcon.ChevronDown,
                enabled = ui.canEdit && !ui.saving,
                onClick = { open = true },
            )
            DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                // What is set elsewhere stays a choice here.
                (NOTICES + ui.form.notice).distinct().sorted().forEach { minutes ->
                    DropdownMenuItem(
                        text = { Text(lengthWords(minutes)) },
                        onClick = {
                            open = false
                            viewModel.change(DeliveryField.Notice) { it.copy(notice = minutes) }
                        },
                        modifier = Modifier.testTag("deliverySettings.notice.$minutes"),
                    )
                }
            }
        }
    }
}

@Composable
private fun Items(
    ui: DeliverySettingsUi,
    onChoose: () -> Unit,
) {
    val items = ui.saved?.items
    val words =
        when {
            items == null -> "Choose items"
            items.brought == 0 -> "None yet"
            items.brought == items.orderable -> "All ${items.orderable}"
            else -> "${items.brought} of ${items.orderable}"
        }
    Labelled("Items you bring", problem = null, field = null) {
        Chosen(
            "Items you bring",
            words,
            tag = "deliverySettings.items",
            icon = PantopusIcon.ChevronRight,
            enabled = ui.saved?.canChooseItems == true && !ui.saving,
            quiet = items == null || items.brought == 0,
            onClick = onChoose,
        )
    }
}

@Composable
private fun Labelled(
    label: String,
    problem: String?,
    field: DeliveryField?,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    val palette = commercePalette
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            label,
            color = palette.text,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            // The box says its own name.
            modifier = Modifier.clearAndSetSemantics {},
        )
        content()
        problem?.let { Problem(it, field) }
    }
}

@Composable
private fun Problem(
    words: String,
    field: DeliveryField?,
) = Text(
    words,
    color = commercePalette.down,
    fontSize = 13.sp,
    lineHeight = 18.sp,
    modifier = Modifier.testTag("deliverySettings.${field?.key}.problem"),
)

/** The box a field, or a button that opens something, is drawn in. */
@Composable
private fun SettingBox(
    modifier: Modifier = Modifier,
    wrong: Boolean = false,
    focused: Boolean = false,
    content: @Composable RowScope.() -> Unit,
) {
    val palette = commercePalette
    val line =
        when {
            wrong -> palette.down
            focused -> palette.accent
            else -> palette.border
        }
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .border(if (focused) 2.dp else 1.dp, line, RoundedCornerShape(Radii.lg))
                .padding(horizontal = Spacing.s3, vertical = Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        content = content,
    )
}

/** What is chosen, in a box that opens where it is changed. */
@Suppress("LongParameterList")
@Composable
private fun Chosen(
    label: String,
    words: String,
    tag: String,
    icon: PantopusIcon,
    enabled: Boolean = true,
    state: String? = null,
    quiet: Boolean = false,
    onClick: () -> Unit,
) {
    val palette = commercePalette
    SettingBox(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.lg))
                .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
                .semantics(mergeDescendants = true) {
                    contentDescription = label
                    state?.let { stateDescription = it }
                }.testTag(tag),
    ) {
        Text(
            words,
            color = if (quiet || !enabled) palette.textSecondary else palette.text,
            fontSize = 16.sp,
            lineHeight = 20.sp,
            modifier = Modifier.weight(1f),
        )
        PantopusIconImage(icon, contentDescription = null, size = 16.dp, tint = palette.textSecondary)
    }
}

// ---- the days ----

/** Which days, and between when. Each day once. */
@Composable
private fun DeliveryDays(
    ui: DeliverySettingsUi,
    viewModel: DeliverySettingsViewModel,
) {
    val palette = commercePalette
    val enabled = ui.canEdit && !ui.saving
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .comesUp(ui, DeliveryField.Times)
                .border(1.dp, palette.border, RoundedCornerShape(Radii.lg))
                .padding(horizontal = Spacing.s3, vertical = Spacing.s1)
                .testTag("deliverySettings.week"),
    ) {
        DELIVERY_WEEK.forEach { (day, name) ->
            val hours = ui.form.times.firstOrNull { it.day == day }
            SettingSwitch(name, on = hours != null, enabled = enabled, tag = "deliverySettings.day.$day") { viewModel.setDay(day, it) }
            hours?.let { Hours(name, it, enabled, viewModel::setHours) }
        }
        ui.said(DeliveryField.Times)?.let { Problem(it, DeliveryField.Times) }
    }
}

@Composable
private fun Hours(
    name: String,
    hours: DeliveryHoursDto,
    enabled: Boolean,
    onChange: (DeliveryHoursDto) -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(bottom = Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Box(Modifier.weight(1f)) { TimeBox("$name, from", hours.from, enabled) { onChange(hours.copy(from = it)) } }
        Text("to", color = commercePalette.textSecondary, fontSize = 14.sp, modifier = Modifier.clearAndSetSemantics {})
        Box(Modifier.weight(1f)) { TimeBox("$name, until", hours.to, enabled) { onChange(hours.copy(to = it)) } }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TimeBox(
    label: String,
    time: String,
    enabled: Boolean,
    onChange: (String) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Chosen(
        label,
        deliveryClock(time),
        tag = "deliverySettings.time.$label",
        icon = PantopusIcon.Clock,
        enabled = enabled,
        onClick = { open = true },
    )
    if (!open) return
    val state = rememberTimePickerState(hourOf(time), time.takeLast(2).toIntOrNull() ?: 0, is24Hour = false)
    AlertDialog(
        onDismissRequest = { open = false },
        confirmButton = {
            TextButton(onClick = {
                onChange(String.format(Locale.US, "%02d:%02d", state.hour, state.minute))
                open = false
            }) { Text("OK") }
        },
        dismissButton = { TextButton(onClick = { open = false }) { Text("Cancel") } },
        title = { Text(label) },
        text = { TimePicker(state) },
    )
}

// ---- when it is free, and the seal ----

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FreeFrom(
    ui: DeliverySettingsUi,
    viewModel: DeliverySettingsViewModel,
) {
    val palette = commercePalette
    Column(modifier = Modifier.comesUp(ui, DeliveryField.Line), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            "Free delivery from",
            color = palette.text,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.semantics { heading() },
        )
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            val amounts = DeliveryForm.LINES.map { FreeLine.From(it) to "$${it / CENTS}" }
            (amounts + listOf(FreeLine.Never to "Never", FreeLine.Other to "Other")).forEach { (line, label) ->
                CommerceChip(
                    text = label,
                    selected = ui.form.line == line,
                    onClick = { viewModel.change(DeliveryField.Line) { it.copy(line = line) } },
                    enabled = ui.canEditMoney && !ui.saving,
                    modifier =
                        Modifier
                            .semantics { contentDescription = "Free delivery from: $label" }
                            .testTag("deliverySettings.line.$label"),
                )
            }
        }
        if (ui.form.line == FreeLine.Other) {
            Row {
                Box(Modifier.weight(1f)) { TypedAmount(ui, viewModel, TypedBox.Other) }
                Box(Modifier.weight(1f))
            }
        }
        ui.said(DeliveryField.Line)?.let { Problem(it, DeliveryField.Line) }
        SettingSmall("We count your prices after specials, before coupons and rewards.")
    }
}

@Composable
private fun Seal(
    ui: DeliverySettingsUi,
    onChange: (Boolean) -> Unit,
) {
    HorizontalDivider(color = commercePalette.border)
    Column(modifier = Modifier.comesUp(ui, DeliveryField.Seal), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        SettingSwitch(
            title = "Seal every delivery",
            on = ui.form.seals,
            enabled = ui.canEdit && !ui.saving,
            tag = "deliverySettings.seal",
            onChange = onChange,
        )
        SettingSmall(
            "An order leaves only with a photo of what’s in it and the number of its seal. At the door whoever brings it says whether " +
                "the seal is unbroken. Your customer sees both. You need numbered seals or bags for it. This counts at once, also " +
                "for orders that haven’t left yet.",
        )
        ui.said(DeliveryField.Seal)?.let { Problem(it, DeliveryField.Seal) }
    }
}

/** What a refused Save is about first comes into sight, so it doesn't look like nothing happened. */
@Composable
private fun Modifier.comesUp(
    ui: DeliverySettingsUi,
    field: DeliveryField,
): Modifier {
    val place = remember { BringIntoViewRequester() }
    LaunchedEffect(ui.refusals) {
        if (ui.refusals == 0 || ui.problems.firstOrNull()?.field != field) return@LaunchedEffect
        withFrameNanos { }
        place.bringIntoView()
    }
    return bringIntoViewRequester(place)
}

private const val CENTS = 100
