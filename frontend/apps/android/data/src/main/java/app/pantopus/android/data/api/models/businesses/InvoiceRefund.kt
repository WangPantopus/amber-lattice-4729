package app.pantopus.android.data.api.models.businesses

/** Where only two or three words fit (a chip, one line of a list), beside the server's note about what became of it. */
const val REFUND_CAME_BACK = "Refund came back"

/**
 * What was refunded of an invoice, read the same way on the payer's invoice, the business's lists and the bill in Mail.
 * The server keeps an invoice refunded in full `void`, with when it was paid, and one refunded in part `paid`, with
 * `refunded_cents`. An invoice called off before it was paid is `void` and no more. [wire] is the server's word for it
 * (`state`). Mirrors iOS `InvoiceRefund`.
 */
enum class InvoiceRefund(val wire: String, val label: String) {
    Full("refunded", "Refunded"),
    Partial("partly_refunded", "Partly refunded"),
    ;

    companion object {
        /** The server's own word, when it says one; null otherwise. */
        fun of(state: String?): InvoiceRefund? = entries.firstOrNull { it.wire == state }

        /** Read from the row; null when nothing was refunded. */
        fun of(
            status: String?,
            paidAt: String?,
            refundedCents: Int?,
            totalCents: Int?,
        ): InvoiceRefund? {
            val back = refundedCents ?: 0
            return when {
                status == "void" && (paidAt != null || back > 0) -> Full
                status != "paid" || back <= 0 -> null
                back >= (totalCents ?: 0) -> Full
                else -> Partial
            }
        }
    }
}
