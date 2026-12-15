package app.pantopus.android.data.api.models.businesses

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * The payer's side of pay-links and the counter (`backend/routes/payLinks.js`). What the business does with them is in
 * [BusinessMoneyHubDto] and its neighbours.
 */

/** The business being paid, as its payment pages name it. */
@JsonClass(generateAdapter = true)
data class PayeeBusinessDto(
    val id: String,
    val name: String? = null,
    val username: String? = null,
    @Json(name = "logo_url") val logoUrl: String? = null,
    val verified: Boolean = false,
    val place: String? = null,
)

/** Why this person can't pay here, in the server's words (`own_business`…). */
@JsonClass(generateAdapter = true)
data class CheckoutRefusalDto(
    val state: String? = null,
    val text: String? = null,
)

/** `GET /api/pay-links/b/:username`: the counter, and whether it takes payments now. */
@JsonClass(generateAdapter = true)
data class CounterPageDto(
    val business: PayeeBusinessDto,
    val open: Boolean = false,
    @Json(name = "min_cents") val minCents: Int = 0,
    @Json(name = "max_cents") val maxCents: Int = 0,
    @Json(name = "tips_on") val tipsOn: Boolean = false,
    /** Set when this person can't pay here (their own business). */
    val checkout: CheckoutRefusalDto? = null,
) {
    /** The counter is open, and to this person. */
    val takesPayment: Boolean get() = open && checkout == null
}
