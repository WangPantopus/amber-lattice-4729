// swiftlint:disable file_length
//
//  BusinessClaimDTOs.swift
//  Pantopus
//
//  Fast business onboarding (December 2026): find your business, prove it's
//  yours, and the business file. Shapes from the build contract §5
//  (`backend/routes/businessClaim.js`). Every key the contract marks
//  optional decodes leniently, so a field the server leaves out or a value
//  this build doesn't know never fails the whole answer.
//

import Foundation

// MARK: - GET /api/businesses/find

/// `GET /api/businesses/find` — at most eight results, merged across the state
/// records, the business listings and the map.
public struct BusinessFindResponse: Decodable, Sendable, Hashable {
    public let results: [BusinessFindCandidate]
    public let sources: BusinessFindSources?

    private enum CodingKeys: String, CodingKey {
        case results, sources
    }

    public init(results: [BusinessFindCandidate], sources: BusinessFindSources? = nil) {
        self.results = results
        self.sources = sources
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        results = c.lossyList(BusinessFindCandidate.self, forKey: .results)
        sources = c.lenient(BusinessFindSources.self, forKey: .sources)
    }
}

/// Which of the three sources answered (`ok`) or couldn't (`unavailable`).
public struct BusinessFindSources: Decodable, Sendable, Hashable {
    public let records: String?
    public let catalog: String?
    public let map: String?
}

/// One result: a state record, a business listing or a map place, with what
/// tied to it folded in.
public struct BusinessFindCandidate: Decodable, Sendable, Hashable, Identifiable {
    public let candidateId: String
    /// `public_record`, `catalog` or `map_place`.
    public let source: String
    /// "Washington L&I", "Business listing", "Map place".
    public let sourceLabel: String
    public let kind: String?
    public let name: String
    public let category: String?
    /// nil for a home-like record, a PO box or a person's licence.
    public let street: String?
    public let city: String?
    public let state: String?
    public let zipcode: String?
    public let distanceM: Double?
    public let licence: String?
    public let status: String?
    public let since: Int?
    /// "(360) •••-•142" for a state record, the listing's own number otherwise.
    public let phoneDisplay: String?
    public let phoneMasked: Bool
    public let websiteDomain: String?
    public let checkedOn: String?
    public let alreadyClaimed: Bool
    public let claimedByThisBusiness: Bool
    public let also: [BusinessFindAlso]
    public let maybeAlso: [BusinessFindMaybeAlso]
    /// Fastest first: `registry_phone`, `domain_email`, `dns_txt`, `catalog_phone`, `mail_code`, `document`.
    public let availableProofs: [String]

    public var id: String {
        candidateId
    }

    private enum CodingKeys: String, CodingKey {
        case source, kind, name, category, street, city, state, zipcode, licence, status, since, also
        case candidateId = "candidate_id"
        case sourceLabel = "source_label"
        case distanceM = "distance_m"
        case phoneDisplay = "phone_display"
        case phoneMasked = "phone_masked"
        case websiteDomain = "website_domain"
        case checkedOn = "checked_on"
        case alreadyClaimed = "already_claimed"
        case claimedByThisBusiness = "claimed_by_this_business"
        case maybeAlso = "maybe_also"
        case availableProofs = "available_proofs"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        candidateId = try c.decode(String.self, forKey: .candidateId)
        name = try c.decode(String.self, forKey: .name)
        source = c.lenient(String.self, forKey: .source) ?? "catalog"
        sourceLabel = c.lenient(String.self, forKey: .sourceLabel) ?? "Business listing"
        kind = c.lenient(String.self, forKey: .kind)
        category = c.lenient(String.self, forKey: .category)
        street = c.lenient(String.self, forKey: .street)
        city = c.lenient(String.self, forKey: .city)
        state = c.lenient(String.self, forKey: .state)
        zipcode = c.lenient(String.self, forKey: .zipcode)
        distanceM = c.lenient(Double.self, forKey: .distanceM)
        licence = c.lenient(String.self, forKey: .licence)
        status = c.lenient(String.self, forKey: .status)
        since = c.lenient(Int.self, forKey: .since)
        phoneDisplay = c.lenient(String.self, forKey: .phoneDisplay)
        phoneMasked = c.lenient(Bool.self, forKey: .phoneMasked) ?? false
        websiteDomain = c.lenient(String.self, forKey: .websiteDomain)
        checkedOn = c.lenient(String.self, forKey: .checkedOn)
        alreadyClaimed = c.lenient(Bool.self, forKey: .alreadyClaimed) ?? false
        claimedByThisBusiness = c.lenient(Bool.self, forKey: .claimedByThisBusiness) ?? false
        also = c.lossyList(BusinessFindAlso.self, forKey: .also)
        maybeAlso = c.lossyList(BusinessFindMaybeAlso.self, forKey: .maybeAlso)
        availableProofs = c.lenient([String].self, forKey: .availableProofs) ?? ["document"]
    }

