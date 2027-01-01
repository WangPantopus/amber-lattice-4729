@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * What a seller confirms about an item, and how it changes hands (docs/product/deal-agent/07-items-contract.md, sections 3 and
 * 4). A value is "yes" or "no", a whole number, or a size `{ w, d, h }` in inches.
 */

/** `GET /api/listings/item-facts`: what a seller of this category can confirm. Without [kinds] the part is left out. */
@JsonClass(generateAdapter = true)
data class FactListDto(
    val category: String = "",
    val kinds: List<ItemKindDto> = emptyList(),
    val kind: String? = null,
    val facts: List<FactRowDto> = emptyList(),
    /** Something that has to be loaded: only then who does it is asked. */
    @Json(name = "needs_loading") val needsLoading: Boolean = false,
    /** "From your words. Check each one: only what you confirm is shown as a fact." */
    val note: String? = null,
)

@JsonClass(generateAdapter = true)
data class ItemKindDto(
    val kind: String,
    val label: String,
)

@JsonClass(generateAdapter = true)
data class FactRowDto(
    val key: String,
    /** [YES_NO], [COUNT] or [SIZE]. */
    val type: String,
    val label: String,
    val question: String,
    val choices: List<FactChoiceDto>? = null,
    /** By answer: "Anyone who can see this listing will see that the legs come off." */
    @Json(name = "will_see") val willSee: Map<String, String>? = null,
    val min: Int? = null,
    val max: Int? = null,
    val unit: String? = null,
    /** From the words or the photos. Never a fact, and never shown as chosen. */
    val suggested: Any? = null,
) {
    companion object {
        const val YES_NO = "yes_no"
        const val COUNT = "count"
        const val SIZE = "size"
    }
}

@JsonClass(generateAdapter = true)
data class FactChoiceDto(
    val value: String,
    val label: String,
)

/** The `item` of a listing, only from a server with `deal_items` on: without it the listing looks as it did. */
@JsonClass(generateAdapter = true)
data class ItemBlockDto(
    /** Goes back with whatever is said about the item: another one now means it changed meanwhile. A private match has none. */
    @Json(name = "facts_version") val factsVersion: Int = 0,
    val kind: String? = null,
    @Json(name = "kind_label") val kindLabel: String? = null,
    val facts: List<ItemFactDto> = emptyList(),
    /** "Confirmed by the seller." */
    @Json(name = "facts_note") val factsNote: String? = null,
    val missing: List<MissingFactDto> = emptyList(),
    @Json(name = "can_ask") val canAsk: Boolean = false,
    @Json(name = "can_offer") val canOffer: Boolean = false,
    /** For the owner of a private match with offers on it: what a correction ends. It is read before saving one. */
    @Json(name = "ends_line") val endsLine: String? = null,
    /** Null: the seller hasn't said. */
    val handoff: ItemHandoffDto? = null,
)

@JsonClass(generateAdapter = true)
data class ItemFactDto(
    val key: String,
    val text: String,
    val value: Any? = null,
)

/** What the listing doesn't say. [asked] and [heard] are only this reader's own. */
@JsonClass(generateAdapter = true)
data class MissingFactDto(
    val key: String,
    val label: String,
    val question: String,
    /** [ASKED], [ANSWERED] or [UNSURE], or null. */
    val asked: String? = null,
    /** The answer only this person was given. */
    val heard: String? = null,
) {
    companion object {
        const val ASKED = "asked"
        const val ANSWERED = "answered"
        const val UNSURE = "unsure"
    }
}

/** In the server's words. The exact address is in none of this. */
@JsonClass(generateAdapter = true)
data class ItemHandoffDto(
    val pickup: ItemPickupDto? = null,
    val delivery: ItemDeliveryDto? = null,
    /** `buyer`, `seller` or null: not said. */
    val loading: String? = null,
    @Json(name = "loading_line") val loadingLine: String? = null,
    /** The clock where the item is. */
    val zone: String? = null,
)

@JsonClass(generateAdapter = true)
data class ItemPickupDto(
    val line: String,
    val windows: List<DealWindowDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class ItemDeliveryDto(
    /** "Delivery within 10 miles · $15" */
    val line: String,
    @Json(name = "when") val whenLine: String = "",
    val miles: Int = 0,
    @Json(name = "price_cents") val priceCents: Int = 0,
    val windows: List<DealWindowDto> = emptyList(),
    @Json(name = "reaches_you") val reachesYou: Boolean? = null,
    @Json(name = "reach_line") val reachLine: String? = null,
)
