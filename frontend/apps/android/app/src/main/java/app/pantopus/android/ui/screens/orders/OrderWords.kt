@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.orders

import app.pantopus.android.data.api.models.orders.BuyerOrderDto
import app.pantopus.android.data.api.models.orders.OrderItemDto
import app.pantopus.android.data.api.models.orders.OrderStatus
import app.pantopus.android.data.orders.BagLine
import app.pantopus.android.data.orders.clockWords
import app.pantopus.android.ui.screens.businesses.money.MoneyText

/** How far along the four steps an order is: sent, accepted, ready, picked up; null once it ended another way. */
internal val BuyerOrderDto.step: Int?
    get() =
        when (if (isUnconfirmed) null else status) {
            OrderStatus.PENDING_PAYMENT, OrderStatus.PLACED -> 0
            OrderStatus.ACCEPTED, OrderStatus.PREPARING -> 1
            OrderStatus.READY -> 2
            OrderStatus.COMPLETED -> 3
            else -> null
        }

/** The order's state in one short line, with the time it should be ready. */
internal val BuyerOrderDto.statusLine: String
    get() {
        // An order for later is ready for its own pickup time, which stands beside this line.
        val ready = clockWords(readyByAt).takeIf { scheduledForAt == null }
        if (isUnconfirmed) return "Closed"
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
            OrderStatus.ACCEPTED, OrderStatus.PREPARING -> CommerceTone.Business
            OrderStatus.READY, OrderStatus.COMPLETED -> CommerceTone.Good
            else -> CommerceTone.Bad
        }

/** What became of the money when an order ended without a pickup. */
internal val BuyerOrderDto.endedMoneyLine: String?
    get() =
        when {
            step != null -> null
            // Nobody knows whether it was picked up, so nothing is said of the money.
            isUnconfirmed -> "Nobody typed your pickup code, so it was closed after a day. If you didn't get it, ask $businessName."
            // The bank sent a refund back: why it ended says what became of the money.
            refund != null -> null
            !isPrepaid -> "Nothing was charged."
            (refundedCents ?: 0) > 0 -> "${refundedText ?: MoneyText.money(refundedCents ?: 0)} is on its way back to your card."
            paymentState == "refunded" -> "Your money is on its way back to your card."
            else -> "Your card hold was let go. Nothing was charged."
        }

internal val BuyerOrderDto.total: String get() = totalText ?: MoneyText.money(totalCents)

internal val BuyerOrderDto.businessName: String get() = business?.name?.takeIf { it.isNotBlank() } ?: "the store"

/** "2× Iced Latte, 1× Country Loaf". */
internal fun itemsLine(items: List<OrderItemDto>?): String = items.orEmpty().joinToString(", ") { "${it.quantity}× ${it.name}" }

/** The order's items as bag lines, for "Order again"; what the business no longer sells is left out. */
internal fun bagLines(order: BuyerOrderDto): List<BagLine> =
    order.items.orEmpty().mapNotNull { item ->
        BagLine(
            itemId = item.catalogItemId ?: return@mapNotNull null,
            name = item.name,
            unitCents = item.unitPriceCents,
            modifiersCents = item.modifiersCents ?: 0,
            optionIds = item.modifierOptionIds.orEmpty(),
            modifiersSummary = item.modifiersSummary?.takeIf { it.isNotBlank() },
            note = item.itemNote?.takeIf { it.isNotBlank() },
            quantity = item.quantity,
        )
    }
