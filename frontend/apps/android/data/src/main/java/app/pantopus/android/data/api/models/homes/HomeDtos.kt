package app.pantopus.android.data.api.models.homes

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/**
 * Stable fields from a Home row. Additional columns not listed here are
 * ignored by the JSON adapter. Route citations live on the response
 * envelopes below.
 */
@JsonClass(generateAdapter = true)
data class HomeDto(
    val id: String,
    val name: String?,
    val address: String?,
    val city: String?,
    val state: String?,
    val zipcode: String?,
    @Json(name = "home_type") val homeType: String?,
    val visibility: String?,
    val description: String?,
    @Json(name = "created_at") val createdAt: String?,
    @Json(name = "updated_at") val updatedAt: String?,
)

/**
 * Occupancy badge emitted per-home in `my-homes`. Route:
 * `backend/routes/home.js:1464`.
 */
@JsonClass(generateAdapter = true)
data class HomeOccupancy(
    val id: String,
    val role: String,
    @Json(name = "role_base") val roleBase: String?,
    @Json(name = "is_active") val isActive: Boolean,
    @Json(name = "start_at") val startAt: String?,
    @Json(name = "end_at") val endAt: String?,
    @Json(name = "verification_status") val verificationStatus: String,
    @Json(name = "access_end_at") val accessEndAt: String? = null,
    /** `address`, `household`, `claim` or `legacy`; older servers omit it. */
    @Json(name = "verification_source") val verificationSource: String? = null,
) {
    /**
     * Let in by the household (an invitation, a manager's approval) or by a claim: household access, not proof of
     * the address (F3b).
     */
    val hasAddressVerification: Boolean
        get() = verificationSource != "household" && verificationSource != "claim"
}

/** A request to join a Home: "pending" or "rejected". */
@JsonClass(generateAdapter = true)
data class MyHomeRequest(val status: String? = null)

/**
 * `GET /api/homes/my-homes` entry. The home-columns fields are mixed in at
 * the top level with the badge fields below; we decode the home and the
 * badges as sibling properties (`@Json` tags align field-by-field).
 * Route: `backend/routes/home.js:1464`.
 */
@JsonClass(generateAdapter = true)
data class MyHome(
    val id: String,
    val name: String?,
    val address: String?,
    val city: String?,
    val state: String?,
    val zipcode: String?,
    @Json(name = "home_type") val homeType: String?,
    val visibility: String?,
    val description: String?,
    @Json(name = "created_at") val createdAt: String?,
    @Json(name = "updated_at") val updatedAt: String?,
    val occupancy: HomeOccupancy?,
    @Json(name = "ownership_status") val ownershipStatus: String?,
    @Json(name = "verification_tier") val verificationTier: String?,
    @Json(name = "is_primary_owner") val isPrimaryOwner: Boolean?,
    @Json(name = "pending_claim_id") val pendingClaimId: String?,
    val location: HomeLocation? = null,
    /**
     * Current deletion eligibility, including private setup, explicit denies
     * and minor restrictions. Rechecked by the delete endpoint.
     */
    @Json(name = "can_delete_home") val canDeleteHome: Boolean? = null,
    @Json(name = "access_kind") val accessKind: String? = null,
    @Json(name = "has_home_access") val hasHomeAccess: Boolean? = null,
    @Json(name = "role_base") val roleBase: String? = null,
    val address2: String? = null,
    /** The person's default Home: the one they chose while they can still open it, else the server's pick. */
    @Json(name = "is_default") val isDefault: Boolean? = null,
    /**
     * The pending claim's kind: "resident" (a renter's residency document) or "owner". Older servers don't send it;
     * null reads as ownership, as before.
     */
    @Json(name = "pending_claim_type") val pendingClaimType: String? = null,
    /** Where the person's own request to join stands, while the Home is one they only asked for. */
    val request: MyHomeRequest? = null,
) {
    val hasSharedAccess: Boolean get() = accessKind == "shared" && hasHomeAccess == true

    /** An ownership claim is filed here (not a renter's residency document). */
    val hasPendingOwnershipClaim: Boolean get() = pendingClaimId != null && pendingClaimType != "resident"

    /** What a filed claim waits on, by its kind; null with no claim. */
    val pendingClaimReviewLabel: String?
        get() =
            when {
                pendingClaimId == null -> null
                hasPendingOwnershipClaim -> "Ownership in review"
                else -> "Residency in review"
            }

    /** A Home the Place tab can open: shared with access, or the person's own private setup. */
    val isOpenablePlace: Boolean get() = hasValidListContext && (hasSharedAccess || accessKind == "private_setup")
    val hasValidListContext: Boolean get() =
        runCatching { java.util.UUID.fromString(id).toString() == id }.getOrDefault(false) &&
            accessKind in setOf("shared", "private_setup", "verification") &&
            hasHomeAccess == (accessKind == "shared") && canDeleteHome != null &&
            if (hasSharedAccess) {
                roleBase in setOf("owner", "admin", "manager", "lease_resident", "member", "restricted_member", "guest", "service_provider")
            } else {
                roleBase == null
            }
}

