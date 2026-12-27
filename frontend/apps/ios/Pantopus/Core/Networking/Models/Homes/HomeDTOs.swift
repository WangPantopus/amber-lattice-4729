//
//  HomeDTOs.swift
//  Pantopus
//
//  DTOs for the home endpoints in `backend/routes/home.js`. Because many
//  Home-column fields are untyped in the route response, we capture the
//  stable core (id, address, geography) and expose everything else via
//  `extras: [String: JSONValue]` to avoid inventing field types.
//

// swiftlint:disable file_length

import Foundation

/// Stable fields from a Home row, the ones every downstream consumer needs.
/// Route citations per endpoint live on the wrapping response types.
public struct HomeDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String?
    public let address: String?
    public var address2: String?
    public let city: String?
    public let state: String?
    public let zipcode: String?
    public let homeType: String?
    public let visibility: String?
    public let description: String?
    public let createdAt: String?
    public let updatedAt: String?
    /// `Home.move_in_date` (YYYY-MM-DD) from the claim wizard; drives the
    /// first-week card on the dashboard. Absent for older homes.
    public let moveInDate: String?

    private enum CodingKeys: String, CodingKey {
        case id, name, address, address2, city, state, zipcode
        case homeType = "home_type"
        case visibility, description
        case createdAt = "created_at"
        case updatedAt = "updated_at"
        case moveInDate = "move_in_date"
    }
}

/// Occupancy badge emitted per-home in `my-homes`. Route:
/// `backend/routes/home.js:1464`.
public struct HomeOccupancy: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let role: String
    public let roleBase: String?
    public let isActive: Bool
    public let startAt: String?
    public let endAt: String?
    public let accessEndAt: String?
    public let verificationStatus: String
    /// `address`, `household`, `claim` or `legacy`; older servers omit it.
    public let verificationSource: String?

    /// Let in by the household (an invitation, a manager's approval) or by
    /// a claim: household access, not proof of the address (F3b).
    public var hasAddressVerification: Bool {
        verificationSource != "household" && verificationSource != "claim"
    }

    private enum CodingKeys: String, CodingKey {
        case id, role
        case roleBase = "role_base"
        case isActive = "is_active"
        case startAt = "start_at"
        case endAt = "end_at"
        case accessEndAt = "access_end_at"
        case verificationStatus = "verification_status"
        case verificationSource = "verification_source"
    }
}

/// Entry in the `my-homes` response, composed of the core home +
/// occupancy/ownership flags. Route: `backend/routes/home.js:1464`.
public struct MyHome: Decodable, Sendable, Hashable, Identifiable {
    public let home: HomeDTO
    public let occupancy: HomeOccupancy?
    public let ownershipStatus: String?
    public let accessKind: String?
    public let hasHomeAccess: Bool?
    public let roleBase: String?
    public let verificationTier: String?
    public let isPrimaryOwner: Bool?
    public let pendingClaimId: String?
    /// The pending claim's kind: "resident" (a renter's residency document) or
    /// "owner". Older servers don't send it; nil reads as ownership, as before.
    public let pendingClaimType: String?
    /// Parsed PostGIS point from `GET /api/homes/my-homes`.
    public let location: HomeLocation?
    /// Current server-computed deletion eligibility, including explicit denies,
    /// private setup and minor restrictions. Rechecked by the delete endpoint.
    public let canDeleteHome: Bool?
    /// The person's default Home: the one they chose while they can still open it,
    /// else the server's automatic pick. Older servers don't send it (nil).
    public let isDefault: Bool?
    /// A plan can be at it, as "My place": the person lives there. Older servers don't send it (nil).
    public let canHost: Bool?
    /// Where the person's own request to join stands ("pending", "rejected"), while the Home is one they only asked for.
    public let requestStatus: String?

    public var id: String {
        home.id
    }

    public var hasSharedAccess: Bool {
        accessKind == "shared" && hasHomeAccess == true
    }

    /// An ownership claim is filed here (not a renter's residency document).
    public var hasPendingOwnershipClaim: Bool {
        pendingClaimId != nil && pendingClaimType != "resident"
    }

    /// What a filed claim waits on, by its kind; nil with no claim.
    public var pendingClaimReviewLabel: String? {
        guard pendingClaimId != nil else { return nil }
        return hasPendingOwnershipClaim ? "Ownership in review" : "Residency in review"
    }

    public var hasValidListContext: Bool {
        guard UUID(uuidString: id) != nil, let accessKind,
              ["shared", "private_setup", "verification"].contains(accessKind),
              hasHomeAccess == (accessKind == "shared"), canDeleteHome != nil else { return false }
        if hasSharedAccess { return [
            "owner",
            "admin",
            "manager",
            "lease_resident",
            "member",
            "restricted_member",
            "guest",
            "service_provider"
        ].contains(roleBase ?? "") }
        return roleBase == nil
    }

