@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.deals

import app.pantopus.android.data.api.models.ai.AICareConfirmDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * Offers for discussion (docs/product/deal-agent/05-negotiation-contract.md), behind `deal_negotiation`. Nothing here books
 * anything. In the code a discussion is a "talk"; people read "For discussion", "offer" and "terms".
 *
 * Both people see the same steps. The money, the reasons and what the sheet starts with are the reader's own: they are only in
 * these answers and requests, so the classes that hold them write nothing of it as text.
 */

/** Everything an offer can say; the server refuses any other field. */
@JsonClass(generateAdapter = true)
data class TalkTermsDto(
    @Json(name = "scope_version") val scopeVersion: Int = 1,
    /** The full total, extras included. Null only in a form that starts empty. */
    @Json(name = "total_cents") val totalCents: Int? = null,
    /** Both or neither. */
    @Json(name = "starts_at") val startsAt: String? = null,
    @Json(name = "ends_at") val endsAt: String? = null,
    /** Without a time: how long. */
    @Json(name = "duration_minutes") val durationMinutes: Int? = null,
    val answers: List<TalkAnswerDto> = emptyList(),
    val extras: List<BidExtraDto> = emptyList(),
) {
    override fun toString(): String = "TalkTerms"
}

@JsonClass(generateAdapter = true)
data class TalkAnswerDto(
    val key: String,
    /** `included`, `excluded`, or `poster` for a supply that whoever posted the task has. In an answer also `unsure`. */
    val answer: String,
) {
    override fun toString(): String = "TalkAnswer($key)"
}

/** What the sheet for an offer starts with, and what can be chosen in it. */
@JsonClass(generateAdapter = true)
data class TalkFormDto(
    val terms: TalkTermsDto = TalkTermsDto(),
    val rows: List<TalkRowDto> = emptyList(),
    val extras: List<ExtraOfferDto> = emptyList(),
    val window: TalkWindowDto = TalkWindowDto(),
    @Json(name = "time_zone") val timeZone: String? = null,
) {
    override fun toString(): String = "TalkForm"
}

