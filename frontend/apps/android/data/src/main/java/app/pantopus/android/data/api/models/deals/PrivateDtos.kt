@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

import app.pantopus.android.data.api.models.dispatch.DispatchWindowDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * A private match beside a public listing (docs/product/deal-agent/08-private-matches-contract.md). It stays where it is today,
 * under `pantopus://dispatch/{id}`: these are the fields that let one list, one inbox and one goal hold both. Who offers it, who
 * offered on it and where it is are in none of them.
 */

/** What a row is about. Its identity: two things that look alike are two things. */
@JsonClass(generateAdapter = true)
data class ThingRefDto(
    /** [LISTING] or [PRIVATE]. */
    val type: String = LISTING,
    val id: String = "",
) {
    val isPrivate: Boolean get() = type == PRIVATE

    /** For a list's keys and for what was asked already. */
    val key: String get() = "$type:$id"

    companion object {
        const val LISTING = "listing"
        const val PRIVATE = "private"

        fun listing(id: String): ThingRefDto = ThingRefDto(LISTING, id)
    }
}

/** What the offer form on a private match's own page starts with: the owner's price, and one of the owner's times. */
@JsonClass(generateAdapter = true)
data class PrivateStartDto(
    @Json(name = "amount_cents") val amountCents: Int = 0,
    val window: DispatchWindowDto? = null,
) {
    override fun toString(): String = "PrivateStart"
}

/** `GET /api/listings/selling`: everything this person sells or gives away, what waits for an answer first. Never sorted here. */
@JsonClass(generateAdapter = true)
data class SellingDto(
    /** "Five offers on three things" */
    @Json(name = "count_line") val countLine: String? = null,
    val empty: OfferEmptyDto? = null,
    val items: List<SellingItemDto> = emptyList(),
) {
    override fun toString(): String = "Selling"
}

@JsonClass(generateAdapter = true)
data class SellingItemDto(
    val ref: ThingRefDto,
    /** "Public listing" or "Private match": here it stands on every one. */
    @Json(name = "audience_line") val audienceLine: String? = null,
    val badge: DealBadgeDto? = null,
    val title: String = "",
    val photo: String? = null,
    /** "You ask $80" */
    @Json(name = "asking_line") val askingLine: String? = null,
    @Json(name = "status_line") val statusLine: String? = null,
    val offers: List<InboxOfferDto> = emptyList(),
    val recommendation: OfferPickDto? = null,
    @Json(name = "no_pick") val noPick: String? = null,
) {
    override fun toString(): String = "SellingItem"
}
