@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.owner_dashboard

import app.pantopus.android.data.api.models.businesses.BusinessAccessDto
import app.pantopus.android.data.api.models.businesses.BusinessActionQueueDto
import app.pantopus.android.data.api.models.businesses.BusinessMoneyHubDto
import app.pantopus.android.data.api.models.businesses.BusinessPermission
import app.pantopus.android.ui.screens.business_profile.BusinessProfileContent
import app.pantopus.android.ui.screens.businesses.insights.TrendDirection
import app.pantopus.android.ui.theme.PantopusIcon

// A10.7 — render-only models for the single-business owner dashboard, the
// owner-facing twin of A10.6. The shared business truth lives in
// [BusinessOwnerContent.publicProfile] (the exact A10.6 render reused by the
// preview frame and read by the owner frame); the rest are owner-only
// overlays (live status, insight tiles, profile strength, review replies).
// Mirrors iOS `BusinessOwnerContent.swift`.

/** One "This week" insight tile — views / saves / contacts, optional delta. */
data class OwnerInsightTile(
    val id: String,
    val icon: PantopusIcon,
    val value: String,
    val label: String,
    /** Week-over-week delta ("18%"); `null` renders no trend pill. */
    val delta: String? = null,
    /** Which way [delta] points (Wave F); an older server's tiles only ever rise. */
    val deltaDirection: TrendDirection = TrendDirection.Up,
    /** A plain line under the label (Wave F: "All-time · +3 new"); `null` draws nothing. */
    val note: String? = null,
    /** What TalkBack reads (Wave F); `null` reads the value, label and delta. */
    val spoken: String? = null,
)

/** One checklist row in the profile-strength card. */
data class OwnerStrengthStep(
    val id: String,
    val label: String,
    val done: Boolean,
    /** Inline CTA label on a pending step ("Add"); `null` on done steps. */
    val ctaLabel: String? = null,
)

/** Profile-strength card content: a percentage + caption + completion list. */
data class OwnerProfileStrength(
    val percent: Int,
    val caption: String,
    val steps: List<OwnerStrengthStep>,
)

/** One recent review in the owner frame; [reply] non-null = already answered. */
data class OwnerReviewItem(
    val id: String,
    val reviewerName: String,
    val reviewerAvatarUrl: String?,
    /** Relative time + service context ("2d · Deep clean"). */
    val meta: String,
    val rating: Int,
    val body: String,
    /** The owner's reply, if sent. `null` → show the reply composer. */
    val reply: String? = null,
    /** They paid the business through Pantopus before writing (Wave C). */
    val paidCustomer: Boolean = false,
    val photos: List<String> = emptyList(),
)

/**
 * First-50 "Founding Business" offer banner. Present only when the offer is
 * still active, this business has not already claimed a slot, and the owner
 * has not dismissed the banner — the same three-way gate RN applies
 * (`src/app/businesses/[id]/index.tsx:108-119`).
 */
data class OwnerFoundingOffer(
    /** `slots_remaining` from `GET /api/businesses/founding-offer/status`. */
    val slotsRemaining: Int,
    /** True while `POST …/founding-offer/claim` is in flight. */
    val isClaiming: Boolean = false,
)

/**
 * Top-level content for the owner dashboard. [publicProfile] is the A10.6
 * render reused verbatim by the preview frame and read by the owner frame's
 * shared sections, so the two frames always describe one business.
 */
