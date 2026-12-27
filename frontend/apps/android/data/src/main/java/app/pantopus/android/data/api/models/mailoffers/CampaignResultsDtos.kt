package app.pantopus.android.data.api.models.mailoffers

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * A mail campaign's results page as the server writes it (`page` of `GET …/metrics`;
 * `backend/services/campaignMoney/resultsPage.js`): every number, sentence and "Kept private" is the server's, the same
 * on the web, iPhone and Android. Nothing here is added up, rounded or worded in the app.
 */
@JsonClass(generateAdapter = true)
data class CampaignResultsPageDto(
    val head: ResultsHeadDto,
    val happened: ResultsHappenedDto? = null,
    val worth: ResultsWorthDto? = null,
    val next: ResultsNextDto? = null,
    val sections: List<ResultsSectionDto> = emptyList(),
    val footer: ResultsNoteDto = ResultsNoteDto(),
)

@JsonClass(generateAdapter = true)
data class ResultsHeadDto(
    val title: String = "",
    val sub: String = "",
    val status: ResultsStatusDto = ResultsStatusDto(),
    /** What the state means, when it isn't simply running. */
    val state: ResultsWordsDto? = null,
    val meter: ResultsMeterDto? = null,
    /** What the button that ends it says ("End and refund", "End", "End note"). */
    @Json(name = "end_label") val endLabel: String? = null,
    /** Asked before it is ended for good, with what really goes back to the card. */
    @Json(name = "end_question") val endQuestion: ResultsQuestionDto? = null,
)

@JsonClass(generateAdapter = true)
data class ResultsQuestionDto(
    val title: String = "",
    val body: String = "",
    val confirm: String = "",
    val keep: String = "",
)

@JsonClass(generateAdapter = true)
data class ResultsStatusDto(
    val text: String = "",
    /** `neutral`, `info`, `success`, `warning` or `error`. */
    val tone: String = "neutral",
)

@JsonClass(generateAdapter = true)
data class ResultsWordsDto(
    val title: String = "",
    val body: String = "",
)

@JsonClass(generateAdapter = true)
data class ResultsMeterDto(
    val text: String = "",
    @Json(name = "reads_text") val readsText: String = "",
    val fraction: Double = 0.0,
    val foot: String = "",
    val fee: String? = null,
)

@JsonClass(generateAdapter = true)
data class ResultsTileDto(
    val label: String = "",
    val value: String = "",
    /** A line under it ("$2.70 of ads each"). */
    val sub: String? = null,
    /** `success`, `error` or `warning`; any other is plain. */
    val tone: String? = null,
    @Json(name = "private") val isPrivate: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class ResultsHappenedDto(
    val text: String = "",
    val note: String? = null,
    val tiles: List<ResultsTileDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class ResultsWorthDto(
    val tiles: List<ResultsTileDto> = emptyList(),
    val note: String? = null,
)

@JsonClass(generateAdapter = true)
data class ResultsNextDto(
    val title: String = "",
    val body: String = "",
    val action: ResultsActionDto? = null,
)

@JsonClass(generateAdapter = true)
data class ResultsActionDto(
    /**
     * `draft`, `ordering_settings`, `scan_coupon`, `totals`, `remind`, `punch_card` or, on the totals, `new_draft`; no
     * button is drawn for one this app doesn't know.
     */
    val kind: String = "",
    val label: String = "",
    /** For `draft`: what the new draft changes; for `new_draft`: the kind of coupon it starts with. */
    val change: String? = null,
)

@JsonClass(generateAdapter = true)
data class ResultsNoteDto(
    val icon: String = "",
    val text: String = "",
)

/** `bar` and `line` carry a label and a value, `heading` a label, `rule` nothing. */
@JsonClass(generateAdapter = true)
data class ResultsRowDto(
    val kind: String = "",
    val label: String = "",
    val value: String = "",
    val sub: String? = null,
    @Json(name = "private") val isPrivate: Boolean = false,
    val strong: Boolean = false,
    /** A bar's length, 0 to 1. */
    val fraction: Double = 0.0,
    /** A bar's: `primary` or `accent`; a line's: `success` or `error`. */
    val tone: String? = null,
)

/** Compare: this campaign beside the chosen ones. */
@JsonClass(generateAdapter = true)
data class ResultsTableDto(
    val heading: String = "",
    val columns: List<String> = emptyList(),
    val rows: List<ResultsTableRowDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class ResultsTableRowDto(
    val label: String = "",
    val values: List<ResultsTableValueDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class ResultsTableValueDto(
    val value: String = "",
    @Json(name = "private") val isPrivate: Boolean = false,
)

/** An earlier campaign this one can be put beside. */
@JsonClass(generateAdapter = true)
data class ResultsChoiceDto(
    val id: String,
    val name: String = "",
    val line: String = "",
    val chosen: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class ResultsSectionDto(
    /** `mailbox`, `interest`, `sales`, `paid`, `profit`, `compare`, `people`, `when`, `expect`; any other is drawn the same way. */
    val key: String = "",
    val icon: String = "",
    val title: String = "",
    /** The one line that stands for it while it is closed. */
    val summary: String = "",
    val intro: String? = null,
    val rows: List<ResultsRowDto> = emptyList(),
    val callout: ResultsWordsDto? = null,
    val note: ResultsNoteDto? = null,
    /** Starts open, where a section is a row that opens in place. */
    @Json(name = "open") val startsOpen: Boolean = false,
    val table: ResultsTableDto? = null,
    val choices: List<ResultsChoiceDto> = emptyList(),
    /** How many of [choices] can be chosen. */
    val most: Int = 2,
    /** Asked above the rows, of someone who may answer it. */
    val ask: ResultsAskDto? = null,
    val action: ResultsActionDto? = null,
)

/** `POST …/mail-campaigns/:id/draft-again` body: the change a results page's button names. */
@JsonClass(generateAdapter = true)
data class DraftAgainRequest(
    val change: String,
)

/** Its answer: the new draft, and the composer's step to open it on (`offer` or `audience`). */
@JsonClass(generateAdapter = true)
data class DraftAgainResponse(
    val campaign: MailCampaignDto,
    val step: String = "offer",
    /** What is different from the campaign it was made from, or what to change in it. */
    val said: String? = null,
)

/** Why the counter can't take a coupon, in the server's words, the same on every app. */
@JsonClass(generateAdapter = true)
data class CouponRefusalDto(
    /** `min_purchase` goes back to the amount, `in_checkout` looks the same code up again, any other to a new scan. */
    val kind: String = "",
    val title: String = "",
    val body: String = "",
    val button: String = "Scan another",
)

/** `POST /api/mailbox/v2/offers/seen` body. */
@JsonClass(generateAdapter = true)
data class OffersSeenRequest(
    @Json(name = "delivery_ids") val deliveryIds: List<String>,
)

/** `POST …/tap` body: `directions`, `profile`, `website` or `order`. */
@JsonClass(generateAdapter = true)
data class OfferTapRequest(
    val what: String,
)

/** `POST …/share` answer: how many heard, and the line to show. */
@JsonClass(generateAdapter = true)
data class OfferShareDto(
    @Json(name = "shared_with") val sharedWith: Int = 0,
    val text: String = "",
)
