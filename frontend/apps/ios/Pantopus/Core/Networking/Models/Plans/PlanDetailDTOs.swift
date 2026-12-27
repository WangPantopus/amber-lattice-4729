//
//  PlanDetailDTOs.swift
//  Pantopus
//
//  Nearby Plans: `PlanDetail`, the private half of a plan (brief section 5).
//  Only the host and the people who are in receive it: the exact place, the
//  host's note, the people going, the chat and the viewer's own request.
//  Always read with the `sensitive` store kind (never saved, always
//  re-checked), so a removed guest never sees an address from a copy.
//

import Foundation

// MARK: - Plan detail

/// The exact place, for the host and people who are in only. An online plan
/// (Plans step 3) has no point and no address: the link and its site instead.
public struct PlanPlaceDTO: Codable, Sendable, Hashable {
    public let name: String?
    public let address: String?
    /// Nil for an online plan.
    public let latitude: Double?
    public let longitude: Double?
    /// The host's note for people who are in.
    public let note: String?
    /// An online plan: the link people join with, and its site without `www.` ("meet.google.com").
    public let link: String?
    public let linkHost: String?

    enum CodingKeys: String, CodingKey {
        case name, address, latitude, longitude, note, link
        case linkHost = "link_host"
    }
}

/// Someone going, as the host and other people who are in see them.
public struct PlanPersonDTO: Codable, Sendable, Hashable, Identifiable {
    public let userId: String
    public let displayName: String
    public let avatarUrl: String?
    public let partySize: Int
    public let verifiedAddress: Bool
    public let isHost: Bool
    public let onMyWay: Bool
    /// Host only: the person's request, for "Remove from plan".
    public let requestId: String?
    /// Host only: how far they live, as a band.
    public let distanceBand: PlanDistanceBand?
    /// Host only: the host had them at a plan before.
    public let hostedBefore: Bool
    /// Host only: plans they joined before.
    public let plansJoined: Int?
    /// Host only: an account under 30 days old.
    public let newToPantopus: Bool
    /// Host only: asked "Still coming?" and hasn't answered.
    public let reconfirmNeeded: Bool
    /// Host only, playdates: how many kids come and their age bands (never names). With `guests=1` on a plan with
    /// kids welcome, everyone's kids.
    public let kidsCount: Int?
    public let kidsAgeBands: [PlanKidsAgeBand]?
    /// Plans for the holidays H1 (`guests=1`): a guest without an account who is in. No profile; `userId` is
    /// "guest:" and their invitation's id.
    public let isGuest: Bool
    public let guestId: String?
    /// Plans for the holidays B1, staff only: the guest's free thing, ready or used ("Mark used").
    public let deal: PlanPersonDealDTO?
    /// B2, staff only: what the guest paid and who brought them.
    public let paid: PlanPersonPaidDTO?
    /// Chip in (08-extras section 3), the host only: whether they marked it and the key "Mark paid" sends.
    public let chipIn: PlanPersonChipInDTO?
    /// The host only: what they wrote with their answer ("I'll bring bread").
    public let note: String?

    public var id: String {
        userId
    }

