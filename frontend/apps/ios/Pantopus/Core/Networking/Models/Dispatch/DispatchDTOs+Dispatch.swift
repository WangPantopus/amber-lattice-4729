//
//  DispatchDTOs+Dispatch.swift
//  Pantopus
//
//  The dispatch as each role reads it, its quotes, address, access note and proof ("What do you need?", Track A dispatch; addendum
//  `ta-core` C and D). Every field is read as optional; see
//  `DispatchDTOs.swift`.
//

import Foundation

/// One quote that arrived (`DispatchQuoteDTO`), for the requester's side-by-side. Declines never appear (D2-INV-3).
public struct DispatchQuoteDTO: Decodable, Sendable, Hashable, Identifiable {
    public let inviteId: String
    public let business: DispatchBusinessDTO?
    public let rating: Double?
    public let reviewCount: Int?
    public let licenseVerified: Bool
    public let quoteId: String?
    /// Wave C's own card for this quote (what `GET /api/quotes/:id` answers as `card`).
    public let quoteCard: BusinessQuoteCardDTO?
    public let totalText: String?
    public let depositCents: Int?
    public let depositText: String?
    public let scopeNotes: String?
    public let proposedWindow: DispatchWindowDTO?
    /// Sent back on approve exactly as received (D2-INV-5).
    public let termsDigest: String?
    public let roomId: String?
    /// `quoted` or `accepted`.
    public let state: String?

    public var id: String {
        inviteId
    }

    private enum CodingKeys: String, CodingKey {
        case business, rating, state
        case inviteId = "invite_id"
        case reviewCount = "review_count"
        case licenseVerified = "license_verified"
        case quoteId = "quote_id"
        case quoteCard = "quote_card"
        case totalText = "total_text"
        case depositCents = "deposit_cents"
        case depositText = "deposit_text"
        case scopeNotes = "scope_notes"
        case proposedWindow = "proposed_window"
        case termsDigest = "terms_digest"
        case roomId = "room_id"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let inviteId = c.lenient(String.self, forKey: .inviteId), !inviteId.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .inviteId, in: c, debugDescription: "A quote without an invite")
        }
        self.inviteId = inviteId
        business = c.lenient(DispatchBusinessDTO.self, forKey: .business)
        rating = c.lenient(Double.self, forKey: .rating)
        reviewCount = c.lenient(Int.self, forKey: .reviewCount)
        licenseVerified = c.lenient(Bool.self, forKey: .licenseVerified) ?? false
        quoteId = c.lenient(String.self, forKey: .quoteId)
        quoteCard = c.lenient(BusinessQuoteCardDTO.self, forKey: .quoteCard)
        totalText = c.lenient(String.self, forKey: .totalText)
        depositCents = c.lenient(Int.self, forKey: .depositCents)
        depositText = c.lenient(String.self, forKey: .depositText)
        scopeNotes = c.lenient(String.self, forKey: .scopeNotes)
        proposedWindow = c.lenient(DispatchWindowDTO.self, forKey: .proposedWindow)
        termsDigest = c.lenient(String.self, forKey: .termsDigest)
        roomId = c.lenient(String.self, forKey: .roomId)
        state = c.lenient(String.self, forKey: .state)
    }

    var hasDeposit: Bool {
        (depositCents ?? 0) > 0
    }
}

/// What this viewer may do now; anything absent is not offered.
public struct DispatchActionsDTO: Decodable, Sendable, Hashable {
    public let route: Bool
    public let approve: Bool
    public let cancel: Bool
    public let confirm: Bool
    public let attention: Bool
    /// The business doing it: "On my way".
    public let markInMotion: Bool
    /// The business doing it: "Done", with proof.
    public let reportDone: Bool
    /// An invited business: send a quote.
    public let quote: Bool
    /// An invited business: pass, privately.
    public let decline: Bool

    static let none = DispatchActionsDTO()

    private init() {
        route = false
        approve = false
        cancel = false
        confirm = false
        attention = false
        markInMotion = false
        reportDone = false
        quote = false
        decline = false
    }

    private enum CodingKeys: String, CodingKey {
        case route, approve, cancel, confirm, attention, quote, decline
        case markInMotion = "mark_in_motion"
        case reportDone = "report_done"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        route = c.lenient(Bool.self, forKey: .route) ?? false
        approve = c.lenient(Bool.self, forKey: .approve) ?? false
        cancel = c.lenient(Bool.self, forKey: .cancel) ?? false
        confirm = c.lenient(Bool.self, forKey: .confirm) ?? false
        attention = c.lenient(Bool.self, forKey: .attention) ?? false
        markInMotion = c.lenient(Bool.self, forKey: .markInMotion) ?? false
        reportDone = c.lenient(Bool.self, forKey: .reportDone) ?? false
        quote = c.lenient(Bool.self, forKey: .quote) ?? false
        decline = c.lenient(Bool.self, forKey: .decline) ?? false
    }

