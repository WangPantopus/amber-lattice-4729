@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

import app.pantopus.android.data.api.models.gigs.GigStopFeeDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * An item that is kept for its buyer, and how it changes hands with their card held
 * (docs/product/deal-agent/09-commitment-contract.md, sections 5 and 5.1). Every sentence, button and time is the server's.
 */

/** `GET /api/listings/{id}/offers`, as this page reads it: a seller's offers, or the buyer's own. */
@JsonClass(generateAdapter = true)
data class KeptOffersResponse(
    val offers: List<KeptOfferDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class KeptOfferDto(
    val id: String,
    @Json(name = "buyer_id") val buyerId: String? = null,
    @Json(name = "seller_id") val sellerId: String? = null,
    val status: String? = null,
    val amount: Double? = null,
    @Json(name = "updated_at") val updatedAt: String? = null,
    val badge: DealBadgeDto? = null,
    val view: KeptViewDto? = null,
    /** The buyer's own: where their payment stands. */
    val checkout: KeptCheckoutDto? = null,
    /** With `deal_reserve`; absent without it. */
    val reservation: KeptReservationDto? = null,
    /** The buyer's own, where Pantopus held their card by itself; it stays when there is no [reservation] any more. */
    val receipt: HoldReceiptLinkDto? = null,
    val buyer: KeptPersonDto? = null,
    val seller: KeptPersonDto? = null,
) {
    val cents: Int get() = view?.totalCents ?: Math.round((amount ?: 0.0) * CENTS).toInt()

    companion object {
        const val ACCEPTED = "accepted"
        const val COMPLETED = "completed"
        private const val CENTS = 100
    }
}

@JsonClass(generateAdapter = true)
data class KeptPersonDto(
    val displayName: String? = null,
    val handle: String? = null,
) {
    val first: String? get() = displayName?.trim()?.split(' ')?.firstOrNull()?.takeIf { it.isNotBlank() }
}

@JsonClass(generateAdapter = true)
data class KeptViewDto(
    /** "$230 delivered Saturday" */
    val title: String? = null,
    @Json(name = "total_cents") val totalCents: Int? = null,
    val rows: List<LabeledValueDto> = emptyList(),
    val terms: KeptTermsDto? = null,
    /** The seller's alone: what the card fee takes and what they receive, in the server's sums. */
    val money: KeptMoneyDto? = null,
    /** The seller corrected something since: the buyer looks at it first. */
    val outdated: KeptOutdatedDto? = null,
)

@JsonClass(generateAdapter = true)
data class KeptMoneyDto(
    val rows: List<LabeledValueDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class KeptTermsDto(
    val window: KeptWindowDto? = null,
)

@JsonClass(generateAdapter = true)
data class KeptWindowDto(
    val start: String? = null,
    val end: String? = null,
    val zone: String? = null,
)

@JsonClass(generateAdapter = true)
data class KeptOutdatedDto(
    val line: String = "",
)

/** `state`: ready, retry, pending, processing, authorized, paid … as `buyerCheckoutSummary` says it. */
@JsonClass(generateAdapter = true)
data class KeptCheckoutDto(
    val state: String = "unavailable",
    @Json(name = "can_continue") val canContinue: Boolean = false,
    @Json(name = "payment_status") val paymentStatus: String? = null,
    val confirm: KeptConfirmDto? = null,
) {
    companion object {
        /** The bank is being asked, by this buyer's card form or by Pantopus itself. */
        const val PROCESSING = "processing"
    }
}

/** The buyer's own yes: the only thing that charges the card, beside their code. */
@JsonClass(generateAdapter = true)
data class KeptConfirmDto(
    @Json(name = "total_cents") val totalCents: Int,
    @Json(name = "terms_key") val termsKey: String? = null,
    val title: String = "",
    val body: String = "",
    val yes: String,
    @Json(name = "opens_at") val opensAt: String? = null,
    val enabled: Boolean = true,
    /** What the buyer looks at first. The button waits until each is ticked; the ticks aren't sent. */
    val checks: List<KeyedLabelDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class KeyedLabelDto(
    val key: String,
    val label: String,
)

/** Kept for a buyer: until when, and what happens then. After it ended only [now] is left. */
@JsonClass(generateAdapter = true)
data class KeptReservationDto(
    /** reserved, held or checking. */
    val state: String? = null,
    val until: String? = null,
    val title: String? = null,
    val lead: String? = null,
    val line: String? = null,
    @Json(name = "what_happens") val whatHappens: TitledLineDto? = null,
    /** The one step that is missing (83A). Null with a card held, or with nothing to pay. */
    val pay: KeptPayDto? = null,
    val cancel: KeptLabelDto? = null,
    /** Read before the hold, where no hour was agreed. */
    @Json(name = "before_hold") val beforeHold: String? = null,
    /** Pantopus waits for the buyer's hours: where they change them, right under [beforeHold]. */
    @Json(name = "change_hours") val changeHours: HoldChangeDto? = null,
    @Json(name = "others_see") val othersSee: TitledLineDto? = null,
    /** With a card held, and for two days after it ended. */
    val now: HandoverNowDto? = null,
) {
    companion object {
        /** Nothing is held, and nobody is asked about it. */
        const val RESERVED = "reserved"
    }
}

@JsonClass(generateAdapter = true)
data class KeptPayDto(
    val title: String = "",
    val line: String = "",
    val button: String,
    val note: String = "",
    val other: KeptOtherDto? = null,
)

/** "Other ways to pay", which says what is missing then. */
@JsonClass(generateAdapter = true)
data class KeptOtherDto(
    val label: String,
    val line: String = "",
)

@JsonClass(generateAdapter = true)
data class KeptLabelDto(
    val label: String,
)

/** The page while a card is held, and what became of it. A button that isn't there isn't drawn. */
@JsonClass(generateAdapter = true)
data class HandoverNowDto(
    /** held, asked, problem, checking, hold_ended, paid or canceled. */
    val state: String,
    val title: String,
    val line: String = "",
    /** The seller's, in bold, all the time. */
    val warning: String? = null,
    val note: String? = null,
    /** Over the button of whoever goes home while nobody knows. */
    @Json(name = "way_out") val wayOut: String? = null,
    val cancel: HandoverCancelDto? = null,
    val code: HandoverCodeWayDto? = null,
    val problem: HandoverProblemDto? = null,
    @Json(name = "dont_have") val dontHave: HandoverAskDto? = null,
    @Json(name = "still_have") val stillHave: HandoverAskDto? = null,
    @Json(name = "handed_over") val handedOver: HandoverAskDto? = null,
    /** Another time, before the agreed one begins. Null: nothing about it is drawn. */
    val time: HandoverTimeDto? = null,
) {
    /**
     * What a step is about: when this is another one, the page has moved on. "We’re looking at it" can stand there before the
     * buyer says what is wrong, or the seller that they have it, and "Checking payment" before one of them says who has it. Both
     * keep their names then: only what was said already tells the two pages apart.
     */
    val mark: String
        get() {
            val said = listOf(problem == null, handedOver?.done == true, dontHave == null, stillHave == null)
            return "$state:$said:$title:${time?.open?.id}"
        }

    companion object {
        const val HELD = "held"
        const val ASKED = "asked"
        const val PROBLEM = "problem"
        const val CHECKING = "checking"
        const val HOLD_ENDED = "hold_ended"
        const val PAID = "paid"
        const val CANCELED = "canceled"
    }
}

/** A new time both agree on (contract 11.1). Until the other one says yes, the old one stands. */
@JsonClass(generateAdapter = true)
data class HandoverTimeDto(
    /** While this one can suggest one; null beside one that waits. */
    val suggest: SuggestTimeDto? = null,
    /** The only one that waits for an answer. */
    val open: SuggestedTimeDto? = null,
    /** Why nothing can be suggested any more. */
    val note: String? = null,
)

@JsonClass(generateAdapter = true)
data class SuggestTimeDto(
    val label: String,
    val title: String,
    /** What stands meanwhile, and by when a new one has to be over. */
    val line: String = "",
    /** The form takes any hour from here … */
    val from: String? = null,
    /** … to here, and offers nothing later. */
    val until: String? = null,
    /** The seller's own hours, the nearest first. */
    val choices: List<ItemHoursDto> = emptyList(),
    val send: String,
)

@JsonClass(generateAdapter = true)
data class SuggestedTimeDto(
    val id: String,
    val mine: Boolean = false,
    val title: String,
    /** "Sunday · 2–3 PM" */
    @Json(name = "when") val hours: String = "",
    val line: String = "",
    @Json(name = "starts_at") val startsAt: String,
    @Json(name = "ends_at") val endsAt: String,
    @Json(name = "expires_at") val expiresAt: String? = null,
    val yes: String? = null,
    val no: String? = null,
    @Json(name = "take_back") val takeBack: String? = null,
)

/** A button that asks first; without a [title] it doesn't. */
@JsonClass(generateAdapter = true)
data class HandoverAskDto(
    val label: String,
    val title: String? = null,
    val body: String? = null,
    val yes: String? = null,
    val no: String? = null,
    val enabled: Boolean = true,
    val done: Boolean = false,
    val why: String? = null,
)

@JsonClass(generateAdapter = true)
data class HandoverCancelDto(
    val label: String,
    @Json(name = "free_until") val freeUntil: String? = null,
    /** The seller is asked first whether they still have it: [line] says what follows each answer. */
    @Json(name = "asks_seller") val asksSeller: Boolean = false,
    val line: String = "",
    /** Null while none is asked. The other one reads the chosen one. */
    val reasons: List<KeyedLabelDto>? = null,
    /** Told to nobody but Pantopus. */
    @Json(name = "private_reasons") val privateReasons: PrivateReasonsDto? = null,
    @Json(name = "late_line") val lateLine: String? = null,
)

@JsonClass(generateAdapter = true)
data class PrivateReasonsDto(
    /** "Only Pantopus sees this." */
    val line: String = "",
    val choices: List<PrivateReasonDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class PrivateReasonDto(
    val key: String? = null,
    val label: String,
    val safety: SafetyDto? = null,
    /** What this reason means for the late fee of a task; null where there is none, or while its switch is off. */
    val fee: GigStopFeeDto? = null,
)

/** "In danger? Call 911.", with the ways to block and report that exist. */
@JsonClass(generateAdapter = true)
data class SafetyDto(
    val line: String = "",
    val block: String? = null,
    val report: String? = null,
)

/** The buyer's has [fetch], [showFrom] and [warning]; the seller's [triesLeft]. */
@JsonClass(generateAdapter = true)
data class HandoverCodeWayDto(
    val label: String,
    val enabled: Boolean = false,
    val why: String? = null,
    val fetch: Boolean = false,
    @Json(name = "show_from") val showFrom: String? = null,
    val warning: String? = null,
    @Json(name = "tries_left") val triesLeft: Int? = null,
)

@JsonClass(generateAdapter = true)
data class HandoverProblemDto(
    val label: String,
    val enabled: Boolean = true,
    val why: String? = null,
    val title: String = "",
    /** In bold over the choices, at the door. */
    val warning: String? = null,
    val choices: List<KeyedLabelDto> = emptyList(),
    @Json(name = "has_it") val hasIt: HasItDto? = null,
    val line: String = "",
)

@JsonClass(generateAdapter = true)
data class HasItDto(
    val question: String = "",
    val yes: String = "",
    val no: String = "",
    @Json(name = "yes_line") val yesLine: String? = null,
    @Json(name = "no_line") val noLine: String? = null,
)

/**
 * The buyer's six digits for a door without a connection. Kept only encrypted (HandoverCodeStore.kt): never in a log or in a
 * picture of the app switcher.
 */
@JsonClass(generateAdapter = true)
data class HandoverCodeDto(
    val code: String,
    @Json(name = "show_from") val showFrom: String? = null,
    val warning: String = "",
) {
    override fun toString(): String = "HandoverCodeDto(hidden)"
}

@JsonClass(generateAdapter = true)
data class LetGoBody(
    val reason: String? = null,
)

/** [what]: `suggest` with its hour; `yes`, `no` or `take_back` with the [id] of the one that waits. */
@JsonClass(generateAdapter = true)
data class HandoverTimeBody(
    val what: String,
    val id: String? = null,
    @Json(name = "starts_at") val startsAt: String? = null,
    @Json(name = "ends_at") val endsAt: String? = null,
)

@JsonClass(generateAdapter = true)
data class ProblemBody(
    val what: String,
    @Json(name = "has_it") val hasIt: Boolean,
)

/** What the page showed: the total and the terms this code is for. */
@JsonClass(generateAdapter = true)
data class SeenTotalBody(
    @Json(name = "total_cents") val totalCents: Int,
    @Json(name = "terms_key") val termsKey: String? = null,
)

@JsonClass(generateAdapter = true)
data class TypedCodeBody(
    val code: String,
) {
    override fun toString(): String = "TypedCodeBody(hidden)"
}