/** Household roles (founder decision 3): everyone who lives in or runs the home, not guests or service providers. */
private val HOUSEHOLD_ROLE_BASES = setOf("owner", "admin", "manager", "lease_resident", "member", "restricted_member")

/**
 * Founder decision 3 (Instant Screens contract §5, the Household tier): owners and household roles see the last copy
 * of this home's screens while their access is re-checked, and so does the person whose own private setup it is.
 * Guests, service providers and any access with an end date wait for the server.
 */
val MyHome.showsCopyBeforeRecheck: Boolean
    get() =
        hasValidListContext &&
            occupancy?.endAt == null &&
            occupancy?.accessEndAt == null &&
            when (accessKind) {
                "private_setup" -> true
                "shared" -> hasSharedAccess && roleBase in HOUSEHOLD_ROLE_BASES
                else -> false
            }

/**
 * The homes list may also show a Home the person asked to claim or join (still in verification) before the re-check:
 * it's their own request (founder, 2026-10-27). A Home's own screens keep [showsCopyBeforeRecheck].
 */
val MyHome.showsInListBeforeRecheck: Boolean
    get() =
        showsCopyBeforeRecheck ||
            (accessKind == "verification" && hasValidListContext && occupancy?.endAt == null && occupancy?.accessEndAt == null)

/** Human-readable area label for the compose target picker. */
fun MyHome.areaLabel(): String {
    val parts = listOfNotNull(city, state).map { it.trim() }.filter { it.isNotEmpty() }
    if (parts.isNotEmpty()) return parts.joinToString(", ")
    return address ?: name ?: "Home"
}

/** `GET /api/homes/my-homes` envelope — route `backend/routes/home.js:1464`. */
@JsonClass(generateAdapter = true)
data class MyHomesResponse(
    val homes: List<MyHome>,
    val message: String?,
) {
    val sharedHomes: List<MyHome> get() = homes.filter { it.hasValidListContext && it.hasSharedAccess }

    /** The Home Place lands on and Today follows (see [defaultHomeOf]); null with no Home the person can open. */
    val defaultHomeId: String? get() = defaultHomeOf(homes.filter { it.isOpenablePlace })?.id

    /** The Home the person lives in: the default. The list is newest first, so its first may be one they rent out. */
    val livingIn: MyHome? get() = homes.firstOrNull { it.id == defaultHomeId } ?: homes.firstOrNull()
}

/**
 * The default among [openable] Homes: the one the server marks, else the landing rule for servers that don't mark one
 * yet (the primary owner's shared Home, else the first shared Home, else the newest private setup).
 */
fun defaultHomeOf(openable: List<MyHome>): MyHome? {
    val shared = openable.filter { it.hasSharedAccess }
    return openable.firstOrNull { it.isDefault == true }
        ?: shared.firstOrNull { it.isPrimaryOwner == true }
        ?: shared.firstOrNull()
        ?: openable.filter { it.accessKind == "private_setup" }.maxByOrNull { it.createdAt.orEmpty() }
}

/** `PUT /api/homes/default` body. */
@JsonClass(generateAdapter = true)
data class SetDefaultHomeBody(
    @Json(name = "home_id") val homeId: String,
)

/** `PUT /api/homes/default` reply. */
@JsonClass(generateAdapter = true)
data class SetDefaultHomeResponse(
    @Json(name = "default_home_id") val defaultHomeId: String,
)

/** `GET /api/homes/primary` envelope — the actor's primary Home card, or null. */
@JsonClass(generateAdapter = true)
data class PrimaryHomeResponse(
    val home: MyHome? = null,
)

