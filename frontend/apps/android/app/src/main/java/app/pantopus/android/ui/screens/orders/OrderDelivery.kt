@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions")

package app.pantopus.android.ui.screens.orders

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import app.pantopus.android.data.api.models.orders.BuyerOrderDto
import app.pantopus.android.data.api.models.orders.DeliveryState
import app.pantopus.android.data.api.models.orders.LeftOutDto
import app.pantopus.android.data.api.models.orders.OrderAddressDto
import app.pantopus.android.data.api.models.orders.OrderDeliveryDto
import app.pantopus.android.data.api.models.orders.OrderStatus
import app.pantopus.android.data.orders.clockWords
import app.pantopus.android.data.orders.commerceInstant
import app.pantopus.android.ui.components.PantopusFieldState
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.rememberWaitingSheet
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** It ended without being brought or shipped, or they came for it: where it was to go says nothing any more. */
private val BuyerOrderDto.goesNowhere: Boolean
    get() = delivery?.isCollected == true || status in setOf(OrderStatus.DECLINED, OrderStatus.EXPIRED, OrderStatus.CANCELLED)

/** The shop brings or ships it, or did. */
internal val BuyerOrderDto.isStillBrought: Boolean
    get() = isSent && !goesNowhere

/** What to know about a delivery or a parcel now: since when it is on its way, how it arrived, and what to do where something is wrong. */
@Composable
internal fun OrderDeliveryLines(order: BuyerOrderDto) {
    if (!order.isSent) return
    (order.delivery?.let { deliverySays(order, it) } ?: order.shipping?.let { shippingSays(order, it) })?.let {
        Text(
            it,
            color = commercePalette.text,
            fontSize = 14.5.sp,
            lineHeight = 21.sp,
            modifier = Modifier.testTag("orderTracker.delivery.says"),
        )
    }
    order.sentLine?.let {
        CommerceBanner(
            it,
            CommerceTone.Wait,
            modifier = Modifier.testTag("orderTracker.delivery.line").semantics { liveRegion = LiveRegionMode.Polite },
        )
    }
}

private fun deliverySays(
    order: BuyerOrderDto,
    delivery: OrderDeliveryDto,
): String? {
    val shop = order.businessName
    return when {
        order.status == OrderStatus.COMPLETED ->
            listOfNotNull(delivery.howText, clockWords(delivery.deliveredAt)).joinToString(" at ").ifEmpty { null }
        order.status !in BROUGHT_NOW || delivery.isCalledOff -> null
        delivery.state == DeliveryState.OUT -> "It left $shop${clockWords(delivery.leftAt)?.let { " at $it" }.orEmpty()}."
        delivery.state == DeliveryState.BACK -> clockWords(delivery.backAt)?.let { "$shop tried at $it." }
        delivery.line == null -> "$shop brings it to you. You'll hear when it leaves."
        else -> null
    }
}

private val BROUGHT_NOW = setOf(OrderStatus.ACCEPTED, OrderStatus.PREPARING, OrderStatus.READY)

/** Where it goes, which they can put right until it is on its way, and what was left out of it. */
@Composable
internal fun OrderDeliveryCard(
    order: BuyerOrderDto,
    ui: OrderAddressUi,
    address: OrderAddressViewModel,
    /** "What was missing?", item by item. */
    onMissing: (reason: String) -> Unit,
) {
    if (!order.isSent) return
    val delivery = order.delivery
    val shipping = order.shipping
    val nowhere = !order.isStillBrought
    // Its state is part of the key: changed elsewhere, or erased, it is read again.
    LaunchedEffect(order.status, delivery?.state, shipping?.state, nowhere) { if (nowhere) address.forget() else address.read() }
    // It doesn't wait on a phone that was put away: read again when they are back.
    var away by remember { mutableStateOf(false) }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) {
        away = true
        address.leave()
    }
    LifecycleEventEffect(Lifecycle.Event.ON_START) {
        if (away && !nowhere) address.read()
        away = false
    }
    val leftOut = order.leftOut
    if (nowhere && leftOut.isEmpty()) return
    if (!nowhere) HiddenInRecents()
    CommerceCard(modifier = Modifier.testTag("orderTracker.delivery")) {
        if (!nowhere) {
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                PantopusIconImage(icon = PantopusIcon.Home, contentDescription = null, size = 20.dp, tint = commercePalette.accent)
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Quiet(order.addressHeading)
                    Place(order, ui, address::read, address::change)
                }
            }
            if (order.status == OrderStatus.COMPLETED) AfterDelivery(order, address, onMissing)
        }
        if (!nowhere && leftOut.isNotEmpty()) HorizontalDivider(color = commercePalette.borderSubtle)
        if (leftOut.isNotEmpty()) LeftOut(leftOut)
    }
}

