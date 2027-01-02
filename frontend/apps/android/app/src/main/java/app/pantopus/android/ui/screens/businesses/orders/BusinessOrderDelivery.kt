@file:Suppress("PackageNaming", "MagicNumber", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.orders

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.PersistableBundle
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.security.SecureScreenEffect
import app.pantopus.android.data.api.models.orders.BusinessOrderDto
import app.pantopus.android.data.api.models.orders.DeliveryPhotoDto
import app.pantopus.android.data.api.models.orders.DeliveryState
import app.pantopus.android.data.api.models.orders.DeliveryStepRequest
import app.pantopus.android.data.api.models.orders.OrderAddressDto
import app.pantopus.android.data.api.models.orders.OrderDeliveryDto
import app.pantopus.android.data.api.models.orders.OrderStatus
import app.pantopus.android.data.api.models.orders.SealPhotoDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.orders.clockWords
import app.pantopus.android.ui.screens.orders.CommerceBanner
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.CommerceTone
import app.pantopus.android.ui.screens.orders.DeliveryPhotoRow
import app.pantopus.android.ui.screens.orders.DoorBeside
import app.pantopus.android.ui.screens.orders.OrderSealRow
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.screens.orders.typedAfter
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

internal fun BusinessOrderDeliveryViewModel.ticketActions(
    order: BusinessOrderDto,
    ui: OrderDeliveryUi,
): TicketDeliveryActions {
    val sends = order.shipping
    // One that is shipped shares the address and what isn't in it; the rest of its steps are shipping's own.
    if (sends != null) {
        return TicketDeliveryActions(
            address = ui.address(order),
            showAddress = { showAddress(order) },
            hideAddress = { hideAddress(order.id) },
            ask = { ask(order, it) },
        )
    }
    val rev = order.delivery?.rev ?: return TicketDeliveryActions()
    return TicketDeliveryActions(
        address = ui.address(order),
        showAddress = { showAddress(order) },
        hideAddress = { hideAddress(order.id) },
        ask = { ask(order, it) },
        leave = { step(order, DeliveryStepRequest.LEAVE, rev) },
        broughtBack = { step(order, DeliveryStepRequest.BACK, rev, why = "other") },
        // Why one wasn't taken is said while the order is where it was then.
        photo = ui.photos[order.id]?.takeIf { it.waits || it.seen == rev },
        sendingPhoto = ui.sendingPhoto == order.id,
        sendPhoto = ::sendPhoto,
        dropPhoto = { dropPhoto(order.id) },
        openPhoto = { photo(order.id) },
        openSeal = { seal(order.id) },
        seal = { camera(order, rev, seals = true) },
    )
}

/** That it goes to the customer, where it is now, and what isn't in it. */
@Composable
internal fun TicketDelivery(
    order: BusinessOrderDto,
    openPhoto: suspend () -> NetworkResult<DeliveryPhotoDto>,
    openSeal: suspend () -> NetworkResult<SealPhotoDto>,
) {
    val delivery = order.delivery ?: return
    val open = order.status !in OrderStatus.CLOSED
    val late = open && delivery.isLate && !delivery.isCalledOff
    val stuck = delivery.isCalledOff || delivery.isAddressChanged || delivery.state == DeliveryState.BACK
    val warns = delivery.isToBringBack || late || open && stuck
    CommerceBanner(
        title = "Delivery",
        text =
            listOfNotNull(
                deliveryStands(order, delivery),
                "It should have been delivered by now.".takeIf { late },
                "Your customer changed the address. Look before you leave.".takeIf { open && delivery.isAddressChanged },
            ).plus(delivery.leftOut.orEmpty().map { entry -> "Not in it: ${entry.words}${entry.text?.let { " · $it" }.orEmpty()}" })
                .joinToString("\n"),
        tone = if (warns) CommerceTone.Wait else CommerceTone.Business,
        // What a colleague did is read out as it comes.
        modifier = Modifier.testTag("businessOrders.delivery").semantics { liveRegion = LiveRegionMode.Polite },
    )
    delivery.seal?.let { seal ->
        val door = delivery.proof?.takeIf { order.status == OrderStatus.COMPLETED }?.let { DoorBeside(it, openPhoto) }
        OrderSealRow(
            seal,
            "businessOrders.delivery.seal.row",
            timezone = order.pickupTimezone,
            door = door,
            waits =
                order.refundAsk?.let {
                    it.refund ?: it.decline
                } != null,
            load = openSeal,
        )
    }
    delivery.proof?.takeIf { order.status == OrderStatus.COMPLETED }?.let {
        DeliveryPhotoRow(it, "businessOrders.delivery.photo", timezone = order.pickupTimezone, load = openPhoto)
    }
}

private fun deliveryStands(
    order: BusinessOrderDto,
    delivery: OrderDeliveryDto,
): String {
    val who = delivery.by?.firstName ?: "Somebody on your team"

    fun at(iso: String?) = clockWords(iso, order.pickupTimezone)?.let { " at $it" }.orEmpty()
    return when {
        order.status == OrderStatus.COMPLETED -> (delivery.howText ?: "Delivered") + at(delivery.deliveredAt)
        delivery.isToBringBack -> "This order is cancelled. $who left with it and has to bring it back to the shop."
        order.status in OrderStatus.CLOSED -> "This order isn't delivered."
        delivery.isCalledOff && delivery.state == DeliveryState.OUT ->
            "This order is being cancelled. $who has to bring it back to the shop."
        delivery.isCalledOff -> "This order is being cancelled. Don't deliver it."
        delivery.state == DeliveryState.OUT -> "$who left with it${at(delivery.leftAt)}"
        delivery.state == DeliveryState.BACK -> "${delivery.whyText ?: "It came back"}. $who tried${at(delivery.backAt)}."
        else -> "Your shop brings this one"
    }
}

/** Where it goes, and what to do next: the server says what this person may do, and refuses a step from a screen that is behind. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun TicketDeliverySteps(
    order: BusinessOrderDto,
    can: Set<String>,
    working: Boolean,
    actions: TicketDeliveryActions,
    onPacked: () -> Unit,
) {
    val delivery = order.delivery ?: return
    if (delivery.hasAddress) TicketAddress(actions)
    WaitingDoorPhoto(actions)
    // Its photo is on the way, and says that it is delivered: nothing else is, until the server answered.
    if (actions.photo?.waits == true) return
    val held = order.scheduledHold == true
    val toPack = "ready" in can && !held
    if (toPack) TicketStep("Packed", "delivery.packed", main = true, working = working, onClick = onPacked)
    if (delivery.needsSeal) TicketSeal(delivery, main = !toPack, working = working, onSeal = actions.seal)
    val leaves = "delivery_leave" in can && !delivery.needsSeal
    if (leaves) Leave(delivery, main = !toPack, working = working, actions = actions)
    if ("delivery_done" in can) {
        TicketStep("Delivered", "delivery.done", main = true, working = working) { actions.ask(DeliveryQuestion.Done) }
    }
    if ("delivery_back" in can) Back(delivery.isCalledOff, working, actions)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        if (held) PackedEarly(can, working, onPacked)
        if (leaves) Leaving(delivery, working, actions)
        if ("delivery_hand_on" in can) {
            TicketSmall("Somebody else has it now", "delivery.people", working) { actions.ask(DeliveryQuestion.People) }
        }
        if ("delivery_collected" in can) {
            TicketSmall("${nameOf(order)} came for it", "delivery.collected", working) { actions.ask(DeliveryQuestion.Collected) }
        }
        if ("delivery_leave_out" in can && order.items.orEmpty().any { delivery.left(it) > 0 }) {
            TicketSmall("Something is missing", "delivery.missing", working) { actions.ask(DeliveryQuestion.Missing) }
        }
    }
}

/** Its time is still to come, so saying it's packed is there, but not in the way. */
@Composable
private fun PackedEarly(
    can: Set<String>,
    working: Boolean,
    onPacked: () -> Unit,
) {
    if ("ready" !in can) return
    CommerceButton(
        title = "Mark packed early",
        onClick = onPacked,
        style = CommerceButtonStyle.Outline,
        enabled = !working,
        minHeight = 44.dp,
        modifier = Modifier.testTag("businessOrders.ready"),
    )
}

@Composable
private fun Leave(
    delivery: OrderDeliveryDto,
    main: Boolean,
    working: Boolean,
    actions: TicketDeliveryActions,
) {
    val again = delivery.state == DeliveryState.BACK
    val title = if (again) "I'm bringing it again" else "I'm on my way with it"
    TicketStep(title, "delivery.leave", main = main, working = working, onClick = actions.leave)
}

/** What else can be said of one that may leave. */
@Composable
private fun Leaving(
    delivery: OrderDeliveryDto,
    working: Boolean,
    actions: TicketDeliveryActions,
) {
    TicketSmall("Somebody else left with it", "delivery.people", working) { actions.ask(DeliveryQuestion.People) }
    if (delivery.seal != null) TicketSmall("Seal it again", "delivery.sealAgain", working, actions.seal)
}

@Composable
private fun Back(
    calledOff: Boolean,
    working: Boolean,
    actions: TicketDeliveryActions,
) = if (calledOff) {
    TicketStep("It's back at the shop", "delivery.back", main = true, working = working, onClick = actions.broughtBack)
} else {
    TicketStep("Couldn't deliver", "delivery.back", main = false, working = working) { actions.ask(DeliveryQuestion.Back) }
}

@Composable
internal fun TicketStep(
    title: String,
    tag: String,
    main: Boolean,
    working: Boolean,
    onClick: () -> Unit,
) = CommerceButton(
    title = title,
    onClick = onClick,
    style = if (main) CommerceButtonStyle.Filled else CommerceButtonStyle.Outline,
    loading = working && main,
    enabled = !working,
    minHeight = if (main) 54.dp else 48.dp,
    modifier = Modifier.fillMaxWidth().testTag("businessOrders.$tag"),
)

@Composable
internal fun TicketSmall(
    title: String,
    tag: String,
    working: Boolean,
    onClick: () -> Unit,
) = CommerceButton(
    title = title,
    onClick = onClick,
    style = CommerceButtonStyle.Outline,
    enabled = !working,
    minHeight = 44.dp,
    modifier = Modifier.testTag("businessOrders.$tag"),
)

/** Asked for on a tap, and on the ticket until it is hidden or the order moves on without this person. */
@Composable
internal fun TicketAddress(
    actions: TicketDeliveryActions,
    /** By a carrier: its address is a label's. */
    shipped: Boolean = false,
) {
    val shown = actions.address
    val address = shown?.address
    if (address != null) return OpenAddress(address, shipped, actions.hideAddress)
    CommerceButton(
        title = "Show the address",
        icon = PantopusIcon.MapPin,
        onClick = actions.showAddress,
        style = CommerceButtonStyle.Outline,
        loading = shown?.loading == true,
        modifier = Modifier.fillMaxWidth().testTag("businessOrders.delivery.showAddress"),
    )
    shown?.failed?.let {
        CommerceBanner(
            it,
            CommerceTone.Bad,
            modifier = Modifier.testTag("businessOrders.delivery.addressProblem").semantics { liveRegion = LiveRegionMode.Assertive },
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun OpenAddress(
    address: OrderAddressDto,
    shipped: Boolean,
    onHide: () -> Unit,
) {
    // Neither a screenshot nor the list of recent apps keeps a picture of where a customer lives.
    SecureScreenEffect()
    val context = LocalContext.current
    val palette = commercePalette
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .border(1.dp, palette.border, shape)
                .padding(Spacing.s3)
                .testTag("businessOrders.delivery.address"),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Column(modifier = Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }) {
            Text(address.recipient, color = palette.text, fontSize = 15.sp, fontWeight = FontWeight.Bold)
            Text(address.streetLine, color = palette.text, fontSize = 17.sp, lineHeight = 24.sp)
            Text(address.cityLine, color = palette.text, fontSize = 17.sp, lineHeight = 24.sp)
            address.wayIn?.takeIf { it.isNotBlank() }?.let {
                Text(typedAfter("Note:", it), color = palette.text, fontSize = 14.sp, lineHeight = 20.sp)
            }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            TicketSmall("Copy", "delivery.copy", working = false) { context.copyAddress(address, label = shipped) }
            address.phone?.takeIf { it.isNotBlank() }?.let { phone ->
                TicketSmall("Call", "delivery.call", working = false) { context.dial(phone) }
            }
            TicketSmall("Hide", "delivery.hide", working = false, onClick = onHide)
        }
        val why = if (shipped) "shipping this order. It closes for you once it’s shipped" else "bringing this order"
        Text("Only for $why. Pantopus notes who looked.", color = palette.textSecondary, fontSize = 12.5.sp)
    }
}

/** For a maps app, or with the name for a [label]: marked as sensitive, so that the phone doesn't show it as it is copied. */
private fun Context.copyAddress(
    address: OrderAddressDto,
    label: Boolean,
) {
    val words =
        if (label) "${address.recipient}\n${address.streetLine}\n${address.cityLine}" else "${address.streetLine}, ${address.cityLine}"
    val clip = ClipData.newPlainText("Address", words)
    clip.description.extras = PersistableBundle().apply { putBoolean(SENSITIVE_CLIP, true) }
    getSystemService(ClipboardManager::class.java)?.setPrimaryClip(clip)
}

private fun Context.dial(phone: String) {
    // A tablet without a phone app: the number is on the ticket.
    runCatching { startActivity(Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", phone, null))) }
}

/** [ClipDescription.EXTRA_IS_SENSITIVE], which older phones don't know by its name. */
private const val SENSITIVE_CLIP = "android.content.extra.IS_SENSITIVE"
