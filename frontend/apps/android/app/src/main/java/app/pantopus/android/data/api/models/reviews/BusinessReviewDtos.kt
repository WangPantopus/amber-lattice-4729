package app.pantopus.android.data.api.models.reviews

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// Reviews of a business by the people who paid it (Wave C, December 8, 2026): `backend/routes/reviews.js`. The server
// decides who may review what; the app sends back what it was given.

/** One visit this person can review at a business now. */
@JsonClass(generateAdapter = true)
data class ReviewableDto(
    /** Sent back as it came with the rating; its value is the id of the invoice, booking or quote. */
    val post: Map<String, Any?>? = null,
    /** "How was Marlow & Co.?" */
    val prompt: String? = null,
    /** "You paid $320.00 on Dec 3" */
    @Json(name = "detail_text") val detailText: String? = null,
    /** They paid the business through Pantopus for this: the review is marked as a paying customer's. */
    @Json(name = "paid_customer") val paidCustomer: Boolean = false,
) {
    /** The id of what it is for, to find its card in a chat; null when the server's `post` can't be read. */
    val aboutId: String? get() = post?.values?.singleOrNull() as? String
}

/** This person's newest review of the business. */
@JsonClass(generateAdapter = true)
data class MyBusinessReviewDto(
    val id: String? = null,
    val rating: Int? = null,
    @Json(name = "created_at") val createdAt: String? = null,
    /** It is marked as a paying customer's. */
    @Json(name = "paid_customer") val paidCustomer: Boolean = false,
)

/** `GET /api/reviews/eligible?business_id=`. */
@JsonClass(generateAdapter = true)
data class ReviewEligibilityDto(
    @Json(name = "business_id") val businessId: String? = null,
    val eligible: List<ReviewableDto> = emptyList(),
    @Json(name = "my_review") val myReview: MyBusinessReviewDto? = null,
)

/** The business's numbers after a review. */
@JsonClass(generateAdapter = true)
data class ReviewedBusinessDto(
    val id: String? = null,
    @Json(name = "average_rating") val averageRating: Double? = null,
    @Json(name = "review_count") val reviewCount: Int? = null,
)

/** `POST /api/reviews` for a business: the saved review's id and the business's new numbers. */
@JsonClass(generateAdapter = true)
data class BusinessReviewSavedDto(
    val review: MyBusinessReviewDto? = null,
    val business: ReviewedBusinessDto? = null,
)

/** `POST /api/upload/review-media/{reviewId}`: the review's photos now. */
@JsonClass(generateAdapter = true)
data class ReviewMediaResponse(
    @Json(name = "media_urls") val mediaUrls: List<String>? = null,
)

/** Body for `POST /api/reviews/{id}/report`. */
@JsonClass(generateAdapter = true)
data class ReportReviewRequest(
    val reason: String,
    val details: String? = null,
)

/** `POST /api/reviews/{id}/report`. */
@JsonClass(generateAdapter = true)
data class ReportReviewResponse(
    val message: String? = null,
    @Json(name = "already_reported") val alreadyReported: Boolean? = null,
)
