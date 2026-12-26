@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

import app.pantopus.android.data.api.models.ai.AICareControlDto
import app.pantopus.android.data.api.models.ai.AICareRunDto
import app.pantopus.android.data.api.models.common.RawJson
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import java.time.OffsetDateTime

/*
 * "Find it for me" and "Sell with Pantopus" (docs/product/deal-agent/07-items-contract.md, sections 7 and 8), behind
 * `deal_agent` beside `deal_items`. A limit, a least price, the order of offers and why one is good are their owner's alone:
 * only ever in a request of theirs and its answer, and nothing of them is written as text.
 */

/** Something a buyer needs: an answer, at least a number, or at most a size. */
@JsonClass(generateAdapter = true)
data class ItemMustDto(
    val key: String,
    val value: String? = null,
    val min: Int? = null,
    /** By side: `w`, `d`, `h`. */
    val max: Map<String, Double>? = null,
) {
    override fun toString(): String = "ItemMust"
}

/** The terms of either goal as they are read back; what goes out is written by the form itself, `null` included. */
@JsonClass(generateAdapter = true)
data class ItemGoalTermsDto(
    val level: String? = null,
    /** The clock its times are on: the buyer's home's, or where the item is. */
    val zone: String? = null,
    val by: String? = null,
    val until: String? = null,
    @Json(name = "target_cents") val targetCents: Int? = null,
    @Json(name = "last_cents") val lastCents: Int? = null,
    // A buyer's.
    @Json(name = "saved_search_id") val savedSearchId: String? = null,
    @Json(name = "watch_id") val watchId: String? = null,
    val query: String? = null,
    val category: String? = null,
    val kind: String? = null,
    val must: List<ItemMustDto> = emptyList(),
    val condition: String? = null,
    /** `delivery`, `pickup` or `either`. */
    val handoff: String? = null,
    @Json(name = "radius_miles") val radiusMiles: Int? = null,
    @Json(name = "limit_cents") val limitCents: Int? = null,
    /** `best_value`, `soonest` or `lowest_cost`. */
    val priority: String? = null,
    val ask: Boolean? = null,
    /** "Worth to you": only what comes first, never an offer. */
    @Json(name = "worth_delivery_cents") val worthDeliveryCents: Int? = null,
    @Json(name = "worth_today_cents") val worthTodayCents: Int? = null,
    @Json(name = "same_day_cents") val sameDayCents: Int? = null,
    @Json(name = "can_load") val canLoad: Boolean? = null,
    @Json(name = "per_day") val perDay: Int? = null,
    /** What goes first when two cost the same: `delivery`, `pickup`, or none (10-learning-contract.md, section 6). */
    val prefer: String? = null,
    /** The clock and the caps of a search that repeats. Only in answers: it goes out beside the terms. */
    val repeat: Map<String, Any?>? = null,
    /** Which fields a remembered preference filled in. */
    val learned: List<Map<String, Any?>>? = null,
    // A seller's.
    @Json(name = "ask_cents") val askCents: Int? = null,
    @Json(name = "min_net_cents") val minNetCents: Int? = null,
    val loading: String? = null,
    /** `fast`, `balanced` or `top`. */
    val strategy: String? = null,
    val auto: AutoYesDto? = null,
) {
    override fun toString(): String = "ItemGoalTerms"
}

/** One automatic yes, from this price for the item. */
@JsonClass(generateAdapter = true)
data class AutoYesDto(
    @Json(name = "from_cents") val fromCents: Int,
) {
    override fun toString(): String = "AutoYes"
}

/** `POST /api/ai/deals/preview` for a goal about an item. */
@JsonClass(generateAdapter = true)
data class ItemPreviewBody(
    val role: String,
    /** The listing, or the listing as its form has it; none for a search. */
    val subject: RawJson? = null,
    val terms: RawJson,
    @Json(name = "rule_id") val ruleId: String? = null,
    val revision: Int? = null,
    @Json(name = "device_time_zone") val deviceTimeZone: String,
    /** "Repeat this", as it stands. */
    val repeat: RawJson? = null,
    /** "Our home's" or "Just mine", only once somebody tapped one; left out, a search stays as it is. */
    @Json(name = "share_home") val shareHome: Boolean? = null,
    /** The names of the terms that a card of the assistant's filled in from what they said. */
    val said: List<String>? = null,
) {
    override fun toString(): String = "ItemPreviewBody($role)"
}

