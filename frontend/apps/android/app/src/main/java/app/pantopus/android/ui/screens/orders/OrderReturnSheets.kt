@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.orders

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardCapitalization
import app.pantopus.android.data.api.models.orders.BuyerOrderDto
import app.pantopus.android.data.api.models.orders.BuyerReturnDto
import app.pantopus.android.data.api.models.orders.ReturnActionDto
import app.pantopus.android.data.api.models.orders.ReturnBackDto
import app.pantopus.android.data.api.models.orders.ReturnChoiceItemDto
import app.pantopus.android.data.api.models.orders.ReturnChooseDto
import app.pantopus.android.data.api.models.orders.ReturnState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.businesses.orders.OrdersSheetFrame
import app.pantopus.android.ui.theme.Spacing

private const val OTHER = "other"
private const val OFFLINE = "You're offline. Nothing is sent until you press the button again."

/** What of an item comes back for a count of it. */
private fun ReturnChoiceItemDto.backFor(count: Int): ReturnBackDto? = back.orEmpty().getOrNull(count - 1)

private fun ReturnChoiceItemDto.most(): Int = back?.size?.takeIf { it > 0 } ?: (quantity ?: 1)

/** "Send something back": what, why and how, and what comes back before they ask. */
@Composable
internal fun SendBackSheet(
    order: BuyerOrderDto,
    returns: BuyerReturnDto,
    ui: OrderReturnUi,
    online: Boolean,
    viewModel: OrderReturnViewModel,
) {
    val choose = returns.choose ?: return
    // Only what can still be chosen is sent and added up.
    val picked =
        choose.items.orEmpty().mapNotNull { item ->
            val count = ui.counts[item.id] ?: return@mapNotNull null
            item to count.coerceAtMost(item.most())
        }
    val ready =
        online && picked.isNotEmpty() && ui.reason != null && ui.way != null && (ui.reason != OTHER || ui.words.isNotBlank())
    OrdersSheetFrame(
        title = "Send something back",
        onDismiss = viewModel::close,
        tag = "orderReturn.sheet",
        error = ui.problem,
        busy = ui.busy,
    ) {
        WhatGoesBack(choose, ui, viewModel)
        CommerceCard {
            ReturnHeading("Why?")
            choose.reasons.orEmpty().forEach { reason ->
                val key = reason.key ?: return@forEach
                ReturnPickRow(reason.words, ui.reason == key, "orderReturn.reason.$key", { viewModel.reason(key) }, enabled = !ui.busy)
            }
            if (ui.reason != null) {
                PantopusTextField(
                    label = if (ui.reason == OTHER) "What is it?" else "Anything else? (optional)",
                    value = ui.words,
                    onValueChange = viewModel::words,
                    enabled = !ui.busy,
                    minLines = 2,
                    fieldTestTag = "orderReturn.words",
                )
            }
        }
        CommerceCard {
            ReturnHeading("How?")
            choose.ways.orEmpty().forEach { way ->
                val key = way.key ?: return@forEach
                ReturnPickRow(
                    way.words,
                    ui.way == key,
                    "orderReturn.way.$key",
                    { viewModel.way(key) },
                    detail = way.line,
                    enabled = !ui.busy,
                )
            }
        }
        WhatComesBack(picked, choose.notRefunded)
        if (!online) ReturnSmall(OFFLINE)
        CommerceButton(
            title = returns.buttonText ?: returns.action(ReturnActionDto.START)?.label.orEmpty(),
            onClick = { viewModel.ask(order.id, picked.mapNotNull { (item, count) -> item.id?.let { it to count } }.toMap()) },
            enabled = ready,
            loading = ui.busy,
            modifier = Modifier.fillMaxWidth().testTag("orderReturn.send"),
        )
    }
}

@Composable
private fun WhatGoesBack(
    choose: ReturnChooseDto,
    ui: OrderReturnUi,
    viewModel: OrderReturnViewModel,
) = CommerceCard {
    ReturnHeading("What goes back?")
    choose.items.orEmpty().forEach { item ->
        val id = item.id ?: return@forEach
        val count = ui.counts[id]
        ReturnPickRow(
            label = item.name.orEmpty(),
            selected = count != null,
            tag = "orderReturn.item.$id",
            onClick = { viewModel.count(id, if (count == null) 1 else 0) },
            detail = item.backFor(count ?: 1)?.goodsCents?.let(MoneyText::money),
            many = true,
            enabled = !ui.busy,
        )
        if (count != null && item.most() > 1) {
            CommerceStepper(
                quantity = count,
                name = item.name.orEmpty(),
                onStep = { step -> if (!ui.busy) viewModel.count(id, (count + step).coerceIn(1, item.most())) },
                tag = "orderReturn.item.$id.count",
                max = item.most(),
                removes = false,
            )
        }
    }
}

@Composable
private fun WhatComesBack(
    picked: List<Pair<ReturnChoiceItemDto, Int>>,
    notRefunded: String?,
) {
    if (picked.isEmpty() && notRefunded == null) return
    CommerceCard(modifier = Modifier.testTag("orderReturn.back")) {
        val backs = picked.mapNotNull { (item, count) -> item.backFor(count)?.let { item to it } }
        if (backs.isNotEmpty()) {
            picked.forEach { (item, count) ->
                val name = if (count > 1) "$count × ${item.name.orEmpty()}" else item.name.orEmpty()
                item.backFor(count)?.goodsCents?.let { CommerceAmountRow(name, MoneyText.money(it)) }
            }
            val tax = backs.sumOf { it.second.taxCents ?: 0 }
            if (tax > 0) CommerceAmountRow("Its tax", MoneyText.money(tax))
            HorizontalDivider(color = commercePalette.borderSubtle)
            CommerceAmountRow("You get back", MoneyText.money(backs.sumOf { it.second.cents ?: 0 }), total = true)
        }
        notRefunded?.let { ReturnSmall(it) }
    }
}

/** "Your tracking number": both, or "I sent it" without. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun TrackingSheet(
    order: BuyerOrderDto,
    returns: BuyerReturnDto,
    ui: OrderReturnUi,
    online: Boolean,
    viewModel: OrderReturnViewModel,
) = OrdersSheetFrame(
    title = "Your tracking number",
    onDismiss = viewModel::close,
    tag = "orderReturn.tracking",
    error = ui.problem,
    busy = ui.busy,
) {
    ReturnSmall("Carrier")
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        returns.carriers.orEmpty().forEach { carrier ->
            val key = carrier.key ?: return@forEach
            CommerceChip(
                text = carrier.words,
                selected = ui.carrier == key,
                onClick = { viewModel.carrier(key) },
                enabled = !ui.busy,
                modifier = Modifier.testTag("orderReturn.carrier.$key"),
            )
        }
    }
    PantopusTextField(
        label = "Number (optional)",
        value = ui.number,
        onValueChange = viewModel::number,
        enabled = !ui.busy,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, autoCorrectEnabled = false),
        fieldTestTag = "orderReturn.number",
    )
    ReturnSmall("With it, both of you can see it arrive.")
    if (!online) ReturnSmall(OFFLINE)
    CommerceButton(
        title =
            when {
                returns.state == ReturnState.SENT -> "Save"
                ui.number.isBlank() -> "I sent it, without a number"
                else -> "I sent it"
            },
        onClick = { viewModel.sent(order.id) },
        enabled = online && (ui.number.isBlank() || ui.carrier != null),
        loading = ui.busy,
        modifier = Modifier.fillMaxWidth().testTag("orderReturn.sent.send"),
    )
}
