@file:Suppress("PackageNaming", "MagicNumber", "LongMethod", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.BusinessOrderDto
import app.pantopus.android.data.api.models.orders.DeliveryState
import app.pantopus.android.data.api.models.orders.OrderCustomerDto
import app.pantopus.android.data.api.models.orders.OrderItemDto
import app.pantopus.android.data.api.models.orders.OrderStatus
import app.pantopus.android.data.api.models.orders.RefundAskDto
import app.pantopus.android.data.api.models.orders.ShippingState
import app.pantopus.android.data.orders.clockWords
import app.pantopus.android.data.orders.commerceInstant
import app.pantopus.android.ui.screens.business_profile.storefront.storeClockNote
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceCard
import app.pantopus.android.ui.screens.orders.CommerceChip
import app.pantopus.android.ui.screens.orders.CommercePill
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.colors
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

private const val MINUTE_MS = 60_000L
private const val LONG_WAIT_MS = 90 * MINUTE_MS

/** In place of the state of an order whose code nobody typed for a day. */
private const val UNCONFIRMED = "unconfirmed"

/** Prep times a counter picks with one tap. */
private val PREP_CHOICES = listOf(10, 15, 20, 30)

/** What the ticket's buttons do. */
data class OrderTicketActions(
    val setPrep: (Int) -> Unit,
    val accept: () -> Unit,
    val setStatus: (String) -> Unit,
    /** Declines a new order, or cancels one already accepted. */
    val decline: () -> Unit,
    /** With the request it answers; null when the shop refunds by itself. */
    val refund: (askId: String?) -> Unit,
    /** "We can't refund this". */
    val sayNo: () -> Unit = {},
    /** Somebody wants to send something back. */
    val returns: TicketReturnActions = TicketReturnActions(),
    /** The counter's money, taken or taken off again, for an order with a pickup code. */
    val paid: (Boolean) -> Unit = {},
    /** The four digits the customer said. */
    val code: (String) -> Unit = {},
    /** Why the last one wasn't taken. */
    val codeProblem: String? = null,
    /** One the shop brings. */
    val delivery: TicketDeliveryActions = TicketDeliveryActions(),
    /** One the shop sends by a carrier. */
    val shipping: TicketShippingActions = TicketShippingActions(),
)

/** One order as the counter works it: its code and first name, how it is paid, what to make, and the next step. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun BusinessOrderTicket(
    order: BusinessOrderDto,
    now: Long,
    prepMinutes: Int,
    working: Boolean,
    focused: Boolean,
    actions: OrderTicketActions,
    modifier: Modifier = Modifier,
) {
    val palette = commercePalette
    val isNew = order.status == OrderStatus.PLACED
    CommerceCard(modifier = modifier.testTag("businessOrders.ticket.${order.orderNumber}"), strong = isNew || focused) {
        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(
                order.orderNumber,
                color = palette.text,
                fontSize = 24.sp,
                fontWeight = FontWeight.Black,
                modifier = Modifier.align(Alignment.CenterVertically).semantics { heading() },
            )
            ticketPills(order, now).forEach { (text, tone) ->
                CommercePill(text, tone, modifier = Modifier.align(Alignment.CenterVertically))
            }
        }
        order.scheduledPickupText?.let { PickupWindow(it, order) }
        order.pickupPlace?.let {
            Text(
                if (order.isSent) "From $it" else "Pickup at $it",
                color = palette.text,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.testTag("businessOrders.ticket.place"),
            )
        }
        Text(customerLine(order.customer), color = palette.textSecondary, fontSize = 13.5.sp)
        TicketCarSide(order)
        TicketDelivery(order, actions.delivery.openPhoto, actions.delivery.openSeal)
        TicketShipping(order)
        TicketItems(order)
        order.customerNote?.takeIf { it.isNotBlank() }?.let {
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(fontWeight = FontWeight.Bold, color = palette.text)) { append("Note: ") }
                    append(it)
                },
                color = palette.textStrong,
                fontSize = 13.5.sp,
                modifier = Modifier.testTag("businessOrders.ticket.note"),
            )
        }
        order.externalSync?.let { sync ->
            val where = providerName(sync.provider)
            when {
                sync.todo != null -> CommerceBanner(sync.todo.orEmpty(), CommerceTone.Wait)
                // The register may have it all the same: the server says whether to look there first.
                sync.error != null -> CommerceBanner(sync.error.orEmpty(), CommerceTone.Wait)
                sync.externalOrderId != null -> CommercePill("Sent to $where", CommerceTone.Plain, icon = PantopusIcon.Check)
            }
        }
        order.returnedNote?.let { CommerceBanner(it, CommerceTone.Wait, modifier = Modifier.testTag("businessOrders.returnedNote")) }
        order.refundAsk?.let { RefundAsk(it, mayRefund = order.mayRefund, working = working, actions = actions) }
        order.orderReturn?.let { OrderReturnTicket(it, working = working, actions = actions.returns) }
        TicketActions(order, now, prepMinutes, working, actions)
    }
}

private val BusinessOrderDto.mayRefund: Boolean get() = canRefund == true || "refund" in allowedActions.orEmpty()

/** What the customer asks for, in their words, and the two answers. Paying back is the refund the shop has today. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RefundAsk(
    ask: RefundAskDto,
    mayRefund: Boolean,
    working: Boolean,
    actions: OrderTicketActions,
) {
    val palette = commercePalette
    val ink = CommerceTone.Wait.colors()
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(ink.ground)
                .padding(Spacing.s3)
                .testTag("businessOrders.refundAsk.${ask.state}"),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        ask.title?.let {
            Text(it, color = palette.text, fontSize = 15.sp, fontWeight = FontWeight.Bold, modifier = Modifier.semantics { heading() })
        }
        ask.words?.let { Text("“$it”", color = palette.text, fontSize = 14.sp, lineHeight = 20.sp) }
        ask.line?.let { Text(it, color = palette.textStrong, fontSize = 13.5.sp, lineHeight = 19.sp) }
        val refund = ask.refund?.takeIf { mayRefund }
        if (refund != null || ask.decline != null) {
            FlowRow(
                modifier = Modifier.padding(top = Spacing.s2),
                horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                verticalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                refund?.let {
                    CommerceButton(
                        it.label,
                        { actions.refund(it.askId) },
                        enabled = !working,
                        modifier = Modifier.testTag("businessOrders.refundAsk.yes"),
                    )
                }
                ask.decline?.let {
                    CommerceButton(
                        it.label,
                        actions.sayNo,
                        style = CommerceButtonStyle.Outline,
                        enabled = !working,
                        modifier = Modifier.testTag("businessOrders.refundAsk.no"),
                    )
                }
            }
        }
    }
}

/** The state, how long is left to answer, and how it is paid. */
private fun ticketPills(
    order: BusinessOrderDto,
    now: Long,
): List<Pair<String, CommerceTone>> =
    buildList {
        when (if (order.isUnconfirmed) UNCONFIRMED else order.status) {
            UNCONFIRMED -> add("Closed after a day" to CommerceTone.Plain)
            OrderStatus.PLACED -> acceptWithin(order.acceptDeadlineAt, now, order.pickupTimezone)?.let { add(it to CommerceTone.Bad) }
            OrderStatus.ACCEPTED, OrderStatus.PREPARING -> {
                add((if (order.status == OrderStatus.PREPARING) "Preparing" else "Accepted") to CommerceTone.Business)
                // An order for later is ready for its own window, which has a line of its own.
                readyBy(order)?.let { add(it to CommerceTone.Plain) }
            }
            OrderStatus.READY -> add(readyPill(order))
            OrderStatus.COMPLETED -> add(completedWords(order) to CommerceTone.Good)
            OrderStatus.NO_SHOW -> add("Not collected" to CommerceTone.Bad)
            OrderStatus.DECLINED -> add("Declined" to CommerceTone.Bad)
            OrderStatus.CANCELLED -> add("Cancelled" to CommerceTone.Bad)
            OrderStatus.EXPIRED -> add("Expired" to CommerceTone.Bad)
        }
        add(paymentWords(order))
    }

private fun readyBy(order: BusinessOrderDto): String? {
    // One that is shipped leaves within days: nobody waits for it at a minute.
    if (order.shipping != null) return null
    val at = clockWords(order.readyByAt)?.takeIf { order.scheduledForAt == null } ?: return null
    return if (order.delivery == null) "Ready by $at" else "Pack by $at"
}

private fun completedWords(order: BusinessOrderDto): String = order.statusText?.takeIf { order.isSent } ?: "Picked up"

/** One the shop brings or ships isn't waiting for its customer once it is packed. */
private fun readyPill(order: BusinessOrderDto): Pair<String, CommerceTone> {
    if (!order.isSent) return "Ready for pickup" to CommerceTone.Good
    val stuck =
        order.delivery?.run { isCalledOff || state == DeliveryState.BACK } == true ||
            order.shipping?.run { isCalledOff == true || state == ShippingState.BACK || state == ShippingState.LOST } == true
    val unsaid = if (stuck && order.shipping == null) "Not delivered yet" else "Packed"
    return (order.statusText ?: unsaid) to if (stuck) CommerceTone.Wait else CommerceTone.Business
}

/** "Card authorized · $24.60", "Pay at pickup · $18.00": the server's words when it has them. */
private fun paymentWords(order: BusinessOrderDto): Pair<String, CommerceTone> {
    val total = order.totalText ?: MoneyText.money(order.totalCents)
    val words =
        when (order.paymentState) {
            "due_at_pickup" -> "Pay at pickup"
            else ->
                order.paymentStateText
                    ?: when {
                        !order.isPrepaid -> "Pay at pickup"
                        order.status == OrderStatus.PLACED -> "Card authorized"
                        else -> "Paid"
                    }
        }
    val tone =
        when (order.paymentState) {
            "due_at_pickup" -> CommerceTone.Wait
            "released", "refunded", "partially_refunded", "not_collected", "unpaid" -> CommerceTone.Plain
            null -> if (order.isPrepaid) CommerceTone.Good else CommerceTone.Wait
            else -> CommerceTone.Good
        }
    if (order.paymentState != "partially_refunded") return "$words · $total" to tone
    // The amount beside "Partly refunded" is what went back, never the whole order's alone; none where the order doesn't say.
    val back = order.refundedCents?.takeIf { it > 0 }?.let { "${MoneyText.money(it)} of $total" }
    return listOfNotNull(words, back).joinToString(" · ") to tone
}

private fun acceptWithin(
    deadline: String?,
    now: Long,
    timezone: String?,
): String? {
    val at = commerceInstant(deadline)?.toEpochMilli() ?: return null
    val left = at - now
    return when {
        left <= 0 -> "Time to accept has run out"
        // An order for a later day can be answered for hours: the time it runs out says more than the minutes left.
        left > LONG_WAIT_MS -> "Accept by ${clockWords(deadline, timezone)}"
        else -> "Accept within ${((left + MINUTE_MS / 2) / MINUTE_MS).coerceAtLeast(1)}m"
    }
}

/** What accepting does: charges the buyer's card, unless a gift card or a reward already covers all of it. */
private fun acceptWords(order: BusinessOrderDto): String =
    when {
        !order.isPrepaid && order.shipping == null -> "Accept pickup"
        order.amountDueCents == 0 -> "Accept"
        else -> "Accept & charge"
    }

/** When an order for later is picked up, on the store's own clock, and when to start making it. */
@Composable
private fun PickupWindow(
    text: String,
    order: BusinessOrderDto,
) {
    val palette = commercePalette
    Column(modifier = Modifier.testTag("businessOrders.ticket.pickupTime")) {
        Text(
            "${if (order.isSent) "Deliver" else "Pickup"} $text",
            color = palette.accent,
            fontSize = 15.sp,
            fontWeight = FontWeight.Bold,
        )
        // On the store's clock, as the window above it is: a phone somewhere else would say two different days.
        val start = clockWords(order.startPrepAt, order.pickupTimezone)
        if (order.status == OrderStatus.ACCEPTED && start != null) {
            Text("Start making it at $start", color = palette.textSecondary, fontSize = 13.sp)
        }
        storeClockNote(order.pickupTimezone)?.let {
            Text(it, color = palette.textSecondary, fontSize = 12.5.sp, modifier = Modifier.testTag("businessOrders.ticket.storeClock"))
        }
    }
}

/** "Priya · Verified home · 3 past orders": a first name and nothing that finds the person. */
internal fun customerLine(customer: OrderCustomerDto?): String {
    val past = customer?.pastOrdersCount ?: 0
    return listOfNotNull(
        customer?.firstName?.takeIf { it.isNotBlank() } ?: "Customer",
        "Verified home".takeIf { customer?.verifiedHome == true },
        "Guest".takeIf { customer?.isGuest == true && customer.firstName != "Guest" },
        when (past) {
            0 -> "First order"
            1 -> "1 past order"
            else -> "$past past orders"
        }.takeIf { customer?.isGuest != true },
    ).joinToString(" · ")
}

@Composable
private fun TicketItems(order: BusinessOrderDto) {
    val palette = commercePalette
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(palette.sunken)
                .padding(horizontal = Spacing.s3, vertical = 10.dp)
                .testTag("businessOrders.ticket.items"),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        order.items.orEmpty().forEach { item ->
            // What was left out of one that is brought or shipped isn't packed.
            val count = order.left(item)
            if (count > 0) TicketItem(item.copy(quantity = count))
        }
    }
}

