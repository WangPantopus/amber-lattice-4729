package app.pantopus.android.data.api.models.orders

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// Returns of shop orders (docs/product/buying-journey/returns): for somebody who changed their mind. Every sentence is the server's.
// Every key may be missing, as on an older server, and every one is nullable or defaulted, so that none stops an order from loading.

/** The states of a return, as the server writes them. */
object ReturnState {
    const val RULE = "rule"
    const val CAN_ASK = "can_ask"
    const val ASKED = "asked"
    const val ACCEPTED = "accepted"
    const val SENT = "sent"
    const val REFUNDING = "refunding"
    const val DECLINED = "declined"

    /** Somebody still has something to do or to wait for. */
    val OPEN = setOf(ASKED, ACCEPTED, SENT, REFUNDING)

    /** There is no return yet: only the shop's rule. */
    val NONE = setOf(RULE, CAN_ASK)
}

/** What a shop says before anyone buys: on an item, on the bag and on an order. */
@JsonClass(generateAdapter = true)
data class ReturnRuleDto(
    val days: Int? = null,
    val title: String? = null,
    val line: String? = null,
    @Json(name = "cant_line") val cantLine: String? = null,
)

@JsonClass(generateAdapter = true)
data class ReturnStepDto(
    val label: String? = null,
    val done: Boolean? = null,
)

/** An item of a return; the shop reads what it cost too. */
@JsonClass(generateAdapter = true)
data class ReturnLineDto(
    val name: String? = null,
    val quantity: Int? = null,
    @Json(name = "goods_cents") val goodsCents: Int? = null,
    @Json(name = "goods_text") val goodsText: String? = null,
)

/** A reason, a way back, a carrier or a condition, in the server's key and words. */
@JsonClass(generateAdapter = true)
data class ReturnKeyDto(
    val key: String? = null,
    val label: String? = null,
    val name: String? = null,
    val line: String? = null,
) {
    val words: String get() = label ?: name ?: key.orEmpty()
}

/** What comes back for a count of an item. */
@JsonClass(generateAdapter = true)
data class ReturnBackDto(
    @Json(name = "goods_cents") val goodsCents: Int? = null,
    @Json(name = "tax_cents") val taxCents: Int? = null,
    val cents: Int? = null,
)

@JsonClass(generateAdapter = true)
data class ReturnChoiceItemDto(
    val id: String? = null,
    val name: String? = null,
    val quantity: Int? = null,
    /** `back[n - 1]` is for a count of n. */
    val back: List<ReturnBackDto>? = null,
)

@JsonClass(generateAdapter = true)
data class ReturnChooseDto(
    val until: String? = null,
    @Json(name = "until_text") val untilText: String? = null,
    val reasons: List<ReturnKeyDto>? = null,
    val ways: List<ReturnKeyDto>? = null,
    @Json(name = "not_refunded") val notRefunded: String? = null,
    val items: List<ReturnChoiceItemDto>? = null,
)

/** Where it goes; with no [name] only [words] are shown. */
@JsonClass(generateAdapter = true)
data class ReturnSendToDto(
    val name: String? = null,
    val line1: String? = null,
    val line2: String? = null,
    /** To copy. */
    val text: String? = null,
    val words: String? = null,
) {
    override fun toString(): String = "ReturnSendToDto(hidden)"
}

@JsonClass(generateAdapter = true)
data class ReturnSentDto(
    val carrier: String? = null,
    @Json(name = "carrier_name") val carrierName: String? = null,
    val number: String? = null,
    @Json(name = "tracking_url") val trackingUrl: String? = null,
    val at: String? = null,
)

@JsonClass(generateAdapter = true)
data class ReturnRefundDto(
    val cents: Int? = null,
    val text: String? = null,
    @Json(name = "of_text") val ofText: String? = null,
    /** Why it wasn't all of it, in the shop's words. */
    val words: String? = null,
)

@JsonClass(generateAdapter = true)
data class ReturnActionDto(
    val kind: String? = null,
    val label: String? = null,
    val line: String? = null,
    val about: String? = null,
    val style: String? = null,
) {
    companion object {
        const val START = "start_return"
        const val SENT = "sent"
        const val KEEP = "keep_it"
        const val WRITE = "write_to_pantopus"
        const val ACCEPT = "accept_return"
        const val DECLINE = "decline_return"
        const val CAME_BACK = "came_back"
    }
}

/** `order.returns`, as the customer reads it. */
@JsonClass(generateAdapter = true)
data class BuyerReturnDto(
    val state: String? = null,
    val rule: ReturnRuleDto? = null,
    val title: String? = null,
    val line: String? = null,
    val facts: List<String>? = null,
    val progress: List<ReturnStepDto>? = null,
    val items: List<ReturnLineDto>? = null,
    val way: String? = null,
    val choose: ReturnChooseDto? = null,
    @Json(name = "button_text") val buttonText: String? = null,
    @Json(name = "send_to") val sendTo: ReturnSendToDto? = null,
    val carriers: List<ReturnKeyDto>? = null,
    val sent: ReturnSentDto? = null,
    val refund: ReturnRefundDto? = null,
    @Json(name = "has_photo") val hasPhoto: Boolean? = null,
    val actions: List<ReturnActionDto>? = null,
) {
    fun action(kind: String): ReturnActionDto? = actions?.firstOrNull { it.kind == kind }
}

