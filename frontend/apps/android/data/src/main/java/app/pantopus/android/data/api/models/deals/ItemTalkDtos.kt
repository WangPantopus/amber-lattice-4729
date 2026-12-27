@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

import app.pantopus.android.data.api.models.common.RawJson
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * Offers for discussion about an item (docs/product/deal-agent/07-items-contract.md, section 9), behind `deal_negotiation`. What
 * an offer comes to for its reader and why Pantopus did something are only ever that person's: nothing of them is written as text.
 */

/** What the sheet for an offer starts with, and what can be chosen in it. */
@JsonClass(generateAdapter = true)
data class ItemTalkFormDto(
    override val ways: List<ItemWayDto> = emptyList(),
    override val loading: ItemLoadingDto? = null,
    @Json(name = "time_zone") override val timeZone: String? = null,
    override val terms: ItemTermsDto,
) : ItemChoices {
    override fun toString(): String = "ItemTalkForm"
}

@JsonClass(generateAdapter = true)
data class ItemTalkOfferDto(
    /** "$385 with pickup today" */
    @Json(name = "price_line") val priceLine: String = "",
    @Json(name = "time_line") val timeLine: String? = null,
    val rows: List<LabeledValueDto> = emptyList(),
    /** What is different from the offer before, in plain words. */
    val changes: List<String> = emptyList(),
) {
    override fun toString(): String = "ItemTalkOffer"
}

@JsonClass(generateAdapter = true)
data class ItemTalkStepDto(
    val revision: Int,
    val kind: String = "",
    val mine: Boolean = false,
    /** Who made it: always shown. */
    val by: String = "",
    /** Pantopus wrote it for someone. */
    val automatic: Boolean = false,
    @Json(name = "when_line") val whenLine: String? = null,
    val title: String = "",
    val offer: ItemTalkOfferDto? = null,
) {
    override fun toString(): String = "ItemTalkStep($kind, $revision)"
}

@JsonClass(generateAdapter = true)
data class ItemTalkMoneyDto(
    val rows: List<LabeledValueDto> = emptyList(),
    val line: String? = null,
    /** `info`, or `warn`. */
    val tone: String = "info",
    val warnings: List<OfferWarningDto> = emptyList(),
) {
    override fun toString(): String = "ItemTalkMoney"
}

/** Settled terms as the buyer's offer: [review] is read first, [body] goes out as it is. */
@JsonClass(generateAdapter = true)
data class ItemTalkSendDto(
    val path: String,
    val body: RawJson,
    val review: ItemTalkReviewDto? = null,
) {
    override fun toString(): String = "ItemTalkSend"
}

@JsonClass(generateAdapter = true)
data class ItemTalkReviewDto(
    val note: String? = null,
)

/** `GET /api/listings/{id}/talks/{t}`, and the answer to every step. */
@JsonClass(generateAdapter = true)
data class ItemTalkDto(
    val id: String,
    @Json(name = "listing_id") val listingId: String,
    val badge: DealBadgeDto? = null,
    val title: String = "",
    /** `buyer` or `seller`. */
    val you: String = "",
    val with: ComparedPersonDto = ComparedPersonDto(),
    val state: String = "",
    val revision: Int = 0,
    val status: TalkStatusDto = TalkStatusDto(),
    @Json(name = "answer_by") val answerBy: String? = null,
    val steps: List<ItemTalkStepDto> = emptyList(),
    /** The step a yes is about. */
    @Json(name = "on_table") val onTable: Int = 0,
    val turns: TalkTurnsDto = TalkTurnsDto(),
    val note: String? = null,
    val money: ItemTalkMoneyDto? = null,
    val form: ItemTalkFormDto? = null,
    val send: ItemTalkSendDto? = null,
    val agent: TalkAgentDto? = null,
    val controls: List<TalkControlDto> = emptyList(),
    @Json(name = "time_zone") val timeZone: String? = null,
) {
    val isSeller: Boolean get() = you == "seller"
    val isLive: Boolean get() = state in TalkDto.LIVE

    /** The offer a yes would be about, whole; null when this build couldn't read it. */
    val table: ItemTalkStepDto? get() = steps.firstOrNull { it.revision == onTable && it.offer != null }

    override fun toString(): String = "ItemTalk($id, $state, $revision)"
}

/** A discussion in a list: "$370 on the table", "Your answer. Open until Wed at 4 PM." */
@JsonClass(generateAdapter = true)
data class ItemTalkItemDto(
    val id: String,
    @Json(name = "listing_id") val listingId: String,
    val title: String? = null,
    val with: ComparedPersonDto = ComparedPersonDto(),
    val state: String = "",
    val badge: DealBadgeDto? = null,
    val line: String = "",
    @Json(name = "status_line") val statusLine: String? = null,
) {
    val isLive: Boolean get() = state in TalkDto.LIVE

    override fun toString(): String = "ItemTalkItem($id, $state)"
}

/** `GET /api/listings/{id}/talks`: a buyer's own one, or that one can begin. */
@JsonClass(generateAdapter = true)
data class ItemTalkListDto(
    val talks: List<ItemTalkItemDto> = emptyList(),
    val start: ItemTalkStartDto? = null,
)

/** "Suggest terms first" */
@JsonClass(generateAdapter = true)
data class ItemTalkStartDto(
    val label: String = "",
    val line: String? = null,
    val form: ItemTalkFormDto,
)

/** On a waiting offer: "Suggest a change" */
@JsonClass(generateAdapter = true)
data class ItemTalkProposeDto(
    val label: String = "",
    val form: ItemTalkFormDto,
)

@JsonClass(generateAdapter = true)
data class ItemTalkPreviewBody(
    @Json(name = "talk_id") val talkId: String? = null,
    @Json(name = "offer_id") val offerId: String? = null,
    val terms: ItemTermsDto,
)

/** What an offer for discussion says and comes to. Stores nothing, tells nobody. */
@JsonClass(generateAdapter = true)
data class ItemTalkPreviewDto(
    val title: String = "",
    val offer: ItemTalkOfferDto = ItemTalkOfferDto(),
    val money: ItemTalkMoneyDto? = null,
    val note: String? = null,
    @Json(name = "turns_line") val turnsLine: String? = null,
    val button: String = "",
) {
    override fun toString(): String = "ItemTalkPreview"
}

/** Begins one, or is the next offer in it: the same id twice is one step. */
@JsonClass(generateAdapter = true)
data class ItemTalkStepBody(
    @Json(name = "request_id") val requestId: String,
    val revision: Int? = null,
    @Json(name = "offer_id") val offerId: String? = null,
    val terms: ItemTermsDto? = null,
)

/** What a refusal of a step brings along: the newest page, or the discussion these two have already. */
@JsonClass(generateAdapter = true)
data class ItemTalkRefusalDto(
    val talk: ItemTalkDto? = null,
    @Json(name = "talk_id") val talkId: String? = null,
)