    public init(
        candidateId: String,
        source: String,
        sourceLabel: String,
        kind: String? = nil,
        name: String,
        category: String? = nil,
        street: String? = nil,
        city: String? = nil,
        state: String? = nil,
        zipcode: String? = nil,
        distanceM: Double? = nil,
        licence: String? = nil,
        status: String? = nil,
        since: Int? = nil,
        phoneDisplay: String? = nil,
        phoneMasked: Bool = false,
        websiteDomain: String? = nil,
        checkedOn: String? = nil,
        alreadyClaimed: Bool = false,
        claimedByThisBusiness: Bool = false,
        also: [BusinessFindAlso] = [],
        maybeAlso: [BusinessFindMaybeAlso] = [],
        availableProofs: [String] = ["document"]
    ) {
        self.candidateId = candidateId
        self.source = source
        self.sourceLabel = sourceLabel
        self.kind = kind
        self.name = name
        self.category = category
        self.street = street
        self.city = city
        self.state = state
        self.zipcode = zipcode
        self.distanceM = distanceM
        self.licence = licence
        self.status = status
        self.since = since
        self.phoneDisplay = phoneDisplay
        self.phoneMasked = phoneMasked
        self.websiteDomain = websiteDomain
        self.checkedOn = checkedOn
        self.alreadyClaimed = alreadyClaimed
        self.claimedByThisBusiness = claimedByThisBusiness
        self.also = also
        self.maybeAlso = maybeAlso
        self.availableProofs = availableProofs
    }
}

/// A listing or record the tie rule folded into a result.
public struct BusinessFindAlso: Decodable, Sendable, Hashable {
    public let candidateId: String
    public let sourceLabel: String?

    private enum CodingKeys: String, CodingKey {
        case candidateId = "candidate_id"
        case sourceLabel = "source_label"
    }
}

/// "Is this also you?": same phone or exactly the same name, never merged.
public struct BusinessFindMaybeAlso: Decodable, Sendable, Hashable {
    public let candidateId: String
    public let name: String?
    public let sourceLabel: String?
    public let reason: String?

    private enum CodingKeys: String, CodingKey {
        case name, reason
        case candidateId = "candidate_id"
        case sourceLabel = "source_label"
    }
}

// MARK: - POST /api/businesses/enrich-preview

/// `POST /api/businesses/enrich-preview` body.
public struct BusinessFromWebsiteRequest: Encodable, Sendable {
    public let url: String
}

public struct BusinessEnrichPreviewRequest: Encodable, Sendable {
    public let candidateId: String
    public let source: String
    public let websiteUrl: String?

    private enum CodingKeys: String, CodingKey {
        case source
        case candidateId = "candidate_id"
        case websiteUrl = "website_url"
    }
}

/// The page filled in from the record, the listing and the business's own
/// website, every line with where it came from.
public struct BusinessEnrichPreview: Decodable, Sendable, Hashable {
    public let candidateId: String?
    public let fields: [BusinessPrefillField]
    public let official: [BusinessTrustLine]
    public let suggestedHours: [BusinessSuggestedHour]
    public let suggestedCatalogItems: [BusinessSuggestedItem]
    public let suggestedCategories: [String]
    public let suggestedEntityType: String?
    public let location: BusinessPrefillLocation?
    public let website: BusinessPrefillWebsite?

