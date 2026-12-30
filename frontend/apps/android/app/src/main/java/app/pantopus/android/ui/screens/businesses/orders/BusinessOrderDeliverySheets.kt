@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.BusinessOrderDto
import app.pantopus.android.data.api.models.orders.DeliveryState
import app.pantopus.android.data.api.models.orders.DeliveryStepRequest
import app.pantopus.android.data.api.models.orders.OrderItemDto
import app.pantopus.android.data.orders.clockWords
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** Why it came back, in the server's keys; the last: that it left was a slip. */
private val BACK_REASONS =
    listOf(
        "nobody_there" to "Nobody was there",
        "wrong_address" to "The address isn't right",
        "not_taken" to "They didn't take it",
        "other" to "Something else",
        DeliveryStepRequest.NOT_LEFT to "It never left the shop. That was a slip.",
    )

/** Whichever question about an order that is brought is open. The answer is for the order as it was when it was asked. */
@Composable
internal fun BusinessOrderDeliverySheets(
    orders: BusinessOrdersUi,
    ui: OrderDeliveryUi,
    viewModel: BusinessOrderDeliveryViewModel,
) {
    var noCamera by remember { mutableStateOf<NoCamera?>(null) }
    val camera = rememberDoorCamera(onTaken = viewModel::taken, onNone = { noCamera = it })
    noCamera?.let { why -> NoCameraSheet(why) { noCamera = null } }
    ui.door?.let { door ->
        DoorPhotoSheet(door, viewModel) {
            viewModel.again()
            camera()
        }
    }
    val asked = ui.asked ?: return
    val order = orders.order(asked.orderId) ?: return
    when (asked.question) {
        DeliveryQuestion.Done -> DoneSheet(order, asked, ui, viewModel, camera)
        DeliveryQuestion.Back -> BackSheet(order, asked, ui, viewModel)
        DeliveryQuestion.Collected -> CollectedDialog(order, asked, ui, viewModel)
        DeliveryQuestion.People -> PeopleSheet(order, asked, ui, viewModel)
        DeliveryQuestion.Missing -> MissingSheet(order, ui, viewModel)
    }
}

@Composable
private fun DoneSheet(
    order: BusinessOrderDto,
    asked: AskedDelivery,
    ui: OrderDeliveryUi,
    viewModel: BusinessOrderDeliveryViewModel,
    camera: () -> Unit,
) {
    val working = order.id in ui.working
    val proof = order.delivery?.proof
    OrdersSheetFrame(
        title = "How was ${order.orderNumber} delivered?",
        text = "${nameOf(order)} is told. If you left it at the door, take a photo of it there.",
        onDismiss = viewModel::close,
        tag = "businessOrders.delivery.doneSheet",
        busy = working,
    ) {
        Answer("I handed it to somebody", "how.handed", working) {
            viewModel.step(order, DeliveryStepRequest.DONE, asked.rev, how = "handed")
        }
        // Taken on this trip, and only the step after it was lost.
        if (proof != null) {
            val at = clockWords(proof.takenAt ?: proof.at, order.pickupTimezone)?.let { " from $it" }.orEmpty()
            Answer("I left it at the door, use the photo$at", "how.at_door.photo", working) {
                viewModel.step(order, DeliveryStepRequest.DONE, asked.rev, how = DeliveryStepRequest.AT_DOOR)
            }
        }
        Answer(if (proof == null) "I left it at the door" else "Take another photo at the door", "how.at_door", working) {
            viewModel.atDoor(asked)
            camera()
        }
    }
}

@Composable
private fun BackSheet(
    order: BusinessOrderDto,
    asked: AskedDelivery,
    ui: OrderDeliveryUi,
    viewModel: BusinessOrderDeliveryViewModel,
) {
    val working = order.id in ui.working
    OrdersSheetFrame(
        title = "Why couldn't ${order.orderNumber} be delivered?",
        text = "${nameOf(order)} is told. Bring it back to the shop: then you can bring it again or cancel it.",
        onDismiss = viewModel::close,
        tag = "businessOrders.delivery.backSheet",
        busy = working,
    ) {
        BACK_REASONS.forEach { (why, words) ->
            Answer(words, "why.$why", working) { viewModel.step(order, DeliveryStepRequest.BACK, asked.rev, why = why) }
        }
    }
}

