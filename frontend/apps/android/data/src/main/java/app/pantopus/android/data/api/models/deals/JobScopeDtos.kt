@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * What a job must include and what a bid says about it (docs/product/deal-agent/02-pilot-contract.md, sections 3 to 5).
 * Only behind the switch `gig_scope`. New money fields are whole cents; every sentence and every "$85" is the server's.
 */

/** `GET /api/gigs/requirements?category=…&text=…`: the category's list, with the rows the task's words name already picked. */
@JsonClass(generateAdapter = true)
data class RequirementsResponse(
    val category: String? = null,
    val max: Int = 6,
    val items: List<RequirementOfferDto> = emptyList(),
    val extras: List<ExtraOfferDto> = emptyList(),
    /** "Tick haul-away when you post the next one?" (`deal_learning`). */
    val suggestion: SuggestionDto? = null,
)

/** One thing a job of this kind can include. */
@JsonClass(generateAdapter = true)
data class RequirementOfferDto(
    val key: String,
    val label: String = "",
    /** `supply` (someone brings it), `work` or `fee` (a cost that is part of the price). */
    val kind: String = "work",
    /** The row when the poster has it themself; only on a `supply`. */
    @Json(name = "poster_label") val posterLabel: String? = null,
    val picked: Boolean = false,
    /** One or two words for a list, "Haul-away". */
    val short: String? = null,
    /** The job itself: left out of a list while there is more to say. */
    val core: Boolean = false,
    /** "The poster sees “No haul-away”.", under Excluded. */
    @Json(name = "excluded_line") val excludedLine: String? = null,
    /** A remembered preference ticked it (10-learning-contract.md, section 6). */
    @Json(name = "from_memory") val fromMemory: RowFromMemoryDto? = null,
)

/** "Ticked from what you let me remember.", and which preference that is. */
@JsonClass(generateAdapter = true)
data class RowFromMemoryDto(
    @Json(name = "memory_id") val memoryId: String,
    val line: String = "",
) {
    override fun toString(): String = "RowFromMemory"
}

/** `POST /api/gigs/requirements`: the task's words stay out of the address, and so out of its logs. */
@JsonClass(generateAdapter = true)
data class RequirementsBody(
    val category: String,
    val text: String? = null,
)

/** Something a helper can offer on top, as a part of their total. */
@JsonClass(generateAdapter = true)
data class ExtraOfferDto(
    val key: String,
    val label: String = "",
    val unit: String? = null,
    @Json(name = "max_quantity") val maxQuantity: Int = 1,
)

/** A requirement as it is saved with a task: who brings or does it. */
@JsonClass(generateAdapter = true)
data class RequirementPickDto(
    val key: String,
    /** `helper`, or `poster` for a supply they have. */
    val by: String = BY_HELPER,
) {
    companion object {
        const val BY_HELPER = "helper"
        const val BY_POSTER = "poster"
    }
}

/** A requirement as everyone reads it on the task. */
@JsonClass(generateAdapter = true)
data class GigRequirementDto(
    val key: String,
    val by: String = RequirementPickDto.BY_HELPER,
    val label: String = "",
    val kind: String = "work",
) {
    val isForHelper: Boolean get() = by != RequirementPickDto.BY_POSTER
}

/** What a bid includes, against the task's `scope_version` that was on the screen. */
@JsonClass(generateAdapter = true)
data class BidScopeDto(
    val version: Int? = null,
    val answers: List<BidAnswerDto> = emptyList(),
    val extras: List<BidExtraDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class BidAnswerDto(
    val key: String,
    /** `included`, `excluded` or `unsure`; one that was never given is unsure. */
    val answer: String = UNSURE,
) {
    companion object {
        const val INCLUDED = "included"
        const val EXCLUDED = "excluded"
        const val UNSURE = "unsure"
    }
}

@JsonClass(generateAdapter = true)
data class BidExtraDto(
    val key: String,
    val quantity: Int = 1,
    @Json(name = "amount_cents") val amountCents: Int = 0,
)

/** One thing a counter-offer also asks for. */
@JsonClass(generateAdapter = true)
data class CounterIncludeDto(
    val key: String,
    val label: String = "",
)

/** `POST /api/gigs/{id}/bids/{bidId}/counter/accept`: a yes to exactly what was shown. */
@JsonClass(generateAdapter = true)
data class AcceptCounterBody(
    val include: List<String>? = null,
    /** The task as it was shown with the counter; left out where it wasn't. */
    @Json(name = "read_key") val readKey: String? = null,
)

/** With `accept`: the bid as it was on the screen, so one that moved since is never booked. */
@JsonClass(generateAdapter = true)
data class AcceptBidBody(
    val expected: ExpectedBidDto? = null,
)

@JsonClass(generateAdapter = true)
data class ExpectedBidDto(
    @Json(name = "amount_cents") val amountCents: Int,
    @Json(name = "updated_at") val updatedAt: String? = null,
)

/** `POST /api/gigs/{id}/bid-preview`: what the helper would take home. Nothing is stored and nobody is told. */
@JsonClass(generateAdapter = true)
data class BidPreviewBody(
    @Json(name = "bid_amount") val bidAmount: Double,
    @Json(name = "starts_at") val startsAt: String? = null,
    @Json(name = "ends_at") val endsAt: String? = null,
    val scope: BidScopeDto? = null,
    /** Left out the first time: the server starts from the helper's own numbers. */
    val trip: BidTripDto? = null,
) {
    override fun toString(): String = "BidPreviewBody"
}

/** The helper's own estimate of the way there and back. Private: only ever in this request and its answer. */
@JsonClass(generateAdapter = true)
data class BidTripDto(
    val minutes: Int = 0,
    val miles: Double = 0.0,
    @Json(name = "cents_per_mile") val centsPerMile: Int = 0,
    @Json(name = "other_minutes") val otherMinutes: Int = 0,
) {
    override fun toString(): String = "BidTrip"
}

@JsonClass(generateAdapter = true)
data class BidPreviewResponse(
    val title: String = "",
    val work: List<LabeledValueDto> = emptyList(),
    val money: List<LabeledValueDto> = emptyList(),
    /** Null when nobody said how long it takes. */
    val rate: BidRateDto? = null,
    val note: String? = null,
    val trip: BidTripDto = BidTripDto(),
    /** The smallest bid that reaches their minimum, under a rate that is too low. */
    @Json(name = "least_cents") val leastCents: Int? = null,
    val warnings: List<BidWarningDto> = emptyList(),
    val button: String = "",
) {
    /** What they take home is theirs alone: nothing of it is ever written as text. */
    override fun toString(): String = "BidPreview"
}

/** "Task price" · "$85.00". */
@JsonClass(generateAdapter = true)
data class LabeledValueDto(
    val label: String = "",
    val value: String = "",
    val strong: Boolean = false,
    /** Right under it: "You receive $344.25 after the card fee". */
    val note: String? = null,
) {
    override fun toString(): String = "LabeledValue"
}

@JsonClass(generateAdapter = true)
data class BidRateDto(
    val title: String = "",
    val line: String? = null,
    /** `info`, or `warn` under their own minimum. */
    val tone: String = "info",
) {
    override fun toString(): String = "BidRate"
}

@JsonClass(generateAdapter = true)
data class BidWarningDto(
    val kind: String = "",
    val line: String = "",
) {
    override fun toString(): String = "BidWarning"
}
