@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.BusinessOrderDto
import app.pantopus.android.ui.components.PantopusFieldState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceChip
import app.pantopus.android.ui.screens.orders.CommerceLabel
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.colors
import app.pantopus.android.ui.screens.orders.commercePalette

/** Who can carry it, in the server's keys. */
private val CARRIERS =
    listOf("usps" to "USPS", "ups" to "UPS", "fedex" to "FedEx", "dhl" to "DHL", "other" to "Another carrier")

/** Why it came back, in the server's keys. */
private val SHIPPED_BACK_REASONS =
    listOf(
        "undeliverable" to "The carrier couldn’t deliver it",
        "refused" to "They didn’t take it",
        "wrong_address" to "The address isn’t right",
        "damaged" to "It was damaged on the way",
        "other" to "Something else",
    )

/** Whichever question about an order that is shipped is open. The answer is for the order as it was when it was asked. */
@Composable
internal fun BusinessOrderShippingSheets(
    orders: BusinessOrdersUi,
    ui: OrderShippingUi,
    viewModel: BusinessOrderShippingViewModel,
) {
    val asked = ui.asked ?: return
    val order = orders.order(asked.orderId) ?: return
    val number = order.orderNumber
    val working = order.id in ui.working
    when (asked.question) {
        ShippingQuestion.Ship -> CarrierSheet(order, ui, viewModel, changes = false)
        ShippingQuestion.Number -> CarrierSheet(order, ui, viewModel, changes = true)
        ShippingQuestion.Back -> CameBackSheet(order, ui, viewModel)
        ShippingQuestion.Said ->
            ShippingConfirm(
                title = "Does the carrier say $number was delivered?",
                text = "${nameOf(order)} is asked whether it arrived. You’re paid 48 hours after they say yes.",
                yes = "Yes, ask them",
                tag = "said",
                working = working,
                onDismiss = viewModel::close,
            ) { viewModel.saidDelivered(order) }
        ShippingQuestion.Lost ->
            ShippingConfirm(
                title = "Was $number lost?",
                text = "${nameOf(order)} is told. Then you can ship it again, or cancel it and give the money back.",
                yes = "Yes, it was lost",
                tag = "lost",
                working = working,
                bad = true,
                onDismiss = viewModel::close,
            ) { viewModel.lost(order) }
    }
}

/** Who carries it and its number: for "Mark as shipped", and to put the number right. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CarrierSheet(
    order: BusinessOrderDto,
    ui: OrderShippingUi,
    viewModel: BusinessOrderShippingViewModel,
    changes: Boolean,
) {
    val working = order.id in ui.working
    val customer = nameOf(order)
    val wrongNumber = ui.problem?.takeIf { ui.problemField == "number" }
    OrdersSheetFrame(
        title = if (changes) "The tracking number of ${order.orderNumber}" else "Mark ${order.orderNumber} as shipped",
        text =
            if (changes) {
                "$customer sees the new one on their order."
            } else {
                "$customer is told that it’s on its way. The address closes for you once it’s shipped."
            },
        onDismiss = viewModel::close,
        tag = "businessOrders.shipping.sheet",
        error = ui.problem.takeIf { wrongNumber == null },
        busy = working,
    ) {
        CommerceLabel("Who carries it")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            CARRIERS.forEach { (key, label) ->
                CommerceChip(
                    text = label,
                    selected = ui.carrier == key,
                    onClick = { viewModel.choose(key) },
                    enabled = !working,
                    modifier = Modifier.testTag("businessOrders.shipping.carrier.$key"),
                )
            }
        }
        PantopusTextField(
            label = if (changes) "Tracking number" else "Tracking number (optional)",
            value = ui.number,
            onValueChange = viewModel::type,
            state = wrongNumber?.let { PantopusFieldState.Error(it) } ?: PantopusFieldState.Default,
            fieldTestTag = "businessOrders.shipping.trackingNumber",
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, autoCorrectEnabled = false),
            enabled = !working,
        )
        Text(
            if (changes) "As it stands on the label." else "As it stands on the label. Without a number nobody can follow it.",
            color = commercePalette.textSecondary,
            fontSize = 12.5.sp,
        )
        CommerceButton(
            title = if (changes) "Save" else "Mark as shipped",
            onClick = { viewModel.send(order) },
            loading = working,
            enabled = ui.carrier != null && (!changes || ui.number.isNotBlank()),
            modifier = Modifier.fillMaxWidth().testTag("businessOrders.shipping.send"),
        )
        CommerceButton(
            title = if (changes) "Keep it" else "Not yet",
            onClick = viewModel::close,
            style = CommerceButtonStyle.Outline,
            enabled = !working,
            modifier = Modifier.fillMaxWidth().testTag("businessOrders.shipping.close"),
        )
    }
}

@Composable
private fun CameBackSheet(
    order: BusinessOrderDto,
    ui: OrderShippingUi,
    viewModel: BusinessOrderShippingViewModel,
) {
    val working = order.id in ui.working

    @Composable
    fun Why(
        key: String,
        words: String,
    ) = CommerceButton(
        title = words,
        onClick = { viewModel.back(order, key) },
        style = CommerceButtonStyle.Outline,
        enabled = !working,
        modifier = Modifier.fillMaxWidth().testTag("businessOrders.shipping.why.$key"),
    )
    OrdersSheetFrame(
        title = "Why did ${order.orderNumber} come back?",
        text = "${nameOf(order)} is told. Then you can ship it again or cancel it.",
        onDismiss = viewModel::close,
        tag = "businessOrders.shipping.backSheet",
        error = ui.problem,
        busy = working,
    ) {
        SHIPPED_BACK_REASONS.forEach { (key, words) -> Why(key, words) }
        Why(BusinessOrderShippingViewModel.NOT_SENT, "It hasn’t left after all")
    }
}

@Suppress("LongParameterList") // the words of one question, and its answer
@Composable
private fun ShippingConfirm(
    title: String,
    text: String,
    yes: String,
    tag: String,
    working: Boolean,
    onDismiss: () -> Unit,
    bad: Boolean = false,
    onYes: () -> Unit,
) = AlertDialog(
    onDismissRequest = onDismiss,
    title = { Text(title) },
    text = { Text(text) },
    confirmButton = {
        TextButton(onClick = onYes, enabled = !working, modifier = Modifier.testTag("businessOrders.shipping.$tag.yes")) {
            val words = if (working) "Sending…" else yes
            if (bad) Text(words, color = CommerceTone.Bad.colors().ink) else Text(words)
        }
    },
    dismissButton = { TextButton(onClick = onDismiss, enabled = !working) { Text("Not yet") } },
)
