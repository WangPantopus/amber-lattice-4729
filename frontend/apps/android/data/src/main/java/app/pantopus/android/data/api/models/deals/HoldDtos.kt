@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

import app.pantopus.android.data.api.models.ai.AICareConfirmDto
import app.pantopus.android.data.api.models.common.RawJson
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import org.json.JSONObject

/*
 * One automatic hold (docs/product/deal-agent/13-spending-rules.md; 09-commitment-contract.md, section 10), behind
 * `deal_auto_hold`. Without it every address answers 404 and no page has a permission. Limits, cards, hours and the words
 * somebody allowed are theirs alone: only ever in a request of theirs and its answer, and nothing of them is written as text.
 */

/** On the page of a buyer's search: what they allowed, or that they can. */
@JsonClass(generateAdapter = true)
data class HoldPermissionDto(
    /** [NONE], [RESERVE] or [HOLD]. */
    val state: String = NONE,
    val title: String = "",
    val line: String? = null,
    @Json(name = "take_back") val takeBack: HoldTakeBackDto? = null,
    /** On the permission's own page: the words they allowed, to be read again. */
    val text: String? = null,
) {
    /** Something is allowed, and can be taken back. */
    val stands: Boolean get() = takeBack != null

    override fun toString(): String = "HoldPermission($state)"

    companion object {
        const val NONE = "none"

        /** It may agree on one, and asks before any hold. */
        const val RESERVE = "reserve"
        const val HOLD = "hold"
    }
}

@JsonClass(generateAdapter = true)
data class HoldTakeBackDto(
    val label: String = "",
    val confirm: AICareConfirmDto? = null,
)

/** `GET /api/ai/deals/:id/hold-permission`: both sheets, 07A and 07B, in the server's words. */
@JsonClass(generateAdapter = true)
data class HoldSheetDto(
    val revision: Int = 1,
    val blocked: HoldBlockedDto? = null,
    /** What stands already, or null. */
    val given: HoldPermissionDto? = null,
    val reserve: ReserveSheetDto = ReserveSheetDto(),
    val hold: CardHoldSheetDto = CardHoldSheetDto(),
) {
    override fun toString(): String = "HoldSheet"
}

/** This search can't have one: what is missing. */
@JsonClass(generateAdapter = true)
data class HoldBlockedDto(
    val code: String = "",
    val line: String = "",
)

@JsonClass(generateAdapter = true)
data class ReserveSheetDto(
    val title: String = "",
    val rows: List<LabeledValueDto> = emptyList(),
    val option: HoldTextDto = HoldTextDto(),
    val note: HoldTextDto? = null,
    val footer: String? = null,
    val next: String = "",
    val ask: String = "",
) {
    override fun toString(): String = "ReserveSheet"
}

@JsonClass(generateAdapter = true)
data class CardHoldSheetDto(
    val title: String = "",
    /** No hold can be allowed just now, and until when: "Ask me before any hold" still can. */
    val blocked: HoldBlockedDto? = null,
    val cards: List<HoldCardDto> = emptyList(),
    /** There is no credit card: what to do. With [blocked] it says the same. */
    @Json(name = "no_card") val noCard: String? = null,
    @Json(name = "per_purchase") val perPurchase: HoldLimitDto = HoldLimitDto(),
    val month: HoldLimitDto = HoldLimitDto(),
    val used: HoldLimitDto? = null,
    val hours: HoldHoursDto = HoldHoursDto(),
    val option: HoldTextDto = HoldTextDto(),
    val notes: List<HoldTextDto> = emptyList(),
    @Json(name = "text_version") val textVersion: Int = 1,
    val allow: String = "",
    val ask: String = "",
) {
    override fun toString(): String = "CardHoldSheet"
}

/** A title and a line, or the line alone. */
@JsonClass(generateAdapter = true)
data class HoldTextDto(
    val title: String? = null,
    val line: String? = null,
)

@JsonClass(generateAdapter = true)
data class HoldCardDto(
    val id: String,
    /** "Visa ending in 4242" */
    val label: String = "",
    val can: Boolean = false,
    val why: String? = null,
    /** Under the chosen one: from when it can reserve. */
    val line: String? = null,
) {
    override fun toString(): String = "HoldCard"
}

/** They can choose less than [mostCents], never more. */
@JsonClass(generateAdapter = true)
data class HoldLimitDto(
    val cents: Int = 0,
    @Json(name = "most_cents") val mostCents: Int? = null,
    val text: String = "",
    /** Of what they used: said when less is left than one purchase may cost. */
    val line: String? = null,
) {
    override fun toString(): String = "HoldLimit"
}