@JsonClass(generateAdapter = true)
data class ItemPreviewResponse(
    @Json(name = "card_id") override val cardId: String? = null,
    @Json(name = "expires_at") val expiresAt: String? = null,
    /** The one there is already. */
    @Json(name = "rule_id") val ruleId: String? = null,
    val revision: Int? = null,
    val title: String = "",
    val terms: ItemGoalTermsDto = ItemGoalTermsDto(),
    override val summary: List<LabeledValueDto> = emptyList(),
    override val allowed: List<String> = emptyList(),
    override val never: List<String> = emptyList(),
    @Json(name = "others_see") override val othersSee: String? = null,
    @Json(name = "ends_line") val endsLine: String? = null,
    override val problems: List<DealProblemDto> = emptyList(),
    val levels: List<DealLevelDto> = emptyList(),
    /** A seller's. */
    val strategies: List<DealLevelDto> = emptyList(),
    /** What the minimum after fees means for the price, paid by card. */
    @Json(name = "gross_cents") val grossCents: Int? = null,
    /** By the name of a term; null for one the sheet has to ask. */
    val suggested: Map<String, SuggestedDto?> = emptyMap(),
    /** A seller's: what each amount leaves them, by `ask`, `target`, `last`, `from` and `least`. */
    val sums: Map<String, DealSumDto?> = emptyMap(),
    /** What is in the closed row "Adjust negotiation preferences". */
    @Json(name = "adjust_line") val adjustLine: String? = null,
    /** "What you get": a summary, never the permission. */
    val get: List<String> = emptyList(),
    @Json(name = "private_line") val privateLine: String? = null,
    @Json(name = "linked_line") val linkedLine: String? = null,
    /** What a remembered preference filled in or decides, by its field. */
    val uses: List<UsedPreferenceDto> = emptyList(),
    val suggestion: SuggestionDto? = null,
    /** Null: nothing about a home is shown. */
    val household: HouseholdDto? = null,
) : ReadPermission {
    /** Its card can still be turned on, with a minute to spare. */
    val isFresh: Boolean
        get() = runCatching { OffsetDateTime.parse(expiresAt) }.getOrNull()?.isAfter(OffsetDateTime.now().plusMinutes(1)) == true

    override fun toString(): String = "ItemPreviewAnswer"
}

/** One that fits, or would if its listing said more ([fit] `ask`). */
@JsonClass(generateAdapter = true)
data class ItemMatchDto(
    /** Null for a private match: [ref] says what it is. */
    @Json(name = "listing_id") val listingId: String? = null,
    val ref: ThingRefDto? = null,
    /** "Private match"; null for a public listing. */
    @Json(name = "audience_line") val audienceLine: String? = null,
    /** "From a verified neighbor": who it is isn't said anywhere. */
    @Json(name = "owner_line") val ownerLine: String? = null,
    val title: String = "",
    val fit: String = "",
    /** "$230 delivered Saturday" */
    val headline: String? = null,
    val card: DealCardDto? = null,
    @Json(name = "total_cents") val totalCents: Int? = null,
    val condition: String? = null,
    @Json(name = "when_line") val whenLine: String? = null,
    @Json(name = "place_line") val placeLine: String? = null,
    /** "Electric, confirmed by the seller" */
    val has: List<ItemChangeDto> = emptyList(),
    val missing: List<MatchMissingDto> = emptyList(),
    /** Typed words the listing doesn't have: said quietly, they leave nothing out. */
    @Json(name = "words_missing") val wordsMissing: List<String> = emptyList(),
    val asked: Boolean = false,
    val why: String? = null,
    val terms: ItemTermsDto? = null,
    /** A private match's: its offer is made on its own page. */
    val offer: PrivateStartDto? = null,
) {
    val thing: ThingRefDto? get() = ref ?: listingId?.let(ThingRefDto::listing)

    override fun toString(): String = "ItemMatch"
}

@JsonClass(generateAdapter = true)
data class MatchMissingDto(
    val key: String,
    val question: String = "",
)