    var hasBarButtons: Bool {
        confirm || attention || cancel || markInMotion || reportDone || quote || decline
    }
}

/// The street: the requester always; the business doing the job only while it is on (D2-INV-2).
public struct DispatchAddressDTO: Decodable, Sendable, Hashable {
    public let line1: String?
    public let line2: String?
    public let city: String?
    public let state: String?
    public let postalCode: String?

    private enum CodingKeys: String, CodingKey {
        case line1, line2, city, state
        case postalCode = "postal_code"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        line1 = c.lenient(String.self, forKey: .line1)
        line2 = c.lenient(String.self, forKey: .line2)
        city = c.lenient(String.self, forKey: .city)
        state = c.lenient(String.self, forKey: .state)
        postalCode = c.lenient(String.self, forKey: .postalCode)
    }

    /// Two lines to show, or nil.
    var shown: String? {
        let street = [line1, line2].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
        let place = [city, [state, postalCode].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ")]
            .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
        let lines = [street, place].filter { !$0.isEmpty }
        return lines.isEmpty ? nil : lines.joined(separator: "\n")
    }
}

/// How the business gets in (`AccessDTO`). The note itself only where the server unlocks it.
public struct DispatchAccessDTO: Decodable, Sendable, Hashable {
    public let kind: String?
    public let hasInstructions: Bool
    public let instructions: String?
    public let validFrom: String?
    public let expiresAt: String?

    private enum CodingKeys: String, CodingKey {
        case kind, instructions
        case hasInstructions = "has_instructions"
        case validFrom = "valid_from"
        case expiresAt = "expires_at"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = c.lenient(String.self, forKey: .kind)
        hasInstructions = c.lenient(Bool.self, forKey: .hasInstructions) ?? false
        instructions = c.lenient(String.self, forKey: .instructions)
        validFrom = c.lenient(String.self, forKey: .validFrom)
        expiresAt = c.lenient(String.self, forKey: .expiresAt)
    }
}

/// What the business left when it reported the job done.
public struct DispatchProofDTO: Decodable, Sendable, Hashable {
    public let notes: String?
    public let media: [DispatchPhotoDTO]
    public let reportedAt: String?

    private enum CodingKeys: String, CodingKey {
        case notes, media
        case reportedAt = "reported_at"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        notes = c.lenient(String.self, forKey: .notes)
        media = c.lossyList(DispatchPhotoDTO.self, forKey: .media)
        reportedAt = c.lenient(String.self, forKey: .reportedAt)
    }

    var isEmpty: Bool {
        media.isEmpty && (notes ?? "").isEmpty
    }
}

/// "Something's wrong" was opened: the support link both sides get.
public struct DispatchAttentionDTO: Decodable, Sendable, Hashable {
    public let openedAt: String?
    public let supportUrl: String?

    private enum CodingKeys: String, CodingKey {
        case openedAt = "opened_at"
        case supportUrl = "support_url"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        openedAt = c.lenient(String.self, forKey: .openedAt)
        supportUrl = c.lenient(String.self, forKey: .supportUrl)
    }
}

/// A Wave C deposit to pay by card (`pay` on approve, `pending_approval.pay`).
public struct DispatchPayDTO: Decodable, Sendable, Hashable {
    public let invoiceId: String
    public let amountText: String?

    private enum CodingKeys: String, CodingKey {
        case invoiceId = "invoice_id"
        case amountText = "amount_text"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let id = c.lenient(String.self, forKey: .invoiceId), !id.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .invoiceId, in: c, debugDescription: "No invoice")
        }
        invoiceId = id
        amountText = c.lenient(String.self, forKey: .amountText)
    }
}

/// Picked, with the deposit still to land.
public struct DispatchPendingApprovalDTO: Decodable, Sendable, Hashable {
    public let inviteId: String?
    public let pay: DispatchPayDTO?

    private enum CodingKeys: String, CodingKey {
        case pay
        case inviteId = "invite_id"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        inviteId = c.lenient(String.self, forKey: .inviteId)
        pay = c.lenient(DispatchPayDTO.self, forKey: .pay)
    }
}