    private enum CodingKeys: String, CodingKey {
        case fields, official, location, website
        case candidateId = "candidate_id"
        case suggestedHours = "suggested_hours"
        case suggestedCatalogItems = "suggested_catalog_items"
        case suggestedCategories = "suggested_categories"
        case suggestedEntityType = "suggested_entity_type"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        candidateId = c.lenient(String.self, forKey: .candidateId)
        fields = c.lossyList(BusinessPrefillField.self, forKey: .fields)
        official = c.lossyList(BusinessTrustLine.self, forKey: .official)
        suggestedHours = c.lossyList(BusinessSuggestedHour.self, forKey: .suggestedHours)
        suggestedCatalogItems = c.lossyList(BusinessSuggestedItem.self, forKey: .suggestedCatalogItems)
        suggestedCategories = c.lenient([String].self, forKey: .suggestedCategories) ?? []
        suggestedEntityType = c.lenient(String.self, forKey: .suggestedEntityType)
        location = c.lenient(BusinessPrefillLocation.self, forKey: .location)
        website = c.lenient(BusinessPrefillWebsite.self, forKey: .website)
    }

    /// The first (the server's preferred) line for `key`.
    public func first(_ key: String) -> BusinessPrefillField? {
        fields.first { $0.key == key }
    }
}

/// One prefilled line. Several may share a key, one per source, best first.
public struct BusinessPrefillField: Decodable, Sendable, Hashable {
    public let key: String
    /// A string for most keys; `social_links` and `address` are objects, `categories` a list.
    public let value: JSONValue
    public let source: String?
    public let sourceLabel: String?
    public let checkedOn: String?
    public let official: Bool

    private enum CodingKeys: String, CodingKey {
        case key, value, source, official
        case sourceLabel = "source_label"
        case checkedOn = "checked_on"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        key = try c.decode(String.self, forKey: .key)
        value = c.lenient(JSONValue.self, forKey: .value) ?? .null
        source = c.lenient(String.self, forKey: .source)
        sourceLabel = c.lenient(String.self, forKey: .sourceLabel)
        checkedOn = c.lenient(String.self, forKey: .checkedOn)
        official = c.lenient(Bool.self, forKey: .official) ?? false
    }

    /// The value as one line of text, when it is one.
    public var text: String? {
        switch value {
        case let .string(text): text.isEmpty ? nil : text
        case let .number(number):
            if number == number.rounded() { String(Int(number)) } else { String(number) }
        case let .array(items): items.compactMap(\.stringValue).joined(separator: " · ").nilIfBlank
        default: nil
        }
    }

    /// An AI draft from the website: shown as a suggestion to review.
    public var isSuggestion: Bool {
        source == "website_ai_draft"
    }
}

public struct BusinessSuggestedHour: Decodable, Sendable, Hashable {
    public let dayOfWeek: Int
    public let openTime: String?
    public let closeTime: String?
    public let isClosed: Bool
    public let source: String?
    public let sourceLabel: String?

    private enum CodingKeys: String, CodingKey {
        case source
        case dayOfWeek = "day_of_week"
        case openTime = "open_time"
        case closeTime = "close_time"
        case isClosed = "is_closed"
        case sourceLabel = "source_label"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        dayOfWeek = try c.decode(Int.self, forKey: .dayOfWeek)
        openTime = c.lenient(String.self, forKey: .openTime)
        closeTime = c.lenient(String.self, forKey: .closeTime)
        isClosed = c.lenient(Bool.self, forKey: .isClosed) ?? false
        source = c.lenient(String.self, forKey: .source)
        sourceLabel = c.lenient(String.self, forKey: .sourceLabel)
    }
}

/// A starter service or product read from the website. The price is there only when the page printed one.
public struct BusinessSuggestedItem: Decodable, Sendable, Hashable {
    public let name: String
    public let kind: String?
    public let priceCents: Int?
    public let description: String?
    public let source: String?
    public let sourceLabel: String?

    private enum CodingKeys: String, CodingKey {
        case name, kind, description, source
        case priceCents = "price_cents"
        case sourceLabel = "source_label"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try c.decode(String.self, forKey: .name)
        kind = c.lenient(String.self, forKey: .kind)
        priceCents = c.lenient(Int.self, forKey: .priceCents)
        description = c.lenient(String.self, forKey: .description)
        source = c.lenient(String.self, forKey: .source)
        sourceLabel = c.lenient(String.self, forKey: .sourceLabel)
    }
}

