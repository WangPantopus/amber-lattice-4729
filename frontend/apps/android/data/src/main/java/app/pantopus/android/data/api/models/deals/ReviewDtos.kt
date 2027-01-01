@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * What every answer about a deal has beside it (docs/product/deal-agent/18-badge-contract.md and 19-short-sheet-contract.md): one
 * word for where it stands, what a card shows first, and what fills the short sheet of an instruction.
 */

/** Where a deal stands for whoever reads it: "Card held · $230". The server's alone; no app works one out of a status. */
@JsonClass(generateAdapter = true)
data class DealBadgeDto(
    val key: String = "",
    val label: String = "",
    /** `gray`, `blue`, `amber` or `green`. */
    val tone: String = "gray",
    /** Only where money went back: "Your $85 was given back." */
    val line: String? = null,
)

/** Where a value could come from that the person hasn't typed. It is no term until it stands in the field and is sent. */
@JsonClass(generateAdapter = true)
data class SuggestedDto(
    val value: Any? = null,
    /** `said`, `preference` or `typical`. */
    val from: String = "",
    /** "Typical here" */
    val label: String? = null,
    val line: String? = null,
) {
    val cents: Int? get() = (value as? Number)?.toInt()

    override fun toString(): String = "Suggested($from)"
}

/** What a result, a bid or an offer shows first (drawing 80), the same everywhere. Null: nothing is drawn in its place. */
@JsonClass(generateAdapter = true)
data class DealCardDto(
    /** "$230", what whoever pays gives in all; "Free". */
    val price: String = "",
    /** "delivered", "pickup" or "total". */
    @Json(name = "price_note") val priceNote: String? = null,
    /** "$45 below asking": only what is on record. */
    val difference: String? = null,
    @Json(name = "photo_url") val photoUrl: String? = null,
    /** What to draw where there is no photo. */
    val thing: DealThingDto? = null,
    /** "Saturday, 10–11 AM" */
    @Json(name = "when") val whenLine: String? = null,
    /** "Electric, confirmed by the seller" */
    @Json(name = "complete_line") val completeLine: String? = null,
    /** Only on the one that is recommended. */
    val why: String? = null,
) {
    override fun toString(): String = "DealCard"
}

@JsonClass(generateAdapter = true)
data class DealThingDto(
    val kind: String? = null,
    val category: String? = null,
)

/** What an amount leaves its seller: "You receive $344.25 after the card fee". No app works a fee out. */
@JsonClass(generateAdapter = true)
data class DealSumDto(
    @Json(name = "amount_cents") val amountCents: Int? = null,
    val line: String = "",
) {
    override fun toString(): String = "DealSum"
}

/** `POST /api/listings/you-receive`, while they type. In a body: an address can end up in a log. */
@JsonClass(generateAdapter = true)
data class YouReceiveBody(
    val cents: List<Int>,
) {
    override fun toString(): String = "YouReceiveBody"
}

@JsonClass(generateAdapter = true)
data class YouReceiveResponse(
    val sums: List<DealSumDto?> = emptyList(),
) {
    override fun toString(): String = "YouReceive"
}

/** What Pantopus is doing, in what is really on record (drawing 84): "12 listings checked · 3 matches". Null: nothing is said. */
@JsonClass(generateAdapter = true)
data class DealProgressDto(
    /** "Finding your standing desk" */
    val headline: String = "",
    val facts: List<DealFactDto> = emptyList(),
    /** When it was looked at last; for its own page, not for the row. */
    @Json(name = "as_of") val asOf: String? = null,
) {
    /** The facts in their order; none is counted, added up or shortened here. */
    val line: String get() = facts.joinToString(" · ") { it.text }

    override fun toString(): String = "DealProgress"
}

@JsonClass(generateAdapter = true)
data class DealFactDto(
    val key: String = "",
    val text: String = "",
) {
    override fun toString(): String = "DealFact($key)"
}