/// A business's own invite (`InviteDTO`, and the list's `DispatchInviteCard`).
public struct DispatchInviteDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let dispatchId: String?
    public let businessId: String?
    /// `sent`, `quoted`, `accepted`, `released` or `expired`.
    public let status: String
    /// "Waiting for your quote", "Quote sent", "This request was filled. Thanks for looking at it."
    public let statusText: String?
    public let sentAt: String?
    public let expiresAt: String?
    public let quoteId: String?
    public let quoteText: String?
    public let proposedWindow: DispatchWindowDTO?
    // The list's card adds:
    public let categoryLabel: String?
    public let summary: String?
    public let areaLabel: String?
    public let distanceText: String?
    public let urgency: String?
    public let preferredWindow: DispatchWindowDTO?
    public let photoCount: Int?
    public let licenseRequired: Bool
    public let deepLink: String?

    private enum CodingKeys: String, CodingKey {
        case id, status, summary, urgency
        case dispatchId = "dispatch_id"
        case businessId = "business_id"
        case statusText = "status_text"
        case sentAt = "sent_at"
        case expiresAt = "expires_at"
        case quoteId = "quote_id"
        case quoteText = "quote_text"
        case proposedWindow = "proposed_window"
        case categoryLabel = "category_label"
        case areaLabel = "area_label"
        case distanceText = "distance_text"
        case preferredWindow = "preferred_window"
        case photoCount = "photo_count"
        case licenseRequired = "license_required"
        case deepLink = "deep_link"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let id = c.lenient(String.self, forKey: .id), !id.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .id, in: c, debugDescription: "An invite without an id")
        }
        self.id = id
        dispatchId = c.lenient(String.self, forKey: .dispatchId)
        businessId = c.lenient(String.self, forKey: .businessId)
        status = c.lenient(String.self, forKey: .status) ?? ""
        statusText = c.lenient(String.self, forKey: .statusText)
        sentAt = c.lenient(String.self, forKey: .sentAt)
        expiresAt = c.lenient(String.self, forKey: .expiresAt)
        quoteId = c.lenient(String.self, forKey: .quoteId)
        quoteText = c.lenient(String.self, forKey: .quoteText)
        proposedWindow = c.lenient(DispatchWindowDTO.self, forKey: .proposedWindow)
        categoryLabel = c.lenient(String.self, forKey: .categoryLabel)
        summary = c.lenient(String.self, forKey: .summary)
        areaLabel = c.lenient(String.self, forKey: .areaLabel)
        distanceText = c.lenient(String.self, forKey: .distanceText)
        urgency = c.lenient(String.self, forKey: .urgency)
        preferredWindow = c.lenient(DispatchWindowDTO.self, forKey: .preferredWindow)
        photoCount = c.lenient(Int.self, forKey: .photoCount)
        licenseRequired = c.lenient(Bool.self, forKey: .licenseRequired) ?? false
        deepLink = c.lenient(String.self, forKey: .deepLink)
    }

    /// Where it is, as far as a business may know before quoting: the area and roughly how far.
    var whereText: String? {
        let parts = [areaLabel, distanceText].compactMap { $0 }.filter { !$0.isEmpty }
        return parts.isEmpty ? nil : parts.joined(separator: " \u{00B7} ")
    }
}

// MARK: - The dispatch

