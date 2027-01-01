@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.contentdetail

import app.pantopus.android.data.api.models.businesses.InvoicePayQuoteDto
import app.pantopus.android.data.api.models.payments.PaymentIntentSheetParamsDto

/**
 * Checkout types for the invoice "Pay" CTA. The view-model creates the
 * PaymentIntent (`POST api/businesses/invoices/{id}/pay`) and emits an
 * [InvoiceDetailEvent.PresentCheckout]; the screen presents Stripe's
 * PaymentSheet (it needs the Activity's `ActivityResultRegistry`) and reports
 * the outcome back. We never mark the invoice paid here — the VM confirms
 * with the backend and re-reads server state on success.
 */

/** Where the "Pay" CTA currently sits, so the screen can surface the right toast. */
sealed interface InvoicePaymentStatus {
    data object Idle : InvoicePaymentStatus

    data object Paying : InvoicePaymentStatus

    data object Paid : InvoicePaymentStatus

    /** The card was accepted, but the server hasn't said the payment went through. */
    data object Unconfirmed : InvoicePaymentStatus

    data object Canceled : InvoicePaymentStatus

    data class Declined(val message: String) : InvoicePaymentStatus
}

/**
 * Pay on a person's request was refused until the payer says they are 18 or older (403 `ADULT_CONFIRM_NEEDED`):
 * the server's [message] stays on screen with "I'm 18 or older".
 */
data class InvoiceAdultAsk(val message: String, val confirming: Boolean = false)

/** One-shot effects the [InvoiceDetailViewModel] asks the screen to perform. */
sealed interface InvoiceDetailEvent {
    /** Present Stripe PaymentSheet for the created PaymentIntent. */
    data class PresentCheckout(val params: PaymentIntentSheetParamsDto) : InvoiceDetailEvent
}

/** The payer's tip choice (Wave A): a preset ("18%"), no tip, or a custom amount the server priced. */
sealed interface InvoiceTipSelection {
    data class Preset(val key: String) : InvoiceTipSelection

    data object NoTip : InvoiceTipSelection

    data object Custom : InvoiceTipSelection
}

/**
 * The tip selector under a payable invoice that offers one. Every amount is the server's: the presets and no-tip
 * totals come with the invoice's quote, and a custom tip is priced by `POST …/quote`. Nothing is chosen at first, and
 * Pay stays off until something is.
 */
data class InvoiceTipState(
    val quote: InvoicePayQuoteDto,
    val selection: InvoiceTipSelection? = null,
    /** Dollars as typed for a custom tip. */
    val customText: String = "",
    /** The server's quote for [customText], once asked. */
    val customQuote: InvoicePayQuoteDto? = null,
    val quoting: Boolean = false,
    val error: String? = null,
) {
    /** The tip and total Pay would send, or null until a choice has a server total. */
    val chosen: Pair<Int, Int>?
        get() =
            when (val picked = selection) {
                is InvoiceTipSelection.Preset -> quote.tipChoices.firstOrNull { it.key == picked.key }?.let { it.tipCents to it.totalCents }
                InvoiceTipSelection.NoTip -> quote.noTip?.let { it.tipCents to it.totalCents }
                InvoiceTipSelection.Custom -> customQuote?.let { it.tipCents to it.totalCents }
                null -> null
            }

    /** The server's text for the chosen total, or for the total before any tip. */
    val totalText: String
        get() =
            when (val picked = selection) {
                is InvoiceTipSelection.Preset -> quote.tipChoices.firstOrNull { it.key == picked.key }?.totalText
                InvoiceTipSelection.NoTip -> quote.noTip?.totalText
                InvoiceTipSelection.Custom -> customQuote?.totalText
                null -> null
            } ?: quote.noTip?.totalText ?: quote.totalText

    /** The chosen tip's text for the lines ("20% · $8.00"), from the server; null for none. */
    val tipText: String?
        get() =
            when (val picked = selection) {
                is InvoiceTipSelection.Preset ->
                    quote.tipChoices.firstOrNull { it.key == picked.key }?.let { "${it.label} · ${it.tipText}" }
                InvoiceTipSelection.Custom -> customQuote?.lines?.firstOrNull { it.key == "tip" }?.text
                else -> null
            }
}
