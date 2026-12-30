package app.pantopus.android.data.api.models.mailoffers

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// What the server adds up and says about a business's mail, before and after it goes out, and what a home saved with it.
// Every number, sentence and "Kept private" is the server's, the same on the web, iPhone and Android. Shapes follow
// `frontend/packages/api/src/endpoints/mailCampaigns.ts` and `mailCoupons.ts`. Everything has a default, so an answer from
// an older server still reads.

// ---- the campaign list and the totals ----

/** A campaign's line in the list; null there for a draft. */
@JsonClass(generateAdapter = true)
data class CampaignLineDto(
    val status: String = "",
    /** "$18.80 of $36.00"; null before it arrives and for a free note. */
    val money: String? = null,
    /** "62% opened · 14 used"; null before it arrives. */
    val result: String? = null,
)

/** The last 90 days, on top of Mail & Offers. */
@JsonClass(generateAdapter = true)
data class MailSummaryCardDto(
    val label: String = "",
    val text: String = "",
    val tiles: List<ResultsTileDto> = emptyList(),
    val note: String? = null,
    /** What the button that opens the totals says. */
    val button: String = "",
)

@JsonClass(generateAdapter = true)
data class MailTotalsResponse(
    val page: MailTotalsPageDto,
)

/** `GET …/mail-campaigns/totals?period=90|all`. */
@JsonClass(generateAdapter = true)
data class MailTotalsPageDto(
    val title: String = "",
    val happened: ResultsHappenedDto = ResultsHappenedDto(),
    val cards: List<MailTotalsCardDto> = emptyList(),
    val footer: ResultsNoteDto? = null,
)

@JsonClass(generateAdapter = true)
data class MailTotalsCardDto(
    /** `people`, `returned`, `pattern` or `when`; any other is drawn the same way. */
    val key: String = "",
    val title: String = "",
    val text: String? = null,
    /** A bar under the sentence, 0 to 1. */
    val fraction: Double? = null,
    val tiles: List<ResultsTileDto> = emptyList(),
    val lines: List<String> = emptyList(),
    val rows: List<ResultsRowDto> = emptyList(),
    val note: ResultsNoteDto? = null,
    /** `new_draft`: a coupon of the kind `change` names. */
    val action: ResultsActionDto? = null,
)

/** Something a page asks once: what the business keeps of a full-price sale. [value] is null until it was answered. */
@JsonClass(generateAdapter = true)
data class ResultsAskDto(
    /** `margin`; any other isn't drawn. */
    val kind: String = "",
    val value: Int? = null,
    val label: String = "",
    val sub: String? = null,
)

/** `PATCH …/mail-campaigns/margin` answer. */
@JsonClass(generateAdapter = true)
data class MailMarginDto(
    @Json(name = "margin_pct") val marginPct: Int? = null,
)

/** `POST …/remind` answer: the line to show. */
@JsonClass(generateAdapter = true)
data class MailRemindDto(
    val text: String = "",
)

// ---- the composer's help ----

/** `GET …/mail-campaigns/composer-help`: what the composer's first steps offer. */
@JsonClass(generateAdapter = true)
data class ComposerHelpDto(
    val goals: List<ComposerGoalDto> = emptyList(),
    /** Where a button can lead: only what is open now. */
    val links: List<ComposerLinkDto> = emptyList(),
    val notices: List<ComposerNoticeDto> = emptyList(),
    /** What the shop has left to sell; null when nothing with a count can be ordered, and from an older server. */
    val remaining: ComposerRemainingDto? = null,
)