/** `GET /api/homes/:id` envelope — route `backend/routes/home.js:2891`. */
@JsonClass(generateAdapter = true)
data class HomeDetailResponse(
    val home: HomeDetail,
)

@JsonClass(generateAdapter = true)
data class HomeDetail(
    val id: String,
    val name: String?,
    val address: String?,
    /** The unit or apartment line ("Unit 2"), shown with the street in Settings. */
    val address2: String? = null,
    val city: String?,
    val state: String?,
    val zipcode: String?,
    @Json(name = "home_type") val homeType: String?,
    val visibility: String?,
    val description: String?,
    @Json(name = "created_at") val createdAt: String?,
    /** Wedge v2 D5 (movers): drives the first-week checklist for ~60 days. */
    @Json(name = "move_in_date") val moveInDate: String? = null,
    val owner: HomeUserRef?,
    val occupants: List<HomeOccupant> = emptyList(),
    val location: HomeLocation?,
    val isOwner: Boolean = false,
    @Json(name = "ownership_status") val ownershipStatus: String? = null,
    @Json(name = "residency_status") val residencyStatus: String? = null,
    /**
     * `HomeOccupancy.verification_source`: `address`, `household` or `legacy`.
     * `household` means verified only through an invitation or a manager's
     * approval (F3b), not by proving the address.
     */
    @Json(name = "residency_source") val residencySource: String? = null,
    @Json(name = "role_base") val roleBase: String? = null,
    val isPendingOwner: Boolean = false,
    val pendingClaimId: String?,
    val isOccupant: Boolean = false,
    val owners: List<HomeOwnershipRef> = emptyList(),
    @Json(name = "can_delete_home") val canDeleteHome: Boolean = false,
    /**
     * `Home.security_state` — the lifecycle guard rail
     * (`normal | claim_window | review_required | disputed | frozen |
     * frozen_silent`). The handler `select('*')`s the Home row
     * (`backend/routes/home.js:2902`), so this and `claim_window_ends_at`
     * ride along on every detail read. Drives the dashboard status
     * banner.
     */
    @Json(name = "security_state") val securityState: String? = null,
    @Json(name = "claim_window_ends_at") val claimWindowEndsAt: String? = null,
)

@JsonClass(generateAdapter = true)
data class HomeUserRef(
    val id: String,
    val username: String,
    /** Compatibility field; current Home projections return null, never a legal name. */
    val name: String?,
)

@JsonClass(generateAdapter = true)
data class HomeOccupant(
    @Json(name = "user_id") val userId: String,
    @Json(name = "created_at") val createdAt: String,
    val user: HomeUserRef,
)

@JsonClass(generateAdapter = true)
data class HomeLocation(
    val longitude: Double,
    val latitude: Double,
)

@JsonClass(generateAdapter = true)
data class HomeOwnershipRef(
    val id: String,
    @Json(name = "subject_type") val subjectType: String,
    @Json(name = "subject_id") val subjectId: String,
    @Json(name = "owner_status") val ownerStatus: String,
    @Json(name = "is_primary_owner") val isPrimaryOwner: Boolean,
    @Json(name = "verification_tier") val verificationTier: String,
)

/** `GET /api/homes/:id/public-profile` envelope — route `backend/routes/home.js:2439`. */
@JsonClass(generateAdapter = true)
data class HomePublicProfileResponse(
    val home: HomePublicProfile,
)

@JsonClass(generateAdapter = true)
data class HomePublicProfile(
    val id: String,
    val name: String?,
    val address: String,
    val city: String,
    val state: String,
    val zipcode: String,
    @Json(name = "home_type") val homeType: String?,
    val visibility: String,
    val description: String?,
    @Json(name = "created_at") val createdAt: String,
    val hasVerifiedOwner: Boolean,
    val verifiedOwner: VerifiedOwner?,
    val userMembershipStatus: String,
    val userResidencyClaim: ResidencyClaim?,
    val memberCount: Int,
    val nearbyGigs: Int,
) {
    @JsonClass(generateAdapter = true)
    data class VerifiedOwner(
        val id: String,
        val username: String,
        // All three are null for slim sign-up accounts; never assume a name.
        val name: String?,
        @Json(name = "first_name") val firstName: String?,
        @Json(name = "last_name") val lastName: String?,
        @Json(name = "profile_picture_url") val profilePictureUrl: String?,
    )

    @JsonClass(generateAdapter = true)
    data class ResidencyClaim(
        val id: String,
        val status: String,
        @Json(name = "created_at") val createdAt: String,
    )
}

