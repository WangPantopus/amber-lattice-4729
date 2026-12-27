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
    /** While one for a card stands: when it may hold it. */
    val hours: HoldHoursRowDto? = null,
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

/** The row "Hours" of a permission that stands: "8 AM to 9 PM, weekends any time". */
@JsonClass(generateAdapter = true)
data class HoldHoursRowDto(
    val text: String = "",
    /** Null while the bank is being asked. */
    val change: HoldChangeDto? = null,
) {
    override fun toString(): String = "HoldHoursRow"
}

/** "Change hours", on the page of the search and on an offer that waits for them. */
@JsonClass(generateAdapter = true)
data class HoldChangeDto(
    val label: String,
    /** The search it is for, on an offer: that page doesn't know it. */
    @Json(name = "deal_id") val dealId: String? = null,
)

@JsonClass(generateAdapter = true)
data class HoldTakeBackDto(
    val label: String = "",
    val confirm: AICareConfirmDto? = null,
)

/**
 * The words of a permission's pages that depend on what it is for: a thing that is bought or a helper who is booked
 * (21-hiring-hold-contract.md, section 12). Without them, from a server before that, the pages speak of a purchase.
 */
@JsonClass(generateAdapter = true)
data class HoldLabelsDto(
    @Json(name = "per_purchase") val perPurchase: String = "Per purchase",
    val month: String = "Monthly cap",
    /** The title of the hours' page; the row is "Hours" for both. */
    val hours: String = "When I may buy",
    val change: String = "Change search",
    @Json(name = "too_little") val tooLittle: String = "The month can’t be less than one purchase.",
    /** Over the proof of who they are. */
    val proof: String? = null,
    val changed: String = "Your search has changed. Look at it again first.",
    val page: String = "Card hold permission",
    val words: String = "What you allow",
)

/** `GET /api/ai/deals/:id/hold-permission`: both sheets, 07A and 07B, in the server's words. */
@JsonClass(generateAdapter = true)
data class HoldSheetDto(
    /** [ITEM] or [TASK]. */
    @Json(name = "for") val about: String = ITEM,
    val labels: HoldLabelsDto? = null,
    val revision: Int = 1,
    val blocked: HoldBlockedDto? = null,
    /** What stands already, or null. */
    val given: HoldPermissionDto? = null,
    /** Null for a task: there the first yes was "Handle everything" itself. */
    val reserve: ReserveSheetDto? = null,
    val hold: CardHoldSheetDto = CardHoldSheetDto(),
) {
    val isTask: Boolean get() = about == TASK

    override fun toString(): String = "HoldSheet"

    companion object {
        const val ITEM = "item"
        const val TASK = "task"
    }
}

/** This search can't have one: what is missing. */
@JsonClass(generateAdapter = true)
data class HoldBlockedDto(
    val code: String = "",
    val line: String = "",
    /** Where a task's can be changed: [INSTRUCTIONS], [TASK], or null for nowhere. */
    val fix: String? = null,
    /** `NOT_VERIFIED`: a verified home and a verified identity, and the way to what is missing. */
    val needs: List<VerifyNeedDto> = emptyList(),
) {
    companion object {
        const val INSTRUCTIONS = "instructions"
        const val TASK = "task"
    }
}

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
    /** Which one of the notes: [HOURS] says what [HoldHoursDto.about] says beside the row already. */
    val key: String? = null,
) {
    companion object {
        const val HOURS = "hours"
    }
}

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

/** When a card may be held, and the words around it (docs/product/deal-agent/20-hold-hours-contract.md, section 2). */
@JsonClass(generateAdapter = true)
data class HoldHoursDto(
    val week: HoldRangeDto = HoldRangeDto(),
    val weekend: HoldRangeDto = HoldRangeDto(),
    val title: String = "",
    @Json(name = "any_hour") val anyHour: HoldTextDto? = null,
    val waits: HoldTextDto? = null,
    /** How the sentence of [waits] begins, for hours that somebody is choosing: "Every booking, with its first 30 minutes." */
    @Json(name = "waits_first") val waitsFirst: String? = null,
    /** What stands under hours that reach into the night, where that costs something. */
    val night: HoldNightDto? = null,
    /** That 8 AM to 9 PM is only how it begins: read beside the row "Hours", before they agree. Null once they have. */
    val about: String? = null,
    /** "Any time", and what it means for them: read as long as it is on. */
    val any: HoldTextDto? = null,
    /** Under a range that goes past midnight. */
    @Json(name = "past_midnight") val pastMidnight: String? = null,
) {
    /** These are its hours. */
    fun isAt(
        week: HoldRangeDto,
        weekend: HoldRangeDto,
    ): Boolean = this.week.sameAs(week) && this.weekend.sameAs(weekend)

    override fun toString(): String = "HoldHours"
}