    /// Human-readable area label for the target picker.
    public var areaLabel: String {
        let parts = [home.city, home.state].compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        if !parts.isEmpty { return parts.joined(separator: ", ") }
        return home.address ?? home.name ?? "Home"
    }

    /// Backend returns these as siblings on the home row, not a nested
    /// object; we decode the Home fields via a custom init so the outer
    /// response shape stays flat.
    public init(from decoder: any Decoder) throws {
        home = try HomeDTO(from: decoder)
        let container = try decoder.container(keyedBy: FlatKeys.self)
        occupancy = try container.decodeIfPresent(HomeOccupancy.self, forKey: .occupancy)
        ownershipStatus = try container.decodeIfPresent(String.self, forKey: .ownershipStatus)
        accessKind = try container.decodeIfPresent(String.self, forKey: .accessKind)
        hasHomeAccess = try container.decodeIfPresent(Bool.self, forKey: .hasHomeAccess)
        roleBase = try container.decodeIfPresent(String.self, forKey: .roleBase)
        verificationTier = try container.decodeIfPresent(String.self, forKey: .verificationTier)
        isPrimaryOwner = try container.decodeIfPresent(Bool.self, forKey: .isPrimaryOwner)
        pendingClaimId = try container.decodeIfPresent(String.self, forKey: .pendingClaimId)
        pendingClaimType = try container.decodeIfPresent(String.self, forKey: .pendingClaimType)
        location = try container.decodeIfPresent(HomeLocation.self, forKey: .location)
        canDeleteHome = try container.decodeIfPresent(Bool.self, forKey: .canDeleteHome)
        isDefault = try container.decodeIfPresent(Bool.self, forKey: .isDefault)
        canHost = try container.decodeIfPresent(Bool.self, forKey: .canHost)
        requestStatus = (try? container.decodeIfPresent(Request.self, forKey: .request))?.status
    }

    private struct Request: Decodable {
        let status: String?
    }

    private enum FlatKeys: String, CodingKey {
        case occupancy
        case accessKind = "access_kind", hasHomeAccess = "has_home_access", roleBase = "role_base"
        case ownershipStatus = "ownership_status"
        case verificationTier = "verification_tier"
        case isPrimaryOwner = "is_primary_owner"
        case pendingClaimId = "pending_claim_id"
        case pendingClaimType = "pending_claim_type"
        case location
        case canDeleteHome = "can_delete_home"
        case isDefault = "is_default"
        case canHost = "can_host"
        case request
    }
}

/// `GET /api/homes/my-homes` envelope — route `backend/routes/home.js:1464`.
public struct MyHomesResponse: Decodable, Sendable, Hashable {
    public let homes: [MyHome]
    public var sharedHomes: [MyHome] {
        homes.filter { $0.hasValidListContext && $0.hasSharedAccess }
    }

    public let message: String?
}

public extension MyHomesResponse {
    /// The Home Place lands on and Today follows: the default the server marks
    /// while it can still be opened, else the landing rule for servers that don't
    /// mark one yet (the Home where the person is primary owner, else the newest
    /// shared Home, else their private setup).
    var defaultHomeId: String? {
        let openable = homes.filter { $0.hasValidListContext && ($0.hasSharedAccess || $0.accessKind == "private_setup") }
        return openable.first { $0.isDefault == true }?.id
            ?? sharedHomes.first { $0.isPrimaryOwner == true }?.id
            ?? sharedHomes.first?.id
            ?? homes.first { $0.hasValidListContext && $0.accessKind == "private_setup" }?.id
    }

    /// The person lives, or says they live, in one of them: a search for things or work can start from there.
    var hasHomeToSearchFrom: Bool {
        homes.contains(where: \.hasValidListContext)
    }

    /// The default Home when the person shares it (not a setup only they see).
    var defaultSharedHome: MyHome? {
        let id = defaultHomeId
        return sharedHomes.first { $0.id == id }
    }
}

/// `PUT /api/homes/default` body.
public struct SetDefaultHomeRequest: Encodable, Sendable, Hashable {
    public let homeId: String

    public init(homeId: String) {
        self.homeId = homeId
    }

    private enum CodingKeys: String, CodingKey {
        case homeId = "home_id"
    }
}

/// `PUT /api/homes/default` reply.
public struct SetDefaultHomeResponse: Decodable, Sendable, Hashable {
    public let defaultHomeId: String

    private enum CodingKeys: String, CodingKey {
        case defaultHomeId = "default_home_id"
    }
}

