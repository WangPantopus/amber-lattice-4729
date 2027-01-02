package app.pantopus.android.data.orders

import app.pantopus.android.data.api.net.NetworkError
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** The codes Wave D refuses with (wire contract §2 and the addendum's O13). */
object CommerceCode {
    const val VALIDATION = "VALIDATION"
    const val OWN_BUSINESS = "OWN_BUSINESS"
    const val UNPUBLISHED_BUSINESS = "UNPUBLISHED_BUSINESS"
    const val BLOCKED = "BLOCKED"
    const val GUEST_REFUSED = "PAY_AT_PICKUP_GUEST_REFUSED"
    const val VERIFICATION_REQUIRED = "PAY_AT_PICKUP_VERIFICATION_REQUIRED"
    const val PICKUP_RESTRICTED = "PAY_AT_PICKUP_RESTRICTED"
    const val NOT_FOUND = "NOT_FOUND"
    const val OUT_OF_STOCK = "OUT_OF_STOCK"
    const val PRICE_CHANGED = "PRICE_CHANGED"
    const val STORE_PAUSED = "STORE_PAUSED"
    const val STORE_CLOSED = "STORE_CLOSED"
    const val CANNOT_RECEIVE = "BUSINESS_CANNOT_RECEIVE"
    const val REQUEST_REUSED = "ORDER_REQUEST_REUSED"
    const val ALREADY_CLOSED = "ORDER_ALREADY_CLOSED"
    const val COUPON_INVALID = "COUPON_INVALID"
    const val CAP_EXCEEDED = "PAY_AT_PICKUP_CAP_EXCEEDED"
    const val LIMIT_REACHED = "PAY_AT_PICKUP_LIMIT_REACHED"
    const val ROBOTS_DISALLOWED = "ROBOTS_DISALLOWED"
    const val IMPORT_EMPTY = "IMPORT_EMPTY"
    const val AI_QUOTA = "AI_QUOTA_EXCEEDED"
    const val POS_NOT_CONFIGURED = "POS_NOT_CONFIGURED"
    const val POS_UNAVAILABLE = "POS_UPSTREAM_UNAVAILABLE"

    /** Items of a register are set to other places than the one just chosen for it. */
    const val POS_PLACES_SET = "POS_PLACES_SET"
    const val NOT_AUTHORIZED = "PAYMENT_NOT_AUTHORIZED"
    const val CAPTURE_FAILED = "PAYMENT_CAPTURE_FAILED"
    const val NO_SHOW_EARLY = "NO_SHOW_TOO_EARLY"
    const val NOT_REFUNDABLE = "NOT_REFUNDABLE"
    const val SLOT_UNAVAILABLE = "SLOT_UNAVAILABLE"
    const val SLOT_FULL = "SLOT_FULL"

    /** A batch in the bag is picked up in its own window: a time in it has to be chosen. */
    const val PICKUP_TIME_NEEDED = "PICKUP_TIME_NEEDED"

    /** Two things in the bag are never picked up at one time. */
    const val NO_SHARED_TIME = "NO_SHARED_PICKUP_TIME"

    /** The shop doesn't bring orders out to the car (any more). */
    const val CAR_SIDE_OFF = "CAR_SIDE_OFF"

    /** A bag to be brought: nobody said where to, or when, yet. */
    const val ADDRESS_NEEDED = "ADDRESS_NEEDED"
    const val DELIVERY_TIME_NEEDED = "TIME_NEEDED"

    /** It can't be brought; `details.reason` says why. */
    const val DELIVERY_UNAVAILABLE = "DELIVERY_UNAVAILABLE"

    /** It can't be shipped; `details.reason` says why, as for a delivery. */
    const val SHIPPING_UNAVAILABLE = "SHIPPING_UNAVAILABLE"
    const val REWARD_UNAVAILABLE = "LOYALTY_REWARD_UNAVAILABLE"
    const val GIFT_CARD_INVALID = "GIFT_CARD_INVALID"
    const val GIFT_CARD_CHANGED = "GIFT_CARD_BALANCE_CHANGED"
    const val ASK_GONE = "ASK_GONE"
    const val WRONG_PICKUP_CODE = "WRONG_CODE"

    /** Another refund of the same payment hasn't ended yet. In capitals when it answers a customer's request. */
    const val REFUND_UNDER_WAY = "refund_in_progress"

    /** Stripe may have made the refund: the same request again finds out. */
    const val REFUND_UNSURE = "refund_reconciliation_required"

    /** The pickup time chosen can't be had any more: another one can. */
    val WINDOW_GONE = setOf(SLOT_UNAVAILABLE, SLOT_FULL, PICKUP_TIME_NEEDED)

    /** Asked for, or said, where the delivery is chosen. */
    val OF_DELIVERY = setOf(ADDRESS_NEEDED, DELIVERY_TIME_NEEDED, DELIVERY_UNAVAILABLE, SHIPPING_UNAVAILABLE)

    /** Refusals of pay at pickup alone: a card still works. */
    val PICKUP_ONLY = setOf(GUEST_REFUSED, VERIFICATION_REQUIRED, PICKUP_RESTRICTED, CAP_EXCEEDED, LIMIT_REACHED)
}

/** A line of the bag that can't be had as asked. */
data class SoldOutLine(
    val itemId: String,
    val name: String?,
    /** How many are left; null when the server doesn't say. */
    val available: Int?,
    /** "Orders for Country loaf closed Fri, Jan 1, 12:00 PM.": it isn't sold out, its batch is over. */
    val closed: String? = null,
    /** Where one size is short and not the whole item: each short one, and how many there are of it. */
    val sizes: Map<String, Int?> = emptyMap(),
)

/** What stands against this line; null where it isn't short. Where one size of an item is short, only its lines are. */
fun List<SoldOutLine>.forLine(line: BagLine): SoldOutLine? {
    val gone = firstOrNull { it.itemId == line.itemId } ?: return null
    if (gone.sizes.isEmpty()) return gone
    // A line's choice is the option's id, or "group:option" where two groups share one.
    val size = line.optionIds.map { it.substringAfterLast(':') }.firstOrNull { it in gone.sizes } ?: return null
    return gone.copy(available = gone.sizes[size])
}

/** Where all of it is batches that are over, what became of them; null when something really sold out. */
fun closedWords(lines: List<SoldOutLine>): String? =
    lines.mapNotNull { it.closed }.takeIf { it.isNotEmpty() && it.size == lines.size }?.joinToString(" ")

/** The server's question before a refund whose request is gone: "Maya took this back. Refund anyway?" */
data class RefundQuestion(
    val title: String,
    val line: String?,
    val yes: String,
    val no: String,
)

/** Why the server refused: its code, the words to show, the field it is about, and what came with it. */
data class CommerceProblem(
    val code: String?,
    val message: String,
    val field: String? = null,
    val soldOut: List<SoldOutLine> = emptyList(),
    /** `details.order_id` of an order a reused request already made. */
    val orderId: String? = null,
    /** `details.current_status` of an order that moved on meanwhile. */
    val currentStatus: String? = null,
    /** `details.retry_after_seconds`: asking before then can't pass. */
    val retryAfterSeconds: Int? = null,
    /** Asking again later may answer otherwise (no connection, the server's own trouble). */
    val mayPassLater: Boolean = false,
    /** With [CommerceCode.ASK_GONE]. */
    val confirm: RefundQuestion? = null,
    /** "Ben refunded $2.00 a moment ago.": who was faster, with a refund that came on top of one they hadn't seen. */
    val refundedSince: String? = null,
    /** `details.choose_again`: the line of the bag whose options aren't what they were. */
    val chooseAgain: ChooseAgain? = null,
    /** `details.reason`: why a bag can't be brought. */
    val reason: String? = null,
    /** With [CommerceCode.POS_PLACES_SET]. */
    val placesSet: PlacesSet? = null,
)

/** How many of a register's items are set to other places than [place], where they would all move to. */
data class PlacesSet(
    val count: Int,
    val place: String,
)

/** A line of the bag, as it was sent. */
data class ChooseAgain(
    val itemId: String,
    val optionIds: Set<String>,
    /** `details.option_sold_out`: the one of them that is sold out, by name, where that is why. */
    val soldOut: String? = null,
) {
    fun isFor(line: BagLine): Boolean = line.itemId == itemId && line.optionIds.toSet() == optionIds
}

/** [this] read as a Wave D refusal; [fallback] when the server sent no words a person can read. */
fun NetworkError.commerceProblem(fallback: String): CommerceProblem {
    val body =
        when (this) {
            is NetworkError.Forbidden -> body
            is NetworkError.ClientError -> body
            is NetworkError.Server -> body
            else -> null
        }
    val json = body?.let { runCatching { JSONObject(it) }.getOrNull() }
    val code = json?.text("code") ?: CommerceCode.NOT_FOUND.takeIf { this == NetworkError.NotFound }
    val details = json?.optJSONObject("details")
    val said = json?.text("error")?.takeUnless { NetworkError.ClientError.isMachineCode(it) }
    val spoken =
        when (this) {
            is NetworkError.ClientError, is NetworkError.Forbidden -> said ?: message
            // A 503 names what is missing; any other failure of the server's own has only the plain words.
            is NetworkError.Server -> said.takeIf { code != null } ?: message
            else -> message
        }.ifBlank { fallback }
    return CommerceProblem(
        code = code,
        message = closedWords(soldOutLines(details)) ?: code?.let { commerceWords(it, details.asMap(), spoken) } ?: spoken,
        field = json?.text("field"),
        soldOut = soldOutLines(details),
        orderId = details?.text("order_id"),
        currentStatus = details?.text("current_status"),
        retryAfterSeconds = details?.optInt("retry_after_seconds")?.takeIf { it > 0 },
        mayPassLater = this is NetworkError.Transport || this is NetworkError.Server || this == NetworkError.RetriesExhausted,
        confirm = json?.optJSONObject("confirm")?.let(::refundQuestion),
        refundedSince = json?.optJSONObject("refunded_since")?.text("line"),
        chooseAgain = details?.let(::chooseAgainOf),
        reason = details?.text("reason"),
        placesSet = details?.takeIf { code == CommerceCode.POS_PLACES_SET }?.let(::placesSetOf),
    )
}

private fun placesSetOf(details: JSONObject): PlacesSet? {
    val count = details.optInt("count").takeIf { it > 0 } ?: return null
    return PlacesSet(count, details.text("place") ?: return null)
}

private fun chooseAgainOf(details: JSONObject): ChooseAgain? {
    val json = details.optJSONObject("choose_again") ?: return null
    val item = json.text("catalog_item_id") ?: return null
    val options = json.optJSONArray("modifier_option_ids")
    return ChooseAgain(
        itemId = item,
        optionIds = (0 until (options?.length() ?: 0)).mapNotNull { options?.optString(it) }.toSet(),
        soldOut = details.text("option_sold_out"),
    )
}

private fun refundQuestion(json: JSONObject): RefundQuestion? {
    val title = json.text("title") ?: return null
    return RefundQuestion(title, json.text("line"), json.text("yes") ?: "Refund anyway", json.text("no") ?: "Don't refund")
}

/**
 * The words for a refusal, from a failed request or from a preview's warning: the registry's own where it gives them, else
 * the server's sentence ([said]).
 */
@Suppress("CyclomaticComplexMethod")
fun commerceWords(
    code: String,
    details: Map<String, Any?>?,
    said: String,
): String =
    when (code) {
        CommerceCode.OWN_BUSINESS -> "You can't place an order with your own business."
        CommerceCode.BLOCKED -> "You can't order from this business right now."
        CommerceCode.UNPUBLISHED_BUSINESS -> "This business isn't open on Pantopus right now."
        CommerceCode.GUEST_REFUSED -> "Sign in to pay at pickup, or pay by card."
        CommerceCode.VERIFICATION_REQUIRED -> "To pay at pickup, verify your home in Pantopus first. You can also pay by card."
        CommerceCode.PICKUP_RESTRICTED -> "Online card payment is required for this order."
        CommerceCode.CAP_EXCEEDED ->
            "Pay at pickup is up to ${capWords(details?.get("cap_text") as? String) ?: "the store's limit"}. Pay by card or trim your bag."
        CommerceCode.LIMIT_REACHED -> "You already have 2 pickup orders to pay for. Pay by card for this one."
        CommerceCode.OUT_OF_STOCK -> "Something in your bag just sold out."
        CommerceCode.PRICE_CHANGED -> "A price changed. Check the new total, then place your order."
        CommerceCode.STORE_PAUSED -> {
            val back = clockWords(details?.get("resume_at") as? String)
            if (back != null) "Not taking orders right now — back at $back." else "Not taking orders right now."
        }
        CommerceCode.NOT_FOUND -> "We couldn't find this order."
        CommerceCode.AI_QUOTA -> {
            val again = dayWords(details?.get("resets_at") as? String)
            "You've used today's automatic reads. " +
                (again?.let { "More on $it. " } ?: "") + "A CSV file, a trade pack or your POS still works now."
        }
        else -> said
    }

private fun JSONObject.text(key: String): String? = (opt(key) as? String)?.trim()?.takeIf { it.isNotEmpty() }

private fun JSONObject?.asMap(): Map<String, Any?>? {
    val json = this ?: return null
    return json.keys().asSequence().map { it.toString() }.associateWith { json.opt(it) }
}

private fun soldOutLines(details: JSONObject?): List<SoldOutLine> {
    val items = details?.optJSONArray("items") ?: return emptyList()
    return (0 until items.length()).mapNotNull { index ->
        val item = items.optJSONObject(index) ?: return@mapNotNull null
        val id = item.text("catalog_item_id") ?: return@mapNotNull null
        val available = if (item.isNull("available")) null else item.optInt("available")
        SoldOutLine(id, item.text("name"), available, item.text("closed"), sizesOf(item, available))
    }
}

/** `option_id` and `options` of a short entry: the sizes that are short. */
private fun sizesOf(
    item: JSONObject,
    available: Int?,
): Map<String, Int?> {
    val first = item.text("option_id") ?: return emptyMap()
    val each = item.optJSONArray("options") ?: return mapOf(first to available)
    return (0 until each.length())
        .mapNotNull { each.optJSONObject(it) }
        .mapNotNull { one -> one.text("option_id")?.let { it to (if (one.isNull("available")) null else one.optInt("available")) } }
        .toMap()
}

/** The same lines from a preview's warning, whose details Moshi has already read. */
fun soldOutLines(details: Map<String, Any?>?): List<SoldOutLine> =
    (details?.get("items") as? List<*>).orEmpty().mapNotNull { row ->
        val item = row as? Map<*, *> ?: return@mapNotNull null
        val id = item["catalog_item_id"] as? String ?: return@mapNotNull null
        val available = (item["available"] as? Number)?.toInt()
        SoldOutLine(id, item["name"] as? String, available, item["closed"] as? String, sizesOf(item, available))
    }

private fun sizesOf(
    item: Map<*, *>,
    available: Int?,
): Map<String, Int?> {
    val first = item["option_id"] as? String ?: return emptyMap()
    val each = item["options"] as? List<*> ?: return mapOf(first to available)
    return each
        .filterIsInstance<Map<*, *>>()
        .mapNotNull { one -> (one["option_id"] as? String)?.let { it to (one["available"] as? Number)?.toInt() } }
        .toMap()
}

/** "$50.00" reads "$50". */
fun capWords(text: String?): String? = text?.trim()?.removeSuffix(".00")?.takeIf { it.isNotEmpty() }

private val clock = DateTimeFormatter.ofPattern("h:mm a", Locale.US)
private val day = DateTimeFormatter.ofPattern("EEEE", Locale.US)
private val dayAndClock = DateTimeFormatter.ofPattern("EEE h:mm a", Locale.US)

/** A time off the wire, written with `Z` or with its offset; null when it isn't one. */
fun commerceInstant(iso: String?): Instant? = iso?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() }

/**
 * An instant as this phone's clock reads it ("2:30 PM"), with its day when it isn't today. [timezone]: the store's own
 * (`America/Los_Angeles`), for a time drawn beside one the server wrote on the store's clock.
 */
fun clockWords(
    iso: String?,
    timezone: String? = null,
): String? {
    val zone = timezone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()
    val at = commerceInstant(iso)?.atZone(zone) ?: return null
    return at.format(if (at.toLocalDate() == LocalDate.now(zone)) clock else dayAndClock)
}

private fun dayWords(iso: String?): String? = commerceInstant(iso)?.atZone(ZoneId.systemDefault())?.format(day)
