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
    /** `eat`, `do`, `done`, `friends`, or `around` for the card on Around you. */
    val want: String,
    /** Left out while the person hasn't said: the server then uses the place Today shows, or asks. */
    val where: IdeaWhereDto? = null,
    /** The ids already shown, at most 20: "Another idea" is the same request with one more. */
    val shown: List<String> = emptyList(),
    /** What this app can open (section 4). */
    val opens: List<String>,
    @Json(name = "device_time_zone") val deviceTimeZone: String,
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
    val actions: List<IdeaActionDto> = emptyList(),
) {
    override fun toString(): String = "IdeaAnswerDto(want=$want, state=$state)"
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