/// `GET /api/homes/primary` envelope — the actor's primary Home card, or null.
public struct PrimaryHomeResponse: Decodable, Sendable, Hashable {
    public let home: MyHome?
}

/// `GET /api/homes/:id` envelope — route `backend/routes/home.js:2891`.
public struct HomeDetailResponse: Decodable, Sendable, Hashable {
    public let home: HomeDetail
}

/// Detailed home + owner/occupant graph.
public struct HomeDetail: Decodable, Sendable, Hashable {
    public let base: HomeDTO
    public let owner: HomeUserRef?
    public let occupants: [HomeOccupant]
    public let location: HomeLocation?
    public let isOwner: Bool
    public let ownershipStatus: String?
    public let residencyStatus: String?
    /// `HomeOccupancy.verification_source`: `address`, `household` or `legacy`.
    /// `household` means verified only through an invitation or a manager's
    /// approval (F3b), not by proving the address.
    public let residencySource: String?
    public let roleBase: String?
    public let isPendingOwner: Bool
    public let pendingClaimId: String?
    public let isOccupant: Bool
    public let owners: [HomeOwnershipRef]
    public let canDeleteHome: Bool
    /// `Home.security_state` — the lifecycle guard rail. The handler
    /// `select('*')`s the Home row (`backend/routes/home.js:2902`), so
    /// this and `claim_window_ends_at` ride along on every detail read.
    /// Drives the dashboard status banner.
    public let securityState: HomeSecurityState
    public let claimWindowEndsAt: String?

    public init(from decoder: any Decoder) throws {
        base = try HomeDTO(from: decoder)
        let c = try decoder.container(keyedBy: FlatKeys.self)
        owner = try c.decodeIfPresent(HomeUserRef.self, forKey: .owner)
        occupants = try c.decodeIfPresent([HomeOccupant].self, forKey: .occupants) ?? []
        location = try c.decodeIfPresent(HomeLocation.self, forKey: .location)
        isOwner = try c.decodeIfPresent(Bool.self, forKey: .isOwner) ?? false
        ownershipStatus = try c.decodeIfPresent(String.self, forKey: .ownershipStatus)
        residencyStatus = try c.decodeIfPresent(String.self, forKey: .residencyStatus)
        residencySource = try c.decodeIfPresent(String.self, forKey: .residencySource)
        roleBase = try c.decodeIfPresent(String.self, forKey: .roleBase)
        isPendingOwner = try c.decodeIfPresent(Bool.self, forKey: .isPendingOwner) ?? false
        pendingClaimId = try c.decodeIfPresent(String.self, forKey: .pendingClaimId)
        isOccupant = try c.decodeIfPresent(Bool.self, forKey: .isOccupant) ?? false
        owners = try c.decodeIfPresent([HomeOwnershipRef].self, forKey: .owners) ?? []
        canDeleteHome = try c.decodeIfPresent(Bool.self, forKey: .canDeleteHome) ?? false
        // Decoded through its raw string so a future backend enum value
        // degrades to `.normal` instead of failing the whole home read.
        let rawSecurityState = try c.decodeIfPresent(String.self, forKey: .securityState)
        securityState = rawSecurityState.flatMap(HomeSecurityState.init(rawValue:)) ?? .normal
        claimWindowEndsAt = try c.decodeIfPresent(String.self, forKey: .claimWindowEndsAt)
    }

    private enum FlatKeys: String, CodingKey {
        case owner, occupants, location
        case ownershipStatus = "ownership_status", residencyStatus = "residency_status", roleBase = "role_base"
        case residencySource = "residency_source"
        case isOwner, isPendingOwner, pendingClaimId, isOccupant, owners
        case canDeleteHome = "can_delete_home"
        case securityState = "security_state"
        case claimWindowEndsAt = "claim_window_ends_at"
    }
}

/// Basic user reference on owner/occupant lists.
public struct HomeUserRef: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let username: String
    /// Compatibility field; current private Home projections return nil, never a legal name.
    public let name: String?
}

/// Single occupant row.
public struct HomeOccupant: Decodable, Sendable, Hashable {
    public let userId: String
    public let createdAt: String
    public let user: HomeUserRef

    private enum CodingKeys: String, CodingKey {
        case userId = "user_id"
        case createdAt = "created_at"
        case user
    }
}

/// Geographical location (lon, lat).
public struct HomeLocation: Decodable, Sendable, Hashable {
    public let longitude: Double
    public let latitude: Double
}