@Composable
private fun TicketItem(item: OrderItemDto) {
    val palette = commercePalette
    Column {
        Text(
            buildAnnotatedString {
                withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append("${item.quantity}× ${item.name}") }
                item.modifiersSummary?.takeIf { it.isNotBlank() }?.let {
                    append(" — ")
                    withStyle(SpanStyle(color = palette.accent, fontWeight = FontWeight.SemiBold)) { append(it) }
                }
            },
            color = palette.text,
            fontSize = 15.sp,
            lineHeight = 20.sp,
        )
        item.itemNote?.takeIf { it.isNotBlank() }?.let { Text("Note: $it", color = palette.textSecondary, fontSize = 12.5.sp) }
    }
}

@Composable
private fun TicketActions(
    order: BusinessOrderDto,
    now: Long,
    prepMinutes: Int,
    working: Boolean,
    actions: OrderTicketActions,
) {
    val can = order.allowedActions?.toSet() ?: defaultActions(order)
    if (order.isBeingSent) return SentActions(order, can, working, actions)
    when {
        "accept" in can -> AcceptActions(order, can, prepMinutes, working, actions)
        "ready" in can -> {
            CommerceButton(
                title = "Mark ready for pickup",
                onClick = { actions.setStatus(OrderStatus.READY) },
                style = CommerceButtonStyle.Good,
                loading = working,
                minHeight = 54.dp,
                modifier = Modifier.fillMaxWidth().testTag("businessOrders.ready"),
            )
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                if ("preparing" in can && order.status == OrderStatus.ACCEPTED) {
                    CommerceButton(
                        title = "Start preparing",
                        onClick = { actions.setStatus(OrderStatus.PREPARING) },
                        style = CommerceButtonStyle.Outline,
                        enabled = !working,
                        modifier = Modifier.weight(1f).testTag("businessOrders.preparing"),
                    )
                }
                CancelButton(can, working, actions, Modifier.weight(1f))
            }
        }
        order.status == OrderStatus.READY && order.pickupCodeRequired == true -> {
            HandOver(order, can, now, working, actions)
            NobodyCame(order, now, can, working, actions)
            CancelButton(can, working, actions, Modifier.fillMaxWidth())
        }
        order.status == OrderStatus.READY && "completed" in can -> {
            CommerceButton(
                title =
                    when {
                        order.isPrepaid -> "Picked up"
                        order.carSide != null -> "Picked up & paid"
                        else -> "Picked up & paid at the counter"
                    },
                onClick = { actions.setStatus(OrderStatus.COMPLETED) },
                loading = working,
                minHeight = 54.dp,
                modifier = Modifier.fillMaxWidth().testTag("businessOrders.pickedUp"),
            )
            NobodyCame(order, now, can, working, actions)
            CancelButton(can, working, actions, Modifier.fillMaxWidth())
        }
        else -> ClosedLine(order, can, working, actions)
    }
}