    enum CodingKeys: String, CodingKey {
        case userId = "user_id"
        case displayName = "display_name"
        case avatarUrl = "avatar_url"
        case partySize = "party_size"
        case verifiedAddress = "verified_address"
        case isHost = "is_host"
        case onMyWay = "on_my_way"
        case requestId = "request_id"
        case distanceBand = "distance_band"
        case hostedBefore = "hosted_before"
        case plansJoined = "plans_joined"
        case newToPantopus = "new_to_pantopus"
        case reconfirmNeeded = "reconfirm_needed"
        case kidsCount = "kids_count"
        case kidsAgeBands = "kids_age_bands"
        case isGuest = "guest"
        case guestId = "guest_id"
        case deal, paid, note
        case chipIn = "chip_in"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        note = try? container.decodeIfPresent(String.self, forKey: .note)
        guestId = try container.decodeIfPresent(String.self, forKey: .guestId)
        isGuest = try (container.decodeIfPresent(Bool.self, forKey: .isGuest) ?? false) && guestId != nil
        if isGuest, let guestId {
            userId = try container.decodeIfPresent(String.self, forKey: .userId) ?? "guest:\(guestId)"
        } else {
            userId = try container.decode(String.self, forKey: .userId)
        }
        displayName = try container.decode(String.self, forKey: .displayName)
        avatarUrl = try container.decodeIfPresent(String.self, forKey: .avatarUrl)
        partySize = try container.decodeIfPresent(Int.self, forKey: .partySize) ?? 1
        verifiedAddress = try container.decodeIfPresent(Bool.self, forKey: .verifiedAddress) ?? false
        isHost = try container.decodeIfPresent(Bool.self, forKey: .isHost) ?? false
        onMyWay = try container.decodeIfPresent(Bool.self, forKey: .onMyWay) ?? false
        requestId = try container.decodeIfPresent(String.self, forKey: .requestId)
        distanceBand = try? container.decodeIfPresent(PlanDistanceBand.self, forKey: .distanceBand)
        hostedBefore = try container.decodeIfPresent(Bool.self, forKey: .hostedBefore) ?? false
        plansJoined = try container.decodeIfPresent(Int.self, forKey: .plansJoined)
        newToPantopus = try container.decodeIfPresent(Bool.self, forKey: .newToPantopus) ?? false
        reconfirmNeeded = try container.decodeIfPresent(Bool.self, forKey: .reconfirmNeeded) ?? false
        kidsCount = try container.decodeIfPresent(Int.self, forKey: .kidsCount)
        kidsAgeBands = try? container.decodeIfPresent([PlanKidsAgeBand].self, forKey: .kidsAgeBands)
        deal = try? container.decodeIfPresent(PlanPersonDealDTO.self, forKey: .deal)
        paid = try? container.decodeIfPresent(PlanPersonPaidDTO.self, forKey: .paid)
        chipIn = try? container.decodeIfPresent(PlanPersonChipInDTO.self, forKey: .chipIn)
    }
}

/// `GET /api/plans/:id`: a `PlanDetail` for the host and people who are in,
/// a `PlanCard` for everyone else allowed to see it. The private fields are
/// nil for a card. Always read with the `sensitive` store kind.
public struct PlanDetailDTO: Decodable, Sendable, Hashable, Identifiable {
    public let card: PlanCardDTO
    public let place: PlanPlaceDTO?
    public let people: [PlanPersonDTO]?
    public let chatRoomId: String?
    /// False once the chat is read-only or the plan was cancelled.
    public let chatOpen: Bool?
    /// The host's note when they cancelled.
    public let cancelNote: String?
    /// In the answer to a change only: a café has a table for the plan as it was (contract 15, section 6.3).
    public let tableQuestion: TableQuestionDTO?
    /// The host's alone: how the table at the plan's café stands (contract 15, section 6.7).
    public let tableRow: PlanTableRowDTO?
    /// Whether the viewer saved it; nil from a server that can't save a plan, and on a list's row.
    public let saved: Bool?

    public var id: String {
        card.id
    }

    enum CodingKeys: String, CodingKey {
        case place, people, saved
        case chatRoomId = "chat_room_id"
        case chatOpen = "chat_open"
        case cancelNote = "cancel_note"
        case tableQuestion = "table_question"
        case tableRow = "table_row"
    }

    public init(from decoder: any Decoder) throws {
        card = try PlanCardDTO(from: decoder)
        let container = try decoder.container(keyedBy: CodingKeys.self)
        place = try? container.decodeIfPresent(PlanPlaceDTO.self, forKey: .place)
        people = (try? container.decodeIfPresent(LossyList<PlanPersonDTO>.self, forKey: .people))?.items
        chatRoomId = try container.decodeIfPresent(String.self, forKey: .chatRoomId)
        chatOpen = try container.decodeIfPresent(Bool.self, forKey: .chatOpen)
        cancelNote = try container.decodeIfPresent(String.self, forKey: .cancelNote)
        tableQuestion = try? container.decodeIfPresent(TableQuestionDTO.self, forKey: .tableQuestion)
        tableRow = container.lenient(PlanTableRowDTO.self, forKey: .tableRow)
        saved = try? container.decodeIfPresent(Bool.self, forKey: .saved)
    }