/// Ownership reference with tier + flags.
public struct HomeOwnershipRef: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let subjectType: String
    public let subjectId: String
    public let ownerStatus: String
    public let isPrimaryOwner: Bool
    public let verificationTier: String

    private enum CodingKeys: String, CodingKey {
        case id
        case subjectType = "subject_type"
        case subjectId = "subject_id"
        case ownerStatus = "owner_status"
        case isPrimaryOwner = "is_primary_owner"
        case verificationTier = "verification_tier"
    }
}

/// `GET /api/homes/:id/public-profile` envelope — route `backend/routes/home.js:2439`.
public struct HomePublicProfileResponse: Decodable, Sendable, Hashable {
    public let home: HomePublicProfile

    public struct HomePublicProfile: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let name: String?
        public let address: String
        public let city: String
        public let state: String
        public let zipcode: String
        public let homeType: String?
        public let visibility: String
        public let description: String?
        public let createdAt: String
        public let hasVerifiedOwner: Bool
        public let verifiedOwner: VerifiedOwner?
        public let userMembershipStatus: String
        public let userResidencyClaim: ResidencyClaim?
        public let memberCount: Int
        public let nearbyGigs: Int

        private enum CodingKeys: String, CodingKey {
            case id, name, address, city, state, zipcode
            case homeType = "home_type"
            case visibility, description
            case createdAt = "created_at"
            case hasVerifiedOwner
            case verifiedOwner
            case userMembershipStatus, userResidencyClaim, memberCount, nearbyGigs
        }

        public struct VerifiedOwner: Decodable, Sendable, Hashable, Identifiable {
            public let id: String
            public let username: String
            // All three are nil for slim sign-up accounts; never assume a name.
            public let name: String?
            public let firstName: String?
            public let lastName: String?
            public let profilePictureURL: String?

            private enum CodingKeys: String, CodingKey {
                case id, username, name
                case firstName = "first_name"
                case lastName = "last_name"
                case profilePictureURL = "profile_picture_url"
            }
        }

        public struct ResidencyClaim: Decodable, Sendable, Hashable, Identifiable {
            public let id: String
            public let status: String
            public let createdAt: String

            private enum CodingKeys: String, CodingKey {
                case id, status
                case createdAt = "created_at"
            }
        }
    }
}

/// `POST /api/homes` request. Shape validated by `createHomeSchema` on the
/// server; we expose the commonly-used fields. The server stores its own
/// county record for the address, so none is sent.
/// Route: `backend/routes/home.js:677`.
public struct CreateHomeRequest: Encodable, Sendable {
    public let addressId: String?
    public let address: String
    public let unitNumber: String?
    public let city: String
    public let state: String
    public let zipCode: String
    public let latitude: Double?
    public let longitude: Double?
    public let homeType: String?
    public let visibility: String?
    public let name: String?
    public let description: String?
    /// `bedrooms` — `createHomeSchema` (`backend/routes/home.js:94`).
    public let bedrooms: Int?
    /// `bathrooms` — accepts halves (`backend/routes/home.js:95`).
    public let bathrooms: Double?
    /// `sq_ft` — `backend/routes/home.js:96`.
    public let sqFt: Int?
    /// `lot_sq_ft` — `backend/routes/home.js:98`.
    public let lotSqFt: Int?
    /// `year_built` — `backend/routes/home.js:99`.
    public let yearBuilt: Int?
    /// `is_owner` — `backend/routes/home.js:101`.
    public let isOwner: Bool?
    /// `role` — one of `owner | renter | household | property_manager |
    /// guest` (`backend/routes/home.js:102`).
    public let role: String?
    /// `move_in_date` (YYYY-MM-DD). Set from the wizard's "Just moved in"
    /// switch; drives the first-week card. Web and Android write it too.
    public let moveInDate: String?
    /// "My home doesn't have a unit number", said at the address step.
    public let noUnitAttestation: Bool?
    /// "Is this your layout?", answered on the form: `yes` or `no`.
    public let floorPlanAnswer: String?
    /// "Is this right?" after the county's page was answered (link and confirm).
    public let countyChecked: Bool?