@Composable
private fun CollectedDialog(
    order: BusinessOrderDto,
    asked: AskedDelivery,
    ui: OrderDeliveryUi,
    viewModel: BusinessOrderDeliveryViewModel,
) = AlertDialog(
    onDismissRequest = viewModel::close,
    title = { Text("Did ${nameOf(order)} collect ${order.orderNumber} at the shop?") },
    text = { Text("This finishes the order. You can't undo it.") },
    confirmButton = {
        TextButton(
            onClick = { viewModel.step(order, DeliveryStepRequest.DONE, asked.rev, how = DeliveryStepRequest.COLLECTED) },
            enabled = order.id !in ui.working,
            modifier = Modifier.testTag("businessOrders.delivery.collected.yes"),
        ) { Text(if (order.id in ui.working) "Sending…" else "Yes, collected") }
    },
    dismissButton = { TextButton(onClick = viewModel::close, enabled = order.id !in ui.working) { Text("Not yet") } },
)

/** Who on the team left with it, or has it now. */
@Composable
private fun PeopleSheet(
    order: BusinessOrderDto,
    asked: AskedDelivery,
    ui: OrderDeliveryUi,
    viewModel: BusinessOrderDeliveryViewModel,
) {
    val out = order.delivery?.state == DeliveryState.OUT
    val working = order.id in ui.working
    val customer = nameOf(order)
    OrdersSheetFrame(
        title = if (out) "Who has ${order.orderNumber} now?" else "Who left with ${order.orderNumber}?",
        text =
            if (out) {
                "They're told, and can open the address."
            } else {
                "$customer is told now that it's on its way. Whoever you choose is told too, and can open the address."
            },
        onDismiss = viewModel::close,
        tag = "businessOrders.delivery.peopleSheet",
        error = ui.peopleFailed,
        busy = working,
    ) {
        // Whoever has it already isn't "somebody else"; nor is this person, whose own button is on the ticket.
        val others = ui.people?.filter { if (out) it.id != order.delivery?.by?.id else !it.isYou }
        when {
            ui.peopleFailed != null -> Answer("Try again", "people.retry", working, viewModel::readPeople)
            others == null ->
                repeat(2) { Shimmer(width = 320.dp, height = 48.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth()) }
            others.isEmpty() ->
                Text(
                    "Nobody else on your team handles orders. You can change that in Team.",
                    color = commercePalette.text,
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                )
            else ->
                others.forEach { person ->
                    val name = person.firstName ?: "Somebody on your team"
                    Answer(if (person.isYou) "$name (you)" else name, "person", working) {
                        viewModel.step(order, if (out) DeliveryStepRequest.HAND_ON else DeliveryStepRequest.LEAVE, asked.rev, by = person)
                    }
                }
        }
    }
}

private fun leaveOutTitle(leaving: LeavingOut): String {
    val amount = leaving.amount
    return when {
        leaving.unsure != null -> "Send it again" + leaving.unsure.amountText?.let { " · refund $it" }.orEmpty()
        amount != null -> if (amount.amountCents > 0) "Leave out and refund ${amount.amountText}" else "Leave out"
        leaving.problem != null && leaving.lines.isNotEmpty() -> "Try again"
        else -> "Leave out and refund"
    }
}

private val LeavingOut.canSend: Boolean
    get() = unsure != null || lines.isNotEmpty() && (amount != null || problem != null)