/** From "21:00" to "08:00": what a hold in that time means for them. */
@JsonClass(generateAdapter = true)
data class HoldNightDto(
    val from: String = "21:00",
    val to: String = "08:00",
    val line: String = "",
)

/**
 * From "09:00" to "19:00", in steps of a quarter of an hour; an end that isn't later than the start is the next morning. Or
 * [any]: no hours at all on these days, which is a value of its own. The two times stay beside it, to come back to.
 */
@JsonClass(generateAdapter = true)
data class HoldRangeDto(
    val from: String = "08:00",
    val to: String = "21:00",
    val any: Boolean = false,
) {
    /** Whether both mean the same: beside "Any time" the two times say nothing. */
    fun sameAs(other: HoldRangeDto): Boolean = if (any || other.any) any == other.any else from == other.from && to == other.to

    internal fun toJson(): JSONObject = if (any) JSONObject().put("any", true) else JSONObject().put("from", from).put("to", to)

    override fun toString(): String = "HoldRange"
}

/** `GET …/hold-permission/hours`: what they have, to be changed. */
@JsonClass(generateAdapter = true)
data class HoldHoursSheetDto(
    val labels: HoldLabelsDto? = null,
    val revision: Int = 1,
    /** In place of the button. */
    val blocked: HoldBlockedDto? = null,
    val hours: HoldHoursDto = HoldHoursDto(),
    @Json(name = "text_version") val textVersion: Int = 1,
    val save: String = "",
) {
    override fun toString(): String = "HoldHoursSheet"
}

/** Other hours for a permission that stands: first for its words, then as their yes. */
data class HoldHoursYes(
    val revision: Int,
    val textVersion: Int,
    val week: HoldRangeDto,
    val weekend: HoldRangeDto,
    /** The words they read; null while they are only asked for. */
    val textKey: String? = null,
    /** As in [HoldYes]. */
    val verifiedBy: String? = null,
) {
    fun toJson(): RawJson {
        val body = JSONObject().put("revision", revision).put("text_version", textVersion).put("hours", hoursJson(week, weekend))
        textKey?.let { body.put("text_key", it).put("verified_by", verifiedBy ?: JSONObject.NULL) }
        return RawJson(body.toString())
    }

    /** These are the hours that [now] says. */
    fun isIn(now: HoldHoursDto): Boolean = now.isAt(week, weekend)

    override fun toString(): String = "HoldHoursYes"
}

private fun hoursJson(
    week: HoldRangeDto,
    weekend: HoldRangeDto,
) = JSONObject().put("week", week.toJson()).put("weekend", weekend.toJson())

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
            .put("hours", hoursJson(week, weekend))

    override fun toString(): String = "HoldChoice"
}

/** The very words of what they allow, read before they prove who they are. */
@JsonClass(generateAdapter = true)
data class HoldWordsDto(
    val text: String = "",
    @Json(name = "text_key") val textKey: String = "",
    val button: String = "",
    /** The month, for what they chose: less is left than that. For other hours, what "Any time" means. */
    val line: String? = null,
    /** Beside [line], when they allow it: what "Any time" means, if they chose it. */
    @Json(name = "hours_line") val hoursLine: String? = null,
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
    /** What stands over its parts; a server from before speaks of a purchase only. */
    val headings: HoldHeadingsDto? = null,
    /** A task's: how the booking stands. */
    val badge: DealBadgeDto? = null,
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

@JsonClass(generateAdapter = true)
data class HoldHeadingsDto(
    /** "Price and delivery", or "Price". */
    val price: String? = null,
    /** "What Alex had confirmed" */
    val confirmed: String? = null,
)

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
