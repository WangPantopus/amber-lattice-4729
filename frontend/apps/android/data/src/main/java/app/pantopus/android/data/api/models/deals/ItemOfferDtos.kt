@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

import app.pantopus.android.data.api.models.common.RawJson
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * An offer on an item (docs/product/deal-agent/07-items-contract.md, sections 5 and 8). What a seller is left with, the order of
 * the offers and why one is good only ever reach the seller: nothing of these is written as text.
 */

/** Everything an offer can say; the server refuses any other field. A price for the delivery isn't one: it is the seller's. */
@JsonClass(generateAdapter = true)
data class ItemTermsDto(
    @Json(name = "facts_version") val factsVersion: Int,
    /** The item alone, and 0 for something free. */
    @Json(name = "item_cents") val itemCents: Int = 0,
    /** [PICKUP] or [DELIVERY]. */
    val handoff: String = PICKUP,
    @Json(name = "starts_at") val startsAt: String? = null,
    @Json(name = "ends_at") val endsAt: String? = null,
    /** `buyer`, `seller` or null: left open. Only for a pickup. */
    val loading: String? = null,
    @Json(name = "expires_at") val expiresAt: String? = null,
) {
    override fun toString(): String = "ItemTerms"

    companion object {
        const val PICKUP = "pickup"
        const val DELIVERY = "delivery"
    }
}

/** One of the seller's next days: "Today · 4–6 PM". */
@JsonClass(generateAdapter = true)
data class ItemHoursDto(
    @Json(name = "starts_at") val startsAt: String,
    @Json(name = "ends_at") val endsAt: String,
    val label: String,
)

/** Pickup or delivery; one that isn't [enabled] is shown with its [why]. */
@JsonClass(generateAdapter = true)
data class ItemWayDto(
    val handoff: String,
    val label: String,
    @Json(name = "price_cents") val priceCents: Int = 0,
    val hours: List<ItemHoursDto> = emptyList(),
    val enabled: Boolean = true,
    val why: String? = null,
)

