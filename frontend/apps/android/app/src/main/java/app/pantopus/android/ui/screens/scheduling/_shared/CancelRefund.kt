@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.scheduling._shared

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
fun ManageBookingResponse.cancelRefund(): CancelRefund? {
    val actions = actions?.takeIf { it.canCancel == true } ?: return null
    val back = actions.refundEstimateCents
    if (page?.ownerType == OWNER_BUSINESS) {
        val said = actions.cancelText?.takeIf { it.isNotBlank() }
        if (said == null && back == null) return null
        val stillFree = parseInstant(actions.freeCancelUntil)?.isAfter(Instant.now()) == true
        return CancelRefund(text = said, isFree = stillFree, isNone = (back ?: 0) <= 0)
    }
    val paid = payment?.amountTotal?.takeIf { it > 0 && back != null } ?: return null
    return refundOf(back ?: 0, paid, payment?.currency)
}

/** A person's or a home's booking, whose own words are the app's. */
private fun refundOf(
    back: Int,
    paid: Int,
    currency: String?,
): CancelRefund {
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
