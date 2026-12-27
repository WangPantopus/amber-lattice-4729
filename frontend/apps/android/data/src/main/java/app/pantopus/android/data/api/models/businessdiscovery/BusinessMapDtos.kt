package app.pantopus.android.data.api.models.businessdiscovery

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * The business map (founder, 2026-12-09), shapes of the build contract's sections 5 to 8
 * (`docs/product/business-discovery-map/CONTRACT.md`). Every field the apps don't need to draw is left out.
 */

/** `GET /api/businesses/map` with `listings=1` (CONTRACT 5). Without `listings=1` the answer is today's. */
@JsonClass(generateAdapter = true)
data class BusinessMapResponse(
    @Json(name = "markers") val markers: List<BusinessMapMarker> = emptyList(),
    @Json(name = "count") val count: Int = 0,
    /** `pins`, `cells` or `zoom_in`: the server's to pick; the app draws what it is given. */
    @Json(name = "listings_mode") val listingsMode: String? = null,
    @Json(name = "listings") val listings: List<BusinessMapListing> = emptyList(),
    @Json(name = "cells") val cells: List<BusinessMapCell> = emptyList(),
    @Json(name = "listings_total") val listingsTotal: Int = 0,
    @Json(name = "listings_truncated") val listingsTruncated: Boolean = false,
    /** The first look at a place: some of its shops are still being read. Ask again in a moment. */
    @Json(name = "listings_pending") val listingsPending: Boolean = false,
    @Json(name = "release") val release: String? = null,
    @Json(name = "attribution") val attribution: String? = null,
)

/** A business on Pantopus, as today's map answers it, plus the listing it claimed and its group. */
@JsonClass(generateAdapter = true)
data class BusinessMapMarker(
    @Json(name = "business_user_id") val businessUserId: String,
    @Json(name = "username") val username: String? = null,
    @Json(name = "name") val name: String? = null,
    @Json(name = "profile_picture_url") val profilePictureUrl: String? = null,
    @Json(name = "latitude") val latitude: Double? = null,
    @Json(name = "longitude") val longitude: Double? = null,
    @Json(name = "categories") val categories: List<String> = emptyList(),
    @Json(name = "average_rating") val averageRating: Double? = null,
    @Json(name = "review_count") val reviewCount: Int = 0,
    @Json(name = "is_open_now") val isOpenNow: Boolean? = null,
    @Json(name = "verified") val verified: Boolean = false,
    @Json(name = "listing_id") val listingId: String? = null,
    @Json(name = "group") val group: String? = null,
    /** How many live Business Moments the caller may see (CONTRACT 11); 0 while Moments are off for them. */
    @Json(name = "active_moment_count") val activeMomentCount: Int = 0,
    /** The newest of them, or null. */
    @Json(name = "latest_moment") val latestMoment: BusinessLiveMomentDto? = null,
    /** Wave D: what it sells that fits the search (`q`), at most three; null without one, or from an older server. */
    @Json(name = "matched_items") val matchedItems: List<MatchedItemDto>? = null,
)

/**
 * A live Business Moment (Wave B) as the business map shows it (CONTRACT 11): on a marker (`latest_moment`, with
 * [actionLabel]) and on a business's public profile (`active_moments`, with the hydrated [action]).
 */
@JsonClass(generateAdapter = true)
data class BusinessLiveMomentDto(
    @Json(name = "id") val id: String,
    /** photo, video or text. */
    @Json(name = "kind") val kind: String = "photo",
    @Json(name = "thumbnail_url") val thumbnailUrl: String? = null,
    @Json(name = "caption") val caption: String? = null,
    @Json(name = "text") val text: String? = null,
    /** A text Moment's colour (teal, sky, green, amber, rose, slate). */
    @Json(name = "background") val background: String? = null,
    @Json(name = "expires_at") val expiresAt: String,
    @Json(name = "action_label") val actionLabel: String? = null,
    @Json(name = "action") val action: BusinessLiveMomentActionDto? = null,
) {
    /** One line for the card: the caption, or a text Moment's words. */
    val line: String? get() = caption?.takeIf { it.isNotBlank() } ?: text?.takeIf { it.isNotBlank() }

    /** The action chip's words while its target is open. */
    val chip: String? get() = actionLabel ?: action?.takeIf { it.status == "active" }?.label
}

/** A live Business Moment's action chip, as the Moments viewer reads it (only its words and state are drawn here). */
@JsonClass(generateAdapter = true)
data class BusinessLiveMomentActionDto(
    @Json(name = "label") val label: String? = null,
    @Json(name = "status") val status: String? = null,
)

