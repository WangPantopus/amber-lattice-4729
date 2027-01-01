package app.pantopus.android.data.api.models.businesses

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/*
 * Fast business onboarding (December 2, 2026): find your business, prove it, and the business file. Shapes are the
 * build contract's §5 (`backend/routes/businessClaim.js`). Every route sits behind the `business_claim` or
 * `business_file` switch and answers 404 while it is off. Every key is optional here, so an answer that adds keys,
 * or leaves some out, still reads.
 */

/** `GET /api/feature-flags/:flagName`. */
@JsonClass(generateAdapter = true)
data class BusinessFeatureFlagResponse(
    @Json(name = "flagName") val flagName: String? = null,
    @Json(name = "enabled") val enabled: Boolean = false,
)

/** `GET /api/businesses/find`: at most eight results, merged by the tie rule. */
@JsonClass(generateAdapter = true)
data class BusinessFindResponse(
    @Json(name = "results") val results: List<BusinessFindResult> = emptyList(),
    @Json(name = "sources") val sources: BusinessFindSources? = null,
)

/** Which sources answered: `ok` or `unavailable`. */
@JsonClass(generateAdapter = true)
data class BusinessFindSources(
    @Json(name = "records") val records: String? = null,
    @Json(name = "catalog") val catalog: String? = null,
    @Json(name = "map") val map: String? = null,
)

/** One business the search found: a state record, a business listing or a map place. */
@JsonClass(generateAdapter = true)
data class BusinessFindResult(
    /** `rec:<uuid>`, `cat:<pantopus_id>` or `osm:<ref>`. */
    @Json(name = "candidate_id") val candidateId: String,
    /** `public_record`, `catalog` or `map_place`. */
    @Json(name = "source") val source: String? = null,
    @Json(name = "source_label") val sourceLabel: String? = null,
    @Json(name = "kind") val kind: String? = null,
    @Json(name = "name") val name: String = "",
    @Json(name = "category") val category: String? = null,
    /** Null for a home-based business, a PO box or a person's own licence. */
    @Json(name = "street") val street: String? = null,
    @Json(name = "city") val city: String? = null,
    @Json(name = "state") val state: String? = null,
    @Json(name = "zipcode") val zipcode: String? = null,
    @Json(name = "distance_m") val distanceM: Double? = null,
    @Json(name = "licence") val licence: String? = null,
    @Json(name = "status") val status: String? = null,
    @Json(name = "since") val since: Int? = null,
    /** "(360) •••-•142" for a state record (always masked); a listing's phone in full. */
    @Json(name = "phone_display") val phoneDisplay: String? = null,
    @Json(name = "phone_masked") val phoneMasked: Boolean = false,
    @Json(name = "website_domain") val websiteDomain: String? = null,
    @Json(name = "checked_on") val checkedOn: String? = null,
    @Json(name = "already_claimed") val alreadyClaimed: Boolean = false,
    @Json(name = "claimed_by_this_business") val claimedByThisBusiness: Boolean = false,
    @Json(name = "also") val also: List<BusinessFindRef> = emptyList(),
    @Json(name = "maybe_also") val maybeAlso: List<BusinessFindRef> = emptyList(),
    /** Fastest first: `registry_phone`, `domain_email`, `dns_txt`, `catalog_phone`, `mail_code`, `document`. */
    @Json(name = "available_proofs") val availableProofs: List<String> = emptyList(),
)

/** Another source folded into a result (`also`), or one that may be the same business (`maybe_also`). */
@JsonClass(generateAdapter = true)
data class BusinessFindRef(
    @Json(name = "candidate_id") val candidateId: String? = null,
    @Json(name = "name") val name: String? = null,
    @Json(name = "source_label") val sourceLabel: String? = null,
    @Json(name = "reason") val reason: String? = null,
)

@JsonClass(generateAdapter = true)
data class BusinessFromWebsiteRequest(
    @Json(name = "url") val url: String,
)

/** `POST /api/businesses/enrich-preview`. */
@JsonClass(generateAdapter = true)
data class BusinessEnrichPreviewRequest(
    @Json(name = "candidate_id") val candidateId: String,
    @Json(name = "source") val source: String?,
    @Json(name = "website_url") val websiteUrl: String? = null,
)

