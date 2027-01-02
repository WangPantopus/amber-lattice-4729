@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.orders

import app.pantopus.android.data.api.models.orders.BuyerOrderDto
import app.pantopus.android.data.api.models.orders.DeliveryState
import app.pantopus.android.data.api.models.orders.OrderItemDto
import app.pantopus.android.data.api.models.orders.OrderStatus
import app.pantopus.android.data.api.models.orders.ShippingState
import app.pantopus.android.data.orders.BagLine
import app.pantopus.android.data.orders.clockWords
import app.pantopus.android.ui.screens.businesses.money.MoneyText

/** How far along its four steps ([stepNames]) an order is; null once it ended another way. */
internal val BuyerOrderDto.step: Int?
    get() =
        when (if (isUnconfirmed) null else status) {
            OrderStatus.PENDING_PAYMENT, OrderStatus.PLACED -> 0
            OrderStatus.ACCEPTED, OrderStatus.PREPARING -> 1
            // One the shop brings or ships, packed or back at the shop: it isn't on its way, whatever happened before.
            OrderStatus.READY -> if (!isSent || isOnItsWay) 2 else 1
            OrderStatus.COMPLETED -> 3
            else -> null
        }

internal val BuyerOrderDto.stepNames: List<String>
    get() =
        listOf("Sent", "Accepted") +
            when {
                shipping != null -> listOf("Shipped", "Delivered")
                delivery != null -> listOf("On its way", "Delivered")
                else -> listOf("Ready", "Picked up")
            }

/** One that was lost is still with the carrier, as far as anybody knows. */
private val BuyerOrderDto.isOnItsWay: Boolean
    get() = delivery?.state == DeliveryState.OUT || shipping?.state == ShippingState.OUT || shipping?.state == ShippingState.LOST

/** Brought or shipped, and the shop is cancelling it. */
internal val BuyerOrderDto.isBeingCalledOff: Boolean get() = delivery?.isCalledOff == true || shipping?.isCalledOff == true

/** Back at the shop, or lost on the way: something to look at. */
private val BuyerOrderDto.cameBack: Boolean
    get() = delivery?.state == DeliveryState.BACK || shipping?.state == ShippingState.BACK || shipping?.state == ShippingState.LOST

/** The buyer's one sentence about what went wrong, where something did. */
internal val BuyerOrderDto.sentLine: String? get() = delivery?.line ?: shipping?.line

/** Not for a delivery that is being cancelled, or was collected at the shop after all: it goes no way that the steps draw. */
internal val BuyerOrderDto.showsSteps: Boolean get() = step != null && !isBeingCalledOff && delivery?.isCollected != true

/** Where a delivery or a parcel stands, once it was accepted: the server's own words, as on the shop's side. */
private val BuyerOrderDto.deliveryLine: String?
    get() {
        if (!isSent) return null
        return when (status) {
            OrderStatus.ACCEPTED, OrderStatus.PREPARING, OrderStatus.READY, OrderStatus.COMPLETED ->
                statusText?.takeIf { it.isNotBlank() }
                    ?: when {
                        status == OrderStatus.COMPLETED -> if (delivery?.isCollected == true) "Collected" else "Delivered"
                        delivery?.state == DeliveryState.OUT -> "On its way"
                        delivery?.state == DeliveryState.BACK -> "Not delivered yet"
                        shipping?.state == ShippingState.OUT -> "Shipped"
                        shipping?.state == ShippingState.BACK -> "Came back to the shop"
                        shipping?.state == ShippingState.LOST -> "Lost on the way"
                        else -> "Accepted"
                    }
            else -> null
        }
    }

/** The order's state in one short line, with the time it should be ready. */
internal val BuyerOrderDto.statusLine: String
    get() {
        // An order for later is ready for its own pickup time, which stands beside this line.
        val ready = clockWords(readyByAt).takeIf { scheduledForAt == null }
        if (isUnconfirmed) return "Closed"
        deliveryLine?.let { return it }
        return when (status) {
            OrderStatus.PENDING_PAYMENT -> "Payment not finished"
            OrderStatus.PLACED -> "Sent · waiting for an answer"
            OrderStatus.ACCEPTED, OrderStatus.PREPARING -> if (ready != null) "Accepted · ready around $ready" else "Accepted"
            OrderStatus.READY -> "Ready for pickup!"
            OrderStatus.COMPLETED -> "Picked up"
            OrderStatus.DECLINED -> "Declined"
            OrderStatus.CANCELLED -> "Cancelled"
            OrderStatus.EXPIRED -> "Nobody answered in time"
            OrderStatus.NO_SHOW -> "Not collected"
            else -> statusText ?: status.replace('_', ' ').replaceFirstChar(Char::uppercase)
        }
    }

