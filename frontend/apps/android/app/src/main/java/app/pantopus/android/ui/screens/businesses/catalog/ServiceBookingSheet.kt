@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "LongParameterList", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.catalog

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.scheduling.ServiceBookingBlockDto
import app.pantopus.android.data.api.models.scheduling.ServiceBookingDto
import app.pantopus.android.data.api.models.scheduling.ServiceChoiceDto
import app.pantopus.android.data.businesses.ResourceRefusal
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.businesses.money.LinkActions
import app.pantopus.android.ui.screens.businesses.money.MoneySwitchRow
import app.pantopus.android.ui.screens.businesses.quotes.QuoteChoiceChip
import app.pantopus.android.ui.screens.businesses.quotes.QuoteSheetError
import app.pantopus.android.ui.screens.businesses.quotes.durationWords
import app.pantopus.android.ui.screens.businesses.ways.ServiceWaysPanelState
import app.pantopus.android.ui.screens.businesses.ways.ServiceWaysPanels
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes
import app.pantopus.android.ui.screens.scheduling.business.RefusalNote
import app.pantopus.android.ui.screens.scheduling.business.ServiceNeedsPicker
import app.pantopus.android.ui.screens.scheduling.business.businessBooking
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** Online booking for one service (Wave C): one switch, then how customers pay, what they get back, where it is and who does it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ServiceBookingSheet(
    viewModel: ServiceBookingViewModel,
    onDismiss: () -> Unit,
    onSaved: (ServiceBookingDto) -> Unit,
    /** The page customers book on is open again. */
    onOpened: () -> Unit,
    onCopied: () -> Unit,
    /** Opens the screen that mends what stands in the way (`hours`, `payouts`…). */
    onFix: (fix: String) -> Unit,
    /** Opens a booking, or the business's rooms and equipment, over the page this is on. */
    onNavigate: (route: String) -> Unit,
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val saved = ui.saved
    val loadError = ui.loadError
    LaunchedEffect(Unit) { viewModel.comeBack() }
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .imePadding()
                    .navigationBarsPadding()
                    .padding(horizontal = Spacing.s4)
                    .padding(bottom = Spacing.s5)
                    .testTag("serviceBooking.sheet"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
        ) {
            Column {
                Text(
                    text = "Online booking",
                    color = PantopusColors.appText,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.semantics { heading() },
                )
                Text(text = ui.serviceName, color = PantopusColors.appTextSecondary, fontSize = 13.sp)
            }
            when {
                saved != null -> ServiceBookingForm(viewModel, ui, saved, onSaved, onOpened, onCopied, onFix, onNavigate)
                loadError != null -> {
                    Text(text = loadError, color = PantopusColors.appTextSecondary, fontSize = 14.sp)
                    GhostButton(title = "Try again", onClick = viewModel::load)
                }
                else -> repeat(3) { Shimmer(width = 320.dp, height = 48.dp, cornerRadius = Radii.md, modifier = Modifier.fillMaxWidth()) }
            }
        }
    }
}