    public init(
        address: String,
        unitNumber: String? = nil,
        city: String,
        state: String,
        zipCode: String,
        latitude: Double? = nil,
        longitude: Double? = nil,
        homeType: String? = nil,
        visibility: String? = nil,
        name: String? = nil,
        description: String? = nil,
        bedrooms: Int? = nil,
        bathrooms: Double? = nil,
        sqFt: Int? = nil,
        lotSqFt: Int? = nil,
        yearBuilt: Int? = nil,
        isOwner: Bool? = nil,
        role: String? = nil,
        moveInDate: String? = nil,
        noUnitAttestation: Bool? = nil,
        addressId: String? = nil,
        floorPlanAnswer: String? = nil,
        countyChecked: Bool? = nil
    ) {
        self.addressId = addressId
        self.address = address
        self.unitNumber = unitNumber
        self.city = city
        self.state = state
        self.zipCode = zipCode
        self.latitude = latitude
        self.longitude = longitude
        self.homeType = homeType
        self.visibility = visibility
        self.name = name
        self.description = description
        self.bedrooms = bedrooms
        self.bathrooms = bathrooms
        self.sqFt = sqFt
        self.lotSqFt = lotSqFt
        self.yearBuilt = yearBuilt
        self.isOwner = isOwner
        self.role = role
        self.moveInDate = moveInDate
        self.noUnitAttestation = noUnitAttestation
        self.floorPlanAnswer = floorPlanAnswer
        self.countyChecked = countyChecked
    }

    private enum CodingKeys: String, CodingKey {
        case noUnitAttestation = "no_unit_attestation"
        case floorPlanAnswer = "floor_plan_answer"
        case countyChecked = "county_checked"
        case addressId = "address_id"
        case address
        case unitNumber = "unit_number"
        case city, state
        case zipCode = "zip_code"
        case latitude, longitude
        case homeType = "home_type"
        case visibility, name, description
        case bedrooms, bathrooms
        case sqFt = "sq_ft"
        case lotSqFt = "lot_sq_ft"
        case yearBuilt = "year_built"
        case isOwner = "is_owner"
        case role
        case moveInDate = "move_in_date"
    }
}

/// `POST /api/homes` response envelope — route `backend/routes/home.js:677`.
public struct CreateHomeResponse: Decodable, Sendable, Hashable {
    public let message: String
    public let home: HomeDTO
    public let requiresVerification: Bool
    public let verificationType: String?
    public let role: String

    private enum CodingKeys: String, CodingKey {
        case message, home
        case requiresVerification = "requires_verification"
        case verificationType = "verification_type"
        case role
    }
}

/// `POST /api/homes/property-suggestions` request. Route:
/// `backend/routes/home.js:540`.
public struct PropertySuggestionsRequest: Encodable, Sendable {
    public let address: String
    public let unitNumber: String?
    public let city: String
    public let state: String
    public let zipCode: String
    public let addressId: String?
    /// Optional Places/parcel hints forwarded from address validation —
    /// `propertySuggestionsSchema` (`backend/routes/home.js:528-532`).
    public let classification: PropertySuggestionsClassification?

    public init(
        address: String,
        unitNumber: String? = nil,
        city: String,
        state: String,
        zipCode: String,
        addressId: String? = nil,
        classification: PropertySuggestionsClassification? = nil
    ) {
        self.address = address
        self.unitNumber = unitNumber
        self.city = city
        self.state = state
        self.zipCode = zipCode
        self.addressId = addressId
        self.classification = classification
    }

    private enum CodingKeys: String, CodingKey {
        case address
        case unitNumber = "unit_number"
        case city, state
        case zipCode = "zip_code"
        case addressId = "address_id"
        case classification
    }
}

/// Places / parcel classification hints on the property-suggestions
/// request — `backend/routes/home.js:528-532`.
public struct PropertySuggestionsClassification: Encodable, Sendable, Hashable {
    public let googlePlaceTypes: [String]?
    public let parcelType: String?
    public let buildingType: String?

    public init(
        googlePlaceTypes: [String]? = nil,
        parcelType: String? = nil,
        buildingType: String? = nil
    ) {
        self.googlePlaceTypes = googlePlaceTypes
        self.parcelType = parcelType
        self.buildingType = buildingType
    }

    private enum CodingKeys: String, CodingKey {
        case googlePlaceTypes = "google_place_types"
        case parcelType = "parcel_type"
        case buildingType = "building_type"
    }
}

/// Where a record came from, once it names its source, worded by the server
/// (`backend/services/recordVocabulary.js`). Shown as it comes.
public struct RecordProvenanceDTO: Decodable, Sendable, Hashable {
    public let publisher: String?
    public let dataset: String?
    public let asOf: String?
    /// `unit`, `building`, `parcel` or `area`.
    public let scope: String?
    public let method: String?
    /// "From Clark County Assessor's records, updated Oct 31, 2026".
    public let label: String
    /// Add Home's heading for the record ("County records").
    public let title: String?

    public init(
        publisher: String? = nil,
        dataset: String? = nil,
        asOf: String? = nil,
        scope: String? = nil,
        method: String? = nil,
        label: String,
        title: String? = nil
    ) {
        self.publisher = publisher
        self.dataset = dataset
        self.asOf = asOf
        self.scope = scope
        self.method = method
        self.label = label
        self.title = title
    }

