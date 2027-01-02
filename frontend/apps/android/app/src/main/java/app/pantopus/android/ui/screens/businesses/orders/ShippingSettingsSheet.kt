@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.PantopusIcon

// "Shipping" in the ordering settings, beside "Delivery" and drawn with its parts: the shop's own answers, an example order worked out
// with them, and what counts toward free, with Save under them.

/** The way in, among the ordering settings. Nothing until a shop can have shipping. */
@Composable
internal fun ShippingSettingsWayIn(
    ui: ShippingSettingsUi,
    onOpen: () -> Unit,
) {
    val words = ui.wayIn ?: return
    SettingWayIn("Shipping", words, "businessOrders.settings.shipping", onOpen)
}

@Composable
internal fun ShippingSettingsSheet(
    ui: ShippingSettingsUi,
    viewModel: ShippingSettingsViewModel,
) {
    SettingPage(
        page =
            SettingPageUi(
                title = "Shipping",
                tag = "shippingSettings",
                ready = ui.ready,
                failed = ui.failed,
                saving = ui.saving,
                changed = ui.changed,
                refusals = ui.refusals,
                firstProblem = ui.problems.firstOrNull()?.text,
                done = ui.done,
            ),
        onRetry = viewModel::open,
        onClose = viewModel::close,
        foot = { modifier -> ShippingFoot(ui, viewModel::save, modifier) },
    ) {
        ShippingSettingsForm(ui, viewModel)
        ExampleCard(
            card =
                ExampleCardUi(
                    example = ui.example,
                    tag = "shippingSettings.example",
                    hasAmounts = ui.exampleAsk != null,
                    canEditMoney = ui.canEditMoney,
                    taxed = (ui.owner?.taxRateBps ?: 0) > 0,
                    charge = "Shipping",
                ),
            onAgain = viewModel::tryExampleAgain,
            onOffer = viewModel::withOffer,
        )
        WhatCounts("shippingSettings.counts", "Tax, tips, delivery and shipping fees don’t count")
    }
    ui.choosing?.let { ShippedItemsSheet(it, viewModel, mayPrice = ui.canEditMoney) }
}

/** The shop's own answers: on or off with the reason, what it costs, how soon it leaves, the items it ships, when it is free. */
@Composable
private fun ShippingSettingsForm(
    ui: ShippingSettingsUi,
    viewModel: ShippingSettingsViewModel,
) {
    CommerceCard {
        SettingSwitch(
            title = "Shipping",
            detail = "You send it by a carrier, within ${ui.saved?.state ?: "your state"}",
            on = ui.form.on,
            enabled = ui.canSwitch && !ui.saving,
            tag = "shippingSettings.on",
            modifier = Modifier.comesIntoSight(ui.refusals, ui.isFirst(ShippingField.Enabled)),
        ) { on -> viewModel.change(ShippingField.Enabled) { it.copy(on = on) } }
        HorizontalDivider(color = commercePalette.border)
        ui.switchNote?.let { SettingNote(it, "shippingSettings.whyNot") }
        if (ui.canEdit && !ui.canEditMoney) {
            SettingSmall(
                "You can change when it leaves and what you ship. Only someone who manages the money can change prices or turn this on.",
                Modifier.testTag("shippingSettings.noMoney"),
            )
        }
        Beside(
            { Charge(ui, viewModel) },
            { LeavesWithin(ui, viewModel) },
        )
        ShippedItems(ui, viewModel::chooseItems)
        SettingSmall(
            "Business days are Monday to Friday, counted from when you accept the order. A big item can cost more to ship: add that " +
                "where you choose your items. Buyers always see it, also when shipping is free.",
        )
        FreeShippingFrom(ui, viewModel)
    }
}

private fun ShippingSettingsUi.isFirst(field: ShippingField): Boolean = problems.firstOrNull()?.field == field

@Composable
private fun Charge(
    ui: ShippingSettingsUi,
    viewModel: ShippingSettingsViewModel,
) {
    Labelled("You charge", ui.said(ShippingField.Fee), ShippingField.Fee.tag) {
        ShippingAmount(ui, viewModel, ShippingField.Fee, "You charge", "$0.00")
    }
}

/** [field] is [ShippingField.Fee] or, for the other free line, [ShippingField.Line]. */
@Suppress("LongParameterList") // what a box says
@Composable
private fun ShippingAmount(
    ui: ShippingSettingsUi,
    viewModel: ShippingSettingsViewModel,
    field: ShippingField,
    label: String,
    placeholder: String,
) {
    val isFee = field == ShippingField.Fee
    SettingAmount(
        amount =
            SettingAmountUi(
                label = label,
                value = if (isFee) ui.form.fee else ui.form.other,
                placeholder = placeholder,
                tag = field.tag,
                enabled = ui.mayChange(field) && !ui.saving,
                problem = ui.said(field),
                refusals = ui.refusals,
                isFirst = ui.isFirst(field),
            ),
        onType = { typed -> viewModel.change(field) { if (isFee) it.copy(fee = typed) else it.copy(other = typed) } },
        onLeft = { viewModel.tidy(field) },
    )
}