private val BusinessOrderDto.isBeingSent: Boolean
    get() = isSent && status != OrderStatus.PLACED && status !in OrderStatus.CLOSED

/** A new order: how long it takes, and yes or no. One that is shipped leaves within days, so no time is asked for it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AcceptActions(
    order: BusinessOrderDto,
    can: Set<String>,
    prepMinutes: Int,
    working: Boolean,
    actions: OrderTicketActions,
) {
    val timed = order.shipping == null
    if (timed) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text("Prep time", color = commercePalette.text, fontSize = 12.5.sp, fontWeight = FontWeight.Bold)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                (PREP_CHOICES + prepMinutes).distinct().sorted().forEach { minutes ->
                    CommerceChip(
                        text = "$minutes min",
                        selected = minutes == prepMinutes,
                        onClick = { actions.setPrep(minutes) },
                        enabled = !working,
                        modifier = Modifier.testTag("businessOrders.prep.$minutes"),
                    )
                }
            }
        }
    }
    CommerceButton(
        title = acceptWords(order) + if (timed) " (${prepMinutes}m)" else "",
        onClick = actions.accept,
        loading = working,
        minHeight = 54.dp,
        modifier = Modifier.fillMaxWidth().testTag("businessOrders.accept"),
    )
    if ("decline" in can) {
        CommerceButton(
            title = "Decline / sold out",
            onClick = actions.decline,
            style = CommerceButtonStyle.Danger,
            enabled = !working,
            modifier = Modifier.fillMaxWidth().testTag("businessOrders.decline"),
        )
    }
}

/** One the shop brings or ships: its own steps, then what ends it. */
@Composable
private fun SentActions(
    order: BusinessOrderDto,
    can: Set<String>,
    working: Boolean,
    actions: OrderTicketActions,
) {
    val packed = { actions.setStatus(OrderStatus.READY) }
    if (order.shipping == null) {
        TicketDeliverySteps(order, can, working, actions.delivery, packed)
    } else {
        TicketShippingSteps(order, can, working, actions, packed)
    }
    val calledOff = order.delivery?.isCalledOff ?: (order.shipping?.isCalledOff == true)
    val cancel = if (calledOff) "Finish cancelling" else "Cancel order"
    CancelButton(can, working, actions, Modifier.fillMaxWidth(), title = cancel)
    ClosedLine(order, can, working, actions)
}

