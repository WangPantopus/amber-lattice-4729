package app.pantopus.android.data.api.models.crewday

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// A street where each home says for itself which offers work for it (the server's `pool`). None of it is there while that is off.

/** What this home said to an offer: free, and without booking anything. */
@JsonClass(generateAdapter = true)
data class CrewDayWorksDto(
    val yes: Boolean = false,
    val first: Boolean = false,
    /** `listed` has [priceCents]; `asked` is priced by the crew later. */
    @Json(name = "price_state") val priceState: String = "",
    @Json(name = "price_cents") val priceCents: Int? = null,
    @Json(name = "option_label") val optionLabel: String? = null,
    val text: String? = null,
)

/** The listed price for a home like this one, before it says anything. */
@JsonClass(generateAdapter = true)
data class CrewDayPriceForMeDto(
    val cents: Int = 0,
    val label: String? = null,
)

/** On a request whose street decides home by home. */
@JsonClass(generateAdapter = true)
data class CrewDayPoolDto(
    val text: String = "",
    /** To a crew: for how many days its offer may stand there. */
    val days: CrewDayOfferDaysDto? = null,
)

@JsonClass(generateAdapter = true)
data class CrewDayOfferDaysDto(
    val least: Int = 3,
    val usual: Int = 14,
)

/** Only what is said goes out: [on] for the yes or taking it back, [first] for the first choice. */
@JsonClass(generateAdapter = true)
data class CrewDayWorksBody(
    val on: Boolean? = null,
    val first: Boolean? = null,
)