public struct BusinessPrefillLocation: Decodable, Sendable, Hashable {
    public let street: String?
    public let city: String?
    public let state: String?
    public let zipcode: String?
    public let lat: Double?
    public let lng: Double?
    public let homeLike: Bool
    public let serviceAreaSuggested: Bool

    private enum CodingKeys: String, CodingKey {
        case street, city, state, zipcode, lat, lng
        case homeLike = "home_like"
        case serviceAreaSuggested = "service_area_suggested"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        street = c.lenient(String.self, forKey: .street)
        city = c.lenient(String.self, forKey: .city)
        state = c.lenient(String.self, forKey: .state)
        zipcode = c.lenient(String.self, forKey: .zipcode)
        lat = c.lenient(Double.self, forKey: .lat)
        lng = c.lenient(Double.self, forKey: .lng)
        homeLike = c.lenient(Bool.self, forKey: .homeLike) ?? false
        serviceAreaSuggested = c.lenient(Bool.self, forKey: .serviceAreaSuggested) ?? false
    }
}

public struct BusinessPrefillWebsite: Decodable, Sendable, Hashable {
    public let url: String?
    public let fetched: Bool?
    public let reason: String?
}

// MARK: - Trust lines (P1, K4's "Shown on your page")

/// One licence, bond or insurance line with the source's date. `bad` comes only from the linked official record.
public struct BusinessTrustLine: Decodable, Sendable, Hashable, Identifiable {
    public let kind: String
    public let text: String
    /// `good`, `warn` or `bad`.
    public let state: String
    public let sourceLabel: String?
    public let checkedOn: String?
    /// A second line under the text ("Active since 2014", "Ends December 4, 2026"), when the server sends one.
    public let detail: String?
    /// The business's own dated answer to the line ("The business says, Dec 2: …").
    public let response: BusinessOwnerResponse?

    public var id: String {
        "\(kind)|\(text)"
    }

    private enum CodingKeys: String, CodingKey {
        case kind, text, state, detail, response
        case sourceLabel = "source_label"
        case checkedOn = "checked_on"
    }

    public init(
        kind: String,
        text: String,
        state: String,
        sourceLabel: String? = nil,
        checkedOn: String? = nil,
        detail: String? = nil,
        response: BusinessOwnerResponse? = nil
    ) {
        self.kind = kind
        self.text = text
        self.state = state
        self.sourceLabel = sourceLabel
        self.checkedOn = checkedOn
        self.detail = detail
        self.response = response
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = c.lenient(String.self, forKey: .kind) ?? "licence"
        text = try c.decode(String.self, forKey: .text)
        state = c.lenient(String.self, forKey: .state) ?? "good"
        sourceLabel = c.lenient(String.self, forKey: .sourceLabel)
        checkedOn = c.lenient(String.self, forKey: .checkedOn)
        detail = c.lenient(String.self, forKey: .detail)
        response = c.lenient(BusinessOwnerResponse.self, forKey: .response)
    }
}

/// An owner's answer to an official line, 1–280 characters, with when it was written.
public struct BusinessOwnerResponse: Decodable, Sendable, Hashable {
    public let text: String
    public let at: String?

    private enum CodingKeys: String, CodingKey {
        case text, at
    }

    public init(text: String, at: String?) {
        self.text = text
        self.at = at
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        text = try c.decode(String.self, forKey: .text)
        at = c.lenient(String.self, forKey: .at)
    }
}

// MARK: - Claim routes (POST /:businessId/claim/…)

/// `POST …/claim/phone/start` body: one of the two ids.
public struct ClaimPhoneStartRequest: Encodable, Sendable {
    public let recordId: String?
    public let catalogId: String?
    /// `sms` or `call`.
    public let channel: String

    private enum CodingKeys: String, CodingKey {
        case channel
        case recordId = "record_id"
        case catalogId = "catalog_id"
    }
}

/// `POST …/claim/domain/start` body.
public struct ClaimDomainStartRequest: Encodable, Sendable {
    public let email: String
    public let recordId: String?
    public let catalogId: String?

    private enum CodingKeys: String, CodingKey {
        case email
        case recordId = "record_id"
        case catalogId = "catalog_id"
    }
}

/// `POST …/claim/dns/start` and `…/claim/mail/start` body.
public struct ClaimTargetRequest: Encodable, Sendable {
    public let recordId: String?
    public let catalogId: String?
    public let domain: String?

