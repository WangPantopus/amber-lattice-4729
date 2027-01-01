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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.CommerceSettingsDto
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.rememberWaitingSheet
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceLabel
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

// What people can order (as `WhatPeopleCanOrder.tsx` on the web and `StorefrontOrderableSheet` on iOS): while a business
// takes orders, how much of its page can't be ordered, and a list to tick.

private fun items(count: Int) = if (count == 1) "1 item" else "$count items"

/** On the Orders screen, while ordering is on. Nothing from a server that doesn't say. */
@Composable
internal fun OrderableNotice(
    settings: CommerceSettingsDto,
    mayChoose: Boolean,
    onChoose: () -> Unit,
) {
    val orderable = settings.orderableItems
    if (!settings.orderingEnabled || orderable == null) return
    val ready = settings.itemsToTurnOn ?: 0
    val incomplete = settings.itemsNeedingChoices ?: 0
    val choose =
        if (ready + incomplete > 0 && mayChoose) {
            @Composable {
                CommerceButton(
                    title =
                        when {
                            orderable > 0 -> "Choose"
                            ready > 0 -> "Choose what people can order"
                            else -> "See which"
                        },
                    onClick = onChoose,
                    style = if (orderable > 0) CommerceButtonStyle.Outline else CommerceButtonStyle.Filled,
                    minHeight = 44.dp,
                    modifier = Modifier.testTag("businessOrders.chooseOrderable"),
                )
            }
        } else {
            null
        }
    if (orderable == 0) {
        CommerceBanner(
            title = "Nothing on your page can be ordered yet",
            text = whyNothing(ready, incomplete, mayChoose),
            tone = CommerceTone.Wait,
            modifier = Modifier.testTag("businessOrders.nothingOrderable"),
            action = choose,
        )
    } else if (ready + incomplete > 0) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            Text(
                "${items(ready + incomplete)} on your page can't be ordered yet.",
                color = commercePalette.textSecondary,
                fontSize = 13.5.sp,
                modifier = Modifier.weight(1f),
            )
            choose?.invoke()
        }
    }
}

private fun whyNothing(
    ready: Int,
    incomplete: Int,
    mayChoose: Boolean,
): String =
    if (ready + incomplete == 0) {
        "People can order products and menu items that have one price of at least $0.50. Add one, or give an item one price."
    } else {
        listOfNotNull(
            "${items(ready)} can be ordered ${if (mayChoose) "as soon as you say so" else "once the owner or an admin says so"}."
                .takeIf { ready > 0 },
            "${items(incomplete)} need${if (incomplete == 1) "s" else ""} sizes, colors or other choices first.".takeIf { incomplete > 0 },
        ).joinToString(" ")
    }

/**
 * The list to tick. The way to save stays under it, however long the list is. With something ticked, dragging the sheet
 * down, tapping outside it or pressing Back asks first.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun OrderableSheet(
    ui: BusinessOrdersUi,
    viewModel: BusinessOrdersViewModel,
) {
    val palette = commercePalette
    val state = ui.orderable
    var asksToClose by rememberSaveable { mutableStateOf(false) }
    val sheet =
        rememberWaitingSheet(
            busy = state.saving || state.ticked.isNotEmpty(),
            onHeld = { if (!state.saving) asksToClose = true },
            onDismiss = { viewModel.open(null) },
        )
    ModalBottomSheet(
        onDismissRequest = sheet.onDismissRequest,
        sheetState = sheet.state,
        containerColor = palette.background,
    ) {
        Column(modifier = Modifier.fillMaxWidth().testTag("businessOrders.orderableSheet")) {
            LazyColumn(
                modifier = Modifier.weight(1f, fill = false).testTag("businessOrders.orderable.list"),
                contentPadding = PaddingValues(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s4),
            ) {
                item(key = "title") { OrderableTitle(canTick = !state.rows.isNullOrEmpty()) }
                orderableContent(state, viewModel)
            }
            if (state.rows.isNullOrEmpty()) {
                ui.sheetError?.let { SaveProblem(it, Modifier.padding(horizontal = Spacing.s4)) }
                Spacer(Modifier.navigationBarsPadding())
            } else {
                SaveOrderable(state, error = ui.sheetError, onSave = viewModel::saveOrderable)
            }
        }
    }
    if (asksToClose) {
        AlertDialog(
            onDismissRequest = { asksToClose = false },
            title = { Text("Discard changes?") },
            text = { Text("What you ticked isn't saved.") },
            confirmButton = { TextButton(onClick = { viewModel.open(null) }) { Text("Discard", color = palette.down) } },
            dismissButton = { TextButton(onClick = { asksToClose = false }) { Text("Keep editing") } },
        )
    }
}

/** What the list is, and what to do with it while there is something to tick. */
@Composable
private fun OrderableTitle(canTick: Boolean) {
    val palette = commercePalette
    Column(modifier = Modifier.padding(bottom = Spacing.s3), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        Text(
            "What people can order",
            color = palette.text,
            fontSize = 20.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.semantics { heading() },
        )
        if (canTick) {
            Text(
                "These can't be ordered yet. Tick the ones people can order for pickup. Something that comes in sizes or colors? " +
                    "Leave it, and add its choices in your catalog.",
                color = palette.textSecondary,
                fontSize = 14.sp,
                lineHeight = 20.sp,
            )
        }
    }
}

