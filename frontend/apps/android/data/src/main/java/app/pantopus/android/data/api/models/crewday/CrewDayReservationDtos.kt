package app.pantopus.android.data.api.models.crewday

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// Reserving before a crew has said yes: a home agrees once to one or more exact offers, and gets one of them. Nothing is held or
// charged by it. Every sentence is the server's; a state this build doesn't know is drawn by its title and text.

/** `GET /api/crew-days/requests/:id/reservation`, and the answer to every change of it. */
@JsonClass(generateAdapter = true)
data class CrewDayReservationResponse(
    val reservation: CrewDayReservationDto = CrewDayReservationDto(),
    /** What became of a yes that came with its number. */
    @Json(name = "try") val tried: CrewDayTryDto? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayReservationDto(
    val can: CrewDayReserveCanDto = CrewDayReserveCanDto(),
    /** Why nothing can be reserved now. */
    val why: String? = null,
    /** How many days may be named at most. */
    val most: Int = 1,
    /** The home all of this is for. */
    @Json(name = "home_id") val homeId: String? = null,
    val homes: List<CrewDayReserveHomeDto> = emptyList(),
    val offers: List<CrewDayReserveOfferDto> = emptyList(),
    val mine: CrewDayMyReservationDto? = null,
    /** `make` and `change`, where the server takes a number for that yes; null from one that doesn't. */
    val tries: List<String>? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayReserveCanDto(
    val reserve: Boolean = false,
    /** To name several days and get one of them. */
    val match: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class CrewDayReserveHomeDto(
    @Json(name = "home_id") val homeId: String = "",
    val label: String = "",
)

@JsonClass(generateAdapter = true)
data class CrewDayReserveOfferDto(
    @Json(name = "offer_id") val offerId: String = "",
    val crew: CrewDayCrewDto? = null,
    @Json(name = "date_text") val dateText: String = "",
    @Json(name = "window_text") val windowText: String = "",
    @Json(name = "needs_text") val needsText: String? = null,
    /** What a rain date means before a yes: it is only offered. */
    @Json(name = "rain_text") val rainText: String? = null,
    val options: List<CrewDayReserveOptionDto> = emptyList(),
    @Json(name = "add_ons") val addOns: List<CrewDayReserveAddOnDto> = emptyList(),
    val works: CrewDayWorksDto? = null,
    val can: CrewDayReserveCanDto = CrewDayReserveCanDto(),
    val why: String? = null,
)

/** A price for this home, with tax, and an estimate with [taxAdded]; [suggested] is the one that fits what it said. */
@JsonClass(generateAdapter = true)
data class CrewDayReserveOptionDto(
    @Json(name = "option_id") val optionId: String = "",
    val label: String = "",
    @Json(name = "price_cents") val priceCents: Int = 0,
    @Json(name = "price_convention") val priceConvention: String? = null,
    val suggested: Boolean = false,
) {
    val taxAdded: Boolean get() = priceConvention == TAX_ADDED
}

@JsonClass(generateAdapter = true)
data class CrewDayReserveAddOnDto(
    val id: String = "",
    val label: String = "",
    @Json(name = "price_cents") val priceCents: Int? = null,
)

/** What a home agreed to, as it stands. */
@JsonClass(generateAdapter = true)
data class CrewDayMyReservationDto(
    val id: String = "",
    val mode: String = "",
    /** `open`, `assigned`, `visit` or `ended`. */
    val status: String = "",
    val title: String = "",
    val text: String? = null,
    /** What changed last, to read first. */
    @Json(name = "last_text") val lastText: String? = null,
    @Json(name = "home_id") val homeId: String? = null,
    val card: CrewDayReserveCardDto? = null,
    val alternatives: List<CrewDayAgreedDayDto> = emptyList(),
    @Json(name = "answer_by_text") val answerByText: String? = null,
    @Json(name = "ends_text") val endsText: String? = null,
    @Json(name = "booking_id") val bookingId: String? = null,
    val can: CrewDayMyReservationCanDto = CrewDayMyReservationCanDto(),
    @Json(name = "leave_text") val leaveText: String? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayMyReservationCanDto(
    val change: Boolean = false,
    val leave: Boolean = false,
    /** Its last week: the same choices and a new yes keep it. */
    val renew: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class CrewDayReserveCardDto(
    val label: String = "",
)

/** One day a home agreed to, or is about to: exactly these words, this work and this total. */
@JsonClass(generateAdapter = true)
data class CrewDayAgreedDayDto(
    @Json(name = "offer_id") val offerId: String = "",
    @Json(name = "crew_name") val crewName: String = "",
    @Json(name = "when_text") val whenText: String = "",
    @Json(name = "rain_text") val rainText: String? = null,
    @Json(name = "work_text") val workText: String? = null,
    @Json(name = "line_items") val lineItems: List<CrewDayLineDto> = emptyList(),
    /** Which of the offer's prices and extras it is, to change it later; null where the server doesn't say. */
    @Json(name = "option_id") val optionId: String? = null,
    @Json(name = "add_on_ids") val addOnIds: List<String>? = null,
    /** The total where the tax is in the price; with [taxAdded] it is never read, only [totalCents]. */
    @Json(name = "price_cents") val priceCents: Int? = null,
    @Json(name = "price_before_tax_cents") val priceBeforeTaxCents: Int? = null,
    @Json(name = "tax_cents") val taxCents: Int? = null,
    @Json(name = "total_cents") val totalCents: Int? = null,
    @Json(name = "price_convention") val priceConvention: String? = null,
    val first: Boolean = false,
    /** `possible`, `chosen`, `kept` or `over`. */
    val state: String? = null,
    @Json(name = "state_text") val stateText: String? = null,
    @Json(name = "consent_text") val consentText: String = "",
) {
    val taxAdded: Boolean get() = priceConvention == TAX_ADDED

    /** Every sum of this day is known: only then is it shown, and only then can it be agreed to. */
    val priced: Boolean
        get() = if (taxAdded) totalCents != null && taxCents != null && priceBeforeTaxCents != null else priceCents != null
}

@JsonClass(generateAdapter = true)
data class CrewDayReservePreviewResponse(
    val preview: CrewDayReservePreviewDto = CrewDayReservePreviewDto(),
)

/** The exact words before the yes. [version] goes back with it: the server takes no yes to other words. */
@JsonClass(generateAdapter = true)
data class CrewDayReservePreviewDto(
    val mode: String = "",
    val version: String = "",
    @Json(name = "consent_text") val consentText: String = "",
    val alternatives: List<CrewDayAgreedDayDto> = emptyList(),
) {
    /** There is a total for each of its days: without one there is nothing to say yes to. */
    val priced: Boolean get() = alternatives.all { it.priced }
}

/** On the request's own page, and in the list. */
@JsonClass(generateAdapter = true)
data class CrewDayReservationLineDto(
    val id: String = "",
    val status: String = "",
    val title: String = "",
    val text: String? = null,
    @Json(name = "booking_id") val bookingId: String? = null,
    @Json(name = "home_id") val homeId: String? = null,
    /** The offers it names, so that they don't stand below once more; null where the server doesn't say. */
    @Json(name = "offer_ids") val offerIds: List<String>? = null,
)

/** One day a home picks, with its price and extras. */
@JsonClass(generateAdapter = true)
data class CrewDayReservePickBody(
    @Json(name = "offer_id") val offerId: String,
    @Json(name = "option_id") val optionId: String,
    @Json(name = "add_on_ids") val addOnIds: List<String> = emptyList(),
    val first: Boolean = false,
)

/** The choice, to read its words; with [version], [consent] and a card it is the yes. */
@JsonClass(generateAdapter = true)
data class CrewDayReserveChoiceBody(
    val mode: String,
    @Json(name = "home_id") val homeId: String?,
    val options: List<CrewDayReservePickBody>,
    val version: String? = null,
    val consent: Boolean? = null,
    @Json(name = "setup_intent_id") val setupIntentId: String? = null,
    /** This very yes: however often it comes, it is done once. */
    @Json(name = "try_id") val tryId: String? = null,
)

/** Whose yes is asked about. */
@JsonClass(generateAdapter = true)
data class CrewDayReservationHomeBody(
    @Json(name = "home_id") val homeId: String?,
)