data class BusinessOwnerContent(
    val businessId: String,
    val isLive: Boolean,
    val editedMeta: String,
    val insights: List<OwnerInsightTile>,
    /** The strip's second row ([weekTiles]): what got done, what came in, who came back. Empty draws no row. */
    val week: List<OwnerInsightTile> = emptyList(),
    val profileStrength: OwnerProfileStrength,
    /** Section-header affordance on Reviews ("2 to reply"); `null` when none. */
    val reviewsToReplyLabel: String?,
    val reviews: List<OwnerReviewItem>,
    val publicProfile: BusinessProfileContent,
    /** `POST /api/businesses/:businessId/posts` requires `profile.edit`, so only that permission offers it. */
    val canPostAsBusiness: Boolean = false,
    /** Founding-business offer banner; `null` renders nothing. */
    val foundingOffer: OwnerFoundingOffer? = null,
    /**
     * Drives the header chip: "Business · Verified" only when verified,
     * otherwise the "Not verified" state the My businesses card shows.
     */
    val isVerified: Boolean = false,
    /**
     * What `GET /:businessId/dashboard` says this person may do. Every control on this screen follows it, and the
     * default allows nothing.
     */
    val access: BusinessAccessDto = BusinessAccessDto(),
    /** `GET /:businessId/money` (Wave A): the "Money" row shows when it says `can_view`; null until it answers. */
    val money: BusinessMoneyHubDto? = null,
    /**
     * Wave F: the 7-day insights answered in the v2 shape (`business_insights_v2` on). Only then do the Insights
     * entries, the queue pills and the Customers row show, so with the switch off the dashboard is exactly as before.
     */
    val insightsV2: Boolean = false,
    /** Wave F: what waits on the business now; the pills draw only for counts above zero. */
    val actionQueue: BusinessActionQueueDto? = null,
    /** Wave D: the server runs pickup orders for this business, so its team's Orders row is drawn. */
    val takesOrders: Boolean = false,
    /** People can place pickup orders with it now, so the week says how many were completed, none included. */
    val orderingOn: Boolean = false,
    /** Wave D: orders waiting to be accepted, from the dashboard's own read; the pill needs no Insights permission for it. */
    val pendingOrders: Int = 0,
    /** Wave F: "47 people all-time · 3 new in the last 7 days" under the Customers row; null until known. */
    val customersSummary: String? = null,
) {
    fun allows(permission: String): Boolean = access.allows(permission)

    /** Wave F: the Insights screen and the Customers row open for `insights.view` once the server speaks v2. */
    val showsInsightsScreen: Boolean get() = insightsV2 && allows(BusinessPermission.INSIGHTS_VIEW)

    /** Wave D: the live order queue opens for this person. */
    val showsOrders: Boolean get() = takesOrders && allows(BusinessPermission.ORDERS_MANAGE)

    /** What waits on the business: the Insights answer for who may read it, and new orders for who works them. */
    val waiting: BusinessActionQueueDto?
        get() {
            val queue = actionQueue?.takeIf { insightsV2 && allows(BusinessPermission.INSIGHTS_VIEW) } ?: BusinessActionQueueDto()
            return queue.copy(pendingOrders = pendingOrders.takeIf { showsOrders }).takeIf { it.hasPending }
        }

    /**
     * [publicProfile] for the preview frame, with the replies this dashboard holds: the public read comes from
     * before a reply saved here, and the preview shows what neighbors see now.
     */
    val previewProfile: BusinessProfileContent
        get() =
            publicProfile.copy(
                reviews =
                    publicProfile.reviews.map { card ->
                        val reply = reviews.firstOrNull { it.id == card.id }?.reply
                        if (reply != null) card.copy(ownerReply = reply) else card
                    },
            )

    /** Returns a copy with [reply] set on the review matching [reviewId]. */
    fun applyingReply(
        reply: String,
        reviewId: String,
    ): BusinessOwnerContent {
        val updated =
            reviews.map { review ->
                if (review.id == reviewId) review.copy(reply = reply) else review
            }
        val pending = updated.count { it.reply == null }
        return copy(
            reviews = updated,
            reviewsToReplyLabel = if (pending > 0) "$pending to reply" else null,
        )
    }
}

/** Observed UI state for the owner dashboard. */
sealed interface BusinessOwnerUiState {
    data object Loading : BusinessOwnerUiState

    data class Loaded(val content: BusinessOwnerContent) : BusinessOwnerUiState

    data object NotFound : BusinessOwnerUiState

    /** [refused]: the business said this person isn't on its team, not that the read failed. */
    data class Error(val message: String, val refused: Boolean = false) : BusinessOwnerUiState
}