/** The one Pantopus would look at first (03B): the seller's own price, or terms from a discussion. */
@JsonClass(generateAdapter = true)
data class ItemProposalDto(
    /** `match`, `suggested` or `settled`. */
    val kind: String = "",
    val badge: DealBadgeDto? = null,
    /** Null for a private match. */
    @Json(name = "listing_id") val listingId: String? = null,
    val ref: ThingRefDto? = null,
    @Json(name = "audience_line") val audienceLine: String? = null,
    val card: DealCardDto? = null,
    val title: String = "",
    val name: String = "",
    @Json(name = "needs_title") val needsTitle: String = "",
    @Json(name = "needs_line") val needsLine: String? = null,
    val rows: List<LabeledValueDto> = emptyList(),
    @Json(name = "why_title") val whyTitle: String = "",
    val why: String? = null,
    val note: String? = null,
    val button: String = "",
    val terms: ItemTermsDto? = null,
    val offer: PrivateStartDto? = null,
    val talk: ItemTalkRefDto? = null,
) {
    val thing: ThingRefDto? get() = ref ?: listingId?.let(ThingRefDto::listing)

    override fun toString(): String = "ItemProposal"
}

@JsonClass(generateAdapter = true)
data class ItemTalkRefDto(
    val id: String,
)

/** A buyer's own offer, on the page of their search. */
@JsonClass(generateAdapter = true)
data class GoalOfferDto(
    val id: String,
    @Json(name = "listing_id") val listingId: String? = null,
    val ref: ThingRefDto? = null,
    @Json(name = "audience_line") val audienceLine: String? = null,
    val title: String = "",
    val status: String = "",
    val badge: DealBadgeDto? = null,
    val line: String = "",
    /** "Pay by Sat at 11 AM to book the pickup." */
    val note: String? = null,
) {
    val thing: ThingRefDto? get() = ref ?: listingId?.let(ThingRefDto::listing)

    override fun toString(): String = "GoalOffer($id)"
}

/** Only what kind of goal it is: the page for it reads the rest. */
@JsonClass(generateAdapter = true)
data class GoalRoleDto(
    val id: String,
    val role: String = "",
    /** It starts again by itself, and has a page of its own whoever it is for. */
    val repeats: Boolean = false,
) {
    val isAboutItem: Boolean get() = role == ItemGoalDto.BUYER || role == ItemGoalDto.SELLER
}

/** `GET /api/ai/deals/{id}` for a goal about an item: the same address as a task's or a search for work. */
@JsonClass(generateAdapter = true)
data class ItemGoalDto(
    val id: String,
    val role: String,
    val state: String = "",
    val revision: Int = 1,
    val title: String = "",
    @Json(name = "status_line") val statusLine: String? = null,
    val progress: DealProgressDto? = null,
    val line: String? = null,
    val rows: List<LabeledValueDto> = emptyList(),
    val promise: String? = null,
    val summary: List<LabeledValueDto> = emptyList(),
    val terms: ItemGoalTermsDto = ItemGoalTermsDto(),
    val controls: List<AICareControlDto> = emptyList(),
    val history: List<AICareRunDto> = emptyList(),
    /** The discussions it speaks in, or about the item it sells. */
    val talks: List<ItemTalkItemDto> = emptyList(),
    val none: DealNoneDto? = null,
    val evidence: OfferEvidenceDto? = null,
    // A buyer's.
    val proposal: ItemProposalDto? = null,
    val matches: List<ItemMatchDto> = emptyList(),
    val ask: List<ItemMatchDto> = emptyList(),
    @Json(name = "matches_line") val matchesLine: String? = null,
    @Json(name = "matches_note") val matchesNote: String? = null,
    /** Under the list: that private matches are in it, or what is missing for them. */
    @Json(name = "private_line") val privateLine: String? = null,
    val household: HouseholdDto? = null,
    val offers: List<GoalOfferDto> = emptyList(),
    /** What Pantopus may reserve and hold by itself; null where that isn't there for them. */
    val permission: HoldPermissionDto? = null,
    /** `handle` while such a permission stands; the search itself is saved as one of the two others. */
    @Json(name = "chosen_level") val chosenLevel: String? = null,
    /** Something that repeats started this one. */
    val repeat: StartedByRepeatDto? = null,
    // A seller's.
    @Json(name = "listing_id") val listingId: String? = null,
    val ref: ThingRefDto? = null,
    @Json(name = "count_line") val countLine: String? = null,
    val recommendation: OfferPickDto? = null,
    @Json(name = "no_pick") val noPick: String? = null,
    val best: InboxOfferDto? = null,
) {
    val isBuyer: Boolean get() = role == BUYER
    val isOver: Boolean get() = state == DealPageResponse.OVER

    /** What a seller's is about; null for a search. */
    val sold: ThingRefDto? get() = ref ?: listingId?.let(ThingRefDto::listing)

    override fun toString(): String = "ItemGoal($role, $state)"

    companion object {
        const val BUYER = "buyer"
        const val SELLER = "seller"
    }
}