/**
 * `POST /api/homes` request. Route: `backend/routes/home.js:677`. Supports
 * the commonly-used fields. The server stores its own county record for
 * the address, so none is sent.
 */
@JsonClass(generateAdapter = true)
data class CreateHomeRequest(
    val address: String,
    @Json(name = "unit_number") val unitNumber: String? = null,
    val city: String,
    val state: String,
    @Json(name = "zip_code") val zipCode: String,
    val latitude: Double? = null,
    val longitude: Double? = null,
    @Json(name = "home_type") val homeType: String? = null,
    /** Wedge v2 D5 (movers): ISO date; the dashboard's first-week checklist rides on it. */
    @Json(name = "move_in_date") val moveInDate: String? = null,
    val visibility: String? = null,
    val name: String? = null,
    val description: String? = null,
    /** `bedrooms` — `createHomeSchema` (`backend/routes/home.js:94`). */
    val bedrooms: Int? = null,
    /** `bathrooms` — accepts halves (`backend/routes/home.js:95`). */
    val bathrooms: Double? = null,
    /** `sq_ft` — `backend/routes/home.js:96`. */
    @Json(name = "sq_ft") val sqFt: Int? = null,
    /** `lot_sq_ft` — `backend/routes/home.js:98`. */
    @Json(name = "lot_sq_ft") val lotSqFt: Int? = null,
    /** `year_built` — `backend/routes/home.js:99`. */
    @Json(name = "year_built") val yearBuilt: Int? = null,
    /** `is_owner` — `backend/routes/home.js:101`. */
    @Json(name = "is_owner") val isOwner: Boolean? = null,
    /**
     * `role` — one of `owner | renter | household | property_manager |
     * guest` (`backend/routes/home.js:102`).
     */
    val role: String? = null,
    /** "My home doesn't have a unit number", said at the address step. */
    @Json(name = "no_unit_attestation") val noUnitAttestation: Boolean? = null,
    /** "Is this your layout?", answered on the form: `yes` or `no`. */
    @Json(name = "floor_plan_answer") val floorPlanAnswer: String? = null,
    /** "Is this right?" after the county's page was answered (link and confirm). */
    @Json(name = "county_checked") val countyChecked: Boolean? = null,
    @Json(name = "address_id") val addressId: String? = null,
    @Json(name = "request_id") val requestId: String? = null,
    @Json(name = "access_secrets") val accessSecrets: List<CreateAccessSecretRequest>? = null,
)

/** `POST /api/homes` response — route `backend/routes/home.js:677`. */
@JsonClass(generateAdapter = true)
data class CreateHomeResponse(
    val message: String,
    val home: HomeDto,
    @Json(name = "requires_verification") val requiresVerification: Boolean,
    @Json(name = "verification_type") val verificationType: String?,
    val role: String,
)

/**
 * `POST /api/homes/property-suggestions` request. Route:
 * `backend/routes/home.js:540`.
 */
@JsonClass(generateAdapter = true)
data class PropertySuggestionsRequest(
    val address: String,
    @Json(name = "unit_number") val unitNumber: String? = null,
    val city: String,
    val state: String,
    @Json(name = "zip_code") val zipCode: String,
    @Json(name = "address_id") val addressId: String? = null,
    /**
     * Optional Places / parcel hints forwarded from address validation —
     * `propertySuggestionsSchema` (`backend/routes/home.js:528-532`).
     */
    val classification: PropertySuggestionsClassification? = null,
)

/** Places / parcel classification hints (`backend/routes/home.js:528-532`). */
@JsonClass(generateAdapter = true)
data class PropertySuggestionsClassification(
    @Json(name = "google_place_types") val googlePlaceTypes: List<String>? = null,
    @Json(name = "parcel_type") val parcelType: String? = null,
    @Json(name = "building_type") val buildingType: String? = null,
)

/**
 * Where a record came from, once it names its source, worded by the server
 * (`backend/services/recordVocabulary.js`). Shown as it comes. A malformed one reads as none
 * ([RecordProvenanceAdapterFactory]), so it never fails the answer it came with.
 */