@Composable
private fun ServiceBookingForm(
    viewModel: ServiceBookingViewModel,
    ui: ServiceBookingUi,
    saved: ServiceBookingDto,
    onSaved: (ServiceBookingDto) -> Unit,
    onOpened: () -> Unit,
    onCopied: () -> Unit,
    onFix: (String) -> Unit,
    onNavigate: (String) -> Unit,
) {
    val editable = saved.canChange && !ui.saving
    val cantSwitchOn = ui.cantSwitchOn
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s4)) {
        MoneySwitchRow(
            title = "Allow online booking",
            subtitle = saved.hoursText,
            checked = ui.on,
            onCheckedChange = viewModel::setOn,
            testTag = "serviceBooking.on",
            // What is already on can always be switched off.
            enabled = editable && (!cantSwitchOn || ui.on),
        )
        if (!saved.canChange) {
            Text(text = "Your role can see this but not change it.", color = PantopusColors.appTextSecondary, fontSize = 13.sp)
        }
        saved.blocked?.let { block ->
            val reopens = saved.on && block.code in ServiceBookingViewModel.PAGE_CODES
            BlockNote(
                block = block,
                canChange = saved.canChange,
                isLoading = ui.saving,
                onReopen = { viewModel.reopen(onOpened) }.takeIf { reopens },
                onFix = onFix,
            )
        }
        if (ui.on) {
            Choices("When they book, customers pay", ui.payChoices, ui.pay, editable, "serviceBooking.pay", viewModel::setPay)
            if (ui.pay == ServiceBookingViewModel.PAY_DEPOSIT) DepositField(viewModel, ui, editable)
            if (ui.asksCancel) {
                Choices("If they cancel", saved.cancelChoices, ui.cancel, editable, "serviceBooking.cancel", viewModel::setCancel)
            }
            Choices("Where", saved.whereChoices, ui.where, editable, "serviceBooking.where", viewModel::setWhere)
            HowLong(viewModel, ui, editable)
            MoneySwitchRow(
                title = "Approve each booking first",
                subtitle = "You say yes before it's confirmed.",
                checked = ui.requiresApproval,
                onCheckedChange = viewModel::setRequiresApproval,
                testTag = "serviceBooking.approve",
                enabled = editable,
            )
            if (ui.team.size > 1) WhoDoesIt(viewModel, ui, editable)
            WhatItNeeds(viewModel, ui, editable, onNavigate)
        }
        saved.bookUrl?.takeIf { saved.on && it.isNotBlank() }?.let {
            LinkActions(url = it, onCopied = onCopied, testTagPrefix = "serviceBooking.link")
        }
        ui.ways?.let {
            ServiceWaysPanels(
                draft = it,
                state = ServiceWaysPanelState(isSaving = ui.saving, hasUnsaved = ui.hasUnsaved),
                onSet = viewModel::setWay,
                fixWords = ::fixWords,
                onFix = onFix,
            )
        }
        NotSaved(viewModel, ui, onFix, onNavigate)
        if (saved.canChange) {
            PrimaryButton(
                title = "Save",
                onClick = { viewModel.save(onSaved) },
                isLoading = ui.saving,
                modifier = Modifier.fillMaxWidth().testTag("serviceBooking.save"),
            )
        }
    }
}

@Composable
private fun GroupLabel(text: String) {
    Text(
        text = text,
        color = PantopusColors.appText,
        fontSize = 14.sp,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier.semantics { heading() },
    )
}

@Composable
private fun WhatItNeeds(
    viewModel: ServiceBookingViewModel,
    ui: ServiceBookingUi,
    editable: Boolean,
    onNavigate: (String) -> Unit,
) {
    val needs = ui.needs ?: return
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        GroupLabel("What it needs")
        ServiceNeedsPicker(
            choice = needs,
            enabled = editable,
            onChange = viewModel::setNeeds,
            onOpenResources = { onNavigate(SchedulingRoutes.businessResources(viewModel.businessId)) },
        )
    }
}

/** Why it wasn't saved, with the visits in its way or the one thing that mends it. */
@Composable
private fun NotSaved(
    viewModel: ServiceBookingViewModel,
    ui: ServiceBookingUi,
    onFix: (String) -> Unit,
    onNavigate: (String) -> Unit,
) {
    val error = ui.error ?: return
    if (ui.errorVisits.isEmpty()) {
        QuoteSheetError(error, "serviceBooking.error")
    } else {
        RefusalNote(ResourceRefusal(error, ui.errorVisits)) { onNavigate(businessBooking(it, viewModel.businessId)) }
    }
    fixWords(ui.errorFix)?.let { FixButton(it) { onFix(ui.errorFix.orEmpty()) } }
}