    private enum CodingKeys: String, CodingKey {
        case publisher, dataset, scope, method, label, title
        case asOf = "as_of"
    }
}

/// The merged property fields the tiered lookup resolved. Every field is
/// optional — the service returns explicit `null`s for anything the record /
/// heuristics / the LLM couldn't fill
/// (`backend/services/ai/propertySuggestionsService.js:144-152`).
public struct PropertySuggestionsFields: Decodable, Sendable, Hashable {
    public let homeType: String?
    public let bedrooms: Int?
    public let bathrooms: Double?
    public let sqFt: Int?
    public let lotSqFt: Int?
    public let yearBuilt: Int?
    public let description: String?

    public init(
        homeType: String? = nil,
        bedrooms: Int? = nil,
        bathrooms: Double? = nil,
        sqFt: Int? = nil,
        lotSqFt: Int? = nil,
        yearBuilt: Int? = nil,
        description: String? = nil
    ) {
        self.homeType = homeType
        self.bedrooms = bedrooms
        self.bathrooms = bathrooms
        self.sqFt = sqFt
        self.lotSqFt = lotSqFt
        self.yearBuilt = yearBuilt
        self.description = description
    }

    private enum CodingKeys: String, CodingKey {
        case homeType = "home_type"
        case bedrooms, bathrooms
        case sqFt = "sq_ft"
        case lotSqFt = "lot_sq_ft"
        case yearBuilt = "year_built"
        case description
    }
}

/// `POST /api/homes/property-suggestions` response envelope —
/// `backend/services/ai/propertySuggestionsService.js:272-277`. The county
/// record itself stays on the server; only the basics come back.
public struct FloorPlanSuggestionDTO: Decodable, Sendable, Hashable {
    /// `exact` this unit's plan; `building` the building's plans, labeled as the building's.
    public let match: String
    public let line: String
    public let source: String
    /// "Is this your layout?", for a unit the sheet names.
    public let prompt: String?

    public init(match: String, line: String, source: String, prompt: String?) {
        self.match = match
        self.line = line
        self.source = source
        self.prompt = prompt
    }
}

/// Add Home's "Is this right?" after the county's page (link and confirm): its words. The facts are the form's own fields.
public struct AddHomeCountyCheckDTO: Decodable, Sendable, Hashable {
    public let prompt: String
    public let lead: String
    public let confirm: String
    public let fix: String
    public let confirmed: String

    public init(prompt: String, lead: String, confirm: String, fix: String, confirmed: String) {
        self.prompt = prompt
        self.lead = lead
        self.confirm = confirm
        self.fix = fix
        self.confirmed = confirmed
    }
}

public struct PropertySuggestionsResponse: Decodable, Sendable, Hashable {
    public let suggestions: PropertySuggestionsFields?
    /// Per-field provenance (`record` or `attom` / `heuristic` / `llm`).
    public let fieldSources: [String: String]?
    public let tiersUsed: [String]?
    public let llmEnabled: Bool?
    /// Where the county-record lookup stands (servers since November 2026):
    /// `found`, `none`, `pending` (ask again with `lookup: "check"`) or `unavailable`.
    public let attomLookup: String?
    /// The same under its new name, from servers that know `vocabulary=2`.
    public let recordLookup: String?
    /// The lookup's outcome in the server's words.
    public let lookupMessage: String?
    /// Where the record came from, once it names its source.
    public let provenance: RecordProvenanceDTO?
    /// A short tag per field ("County"), once the record names its source.
    public let fieldTags: [String: String]?
    /// One-tap answers for what the record lacks, once the lookup has had its say.
    public let questions: [HouseholdQuestionDTO]?
    /// The county's own page, where a person can check what's missing.
    public let countyPage: HouseholdCountyPageDTO?
    /// Link and confirm, with no county record: "Is this right?" once the person is back from the county's page.
    public let countyCheck: AddHomeCountyCheckDTO?
    /// What the building's own floor-plan sheet says about this address.
    public let floorPlan: FloorPlanSuggestionDTO?