private val BuyerOrderDto.leftOut: List<LeftOutDto> get() = (delivery?.leftOut ?: shipping?.leftOut).orEmpty()

private val BuyerOrderDto.addressHeading: String
    get() =
        when {
            status == OrderStatus.COMPLETED -> "Delivered to"
            shipping != null -> "Ships to"
            else -> "Goes to"
        }

@Composable
private fun LeftOut(entries: List<LeftOutDto>) {
    Column(
        modifier = Modifier.testTag("orderTracker.delivery.leftOut").semantics(mergeDescendants = true) {},
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        Strong("Not in this order", heading = true)
        entries.forEach { entry ->
            Plain(entry.words)
            entry.text?.let { Quiet(it) }
        }
    }
}

/** The photo at the door, what was packed and its seal, and for a day what was missing. */
@Composable
private fun AfterDelivery(
    order: BuyerOrderDto,
    address: OrderAddressViewModel,
    onMissing: (reason: String) -> Unit,
) {
    // Only one the shop brings itself has a photo or a seal.
    order.delivery?.proof?.let {
        HorizontalDivider(color = commercePalette.borderSubtle)
        DeliveryPhotoRow(it, "orderTracker.delivery.photo", load = address::photo)
    }
    order.delivery?.seal?.let {
        HorizontalDivider(color = commercePalette.borderSubtle)
        OrderSealRow(it, "orderTracker.delivery.seal", load = address::seal)
    }
    order.help?.takeIf { it.isChoosing }?.itemsReason?.let { reason ->
        CommerceButton(
            "Report something missing",
            { onMissing(reason.key) },
            style = CommerceButtonStyle.Outline,
            minHeight = 44.dp,
            modifier = Modifier.testTag("orderTracker.delivery.missing"),
        )
    }
}

@Composable
private fun Place(
    order: BuyerOrderDto,
    ui: OrderAddressUi,
    onRead: () -> Unit,
    onChange: () -> Unit,
) {
    val address = ui.address
    when {
        address != null -> {
            Strong(address.streetLine, tag = "orderTracker.delivery.address")
            Plain(address.cityLine)
            address.wayIn?.takeIf { it.isNotBlank() }?.let {
                Text(typedAfter("Delivery note:", it), color = commercePalette.text, fontSize = 14.sp, lineHeight = 20.sp)
            }
            Quiet(
                if (order.status == OrderStatus.COMPLETED) {
                    "The shop doesn't see it any more. It's erased 30 days after delivery, or later while a refund is open."
                } else {
                    "Only staff filling this order see it."
                },
            )
            if (order.delivery?.canChangeAddress == true || order.shipping?.canChangeAddress == true) {
                CommerceButton(
                    "Change the address or note",
                    onChange,
                    style = CommerceButtonStyle.Outline,
                    loading = ui.opening,
                    minHeight = 44.dp,
                    modifier = Modifier.testTag("orderTracker.delivery.change"),
                )
            }
        }
        ui.removed -> {
            Strong("The address was removed")
            dayOf(ui.removedAt)?.let { Quiet("On $it, as it is for every order.") }
        }
        ui.failed != null -> {
            Strong("We couldn't show the address")
            Quiet(ui.failed)
            CommerceButton(
                "Try again",
                onRead,
                style = CommerceButtonStyle.Outline,
                minHeight = 44.dp,
                modifier = Modifier.testTag("orderTracker.delivery.retry"),
            )
        }
        else -> Shimmer(width = 200.dp, height = 20.dp, cornerRadius = Radii.md)
    }
}

private val DAY = DateTimeFormatter.ofPattern("MMMM d", Locale.US)

private fun dayOf(iso: String?): String? = commerceInstant(iso)?.atZone(ZoneId.systemDefault())?.format(DAY)

