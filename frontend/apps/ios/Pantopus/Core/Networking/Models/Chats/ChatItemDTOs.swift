//
//  ChatItemDTOs.swift
//  Pantopus
//
//  Anything in Pantopus, in a chat. The server works out each card for the
//  person reading it (`backend/services/chatItems`).
//

import Foundation

/// A button on a card. `needs` is what the app asks for before it sends the answer.
public struct ChatItemActionDTO: Codable, Sendable, Hashable, Identifiable {
    /// "Tell Maya you can't after all?": asked with these words before the action is sent.
    public struct Confirm: Codable, Sendable, Hashable {
        public let title: String
        public let body: String?
        public let yes: String
        public let no: String
    }

    public let id: String
    public let label: String
    public let style: String
    public let needs: String?
    public let confirm: Confirm?

    public var isPrimary: Bool {
        style == "primary"
    }
}

public struct ChatItemCardDTO: Codable, Sendable, Hashable, Identifiable {
    public let kind: String
    public let id: String
    /// False: gone, or not something this reader may open. It then says nothing about it.
    public let available: Bool
    public let label: String
    public let icon: String
    public let title: String
    public let detail: String?
    public let note: String?
    public let tone: String?
    public let imageURL: String?
    public let startsAt: String?
    /// A path on the web, which `DeepLinkRouter` opens here.
    public let href: String?
    public let actionLabel: String?
    public let actions: [ChatItemActionDTO]
    /// Only in the + menu of a one-to-one chat: false when the other person couldn't open it.
    public let theyCanSee: Bool?
    /// Only in a list to pick from: the heading it goes under, "Plans".
    public let group: String?

    private enum CodingKeys: String, CodingKey {
        case kind, id, available, label, icon, title, detail, note, tone, href, actions, group
        case imageURL = "image_url"
        case startsAt = "starts_at"
        case actionLabel = "action_label"
        case theyCanSee = "they_can_see"
    }

    public var ref: ChatItemRef {
        ChatItemRef(kind: kind, id: id)
    }
}

/// What a message points to: a kind and an id, never the thing's details.
public struct ChatItemRef: Codable, Sendable, Hashable, Identifiable {
    public let kind: String
    public let id: String

    public init(kind: String, id: String) {
        self.kind = kind
        self.id = id
    }
}

/// What a request asks its sender for: `text`, `time`, `home` or `plan`.
public struct ChatAskFieldDTO: Decodable, Sendable, Hashable, Identifiable {
    public let key: String
    public let kind: String
    public let label: String
    public let placeholder: String?
    public let max: Int?

    public var id: String {
        key
    }
}

public struct ChatAskKindDTO: Decodable, Sendable, Hashable, Identifiable {
    public let type: String
    public let label: String
    public let icon: String
    public let fields: [ChatAskFieldDTO]
    /// What happens when it is sent, when its fields don't say it, and what its button says.
    public let about: String?
    public let submit: String?

    public var id: String {
        type
    }
}

/// What someone can send and ask for in one conversation.
public struct ChatItemMenuDTO: Decodable, Sendable, Hashable {
    public struct Kind: Decodable, Sendable, Hashable {
        public let kind: String
        public let label: String
        public let icon: String
    }

    public let canShare: Bool
    /// Why not, to show in place of what can be sent.
    public let reason: String?
    public let send: [Kind]
    public let ask: [ChatAskKindDTO]

    private enum CodingKeys: String, CodingKey {
        case reason, send, ask
        case canShare = "can_share"
    }
}

public struct ChatItemMineResponse: Decodable, Sendable {
    public let cards: [ChatItemCardDTO]
}

public struct ChatItemCardsResponse: Decodable, Sendable {
    /// By message id.
    public let cards: [String: ChatItemCardDTO]
}

public struct ChatItemActResponse: Decodable, Sendable {
    public let card: ChatItemCardDTO?
}

public struct ChatItemHomeDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let address: String
}

public struct ChatItemHomesResponse: Decodable, Sendable {
    public let homes: [ChatItemHomeDTO]
}

public struct ChatItemCheckResponse: Decodable, Sendable {
    public struct Person: Decodable, Sendable, Hashable {
        public let id: String
        public let name: String
    }

    public let card: ChatItemCardDTO
    public let cannotSee: [Person]

    private enum CodingKeys: String, CodingKey {
        case card
        case cannotSee = "cannot_see"
    }
}