/** One thing the task asks for, with what this person can say about it: "I bring it", "They have it". */
@JsonClass(generateAdapter = true)
data class TalkRowDto(
    val key: String,
    val label: String = "",
    val kind: String = "work",
    val choices: List<TalkChoiceDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class TalkChoiceDto(
    val answer: String,
    val label: String = "",
)

/** The task's own time; null where it has none. */
@JsonClass(generateAdapter = true)
data class TalkWindowDto(
    @Json(name = "opens_at") val opensAt: String? = null,
    @Json(name = "closes_at") val closesAt: String? = null,
)

/** Something an offer leaves open, for a question: "What time it would be". */
@JsonClass(generateAdapter = true)
data class TalkAskDto(
    val id: String,
    val label: String = "",
)

@JsonClass(generateAdapter = true)
data class TalkOfferDto(
    @Json(name = "total_cents") val totalCents: Int = 0,
    @Json(name = "price_line") val priceLine: String = "",
    @Json(name = "time_line") val timeLine: String? = null,
    val line: String? = null,
    val rows: List<ComparedRowDto> = emptyList(),
    val extras: List<LabeledValueDto> = emptyList(),
    /** What is different from the offer before, in plain words. */
    val changes: List<String> = emptyList(),
) {
    override fun toString(): String = "TalkOffer"
}

@JsonClass(generateAdapter = true)
data class TalkStepDto(
    val revision: Int,
    /** `offer`, `question`, `answer`, `agree` or `pass`. */
    val kind: String = "",
    val mine: Boolean = false,
    /** Who made it: always shown. */
    val by: String = "",
    /** Pantopus wrote it for someone. */
    val automatic: Boolean = false,
    @Json(name = "when_line") val whenLine: String? = null,
    val title: String = "",
    val offer: TalkOfferDto? = null,
) {
    /** A yes or a no: one line, no terms of its own. */
    val isPlain: Boolean get() = kind == AGREE || kind == PASS

    override fun toString(): String = "TalkStep($kind, $revision)"

    companion object {
        const val AGREE = "agree"
        const val PASS = "pass"
        const val QUESTION = "question"
        const val ANSWER = "answer"
    }
}

/** What the offer on the table comes to for its reader, who alone gets this. */
@JsonClass(generateAdapter = true)
data class TalkMoneyDto(
    val rows: List<LabeledValueDto> = emptyList(),
    val line: String? = null,
    /** `info`, or `warn`. */
    val tone: String = "info",
    val warnings: List<BidWarningDto> = emptyList(),
) {
    override fun toString(): String = "TalkMoney"
}

@JsonClass(generateAdapter = true)
data class TalkQuestionDto(
    val line: String = "",
    val rows: List<TalkRowDto> = emptyList(),
    @Json(name = "asks_time") val asksTime: Boolean = false,
    @Json(name = "asks_length") val asksLength: Boolean = false,
)

/** A button, in the order to show it. A [kind] this build doesn't know is left out. */
@JsonClass(generateAdapter = true)
data class TalkControlDto(
    val kind: String = "",
    val label: String = "",
    /** `filled` is the main one; `destructive` ends something. */
    val style: String? = null,
    val enabled: Boolean = true,
    /** Under a gray button. */
    val why: String? = null,
    val link: String? = null,
    /** The question to ask first. */
    val confirm: AICareConfirmDto? = null,
    /** About an item: the buyer's offer a seller's yes is for, and what was read of it. */
    @Json(name = "offer_id") val offerId: String? = null,
    @Json(name = "terms_key") val termsKey: String? = null,
)

/** Settled terms as today's bid: sent exactly as it is. */
@JsonClass(generateAdapter = true)
data class TalkSendDto(
    /** `POST`, or `PUT` for a bid that is there already. */
    val method: String,
    val path: String,
    val body: Map<String, Any?> = emptyMap(),
) {
    override fun toString(): String = "TalkSend"
}

@JsonClass(generateAdapter = true)
data class TalkStatusDto(
    val label: String = "",
    val line: String = "",
)

@JsonClass(generateAdapter = true)
data class TalkTurnsDto(
    @Json(name = "yours_left") val yoursLeft: Int = 0,
    val line: String? = null,
)

/** This person's own instruction, where it speaks. Nobody else learns that it has a reason. */
@JsonClass(generateAdapter = true)
data class TalkAgentDto(
    @Json(name = "deal_id") val dealId: String,
    val on: Boolean = false,
    val line: String? = null,
    val why: List<TalkReasonDto> = emptyList(),
) {
    override fun toString(): String = "TalkAgent"
}

@JsonClass(generateAdapter = true)
data class TalkReasonDto(
    /** The step it stands under. */
    val revision: Int? = null,
    val line: String = "",
) {
    override fun toString(): String = "TalkReason"
}

/** `GET /api/gigs/{id}/talks/{t}`, and the answer to every step. */
@JsonClass(generateAdapter = true)
data class TalkDto(
    val id: String,
    @Json(name = "gig_id") val gigId: String,
    val title: String = "",
    /** `poster` or `helper`. */
    val you: String = "",
    val with: ComparedPersonDto = ComparedPersonDto(),
    val badge: DealBadgeDto? = null,
    /** `open`, `agreed`, `committed`, `passed`, `expired` or `closed`. */
    val state: String = "",
    val revision: Int = 0,
    val status: TalkStatusDto = TalkStatusDto(),
    /** `you`, `them` or null. */
    @Json(name = "waiting_on") val waitingOn: String? = null,
    @Json(name = "answer_by") val answerBy: String? = null,
    val steps: List<TalkStepDto> = emptyList(),
    /** The step a yes is about. */
    @Json(name = "on_table") val onTable: Int = 0,
    val turns: TalkTurnsDto = TalkTurnsDto(),
    val note: String? = null,
    val money: TalkMoneyDto? = null,
    val question: TalkQuestionDto? = null,
    @Json(name = "can_ask") val canAsk: List<TalkAskDto> = emptyList(),
    val form: TalkFormDto? = null,
    val send: TalkSendDto? = null,
    val agent: TalkAgentDto? = null,
    val controls: List<TalkControlDto> = emptyList(),
    val link: String? = null,
    @Json(name = "time_zone") val timeZone: String? = null,
) {
    val isHelper: Boolean get() = you == "helper"

    /** Still going on, or settled and not booked. */
    val isLive: Boolean get() = state in LIVE

    /** The offer a yes would be about, whole; null when this build couldn't read it. */
    val table: TalkStepDto? get() = steps.firstOrNull { it.revision == onTable && it.offer != null }

    override fun toString(): String = "Talk($id, $state, $revision)"

    companion object {
        const val AGREED = "agreed"
        internal val LIVE = setOf("open", AGREED)
    }
}

/** A discussion in a list: "$85 on the table", "Your answer. Open until Sat at 4 PM." */
@JsonClass(generateAdapter = true)
data class TalkItemDto(
    val id: String,
    @Json(name = "gig_id") val gigId: String,
    val with: ComparedPersonDto = ComparedPersonDto(),
    val badge: DealBadgeDto? = null,
    val state: String = "",
    @Json(name = "waiting_on") val waitingOn: String? = null,
    val line: String = "",
    @Json(name = "status_line") val statusLine: String? = null,
    val link: String? = null,
    /** On a deal's page: the task. */
    val title: String? = null,
) {
    val isLive: Boolean get() = state in TalkDto.LIVE

    override fun toString(): String = "TalkItem($id, $state)"
}

/** `GET /api/gigs/{id}/talks`: a helper's own one, or that one can begin. */
@JsonClass(generateAdapter = true)
data class TalkListResponse(
    @Json(name = "gig_id") val gigId: String = "",
    val you: String = "",
    val talks: List<TalkItemDto> = emptyList(),
    val start: TalkStartDto? = null,
)

/** "Suggest terms first" */
@JsonClass(generateAdapter = true)
data class TalkStartDto(
    val label: String = "",
    val line: String? = null,
    val form: TalkFormDto = TalkFormDto(),
)

/** On a bid: "Suggest a change" */
@JsonClass(generateAdapter = true)
data class TalkProposeDto(
    val label: String = "",
    val form: TalkFormDto? = null,
    @Json(name = "can_ask") val canAsk: List<TalkAskDto> = emptyList(),
)

/** On a bid: the discussion there is. */
@JsonClass(generateAdapter = true)
data class BidTalkDto(
    val id: String,
    val badge: DealBadgeDto? = null,
    val state: String = "",
    @Json(name = "waiting_on") val waitingOn: String? = null,
    val line: String = "",
    val link: String? = null,
) {
    val isLive: Boolean get() = state in TalkDto.LIVE
}

/** `POST /api/gigs/{id}/talks/preview`: what an offer says and comes to. Stores nothing, tells nobody. */
@JsonClass(generateAdapter = true)
data class TalkPreviewBody(
    @Json(name = "talk_id") val talkId: String? = null,
    @Json(name = "bid_id") val bidId: String? = null,
    val terms: TalkTermsDto,
) {
    override fun toString(): String = "TalkPreviewBody"
}

@JsonClass(generateAdapter = true)
data class TalkPreviewResponse(
    /** "Your offer to Alex" */
    val title: String = "",
    val offer: TalkOfferDto = TalkOfferDto(),
    val money: TalkMoneyDto? = null,
    val note: String? = null,
    @Json(name = "turns_line") val turnsLine: String? = null,
    /** "Send $80 to Alex" */
    val button: String = "",
) {
    override fun toString(): String = "TalkPreview"
}

/** `POST /api/gigs/{id}/talks`: a helper's first terms, or a poster's on a bid, or a question about it. */
@JsonClass(generateAdapter = true)
data class TalkBeginBody(
    /** One for each tap, kept for a second try of the same one. */
    @Json(name = "request_id") val requestId: String,
    @Json(name = "bid_id") val bidId: String? = null,
    val terms: TalkTermsDto? = null,
    val about: List<String>? = null,
) {
    override fun toString(): String = "TalkBeginBody"
}

/** Every step inside a discussion, about the [revision] that was on the screen. */
@JsonClass(generateAdapter = true)
data class TalkStepBody(
    @Json(name = "request_id") val requestId: String,
    val revision: Int,
    val terms: TalkTermsDto? = null,
    val about: List<String>? = null,
    val answer: TalkReplyDto? = null,
) {
    override fun toString(): String = "TalkStepBody($revision)"
}

/** What an answer says: only what was asked. */
@JsonClass(generateAdapter = true)
data class TalkReplyDto(
    val answers: List<TalkAnswerDto> = emptyList(),
    @Json(name = "starts_at") val startsAt: String? = null,
    @Json(name = "ends_at") val endsAt: String? = null,
    @Json(name = "duration_minutes") val durationMinutes: Int? = null,
)

/** What a refusal brings: the newest page, or the discussion those two already have. */
@JsonClass(generateAdapter = true)
data class TalkRefusalDto(
    val talk: TalkDto? = null,
    @Json(name = "talk_id") val talkId: String? = null,
)