/** Why customers can't book this now, with the one thing that mends it. */
@Composable
private fun BlockNote(
    block: ServiceBookingBlockDto,
    canChange: Boolean,
    isLoading: Boolean,
    onReopen: (() -> Unit)?,
    onFix: (String) -> Unit,
) {
    val text = block.text?.takeIf { it.isNotBlank() } ?: return
    val fix = block.fix
    val words = fixWords(fix)
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.warningBg)
                .padding(Spacing.s3)
                .testTag("serviceBooking.blocked"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(text = text, color = PantopusColors.appText, fontSize = 14.sp)
        when {
            !canChange -> Unit
            onReopen != null ->
                GhostButton(
                    title = if (block.code == ServiceBookingViewModel.PAGE_PAUSED) "Take bookings again" else "Open bookings",
                    onClick = onReopen,
                    isEnabled = !isLoading,
                    modifier = Modifier.fillMaxWidth().testTag("serviceBooking.reopen"),
                )
            fix != null && words != null -> FixButton(words) { onFix(fix) }
        }
    }
}

private fun fixWords(fix: String?): String? =
    when (fix) {
        "hours" -> "Add your hours"
        "location" -> "Add your address"
        "payouts" -> "Set up payouts"
        "phone" -> "Add your phone"
        "website" -> "Add your website"
        else -> null
    }

/** Opens the screen where what stands in the way is mended. */
@Composable
private fun FixButton(
    words: String,
    onClick: () -> Unit,
) {
    GhostButton(title = words, onClick = onClick, modifier = Modifier.fillMaxWidth().testTag("serviceBooking.fix"))
}

/** A few ways to do it, as the server sends them: one that isn't possible says why. */
@Composable
private fun Choices(
    label: String,
    choices: List<ServiceChoiceDto>,
    chosen: String?,
    editable: Boolean,
    tagPrefix: String,
    onPick: (String) -> Unit,
) {
    if (choices.isEmpty()) return
    Column(modifier = Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        GroupLabel(label)
        choices.forEach { choice ->
            val enabled = editable && choice.available
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .selectable(
                            selected = chosen == choice.key,
                            enabled = enabled,
                            role = Role.RadioButton,
                            onClick = { onPick(choice.key) },
                        ).testTag("$tagPrefix.${choice.key}"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                RadioButton(
                    selected = chosen == choice.key,
                    onClick = null,
                    enabled = enabled,
                    colors = RadioButtonDefaults.colors(selectedColor = PantopusColors.business),
                    modifier = Modifier.padding(Spacing.s2),
                )
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = choice.label,
                        color = if (choice.available) PantopusColors.appText else PantopusColors.appTextMuted,
                        fontSize = 14.sp,
                    )
                    val detail = if (choice.available) choice.detail else choice.whyNot ?: choice.detail
                    detail?.takeIf { it.isNotBlank() }?.let { Text(text = it, color = PantopusColors.appTextSecondary, fontSize = 12.5.sp) }
                }
            }
        }
    }
}

@Composable
private fun DepositField(
    viewModel: ServiceBookingViewModel,
    ui: ServiceBookingUi,
    editable: Boolean,
) {
    PantopusTextField(
        label = "Deposit",
        value = ui.deposit,
        onValueChange = viewModel::setDeposit,
        placeholder = "$0.00",
        enabled = editable,
        fieldTestTag = "serviceBooking.deposit",
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HowLong(
    viewModel: ServiceBookingViewModel,
    ui: ServiceBookingUi,
    editable: Boolean,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        GroupLabel("How long it takes")
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            (LENGTHS + listOfNotNull(ui.durationMin)).distinct().sorted().forEach { minutes ->
                QuoteChoiceChip(durationWords(minutes), ui.durationMin == minutes, "serviceBooking.duration.$minutes") {
                    if (editable) viewModel.setDuration(minutes)
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun WhoDoesIt(
    viewModel: ServiceBookingViewModel,
    ui: ServiceBookingUi,
    editable: Boolean,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        GroupLabel("Who does it")
        Text(
            text =
                when (ui.staff.size) {
                    0 -> "The owner, when you're open."
                    1 -> "Booked around this person's time."
                    else -> "Whoever is free, in turn."
                },
            color = PantopusColors.appTextSecondary,
            fontSize = 12.5.sp,
        )
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            ui.team.forEach { person ->
                QuoteChoiceChip(person.name, person.id in ui.staff, "serviceBooking.staff.${person.id}") {
                    if (editable) viewModel.toggleStaff(person.id)
                }
            }
        }
    }
}

private val LENGTHS = listOf(30, 60, 90, 120, 180, 240)
