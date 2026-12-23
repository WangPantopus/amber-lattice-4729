package app.pantopus.android.data.api.models.businesses

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/** `POST /api/public/guest-claim` and its preview. The token opens someone's receipt, so it is only ever sent in a body. */
@JsonClass(generateAdapter = true)
data class GuestClaimRequest(
    @Json(name = "claim_token") val claimToken: String,
) {
    override fun toString(): String = "GuestClaimRequest(claimToken=hidden)"
}

/** What a "Save to Pantopus" link would save: something paid without an account. */
@JsonClass(generateAdapter = true)
data class GuestClaimPreviewDto(
    /** `open`, or `claimed` once an account has it. */
    val status: String? = null,
    val kind: String? = null,
    val business: GuestClaimBusinessDto? = null,
    @Json(name = "amount_text") val amountText: String? = null,
    @Json(name = "paid_text") val paidText: String? = null,
    val title: String? = null,
)

/** The purchase, now in the account. [link] is one of the app's own addresses. */
@JsonClass(generateAdapter = true)
data class GuestClaimDto(
    val kind: String? = null,
    val id: String? = null,
    val already: Boolean = false,
    val text: String? = null,
    val business: GuestClaimBusinessDto? = null,
    val link: String? = null,
    val review: PaidReviewDto? = null,
)

@JsonClass(generateAdapter = true)
data class GuestClaimBusinessDto(
    val id: String? = null,
    val name: String? = null,
    val username: String? = null,
    @Json(name = "logo_url") val logoUrl: String? = null,
)
