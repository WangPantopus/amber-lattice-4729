@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.businesses.orders

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.orders.BusinessOrderDto
import app.pantopus.android.data.api.models.orders.DeliveryState
import app.pantopus.android.data.api.models.orders.DeliveryStepRequest
import app.pantopus.android.data.orders.clockWords
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.screens.orders.CommerceButton
import app.pantopus.android.ui.screens.orders.CommerceButtonStyle
import app.pantopus.android.ui.screens.orders.OrderCountRow
import app.pantopus.android.ui.screens.orders.commercePalette
import app.pantopus.android.ui.theme.Radii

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
    val open by rememberUpdatedState(camera)
    LaunchedEffect(Unit) { viewModel.cameras.collect { open() } }
    noCamera?.let { why -> NoCameraSheet(why, seals = viewModel.isForSeal) { noCamera = null } }
    ui.sealing?.let { sealing ->
        SealPhotoSheet(sealing, viewModel)
    }
    ui.door?.let { door ->
        DoorPhotoSheet(door, viewModel)
    }
    val asked = ui.asked ?: return
    val order = orders.order(asked.orderId) ?: return
    when (asked.question) {
        DeliveryQuestion.Done -> DoneSheet(order, asked, ui, viewModel)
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
) {
    val working = order.id in ui.working
    val proof = order.delivery?.proof
    // With a seal one tap says how that was, too.
    val seal = order.delivery?.seal?.takeIf { it.isToCheck }?.number
    val look = seal?.let { "Look at seal $it first. " }.orEmpty()

    @Composable
    fun Done(
        words: String,
        tag: String,
        how: String,
    ) {
        val said = if (seal == null) listOf(null) else listOf(DeliveryStepRequest.UNBROKEN, DeliveryStepRequest.BROKEN)
        said.forEach { one ->
            Answer(words + one?.let { ". Its seal is $it" }.orEmpty(), "how.$tag" + one?.let { ".$it" }.orEmpty(), working) {
                viewModel.step(order, DeliveryStepRequest.DONE, asked.rev, how = how, seal = one)
            }
        }
    }
    OrdersSheetFrame(
        title = "How was ${order.orderNumber} delivered?",
        text = "$look${nameOf(order)} is told. If you left it at the door, take a photo of it there.",
        onDismiss = viewModel::close,
        tag = "businessOrders.delivery.doneSheet",
        busy = working,
    ) {
        Done("I handed it to somebody", "handed", DeliveryStepRequest.HANDED)
        // Taken on this trip, and only the step after it was lost.
        if (proof != null) {
            val at = clockWords(proof.takenAt ?: proof.at, order.pickupTimezone)?.let { " from $it" }.orEmpty()
            Done("I left it at the door, use the photo$at", "at_door.photo", DeliveryStepRequest.AT_DOOR)
        }
        Answer(if (proof == null) "I left it at the door" else "Take another photo at the door", "how.at_door", working) {
            viewModel.camera(order, asked.rev)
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
    val lines = order.items.orEmpty().filter { order.left(it) > 0 || it.id in leaving.gone }
    val stays =
        if (order.shipping == null) {
            "The delivery fee stays, and the rest is still delivered."
        } else {
            "The shipping fee stays, and the rest is still shipped."
        }
    OrdersSheetFrame(
        title = "What isn't in ${order.orderNumber}?",
        text = "${nameOf(order)} gets the money for it back. $stays",
        onDismiss = viewModel::close,
        tag = "businessOrders.leaveOutSheet",
        error = leaving.problem,
        busy = working,
    ) {
        lines.forEachIndexed { index, item ->
            if (index > 0) HorizontalDivider(color = commercePalette.borderSubtle)
            val left = order.left(item)
            OrderCountRow(
                item = item,
                detail = if (order.shipping == null) "$left to deliver" else "$left to ship",
                chosen = leaving.gone[item.id] ?: 0,
                most = left,
                word = "left out",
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
 * A sheet about the money of an order the shop brings or ships closes once what it says isn't true any more: a colleague accepted, sent or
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
    if (!order.isSent) return
    val now = footingOf(order)
    val opened by rememberSaveable(order.id) { mutableStateOf(now) }
    var before by rememberSaveable(order.id) { mutableStateOf(counted) }
    LaunchedEffect(now, counted, busy) {
        val refunded = counted != null && before != null && counted != before
        if (before == null) before = counted
        if ((now != opened || refunded) && !busy) onMoved()
    }
}
