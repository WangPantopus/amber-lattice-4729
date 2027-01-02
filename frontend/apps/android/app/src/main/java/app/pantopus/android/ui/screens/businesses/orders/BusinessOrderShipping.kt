@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import app.pantopus.android.data.api.models.orders.BusinessOrderDto
import app.pantopus.android.data.api.models.orders.OrderShippingDto
import app.pantopus.android.data.api.models.orders.OrderStatus
import app.pantopus.android.data.api.models.orders.ShippingState
import app.pantopus.android.data.orders.commerceInstant
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Spacing
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** With the carrier, as far as anybody knows: a lost one too. */
private val OrderShippingDto.isWithCarrier: Boolean get() = state == ShippingState.OUT || state == ShippingState.LOST

/** It came back, or was lost: it is shipped again, or the order is cancelled. */
private val OrderShippingDto.isGone: Boolean get() = state == ShippingState.BACK || state == ShippingState.LOST

private val ENDED_UNSENT = setOf(OrderStatus.CANCELLED, OrderStatus.DECLINED, OrderStatus.EXPIRED)

private val SENT_DAY = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.US)

/** "Mon, Jan 4", on the store's own clock. */
private fun sentDay(
    iso: String?,
    timezone: String?,
): String? {
    val zone = timezone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()
    return commerceInstant(iso)?.atZone(zone)?.format(SENT_DAY)
}

/** That it is sent by a carrier, where it is now, and what isn't in it. */
@Composable
internal fun TicketShipping(order: BusinessOrderDto) {
    val shipping = order.shipping ?: return
    val ended = order.status in ENDED_UNSENT
    val calledOff = shipping.isCalledOff == true
    val late = shipping.isLate == true && !calledOff && order.status !in OrderStatus.CLOSED
    val changed = shipping.addressChanged == true
    val words =
        listOfNotNull(
            shippingStands(order, shipping),
            shipping.trackingNumber?.let { "Tracking number: $it" },
            "Your customer is asked whether it arrived. You’re paid 48 hours after they say yes.".takeIf { shipping.waitsForBuyer == true },
            "It should have left by now.".takeIf { late },
            "Your customer changed the address. Look before you ship it.".takeIf { changed },
        ) + shipping.leftOut.orEmpty().map { entry -> "Not in it: ${entry.words}${entry.text?.let { " · $it" }.orEmpty()}" }
    val warns = !ended && (calledOff || changed || late || shipping.isGone)
    CommerceBanner(
        title = "Shipping",
        text = words.joinToString("\n"),
        tone = if (warns) CommerceTone.Wait else CommerceTone.Business,
        // What a colleague did is read out as it comes.
        modifier = Modifier.testTag("businessOrders.shipping").semantics { liveRegion = LiveRegionMode.Polite },
        action = carrierPage(shipping),
    )
}

/** The carrier's own page for its number, where there is one. */
@Composable
private fun carrierPage(shipping: OrderShippingDto): (@Composable () -> Unit)? {
    val links = LocalUriHandler.current
    val url = shipping.trackingUrl?.takeIf { it.startsWith("https://") } ?: return null
    return {
        CommerceButton(
            title = shipping.carrierName?.let { "Track on $it" } ?: "Track it",
            onClick = { runCatching { links.openUri(url) } },
            style = CommerceButtonStyle.Outline,
            icon = PantopusIcon.ExternalLink,
            minHeight = Spacing.s12,
            modifier = Modifier.testTag("businessOrders.shipping.track"),
        )
    }
}

private fun shippingStands(
    order: BusinessOrderDto,
    shipping: OrderShippingDto,
): String {
    fun on(iso: String?) = sentDay(iso, order.pickupTimezone)?.let { " $it" }.orEmpty()
    val carrier = shipping.carrierName?.takeIf { shipping.carrier != "other" }?.let { " with $it" }.orEmpty()
    return when {
        order.status in ENDED_UNSENT -> "This order isn’t shipped."
        order.status == OrderStatus.COMPLETED -> "Arrived${on(shipping.deliveredAt)}. Your money follows 48 hours after that."
        shipping.isCalledOff == true && shipping.isWithCarrier ->
            "This order is being cancelled. It’s with the carrier: ask them to send it back."
        shipping.isCalledOff == true -> "This order is being cancelled. Don’t ship it."
        shipping.state == ShippingState.OUT -> "Shipped${on(shipping.shippedAt)}$carrier."
        shipping.state == ShippingState.BACK -> "${shipping.whyText ?: "It came back"}. Ship it again, or cancel the order."
        shipping.state == ShippingState.LOST -> "It was lost on the way. Ship it again, or cancel the order."
        order.status == OrderStatus.PLACED -> "You ship this one."
        else -> shipping.leavesByText?.let { "$it." } ?: "You ship this one."
    }
}

/**
 * Where it goes, and what to do next: the server says what this person may do, and refuses a step from a screen that is behind. The address
 * and what isn't in it work as a delivery's do.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun TicketShippingSteps(
    order: BusinessOrderDto,
    can: Set<String>,
    working: Boolean,
    actions: OrderTicketActions,
    onPacked: () -> Unit,
) {
    val shipping = order.shipping ?: return
    val ask = actions.shipping.ask
    if (shipping.hasAddress == true) TicketAddress(actions.delivery, shipped = true)
    if ("ready" in can) TicketStep("Packed", "shipping.packed", main = false, working = working, onClick = onPacked)
    if ("shipping_ship" in can) {
        val title = if (shipping.isGone) "Ship it again" else "Mark as shipped"
        TicketStep(title, "shipping.ship", main = true, working = working) { ask(ShippingQuestion.Ship) }
    }
    if ("shipping_said" in can) {
        TicketStep("The carrier says it was delivered", "shipping.said", main = true, working = working) { ask(ShippingQuestion.Said) }
    }
    if ("shipping_number" in can && shipping.trackingNumber == null) {
        TicketStep("Add the tracking number", "shipping.number", main = true, working = working) { ask(ShippingQuestion.Number) }
    }
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        if ("shipping_number" in can && shipping.trackingNumber != null) {
            TicketSmall("Change the tracking number", "shipping.number", working) { ask(ShippingQuestion.Number) }
        }
        if ("shipping_back" in can) CameBack(shipping.isCalledOff == true, working, actions.shipping)
        if ("shipping_lost" in can) TicketSmall("It was lost", "shipping.lost", working) { ask(ShippingQuestion.Lost) }
        if ("delivery_leave_out" in can && order.items.orEmpty().any { order.left(it) > 0 }) {
            TicketSmall("Something isn’t in it", "shipping.missing", working) { actions.delivery.ask(DeliveryQuestion.Missing) }
        }
    }
}

@Composable
private fun CameBack(
    calledOff: Boolean,
    working: Boolean,
    actions: TicketShippingActions,
) = if (calledOff) {
    TicketSmall("It’s back at the shop", "shipping.back", working, actions.broughtBack)
} else {
    TicketSmall("It came back", "shipping.back", working) { actions.ask(ShippingQuestion.Back) }
}
