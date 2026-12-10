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