/** `order.order_return`, as the shop's team reads it; only for someone who may refund. */
@JsonClass(generateAdapter = true)
data class ShopReturnDto(
    val id: String? = null,
    val state: String? = null,
    val title: String? = null,
    val line: String? = null,
    /** The customer's words. */
    val words: String? = null,
    val facts: List<String>? = null,
    val items: List<ReturnLineDto>? = null,
    @Json(name = "tax_cents") val taxCents: Int? = null,
    @Json(name = "tax_text") val taxText: String? = null,
    @Json(name = "refund_cents") val refundCents: Int? = null,
    @Json(name = "refund_text") val refundText: String? = null,
    /** The shop's own reason. */
    @Json(name = "refund_words") val refundWords: String? = null,
    val sent: ReturnSentDto? = null,
    @Json(name = "has_photo") val hasPhoto: Boolean? = null,
    val conditions: List<ReturnKeyDto>? = null,
    @Json(name = "can_restock") val canRestock: Boolean? = null,
    @Json(name = "restock_text") val restockText: String? = null,
    @Json(name = "max_refund_cents") val maxRefundCents: Int? = null,
    @Json(name = "max_refund_text") val maxRefundText: String? = null,
    @Json(name = "refund_note") val refundNote: String? = null,
    val actions: List<ReturnActionDto>? = null,
) {
    fun action(kind: String): ReturnActionDto? = actions?.firstOrNull { it.kind == kind }
}

@JsonClass(generateAdapter = true)
data class ReturnPhotoDto(
    /** Ends after ten minutes: asked for at each opening, and never kept. */
    @Json(name = "photo_url") val photoUrl: String? = null,
) {
    override fun toString(): String = "ReturnPhotoDto(hidden)"
}

// ---- the shop's setting ----

@JsonClass(generateAdapter = true)
data class ReturnPlaceDto(
    val id: String? = null,
    val name: String? = null,
    val address: String? = null,
)

@JsonClass(generateAdapter = true)
data class ReturnableItemDto(
    val id: String? = null,
    val name: String? = null,
    val returnable: Boolean? = null,
    @Json(name = "can_change") val canChange: Boolean? = null,
)

/** `commerce_settings.returns`. */
@JsonClass(generateAdapter = true)
data class ReturnSettingsDto(
    /** 0, 14 or 30; null where it was never chosen. */
    val days: Int? = null,
    val chosen: Boolean? = null,
    val postage: String? = null,
    @Json(name = "by_mail") val byMail: Boolean? = null,
    @Json(name = "in_person") val inPerson: Boolean? = null,
    @Json(name = "location_id") val locationId: String? = null,
    val places: List<ReturnPlaceDto>? = null,
    val items: List<ReturnableItemDto>? = null,
    /** How customers read each choice: "0", "14.customer", "30.shop", "30.none" (no mail). */
    @Json(name = "customers_read_if") val customersReadIf: Map<String, ReturnRuleDto>? = null,
)

// ---- what is sent ----

@JsonClass(generateAdapter = true)
data class ReturnPickRequest(
    val id: String,
    val quantity: Int,
)

/** Body of `POST /api/orders/:orderId/return`. */
@JsonClass(generateAdapter = true)
data class ReturnStartRequest(
    val items: List<ReturnPickRequest>,
    val reason: String,
    val words: String?,
    val way: String,
)

/** Body of `POST /api/orders/:orderId/return/sent`: both, or neither. */
@JsonClass(generateAdapter = true)
data class ReturnSentRequest(
    val carrier: String?,
    val number: String?,
)

/** Body of `POST …/return/answer`. */
@JsonClass(generateAdapter = true)
data class ReturnAnswerRequest(
    val id: String,
    val yes: Boolean,
    val note: String? = null,
)

/** Body of `POST …/return/came-back`; no [amountCents] is all of it. */
@JsonClass(generateAdapter = true)
data class ReturnCameBackRequest(
    val id: String,
    /** One per opening of the sheet, the same on every retry. */
    @Json(name = "client_request_id") val clientRequestId: String,
    val condition: String,
    val restock: Boolean,
    @Json(name = "amount_cents") val amountCents: Int?,
    val note: String?,
)

/** Body of `POST …/catalog/items/returnable`. */
@JsonClass(generateAdapter = true)
data class ReturnableItemsRequest(
    val add: List<String>,
    val remove: List<String>,
)

@JsonClass(generateAdapter = true)
data class ReturnableItemsResponse(
    val updated: Int? = null,
    val returns: ReturnSettingsDto? = null,
)
