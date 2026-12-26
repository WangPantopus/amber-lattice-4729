//
//  PlanFromAgreedTime.swift
//  Pantopus
//
//  "Make it a plan" on a time two people agreed on in their chat (`/plans/new?agreed=<message id>`): the composer opens
//  with what it is for, the time, an hour's length and the other person invited. Once it is posted, the card in the chat
//  leads to the plan for both.
//

import Foundation

/// `GET /api/chat/items/agreed/:messageId`.
struct PlanAgreedTime: Decodable, Hashable {
    struct Person: Decodable, Hashable {
        let id: String
        let name: String
    }

    let id: String
    let title: String
    let startsAt: String
    let with: Person
    let planId: String?

    private enum CodingKeys: String, CodingKey {
        case id, title, with
        case startsAt = "starts_at"
        case planId = "plan_id"
    }

    var startsAtDate: Date? {
        StorefrontTime.date(startsAt)
    }
}

struct PlanAgreedTimeResponse: Decodable {
    let agreed: PlanAgreedTime
}

enum PlanAgreedTimeEndpoints {
    static func read(messageId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/chat/items/agreed/\(messageId)")
    }

    /// The plan its host made of it: the card in the chat opens it from now on.
    static func made(messageId: String, planId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/chat/items/agreed/\(messageId)/plan", body: ["plan_id": planId])
    }
}

@MainActor
enum PlanAgreedStart {
    /// The link on the card: the composer filled from the time, or the plan one of the two already made.
    static func open(messageId: String, api: APIClient = .shared) async {
        guard UUID(uuidString: messageId) != nil else { return }
        do {
            let agreed = try await api.request(PlanAgreedTimeEndpoints.read(messageId: messageId), as: PlanAgreedTimeResponse.self).agreed
            if let planId = agreed.planId {
                DeepLinkRouter.shared.handle(path: "/plans/\(planId)")
                return
            }
            PlansNavigator.shared.pendingHost = PlansHostRequest(start: PlansHostStart(kind: .walkCoffee, agreed: agreed))
        } catch {
            PlansNavigator.shared.notice = "This time can't be made into a plan any more."
        }
        DeepLinkRouter.shared.handle(path: "/plans")
    }

    /// The card in the chat leads to the plan from now on. If that isn't kept, the plan stands all the same.
    static func made(_ agreed: PlanAgreedTime, planId: String, api: APIClient) async {
        _ = try? await api.request(PlanAgreedTimeEndpoints.made(messageId: agreed.id, planId: planId), as: EmptyResponse.self)
    }
}

extension PlanComposerModel {
    /// Filled from the time they agreed on. Choosing a kind brings the kind's own usual time and title, so it is filled
    /// again after that; a title the person typed stays.
    func fillFromAgreed() {
        guard let agreed = fromAgreed else { return }
        if !agreed.title.isEmpty, title.isEmpty || autoTitle != nil {
            title = agreed.title
            autoTitle = nil
        }
        if let at = agreed.startsAtDate {
            startsNow = false
            start = at
            end = at.addingTimeInterval(3600)
        }
        if PlansFlags.shared.privatePlans {
            privacy.audience = .invited
            privacy.choose(agreed.with.id)
        }
    }
}
