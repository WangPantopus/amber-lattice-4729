package app.pantopus.android.data.api.models.orders

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * "Something was wrong" with an order (`order_help`; docs/product/autopilot-v2/14-ordering-contract.md, sections 6 to 8).
 * Every word is the server's, and what became of the money is read there first, whoever gave it back.
 */

/** How an order can be helped, and how that stands, as its buyer reads it. */
@JsonClass(generateAdapter = true)
data class OrderHelpDto(
    /** [CHOOSING], `asked`, `agreed`, `said_no`, `no_answer`, [MONEY_BACK] or `sent_back`. */
    val state: String = "",
    val title: String? = null,
    val line: String? = null,
    val facts: List<String> = emptyList(),
    /** What may have been wrong; none once nothing is left to send. */
    val reasons: List<OrderHelpReasonDto> = emptyList(),
    /** With `can_ask`: the words around asking for the money. */
    val ask: OrderHelpAskDto? = null,
    /** "Mill Café has your note". */
    @Json(name = "told_line") val toldLine: String? = null,
    val actions: List<OrderHelpActionDto> = emptyList(),
) {
    /** Nothing waits for an answer: something can be said. */
    val isChoosing: Boolean get() = state in CHOOSING

    fun action(kind: String): OrderHelpActionDto? = actions.firstOrNull { it.kind == kind }

    companion object {
        val CHOOSING = setOf("can_ask", "support", "tell_only")
        val MONEY_BACK = setOf("coming_back", "part_back", "on_gift_card")
        const val ASK_REFUND = "ask_refund"
        const val TELL_SHOP = "tell_shop"
        const val TAKE_BACK = "take_back_refund"
        const val WRITE = "write_to_pantopus"
    }
}

@JsonClass(generateAdapter = true)
data class OrderHelpReasonDto(
    val key: String,
    val label: String = "",
    /** The exact words the shop reads; null for the person's own. */
    val words: String? = null,
    /** "What should it have been?": a field that may stay empty. */
    val question: String? = null,
    /** "It should have been:", what the shop reads before their answer. */
    @Json(name = "answer_starts") val answerStarts: String? = null,
    /** What was missing is chosen from the order's items (a sealed delivery, for a day). */
    @Json(name = "choose_items") val choosesItems: Boolean = false,
) {
    /** Exactly what the shop reads, with [own] typed into the field. */
    fun reads(own: String): String? =
        if (question == null || own.isBlank()) words else listOfNotNull(words, answerStarts, own.trim()).joinToString(" ")
}

@JsonClass(generateAdapter = true)
data class OrderHelpAskDto(
    /** "Ask for your $6.25 back?". */
    val title: String = "",
    /** "Mill Café decides". */
    val line: String = "",
    /** "Only Mill Café sees this". */
    @Json(name = "seen_by") val seenBy: String = "",
    /** "We'll tell you when they answer". */
    val after: String? = null,
)

/** A button; a [kind] this build doesn't know is left out. */
@JsonClass(generateAdapter = true)
data class OrderHelpActionDto(
    val kind: String = "",
    val label: String = "",
    val style: String? = null,
    /** With `write_to_pantopus`: "Order P-1042". */
    val about: String? = null,
    /** With the shop's `refund`. */
    @Json(name = "amount_cents") val amountCents: Int? = null,
    /** With the shop's `refund`: the request it answers. It goes through only while that one is open. */
    @Json(name = "ask_id") val askId: String? = null,
)

/** `POST /api/orders/:orderId/help`: with [ask] it asks for the money, without it the shop is only told. */
@JsonClass(generateAdapter = true)
data class OrderHelpRequest(
    val reason: String,
    /** May stay out where [items] says it. */
    val words: String?,
    val ask: Boolean,
    /** What was missing, chosen from what was brought. */
    val items: List<LeaveOutLine>? = null,
)

/** What a customer asks for, or wrote, as the shop's team reads it; only for someone who may refund. */
@JsonClass(generateAdapter = true)
data class RefundAskDto(
    /** `asked`, `agreed`, `cant_refund`, `said_no`, `no_answer` or `told`. */
    val state: String = "",
    /** "Maya asks for $6.25 back". */
    val title: String? = null,
    val words: String? = null,
    val line: String? = null,
    @Json(name = "note_only") val noteOnly: Boolean = false,
    /** "A full refund cancels this order." */
    @Json(name = "refund_note") val refundNote: String? = null,
    val actions: List<OrderHelpActionDto> = emptyList(),
) {
    val refund: OrderHelpActionDto? get() = actions.firstOrNull { it.kind == "refund" }
    val decline: OrderHelpActionDto? get() = actions.firstOrNull { it.kind == "decline_refund" }
}

/** What became of a refund the customer's bank sent back (contract 14, section 6.1): in place of the one "Refunded". */
@JsonClass(generateAdapter = true)
data class OrderRefundDto(
    val lines: List<OrderRefundLineDto> = emptyList(),
    /** "Your bank sent $3.00 back, and Pantopus has to look at it." */
    val note: String? = null,
)

@JsonClass(generateAdapter = true)
data class OrderRefundLineDto(
    /** `refunded`, `again`, `sent_back` or `settled`. */
    val key: String = "",
    /** "Sent back by your bank". */
    val label: String = "",
    val text: String = "",
)

/** "We can't refund this": the customer reads the note. */
@JsonClass(generateAdapter = true)
data class DeclineRefundAskRequest(
    val note: String? = null,
)
