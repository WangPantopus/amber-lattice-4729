package app.pantopus.android.data.api.models.ideas

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * "Finding things" (`finding_things`; docs/product/autopilot-v2/11-finding-things-contract.md, section 4): one good idea
 * at a time, or why there is none. Every word here is the server's.
 */

/** `POST /api/ideas`: never in an address, since [where] may say where the person is. */
@JsonClass(generateAdapter = true)
data class IdeaRequest(
    /** `eat`, `do`, `done`, `friends`, `order`, or `around` for the card on Around you. */
    val want: String,
    /** Left out while the person hasn't said: the server then uses the place Today shows, or asks. */
    val where: IdeaWhereDto? = null,
    /** The ids already shown, at most 20: "Another idea" is the same request with one more. */
    val shown: List<String> = emptyList(),
    /** What this app can open (section 4). */
    val opens: List<String>,
    @Json(name = "device_time_zone") val deviceTimeZone: String,
    /** With `order` (contract 14, section 4.1): what was asked for, sent back as the last answer said it. */
    val words: String? = null,
    val by: String? = null,
    @Json(name = "most_cents") val mostCents: Int? = null,
    val avoid: List<String>? = null,
) {
    /** Without the place: this may end up in a crash report's words. */
    override fun toString(): String = "IdeaRequest(want=$want)"
}

/** Where the person said they are, for this answer only. It is never kept, logged or shown in an error. */
@JsonClass(generateAdapter = true)
data class IdeaWhereDto(
    /** `point`, `typed` or `picked`. */
    val kind: String,
    val latitude: Double? = null,
    val longitude: Double? = null,
    val text: String? = null,
    val id: String? = null,
) {
    override fun toString(): String = "IdeaWhereDto(kind=$kind)"
}

@JsonClass(generateAdapter = true)
data class IdeaAnswerDto(
    @Json(name = "as_of") val asOf: String? = null,
    @Json(name = "time_zone") val timeZone: String? = null,
    val want: String? = null,
    /** `idea`, `where`, `which`, `nothing`, `ask`, `sign_in` or `unavailable`; one this build doesn't know shows its message. */
    val state: String,
    /** "Lunch nearby". */
    val heading: String? = null,
    val near: IdeaNearDto? = null,
    val idea: IdeaDto? = null,
    /** Offer "Another idea". */
    val another: Boolean = false,
    val message: IdeaMessageDto? = null,
    /** With `nothing`: the nearest fit; [message] says why it doesn't fit. */
    val nearest: IdeaDto? = null,
    /** With `which`: the towns of that name. */
    val places: List<IdeaPlaceDto> = emptyList(),
    /** Under [places]: "Not here? Type the state too, or a ZIP code." */
    @Json(name = "places_line") val placesLine: String? = null,
    val actions: List<IdeaActionDto> = emptyList(),
    /** With `order`: what it looked for. It goes back unchanged, so the next one leaves out what they avoid too. */
    val asked: IdeaAskedDto? = null,
    /** With `ask`: Ask Pantopus opens by itself, with [message] over its empty box. */
    @Json(name = "at_once") val atOnce: Boolean = false,
) {
    override fun toString(): String = "IdeaAnswerDto(want=$want, state=$state)"
}

@JsonClass(generateAdapter = true)
data class IdeaAskedDto(
    val words: String? = null,
    /** "12:30", where they are. */
    val by: String? = null,
    @Json(name = "most_cents") val mostCents: Int? = null,
    val avoid: List<String>? = null,
) {
    /** What a person avoids is nobody else's business, a crash report's least of all. */
    override fun toString(): String = "IdeaAskedDto(hidden)"
}

@JsonClass(generateAdapter = true)
data class IdeaNearDto(
    /** "Near Vancouver, WA". */
    val label: String,
    /** `here`, `town`, `home` or `saved`. */
    val basis: String? = null,
)

@JsonClass(generateAdapter = true)
data class IdeaMessageDto(
    val title: String,
    val line: String? = null,
    /** "Used for this answer, then forgotten." */
    val note: String? = null,
)

@JsonClass(generateAdapter = true)
data class IdeaPlaceDto(
    val id: String,
    val label: String,
)

@JsonClass(generateAdapter = true)
data class IdeaDto(
    val id: String,
    /** `place`, `business`, `event`, `plan` or `task`. */
    val kind: String? = null,
    /** The picture: `food`, `coffee`, `park`, … */
    val look: String? = null,
    val title: String,
    /** "A café, about 0.4 miles away". */
    val line: String? = null,
    /** At most three: "Open until 3 PM". */
    val facts: List<String> = emptyList(),
    /** Where the facts come from: always shown when it is there; its credit is a licence condition. */
    val source: IdeaSourceDto? = null,
    @Json(name = "starts_at") val startsAt: String? = null,
    /** From then on it isn't true any more: it goes, also from a kept copy. */
    @Json(name = "hide_after") val hideAfter: String? = null,
    val link: String? = null,
    val actions: List<IdeaActionDto> = emptyList(),
    /** With `order`: what there is to know before "Check out". */
    val order: IdeaOrderDto? = null,
)

/** One order to look at (contract 14, section 4.2). It places nothing; every word and price is the server's. */
@JsonClass(generateAdapter = true)
data class IdeaOrderDto(
    val business: IdeaShopDto? = null,
    /** The shop's place it is for; its address is null where the shop hides it. */
    val location: IdeaShopPlaceDto? = null,
    val items: List<IdeaOrderItemDto> = emptyList(),
    /** "$12.40", or "From $6.25" where a choice comes first. The button says it, so it isn't drawn a second time. */
    @Json(name = "total_text") val totalText: String? = null,
    /** "With tax. You can add a tip on the next page." */
    @Json(name = "total_note") val totalNote: String? = null,
    /** "About 15 minutes once they accept". */
    @Json(name = "ready_line") val readyLine: String? = null,
    /** "We can't tell how long the way takes." */
    @Json(name = "by_line") val byLine: String? = null,
    /** "You're charged only if they say yes. They have 15 minutes to answer." */
    @Json(name = "answer_line") val answerLine: String? = null,
    /** "We can't check ingredients. Ask Pier Kitchen about allergies." */
    @Json(name = "care_line") val careLine: String? = null,
    @Json(name = "nothing_line") val nothingLine: String? = null,
)

@JsonClass(generateAdapter = true)
data class IdeaShopDto(
    val id: String? = null,
    val name: String = "",
)

@JsonClass(generateAdapter = true)
data class IdeaShopPlaceDto(
    val id: String? = null,
    val name: String? = null,
    val address: String? = null,
)

@JsonClass(generateAdapter = true)
data class IdeaOrderItemDto(
    val name: String = "",
    val quantity: Int = 1,
)

@JsonClass(generateAdapter = true)
data class IdeaSourceDto(
    val line: String? = null,
    val credit: String? = null,
    val url: String? = null,
)

/** A button (section 4.3). One of a kind this build doesn't know is left out. */
@JsonClass(generateAdapter = true)
data class IdeaActionDto(
    val kind: String,
    val label: String,
    /** `filled` or `plain`. */
    val style: String? = null,
    val link: String? = null,
    val url: String? = null,
    val text: String? = null,
    /** `directions`: the destination. */
    val name: String? = null,
    val address: String? = null,
    val latitude: Double? = null,
    val longitude: Double? = null,
)
