@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * Compare bids (docs/product/deal-agent/02-pilot-contract.md, sections 6 and 7), for the person who posted the task. The
 * bids stay in the server's order, and the reason for a recommendation is the poster's alone.
 */

/** `GET /api/gigs/{id}/compare` */
@JsonClass(generateAdapter = true)
data class CompareBidsResponse(
    @Json(name = "gig_id") val gigId: String,
    val title: String = "",
    @Json(name = "count_line") val countLine: String? = null,
    @Json(name = "subject_line") val subjectLine: String? = null,
    @Json(name = "as_of") val asOf: String? = null,
    val bids: List<ComparedBidDto> = emptyList(),
    val recommendation: RecommendationDto? = null,
    /** Bids, but none to recommend: why. */
    @Json(name = "no_pick") val noPick: String? = null,
    @Json(name = "review_line") val reviewLine: String? = null,
    /** The moment [reviewLine] names: the page is read again when it has passed. */
    @Json(name = "review_by") val reviewBy: String? = null,
    @Json(name = "profiles_label") val profilesLabel: String? = null,
    /** Pantopus reserved one helper, for a poster who lets it: it stands above the list, and nothing is recommended meanwhile. */
    val reservation: ReservationDto? = null,
    /** One that is over: somebody who missed the notice still reads it here. */
    @Json(name = "ended_reservation") val endedReservation: EndedReservationDto? = null,
    /** Pantopus booked somebody by itself; it stands in the place of [booked]. */
    @Json(name = "automatic_booking") val automaticBooking: AutomaticBookingDto? = null,
    /** What a permission that stands is waiting for. */
    @Json(name = "before_booking") val beforeBooking: BeforeBookingDto? = null,
    /** Somebody is booked: it stands where the recommendation stood. */
    val booked: BookedBidDto? = null,
    /** Nobody has bid yet. */
    val empty: CompareEmptyDto? = null,
    /** The poster's own instructions for this task, or null: none yet. */
    val deal: DealRefDto? = null,
    /** People who suggested terms and have no bid yet, under the bids. */
    val talks: List<TalkItemDto> = emptyList(),
)

/** "I reserved Alex until 2:30 PM" (drawing 81A). Nothing is held on a card, and nobody is booked. */
@JsonClass(generateAdapter = true)
data class ReservationDto(
    @Json(name = "bid_id") val bidId: String,
    /** `reserved`, or `paying` while the payment step is open. */
    val state: String? = null,
    /** When it is over by itself. */
    val until: String? = null,
    val badge: DealBadgeDto? = null,
    val title: String = "",
    val lead: String? = null,
    val line: String? = null,
    val rows: List<LabeledValueDto> = emptyList(),
    @Json(name = "what_happens") val whatHappens: TitledLineDto? = null,
    val pay: CounterButtonDto? = null,
    /** Null while the payment is under way. */
    val cancel: CounterButtonDto? = null,
    @Json(name = "others_see") val othersSee: TitledLineDto? = null,
)

/**
 * `GET /api/gigs/{id}/bids/{bidId}/reservation` (56B): what was reserved, when, and what became of the money, also once it is
 * over. The poster's alone. A bid that never was reserved has none (404).
 */
@JsonClass(generateAdapter = true)
data class ReservationReceiptResponse(
    val receipt: ReservationReceiptDto? = null,
)

@JsonClass(generateAdapter = true)
data class ReservationReceiptDto(
    @Json(name = "bid_id") val bidId: String? = null,
    val badge: DealBadgeDto? = null,
    /** `reserved`, `paying`, `booked` or `ended`. */
    val state: String? = null,
    val rows: List<LabeledValueDto> = emptyList(),
) {
    /** The bank held nothing: only then may the page say so. */
    val isUnpaid: Boolean get() = rows.any { it.value == "Nothing" }

    companion object {
        const val BOOKED = "booked"
        const val ENDED = "ended"
    }
}

@JsonClass(generateAdapter = true)
data class TitledLineDto(
    val title: String = "",
    val line: String? = null,
)

/** "Your time for Alex ran out", "You’re free again": that a reservation is over, in the server's words, for either side. */
@JsonClass(generateAdapter = true)
data class EndedReservationDto(
    val title: String = "",
    val line: String? = null,
)

/** What a reserved helper reads (81B): never that they are booked. */
@JsonClass(generateAdapter = true)
data class HelperReservedDto(
    val title: String = "",
    val line: String? = null,
    /** "When" and "You’d receive". */
    val rows: List<LabeledValueDto> = emptyList(),
)

/** "You booked Jamie · Sat, Jan 2 · 9–10 AM, $80" */
@JsonClass(generateAdapter = true)
data class BookedBidDto(
    @Json(name = "bid_id") val bidId: String? = null,
    val badge: DealBadgeDto? = null,
    val title: String = "",
    val line: String? = null,
    val link: String? = null,
    val button: String = "",
)