/** A business's booking page while customers can book it (CONTRACT 11). */
@JsonClass(generateAdapter = true)
data class BusinessBookingPageDto(
    @Json(name = "enabled") val enabled: Boolean = false,
    @Json(name = "slug") val slug: String,
    @Json(name = "bookable_service_count") val bookableServiceCount: Int = 0,
    /** How many of them take no money to book; 0 from an older server. */
    @Json(name = "free_service_count") val freeServiceCount: Int = 0,
)

/** A catalog listing not claimed yet: a pin (CONTRACT 5). */
@JsonClass(generateAdapter = true)
data class BusinessMapListing(
    @Json(name = "id") val id: String,
    @Json(name = "name") val name: String = "",
    @Json(name = "group") val group: String? = null,
    @Json(name = "category") val category: String? = null,
    @Json(name = "lat") val lat: Double,
    @Json(name = "lng") val lng: Double,
    /** True, false, or null when the hours aren't known: never guessed. */
    @Json(name = "open_now") val openNow: Boolean? = null,
    @Json(name = "brand") val brand: String? = null,
)

/** How many businesses one map cell holds; the bubble stands at [lat], [lng]. */
@JsonClass(generateAdapter = true)
data class BusinessMapCell(
    @Json(name = "cell") val cell: String,
    @Json(name = "lat") val lat: Double,
    @Json(name = "lng") val lng: Double,
    @Json(name = "count") val count: Int,
)

/** `GET /api/businesses/listings/:id` (CONTRACT 6). */
@JsonClass(generateAdapter = true)
data class BusinessListingResponse(
    @Json(name = "listing") val listing: BusinessListingDetail,
    @Json(name = "attribution") val attribution: String? = null,
)

@JsonClass(generateAdapter = true)
data class BusinessListingDetail(
    @Json(name = "id") val id: String,
    @Json(name = "name") val name: String = "",
    @Json(name = "brand") val brand: String? = null,
    @Json(name = "group") val group: String? = null,
    @Json(name = "category") val category: String? = null,
    @Json(name = "street") val street: String? = null,
    @Json(name = "city") val city: String? = null,
    @Json(name = "state") val state: String? = null,
    @Json(name = "zipcode") val zipcode: String? = null,
    @Json(name = "lat") val lat: Double? = null,
    @Json(name = "lng") val lng: Double? = null,
    @Json(name = "serves_area") val servesArea: Boolean = false,
    @Json(name = "phone_e164") val phoneE164: String? = null,
    @Json(name = "website") val website: String? = null,
    @Json(name = "socials") val socials: Map<String, Any?>? = null,
    @Json(name = "open_now") val openNow: Boolean? = null,
    @Json(name = "open_line") val openLine: String? = null,
    @Json(name = "official_lines") val officialLines: List<BusinessOfficialLine> = emptyList(),
    @Json(name = "source_label") val sourceLabel: String? = null,
    @Json(name = "source_date") val sourceDate: String? = null,
    @Json(name = "claim_candidate_id") val claimCandidateId: String? = null,
    @Json(name = "claimed_by") val claimedBy: BusinessListingClaimedBy? = null,
)

/** One official line: only on an exact tie to the record, with its source and date. */
@JsonClass(generateAdapter = true)
data class BusinessOfficialLine(
    @Json(name = "label") val label: String,
    @Json(name = "value") val value: String,
    @Json(name = "source_label") val sourceLabel: String? = null,
    @Json(name = "checked_on") val checkedOn: String? = null,
)

/** The business that claimed the listing: the app opens its page instead. */
@JsonClass(generateAdapter = true)
data class BusinessListingClaimedBy(
    @Json(name = "business_user_id") val businessUserId: String,
    @Json(name = "username") val username: String? = null,
)

/** `GET /api/businesses/search` with `listings=1` (CONTRACT 7): today's `results` and the listings under them. */
@JsonClass(generateAdapter = true)
data class BusinessMapSearchResponse(
    @Json(name = "results") val results: List<BusinessDiscoveryItem> = emptyList(),
    @Json(name = "listings") val listings: List<BusinessSearchListing> = emptyList(),
    @Json(name = "listings_total") val listingsTotal: Int = 0,
    @Json(name = "listings_page") val listingsPage: Int = 1,
    @Json(name = "listings_has_more") val listingsHasMore: Boolean = false,
    /** Some of the shops here are still being read, as the map's answer says it. */
    @Json(name = "listings_pending") val listingsPending: Boolean = false,
    /** Nothing where the person looked matched, so these are the closest that do. */
    @Json(name = "expanded_search") val expandedSearch: Boolean = false,
    @Json(name = "expanded_near") val expandedNear: BusinessMapNear? = null,
)