    /// The viewer's own request.
    public var myRequest: PlanMyRequestDTO? {
        card.myRequest
    }

    /// Host only: the plan's automatic rules.
    public var autoRules: [PlanAutoRule]? {
        card.autoRules
    }

    /// A card with nothing private yet: seeds the plan screen from a list row
    /// until the detail read answers.
    public init(card: PlanCardDTO) {
        self.card = card
        place = nil
        people = nil
        chatRoomId = nil
        chatOpen = nil
        cancelNote = nil
        tableQuestion = nil
        tableRow = nil
        saved = nil
    }
}

// MARK: - The viewer's request

/// The viewer's own request, on every card and detail (their own data only).
/// What the host's change asked "Still coming?" about (the PLAN_CHANGED push's words).
public enum PlanReconfirmReason: String, Decodable, Sendable, Hashable {
    case time, place, both
}

public struct PlanMyRequestDTO: Decodable, Sendable, Hashable {
    public let id: String
    public let status: PlanRequestStatus
    public let partySize: Int?
    public let note: String?
    public let kidsCount: Int?
    public let kidsAgeBands: [PlanKidsAgeBand]?
    public let reconfirmNeeded: Bool?
    /// Set while `reconfirmNeeded`; nil from servers before it was added.
    public let reconfirmReason: PlanReconfirmReason?
    public let onMyWay: Bool?
    public let waitlistPosition: Int?
    public let decidedBy: String?
    public let decidedAt: String?
    public let createdAt: String?
    public let asksLeft: Int?

    enum CodingKeys: String, CodingKey {
        case id, status, note
        case partySize = "party_size"
        case kidsCount = "kids_count"
        case kidsAgeBands = "kids_age_bands"
        case reconfirmNeeded = "reconfirm_needed"
        case reconfirmReason = "reconfirm_reason"
        case onMyWay = "on_my_way"
        case waitlistPosition = "waitlist_position"
        case decidedBy = "decided_by"
        case decidedAt = "decided_at"
        case createdAt = "created_at"
        case asksLeft = "asks_left"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        status = try container.decodeIfPresent(PlanRequestStatus.self, forKey: .status) ?? .pending
        partySize = try container.decodeIfPresent(Int.self, forKey: .partySize)
        note = try container.decodeIfPresent(String.self, forKey: .note)
        kidsCount = try container.decodeIfPresent(Int.self, forKey: .kidsCount)
        let bands = try? container.decodeIfPresent([String].self, forKey: .kidsAgeBands)
        kidsAgeBands = bands?.compactMap(PlanKidsAgeBand.init(rawValue:))
        reconfirmNeeded = try container.decodeIfPresent(Bool.self, forKey: .reconfirmNeeded)
        reconfirmReason = try? container.decodeIfPresent(PlanReconfirmReason.self, forKey: .reconfirmReason)
        onMyWay = try container.decodeIfPresent(Bool.self, forKey: .onMyWay)
        waitlistPosition = try container.decodeIfPresent(Int.self, forKey: .waitlistPosition)
        decidedBy = try container.decodeIfPresent(String.self, forKey: .decidedBy)
        decidedAt = try container.decodeIfPresent(String.self, forKey: .decidedAt)
        createdAt = try container.decodeIfPresent(String.self, forKey: .createdAt)
        asksLeft = try container.decodeIfPresent(Int.self, forKey: .asksLeft)
    }
}

// MARK: - Your standing

/// `/mine`'s `viewer`: whether playdates are open to this person.
public struct MyPlansViewer: Decodable, Sendable, Hashable {
    /// A verified resident (postcard, document, landlord or admin).
    public let verifiedAddress: Bool
    /// Verified, with `plans_playdates` on.
    public let seesPlaydates: Bool

    enum CodingKeys: String, CodingKey {
        case verifiedAddress = "verified_address"
        case seesPlaydates = "sees_playdates"
    }
}
