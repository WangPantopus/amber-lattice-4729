@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.business_profile

import app.pantopus.android.data.api.models.businessdiscovery.BusinessBookingPageDto
import app.pantopus.android.data.api.models.businessdiscovery.BusinessLiveMomentDto
import app.pantopus.android.data.api.models.businesses.BusinessTrustLineDto
import app.pantopus.android.data.api.models.rewards.GiftCardOfferDto
import app.pantopus.android.data.api.models.rewards.LoyaltySummaryDto
import app.pantopus.android.ui.screens.business_profile.storefront.StorefrontContent
import app.pantopus.android.ui.screens.businesses.ways.ServiceWay
import app.pantopus.android.ui.screens.saved_places.PendingSavePlace
import app.pantopus.android.ui.theme.PantopusIcon

// A10.6 — render-only models for the single-scroll Business Profile.
// B3.1 reshape: no more tabs. The view-model projects the backend detail
// (+ optional public + reviews) onto the section models below, which back
// both the populated frame and the newly-claimed + closed secondary frame.

/** Banner-header content (rendered through the shared `BizBannerHeader`). */
data class BusinessProfileHeader(
    val displayName: String,
    val handle: String?,
    val locality: String?,
    val isVerified: Boolean,
    /** Optional logo glyph; `null` falls back to initials from [displayName]. */
    val logoIcon: PantopusIcon? = null,
    val logoUrl: String? = null,
    val bannerUrl: String? = null,
)

/** Tint applied to a stat cell's value (and its leading star). */
enum class BusinessStatTint { Standard, Star, Business, Muted }

/** One cell in the stat strip — rating · jobs done · followers / "New". */
data class BusinessStatCell(
    val id: String,
    val value: String,
    val label: String,
    val leadingStar: Boolean = false,
    val tint: BusinessStatTint = BusinessStatTint.Standard,
)

/** Per-category accent. The lead category is tinted; the rest are neutral. */
enum class BusinessCategoryAccent { Business, Cleaning, Handyman, Pet, Neutral }

/** One category chip in the `CategoryRow`. */
data class BusinessCategoryChip(
    val id: String,
    val label: String,
    val icon: PantopusIcon?,
    val accent: BusinessCategoryAccent,
)

/** A trust chip under the About copy ("Bonded & insured", "Since 2019"). */
data class BusinessAboutChip(
    val id: String,
    val label: String,
    val icon: PantopusIcon,
)

/** Open / Closed status header for the Hours table + banner status chip. */
data class BusinessOpenState(
    val isOpen: Boolean,
    /** "Open now" / "Closed now". */
    val statusLabel: String,
    /** "Closes 6:00 PM" / "Opens tomorrow at 8:00 AM". */
    val statusDetail: String,
    /** Banner chip label: "Open now" / "Closed · opens 8 AM". */
    val chipLabel: String,
)

/** One Hours-table day row. */
data class BusinessHoursRow(
    val id: String,
    val dayLabel: String,
    val timeLabel: String,
    val isClosed: Boolean,
    val isToday: Boolean = false,
)

/** Service-area card content (a `MapPreview` + address summary + directions). */
data class BusinessServiceArea(
    val title: String,
    val detail: String?,
    val serviceArea: String?,
    val latitude: Double?,
    val longitude: Double?,
    /** The point is only near the place: a home-based business's, or one nobody comes to, whose street isn't told. */
    val isApproximate: Boolean = false,
) {
    val hasCoordinates: Boolean
        get() = latitude != null && longitude != null

    /** Directions go to an exact point only, never to the area around a home or a place nobody comes to. */
    val offersDirections: Boolean
        get() = hasCoordinates && !isApproximate
}

/** One priced service offering. */
data class BusinessServiceRow(
    val id: String,
    val name: String,
    val detail: String?,
    val priceLabel: String,
    val unit: String? = null,
    val icon: PantopusIcon = PantopusIcon.Tag,
    /** The viewer can ask for a quote on it (Wave C). */
    val quotable: Boolean = false,
    /** The viewer can book it in this app (Wave C): "Book" takes the place of "Ask for a quote". */
    val booking: BusinessServiceBooking? = null,
    /** What its business lets customers do with it, in place of both buttons; empty where it chose nothing more. */
    val ways: List<ServiceWay> = emptyList(),
    /** Its photo, where the business gave it one. */
    val imageUrl: String? = null,
)

/** Where a service's times are, and what it costs to book one, in the server's words. */
data class BusinessServiceBooking(
    val pageSlug: String,
    val eventTypeSlug: String,
    val payText: String? = null,
)

/** Tint role for a "Recent work" gallery tile placeholder. */
enum class BusinessGalleryTint { Primary, Success, Slate, Deep }

/** One "Recent work" gallery item (maps to the `GalleryStrip` primitive). */
data class BusinessGalleryItem(
    val id: String,
    val label: String?,
    val tint: BusinessGalleryTint = BusinessGalleryTint.Slate,
    val imageUrl: String? = null,
    val moreCount: Int? = null,
)

/** Rating histogram summary for the Reviews section. */
data class BusinessReviewSummary(
    val average: Double,
    val count: Int,
    /** Five fractions in `0..1`, ordered 5★→1★; null when they aren't known, which shows no bars. */
    val distribution: List<Double>?,
    /** How many came from people who paid the business through Pantopus; 0 says nothing (Wave C). */
    val paidCustomers: Int = 0,
)