/** Where a widened search's closest match is; no point when that business keeps its address private or serves an area. */
@JsonClass(generateAdapter = true)
data class BusinessMapNear(
    @Json(name = "city") val city: String? = null,
    @Json(name = "state") val state: String? = null,
    @Json(name = "lat") val lat: Double? = null,
    @Json(name = "lng") val lng: Double? = null,
) {
    /** Said over a widened search's rows, on the map and in "Order, book & shop". */
    val words: String
        get() {
            val town = city?.trim().orEmpty()
            return "No matches right here — showing ${if (town.isEmpty()) "the closest" else "closest near $town"}"
        }
}

/** [BusinessMapNear.words] for a widened search, whether or not it says near where; null when nothing was widened. */
fun closestWords(
    expanded: Boolean,
    near: BusinessMapNear?,
): String? = if (expanded) (near ?: BusinessMapNear()).words else null

/** `GET /api/businesses/suggest`: instant typeahead across businesses, catalog listings, categories and addresses. */
@JsonClass(generateAdapter = true)
data class BusinessSuggestResponse(
    @Json(name = "suggestions") val suggestions: List<BusinessSuggestionDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class BusinessSuggestionDto(
    @Json(name = "kind") val kind: String = "listing",
    @Json(name = "id") val id: String = "",
    @Json(name = "title") val title: String = "",
    @Json(name = "subtitle") val subtitle: String? = null,
    @Json(name = "query_text") val queryText: String? = null,
    @Json(name = "business_user_id") val businessUserId: String? = null,
    @Json(name = "username") val username: String? = null,
    @Json(name = "listing_id") val listingId: String? = null,
    @Json(name = "group") val group: String? = null,
    @Json(name = "category") val category: String? = null,
    @Json(name = "lat") val lat: Double? = null,
    @Json(name = "lng") val lng: Double? = null,
    @Json(name = "distance_m") val distanceM: Double? = null,
    @Json(name = "open_now") val openNow: Boolean? = null,
    @Json(name = "on_pantopus") val onPantopus: Boolean = false,
    @Json(name = "verified") val verified: Boolean = false,
    @Json(name = "serves_area") val servesArea: Boolean = false,
    @Json(name = "place_id") val placeId: String? = null,
)

/** A listing in the list; a [servesArea] row has no point and no street. */
@JsonClass(generateAdapter = true)
data class BusinessSearchListing(
    @Json(name = "id") val id: String,
    @Json(name = "name") val name: String = "",
    @Json(name = "group") val group: String? = null,
    @Json(name = "category") val category: String? = null,
    @Json(name = "city") val city: String? = null,
    @Json(name = "lat") val lat: Double? = null,
    @Json(name = "lng") val lng: Double? = null,
    @Json(name = "serves_area") val servesArea: Boolean = false,
    @Json(name = "open_now") val openNow: Boolean? = null,
    @Json(name = "distance_m") val distanceM: Double? = null,
)

/** `POST /api/businesses/listings/:id/reports` (CONTRACT 8). */
@JsonClass(generateAdapter = true)
data class BusinessListingReportRequest(
    @Json(name = "kind") val kind: String,
    @Json(name = "note") val note: String? = null,
)

/** `POST /api/businesses/listings/submissions` (business-catalog-v2 Step 6a). */
@JsonClass(generateAdapter = true)
data class BusinessListingSubmissionRequest(
    @Json(name = "name") val name: String,
    @Json(name = "category_group") val categoryGroup: String,
    @Json(name = "street") val street: String,
    @Json(name = "city") val city: String,
    @Json(name = "state") val state: String,
    @Json(name = "zipcode") val zipcode: String,
    @Json(name = "phone") val phone: String? = null,
    @Json(name = "website") val website: String? = null,
    @Json(name = "note") val note: String? = null,
)

@JsonClass(generateAdapter = true)
data class BusinessListingSubmissionDto(
    @Json(name = "id") val id: String,
    @Json(name = "pantopus_id") val pantopusId: String,
    @Json(name = "status") val status: String,
)

@JsonClass(generateAdapter = true)
data class BusinessListingSubmissionResponse(
    @Json(name = "submission") val submission: BusinessListingSubmissionDto,
)

/** `GET /api/businesses/owner-prompt` (Wave 4 sole-proprietor prompts, Step 6b). */
@JsonClass(generateAdapter = true)
data class BusinessOwnerPromptResponse(
    @Json(name = "has_business") val hasBusiness: Boolean = false,
    @Json(name = "received_person_payments") val receivedPersonPayments: Int = 0,
    @Json(name = "completed_gigs_as_worker") val completedGigsAsWorker: Int = 0,
    @Json(name = "show_gig_prompt") val showGigPrompt: Boolean = false,
    @Json(name = "show_wallet_prompt") val showWalletPrompt: Boolean = false,
)