/// One dispatch, serialized for the caller's role (`DispatchDTO`).
public struct DispatchDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    /// `requester`, `invited`, `fulfiller` or `released`.
    public let viewerRole: String?
    public let dispatchKind: String?
    public let routeMode: String?
    public let licenseRequired: Bool
    /// "Camas, WA": all an invited business ever sees of where.
    public let areaLabel: String?
    public let scope: DispatchScopeDTO?
    public let createdAt: String?
    // The requester and the business doing it:
    public let status: String?
    public let statusText: String?
    public let scheduledWindow: DispatchWindowDTO?
    public let priceText: String?
    public let depositText: String?
    public let linkedQuoteId: String?
    public let roomId: String?
    public let completionProof: DispatchProofDTO?
    public let attention: DispatchAttentionDTO?
    // The requester:
    public let homeId: String?
    public let routingExpiresAt: String?
    public let invitedBusinesses: [DispatchBusinessDTO]
    public let quotes: [DispatchQuoteDTO]
    public let fulfiller: DispatchBusinessDTO?
    public let pendingApproval: DispatchPendingApprovalDTO?
    /// An invited or released business:
    public let invite: DispatchInviteDTO?
    // Where unlocked:
    public let address: DispatchAddressDTO?
    public let access: DispatchAccessDTO?
    /// The business doing it, from scheduled on.
    public let customer: DispatchBusinessDTO?
    public let distanceText: String?
    public let actions: DispatchActionsDTO

    private enum CodingKeys: String, CodingKey {
        case id, scope, status, attention, quotes, fulfiller, invite, address, access, customer, actions
        case viewerRole = "viewer_role"
        case dispatchKind = "dispatch_kind"
        case routeMode = "route_mode"
        case licenseRequired = "license_required"
        case areaLabel = "area_label"
        case createdAt = "created_at"
        case statusText = "status_text"
        case scheduledWindow = "scheduled_window"
        case priceText = "price_text"
        case depositText = "deposit_text"
        case linkedQuoteId = "linked_quote_id"
        case roomId = "room_id"
        case completionProof = "completion_proof"
        case homeId = "home_id"
        case routingExpiresAt = "routing_expires_at"
        case invitedBusinesses = "invited_businesses"
        case pendingApproval = "pending_approval"
        case distanceText = "distance_text"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let id = c.lenient(String.self, forKey: .id), !id.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .id, in: c, debugDescription: "A dispatch without an id")
        }
        self.id = id
        viewerRole = c.lenient(String.self, forKey: .viewerRole)
        dispatchKind = c.lenient(String.self, forKey: .dispatchKind)
        routeMode = c.lenient(String.self, forKey: .routeMode)
        licenseRequired = c.lenient(Bool.self, forKey: .licenseRequired) ?? false
        areaLabel = c.lenient(String.self, forKey: .areaLabel)
        scope = c.lenient(DispatchScopeDTO.self, forKey: .scope)
        createdAt = c.lenient(String.self, forKey: .createdAt)
        status = c.lenient(String.self, forKey: .status)
        statusText = c.lenient(String.self, forKey: .statusText)
        scheduledWindow = c.lenient(DispatchWindowDTO.self, forKey: .scheduledWindow)
        priceText = c.lenient(String.self, forKey: .priceText)
        depositText = c.lenient(String.self, forKey: .depositText)
        linkedQuoteId = c.lenient(String.self, forKey: .linkedQuoteId)
        roomId = c.lenient(String.self, forKey: .roomId)
        completionProof = c.lenient(DispatchProofDTO.self, forKey: .completionProof)
        attention = c.lenient(DispatchAttentionDTO.self, forKey: .attention)
        homeId = c.lenient(String.self, forKey: .homeId)
        routingExpiresAt = c.lenient(String.self, forKey: .routingExpiresAt)
        invitedBusinesses = c.lossyList(DispatchBusinessDTO.self, forKey: .invitedBusinesses)
        quotes = c.lossyList(DispatchQuoteDTO.self, forKey: .quotes)
        fulfiller = c.lenient(DispatchBusinessDTO.self, forKey: .fulfiller)
        pendingApproval = c.lenient(DispatchPendingApprovalDTO.self, forKey: .pendingApproval)
        invite = c.lenient(DispatchInviteDTO.self, forKey: .invite)
        address = c.lenient(DispatchAddressDTO.self, forKey: .address)
        access = c.lenient(DispatchAccessDTO.self, forKey: .access)
        customer = c.lenient(DispatchBusinessDTO.self, forKey: .customer)
        distanceText = c.lenient(String.self, forKey: .distanceText)
        actions = c.lenient(DispatchActionsDTO.self, forKey: .actions) ?? .none
    }

    /// The words at the top: the job's category, else its words.
    var title: String {
        let words = [scope?.categoryLabel, scope?.summary]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .first { !$0.isEmpty }
        return words ?? "Your request"
    }

    var role: String {
        viewerRole ?? "requester"
    }

    var isBusinessSide: Bool {
        role == "invited" || role == "fulfiller" || role == "released"
    }

    /// Quotes still open to pick.
    var openQuotes: [DispatchQuoteDTO] {
        quotes.filter { $0.state == nil || $0.state == "quoted" }
    }
}

/// `{ dispatch }`: what most dispatch routes answer (and a `409`'s body may carry).
public struct DispatchEnvelope: Decodable, Sendable {
    public let dispatch: DispatchDTO?

    private enum CodingKeys: String, CodingKey {
        case dispatch
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        dispatch = c.lenient(DispatchDTO.self, forKey: .dispatch)
    }
}

/// `GET /api/dispatch/mine` and `GET /api/dispatch/jobs/mine`.
public struct DispatchPage: Decodable, Sendable {
    public let dispatches: [DispatchDTO]
    public let nextCursor: String?

    private enum CodingKeys: String, CodingKey {
        case dispatches
        case nextCursor = "next_cursor"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        dispatches = c.lossyList(DispatchDTO.self, forKey: .dispatches)
        nextCursor = c.lenient(String.self, forKey: .nextCursor)
    }
}