@JsonClass(generateAdapter = true)
data class RecordProvenanceDto(
    val publisher: String? = null,
    val dataset: String? = null,
    @Json(name = "as_of") val asOf: String? = null,
    /** `unit`, `building`, `parcel` or `area`. */
    val scope: String? = null,
    val method: String? = null,
    /** "From Clark County Assessor's records, updated Oct 31, 2026". */
    val label: String,
    /** Add Home's heading for the record ("County records"). */
    val title: String? = null,
)

/**
 * The merged property fields the tiered lookup resolved. Every field is
 * nullable — the service returns explicit nulls for anything the record,
 * heuristics, or the LLM couldn't fill
 * (`backend/services/ai/propertySuggestionsService.js:144-152`).
 */
@JsonClass(generateAdapter = true)
data class PropertySuggestionsFields(
    @Json(name = "home_type") val homeType: String? = null,
    val bedrooms: Int? = null,
    val bathrooms: Double? = null,
    @Json(name = "sq_ft") val sqFt: Int? = null,
    @Json(name = "lot_sq_ft") val lotSqFt: Int? = null,
    @Json(name = "year_built") val yearBuilt: Int? = null,
    val description: String? = null,
)

/**
 * Add Home's words from a building's floor-plan sheet: this unit's plan, or the building's plans,
 * labeled as the building's. [match] is `exact` or `building`.
 */
@JsonClass(generateAdapter = true)
data class FloorPlanSuggestionDto(
    val match: String,
    val line: String,
    val source: String,
    /** "Is this your layout?", for a unit the sheet names. */
    val prompt: String? = null,
)

/**
 * `POST /api/homes/property-suggestions` response envelope —
 * `backend/services/ai/propertySuggestionsService.js:272-277`. The county
 * record itself stays on the server; only the basics come back.
 */
@JsonClass(generateAdapter = true)
data class PropertySuggestionsResponse(
    val suggestions: PropertySuggestionsFields? = null,
    /** Per-field provenance (`record` or `attom` / `heuristic` / `llm`). */
    @Json(name = "field_sources") val fieldSources: Map<String, String>? = null,
    @Json(name = "tiers_used") val tiersUsed: List<String>? = null,
    @Json(name = "llm_enabled") val llmEnabled: Boolean? = null,
    /**
     * Where the county-record lookup stands (servers since November 2026): `found`, `none`, `pending` (ask again
     * with `lookup = "check"`) or `unavailable`.
     */
    @Json(name = "attom_lookup") val attomLookup: String? = null,
    /** The same under its new name, from servers that know `vocabulary=2`. */
    @Json(name = "record_lookup") val recordLookup: String? = null,
    /** The lookup's outcome in the server's words. */
    @Json(name = "lookup_message") val lookupMessage: String? = null,
    /** Where the record came from, once it names its source. */
    val provenance: RecordProvenanceDto? = null,
    /** A short tag per field ("County"), once the record names its source. */
    @Json(name = "field_tags") val fieldTags: Map<String, String>? = null,
    /** One-tap answers for what the record lacks, once the lookup has had its say. */
    val questions: List<HouseholdQuestionDto>? = null,
    /** The county's own page, where a person can check what's missing. */
    @Json(name = "county_page") val countyPage: HouseholdCountyPageDto? = null,
    /** Link and confirm, with no county record: "Is this right?" once the person is back from the county's page. */
    @Json(name = "county_check") val countyCheck: AddHomeCountyCheckDto? = null,
    /** What the building's own floor-plan sheet says about this address. */
    @Json(name = "floor_plan") val floorPlan: FloorPlanSuggestionDto? = null,
) {
    /** Where the lookup stands, under either name. */
    val lookupState: String?
        get() = recordLookup ?: attomLookup

    /**
     * True when a public record was found for the address: any tier the
     * server lists that isn't a guess, whatever a new source is called.
     */
    val hasPublicRecord: Boolean
        get() = tiersUsed?.any { it.isNotEmpty() && it != "heuristic" && it != "llm" } == true

    /** The record is the building's and the person's unit isn't in it. */
    val isBuildingOnly: Boolean
        get() = provenance?.scope == "building"
}

/**
 * `POST /api/homes/check-address` request. Route:
 * `backend/routes/home.js:555`.
 */
@JsonClass(generateAdapter = true)
data class CheckAddressRequest(
    @Json(name = "address_id") val addressId: String? = null,
    val address: String,
    @Json(name = "unit_number") val unitNumber: String? = null,
    val city: String,
    val state: String,
    @Json(name = "zip_code") val zipCode: String,
    val country: String? = null,
)

