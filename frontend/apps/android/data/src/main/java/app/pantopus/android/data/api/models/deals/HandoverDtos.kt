@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

import app.pantopus.android.data.api.models.listing_offers.ListingOfferDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * A thing that is kept for a buyer, and handing it over (docs/product/deal-agent/09-commitment-contract.md, section 5), behind
 * `deal_reserve`. Every sentence is the server's. "Paid", and that a card isn't charged, are only said once it says so.
 */

/** What both read while an accepted offer keeps the thing. Null: there is nothing of it. */
@JsonClass(generateAdapter = true)
data class HeldItemDto(
    /** `reserved`, `held` or `checking`. */
    val state: String = "",
    val title: String = "",
    val lead: String? = null,
    val line: String? = null,
    @Json(name = "what_happens") val whatHappens: TitledLineDto? = null,
    /** The one step that is missing: the hold on the buyer's card. */
    val pay: HeldPayDto? = null,
    /** "Release reservation" */
    val cancel: HeldWayDto? = null,
    /** Read before the hold, where no hour was agreed. */
    @Json(name = "before_hold") val beforeHold: String? = null,
    @Json(name = "others_see") val othersSee: TitledLineDto? = null,
    /** While a card is held for it, and for two days after. */
    val now: HandoverDto? = null,
) {
    override fun toString(): String = "HeldItem($state)"
}

@JsonClass(generateAdapter = true)
data class HeldPayDto(
    val title: String = "",
    val line: String? = null,
    val button: String = "",
    val note: String? = null,
    val other: HeldWayDto? = null,
)

@JsonClass(generateAdapter = true)
data class HeldWayDto(
    val label: String = "",
    val line: String? = null,
)

/** Where a handover stands for whoever reads it. A step that is null isn't drawn; one that isn't [HandoverStepDto.enabled] says why. */
@JsonClass(generateAdapter = true)
data class HandoverDto(
    /** `held`, `asked`, `problem`, `checking`, `hold_ended`, `paid` or `canceled`. */
    val state: String = "",
    val title: String = "",
    val line: String? = null,
    /** For the seller, in bold, all the time: "Don’t hand it over until this page says Paid." */
    val warning: String? = null,
    val note: String? = null,
    /** Over the way out while a payment is checked. */
    @Json(name = "way_out") val wayOut: String? = null,
    val cancel: HandoverCancelDto? = null,
    val problem: HandoverProblemDto? = null,
    val code: HandoverCodeDto? = null,
    @Json(name = "still_have") val stillHave: HandoverStepDto? = null,
    @Json(name = "handed_over") val handedOver: HandoverStepDto? = null,
    @Json(name = "dont_have") val dontHave: HandoverStepDto? = null,
) {
    val isChecking: Boolean get() = state == CHECKING

    override fun toString(): String = "Handover($state)"

    companion object {
        const val HELD = "held"
        const val CHECKING = "checking"
        const val PAID = "paid"
        const val CANCELED = "canceled"
    }
}

@JsonClass(generateAdapter = true)
data class HandoverStepDto(
    val label: String = "",
    val enabled: Boolean = true,
    val why: String? = null,
    /** It was said already. */
    val done: Boolean = false,
    // The question before it; without one it is done at once.
    val title: String? = null,
    val body: String? = null,
    val yes: String? = null,
    val no: String? = null,
)

@JsonClass(generateAdapter = true)
data class HandoverCancelDto(
    val label: String = "",
    /** The other one is asked first: [line] says all of what can follow, and is read before the tap. */
    @Json(name = "asks_seller") val asksSeller: Boolean = false,
    val line: String? = null,
    /** Null: no reason is needed. */
    val reasons: List<HandoverReasonDto>? = null,
    /** These are told to nobody but Pantopus. */
    @Json(name = "private_reasons") val privateReasons: PrivateReasonsDto? = null,
) {
    override fun toString(): String = "HandoverCancel"
}

@JsonClass(generateAdapter = true)
data class HandoverReasonDto(
    /** Null for one that is sent as no reason at all. */
    val key: String? = null,
    val label: String = "",
    val safety: SafetyDto? = null,
) {
    /** What somebody says about why is in no log. */
    override fun toString(): String = "HandoverReason"
}

@JsonClass(generateAdapter = true)
data class SafetyDto(
    /** "In danger? Call 911." */
    val line: String = "",
    val block: String = "",
    val report: String = "",
)

@JsonClass(generateAdapter = true)
data class PrivateReasonsDto(
    /** "Only Pantopus sees this." */
    val line: String = "",
    val choices: List<HandoverReasonDto> = emptyList(),
)

/** "Something is wrong": what, and whether they have it. */
@JsonClass(generateAdapter = true)
data class HandoverProblemDto(
    val label: String = "",
    val enabled: Boolean = true,
    val why: String? = null,
    val title: String = "",
    /** At the door, over the choices: "If something is wrong at the door, don’t take it." Null after the charge. */
    val warning: String? = null,
    val choices: List<HandoverReasonDto> = emptyList(),
    @Json(name = "has_it") val hasIt: HasItDto? = null,
) {
    override fun toString(): String = "HandoverProblem"
}

@JsonClass(generateAdapter = true)
data class HasItDto(
    val question: String = "",
    val yes: String = "",
    val no: String = "",
    /** What follows from each answer, under the chosen one. */
    @Json(name = "yes_line") val yesLine: String? = null,
    @Json(name = "no_line") val noLine: String? = null,
)

/** For a door without a connection. A buyer's is read ahead and kept hidden; a seller types it. */
@JsonClass(generateAdapter = true)
data class HandoverCodeDto(
    val label: String = "",
    val enabled: Boolean = false,
    val why: String? = null,
    /** The buyer's phone gets it now, for later. */
    val fetch: Boolean = false,
    @Json(name = "show_from") val showFrom: String? = null,
    val warning: String? = null,
    @Json(name = "tries_left") val triesLeft: Int? = null,
) {
    override fun toString(): String = "HandoverCode"
}

@JsonClass(generateAdapter = true)
data class LetGoBody(
    val reason: String? = null,
) {
    override fun toString(): String = "LetGoBody"
}

@JsonClass(generateAdapter = true)
data class ReportProblemBody(
    val what: String,
    @Json(name = "has_it") val hasIt: Boolean,
) {
    override fun toString(): String = "ReportProblemBody"
}

@JsonClass(generateAdapter = true)
data class OpenCodeBody(
    @Json(name = "total_cents") val totalCents: Int,
    @Json(name = "terms_key") val termsKey: String,
)

/** The buyer's code. Whoever reads it to the seller pays them: it is in no log, notice or message. */
@JsonClass(generateAdapter = true)
data class HandoverCodeAnswer(
    val code: String,
    @Json(name = "show_from") val showFrom: String? = null,
    val warning: String? = null,
) {
    override fun toString(): String = "HandoverCodeAnswer"
}

@JsonClass(generateAdapter = true)
data class TypedCodeBody(
    val code: String,
) {
    override fun toString(): String = "TypedCodeBody"
}

/** What a step answers. The page is read again after it, whatever it says. */
@JsonClass(generateAdapter = true)
data class HandoverAnswer(
    val offer: ListingOfferDto? = null,
    /** The seller was asked first. */
    val asked: Boolean = false,
    /** Somebody at Pantopus looks at it now. */
    val problem: Boolean = false,
) {
    override fun toString(): String = "HandoverAnswer"
}