    private enum CodingKeys: String, CodingKey {
        case domain
        case recordId = "record_id"
        case catalogId = "catalog_id"
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(recordId, forKey: .recordId)
        try c.encodeIfPresent(catalogId, forKey: .catalogId)
        try c.encodeIfPresent(domain, forKey: .domain)
    }
}

/// `{ evidence_id, code }` for every confirm with a code; DNS sends the id alone.
public struct ClaimConfirmRequest: Encodable, Sendable {
    public let evidenceId: String
    public let code: String?

    private enum CodingKeys: String, CodingKey {
        case code
        case evidenceId = "evidence_id"
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(evidenceId, forKey: .evidenceId)
        try c.encodeIfPresent(code, forKey: .code)
    }
}

/// What a start answers: where the code went and when another may be asked for. The DNS start adds the TXT
/// record and meta tag; the mail start the address and the expected day.
public struct ClaimStartResponse: Decodable, Sendable, Hashable {
    public let evidenceId: String
    public let method: String?
    public let channel: String?
    public let targetHint: String?
    public let expiresAt: String?
    public let resendAfterS: Int?
    public let sendsLeftToday: Int?
    public let domain: String?
    public let txtRecord: String?
    public let metaTag: String?
    public let addressHint: String?
    public let expectedBy: String?

    private enum CodingKeys: String, CodingKey {
        case method, channel, domain
        case evidenceId = "evidence_id"
        case targetHint = "target_hint"
        case expiresAt = "expires_at"
        case resendAfterS = "resend_after_s"
        case sendsLeftToday = "sends_left_today"
        case txtRecord = "txt_record"
        case metaTag = "meta_tag"
        case addressHint = "address_hint"
        case expectedBy = "expected_by"
    }

    /// A proof started earlier (`claim/status`'s pending list), to enter its code now.
    public init(pending: ClaimPendingProof) {
        evidenceId = pending.evidenceId
        method = pending.method
        channel = nil
        targetHint = pending.targetHint
        expiresAt = pending.expiresAt
        resendAfterS = nil
        sendsLeftToday = nil
        domain = nil
        txtRecord = nil
        metaTag = nil
        addressHint = pending.targetHint
        expectedBy = nil
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        evidenceId = try c.decode(String.self, forKey: .evidenceId)
        method = c.lenient(String.self, forKey: .method)
        channel = c.lenient(String.self, forKey: .channel)
        targetHint = c.lenient(String.self, forKey: .targetHint)
        expiresAt = c.lenient(String.self, forKey: .expiresAt)
        resendAfterS = c.lenient(Int.self, forKey: .resendAfterS)
        sendsLeftToday = c.lenient(Int.self, forKey: .sendsLeftToday)
        domain = c.lenient(String.self, forKey: .domain)
        txtRecord = c.lenient(String.self, forKey: .txtRecord)
        metaTag = c.lenient(String.self, forKey: .metaTag)
        addressHint = c.lenient(String.self, forKey: .addressHint)
        expectedBy = c.lenient(String.self, forKey: .expectedBy)
    }
}

/// A proof that matched.
public struct ClaimResult: Decodable, Sendable, Hashable {
    public let verified: Bool
    public let verificationStatus: String?
    public let identityVerificationTier: String?
    public let filled: [String]
    public let business: ClaimResultBusiness?

    private enum CodingKeys: String, CodingKey {
        case verified, filled, business
        case verificationStatus = "verification_status"
        case identityVerificationTier = "identity_verification_tier"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        verified = c.lenient(Bool.self, forKey: .verified) ?? false
        verificationStatus = c.lenient(String.self, forKey: .verificationStatus)
        identityVerificationTier = c.lenient(String.self, forKey: .identityVerificationTier)
        filled = c.lenient([String].self, forKey: .filled) ?? []
        business = c.lenient(ClaimResultBusiness.self, forKey: .business)
    }
}

public struct ClaimResultBusiness: Decodable, Sendable, Hashable {
    public let id: String
    public let username: String?
    public let name: String?
    public let isPublished: Bool?

    private enum CodingKeys: String, CodingKey {
        case id, username, name
        case isPublished = "is_published"
    }
}

/// `GET …/claim/status`.
public struct ClaimStatusResponse: Decodable, Sendable, Hashable {
    public let verificationStatus: String?
    public let identityVerificationTier: String?
    public let pending: [ClaimPendingProof]

