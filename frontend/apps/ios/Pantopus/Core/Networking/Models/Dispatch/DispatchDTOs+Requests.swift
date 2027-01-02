//
//  DispatchDTOs+Requests.swift
//  Pantopus
//
//  Drafting, listing and answering, and the request bodies ("What do you need?", Track A dispatch; addendum `ta-core` C and D). Every field
//  is read as optional; see
//  `DispatchDTOs.swift`.
//

import Foundation

// MARK: - Drafting

/// A shop purchase: Wave D's storefront takes it, never a second checkout here.
public struct DispatchStorefrontHandoffDTO: Decodable, Sendable, Hashable {
    public struct Item: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let name: String
        public let priceText: String?
        public let imageUrl: String?
        /// `/b/<username>?item=<id>&order=1&source=dispatch`
        public let deepLink: String?

        private enum CodingKeys: String, CodingKey {
            case id, name
            case priceText = "price_text"
            case imageUrl = "image_url"
            case deepLink = "deep_link"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            guard let id = c.lenient(String.self, forKey: .id), !id.isEmpty else {
                throw DecodingError.dataCorruptedError(forKey: .id, in: c, debugDescription: "An item without an id")
            }
            self.id = id
            name = c.lenient(String.self, forKey: .name) ?? ""
            priceText = c.lenient(String.self, forKey: .priceText)
            imageUrl = c.lenient(String.self, forKey: .imageUrl)
            deepLink = c.lenient(String.self, forKey: .deepLink)
        }
    }

    public let username: String
    public let business: DispatchBusinessDTO?
    public let items: [Item]
    /// `/b/<username>?order=1&source=dispatch`
    public let deepLink: String?

    private enum CodingKeys: String, CodingKey {
        case username, business, items
        case deepLink = "deep_link"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let business = c.lenient(DispatchBusinessDTO.self, forKey: .business)
        guard let username = c.lenient(String.self, forKey: .username) ?? business?.username, !username.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .username, in: c, debugDescription: "A storefront without a page")
        }
        self.username = username
        self.business = business
        items = c.lossyList(Item.self, forKey: .items)
        deepLink = c.lenient(String.self, forKey: .deepLink)
    }

    /// The page to open: the server's link, else the business's page.
    var link: String {
        if let deepLink, deepLink.hasPrefix("/") { return deepLink }
        return "/b/\(username)?order=1&source=dispatch"
    }
}

/// D2-INV-4: with nobody to suggest, a calm ask to post on Pulse instead.
public struct DispatchFallbackDTO: Decodable, Sendable, Hashable {
    public let kind: String?
    public let text: String?

    private enum CodingKeys: String, CodingKey {
        case kind, text
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = c.lenient(String.self, forKey: .kind)
        text = c.lenient(String.self, forKey: .text)
    }
}

/// `POST /api/dispatch/draft` (and `GET /api/dispatch/:id` while drafting): the draft the person checks before
/// anything is sent.
public struct DispatchDraftResponse: Decodable, Sendable {
    public let dispatch: DispatchDTO?
    /// `business_quote`, `direct_rebook`, `wave_d_storefront`, …
    public let suggestedRoute: String?
    public let licenseRequired: Bool
    public let candidates: [DispatchCandidateDTO]
    public let storefrontHandoff: DispatchStorefrontHandoffDTO?
    public let fallback: DispatchFallbackDTO?
    /// 2B: a price range for paid help, a Crew Day to join.
    public let help: DispatchDraftHelpExtras?
    /// 2C: an item ask's next step, its matches or the watch offer.
    public let goods: DispatchDraftGoodsExtras?

    private enum CodingKeys: String, CodingKey {
        case dispatch, fallback
        case suggestedRoute = "suggested_route"
        case licenseRequired = "license_required"
        case candidates = "candidates_preview"
        case storefrontHandoff = "storefront_handoff"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        dispatch = c.lenient(DispatchDTO.self, forKey: .dispatch)
        suggestedRoute = c.lenient(String.self, forKey: .suggestedRoute)
        licenseRequired = c.lenient(Bool.self, forKey: .licenseRequired) ?? false
        candidates = c.lossyList(DispatchCandidateDTO.self, forKey: .candidates)
        storefrontHandoff = c.lenient(DispatchStorefrontHandoffDTO.self, forKey: .storefrontHandoff)
        fallback = c.lenient(DispatchFallbackDTO.self, forKey: .fallback)
        help = try? DispatchDraftHelpExtras(from: decoder)
        goods = try? DispatchDraftGoodsExtras(from: decoder)
    }

