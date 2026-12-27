package app.pantopus.android.data.api.models.gigs

import app.pantopus.android.data.api.models.deals.EndedReservationDto
import app.pantopus.android.data.api.models.deals.HelperReservedDto
import app.pantopus.android.data.api.models.offers.BidDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * Envelope from `GET /api/gigs/:id/my-bid` — route
 * `backend/routes/gigs.js:7905`. `bid` is null when the signed-in viewer has
 * not bid on this gig.
 *
 * The row decodes into the existing
 * [app.pantopus.android.data.api.models.offers.BidDto] — the same shape My
 * Bids already renders — so gig detail and My Bids agree field-for-field on
 * status and counter state.
 */
@JsonClass(generateAdapter = true)
data class GigMyBidResponse(
    val bid: BidDto? = null,
    /** This person has suggested another price on this task, in whatever offer that was: it is allowed once. */
    @Json(name = "price_suggested") val priceSuggested: Boolean? = null,
    val reservation: HelperReservedDto? = null,
    @Json(name = "ended_reservation") val endedReservation: EndedReservationDto? = null,
)

/**
 * Lifecycle buckets for the viewer's own bid, shared by the view-model
 * gates. Mirrors iOS `ViewerBidStatus`.
 */
object ViewerBidStatus {
    /** The poster picked it and is on the payment step: nothing about it can change meanwhile, and nobody is booked yet. */
    const val PAYING = "pending_payment"

    /**
     * Statuses in which the bid is still live on the gig. Anything else
     * (`withdrawn`, `rejected`, `expired`) leaves the detail screen on its
     * normal "Place bid" path so the viewer can bid again.
     */
    val ACTIVE = setOf("pending", "countered", PAYING, "accepted")

    /**
     * Statuses the backend still lets the bidder edit or withdraw
     * (`backend/routes/gigs.js:4166` and `backend/routes/gigs.js:5440`).
     */
    val MUTABLE = setOf("pending", "countered")
}
