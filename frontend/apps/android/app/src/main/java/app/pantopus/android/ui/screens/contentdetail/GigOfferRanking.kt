@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.contentdetail

import androidx.compose.runtime.Immutable
import app.pantopus.android.data.api.models.gigs.GigBidDto
import app.pantopus.android.data.api.models.gigs.GigCreator
import app.pantopus.android.data.api.models.gigs.GigScoredOfferDto
import java.util.Locale

/**
 * Render-only ranking metadata for one offer, keyed by bid id on the
 * gig-detail view-model. Present only when the owner's list came from
 * `GET /api/v2/gigs/:gigId/offers` (`backend/routes/offersV2.js:47`);
 * the `/bids` fallback leaves it empty.
 */
@Immutable
data class GigOfferRanking(
    val matchScore: Double? = null,
    val matchRank: Int? = null,
    val isRecommended: Boolean = false,
    val averageRating: Double? = null,
    val reviewCount: Int? = null,
)

private const val MAX_RATING = 5.0

/** Raw account or ranking totals are not evidence of a paid job, including when the total is zero. */
internal fun GigCreator.verifiedPaidCount(isNew: Boolean?): Int? {
    val count = paidTaskCount ?: return null
    return count.takeIf { it >= 0 && it == gigsCompleted && isNew == (it == 0) }
}

/** Recommendations compare everyone. A partial or legacy response still supplies manual offers and reviews. */
internal fun List<GigScoredOfferDto>.offerRankings(): Map<String, GigOfferRanking> {
    val ranked =
        all { offer ->
            val paid = offer.bidder?.verifiedPaidCount(offer.bidderIsNew) ?: return@all false
            val hasScore = offer.matchScore?.isFinite() == true && (offer.matchRank ?: 0) > 0
            hasScore && offer.isRecommended != null && offer.trustCapsule?.gigsCompleted == paid
        }
    return associate { offer ->
        offer.id to
            GigOfferRanking(
                matchScore = offer.matchScore.takeIf { ranked },
                matchRank = offer.matchRank.takeIf { ranked },
                isRecommended = ranked && offer.isRecommended == true,
                averageRating = offer.trustCapsule?.averageRating,
                reviewCount = offer.trustCapsule?.reviewCount,
            )
    }
}

private fun GigBidDto.paidHistory(): String? {
    val count = bidder?.verifiedPaidCount(bidderIsNew) ?: return null
    return if (count == 0) "New here" else "$count completed ${if (count == 1) "job" else "jobs"}"
}

/** Ratings and their denominators come from one source. The compact bid row draws its own star. */
internal fun GigBidDto.offerHistory(
    ranking: GigOfferRanking? = null,
    rowDrawsStar: Boolean = false,
): String? {
    val person = bidderIdentity()
    val count = (person?.reviewCount ?: ranking?.reviewCount)?.takeIf { it > 0 }
    val average = if (person?.reviewCount != null) person.averageRating else ranking?.averageRating
    val score = average?.takeIf { count != null && it in 1.0..MAX_RATING }?.let { String.format(Locale.US, "%.1f", it) }
    val reviews = count?.let { "$it review${if (it == 1) "" else "s"}" }
    val pieces =
        if (rowDrawsStar) {
            if (score == null) return null
            listOfNotNull(score, reviews, paidHistory())
        } else {
            listOfNotNull(paidHistory(), score?.let { "★ $it" }, reviews)
        }
    return pieces.takeIf { it.isNotEmpty() }?.joinToString(" · ")
}

/**
 * One-shot effect: a freshly minted public status link
 * (`POST /api/gigs/:gigId/share-status`). The screen copies [url] to the
 * clipboard and toasts, mirroring RN's `ETATracker` share button.
 */
@Immutable
data class GigLiveStatusEvent(
    val url: String,
)
