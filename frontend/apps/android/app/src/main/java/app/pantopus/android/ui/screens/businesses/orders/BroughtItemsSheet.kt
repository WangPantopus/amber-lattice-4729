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
import androidx.compose.foundation.layout.imePadding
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
import app.pantopus.android.ui.components.sheetKeyboardRules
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
@Composable
internal fun BroughtItemsSheet(
    state: BroughtUi,
    viewModel: DeliverySettingsViewModel,
) {
    ItemChoiceSheet(
        state = state,
        words =
            ItemChoiceWords(
                tag = "broughtItems",
                title = "Items you bring",
                how =
                    "Tick what you or your staff can bring to somebody. Everything else is for pickup only. An order with something you " +
                        "don’t bring can’t be delivered.",
            ),
        actions =
            ItemChoiceActions(
                close = viewModel::closeItems,
                retry = viewModel::readItems,
                tick = viewModel::tickItem,
                tickEvery = viewModel::tickEveryItem,
                save = viewModel::saveItems,
            ),
    )
}

internal data class ItemChoiceWords(
    /** Starts the sheet's test tags. */
    val tag: String,
    val title: String,
    val how: String,
)

/** Shipping's own: what a big item costs more, under its ticked line. Only someone who manages the money may change it. */
internal data class ItemCharge(
    val mayPrice: Boolean,
    val type: (BroughtItem, String) -> Unit,
    val left: (BroughtItem) -> Unit,
)

internal data class ItemChoiceActions(
    val close: () -> Unit,
    val retry: () -> Unit,
    val tick: (BroughtItem) -> Unit,
    val tickEvery: () -> Unit,
    val save: () -> Unit,
)

/** Which items, ticked in a list. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ItemChoiceSheet(
    state: BroughtUi,
    words: ItemChoiceWords,
    actions: ItemChoiceActions,
    charge: ItemCharge? = null,
) {
    val palette = commercePalette
    var asksToClose by rememberSaveable { mutableStateOf(false) }
    val sheet =
        rememberWaitingSheet(
            busy = state.saving || state.dirty,
            onHeld = { if (!state.saving) asksToClose = true },
            onDismiss = actions.close,
        )
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = sheet.onDismissRequest,
        sheetState = sheet.state,
        containerColor = palette.background,
    ) {
        Column(modifier = Modifier.fillMaxWidth().imePadding().testTag(words.tag)) {
            LazyColumn(
                modifier = Modifier.weight(1f, fill = false),
                contentPadding = PaddingValues(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s4),
            ) {
                item(key = "title") { SettingTitle(words.title, Modifier.padding(bottom = Spacing.s3)) }
                choiceRows(state, words, actions, charge)
            }
            if (state.items.isNullOrEmpty()) Spacer(Modifier.navigationBarsPadding()) else SaveItems(state, words.tag, actions.save)
        }
    }
    if (asksToClose) {
        AlertDialog(
            onDismissRequest = { asksToClose = false },
            title = { Text("Discard changes?") },
            text = { Text("What you ticked isn't saved.") },
            confirmButton = { TextButton(onClick = actions.close) { Text("Discard", color = palette.down) } },
            dismissButton = { TextButton(onClick = { asksToClose = false }) { Text("Keep editing") } },
        )
    }
}

private fun LazyListScope.choiceRows(
    state: BroughtUi,
    words: ItemChoiceWords,
    actions: ItemChoiceActions,
    charge: ItemCharge?,
) {
    val rows = state.items
    when {
        rows == null && state.error != null ->
            item(key = "failed") {
                Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                    Text(state.error, color = commercePalette.down, fontSize = 14.sp)
                    CommerceButton(
                        title = "Try again",
                        onClick = actions.retry,
                        style = CommerceButtonStyle.Outline,
                        modifier = Modifier.fillMaxWidth().testTag("${words.tag}.retry"),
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
            item(key = "how") { SettingSmall(words.how, Modifier.padding(bottom = Spacing.s3)) }
            if (rows.size > 1) {
                item(key = "all") {
                    CommerceButton(
                        title = if (state.everyTicked) "Untick all" else "Tick all ${rows.size}",
                        onClick = actions.tickEvery,
                        style = CommerceButtonStyle.Outline,
                        enabled = !state.saving,
                        minHeight = 48.dp,
                        modifier = Modifier.padding(bottom = Spacing.s1).testTag("${words.tag}.all"),
                    )
                }
            }
            itemsIndexed(rows, key = { _, row -> "item.${row.id}" }) { index, row ->
                if (index > 0) HorizontalDivider(color = commercePalette.borderSubtle)
                BroughtLine(row, state.ticked(row), "${words.tag}.${row.id}", enabled = !state.saving) { actions.tick(row) }
                if (charge != null && state.ticked(row) && (charge.mayPrice || row.bigItemCents != null)) {
                    ChargeLine(row, state, charge, "${words.tag}.${row.id}.bigItem")
                }
            }
        }
    }
}

@Composable
private fun BroughtLine(
    row: BroughtItem,
    ticked: Boolean,
    tag: String,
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
                .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Checkbox(checked = ticked, onCheckedChange = null, colors = CheckboxDefaults.colors(checkedColor = palette.accent))
        Text(row.name, color = palette.text, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
        row.priceCents?.let { Text(MoneyText.money(it), color = palette.textSecondary, fontSize = 13.5.sp) }
    }
}

@Composable
private fun ChargeLine(
    row: BroughtItem,
    state: BroughtUi,
    charge: ItemCharge,
    tag: String,
) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(start = CHARGE_INDENT, bottom = Spacing.s3),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        SettingSmall("Big item: costs more to ship")
        SettingAmount(
            amount =
                SettingAmountUi(
                    label = "What ${row.name} costs more to ship",
                    value = state.moreOf(row),
                    placeholder = "Nothing more",
                    tag = tag,
                    enabled = charge.mayPrice && !state.saving,
                    problem = null,
                    refusals = 0,
                    isFirst = false,
                ),
            onType = { charge.type(row, it) },
            onLeft = { charge.left(row) },
        )
    }
}

/** The save button, with what went wrong over it, always in reach under the list. */
@Composable
private fun SaveItems(
    state: BroughtUi,
    tag: String,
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
        state.error?.let { CommerceBanner(it, CommerceTone.Bad, modifier = Modifier.testTag("$tag.error")) }
        CommerceButton(
            title = "Save",
            onClick = onSave,
            enabled = state.dirty,
            loading = state.saving,
            modifier = Modifier.fillMaxWidth().testTag("$tag.save"),
        )
    }
}

private const val LOADING_ROWS = 4

/** Under the item's name, past its checkbox. */
private val CHARGE_INDENT = 32.dp