/** A pay-at-pickup order nobody collected, half an hour after it was due. */
@Composable
private fun NobodyCame(
    order: BusinessOrderDto,
    now: Long,
    can: Set<String>,
    working: Boolean,
    actions: OrderTicketActions,
) {
    if (order.isPrepaid) return
    val from = commerceInstant(order.noShowAvailableAt)?.toEpochMilli()
    val open = "no_show" in can || (from != null && now >= from)
    if (open) {
        CommerceButton(
            title = "Nobody came",
            onClick = { actions.setStatus(OrderStatus.NO_SHOW) },
            style = CommerceButtonStyle.Outline,
            enabled = !working,
            modifier = Modifier.fillMaxWidth().testTag("businessOrders.noShow"),
        )
    } else if (from != null) {
        Text(
            "If nobody comes, you can say so after ${clockWords(order.noShowAvailableAt, order.pickupTimezone)}.",
            color = commercePalette.textSecondary,
            fontSize = 12.5.sp,
        )
    }
}

@Composable
private fun CancelButton(
    can: Set<String>,
    working: Boolean,
    actions: OrderTicketActions,
    modifier: Modifier,
    title: String = "Cancel order",
) {
    if ("cancel" !in can) return
    CommerceButton(
        title = title,
        onClick = actions.decline,
        style = CommerceButtonStyle.Danger,
        enabled = !working,
        modifier = modifier.testTag("businessOrders.cancel"),
    )
}