    private enum CodingKeys: String, CodingKey {
        case pending
        case verificationStatus = "verification_status"
        case identityVerificationTier = "identity_verification_tier"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        verificationStatus = c.lenient(String.self, forKey: .verificationStatus)
        identityVerificationTier = c.lenient(String.self, forKey: .identityVerificationTier)
        pending = c.lossyList(ClaimPendingProof.self, forKey: .pending)
    }
}

public struct ClaimPendingProof: Decodable, Sendable, Hashable {
    public let evidenceId: String
    public let method: String?
    public let targetHint: String?
    public let expiresAt: String?

    private enum CodingKeys: String, CodingKey {
        case method
        case evidenceId = "evidence_id"
        case targetHint = "target_hint"
        case expiresAt = "expires_at"
    }
}

/// A claim route's refusal: the sentence to show, the code to act on, and the numbers some codes carry.
public struct ClaimRefusal: Sendable, Hashable, Error {
    public let status: Int
    public let code: String?
    public let message: String
    public let triesLeft: Int?
    public let retryAfterS: Int?
    public let supportURL: String?

    public init(
        status: Int,
        code: String?,
        message: String,
        triesLeft: Int? = nil,
        retryAfterS: Int? = nil,
        supportURL: String? = nil
    ) {
        self.status = status
        self.code = code
        self.message = message
        self.triesLeft = triesLeft
        self.retryAfterS = retryAfterS
        self.supportURL = supportURL
    }

    /// Reads `{ error, code, tries_left, retry_after_s, support_url }`; a body that isn't JSON keeps `fallback`.
    public static func from(status: Int, body: Data?, fallback: String) -> ClaimRefusal {
        guard let body, let json = try? JSONSerialization.jsonObject(with: body) as? [String: Any] else {
            return ClaimRefusal(status: status, code: nil, message: fallback)
        }
        let sentence = (json["error"] as? String).flatMap { APIError.isMachineCode($0) ? nil : $0 }
            ?? (json["message"] as? String)
        return ClaimRefusal(
            status: status,
            code: json["code"] as? String,
            message: sentence?.nilIfBlank ?? fallback,
            triesLeft: (json["tries_left"] as? NSNumber)?.intValue,
            retryAfterS: (json["retry_after_s"] as? NSNumber)?.intValue,
            supportURL: json["support_url"] as? String
        )
    }
}

// MARK: - Business file (F1)

/// `GET` / `PATCH /api/businesses/:businessId/file`.
public struct BusinessFileResponse: Decodable, Sendable, Hashable {
    public let lines: [BusinessFileLine]
    public let updatedAt: String?

    private enum CodingKeys: String, CodingKey {
        case lines
        case updatedAt = "updated_at"
    }

    public init(lines: [BusinessFileLine], updatedAt: String? = nil) {
        self.lines = lines
        self.updatedAt = updatedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        lines = c.lossyList(BusinessFileLine.self, forKey: .lines)
        updatedAt = c.lenient(String.self, forKey: .updatedAt)
    }
}

/// One line of the file: what a source says, and what the owner did with it.
public struct BusinessFileLine: Decodable, Sendable, Hashable, Identifiable {
    public let key: String
    public let label: String
    public let value: String?
    public let source: String?
    public let sourceLabel: String?
    public let checkedOn: String?
    /// `confirmed`, `found`, `fixed`, `missing` or `hidden`.
    public let status: String
    public let official: Bool
    public let canFix: Bool
    public let canHide: Bool
    public let sourceValue: String?
    public let ownerValue: String?
    public let at: String?
    /// An official record's licence, bond or insurance line takes the owner's own answer under it.
    public let canRespond: Bool
    public let response: BusinessOwnerResponse?
    /// Official lines: `good`, `warn` (ends within 30 days) or `bad`, as on the public page.
    public let state: String?

    public var id: String {
        key
    }

    private enum CodingKeys: String, CodingKey {
        case key, label, value, source, status, official, at, response, state
        case sourceLabel = "source_label"
        case checkedOn = "checked_on"
        case canFix = "can_fix"
        case canHide = "can_hide"
        case canRespond = "can_respond"
        case sourceValue = "source_value"
        case ownerValue = "owner_value"
    }