/**
 * `POST /api/homes/check-address` response.
 *
 * The handler (`backend/routes/home.js:635` / `:661`) returns
 * `{ status, home_id?, is_multi_unit, formatted_address? }` where
 * `status` is `HOME_NOT_FOUND | HOME_FOUND_UNCLAIMED | HOME_FOUND_CLAIMED | HOME_FOUND_PRIVATE`.
 * The older `exists / homeCount / hasVerifiedMembers` triple is kept as a
 * derived convenience so existing call sites keep compiling.
 */
@JsonClass(generateAdapter = true)
data class CheckAddressResponse(
    val status: String? = null,
    @Json(name = "home_id") val homeId: String? = null,
    @Json(name = "is_multi_unit") val isMultiUnit: Boolean = false,
    @Json(name = "formatted_address") val formattedAddress: String? = null,
    @Json(name = "exists") val existsRaw: Boolean? = null,
    @Json(name = "homeCount") val homeCountRaw: Int? = null,
    @Json(name = "hasVerifiedMembers") val hasVerifiedMembersRaw: Boolean? = null,
    @Json(name = "verdict_status") val verdictStatus: String? = null,
    @Json(name = "normalized_address") val normalizedAddress: NormalizedAddressDto? = null,
    @Json(name = "residency_address") val residencyAddress: HomeResidencyAddressSnapshot? = null,
) {
    /**
     * `status === 'HOME_FOUND_CLAIMED'` — an existing home at this
     * address already has active occupants, so `POST /api/homes` would
     * duplicate it. RN shows `AddressClaimedModal` here.
     */
    val isAlreadyClaimed: Boolean get() = status == STATUS_FOUND_CLAIMED

    /** `status === 'HOME_FOUND_UNCLAIMED'` — home row with no occupants. */
    val isFoundUnclaimed: Boolean get() = status == STATUS_FOUND_UNCLAIMED

    /**
     * `status === 'HOME_FOUND_PRIVATE'` — an "Invite only" Home is registered
     * here. The server sends no id or address for it, so there is nothing to
     * join or claim from the wizard.
     */
    val isPrivateHome: Boolean get() = status == STATUS_FOUND_PRIVATE

    val exists: Boolean
        get() = existsRaw ?: (status == STATUS_FOUND_CLAIMED || status == STATUS_FOUND_UNCLAIMED || status == STATUS_FOUND_PRIVATE)

    val homeCount: Int get() = homeCountRaw ?: if (homeId == null) 0 else 1

    val hasVerifiedMembers: Boolean get() = hasVerifiedMembersRaw ?: (status == STATUS_FOUND_CLAIMED)

    companion object {
        const val STATUS_NOT_FOUND = "HOME_NOT_FOUND"
        const val STATUS_FOUND_UNCLAIMED = "HOME_FOUND_UNCLAIMED"
        const val STATUS_FOUND_CLAIMED = "HOME_FOUND_CLAIMED"
        const val STATUS_FOUND_PRIVATE = "HOME_FOUND_PRIVATE"
    }
}

/** Canonical address returned when validation/geocoding normalizes input. */
@JsonClass(generateAdapter = true)
data class NormalizedAddressDto(
    val address: String? = null,
    val street: String? = null,
    @Json(name = "address_line1") val addressLine1: String? = null,
    val unit: String? = null,
    @Json(name = "unit_number") val unitNumber: String? = null,
    val city: String? = null,
    val state: String? = null,
    val zipCode: String? = null,
    @Json(name = "zip_code") val zipCodeSnake: String? = null,
    val zipcode: String? = null,
    val postalCode: String? = null,
    @Json(name = "postal_code") val postalCodeSnake: String? = null,
    val latitude: Double? = null,
    val longitude: Double? = null,
    val lat: Double? = null,
    val lng: Double? = null,
    @Json(name = "is_multi_unit") val isMultiUnit: Boolean? = null,
)

/** Add Home's "Is this right?" after the county's page (link and confirm): its words. The facts are the form's own fields. */
@JsonClass(generateAdapter = true)
data class AddHomeCountyCheckDto(
    val prompt: String,
    val lead: String,
    val confirm: String,
    val fix: String,
    val confirmed: String,
)