    /// The businesses the person can pick from (never people: those are only ever a count).
    var businesses: [DispatchCandidateDTO.Business] {
        candidates.compactMap(\.business)
    }

    /// The 1-tap rebook: a business they paid before for this, first in the list.
    var rebook: DispatchCandidateDTO.Business? {
        guard suggestedRoute == "direct_rebook", let first = businesses.first, first.paidBefore != nil else { return nil }
        return first
    }
}

/// `POST /api/dispatch/:id/approve`: with `pay`, a Wave C deposit to pay by card now.
public struct DispatchApproveResponse: Decodable, Sendable {
    public let dispatch: DispatchDTO?
    public let pay: DispatchPayDTO?
    /// 2B (a Crew Day home): a card hold for the quote, on the payment sheet.
    public let sheet: DispatchPaymentSheetDTO?

    private enum CodingKeys: String, CodingKey {
        case dispatch, pay
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        dispatch = c.lenient(DispatchDTO.self, forKey: .dispatch)
        pay = c.lenient(DispatchPayDTO.self, forKey: .pay)
        sheet = pay == nil ? c.lenient(DispatchPaymentSheetDTO.self, forKey: .pay) : nil
    }
}

/// `GET /api/dispatch/invites/mine`.
public struct DispatchInvitesPage: Decodable, Sendable {
    public let invites: [DispatchInviteDTO]
    public let nextCursor: String?

    private enum CodingKeys: String, CodingKey {
        case invites
        case nextCursor = "next_cursor"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        invites = c.lossyList(DispatchInviteDTO.self, forKey: .invites)
        nextCursor = c.lenient(String.self, forKey: .nextCursor)
    }
}

/// `POST /api/dispatch/invites/:inviteId/respond`: `{ ok }` for a decline; `{ dispatch, invite, quote_card }` for a
/// quote.
public struct DispatchRespondResponse: Decodable, Sendable {
    public let dispatch: DispatchDTO?
    public let invite: DispatchInviteDTO?
    public let quoteCard: BusinessQuoteCardDTO?

    private enum CodingKeys: String, CodingKey {
        case dispatch, invite
        case quoteCard = "quote_card"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        dispatch = c.lenient(DispatchDTO.self, forKey: .dispatch)
        invite = c.lenient(DispatchInviteDTO.self, forKey: .invite)
        quoteCard = c.lenient(BusinessQuoteCardDTO.self, forKey: .quoteCard)
    }
}

/// The profile's `dispatch` key (`GET /api/users/profile`): present only while `real_world_dispatch` is on for the
/// person.
public struct DispatchSwitchDTO: Decodable, Sendable, Hashable {
    public let enabled: Bool
    /// 2B: paid help from people (already ANDed with the main switch).
    public let paidHelp: Bool
    /// 2C: paid goods (already ANDed with the main switch).
    public let paidGoods: Bool

    private enum CodingKeys: String, CodingKey {
        case enabled
        case paidHelp = "paid_help"
        case paidGoods = "paid_goods"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        enabled = c.lenient(Bool.self, forKey: .enabled) ?? false
        paidHelp = c.lenient(Bool.self, forKey: .paidHelp) ?? false
        paidGoods = c.lenient(Bool.self, forKey: .paidGoods) ?? false
    }
}

// MARK: - Request bodies

public struct DispatchDraftBody: Encodable, Sendable, Hashable {
    public let prompt: String
    public var dispatchKind: String?
    public var homeId: String?
    public var photoFileIds: [String]?
    public var rebookBusinessId: String?
    public let clientRequestId: String

    private enum CodingKeys: String, CodingKey {
        case prompt
        case dispatchKind = "dispatch_kind"
        case homeId = "home_id"
        case photoFileIds = "photo_file_ids"
        case rebookBusinessId = "rebook_business_id"
        case clientRequestId = "client_request_id"
    }
}

public struct DispatchRouteBody: Encodable, Sendable, Hashable {
    public let selectedBusinessIds: [String]
    public var preferredWindow: DispatchWindowDTO?

    private enum CodingKeys: String, CodingKey {
        case selectedBusinessIds = "selected_business_ids"
        case preferredWindow = "preferred_window"
    }
}

