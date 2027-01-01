@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.scheduling._shared

import app.pantopus.android.data.api.models.scheduling.ManageActions
import app.pantopus.android.data.api.models.scheduling.ManageBookingResponse
import app.pantopus.android.ui.screens.scheduling.invitee.edge.parseInstant
import java.time.Instant

/** What cancelling now does with a customer's money. */
data class CancelRefund(
    /** A sentence or two, the server's own for a business's booking; null when it hasn't said. */
    val text: String?,
    /** Cancelling costs them nothing. */
    val isFree: Boolean,
    /** None of it comes back: a thing to say, never "Free". */
    val isNone: Boolean,
)

/** Null where there's no money to speak of, or it can't be cancelled. */
fun ManageBookingResponse.cancelRefund(): CancelRefund? =
    actions?.takeIf { it.canCancel == true }?.let { if (isOfBusiness(it)) businessRefund(it) else ownRefund(it) }

/**
 * A business's booking, whose words about money are the server's. Its page may not come with it (a booking with none,
 * or whose page is gone); the server's words, and the money it says only of a business's booking, tell as well.
 */
private fun ManageBookingResponse.isOfBusiness(actions: ManageActions): Boolean =
    page?.ownerType == OWNER_BUSINESS || money != null || !actions.cancelText.isNullOrBlank()

private fun businessRefund(actions: ManageActions): CancelRefund? {
    val said = actions.cancelText?.takeIf { it.isNotBlank() }
    if (said == null && actions.refundEstimateCents == null) return null
    val stillFree = parseInstant(actions.freeCancelUntil)?.isAfter(Instant.now()) == true
    return CancelRefund(text = said, isFree = stillFree, isNone = actions.refundEstimateCents?.let { it <= 0 } == true)
}

/** A person's or a home's booking, where the words are the app's. */
private fun ManageBookingResponse.ownRefund(actions: ManageActions): CancelRefund? {
    val back = actions.refundEstimateCents ?: return null
    val paid = payment?.amountTotal?.takeIf { it > 0 } ?: return null
    val currency = payment?.currency
    val all = MoneyAndFlag.formatPrice(paid, currency)
    val text =
        when {
            back >= paid -> "You get your $all back."
            back <= 0 -> "Your $all isn't refunded."
            else -> "You get ${MoneyAndFlag.formatPrice(back, currency)} of your $all back."
        }
    return CancelRefund(text = text, isFree = back >= paid, isNone = back <= 0)
}

private const val OWNER_BUSINESS = "business"
