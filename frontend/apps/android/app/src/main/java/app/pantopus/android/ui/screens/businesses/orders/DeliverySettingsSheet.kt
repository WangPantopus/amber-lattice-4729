@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.rememberWaitingSheet
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

// "Delivery" in the ordering settings, as drawn in docs/product/buying-journey (setup-android): the shop's own answers, an example
// order worked out with them, and what counts toward free, with Save under them.

/** The way in, among the ordering settings. Nothing until a shop can have delivery. */
@Composable
internal fun DeliverySettingsWayIn(
    ui: DeliverySettingsUi,
    onOpen: () -> Unit,
) {
    val words = ui.wayIn ?: return
    val palette = commercePalette
    CommerceCard {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clickable(role = Role.Button, onClick = onOpen)
                    .testTag("businessOrders.settings.delivery"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text("Your own delivery", color = palette.text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                Text(words, color = palette.textSecondary, fontSize = 12.5.sp, lineHeight = 17.sp)
            }
            PantopusIconImage(PantopusIcon.ChevronRight, contentDescription = null, size = 18.dp, tint = palette.textSecondary)
        }
    }
}

/** While something isn't saved, dragging the page down, tapping outside it or going back asks first. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun DeliverySettingsSheet(
    ui: DeliverySettingsUi,
    viewModel: DeliverySettingsViewModel,
) {
    val palette = commercePalette
    var asksToClose by rememberSaveable { mutableStateOf(false) }
    // On a phone held sideways the keyboard takes the room a pinned foot would leave: there it is the page's own end.
    val low = LocalConfiguration.current.screenHeightDp < LOW_SCREEN_DP
    val view = LocalView.current
    LaunchedEffect(ui.refusals) { ui.problems.firstOrNull()?.let { view.announceForAccessibility(it.text) } }
    LaunchedEffect(ui.done) { ui.done?.let { view.announceForAccessibility(it) } }
    val leave = { if (ui.changed) asksToClose = true else viewModel.close() }
    val sheet =
        rememberWaitingSheet(
            busy = ui.saving || ui.changed,
            onHeld = { if (!ui.saving) asksToClose = true },
            onDismiss = viewModel::close,
        )
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = sheet.onDismissRequest,
        sheetState = sheet.state,
        containerColor = palette.background,
    ) {
        Column(modifier = Modifier.fillMaxWidth().fillMaxHeight(PAGE_HEIGHT).imePadding().testTag("deliverySettings")) {
            Title(enabled = !ui.saving, onBack = leave)
            Column(
                modifier =
                    Modifier
                        .weight(1f)
                        .then(if (low || !ui.ready) Modifier.navigationBarsPadding() else Modifier)
                        .verticalScroll(rememberScrollState())
                        .padding(Spacing.s4),
                verticalArrangement = Arrangement.spacedBy(Spacing.s4),
            ) {
                when {
                    ui.ready -> {
                        DeliverySettingsForm(ui, viewModel)
                        DeliveryExampleCard(ui, viewModel)
                        WhatCounts()
                        if (low) Foot(ui, viewModel::save)
                    }
                    ui.failed != null -> Failed(ui.failed, viewModel::open)
                    else ->
                        repeat(2) {
                            Shimmer(width = 328.dp, height = 300.dp, cornerRadius = Radii.xl, modifier = Modifier.fillMaxWidth())
                        }
                }
            }
            if (ui.ready && !low) {
                HorizontalDivider(color = palette.border)
                Foot(ui, viewModel::save, Modifier.background(palette.surface).navigationBarsPadding().padding(FOOT))
            }
        }
    }
    if (asksToClose) {
        AlertDialog(
            onDismissRequest = { asksToClose = false },
            title = { Text("Discard changes?") },
            text = { Text("You'll lose any unsaved edits.") },
            confirmButton = {
                TextButton(onClick = {
                    asksToClose = false
                    viewModel.close()
                }) { Text("Discard", color = palette.down) }
            },
            dismissButton = { TextButton(onClick = { asksToClose = false }) { Text("Keep editing") } },
        )
    }
    ui.bringing?.let { BroughtItemsSheet(it, viewModel) }
}

@Composable
private fun Title(
    enabled: Boolean,
    onBack: () -> Unit,
) {
    val palette = commercePalette
    Row(modifier = Modifier.fillMaxWidth().padding(end = Spacing.s4), verticalAlignment = Alignment.CenterVertically) {
        Box(
            modifier =
                Modifier
                    .size(48.dp)
                    .clickable(enabled = enabled, role = Role.Button, onClick = onBack)
                    .semantics { contentDescription = "Back" }
                    .testTag("deliverySettings.back"),
            contentAlignment = Alignment.Center,
        ) { PantopusIconImage(PantopusIcon.ChevronLeft, contentDescription = null, size = 22.dp, tint = palette.text) }
        Text(
            "Delivery",
            color = palette.text,
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.semantics { heading() },
        )
    }
    HorizontalDivider(color = palette.border)
}

@Composable
private fun Failed(
    words: String,
    onRetry: () -> Unit,
) {
    CommerceCard {
        Text(words, color = commercePalette.textSecondary, fontSize = 14.sp, lineHeight = 20.sp)
        CommerceButton(
            title = "Try again",
            onClick = onRetry,
            style = CommerceButtonStyle.Outline,
            modifier = Modifier.fillMaxWidth().testTag("deliverySettings.retry"),
        )
    }
}

/** What it counts for, what became of the last Save, and Save. */
@Composable
private fun Foot(
    ui: DeliverySettingsUi,
    onSave: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val palette = commercePalette
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        ui.barProblem?.let {
            Text(it, color = palette.down, fontSize = 13.sp, lineHeight = 18.sp, modifier = Modifier.testTag("deliverySettings.problem"))
        }
        Text(
            when {
                !ui.canEdit -> "Your role can see these. Ask the owner or an admin to change them."
                ui.done != null -> ui.done
                // The seal counts at once, also for orders that haven't left.
                ui.knowsSeal -> "Except for the seal, changes count for new orders only."
                else -> "Changes count for new orders only."
            },
            color = if (ui.done != null) palette.up else palette.textSecondary,
            fontSize = 13.sp,
            lineHeight = 18.sp,
            modifier = Modifier.testTag("deliverySettings.note"),
        )
        if (ui.canEdit) {
            CommerceButton(
                title = "Save",
                onClick = onSave,
                loading = ui.saving,
                modifier = Modifier.fillMaxWidth().testTag("deliverySettings.save"),
            )
        }
    }
}