public struct DispatchApproveBody: Encodable, Sendable, Hashable {
    public let inviteId: String
    public let termsDigest: String
    public var accessKind: String?
    public var accessInstructions: String?
    public let clientRequestId: String

    private enum CodingKeys: String, CodingKey {
        case inviteId = "invite_id"
        case termsDigest = "terms_digest"
        case accessKind = "access_kind"
        case accessInstructions = "access_instructions"
        case clientRequestId = "client_request_id"
    }
}

/// `POST /:id/access`: how to get in, set or replaced while scheduled.
public struct DispatchAccessBody: Encodable, Sendable, Hashable {
    public var accessKind: String?
    public var accessInstructions: String?
    /// Takes the note back and locks the address at once (`{ revoke: true }`), without calling the job off.
    public var revoke: Bool?

    private enum CodingKeys: String, CodingKey {
        case accessKind = "access_kind"
        case accessInstructions = "access_instructions"
        case revoke
    }
}

/// Why somebody calls off their own request, in the words tasks use. Only they read it again.
public enum DispatchCancelReason: String, Sendable, CaseIterable {
    case changedPlans = "changed_plans"
    case foundSomeoneElse = "found_someone_else"
    case tooExpensive = "too_expensive"
    case other

    public var label: String {
        switch self {
        case .changedPlans: "Changed plans"
        case .foundSomeoneElse: "Found someone else"
        case .tooExpensive: "Too expensive"
        case .other: "Other reason"
        }
    }
}

/// Confirm, "Something's wrong" and cancel: a business acting passes its id in the body.
public struct DispatchActBody: Encodable, Sendable, Hashable {
    public var note: String?
    public var businessId: String?
    /// Cancel only: the requester's own reason, if they gave one (`DispatchCancelReason`).
    public var reason: String?

    private enum CodingKeys: String, CodingKey {
        case note, reason
        case businessId = "business_id"
    }
}

/// A business's answer to an invite: decline (one tap, no reason), or its quote from the Wave C quote form.
/// `POST /invites/:inviteId/preview`: the keys of `respond`'s quote (addendum `ta-core` 2A.Q).
public struct DispatchInvitePreviewBody: Encodable, Sendable, Hashable {
    public let businessId: String
    public let quoteCents: Int
    public let depositCents: Int?
    public let taxCents: Int?
    public let lineItems: [CreateBusinessInvoiceLineItem]

    private enum CodingKeys: String, CodingKey {
        case businessId = "business_id"
        case quoteCents = "quote_cents"
        case depositCents = "deposit_cents"
        case taxCents = "tax_cents"
        case lineItems = "line_items"
    }
}

public struct DispatchRespondBody: Encodable, Sendable, Hashable {
    public struct Window: Encodable, Sendable, Hashable {
        public let startAt: String
        public let endAt: String

        private enum CodingKeys: String, CodingKey {
            case startAt = "start_at"
            case endAt = "end_at"
        }
    }

    public let action: String
    public var businessId: String?
    public var quoteCents: Int?
    public var depositCents: Int?
    public var quoteScopeNotes: String?
    public var proposedWindow: Window?
    public var title: String?
    public var lineItems: [CreateBusinessInvoiceLineItem]?
    public var taxCents: Int?
    public var expiresAt: String?
    public var clientRequestId: String?

    static func decline(businessId: String?) -> DispatchRespondBody {
        DispatchRespondBody(action: "decline", businessId: businessId)
    }

    private enum CodingKeys: String, CodingKey {
        case action, title
        case businessId = "business_id"
        case quoteCents = "quote_cents"
        case depositCents = "deposit_cents"
        case quoteScopeNotes = "quote_scope_notes"
        case proposedWindow = "proposed_window"
        case lineItems = "line_items"
        case taxCents = "tax_cents"
        case expiresAt = "expires_at"
        case clientRequestId = "client_request_id"
    }
}

/// The business doing the job: on its way, then done with proof.
public struct DispatchStatusBody: Encodable, Sendable, Hashable {
    public struct Proof: Encodable, Sendable, Hashable {
        public var mediaFileIds: [String]?
        public var notes: String?

        private enum CodingKeys: String, CodingKey {
            case mediaFileIds = "media_file_ids"
            case notes
        }
    }

    public let status: String
    public var completionProof: Proof?
    public var businessId: String?

    private enum CodingKeys: String, CodingKey {
        case status
        case completionProof = "completion_proof"
        case businessId = "business_id"
    }
}
