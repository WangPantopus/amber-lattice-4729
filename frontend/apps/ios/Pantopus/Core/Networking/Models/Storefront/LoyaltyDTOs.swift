//
//  LoyaltyDTOs.swift
//  Pantopus
//
//  A business's punch card (Phase C1): what its page says about it, where a customer stands on it, and how its team sets
//  it up. Every amount and sentence is the server's.
//

import Foundation

public enum LoyaltyKind: String, Codable, Sendable, Hashable {
    /// One for each order.
    case stamps
    /// Every dollar counts.
    case spend
}

public enum LoyaltyRewardKind: String, Codable, Sendable, Hashable {
    case fixedCents = "fixed_cents"
    case percentOff = "percent_off"
}

/// How far someone is on a card.
public struct LoyaltyProgress: Decodable, Sendable, Hashable {
    public let value: Int
    /// Rewards earned and not used yet.
    public let rewards: Int
    /// "3 of 9 orders", "$42.00 of $100.00".
    public let text: String?

    private enum CodingKeys: String, CodingKey {
        case value = "progress_value"
        case rewards = "rewards_available"
        case text = "progress_text"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        value = max(0, c.lenient(Int.self, forKey: .value) ?? 0)
        rewards = max(0, c.lenient(Int.self, forKey: .rewards) ?? 0)
        text = c.lenient(String.self, forKey: .text)
    }

    init(value: Int, rewards: Int, text: String?) {
        self.value = value
        self.rewards = rewards
        self.text = text
    }
}

/// `loyalty_summary` on a business's public page: the card as anyone may see it, and the reader's own progress.
public struct LoyaltySummaryDTO: Decodable, Sendable, Hashable {
    public let title: String
    public let kind: LoyaltyKind
    public let target: Int
    /// "$5.00 off".
    public let rewardText: String
    /// "9 orders", "$100.00 spent".
    public let targetText: String?
    /// "$5.00": the least an order has to be to count.
    public let minOrderText: String?
    /// The reader's own; nil for the business's team.
    public let mine: LoyaltyProgress?
    /// Off again: nothing is earned on it, and its rewards wait.
    public let isActive: Bool

    private enum CodingKeys: String, CodingKey {
        case title
        case kind = "program_kind"
        case target = "target_value"
        case rewardText = "reward_text"
        case targetText = "target_text"
        case minOrderText = "min_order_text"
        case mine = "viewer_card"
        case isActive = "is_active"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        title = try c.decode(String.self, forKey: .title)
        kind = try c.decode(LoyaltyKind.self, forKey: .kind)
        target = try max(1, c.decode(Int.self, forKey: .target))
        rewardText = try c.decode(String.self, forKey: .rewardText)
        targetText = c.lenient(String.self, forKey: .targetText)
        minOrderText = c.lenient(String.self, forKey: .minOrderText)
        mine = c.lenient(LoyaltyProgress.self, forKey: .mine)
        isActive = c.lenient(Bool.self, forKey: .isActive) ?? true
    }

    init(
        title: String,
        kind: LoyaltyKind,
        target: Int,
        rewardText: String,
        targetText: String? = nil,
        minOrderText: String? = nil,
        mine: LoyaltyProgress? = nil,
        isActive: Bool = true
    ) {
        self.title = title
        self.kind = kind
        self.target = max(1, target)
        self.rewardText = rewardText
        self.targetText = targetText
        self.minOrderText = minOrderText
        self.mine = mine
        self.isActive = isActive
    }
}

/// A business as a card names it.
public struct RewardBusinessDTO: Decodable, Sendable, Hashable {
    public let id: String
    public let name: String
    public let username: String?
    public let logoURL: String?

    private enum CodingKeys: String, CodingKey {
        case id, name, username
        case logoURL = "logo_url"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = c.lenient(String.self, forKey: .name) ?? "Business"
        username = c.lenient(String.self, forKey: .username)
        logoURL = c.lenient(String.self, forKey: .logoURL)
    }
}

/// One of the person's own punch cards.
public struct LoyaltyCardDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let business: RewardBusinessDTO
    public let program: LoyaltySummaryDTO
    public let progress: LoyaltyProgress

    private enum CodingKeys: String, CodingKey {
        case id, business, program
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        business = try c.decode(RewardBusinessDTO.self, forKey: .business)
        program = try c.decode(LoyaltySummaryDTO.self, forKey: .program)
        progress = try LoyaltyProgress(from: decoder)
    }
}

/// `GET /api/loyalty/mine`, the newest activity first.
public struct MyLoyaltyCardsResponse: Decodable, Sendable, Hashable {
    public let cards: [LoyaltyCardDTO]