/** One field of the address: the server's name for it, its label, and how long it may be. */
private class Field(
    val key: String,
    val label: String,
    val most: Int,
    val keyboard: KeyboardType = KeyboardType.Text,
    val get: (OrderAddressDto) -> String?,
    val set: (OrderAddressDto, String) -> OrderAddressDto,
)

/** An optional one left empty is none. */
private fun String.orNone(): String? = takeIf { it.isNotEmpty() }

private val FIELDS =
    listOf(
        Field("recipient", "Name", 80, get = { it.recipient }, set = { all, typed -> all.copy(recipient = typed) }),
        Field("street", "Street address", 120, get = { it.street }, set = { all, typed -> all.copy(street = typed) }),
        Field("unit", "Apartment (optional)", 40, get = { it.unit }, set = { all, typed -> all.copy(unit = typed.orNone()) }),
        Field("city", "City", 80, get = { it.city }, set = { all, typed -> all.copy(city = typed) }),
        Field("state", "State", 2, get = { it.state }, set = { all, typed -> all.copy(state = typed) }),
        Field("zip", "ZIP code", 10, get = { it.zip }, set = { all, typed -> all.copy(zip = typed) }),
        Field("phone", "Phone (optional)", 20, KeyboardType.Phone, { it.phone }, { all, typed -> all.copy(phone = typed.orNone()) }),
        Field("way_in", "Delivery note (optional)", 300, get = { it.wayIn }, set = { all, typed -> all.copy(wayIn = typed.orNone()) }),
    )

/** The address put right: the server says what can't be changed any more, and why. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun OrderAddressSheet(
    order: BuyerOrderDto,
    ui: OrderAddressUi,
    onDraft: (OrderAddressDto) -> Unit,
    onSave: () -> Unit,
    onClose: () -> Unit,
) {
    val draft = ui.draft ?: return
    val shop = order.businessName
    val sheet = rememberWaitingSheet(busy = ui.saving, onDismiss = onClose)
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = sheet.onDismissRequest,
        sheetState = sheet.state,
        containerColor = commercePalette.background,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .imePadding()
                    .navigationBarsPadding()
                    .padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s6)
                    .testTag("orderAddress"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Text(
                "Change the address",
                color = commercePalette.text,
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.semantics { heading() },
            )
            val sends = if (order.shipping != null) "ships" else "brings"
            Quiet("$shop $sends order ${order.orderNumber} here. The price stays the same.")
            FIELDS.forEach { field ->
                PantopusTextField(
                    label = field.label,
                    value = field.get(draft).orEmpty(),
                    onValueChange = { onDraft(field.set(draft, it.take(field.most))) },
                    placeholder = if (field.key == "way_in") "How to get in, or where to leave it" else "",
                    keyboardType = field.keyboard,
                    state =
                        ui.problem?.takeIf { ui.problemField == field.key }?.let { PantopusFieldState.Error(it) }
                            ?: PantopusFieldState.Default,
                    enabled = !ui.saving,
                    minLines = if (field.key == "way_in") 2 else 1,
                    cursorAtEnd = true,
                    fieldTestTag = "orderAddress.${field.key}",
                )
            }
            Quiet(
                "Another street can change the tax and the way there. Then it needs a new order: ask $shop to cancel this one, and all " +
                    "your money goes back.",
            )
            ui.problem?.let {
                CommerceBanner(
                    it,
                    CommerceTone.Bad,
                    modifier = Modifier.testTag("orderAddress.problem").semantics { liveRegion = LiveRegionMode.Assertive },
                )
            }
            CommerceButton(
                "Save",
                onSave,
                loading = ui.saving,
                modifier = Modifier.fillMaxWidth().testTag("orderAddress.save"),
            )
        }
    }
}

@Composable
private fun Strong(
    words: String,
    tag: String = "",
    heading: Boolean = false,
) = Text(
    words,
    color = commercePalette.text,
    fontSize = 15.sp,
    lineHeight = 21.sp,
    fontWeight = FontWeight.Bold,
    modifier = Modifier.testTag(tag).semantics { if (heading) heading() },
)

@Composable
private fun Plain(words: String) = Text(words, color = commercePalette.text, fontSize = 14.sp, lineHeight = 20.sp)

@Composable
private fun Quiet(words: String) = Text(words, color = commercePalette.textSecondary, fontSize = 13.5.sp, lineHeight = 19.sp)