    public init(
        suggestions: PropertySuggestionsFields? = nil,
        fieldSources: [String: String]? = nil,
        tiersUsed: [String]? = nil,
        llmEnabled: Bool? = nil,
        attomLookup: String? = nil,
        recordLookup: String? = nil,
        lookupMessage: String? = nil,
        provenance: RecordProvenanceDTO? = nil,
        fieldTags: [String: String]? = nil,
        questions: [HouseholdQuestionDTO]? = nil,
        countyPage: HouseholdCountyPageDTO? = nil,
        countyCheck: AddHomeCountyCheckDTO? = nil,
        floorPlan: FloorPlanSuggestionDTO? = nil
    ) {
        self.suggestions = suggestions
        self.fieldSources = fieldSources
        self.tiersUsed = tiersUsed
        self.llmEnabled = llmEnabled
        self.attomLookup = attomLookup
        self.recordLookup = recordLookup
        self.lookupMessage = lookupMessage
        self.provenance = provenance
        self.fieldTags = fieldTags
        self.questions = questions
        self.countyPage = countyPage
        self.countyCheck = countyCheck
        self.floorPlan = floorPlan
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        suggestions = try container.decodeIfPresent(PropertySuggestionsFields.self, forKey: .suggestions)
        fieldSources = try container.decodeIfPresent([String: String].self, forKey: .fieldSources)
        tiersUsed = try container.decodeIfPresent([String].self, forKey: .tiersUsed)
        llmEnabled = try container.decodeIfPresent(Bool.self, forKey: .llmEnabled)
        attomLookup = try container.decodeIfPresent(String.self, forKey: .attomLookup)
        recordLookup = try container.decodeIfPresent(String.self, forKey: .recordLookup)
        // A malformed label never fails the lookup: the fields still fill in.
        lookupMessage = try? container.decodeIfPresent(String.self, forKey: .lookupMessage)
        provenance = try? container.decodeIfPresent(RecordProvenanceDTO.self, forKey: .provenance)
        fieldTags = try? container.decodeIfPresent([String: String].self, forKey: .fieldTags)
        questions = try? container.decodeIfPresent([HouseholdQuestionDTO].self, forKey: .questions)
        countyPage = try? container.decodeIfPresent(HouseholdCountyPageDTO.self, forKey: .countyPage)
        countyCheck = try? container.decodeIfPresent(AddHomeCountyCheckDTO.self, forKey: .countyCheck)
        floorPlan = try? container.decodeIfPresent(FloorPlanSuggestionDTO.self, forKey: .floorPlan)
    }

    private enum CodingKeys: String, CodingKey {
        case suggestions, provenance, questions
        case countyPage = "county_page"
        case countyCheck = "county_check"
        case floorPlan = "floor_plan"
        case fieldSources = "field_sources"
        case tiersUsed = "tiers_used"
        case llmEnabled = "llm_enabled"
        case attomLookup = "attom_lookup"
        case recordLookup = "record_lookup"
        case lookupMessage = "lookup_message"
        case fieldTags = "field_tags"
    }

    /// Where the lookup stands, under either name.
    public var lookupState: String? {
        recordLookup ?? attomLookup
    }

    /// True when a public record was found for the address: any tier the
    /// server lists that isn't a guess, whatever a new source is called.
    public var hasPublicRecord: Bool {
        tiersUsed?.contains { !$0.isEmpty && $0 != "heuristic" && $0 != "llm" } ?? false
    }

    /// The record is the building's and the person's unit isn't in it.
    public var isBuildingOnly: Bool {
        provenance?.scope == "building"
    }
}

/// `POST /api/homes/check-address` request. Route:
/// `backend/routes/home.js:555`.
public struct CheckAddressRequest: Encodable, Sendable {
    public let addressId: String?
    public let address: String
    public let unitNumber: String?
    public let city: String
    public let state: String
    public let zipCode: String
    public let country: String?

    public init(
        addressId: String? = nil,
        address: String,
        unitNumber: String? = nil,
        city: String,
        state: String,
        zipCode: String,
        country: String? = nil
    ) {
        self.addressId = addressId
        self.address = address
        self.unitNumber = unitNumber
        self.city = city
        self.state = state
        self.zipCode = zipCode
        self.country = country
    }

    private enum CodingKeys: String, CodingKey {
        case addressId = "address_id"
        case address
        case unitNumber = "unit_number"
        case city, state
        case zipCode = "zip_code"
        case country
    }
}

/// Actor-selected unit identity returned by the address check. It grants no access.
public struct HomeResidencyAddressSnapshot: Codable, Sendable, Hashable {
    public let line1: String
    public let line2: String
    public let city: String
    public let state: String
    public let postalCode: String
    public let country: String

    private enum CodingKeys: String, CodingKey {
        case line1, line2, city, state, country
        case postalCode = "postal_code"
    }

    public var isValid: Bool {
        let required = [(line1, 255), (city, 100), (state, 50), (postalCode, 20), (country, 100)]
        return line2.utf16.count <= 255 && required.allSatisfy {
            !$0.0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && $0.0.utf16.count <= $0.1
        }
    }
}