@JsonClass(generateAdapter = true)
data class ItemLoadingDto(
    val choices: List<ItemLoadChoiceDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class ItemLoadChoiceDto(
    val value: String? = null,
    val label: String,
)

/** What can be chosen, for an offer that is sent and for one that is only discussed. */
interface ItemChoices {
    val ways: List<ItemWayDto>

    /** Null: nothing about it has to be loaded. */
    val loading: ItemLoadingDto?
    val timeZone: String?
    val terms: ItemTermsDto

    fun way(handoff: String): ItemWayDto? = ways.firstOrNull { it.handoff == handoff }
}

/** `GET /api/listings/{id}/offer-form` */
@JsonClass(generateAdapter = true)
data class OfferFormDto(
    val title: String = "",
    @Json(name = "facts_version") val factsVersion: Int,
    val free: Boolean = false,
    /** "They ask $450." */
    @Json(name = "asking_line") val askingLine: String? = null,
    override val ways: List<ItemWayDto> = emptyList(),
    override val loading: ItemLoadingDto? = null,
    val expires: OfferExpiryDto? = null,
    @Json(name = "time_zone") override val timeZone: String? = null,
    override val terms: ItemTermsDto,
) : ItemChoices {
    override fun toString(): String = "OfferForm"
}

@JsonClass(generateAdapter = true)
data class OfferExpiryDto(
    @Json(name = "most_hours") val mostHours: Int = 48,
    val line: String? = null,
)

@JsonClass(generateAdapter = true)
data class OfferPreviewBody(
    val terms: ItemTermsDto,
)

/** `POST /api/listings/{id}/offer-preview`: 05A, before it is sent. Nothing is stored and nobody is told. */
@JsonClass(generateAdapter = true)
data class OfferReviewDto(
    val title: String = "",
    @Json(name = "total_cents") val totalCents: Int = 0,
    val rows: List<LabeledValueDto> = emptyList(),
    val warnings: List<OfferWarningDto> = emptyList(),
    val note: String? = null,
    val button: String = "",
) {
    override fun toString(): String = "OfferReview"
}

@JsonClass(generateAdapter = true)
data class OfferWarningDto(
    val kind: String = "",
    val title: String? = null,
    val line: String = "",
) {
    override fun toString(): String = "OfferWarning"
}

@JsonClass(generateAdapter = true)
data class SendItemOfferBody(
    val terms: ItemTermsDto,
    val message: String? = null,
)

/** `POST …/offers/{offer}/review`: keeps an offer after a correction, or leaves one that was accepted. */
@JsonClass(generateAdapter = true)
data class ReviewItemOfferBody(
    @Json(name = "facts_version") val factsVersion: Int,
    val keep: Boolean,
)

/** "The legs stay on", "Now: Pickup · Sat · 10–11 AM" */
@JsonClass(generateAdapter = true)
data class ItemChangeDto(
    val key: String = "",
    val line: String = "",
)

/** What a 409 LISTING_CHANGED says beside its sentence. */
@JsonClass(generateAdapter = true)
data class ListingChangedDto(
    val changes: List<ItemChangeDto> = emptyList(),
)

/** The seller corrected something after the offer: only the buyer can say what now. */
@JsonClass(generateAdapter = true)
data class OfferOutdatedDto(
    val line: String = "",
    val changes: List<ItemChangeDto> = emptyList(),
    @Json(name = "facts_version") val factsVersion: Int,
)

@JsonClass(generateAdapter = true)
data class OfferControlDto(
    /** [ACCEPT] or [DECLINE]. */
    val kind: String = "",
    val label: String = "",
    val enabled: Boolean = true,
    val why: String? = null,
    /** Where this answer goes: a private offer's isn't a listing's. */
    val send: ControlSendDto? = null,
) {
    companion object {
        const val ACCEPT = "offer_accept"
        const val DECLINE = "offer_decline"
    }
}

/** Sent as it is: the two kinds of offers are answered by different services (contract 08, section 5). */
@JsonClass(generateAdapter = true)
data class ControlSendDto(
    val method: String = "",
    val path: String = "",
    val body: RawJson? = null,
) {
    override fun toString(): String = "ControlSend"
}

/** What an offer says about itself, for whichever of its two people reads it. */
@JsonClass(generateAdapter = true)
data class OfferTermsSeenDto(
    @Json(name = "delivery_cents") val deliveryCents: Int = 0,
    val window: OfferWindowDto? = null,
) {
    override fun toString(): String = "OfferTermsSeen"
}

@JsonClass(generateAdapter = true)
data class OfferWindowDto(
    val zone: String? = null,
)

/** What a seller is left with: "Buyer offers", "Pantopus fee, if paid by card", "You receive". */
@JsonClass(generateAdapter = true)
data class OfferMoneyDto(
    val rows: List<LabeledValueDto> = emptyList(),
    /** What the seller asked for instead, and what that leaves them. */
    val counter: DealSumDto? = null,
) {
    override fun toString(): String = "OfferMoney"
}

/** Once it is accepted; null for a sale that isn't paid in Pantopus. */
@JsonClass(generateAdapter = true)
data class OfferPaymentDto(
    val state: String = "",
    val confirmed: Boolean = false,
    val line: String = "",
)

/** The buyer of an offer, as a listing names people. */
@JsonClass(generateAdapter = true)
data class OfferBuyerDto(
    val id: String? = null,
    val displayName: String? = null,
    val handle: String? = null,
    val avatarUrl: String? = null,
) {
    val name: String get() = displayName?.takeIf { it.isNotBlank() } ?: "Someone"
    val firstName: String get() = name.substringBefore(' ')
    val initials: String get() = name.trim().split(Regex("\\s+")).take(2).mapNotNull { it.firstOrNull()?.uppercase() }.joinToString("")
}

/** One offer in its seller's inbox. */
@JsonClass(generateAdapter = true)
data class InboxOfferDto(
    val id: String,
    val status: String,
    val badge: DealBadgeDto? = null,
    val card: DealCardDto? = null,
    val buyer: OfferBuyerDto? = null,
    /** `public` or `private`. */
    val audience: String? = null,
    /** "A verified neighbor · about 2 mi": who it is, as far as it is said. Set in an inbox that holds both kinds. */
    @Json(name = "who_line") val whoLine: String? = null,
    val message: String? = null,
    @Json(name = "counter_cents") val counterCents: Int? = null,
    @Json(name = "updated_at") val updatedAt: String? = null,
    /** "$365 · Collected today" */
    val title: String = "",
    @Json(name = "total_cents") val totalCents: Int = 0,
    val terms: OfferTermsSeenDto? = null,
    @Json(name = "terms_key") val termsKey: String? = null,
    val rows: List<LabeledValueDto> = emptyList(),
    val outdated: OfferOutdatedDto? = null,
    val controls: List<OfferControlDto> = emptyList(),
    /** "Buyer handles all loading" */
    val lead: String? = null,
    val line: String? = null,
    val money: OfferMoneyDto? = null,
    val why: String? = null,
    val note: String? = null,
    val payment: OfferPaymentDto? = null,
    /** "Later than you want it gone." */
    @Json(name = "note_line") val noteLine: String? = null,
    /** `you` or `pantopus`, once it is accepted. */
    @Json(name = "accepted_by") val acceptedBy: String? = null,
    @Json(name = "held_line") val heldLine: String? = null,
    /** The discussion there is about it. */
    val talk: ItemTalkItemDto? = null,
    /** The seller's first offer for discussion about it; null where it can't be discussed. */
    val propose: ItemTalkProposeDto? = null,
) {
    val isWaiting: Boolean get() = status == PENDING || status == COUNTERED
    val isTaken: Boolean get() = status == ACCEPTED || status == COMPLETED
    val byPantopus: Boolean get() = acceptedBy == "pantopus"
    val isPrivate: Boolean get() = audience == ThingRefDto.PRIVATE

    override fun toString(): String = "InboxOffer"

    companion object {
        const val PENDING = "pending"
        const val COUNTERED = "countered"
        const val ACCEPTED = "accepted"
        const val COMPLETED = "completed"
    }
}

/** `GET /api/listings/{id}/inbox`: one listing's offers in its seller's own order. Theirs alone, and never sorted here. */
@JsonClass(generateAdapter = true)
data class OfferInboxDto(
    /** Null for a private match: [ref] says what it is. */
    @Json(name = "listing_id") val listingId: String? = null,
    val ref: ThingRefDto? = null,
    @Json(name = "status_line") val statusLine: String? = null,
    val title: String = "",
    val status: String = "",
    /** "Three offers" */
    @Json(name = "count_line") val countLine: String? = null,
    /** "You ask $450" */
    @Json(name = "asking_line") val askingLine: String? = null,
    val offers: List<InboxOfferDto> = emptyList(),
    /** Discussions with people who have no offer. */
    val talks: List<ItemTalkItemDto> = emptyList(),
    val recommendation: OfferPickDto? = null,
    /** "Nothing reaches your $350 minimum after fees yet." */
    @Json(name = "no_pick") val noPick: String? = null,
    val evidence: OfferEvidenceDto? = null,
    val empty: OfferEmptyDto? = null,
    /** What Pantopus does with these offers, once it was asked to. */
    val deal: InboxDealDto? = null,
) {
    override fun toString(): String = "OfferInbox"
}

/** The one Pantopus would accept: nothing is chosen for anyone. */
@JsonClass(generateAdapter = true)
data class OfferPickDto(
    @Json(name = "offer_id") val offerId: String,
    val title: String = "",
    val line: String? = null,
) {
    override fun toString(): String = "OfferPick"
}

@JsonClass(generateAdapter = true)
data class InboxDealDto(
    val id: String,
    /** As [DealPageResponse.state]. */
    val state: String = "",
)

@JsonClass(generateAdapter = true)
data class OfferEvidenceDto(
    val line: String? = null,
)

@JsonClass(generateAdapter = true)
data class OfferEmptyDto(
    val title: String = "",
    val line: String? = null,
)
