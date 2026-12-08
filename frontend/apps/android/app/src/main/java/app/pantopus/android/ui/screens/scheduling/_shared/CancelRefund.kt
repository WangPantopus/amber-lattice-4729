@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.scheduling._shared

import app.pantopus.android.data.api.models.scheduling.ManageBookingResponse

/**
 * What a customer who cancels now gets back of what they paid. The server works out [backCents]; nothing back is a
 * thing to say, never "Free".
 */
data class CancelRefund(
    val backCents: Int,
    /** What they paid and haven't been given back yet. */
    val paidCents: Int,
    val currency: String? = null,
) {
    val isAll: Boolean get() = backCents >= paidCents
    val isNone: Boolean get() = backCents <= 0

    val backText: String get() = MoneyAndFlag.formatPrice(backCents, currency)
    private val paidText: String get() = MoneyAndFlag.formatPrice(paidCents, currency)

    /** A whole sentence: what cancelling now does with their money. */
    val text: String
        get() =
            when {
                isAll -> "You get your $backText back."
                isNone -> "Your $paidText isn't refunded."
                else -> "You get $backText of your $paidText back."
            }
}

/** Null where there's no money to speak of: none was taken (a card only held wasn't charged), or it can't be cancelled. */
fun ManageBookingResponse.cancelRefund(): CancelRefund? {
    val back = actions?.takeIf { it.canCancel == true }?.refundEstimateCents ?: return null
    val paid =
        if (page?.ownerType == OWNER_BUSINESS) {
            money?.run { (paidCents ?: 0) - (refundedCents ?: 0) + if (balanceState == BALANCE_PAID) balanceCents ?: 0 else 0 } ?: 0
        } else {
            payment?.amountTotal ?: 0
        }
    return CancelRefund(backCents = back, paidCents = paid, currency = payment?.currency).takeIf { paid > 0 }
}

private const val OWNER_BUSINESS = "business"
private const val BALANCE_PAID = "paid"