/** Something isn't there: it is left out and its money goes back, the rest is still brought. */
@Composable
private fun MissingSheet(
    order: BusinessOrderDto,
    ui: OrderDeliveryUi,
    viewModel: BusinessOrderDeliveryViewModel,
) {
    val leaving = ui.leaving
    val unsure = leaving.unsure
    val working = order.id in ui.working
    val lines = order.items.orEmpty().filter { (order.delivery?.left(it) ?: 0) > 0 || it.id in leaving.gone }
    OrdersSheetFrame(
        title = "What isn't in ${order.orderNumber}?",
        text = "${nameOf(order)} gets the money for it back. The delivery fee stays, and the rest is still delivered.",
        onDismiss = viewModel::close,
        tag = "businessOrders.leaveOutSheet",
        error = leaving.problem,
        busy = working,
    ) {
        lines.forEachIndexed { index, item ->
            if (index > 0) HorizontalDivider(color = commercePalette.borderSubtle)
            MissingLine(
                item = item,
                left = order.delivery?.left(item) ?: 0,
                gone = leaving.gone[item.id] ?: 0,
                changes = unsure == null && !working,
            ) { viewModel.leave(order, item.id.orEmpty(), it) }
        }
        CommerceButton(
            title = leaveOutTitle(leaving),
            onClick = { viewModel.sendLeftOut(order) },
            style = CommerceButtonStyle.Danger,
            loading = working,
            // Never sent before the amount was on the button.
            enabled = leaving.canSend,
            modifier = Modifier.fillMaxWidth().testTag("businessOrders.leaveOut.send"),
        )
        Answer(if (unsure == null) "It's all there" else "Close", "leaveOut.close", working, viewModel::close)
    }
}

@Composable
private fun MissingLine(
    item: OrderItemDto,
    left: Int,
    gone: Int,
    changes: Boolean,
    onCount: (Int) -> Unit,
) {
    val palette = commercePalette
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        Column(modifier = Modifier.weight(1f)) {
            Text(item.name, color = palette.text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            item.modifiersSummary?.takeIf { it.isNotBlank() }?.let { Text(it, color = palette.textSecondary, fontSize = 13.sp) }
            Text("$left to deliver", color = palette.textSecondary, fontSize = 13.sp)
        }
        Nudge(PantopusIcon.Minus, "Leave out one ${item.name} less", changes && gone > 0) { onCount(gone - 1) }
        Text(
            "$gone",
            color = palette.text,
            fontSize = 16.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.semantics { contentDescription = "${item.name} left out: $gone" },
        )
        Nudge(PantopusIcon.Plus, "Leave out one more ${item.name}", changes && gone < left) { onCount(gone + 1) }
    }
}

@Composable
private fun Nudge(
    icon: PantopusIcon,
    label: String,
    enabled: Boolean,
    onClick: () -> Unit,
) = Box(
    modifier =
        Modifier
            .size(44.dp)
            .alpha(if (enabled) 1f else 0.4f)
            .clip(CircleShape)
            .border(1.dp, commercePalette.border, CircleShape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick),
    contentAlignment = Alignment.Center,
) {
    PantopusIconImage(icon = icon, contentDescription = label, size = 16.dp, strokeWidth = 2.2f, tint = commercePalette.text)
}

@Composable
private fun Answer(
    title: String,
    tag: String,
    working: Boolean,
    onClick: () -> Unit,
) = CommerceButton(
    title = title,
    onClick = onClick,
    style = CommerceButtonStyle.Outline,
    enabled = !working,
    modifier = Modifier.fillMaxWidth().testTag("businessOrders.delivery.$tag"),
)

/**
 * A sheet about the money of an order the shop brings closes once what it says isn't true any more: a colleague accepted, delivered or
 * cancelled it, or left something out. Not while it is being sent. Nothing for an order that is picked up.
 */
@Composable
internal fun ClosesOnceMoved(
    order: BusinessOrderDto,
    busy: Boolean,
    /** What else the sheet's words rest on: how much went back. A live message may leave it out, which says nothing. */
    counted: Int? = null,
    onMoved: () -> Unit,
) {
    if (order.delivery == null) return
    val now = footingOf(order)
    val opened by rememberSaveable(order.id) { mutableStateOf(now) }
    var before by rememberSaveable(order.id) { mutableStateOf(counted) }
    LaunchedEffect(now, counted, busy) {
        val refunded = counted != null && before != null && counted != before
        if (before == null) before = counted
        if ((now != opened || refunded) && !busy) onMoved()
    }
}