/** What the record, the listing and the business's own website say, each with where it came from. */
@JsonClass(generateAdapter = true)
data class BusinessEnrichPreviewResponse(
    @Json(name = "candidate_id") val candidateId: String? = null,
    @Json(name = "fields") val fields: List<BusinessPrefillField> = emptyList(),
    @Json(name = "official") val official: List<BusinessTrustLineDto> = emptyList(),
    @Json(name = "suggested_hours") val suggestedHours: List<BusinessSuggestedHour> = emptyList(),
    @Json(name = "suggested_catalog_items") val suggestedCatalogItems: List<BusinessSuggestedItem> = emptyList(),
    @Json(name = "suggested_categories") val suggestedCategories: List<String> = emptyList(),
    @Json(name = "suggested_entity_type") val suggestedEntityType: String? = null,
    @Json(name = "location") val location: BusinessPrefillLocation? = null,
    @Json(name = "website") val website: BusinessPrefillWebsite? = null,
)

/**
 * One prefilled value. Several may share a key (one per source); the server lists the one to pre-select first.
 * [value] is a string for most keys, an object for `address` and `social_links`, a list for `categories`.
 */
@JsonClass(generateAdapter = true)
data class BusinessPrefillField(
    @Json(name = "key") val key: String,
    @Json(name = "value") val value: Any? = null,
    @Json(name = "source") val source: String? = null,
    @Json(name = "source_label") val sourceLabel: String? = null,
    @Json(name = "checked_on") val checkedOn: String? = null,
    @Json(name = "official") val official: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class BusinessSuggestedHour(
    @Json(name = "day_of_week") val dayOfWeek: Int,
    @Json(name = "open_time") val openTime: String? = null,
    @Json(name = "close_time") val closeTime: String? = null,
    @Json(name = "is_closed") val isClosed: Boolean = false,
    @Json(name = "source") val source: String? = null,
    @Json(name = "source_label") val sourceLabel: String? = null,
)

@JsonClass(generateAdapter = true)
data class BusinessSuggestedItem(
    @Json(name = "name") val name: String,
    @Json(name = "kind") val kind: String? = null,
    /** Only when the page printed a price; never guessed. */
    @Json(name = "price_cents") val priceCents: Int? = null,
    @Json(name = "description") val description: String? = null,
    @Json(name = "source") val source: String? = null,
    @Json(name = "source_label") val sourceLabel: String? = null,
)

@JsonClass(generateAdapter = true)
data class BusinessPrefillLocation(
    /** Null for a home-based business: its street is never shown. */
    @Json(name = "street") val street: String? = null,
    @Json(name = "city") val city: String? = null,
    @Json(name = "state") val state: String? = null,
    @Json(name = "zipcode") val zipcode: String? = null,
    @Json(name = "lat") val lat: Double? = null,
    @Json(name = "lng") val lng: Double? = null,
    @Json(name = "home_like") val homeLike: Boolean = false,
    @Json(name = "service_area_suggested") val serviceAreaSuggested: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class BusinessPrefillWebsite(
    @Json(name = "url") val url: String? = null,
    @Json(name = "fetched") val fetched: Boolean = false,
    @Json(name = "reason") val reason: String? = null,
)

/**
 * A licence, bond, insurance (…) line from an official record, as the public page and the prefill show it.
 * `state`: `good`, `warn` (ends within 30 days) or `bad` (only from the linked record itself).
 */
@JsonClass(generateAdapter = true)
data class BusinessTrustLineDto(
    @Json(name = "kind") val kind: String? = null,
    @Json(name = "text") val text: String = "",
    @Json(name = "state") val state: String? = null,
    @Json(name = "source_label") val sourceLabel: String? = null,
    @Json(name = "checked_on") val checkedOn: String? = null,
    /** The business's own words on this line (plan rule 3: owners can respond), when it gave any. */
    @Json(name = "response") val response: BusinessOwnerResponse? = null,
)

/** An owner's reply to an official line: `{ text, at }`. */
@JsonClass(generateAdapter = true)
data class BusinessOwnerResponse(
    @Json(name = "text") val text: String = "",
    @Json(name = "at") val at: String? = null,
)

/** `POST /:businessId/claim/phone/start`. One of the two ids. */
@JsonClass(generateAdapter = true)
data class ClaimPhoneStartRequest(
    @Json(name = "record_id") val recordId: String? = null,
    @Json(name = "catalog_id") val catalogId: String? = null,
    /** `sms` or `call`. */
    @Json(name = "channel") val channel: String,
)

/** `POST /:businessId/claim/domain/start`. */
@JsonClass(generateAdapter = true)
data class ClaimDomainStartRequest(
    @Json(name = "email") val email: String,
    @Json(name = "record_id") val recordId: String? = null,
    @Json(name = "catalog_id") val catalogId: String? = null,
)

/** `POST /:businessId/claim/dns/start` and `/mail/start`. */
@JsonClass(generateAdapter = true)
data class ClaimRecordRequest(
    @Json(name = "record_id") val recordId: String? = null,
    @Json(name = "catalog_id") val catalogId: String? = null,
    @Json(name = "domain") val domain: String? = null,
    @Json(name = "location_id") val locationId: String? = null,
)

/** What a `…/start` answers: the code went out (or the record to publish), and where. */
@JsonClass(generateAdapter = true)
data class ClaimStartResponse(
    @Json(name = "evidence_id") val evidenceId: String,
    /** `registry_phone`, `catalog_phone`, `domain_email`, `dns_txt` or `mail_code`. */
    @Json(name = "method") val method: String? = null,
    @Json(name = "channel") val channel: String? = null,
    @Json(name = "target_hint") val targetHint: String? = null,
    @Json(name = "expires_at") val expiresAt: String? = null,
    @Json(name = "resend_after_s") val resendAfterS: Int? = null,
    @Json(name = "sends_left_today") val sendsLeftToday: Int? = null,
    @Json(name = "domain") val domain: String? = null,
    @Json(name = "txt_record") val txtRecord: String? = null,
    @Json(name = "meta_tag") val metaTag: String? = null,
    @Json(name = "address_hint") val addressHint: String? = null,
    @Json(name = "expected_by") val expectedBy: String? = null,
)

/** `POST /:businessId/claim/<method>/confirm`. DNS sends no code. */
@JsonClass(generateAdapter = true)
data class ClaimConfirmRequest(
    @Json(name = "evidence_id") val evidenceId: String,
    @Json(name = "code") val code: String? = null,
)

/** The business is proved: its new standing, what was linked and which blank fields were filled. */
@JsonClass(generateAdapter = true)
data class ClaimResult(
    @Json(name = "verified") val verified: Boolean = false,
    @Json(name = "verification_status") val verificationStatus: String? = null,
    @Json(name = "identity_verification_tier") val identityVerificationTier: String? = null,
    @Json(name = "linked") val linked: ClaimLinked? = null,
    @Json(name = "filled") val filled: List<String> = emptyList(),
    @Json(name = "business") val business: ClaimBusiness? = null,
    /** A 501(c)(3) approved by its EIN on the IRS list at the same time. */
    @Json(name = "nonprofit_verified") val nonprofitVerified: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class ClaimLinked(
    @Json(name = "record_id") val recordId: String? = null,
    @Json(name = "catalog_id") val catalogId: String? = null,
)

@JsonClass(generateAdapter = true)
data class ClaimBusiness(
    @Json(name = "id") val id: String? = null,
    @Json(name = "username") val username: String? = null,
    @Json(name = "name") val name: String? = null,
    @Json(name = "is_published") val isPublished: Boolean = false,
)

/** `GET /:businessId/claim/status`. */
@JsonClass(generateAdapter = true)
data class ClaimStatusResponse(
    @Json(name = "verification_status") val verificationStatus: String? = null,
    @Json(name = "identity_verification_tier") val identityVerificationTier: String? = null,
    @Json(name = "pending") val pending: List<ClaimPending> = emptyList(),
)

/** A code that went out and hasn't been used yet (a postcard on its way, say). */
@JsonClass(generateAdapter = true)
data class ClaimPending(
    @Json(name = "evidence_id") val evidenceId: String,
    @Json(name = "method") val method: String? = null,
    @Json(name = "target_hint") val targetHint: String? = null,
    @Json(name = "expires_at") val expiresAt: String? = null,
)

/** `GET` and `PATCH /api/businesses/:businessId/file`. */
@JsonClass(generateAdapter = true)
data class BusinessFileResponse(
    @Json(name = "lines") val lines: List<BusinessFileLine> = emptyList(),
    @Json(name = "updated_at") val updatedAt: String? = null,
)

/** One line of the business file. `status`: `confirmed`, `found`, `fixed`, `missing` or `hidden`. */
@JsonClass(generateAdapter = true)
data class BusinessFileLine(
    @Json(name = "key") val key: String,
    @Json(name = "label") val label: String? = null,
    /** A string for most lines; read with [displayValue], which takes any shape without failing the answer. */
    @Json(name = "value") val value: Any? = null,
    @Json(name = "source") val source: String? = null,
    @Json(name = "source_label") val sourceLabel: String? = null,
    @Json(name = "checked_on") val checkedOn: String? = null,
    @Json(name = "status") val status: String? = null,
    @Json(name = "official") val official: Boolean = false,
    @Json(name = "can_fix") val canFix: Boolean = false,
    @Json(name = "can_hide") val canHide: Boolean = false,
    @Json(name = "source_value") val sourceValue: Any? = null,
    @Json(name = "owner_value") val ownerValue: Any? = null,
    @Json(name = "at") val at: String? = null,
    /** Official lines: the owner may reply to them (`respond` / `unrespond`); the reply shows on the public page. */
    @Json(name = "can_respond") val canRespond: Boolean = false,
    @Json(name = "response") val response: BusinessOwnerResponse? = null,
    /** Licence, bond and insurance lines: `good`, `warn` (ends within 30 days) or `bad`, as on the public page. */
    @Json(name = "state") val state: String? = null,
)

/** A file or prefill value as text: strings as they are, lists joined, numbers without a trailing ".0". */
fun displayValue(value: Any?): String? =
    when (value) {
        null -> null
        is String -> value.takeIf { it.isNotBlank() }
        is Double -> if (value % 1.0 == 0.0) value.toLong().toString() else value.toString()
        is Number, is Boolean -> value.toString()
        is List<*> -> value.mapNotNull { displayValue(it) }.joinToString(", ").takeIf { it.isNotBlank() }
        is Map<*, *> ->
            listOf("street", "city", "state", "zipcode")
                .mapNotNull { (value[it] as? String)?.takeIf { s -> s.isNotBlank() } }
                .joinToString(", ")
                .takeIf { it.isNotBlank() }
        else -> null
    }

/** `PATCH …/file`: `confirm`, `fix` (with [value]), `hide`, `unhide`, `respond` (with [value]) or `unrespond`. */
@JsonClass(generateAdapter = true)
data class BusinessFilePatchRequest(
    @Json(name = "key") val key: String,
    @Json(name = "action") val action: String,
    @Json(name = "value") val value: String? = null,
)

/** `POST …/file/website-check`: what the business's own website says differently from its page. Nothing is saved yet. */
@JsonClass(generateAdapter = true)
data class BusinessWebsiteCheck(
    @Json(name = "read") val read: Boolean = false,
    @Json(name = "message") val message: String? = null,
    @Json(name = "changes") val changes: List<BusinessWebsiteChange> = emptyList(),
)

/** One line of it. Hours carry the location and the rows its save takes; the other lines, the value a `fix` takes. */
@JsonClass(generateAdapter = true)
data class BusinessWebsiteChange(
    @Json(name = "key") val key: String,
    @Json(name = "label") val label: String,
    @Json(name = "now") val now: String? = null,
    @Json(name = "found") val found: String,
    @Json(name = "value") val value: String? = null,
    @Json(name = "location_id") val locationId: String? = null,
    @Json(name = "hours") val hours: List<SetBusinessHoursDayRequest>? = null,
)