private fun LazyListScope.orderableContent(
    state: OrdersOrderableUi,
    viewModel: BusinessOrdersViewModel,
) {
    val rows = state.rows
    when {
        rows == null && state.error != null ->
            item(key = "failed") {
                Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                    Text(state.error, color = commercePalette.down, fontSize = 14.sp)
                    CommerceButton(
                        title = "Try again",
                        onClick = viewModel::readOrderable,
                        style = CommerceButtonStyle.Outline,
                        modifier = Modifier.fillMaxWidth(),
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
        rows.isEmpty() && state.incomplete.isEmpty() ->
            item(key = "nothing") { Text("Nothing is left to switch on.", color = commercePalette.textSecondary, fontSize = 14.sp) }
        else -> {
            if (rows.size > 1) {
                item(key = "all") {
                    CommerceButton(
                        title = if (state.everyTicked) "Untick all" else "Tick all ${rows.size}",
                        onClick = viewModel::tickEveryOrderable,
                        style = CommerceButtonStyle.Outline,
                        enabled = !state.saving,
                        minHeight = 44.dp,
                        modifier = Modifier.padding(bottom = Spacing.s1).testTag("businessOrders.orderable.all"),
                    )
                }
            }
            itemsIndexed(rows, key = { _, row -> "item.${row.id}" }) { index, row ->
                if (index > 0) HorizontalDivider(color = commercePalette.borderSubtle)
                OrderableLine(row, ticked = row.id in state.ticked, enabled = !state.saving) { viewModel.tickOrderable(row.id) }
            }
            if (state.incomplete.isNotEmpty()) {
                item(key = "choices") {
                    Column(
                        modifier = Modifier.padding(top = if (rows.isEmpty()) 0.dp else Spacing.s5, bottom = Spacing.s1),
                        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
                    ) {
                        CommerceLabel("Add their choices first")
                        Text(
                            "Their sizes or colors couldn't be imported, so people couldn't say which one they want. " +
                                "In your catalog, open one, turn on “Order for pickup” and add its choices.",
                            color = commercePalette.textSecondary,
                            fontSize = 13.sp,
                            lineHeight = 18.sp,
                        )
                    }
                }
                itemsIndexed(state.incomplete, key = { _, row -> "incomplete.${row.id}" }) { index, row ->
                    if (index > 0) HorizontalDivider(color = commercePalette.borderSubtle)
                    ItemWords(row, Modifier.fillMaxWidth().heightIn(min = 48.dp))
                }
            }
        }
    }
}

/** The save button, with what went wrong over it, always in reach under the list. */
@Composable
private fun SaveOrderable(
    state: OrdersOrderableUi,
    error: String?,
    onSave: () -> Unit,
) {
    val palette = commercePalette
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
        error?.let { SaveProblem(it) }
        CommerceButton(
            title =
                when (state.ticked.size) {
                    0 -> "Tick what people can order"
                    1 -> "Let people order this item"
                    else -> "Let people order these ${state.ticked.size}"
                },
            onClick = onSave,
            enabled = state.ticked.isNotEmpty(),
            loading = state.saving,
            modifier = Modifier.fillMaxWidth().testTag("businessOrders.orderable.save"),
        )
    }
}

@Composable
private fun SaveProblem(
    words: String,
    modifier: Modifier = Modifier,
) = CommerceBanner(
    words,
    CommerceTone.Bad,
    modifier = modifier.semantics { liveRegion = LiveRegionMode.Polite }.testTag("businessOrders.orderableSheet.error"),
)

@Composable
private fun OrderableLine(
    row: StockRow,
    ticked: Boolean,
    enabled: Boolean,
    onToggle: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = 52.dp)
                .toggleable(value = ticked, enabled = enabled, role = Role.Checkbox, onValueChange = { onToggle() })
                .testTag("businessOrders.orderable.${row.id}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Checkbox(checked = ticked, onCheckedChange = null, colors = CheckboxDefaults.colors(checkedColor = commercePalette.accent))
        ItemWords(row, Modifier.weight(1f))
    }
}

/** Its name, and its price at the end of the line. */
@Composable
private fun ItemWords(
    row: StockRow,
    modifier: Modifier = Modifier,
) {
    val palette = commercePalette
    Row(modifier = modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        Text(row.name, color = palette.text, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
        row.priceCents?.let { Text(MoneyText.money(it), color = palette.textSecondary, fontSize = 13.5.sp) }
    }
}

private const val LOADING_ROWS = 4
