package app.pantopus.android.data.api.models.place

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * "Tax appeal" (`backend/services/taxAppeal.js`): one page of cards in the server's own words, drawn as they come and in the
 * order they come. Kinds and tones are strings, so a new one never fails the decode. The web's shape is
 * `frontend/packages/api/src/endpoints/taxAppeal.ts`.
 */
@JsonClass(generateAdapter = true)
data class TaxAppealPage(
    val title: String,
    /** Null once the page has an answer of its own. */
    val tagline: String? = null,
    /** The home the page is about; null for a person without one. */
    val home: TaxAppealHome? = null,
    /** The person's homes, their default first. */
    val homes: List<TaxAppealHomeChoice> = emptyList(),
    val cards: List<TaxAppealCard> = emptyList(),
    val note: String? = null,
)

@JsonClass(generateAdapter = true)
data class TaxAppealHome(
    val id: String,
    val address: String,
)

@JsonClass(generateAdapter = true)
data class TaxAppealHomeChoice(
    val id: String,
    val name: String,
)

@JsonClass(generateAdapter = true)
data class TaxAppealCard(
    val id: String,
    val title: String,
    val chip: PlaceMoneyCardChip? = null,
    val lead: String? = null,
    /** What is in it, a dot each. */
    val points: List<String> = emptyList(),
    val rows: List<PlaceMoneyCardRow> = emptyList(),
    /** What to do, numbered. */
    val steps: List<String> = emptyList(),
    val notes: List<String> = emptyList(),
    /** Where the figures come from, with their date. */
    val source: String? = null,
    val actions: List<TaxAppealAction> = emptyList(),
)

/** What a card offers to do. An app leaves out a [kind] it doesn't know, and one without what it needs. */
@JsonClass(generateAdapter = true)
data class TaxAppealAction(
    val id: String,
    val kind: String,
    val label: String,
    /** "primary" or "plain". */
    val style: String = "plain",
    /** `link`: an https page. */
    val url: String? = null,
    /** `open`: "money" (Place's Money signals) or "home_record" (Your home's record). */
    val screen: String? = null,
    @Json(name = "home_id") val homeId: String? = null,
    /** `remind`: the day (YYYY-MM-DD), with what the calendar entry says. */
    val date: String? = null,
    val title: String? = null,
    val detail: String? = null,
    /** `own_date`: the first and last day it may be. */
    val min: String? = null,
    val max: String? = null,
    /** `download`: which year's packet, and what its file is called. */
    @Json(name = "value_year") val valueYear: Int? = null,
    @Json(name = "file_name") val fileName: String? = null,
) {
    /** One action of a page: two packets carry the same [id], each for its own year. */
    val key: String get() = "$kind:${valueYear ?: id}"
}