    private enum CodingKeys: String, CodingKey {
        case cards
    }

    public init(from decoder: any Decoder) throws {
        cards = try decoder.container(keyedBy: CodingKeys.self).lossyList(LoyaltyCardDTO.self, forKey: .cards)
    }
}

/// What an order's price says about the card (`loyalty` in the preview): nil while the business has none.
public struct LoyaltyPreviewDTO: Decodable, Sendable, Hashable {
    public let rewardText: String
    public let progress: LoyaltyProgress
    /// The reward is off this order's price.
    public let applied: Bool
    /// Why a reward that was asked for isn't.
    public let error: String?
    /// This order counts on the card once it is accepted and paid.
    public let earns: Bool

    private enum CodingKeys: String, CodingKey {
        case applied, error, earns
        case rewardText = "reward_text"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        rewardText = try c.decode(String.self, forKey: .rewardText)
        progress = try LoyaltyProgress(from: decoder)
        applied = c.lenient(Bool.self, forKey: .applied) ?? false
        error = c.lenient(String.self, forKey: .error)
        earns = c.lenient(Bool.self, forKey: .earns) ?? false
    }
}

// MARK: - The team's setup

/// The card as the team keeps it.
public struct LoyaltyProgramDTO: Decodable, Sendable, Hashable {
    public let isActive: Bool
    public let kind: LoyaltyKind
    public let title: String
    /// Orders, or cents spent.
    public let target: Int
    public let minOrderCents: Int
    public let rewardKind: LoyaltyRewardKind
    /// Cents, or percent.
    public let rewardValue: Int
    public let rewardMaxCents: Int?
    public let rewardExpiresDays: Int?

    private enum CodingKeys: String, CodingKey {
        case title
        case isActive = "is_active"
        case kind = "program_kind"
        case target = "target_value"
        case minOrderCents = "min_order_cents"
        case rewardKind = "reward_kind"
        case rewardValue = "reward_value"
        case rewardMaxCents = "reward_max_cents"
        case rewardExpiresDays = "reward_expires_days"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        isActive = c.lenient(Bool.self, forKey: .isActive) ?? false
        kind = try c.decode(LoyaltyKind.self, forKey: .kind)
        title = try c.decode(String.self, forKey: .title)
        target = try c.decode(Int.self, forKey: .target)
        minOrderCents = c.lenient(Int.self, forKey: .minOrderCents) ?? 500
        rewardKind = try c.decode(LoyaltyRewardKind.self, forKey: .rewardKind)
        rewardValue = try c.decode(Int.self, forKey: .rewardValue)
        rewardMaxCents = c.lenient(Int.self, forKey: .rewardMaxCents)
        rewardExpiresDays = c.lenient(Int.self, forKey: .rewardExpiresDays)
    }
}

public struct LoyaltyStatsDTO: Decodable, Sendable, Hashable {
    public let enrolled: Int
    public let issued: Int
    public let redeemed: Int

    private enum CodingKeys: String, CodingKey {
        case enrolled = "enrolled_count"
        case issued = "rewards_issued"
        case redeemed = "rewards_redeemed"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        enrolled = c.lenientCount(forKey: .enrolled) ?? 0
        issued = c.lenientCount(forKey: .issued) ?? 0
        redeemed = c.lenientCount(forKey: .redeemed) ?? 0
    }
}

/// `GET` and `PUT /api/businesses/:id/loyalty`; no program until the team makes one.
public struct LoyaltyOverviewDTO: Decodable, Sendable, Hashable {
    public let program: LoyaltyProgramDTO?
    public let stats: LoyaltyStatsDTO?

    private enum CodingKeys: String, CodingKey {
        case program, stats
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        program = c.lenient(LoyaltyProgramDTO.self, forKey: .program)
        stats = c.lenient(LoyaltyStatsDTO.self, forKey: .stats)
    }
}

/// The whole card, each time it is saved.
public struct LoyaltyProgramBody: Encodable, Sendable, Hashable {
    public let isActive: Bool
    public let kind: LoyaltyKind
    public let title: String
    public let target: Int
    public let minOrderCents: Int
    public let rewardKind: LoyaltyRewardKind
    public let rewardValue: Int
    public let rewardMaxCents: Int?
    public let rewardExpiresDays: Int?

    private enum CodingKeys: String, CodingKey {
        case title
        case isActive = "is_active"
        case kind = "program_kind"
        case target = "target_value"
        case minOrderCents = "min_order_cents"
        case rewardKind = "reward_kind"
        case rewardValue = "reward_value"
        case rewardMaxCents = "reward_max_cents"
        case rewardExpiresDays = "reward_expires_days"
    }
}
