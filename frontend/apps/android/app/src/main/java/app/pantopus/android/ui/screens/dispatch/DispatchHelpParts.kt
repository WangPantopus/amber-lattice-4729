package app.pantopus.android.ui.screens.dispatch

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.businesses.REFUND_CAME_BACK
import app.pantopus.android.data.api.models.dispatch.DispatchDto
import app.pantopus.android.data.api.models.dispatch.DispatchPaymentDto
import app.pantopus.android.data.api.models.dispatch.PickupRunViewDto
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.RefundNote
import app.pantopus.android.ui.screens.place.components.placeSurface
import app.pantopus.android.ui.screens.place.detail.TodayHairline
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Spacing

/** The payment role of a rental's refundable deposit. */
private const val ROLE_DEPOSIT = "deposit"

// Sub-Wave 2B on a request's page (Track A, addendum `ta-core` 2B.3–2B.9): a person asked to help (a favor or paid
// help), the money on the `dispatch` rail, and Crew Days. Drawn from the server's keys and `actions` only.

/** A person asked privately: what it is, what they would get, and "I can help" or a silent "Not this time". */
@Composable
internal fun HelperInviteAnswer(
    dispatch: DispatchDto,
    busy: Boolean,
    onAccept: () -> Unit,
    onDecline: () -> Unit,
) {
    val invite = dispatch.invite ?: return
    val paid = invite.pool == "paid"
    Column(
        modifier = Modifier.fillMaxWidth().placeSurface().padding(14.dp).testTag("dispatch.helpInvite"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            if (paid) "Paid help request" else "Can you help?",
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
        )
        if (paid) {
            invite.offerText?.takeIf { it.isNotBlank() }?.let {
                Text(it, fontSize = 22.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
            }
            invite.whatYouGetText?.takeIf { it.isNotBlank() }?.let { Text(it, fontSize = 13.sp, color = PantopusColors.appTextSecondary) }
        } else {
            Text("A free favor from someone near you.", fontSize = 13.sp, color = PantopusColors.appTextSecondary)
        }
        Text(
            "You'll see their name and address only if you take it. The first who says yes helps.",
            fontSize = 13.sp,
            lineHeight = 18.sp,
            color = PantopusColors.appTextSecondary,
        )
        if (dispatch.actions?.accept == true) {
            PrimaryButton(
                title = "I can help",
                onClick = onAccept,
                isLoading = busy,
                modifier = Modifier.fillMaxWidth().testTag("dispatch.helpInvite.accept"),
            )
        }
        if (dispatch.actions?.decline == true) {
            GhostButton(
                title = "Not this time",
                onClick = onDecline,
                isEnabled = !busy,
                modifier = Modifier.fillMaxWidth().testTag("dispatch.helpInvite.decline"),
            )
            Text("Saying no is private. They're never told.", fontSize = 12.5.sp, color = PantopusColors.appTextSecondary)
        }
    }
}

/** The money on the rail, in the server's words: held, paid, released, refunded; the payee also sees what they get. */
@Composable
internal fun PaymentLines(payments: List<DispatchPaymentDto>) {
    val shown = payments.filter { !it.amountText.isNullOrBlank() && it.state != null && it.state != "none" }
    if (shown.isEmpty()) return
    Column(modifier = Modifier.fillMaxWidth().placeSurface().padding(horizontal = 14.dp).testTag("dispatch.payments")) {
        shown.forEachIndexed { index, payment ->
            if (index > 0) TodayHairline()
            DetailRow(roleWords(payment.role), listOfNotNull(payment.amountText, stateWords(payment)).joinToString(" · "))
            payment.refundNote?.let { RefundNote(it, Modifier.padding(bottom = Spacing.s2)) }
            // A deposit is the payer's money unless part of it is kept: no "You get" for it.
            payment.payeeGetsText?.takeIf { it.isNotBlank() && payment.role != ROLE_DEPOSIT }?.let {
                TodayHairline()
                DetailRow("You get", it)
            }
        }
    }
}

private fun roleWords(role: String?): String =
    when (role) {
        "deposit" -> "Deposit"
        "rent_fee" -> "Rental"
        else -> "Payment"
    }

private fun stateWords(payment: DispatchPaymentDto): String? =
    when (payment.state) {
        "pending" -> "Waiting for the card"
        "authorized" -> "Held on the card"
        "capture_pending", "captured" -> if (payment.paidOut == true) "Paid out" else "Paid"
        "released" -> "Released"
        "refund_pending" -> "Refund asked for, not confirmed yet"
        "refunded" -> if (payment.refundNote == null) "Refunded" else REFUND_CAME_BACK
        "refunded_part" -> if (payment.refundNote == null) "Partly refunded" else REFUND_CAME_BACK
        "frozen" -> "On hold while the team looks"
        "disputed" -> "Disputed"
        else -> null
    }

/** A Crew Day this request is part of: the shared day, and for the crew a way to see its homes and move the day. */
@Composable
internal fun CrewDayLine(
    dispatch: DispatchDto,
    onOpenDay: (() -> Unit)?,
) {
    val crew = dispatch.crewDay ?: return
    val words = crew.text?.takeIf { it.isNotBlank() } ?: windowText(crew.window)?.let { "Crew Day · $it" } ?: return
    Column(
        modifier = Modifier.fillMaxWidth().placeSurface().padding(14.dp).testTag("dispatch.crewDay"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        IconLine(PantopusIcon.Truck, words)
        onOpenDay?.let {
            GhostButton(title = "See the day's homes", onClick = it, modifier = Modifier.fillMaxWidth().testTag("dispatch.crewDay.open"))
        }
    }
}

/** The crew moved the day (weather): approve the new day, or cancel. */
@Composable
internal fun MovedDayApproval(
    dispatch: DispatchDto,
    busy: Boolean,
    onApprove: () -> Unit,
) {
    if (dispatch.status != "changed" || dispatch.actions?.approve != true) return
    Column(
        modifier = Modifier.fillMaxWidth().placeSurface().padding(14.dp).testTag("dispatch.changed"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text("New day to approve", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
        windowText(dispatch.scheduledWindow)?.let { IconLine(PantopusIcon.CalendarDays, it) }
        momentText(dispatch.crewDay?.approveBy)?.let {
            Text("Approve by $it, or your spot is let go.", fontSize = 13.sp, color = PantopusColors.appText)
        }
        dispatch.priceText?.takeIf { it.isNotBlank() }?.let {
            Text("Same price: $it", fontSize = 13.sp, color = PantopusColors.appTextSecondary)
        }
        PrimaryButton(
            title = "Approve the new day",
            onClick = onApprove,
            isLoading = busy,
            modifier = Modifier.fillMaxWidth().testTag("dispatch.changed.approve"),
        )
        Text("Or cancel below: any hold on your card is released in full.", fontSize = 12.5.sp, color = PantopusColors.appTextSecondary)
    }
}

/** A hold of the caller's still waiting for the card, and the payee's "Refund", when the server allows them. */
@Composable
internal fun RailActions(
    dispatch: DispatchDto,
    busy: String?,
    onPay: () -> Unit,
    onRefund: () -> Unit,
) {
    if (dispatch.actions?.pay == true) {
        PrimaryButton(
            title = "Add your card",
            onClick = onPay,
            isLoading = busy == DispatchViewModel.BUSY_PAY,
            modifier = Modifier.fillMaxWidth().testTag("dispatch.pay"),
        )
    }
    if (dispatch.actions?.refund == true) {
        GhostButton(
            title = "Refund in full",
            onClick = onRefund,
            isLoading = busy == DispatchViewModel.BUSY_REFUND,
            modifier = Modifier.fillMaxWidth().testTag("dispatch.refund"),
        )
    }
}

/**
 * The runner's pickup on a chained pickup (2C.8): the item and when, and the porch's address and note only inside the
 * window (the server decides); "Collected" when the server allows it. Never the price or anyone's name.
 */
@Composable
internal fun RunPickupCard(
    run: PickupRunViewDto,
    busy: Boolean,
    onCollected: () -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxWidth().placeSurface().padding(14.dp).testTag("dispatch.runPickup"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text("Collect it first", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
        run.scope?.itemSpecs?.title?.takeIf { it.isNotBlank() }?.let { IconLine(PantopusIcon.Package, it) }
        windowText(run.pickup?.window)?.let { IconLine(PantopusIcon.CalendarDays, it) }
        val address = addressText(run.address)
        when {
            address != null -> IconLine(PantopusIcon.MapPin, address)
            run.pickup?.unlocksAt != null ->
                momentText(run.pickup.unlocksAt)?.let {
                    Text("The pickup address shows here from $it.", fontSize = 13.sp, color = PantopusColors.appTextSecondary)
                }
        }
        run.access?.instructions?.takeIf { it.isNotBlank() }?.let { Text(it, fontSize = 14.sp, color = PantopusColors.appText) }
        if (run.actions?.collected == true) {
            PrimaryButton(
                title = "Collected",
                onClick = onCollected,
                isLoading = busy,
                modifier = Modifier.fillMaxWidth().testTag("dispatch.runPickup.collected"),
            )
        }
    }
}