@JsonClass(generateAdapter = true)
data class HoldHoursDto(
    val week: HoldRangeDto = HoldRangeDto(),
    val weekend: HoldRangeDto = HoldRangeDto(),
    val widest: HoldRangeDto = HoldRangeDto(),
    val title: String = "",
    @Json(name = "any_hour") val anyHour: HoldTextDto? = null,
    val waits: HoldTextDto? = null,
    val line: String? = null,
) {
    override fun toString(): String = "HoldHours"
}

/** From "09:00" to "19:00", in steps of a quarter of an hour. */
@JsonClass(generateAdapter = true)
data class HoldRangeDto(
    val from: String = "08:00",
    val to: String = "21:00",
) {
    override fun toString(): String = "HoldRange"
}

/** What they chose. [hold] null: "Ask me before any hold". */
data class HoldYes(
    val revision: Int,
    val hold: HoldChoice?,
    /** The words they read, by the key that came with them. */
    val textKey: String? = null,
    /** `face` or `fingerprint`, as it really was, or `biometric` where the phone doesn't tell which; null after a password. */
    val verifiedBy: String? = null,
) {
    /** Written whole, `null` included: the server asks for each. */
    fun toJson(): RawJson {
        val none = JSONObject.NULL
        return RawJson(
            JSONObject()
                .put("revision", revision)
                .put("reserve", true)
                .put("verified_by", verifiedBy ?: none)
                .put("text_key", textKey ?: none)
                .put("hold", hold?.toJson() ?: none)
                .toString(),
        )
    }

    override fun toString(): String = "HoldYes"
}

/** One hold on one card: for how much, in one month too, and in which hours. */
data class HoldChoice(
    val cardId: String,
    val perPurchaseCents: Int,
    val monthCents: Int,
    val textVersion: Int,
    val week: HoldRangeDto,
    val weekend: HoldRangeDto,
) {
    internal fun toJson(): JSONObject =
        JSONObject()
            .put("card_id", cardId)
            .put("per_purchase_cents", perPurchaseCents)
            .put("month_cents", monthCents)
            .put("text_version", textVersion)
            .put("hours", JSONObject().put("week", week.toJson()).put("weekend", weekend.toJson()))

    private fun HoldRangeDto.toJson(): JSONObject = JSONObject().put("from", from).put("to", to)

    override fun toString(): String = "HoldChoice"
}

/** The very words of what they allow, read before they prove who they are. */
@JsonClass(generateAdapter = true)
data class HoldWordsDto(
    val text: String = "",
    @Json(name = "text_key") val textKey: String = "",
    val button: String = "",
    /** The month, for what they chose: less is left than that. */
    val line: String? = null,
) {
    override fun toString(): String = "HoldWords"
}

/** The answer to a yes and to taking it back: what the search's page says now. */
@JsonClass(generateAdapter = true)
data class HoldPermissionResponse(
    val permission: HoldPermissionDto? = null,
)

/** On the buyer's own offer: "See permission and receipt", and how much of their month it takes. */
@JsonClass(generateAdapter = true)
data class HoldReceiptLinkDto(
    val label: String,
    val month: HoldTextOfMonthDto? = null,
) {
    override fun toString(): String = "HoldReceiptLink"
}

/** `GET /api/ai/hold-receipts/:offerId`: what they allowed, what it had to be, and what happened. The buyer's own. */
@JsonClass(generateAdapter = true)
data class HoldReceiptDto(
    val title: String = "",
    val price: String = "",
    /** "$215 + $15" */
    val parts: String? = null,
    val month: HoldTextOfMonthDto? = null,
    /** Why it was this one: "The seller confirmed everything you need, …" */
    val why: String? = null,
    val allowed: HoldAllowedDto = HoldAllowedDto(),
    val confirmed: List<HoldConfirmedDto> = emptyList(),
    val happened: List<HoldEventDto> = emptyList(),
) {
    override fun toString(): String = "HoldReceipt"
}

/** "$410 of $500", and which month that is. */
@JsonClass(generateAdapter = true)
data class HoldTextOfMonthDto(
    val text: String = "",
    val line: String = "",
) {
    override fun toString(): String = "HoldMonth"
}

@JsonClass(generateAdapter = true)
data class HoldAllowedDto(
    val text: String = "",
    val given: String? = null,
    val verified: String? = null,
    val card: String? = null,
) {
    override fun toString(): String = "HoldAllowed"
}

@JsonClass(generateAdapter = true)
data class HoldConfirmedDto(
    val key: String = "",
    val label: String = "",
)

@JsonClass(generateAdapter = true)
data class HoldEventDto(
    val at: String = "",
    @Json(name = "when") val time: String = "",
    val text: String = "",
)
