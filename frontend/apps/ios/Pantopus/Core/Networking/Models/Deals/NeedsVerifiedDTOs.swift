//
//  NeedsVerifiedDTOs.swift
//  Pantopus
//
//  Pantopus hires by itself, and says yes to a job by itself, only when both people have a verified home and a verified identity
//  (`docs/product/deal-agent/21-hiring-hold-contract.md`). Until then the server says what is missing, in `blocked`, and what the next
//  step is. The identity check is Stripe's, on its own page, as a home's is.
//

import Foundation

/// `blocked` with `NOT_VERIFIED`: the sentence, both rows, and one button at most.
public struct NeedsVerified: Decodable, Sendable, Hashable {
    public let code: String
    public let line: String
    /// The home, then the identity, also the one that is done.
    public let needs: [VerifiedNeed]

    private enum CodingKeys: String, CodingKey {
        case code, line, needs
    }

    init(code: String, line: String, needs: [VerifiedNeed]) {
        self.code = code
        self.line = line
        self.needs = needs
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        code = try container.decode(String.self, forKey: .code)
        line = try container.decode(String.self, forKey: .line)
        needs = try container.decodeIfPresent([VerifiedNeed].self, forKey: .needs) ?? []
    }

    /// The next step that this person can take. Nil while something is being checked, or when nothing can be done now.
    var next: VerifiedNeed.Step? {
        needs.lazy.compactMap(\.step).first
    }
}

/// Said beside something that has its own words: one of a later shape isn't shown, and never fails the page it came with.
protocol ShownIfKnown: Decodable {}

extension NeedsVerified: ShownIfKnown {}

extension KeyedDecodingContainer {
    func decodeIfPresent<Value: ShownIfKnown>(_ type: Value.Type, forKey key: Key) throws -> Value? {
        guard contains(key), try !decodeNil(forKey: key) else { return nil }
        return try? decode(type, forKey: key)
    }
}

public struct VerifiedNeed: Decodable, Sendable, Hashable, Identifiable {
    /// One this app doesn't know has no button.
    public enum Action: String, Sendable, Hashable {
        case addHome = "add_home"
        case verifyHome = "verify_home"
        case verifyIdentity = "verify_identity"
        case editName = "edit_name"
    }

    public struct Button: Decodable, Sendable, Hashable {
        public let label: String
        public let action: String
        public let homeId: String?

        private enum CodingKeys: String, CodingKey {
            case label, action
            case homeId = "home_id"
        }
    }

    /// A button this app can follow.
    struct Step: Hashable {
        let label: String
        let action: Action
        let homeId: String?
    }

    /// `home` or `identity`.
    public let kind: String
    public let title: String
    public let state: String
    /// "Verified", "Not verified yet", "Being checked".
    public let mark: String
    public let line: String?
    public let button: Button?

    public var id: String {
        kind
    }

    public var isDone: Bool {
        state == "done"
    }

    var step: Step? {
        guard let button, let action = Action(rawValue: button.action) else { return nil }
        // Which home is part of it: without it there is no page to open.
        if action == .verifyHome, button.homeId == nil { return nil }
        return Step(label: button.label, action: action, homeId: button.homeId)
    }
}

/// Where the person came from: the notice that the check is decided leads back there.
struct IdentityCheckBack: Encodable, Hashable {
    var dealId: String?
    var page: String?

    static let findWork = IdentityCheckBack(page: "find_work")

    static func deal(_ id: String) -> IdentityCheckBack {
        IdentityCheckBack(dealId: id)
    }

    private enum CodingKeys: String, CodingKey {
        case page
        case dealId = "deal_id"
    }
}

struct IdentityCheckBody: Encodable {
    var platform = "ios"
    let back: IdentityCheckBack?
}

/// `verificationUrl` is Stripe's page for this one start, and is never kept. Nil when it is done or being looked at already.
struct IdentityCheckStarted: Decodable, Hashable {
    let state: String
    let verificationUrl: String?

    private enum CodingKeys: String, CodingKey {
        case state
        case verificationUrl = "verification_url"
    }
}

/// The identity's row, read from Stripe again.
struct IdentityCheckStatus: Decodable, Hashable {
    let need: VerifiedNeed
}