internal val BuyerOrderDto.statusTone: CommerceTone
    get() =
        when (if (isUnconfirmed) null else status) {
            null -> CommerceTone.Plain
            OrderStatus.PLACED, OrderStatus.PENDING_PAYMENT -> CommerceTone.Wait
            OrderStatus.ACCEPTED, OrderStatus.PREPARING -> if (isBeingCalledOff) CommerceTone.Wait else CommerceTone.Business
            // One the shop brings or ships isn't waiting for them once it is packed.
            OrderStatus.READY ->
                when {
                    !isSent -> CommerceTone.Good
                    isBeingCalledOff || cameBack -> CommerceTone.Wait
                    else -> CommerceTone.Business
                }
            OrderStatus.COMPLETED -> CommerceTone.Good
            else -> CommerceTone.Bad
        }

/** What became of the money when an order ended without a pickup. */
internal val BuyerOrderDto.endedMoneyLine: String?
    get() =
        when {
            step != null -> null
            // Nobody knows whether it was picked up, so nothing is said of the money.
            isUnconfirmed -> "Nobody marked it as picked up, so it was closed after a day. If you didn't get it, ask $businessName."
            // The bank sent a refund back: why it ended says what became of the money.
            refund != null -> null
            // The server's words, which its notice says too.
            !endedText.isNullOrBlank() -> endedText
            // Paid at the counter, or not at all: nothing here knows of money.
            !isPrepaid -> if (status == OrderStatus.NO_SHOW) null else "Nothing was charged."
            paymentState == "partially_refunded" -> "$backText of your payment is on its way back to your card."
            paymentState == "refunded" -> "$backText is on its way back to your card."
            paymentState == "released" -> "Your card hold was let go. Nothing was charged."
            paymentState == "releasing" -> "Your card hold is being let go. This page says when it's done."
            // Charged, and none of it back yet: a refund that is still to come, or a question at the bank.
            paymentState == "paid" -> "Your card was charged, and nothing has come back yet. This page says when it does."
            // Not confirmed yet, or a word this app doesn't know: said as it is, never as done.
            else -> "Your card is still being settled. This page says when it's done."
        }

private val BuyerOrderDto.backText: String
    get() {
        val known = refundedText ?: refundedCents?.takeIf { it > 0 }?.let(MoneyText::money)
        return known ?: if (paymentState == "refunded") "Your money" else "Part"
    }

/** What became of an order that was started from a bag before. */
internal enum class Became {
    /** Its card isn't authorized yet. */
    Open,

    /** The business has it, or had it. */
    In,

    /** It came to nothing, and nothing of it is left on a card. */
    Over,

    /** It came to nothing, and nobody knows yet that its card hold is gone. */
    Settling,

    /** It came to nothing, and money that was charged isn't all back. */
    Charged,
}

internal val BuyerOrderDto.became: Became
    get() =
        when {
            status == OrderStatus.PENDING_PAYMENT -> Became.Open
            // One paid at pickup that the business declined, or never answered, did reach it.
            status != OrderStatus.CANCELLED && !(isPrepaid && status in setOf(OrderStatus.EXPIRED, OrderStatus.DECLINED)) -> Became.In
            !isPrepaid || paymentState == "released" || paymentState == "refunded" -> Became.Over
            paymentState == "paid" || paymentState == "partially_refunded" -> Became.Charged
            else -> Became.Settling
        }

/** It ended, and its card isn't settled yet: worth asking about again. */
internal val BuyerOrderDto.isSettling: Boolean
    get() = step == null && !isUnconfirmed && isPrepaid && paymentState in setOf("releasing", "paid")

internal val BuyerOrderDto.total: String get() = totalText ?: MoneyText.money(totalCents)

internal val BuyerOrderDto.businessName: String get() = business?.name?.takeIf { it.isNotBlank() } ?: "the store"

/** "2× Iced Latte, 1× Country Loaf". */
internal fun itemsLine(items: List<OrderItemDto>?): String = items.orEmpty().joinToString(", ") { "${it.quantity}× ${it.name}" }

/** The order's items as bag lines, for "Order again", by the names and at the prices of then. One deleted since is still named. */
internal fun bagLines(order: BuyerOrderDto): List<BagLine> =
    order.items.orEmpty().mapIndexed { index, item ->
        BagLine(
            itemId = item.catalogItemId ?: "gone-$index",
            name = item.name,
            unitCents = item.unitPriceCents,
            modifiersCents = item.modifiersCents ?: 0,
            optionIds = item.modifierOptionIds.orEmpty(),
            modifiersSummary = item.modifiersSummary?.takeIf { it.isNotBlank() },
            note = item.itemNote?.takeIf { it.isNotBlank() },
            quantity = item.quantity,
        )
    }