@Composable
private fun WhatCounts() {
    val palette = commercePalette
    CommerceCard(modifier = Modifier.testTag("deliverySettings.counts")) {
        SettingTitle("What counts toward free")
        listOf(
            true to "Your items at the price people see, after your specials",
            false to "Coupons and rewards never take it away",
            false to "Tax, tips and the delivery fee don’t count",
            false to "A gift card is a way to pay, so it changes nothing",
        ).forEach { (counts, words) ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.semantics(mergeDescendants = true) {}) {
                PantopusIconImage(
                    if (counts) PantopusIcon.Check else PantopusIcon.Minus,
                    contentDescription = null,
                    size = 16.dp,
                    tint = if (counts) palette.up else palette.textSecondary,
                    modifier = Modifier.padding(top = 2.dp),
                )
                Text(
                    buildAnnotatedString {
                        append(words)
                        if (counts) addStyle(SpanStyle(fontWeight = FontWeight.SemiBold), 0, words.indexOf(',') + 1)
                    },
                    color = palette.text,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                )
            }
        }
    }
}

/** A card's own heading on this page. */
@Composable
internal fun SettingTitle(
    text: String,
    modifier: Modifier = Modifier,
) = Text(
    text,
    color = commercePalette.text,
    fontSize = 17.sp,
    fontWeight = FontWeight.Bold,
    modifier = modifier.semantics { heading() },
)

@Composable
internal fun SettingSmall(
    text: String,
    modifier: Modifier = Modifier,
) = Text(text, color = commercePalette.textSecondary, fontSize = 13.sp, lineHeight = 18.sp, modifier = modifier)

private const val PAGE_HEIGHT = 0.96f
private const val LOW_SCREEN_DP = 480
private val FOOT = PaddingValues(horizontal = Spacing.s4, vertical = Spacing.s3)