    public init(
        key: String,
        label: String,
        value: String?,
        source: String? = nil,
        sourceLabel: String? = nil,
        checkedOn: String? = nil,
        status: String,
        official: Bool = false,
        canFix: Bool = true,
        canHide: Bool = true,
        sourceValue: String? = nil,
        ownerValue: String? = nil,
        at: String? = nil,
        canRespond: Bool = false,
        response: BusinessOwnerResponse? = nil,
        state: String? = nil
    ) {
        self.key = key
        self.label = label
        self.value = value
        self.source = source
        self.sourceLabel = sourceLabel
        self.checkedOn = checkedOn
        self.status = status
        self.official = official
        self.canFix = canFix
        self.canHide = canHide
        self.sourceValue = sourceValue
        self.ownerValue = ownerValue
        self.at = at
        self.canRespond = canRespond
        self.response = response
        self.state = state
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        key = try c.decode(String.self, forKey: .key)
        label = c.lenient(String.self, forKey: .label) ?? key
        value = c.lenient(String.self, forKey: .value)
        source = c.lenient(String.self, forKey: .source)
        sourceLabel = c.lenient(String.self, forKey: .sourceLabel)
        checkedOn = c.lenient(String.self, forKey: .checkedOn)
        status = c.lenient(String.self, forKey: .status) ?? "found"
        official = c.lenient(Bool.self, forKey: .official) ?? false
        canFix = c.lenient(Bool.self, forKey: .canFix) ?? !official
        canHide = c.lenient(Bool.self, forKey: .canHide) ?? !official
        sourceValue = c.lenient(String.self, forKey: .sourceValue)
        ownerValue = c.lenient(String.self, forKey: .ownerValue)
        at = c.lenient(String.self, forKey: .at)
        canRespond = c.lenient(Bool.self, forKey: .canRespond) ?? false
        response = c.lenient(BusinessOwnerResponse.self, forKey: .response)
        state = c.lenient(String.self, forKey: .state)
    }

    /// Kinds of official record line: grouped as "Licence, bond and insurance" and confirmed together.
    static let officialKinds: Set<String> = [
        "licence", "bond", "insurance", "registration", "nonprofit", "health_credential", "carrier"
    ]

    /// A licence, bond or insurance line from a linked record. Its key is `<kind>:<record id>`, `<kind>_2` or the
    /// kind alone; an owner's answer is allowed only on these.
    public var isTrustLine: Bool {
        if canRespond { return true }
        let kind = key.split { $0 == ":" || $0 == "_" }.first.map(String.init) ?? key
        return Self.officialKinds.contains(kind) && !canFix && !canHide
    }
}

/// `PATCH …/file` body.
public struct BusinessFileActionRequest: Encodable, Sendable {
    public let key: String
    /// `confirm`, `fix`, `hide`, `unhide`, `respond` or `unrespond`.
    public let action: String
    public let value: String?

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(key, forKey: .key)
        try c.encode(action, forKey: .action)
        try c.encodeIfPresent(value, forKey: .value)
    }

    private enum CodingKeys: String, CodingKey {
        case key, action, value
    }
}

/// `POST …/file/website-check`: what the business's own website says differently from its page. Nothing is saved yet.
public struct BusinessWebsiteCheck: Decodable, Sendable, Hashable {
    public let read: Bool
    public let message: String?
    public var changes: [BusinessWebsiteChange]

    private enum CodingKeys: String, CodingKey {
        case read, message, changes
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        read = c.lenient(Bool.self, forKey: .read) ?? false
        message = c.lenient(String.self, forKey: .message)
        changes = c.lossyList(BusinessWebsiteChange.self, forKey: .changes)
    }
}

/// One line of it. Hours carry the location and the rows its save takes; the other lines, the value a `fix` takes.
public struct BusinessWebsiteChange: Decodable, Sendable, Hashable, Identifiable {
    public let key: String
    public let label: String
    public let now: String?
    public let found: String
    public let value: String?
    public let locationId: String?
    public let hours: [SetBusinessHoursDayRequest]?

    public var id: String {
        key
    }

    private enum CodingKeys: String, CodingKey {
        case key, label, now, found, value, hours
        case locationId = "location_id"
    }
}

private extension String {
    var nilIfBlank: String? {
        trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : self
    }
}
