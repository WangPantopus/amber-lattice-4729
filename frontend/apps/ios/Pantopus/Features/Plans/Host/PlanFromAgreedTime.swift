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
    /// Whether this person can open that plan: whoever made it, and the other once they are invited.
    let canOpen: Bool?

    private enum CodingKeys: String, CodingKey {
        case id, title, with
        case startsAt = "starts_at"
        case planId = "plan_id"
        case canOpen = "can_open"
    }

    /// One of the two made the plan already, in words for this person.
    var alreadyMade: String {
        canOpen == false
            ? "\(with.name) already made a plan for this time. You can open it once they invite you."
            : "This time already has a plan. Open it from your chat."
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
    enum Opened { case form, plan, nothing }

    /// The link on the card: the composer filled from the time, or the plan one of the two already made. When neither
    /// opens, Plans says why.
    @discardableResult
    static func open(messageId: String, api: APIClient = .shared) async -> Opened {
        guard UUID(uuidString: messageId) != nil else { return .nothing }
        var opened = Opened.nothing
        do {
            let agreed = try await api.request(PlanAgreedTimeEndpoints.read(messageId: messageId), as: PlanAgreedTimeResponse.self).agreed
            if let planId = agreed.planId, agreed.canOpen != false {
                DeepLinkRouter.shared.handle(path: "/plans/\(planId)")
                return .plan
            }
            if agreed.planId != nil {
                PlansNavigator.shared.notice = agreed.alreadyMade
            } else {
                PlansNavigator.shared.pendingHost = PlansHostRequest(start: PlansHostStart(kind: .walkCoffee, agreed: agreed))
                opened = .form
            }
        } catch APIError.notFound {
            PlansNavigator.shared.notice = "This time can't be made into a plan any more."
        } catch {
            PlansNavigator.shared.notice = "Couldn't load the time you agreed on. Please try again."
        }
        DeepLinkRouter.shared.handle(path: "/plans")
        return opened
    }

    /// What to say instead of posting when the other made the plan while this one was being filled in; nil when nobody did.
    static func madeMeanwhile(_ agreed: PlanAgreedTime, api: APIClient) async -> String? {
        let now = try? await api.request(PlanAgreedTimeEndpoints.read(messageId: agreed.id), as: PlanAgreedTimeResponse.self).agreed
        return now?.planId == nil ? nil : now?.alreadyMade
    }

    /// The card in the chat leads to the plan from now on. If that isn't kept, the plan stands all the same. When both
    /// posted at the same moment and the other's came first, this one is taken back: one time makes one plan. Then what to
    /// say instead.
    static func made(_ agreed: PlanAgreedTime, planId: String, api: APIClient) async -> String? {
        let endpoint = PlanAgreedTimeEndpoints.made(messageId: agreed.id, planId: planId)
        guard let kept = try? await api.request(endpoint, as: PlanAgreedTimeResponse.self).agreed,
              let first = kept.planId, first != planId,
              await (try? api.request(PlansEndpoints.cancel(id: planId, note: nil), as: EmptyResponse.self)) != nil else { return nil }
        return kept.alreadyMade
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