/** "Sell what I have left": the counted items a customer can order now, the slowest first, in the server's words. */
@JsonClass(generateAdapter = true)
data class ComposerRemainingDto(
    val label: String = "",
    val question: String = "",
    val items: List<ComposerRemainingItemDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class ComposerRemainingItemDto(
    val id: String,
    val name: String = "",
    @Json(name = "price_text") val priceText: String = "",
    /** "30 left · none sold in the last 28 days". */
    val line: String = "",
    /** Said when the count is old. */
    val note: String? = null,
    val headline: String = "",
    /** Where a postcard's button leads. */
    val url: String = "",
)

/** What the business wants from a mailing, and what that offers first. */
@JsonClass(generateAdapter = true)
data class ComposerGoalDto(
    val key: String,
    val label: String = "",
    val format: String = "coupon",
    /** Null: every home. */
    val segment: String? = null,
)

@JsonClass(generateAdapter = true)
data class ComposerLinkDto(
    /** `page`, `order`, `book` or `website`. */
    val key: String = "",
    val label: String = "",
    /** What the button says when it leads there ("Order now"). */
    val words: String = "",
    val url: String = "",
)

/** Words to start a postcard or a note from; what is in [brackets] is for the business to fill in. */
@JsonClass(generateAdapter = true)
data class ComposerNoticeDto(
    val key: String = "",
    val label: String = "",
    val headline: String = "",
    val body: String = "",
    val cta: CampaignCtaDto? = null,
)

/** `GET …/:campaignId/forecast`: what a saved draft is likely to do, and what to know before paying. */
@JsonClass(generateAdapter = true)
data class CampaignForecastDto(
    /** Null for a free note, or an area too small to send to. */
    val expect: ForecastExpectDto? = null,
    val checks: List<CampaignCheckDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class ForecastExpectDto(
    val rows: List<ResultsRowDto> = emptyList(),
    val cover: ForecastCoverDto? = null,
    val ask: ResultsAskDto? = null,
)

/** "About 5 extra sales would cover it." */
@JsonClass(generateAdapter = true)
data class ForecastCoverDto(
    val text: String = "",
    val sub: String = "",
    /** `success` or `warning`. */
    val tone: String = "success",
)

/** A check before paying. [ok] false is something to know, never a stop. */
@JsonClass(generateAdapter = true)
data class CampaignCheckDto(
    val ok: Boolean = true,
    val title: String = "",
    val body: String? = null,
    /** `ordering_settings` or `change_day`. */
    val action: ResultsActionDto? = null,
)

// ---- the resident ----

@JsonClass(generateAdapter = true)
data class SavingsResponse(
    val page: SavingsPageDto,
)

/** `GET /api/mailbox/v2/offers/savings`: "Your savings", the person's own; nobody else at home and no business sees it. */
@JsonClass(generateAdapter = true)
data class SavingsPageDto(
    /** The one row under the shelf that leads here ("You saved $86.40 this year"); null until something was saved. */
    val line: String? = null,
    val year: SavingsYearDto? = null,
    val empty: SavingsEmptyDto? = null,
    val ready: List<SavingsReadyDto> = emptyList(),
    val sources: List<ResultsRowDto> = emptyList(),
    val places: List<SavingsPlaceDto> = emptyList(),
    /** What the household gets. */
    @Json(name = "get") val household: SavingsGetDto? = null,
    val off: SavingsOffDto? = null,
)

@JsonClass(generateAdapter = true)
data class SavingsYearDto(
    val label: String = "",
    val text: String = "",
    /** Something was saved. */
    val good: Boolean = false,
    val tiles: List<ResultsTileDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class SavingsEmptyDto(
    val title: String = "",
    val body: String = "",
    val button: String? = null,
)

/** A coupon the person's homes saved that can still be used. */
@JsonClass(generateAdapter = true)
data class SavingsReadyDto(
    @Json(name = "delivery_id") val deliveryId: String,
    val title: String = "",
    val business: String = "",
    @Json(name = "ends_text") val endsText: String = "",
    val soon: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class SavingsPlaceDto(
    val label: String = "",
    val value: String = "",
    /** Its page; null for a business with none. */
    val username: String? = null,
)

/** What the household gets, and the way to change it. */
@JsonClass(generateAdapter = true)
data class SavingsGetDto(
    @Json(name = "home_id") val homeId: String,
    val rows: List<ResultsRowDto> = emptyList(),
    val button: String = "",
)

/** The household turned local offers off. */
@JsonClass(generateAdapter = true)
data class SavingsOffDto(
    @Json(name = "home_id") val homeId: String,
    val title: String = "",
    val body: String = "",
    val button: String = "",
)

/** "Why am I seeing this?" */
@JsonClass(generateAdapter = true)
data class OfferWhyDto(
    val text: String = "",
    val privacy: String = "",
)

@JsonClass(generateAdapter = true)
data class OfferFeedbackChoiceDto(
    val key: String,
    val label: String = "",
)

/** `POST …/feedback` body: `useful`, `not_for_me`, `already_customer` or `fewer`. */
@JsonClass(generateAdapter = true)
data class OfferFeedbackRequest(
    val what: String,
)

@JsonClass(generateAdapter = true)
data class OfferFeedbackDto(
    val feedback: String? = null,
    /** The line to show. */
    val text: String = "",
    /** It left the shelf. */
    val removed: Boolean = false,
)