@JsonClass(generateAdapter = true)
data class DealRefDto(
    val id: String,
    /** `on`, `paused` or `over`. */
    val state: String? = null,
    val revision: Int? = null,
)

@JsonClass(generateAdapter = true)
data class CompareEmptyDto(
    val title: String = "",
    val line: String? = null,
)

/** "Why I'd pick Jamie" */
@JsonClass(generateAdapter = true)
data class RecommendationDto(
    @Json(name = "bid_id") val bidId: String,
    val title: String = "",
    val line: String? = null,
) {
    override fun toString(): String = "Recommendation"
}

@JsonClass(generateAdapter = true)
data class ComparedBidDto(
    val id: String,
    @Json(name = "user_id") val userId: String? = null,
    /** `pending`, `countered` or `pending_payment`. */
    val status: String? = null,
    val badge: DealBadgeDto? = null,
    val card: DealCardDto? = null,
    @Json(name = "updated_at") val updatedAt: String? = null,
    @Json(name = "amount_cents") val amountCents: Int = 0,
    val person: ComparedPersonDto = ComparedPersonDto(),
    /** "Pantopus, for Alex": it was written for them. */
    @Json(name = "by_line") val byLine: String? = null,
    @Json(name = "total_line") val totalLine: String = "",
    @Json(name = "total_short") val totalShort: String = "",
    @Json(name = "scope_line") val scopeLine: String? = null,
    @Json(name = "scope_short") val scopeShort: String? = null,
    /** `complete`, `partial`, `unknown` or `none`. */
    @Json(name = "scope_state") val scopeState: String? = null,
    val rows: List<ComparedRowDto> = emptyList(),
    @Json(name = "time_line") val timeLine: String? = null,
    val extras: List<LabeledValueDto> = emptyList(),
    @Json(name = "fee_line") val feeLine: LabeledValueDto? = null,
    /** The helper's own words, never a fact. */
    val message: String? = null,
    val review: ReviewButtonDto = ReviewButtonDto(),
    /** "Ask for a change"; null on a set price, or while one waits. */
    val counter: CounterButtonDto? = null,
    /** "Take back $80", while a change that was asked for has no answer. */
    @Json(name = "take_back") val takeBack: CounterButtonDto? = null,
    /** "Alex said no to $80.", once a change was answered. */
    @Json(name = "counter_line") val counterLine: String? = null,
    /** "Suggest a change", as an offer for discussion: in place of [counter] when it is there. */
    val propose: TalkProposeDto? = null,
    /** The discussion there is about this bid. */
    val talk: BidTalkDto? = null,
) {
    val isComplete: Boolean get() = scopeState == "complete"

    /** "Fees included", from "$85 total · Fees included": the card's own price has only the first half. */
    val feesLine: String? get() = totalLine.substringAfter(" · ", "").ifBlank { null }

    /** Its payment was begun and not finished: "Finish $85 booking". */
    val isBegun: Boolean get() = status == "pending_payment"

    val expected: ExpectedBidDto get() = ExpectedBidDto(amountCents, updatedAt)
}

@JsonClass(generateAdapter = true)
data class ComparedPersonDto(
    val name: String = "",
    val handle: String? = null,
    @Json(name = "photo_url") val photoUrl: String? = null,
    val initials: String = "",
    @Json(name = "rating_line") val ratingLine: String? = null,
    @Json(name = "rating_short") val ratingShort: String? = null,
    val badges: List<String> = emptyList(),
) {
    val firstName: String get() = name.substringBefore(' ')
}

@JsonClass(generateAdapter = true)
data class ComparedRowDto(
    val key: String = "",
    /** `yes`, `no` or `unknown`. */
    val mark: String = "unknown",
    val text: String = "",
)

/** "Review $85 booking"; gray with [why] under it while it can't be taken. */
@JsonClass(generateAdapter = true)
data class ReviewButtonDto(
    val label: String = "",
    val enabled: Boolean = false,
    val why: String? = null,
)

@JsonClass(generateAdapter = true)
data class CounterButtonDto(
    val label: String = "",
)

/** `GET /api/gigs/{id}/bids/{bidId}/counter-draft`: a change to read, edit and send. */
@JsonClass(generateAdapter = true)
data class CounterDraftResponse(
    val title: String = "",
    @Json(name = "bid_line") val bidLine: String? = null,
    /** Only from a labeled typical price; never from the poster's own limit. */
    @Json(name = "amount_cents") val amountCents: Int? = null,
    @Json(name = "amount_note") val amountNote: String? = null,
    val include: List<CounterIncludeDto> = emptyList(),
    val message: String? = null,
    /** "Send to Alex" */
    val button: String = "",
    val after: String? = null,
    @Json(name = "expires_line") val expiresLine: String? = null,
)
