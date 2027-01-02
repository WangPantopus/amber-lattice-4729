@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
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
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.rememberWaitingSheet
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * "Items you bring" (as `BroughtItems.tsx` on the web and `BroughtItemsSheet` on iOS): which of the items people can order the shop
 * brings itself. The rest can only be picked up. With something changed, closing it asks first.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun BroughtItemsSheet(
    state: BroughtUi,
    viewModel: DeliverySettingsViewModel,
) {
    val palette = commercePalette
    var asksToClose by rememberSaveable { mutableStateOf(false) }
    val sheet =
        rememberWaitingSheet(
            busy = state.saving || state.changed.isNotEmpty(),
            onHeld = { if (!state.saving) asksToClose = true },
            onDismiss = viewModel::closeItems,
        )
    ModalBottomSheet(onDismissRequest = sheet.onDismissRequest, sheetState = sheet.state, containerColor = palette.background) {
        Column(modifier = Modifier.fillMaxWidth().testTag("broughtItems")) {
            LazyColumn(
                modifier = Modifier.weight(1f, fill = false),
                contentPadding = PaddingValues(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s4),
            ) {
                item(key = "title") { SettingTitle("Items you bring", Modifier.padding(bottom = Spacing.s3)) }
                broughtRows(state, viewModel)
            }
            if (state.items.isNullOrEmpty()) Spacer(Modifier.navigationBarsPadding()) else SaveItems(state, viewModel::saveItems)
        }
    }
    if (asksToClose) {
        AlertDialog(
            onDismissRequest = { asksToClose = false },
            title = { Text("Discard changes?") },
            text = { Text("What you ticked isn't saved.") },
            confirmButton = { TextButton(onClick = viewModel::closeItems) { Text("Discard", color = palette.down) } },
            dismissButton = { TextButton(onClick = { asksToClose = false }) { Text("Keep editing") } },
        )
    }
}

private fun LazyListScope.broughtRows(
    state: BroughtUi,
    viewModel: DeliverySettingsViewModel,
) {
    val rows = state.items
    when {
        rows == null && state.error != null ->
            item(key = "failed") {
                Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                    Text(state.error, color = commercePalette.down, fontSize = 14.sp)
                    CommerceButton(
                        title = "Try again",
                        onClick = viewModel::readItems,
                        style = CommerceButtonStyle.Outline,
                        modifier = Modifier.fillMaxWidth().testTag("broughtItems.retry"),
                    )
                }
            }
        rows == null ->
            items(LOADING_ROWS, key = { "loading.$it" }) {
                Shimmer(
                    width = 320.dp,
                    height = 52.dp,
                    cornerRadius = Radii.md,
                    modifier = Modifier.fillMaxWidth().padding(bottom = Spacing.s3),
                )
            }
        rows.isEmpty() ->
            item(key = "nothing") {
                SettingSmall("Nothing on your page can be ordered yet. Choose what people can order in Orders first.")
            }
        else -> {
            item(key = "how") {
                SettingSmall(
                    "Tick what you or your staff can bring to somebody. Everything else is for pickup only. An order with something you " +
                        "don’t bring can’t be delivered.",
                    Modifier.padding(bottom = Spacing.s3),
                )
            }
            if (rows.size > 1) {
                item(key = "all") {
                    CommerceButton(
                        title = if (state.everyTicked) "Untick all" else "Tick all ${rows.size}",
                        onClick = viewModel::tickEveryItem,
                        style = CommerceButtonStyle.Outline,
                        enabled = !state.saving,
                        minHeight = 48.dp,
                        modifier = Modifier.padding(bottom = Spacing.s1).testTag("broughtItems.all"),
                    )
                }
            }
            itemsIndexed(rows, key = { _, row -> "item.${row.id}" }) { index, row ->
                if (index > 0) HorizontalDivider(color = commercePalette.borderSubtle)
                BroughtLine(row, state.ticked(row), enabled = !state.saving) { viewModel.tickItem(row) }
            }
        }
    }
}

@Composable
private fun BroughtLine(
    row: BroughtItem,
    ticked: Boolean,
    enabled: Boolean,
    onToggle: () -> Unit,
) {
    val palette = commercePalette
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 52.dp)
                .toggleable(value = ticked, enabled = enabled, role = Role.Checkbox, onValueChange = { onToggle() })
                .testTag("broughtItems.${row.id}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Checkbox(checked = ticked, onCheckedChange = null, colors = CheckboxDefaults.colors(checkedColor = palette.accent))
        Text(row.name, color = palette.text, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
        row.priceCents?.let { Text(MoneyText.money(it), color = palette.textSecondary, fontSize = 13.5.sp) }
    }
}

/** The save button, with what went wrong over it, always in reach under the list. */
@Composable
private fun SaveItems(
    state: BroughtUi,
    onSave: () -> Unit,
) {
    val palette = commercePalette
    val view = LocalView.current
    LaunchedEffect(state.error) { state.error?.let { view.announceForAccessibility(it) } }
    HorizontalDivider(color = palette.borderSubtle)
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .background(palette.surface)
                .navigationBarsPadding()
                .padding(horizontal = Spacing.s4, vertical = Spacing.s3),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        state.error?.let { CommerceBanner(it, CommerceTone.Bad, modifier = Modifier.testTag("broughtItems.error")) }
        CommerceButton(
            title = "Save",
            onClick = onSave,
            enabled = state.changed.isNotEmpty(),
            loading = state.saving,
            modifier = Modifier.fillMaxWidth().testTag("broughtItems.save"),
        )
    }
}

private const val LOADING_ROWS = 4