/** A finished order: why it ended, what was given back, and a refund for whoever may make one. */
@Composable
private fun ClosedLine(
    order: BusinessOrderDto,
    can: Set<String>,
    working: Boolean,
    actions: OrderTicketActions,
) {
    val palette = commercePalette
    val line =
        listOfNotNull(
            order.declineReason?.takeIf { it.isNotBlank() },
            clockWords(order.completedAt ?: order.closedAt),
            order.refundedText
                ?.takeIf { (order.refundedCents ?: 0) > 0 }
                ?.let { if (order.returnedNote == null) "$it refunded" else "Refunded $it" },
        ).joinToString(" · ")
    if (line.isNotEmpty()) Text(line, color = palette.textSecondary, fontSize = 13.sp)
    // While the customer asks for it, the refund's button stands with what they ask.
    if ((order.canRefund == true || "refund" in can) && order.refundAsk?.refund == null) {
        CommerceButton(
            title = "Refund",
            icon = PantopusIcon.Undo2,
            onClick = { actions.refund(null) },
            style = CommerceButtonStyle.Outline,
            loading = working,
            modifier = Modifier.fillMaxWidth().testTag("businessOrders.refund"),
        )
    }
}

/** What a server that doesn't list them allows at each step. */
private fun defaultActions(order: BusinessOrderDto): Set<String> =
    when (order.status) {
        OrderStatus.PLACED -> setOf("accept", "decline")
        OrderStatus.ACCEPTED -> setOf("preparing", "ready")
        OrderStatus.PREPARING -> setOf("ready")
        OrderStatus.READY -> setOf("completed")
        else -> emptySet()
    }

internal fun providerName(provider: String?): String =
    when (provider) {
        "square" -> "Square"
        "shopify" -> "Shopify"
        "stripe_products" -> "Stripe"
        else -> "your POS"
    }
