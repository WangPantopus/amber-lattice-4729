package app.pantopus.android.data.reviews

import app.pantopus.android.data.api.models.profile.GigReviewsResponse
import app.pantopus.android.data.api.models.reviews.BusinessReviewSavedDto
import app.pantopus.android.data.api.models.reviews.CreateReviewBody
import app.pantopus.android.data.api.models.reviews.CreateReviewResponse
import app.pantopus.android.data.api.models.reviews.MyPendingReviewsResponse
import app.pantopus.android.data.api.models.reviews.ReportReviewRequest
import app.pantopus.android.data.api.models.reviews.ReportReviewResponse
import app.pantopus.android.data.api.models.reviews.ReviewEligibilityDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.ReviewsApi
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Thin wrapper around [ReviewsApi]. P3.4 Leave Review uses this to
 * post a review on a completed gig.
 */
@Singleton
class ReviewsRepository
    @Inject
    constructor(
        private val api: ReviewsApi,
    ) {
        suspend fun create(body: CreateReviewBody): NetworkResult<CreateReviewResponse> = safeApiCall { api.create(body) }

        /** `GET /api/reviews/my-pending` — gigs awaiting the caller's review. */
        suspend fun myPending(): NetworkResult<MyPendingReviewsResponse> = safeApiCall { api.myPending() }

        /** What this person can review at a business now (Wave C). */
        suspend fun eligible(businessId: String): NetworkResult<ReviewEligibilityDto> = safeApiCall { api.eligible(businessId) }

        /** Posts a review of a business; [post] is what [eligible] gave for it, sent back as it came. */
        suspend fun reviewBusiness(
            post: Map<String, Any?>,
            rating: Int,
            comment: String?,
        ): NetworkResult<BusinessReviewSavedDto> =
            safeApiCall {
                val about = post.mapNotNull { (key, value) -> value?.let { key to it } }
                api.reviewBusiness(about.toMap() + listOfNotNull("rating" to rating, comment?.let { "comment" to it }))
            }

        /** A business's review numbers: each star's count, and how many came from paid customers. */
        suspend fun numbers(userId: String): NetworkResult<GigReviewsResponse> = safeApiCall { api.userReviews(userId, limit = 1) }

        suspend fun report(
            reviewId: String,
            reason: String,
            details: String?,
        ): NetworkResult<ReportReviewResponse> = safeApiCall { api.report(reviewId, ReportReviewRequest(reason, details)) }
    }
