@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * What Pantopus brought somebody, and what a card of the assistant's was filled with
 * (docs/product/deal-agent/19-short-sheet-contract.md, sections 3 and 4).
 */

/** `GET /api/ai/deals/recap`: worked out when it is opened, for this person alone. Nothing of it is kept. */
@JsonClass(generateAdapter = true)
data class DealRecapResponse(
    /** `week` or `month`. */
    val period: String = "",
    /** The first day of it. */
    val of: String? = null,
    /** Null: nothing was completed then. */
    val recap: DealRecapDto? = null,
) {
    override fun toString(): String = "DealRecap($period)"
}

@JsonClass(generateAdapter = true)
data class DealRecapDto(
    /** "Your December with Pantopus" */
    val title: String = "",
    /** "Only you see this." */
    val note: String? = null,
    val facts: List<DealFactDto> = emptyList(),
    val happened: List<RecapItemDto> = emptyList(),
) {
    override fun toString(): String = "Recap"
}

/** One thing that is over and stands. */
@JsonClass(generateAdapter = true)
data class RecapItemDto(
    val at: String? = null,
    /** `bought`, `sold`, `arranged` or `worked`. */
    val kind: String = "",
    val badge: DealBadgeDto? = null,
    /** "Standing desk · $230" */
    val title: String = "",
    /** "Asked $275 with delivery, agreed on $230": only where both are on record. */
    val line: String? = null,
    val link: String? = null,
) {
    override fun toString(): String = "RecapItem($kind)"
}

/** The one quiet row of it in Taken care of, in the month after. */
@JsonClass(generateAdapter = true)
data class RecapRowDto(
    /** "Your December" */
    val title: String = "",
    val link: String? = null,
)

/** `GET /api/ai/deals/cards/:id` for a task or for work: what the card had, for the sheet it opens. 410 once it was used or is over. */
@JsonClass(generateAdapter = true)
data class BehindTaskCardDto(
    val role: String = "",
    val subject: CardSubjectDto? = null,
    val terms: DealTermsDto = DealTermsDto(),
    /** The names of the terms that were said in words, never the words. */
    val said: List<String> = emptyList(),
) {
    override fun toString(): String = "BehindTaskCard($role)"
}

/** The same for an item that is looked for, or sold. */
@JsonClass(generateAdapter = true)
data class BehindItemCardDto(
    val role: String = "",
    val subject: CardSubjectDto? = null,
    val terms: ItemGoalTermsDto = ItemGoalTermsDto(),
    val said: List<String> = emptyList(),
) {
    override fun toString(): String = "BehindItemCard($role)"
}

@JsonClass(generateAdapter = true)
data class CardSubjectDto(
    /** `gig` or `listing`. */
    val type: String = "",
    val id: String = "",
)

/** The task a card stands for that isn't posted yet: what the composer starts with. It is posted by its own button there. */
@JsonClass(generateAdapter = true)
data class AskedTaskDto(
    val title: String? = null,
    val description: String? = null,
    val category: String? = null,
    val requirements: List<RequirementPickDto> = emptyList(),
    @Json(name = "estimated_duration") val hours: Double? = null,
    @Json(name = "scheduled_start") val start: String? = null,
    @Json(name = "time_window_end") val end: String? = null,
) {
    override fun toString(): String = "AskedTask"
}