@Composable
private fun LeavesWithin(
    ui: ShippingSettingsUi,
    viewModel: ShippingSettingsViewModel,
) {
    var open by remember { mutableStateOf(false) }
    val sight = Modifier.comesIntoSight(ui.refusals, ui.isFirst(ShippingField.Days))
    Labelled("Leaves within", ui.said(ShippingField.Days), ShippingField.Days.tag, sight) {
        Box {
            Chosen(
                "Leaves within",
                businessDays(ui.form.days),
                tag = ShippingField.Days.tag,
                icon = PantopusIcon.ChevronDown,
                enabled = ui.canEdit && !ui.saving,
                onClick = { open = true },
            )
            DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                (1..MOST_BUSINESS_DAYS).forEach { days ->
                    DropdownMenuItem(
                        text = { Text(businessDays(days)) },
                        onClick = {
                            open = false
                            viewModel.change(ShippingField.Days) { it.copy(days = days) }
                        },
                        modifier = Modifier.testTag("${ShippingField.Days.tag}.$days"),
                    )
                }
            }
        }
    }
}

private fun businessDays(days: Int): String = "$days business day${if (days == 1) "" else "s"}"

@Composable
private fun ShippedItems(
    ui: ShippingSettingsUi,
    onChoose: () -> Unit,
) {
    val items = ui.saved?.items
    val words =
        when {
            items == null || items.shipped == 0 -> "Choose items"
            items.shipped == items.orderable -> "All ${items.orderable}"
            else -> "${items.shipped} of ${items.orderable}"
        }
    Labelled("Items you ship", problem = null, tag = "shippingSettings.items") {
        Chosen(
            "Items you ship",
            words,
            tag = "shippingSettings.items",
            icon = PantopusIcon.ChevronRight,
            enabled = ui.saved?.canChooseItems == true && !ui.saving,
            quiet = items == null || items.shipped == 0,
            onClick = onChoose,
        )
    }
}

@Composable
private fun FreeShippingFrom(
    ui: ShippingSettingsUi,
    viewModel: ShippingSettingsViewModel,
) {
    Column(
        modifier = Modifier.comesIntoSight(ui.refusals, ui.isFirst(ShippingField.Line)),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        FreeFromChips(
            title = "Free shipping from",
            chosen = ui.form.line,
            enabled = ui.canEditMoney && !ui.saving,
            tag = "shippingSettings.line",
        ) { line -> viewModel.change(ShippingField.Line) { it.copy(line = line) } }
        if (ui.form.line == FreeLine.Other) {
            Row {
                Box(Modifier.weight(1f)) {
                    ShippingAmount(ui, viewModel, ShippingField.Line, "Free shipping from, another amount", "$60.00")
                }
                Box(Modifier.weight(1f))
            }
        }
        ui.said(ShippingField.Line)?.let { SettingProblem(it, ShippingField.Line.tag) }
        SettingSmall("We count your prices after specials, before coupons and rewards.")
    }
}

@Composable
private fun ShippingFoot(
    ui: ShippingSettingsUi,
    onSave: () -> Unit,
    modifier: Modifier,
) {
    SettingFoot(
        foot =
            SettingFootUi(
                tag = "shippingSettings",
                problem = ui.barProblem,
                note = if (!ui.canEdit) ROLE_CAN_SEE else ui.done ?: NEW_ORDERS_ONLY,
                isDone = ui.done != null,
                canSave = ui.canEdit,
                saving = ui.saving,
            ),
        onSave = onSave,
        modifier = modifier,
    )
}

/** Which of the items people can order the shop ships, and what a big one costs more. */
@Composable
private fun ShippedItemsSheet(
    state: BroughtUi,
    viewModel: ShippingSettingsViewModel,
    mayPrice: Boolean,
) {
    val always = if (mayPrice) " What a big item costs more is always charged, also when shipping is free." else ""
    ItemChoiceSheet(
        state = state,
        words =
            ItemChoiceWords(
                tag = "shippedItems",
                title = "Items you ship",
                how =
                    "Tick what you can send in a parcel. Fresh food and anything that breaks or spoils on the way stays out. An order " +
                        "with something you don’t ship can’t be shipped.$always",
            ),
        actions =
            ItemChoiceActions(
                close = viewModel::closeItems,
                retry = viewModel::readItems,
                tick = viewModel::tickItem,
                tickEvery = viewModel::tickEveryItem,
                save = viewModel::saveItems,
            ),
        charge = ItemCharge(mayPrice = mayPrice, type = viewModel::typeMore, left = viewModel::tidyMore),
    )
}

private const val MOST_BUSINESS_DAYS = 10