/// `POST /api/homes/check-address` response.
///
/// The handler (`backend/routes/home.js:635` / `:661`) returns
/// `{ status, home_id?, is_multi_unit, formatted_address? }` where
/// `status` is one of `HOME_NOT_FOUND | HOME_FOUND_UNCLAIMED |
/// HOME_FOUND_CLAIMED | HOME_FOUND_PRIVATE`. The older `exists / homeCount /
/// hasVerifiedMembers` triple is kept as a derived (and still
/// decodable) convenience so existing call sites keep compiling.
public struct CheckAddressResponse: Decodable, Sendable, Hashable {
    /// Backend status string. `nil` only when the server omits it.
    public let status: String?
    /// Id of the matched home — present for both FOUND statuses.
    public let homeId: String?
    /// True when the matched address is a multi-unit building.
    public let isMultiUnit: Bool
    /// Server-formatted "address, unit, city, state, zip" label.
    public let formattedAddress: String?
    public let residencyAddress: HomeResidencyAddressSnapshot?

    public let exists: Bool
    public let homeCount: Int
    public let hasVerifiedMembers: Bool
    public let verdictStatus: String?
    public let normalizedAddress: NormalizedAddressDTO?

    /// `status === 'HOME_FOUND_CLAIMED'` — an existing home at this
    /// address already has active occupants, so creating another Home
    /// row would duplicate it. RN shows `AddressClaimedModal` here.
    public var isAlreadyClaimed: Bool {
        status == Self.statusFoundClaimed
    }

    /// `status === 'HOME_FOUND_UNCLAIMED'` — a home row exists but has
    /// no active occupants.
    public var isFoundUnclaimed: Bool {
        status == Self.statusFoundUnclaimed
    }

    /// `status === 'HOME_FOUND_PRIVATE'` — an "Invite only" Home is
    /// registered here. The server sends no id or address for it, so
    /// there is nothing to join or claim from the wizard.
    public var isPrivateHome: Bool {
        status == Self.statusFoundPrivate
    }

    public static let statusNotFound = "HOME_NOT_FOUND"
    public static let statusFoundUnclaimed = "HOME_FOUND_UNCLAIMED"
    public static let statusFoundClaimed = "HOME_FOUND_CLAIMED"
    public static let statusFoundPrivate = "HOME_FOUND_PRIVATE"

    public init(
        status: String? = nil,
        homeId: String? = nil,
        isMultiUnit: Bool = false,
        formattedAddress: String? = nil,
        residencyAddress: HomeResidencyAddressSnapshot? = nil,
        exists: Bool = false,
        homeCount: Int = 0,
        hasVerifiedMembers: Bool = false,
        verdictStatus: String? = nil,
        normalizedAddress: NormalizedAddressDTO? = nil
    ) {
        self.status = status
        self.homeId = homeId
        self.isMultiUnit = isMultiUnit
        self.formattedAddress = formattedAddress
        self.residencyAddress = residencyAddress
        self.exists = exists
        self.homeCount = homeCount
        self.hasVerifiedMembers = hasVerifiedMembers
        self.verdictStatus = verdictStatus
        self.normalizedAddress = normalizedAddress
    }

    private enum CodingKeys: String, CodingKey {
        case status
        case homeId = "home_id"
        case isMultiUnit = "is_multi_unit"
        case formattedAddress = "formatted_address"
        case residencyAddress = "residency_address"
        case exists, homeCount, hasVerifiedMembers
        case verdictStatus = "verdict_status"
        case normalizedAddress = "normalized_address"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        status = try container.decodeIfPresent(String.self, forKey: .status)
        homeId = try container.decodeIfPresent(String.self, forKey: .homeId)
        isMultiUnit = try container.decodeIfPresent(Bool.self, forKey: .isMultiUnit) ?? false
        formattedAddress = try container.decodeIfPresent(String.self, forKey: .formattedAddress)
        residencyAddress = try container.decodeIfPresent(HomeResidencyAddressSnapshot.self, forKey: .residencyAddress)
        verdictStatus = try container.decodeIfPresent(String.self, forKey: .verdictStatus)
        normalizedAddress = try container.decodeIfPresent(
            NormalizedAddressDTO.self,
            forKey: .normalizedAddress
        )
        let foundStatuses = [Self.statusFoundClaimed, Self.statusFoundUnclaimed, Self.statusFoundPrivate]
        exists = try container.decodeIfPresent(Bool.self, forKey: .exists)
            ?? (status.map(foundStatuses.contains) ?? false)
        homeCount = try container.decodeIfPresent(Int.self, forKey: .homeCount)
            ?? (homeId == nil ? 0 : 1)
        hasVerifiedMembers = try container.decodeIfPresent(Bool.self, forKey: .hasVerifiedMembers)
            ?? (status == Self.statusFoundClaimed)
    }
}