/** One review card. */
data class BusinessReviewCard(
    val id: String,
    val reviewerName: String,
    val reviewerAvatarUrl: String?,
    val rating: Int,
    val body: String,
    val timestamp: String,
    val verified: Boolean = false,
    /** The business's published reply; `null` until it answers. */
    val ownerReply: String? = null,
    /** The "Paid customer" mark (Wave C). */
    val paidCustomer: Boolean = false,
    /** Set when the review can be reported. */
    val reportId: String? = null,
    val photos: List<String> = emptyList(),
)

/**
 * Where the Reviews section's own read stands. The page never waits for it, and the section doesn't say
 * "No reviews yet" until a read has said so.
 */
sealed interface BusinessReviewsRead {
    /** The first read is out and there is nothing to show yet. */
    data object Loading : BusinessReviewsRead

    /** The rows are the last answer (a refused read leaves none); another read may be out behind them. */
    data object Loaded : BusinessReviewsRead

    /** The first read failed, so there are no rows. [message] says why; the section offers a retry. */
    data class Failed(val message: String) : BusinessReviewsRead

    /** A later read failed. The rows from [shownAt] (wall clock) stay, and the section offers a retry. */
    data class RefreshFailed(val shownAt: Long) : BusinessReviewsRead
}

/** The sticky bottom dock. Primary is "Contact" (message) unless the business is booked or asked for a quote (Wave C). */
data class BusinessActionDock(
    /** Ghost button beside Contact; `null` shows Contact alone. */
    val secondary: Secondary?,
    /** Closed note; `null` when open. */
    val note: String?,
) {
    enum class Secondary { Book, Call }
}

/** One of a business's places besides its main one. */
data class BusinessOtherLocation(
    val id: String,
    /** "Eastside shop". */
    val name: String,
    val place: BusinessServiceArea,
    /** Its own number; the main place's is on the dock's Call. */
    val phoneNumber: String?,
    val status: BusinessOpenState?,
    val hours: List<BusinessHoursRow>,
    val holidayHours: List<BusinessHolidayRow>,
)

/** Render-ready payload emitted by [BusinessProfileViewModel]. */
data class BusinessProfileContent(
    val businessId: String,
    val header: BusinessProfileHeader,
    val stats: List<BusinessStatCell>,
    val categories: List<BusinessCategoryChip>,
    /** Every category it named, as saved: what it can be endorsed for. */
    val allCategories: List<String> = emptyList(),
    val about: String?,
    val aboutChips: List<BusinessAboutChip>,
    val status: BusinessOpenState?,
    val hours: List<BusinessHoursRow>,
    /** The coming days whose hours aren't the week's (30 days ahead), soonest first. */
    val holidayHours: List<BusinessHolidayRow> = emptyList(),
    val serviceArea: BusinessServiceArea?,
    /** Where else it is, under its main place; empty with one location. */
    val otherLocations: List<BusinessOtherLocation> = emptyList(),
    /** Where its services can be had by walking in, each with its hours; its main place too. */
    val walkInPlaces: List<BusinessOtherLocation> = emptyList(),
    val services: List<BusinessServiceRow>,
    val gallery: List<BusinessGalleryItem>,
    val reviewSummary: BusinessReviewSummary?,
    val reviews: List<BusinessReviewCard>,
    val reviewsRead: BusinessReviewsRead = BusinessReviewsRead.Loaded,
    val dock: BusinessActionDock,
    val savedPlace: PendingSavePlace? = null,
    val isNewlyClaimed: Boolean,
    val phoneNumber: String?,
    val websiteUrl: String?,
    val viewerIsOwner: Boolean,
    /** The server says customers can ask this business for a quote, and the viewer doesn't work for it (Wave C). */
    val canAskForQuote: Boolean = false,
    /** Where the viewer books its times in this app (Wave C): the booking page of its first service that has them; null: nowhere. */
    val bookingPageSlug: String? = null,
    /** The business's public page (web `/b/:username`) is live, so Share can hand out that link. */
    val hasPublicPage: Boolean = false,
    /** P1: licence, bond and insurance from the linked official record; null draws nothing. */
    val trust: BusinessTrustCard? = null,
    /** On the business's team (the owner included): no customer's buttons (Book, Ask for a quote, Message, Follow). */
    val viewerOnTeam: Boolean = false,
    /** Its newest live Business Moments this person may see (the business map's card, CONTRACT 11). */
    val liveMoments: List<BusinessLiveMomentDto> = emptyList(),
    /** Its booking page while customers can book it (CONTRACT 11); null for its own team. */
    val bookingPage: BusinessBookingPageDto? = null,
    /** What can be ordered from this page (Wave D), in place of the Services list; null while it takes no orders. */
    val storefront: StorefrontContent? = null,
    /** Its punch card, with how far this person has come (Wave 1); null while it has none on. */
    val punchCard: LoyaltySummaryDto? = null,
    /** It sells gift cards to this person; null for its own team, and while gift cards are off. */
    val giftCards: GiftCardOfferDto? = null,
)

/** P1's card: each official line with its state, and the record's source and date. */
data class BusinessTrustCard(
    val lines: List<BusinessTrustLineDto>,
    val source: String?,
    val checkedOn: String?,
)

/** Observed UI state for the Business Profile screen. */
sealed interface BusinessProfileUiState {
    data object Loading : BusinessProfileUiState

    data class Loaded(val content: BusinessProfileContent) : BusinessProfileUiState

    data object NotFound : BusinessProfileUiState

    data class Error(val message: String) : BusinessProfileUiState
}

/** The customer's pills under the stats: what each needs to show, and nothing for the business's own team. */
data class BusinessProfileActions(
    /** Whether the viewer follows it; null until it's known, and for its team, which draws no button. */
    val following: Boolean? = null,
    /** Its counter takes payments now, and from this viewer. */
    val canPay: Boolean = false,
)
