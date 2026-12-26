//
//  PlansRoutes.swift
//  Pantopus
//
//  The Plans screens pushed on the Plans tab's stack (`PlansTabRoot`), and
//  the composer it presents. Only `Hashable` payloads.
//

import SwiftUI

enum PlansRoute: Hashable {
    /// A plan: J1 to J9 for a guest, H9 for its host.
    case plan(id: String, intent: PlanOpenIntent)
    /// The host's requests (H10).
    case requests(planId: String)
    /// Plans for the holidays (board 17): the host's "Who's coming".
    case whosComing(planId: String)
    /// Plans for the holidays (board 19): the host's bring list for a posted plan.
    case bringList(planId: String)
    /// Change the time or place (H11).
    case change(planId: String, ask: PlanChangeAsk = PlanChangeAsk())
    /// Plans for the holidays, find a date (board 25): the host picks one of the times offered.
    case pickDate(planId: String)
    /// A host's public profile (J1's host card).
    case profile(userId: String)
    /// A post opened from a profile's Posts tab.
    case post(postId: String)
    /// One of your own posts, edited from its page.
    case editPost(postId: String)
    /// A DM opened from a profile's Message button.
    case chat(InboxConversationDestination)
    /// Plans for the holidays B5: the guest's check (C1, C2 once paid).
    case check(planId: String)
    /// B5: the business's guest list with money (C3).
    case checks(planId: String)
    /// B5: the conversation with the business about a payment, its first line typed (C2).
    case chatAbout(InboxConversationDestination, firstLine: String)
    /// A plan's group chat (board A4).
    case planChat(PlanChatRoute)
    /// "View insights" on something of your own (`opensInsights`).
    case insights(InsightsPath)
}

/// What the change screen opens with, when a suggestion led there: a better time, or its list of places.
struct PlanChangeAsk: Hashable {
    /// A time still ahead, as the server wrote it.
    var startsAt: String?
    var atPlaces = false

    /// The time to fill in; nil once it has passed.
    var start: Date? {
        startsAt.flatMap(StorefrontTime.date).flatMap { $0 > Date() ? $0 : nil }
    }

    func link(planId: String) -> String {
        var parts = URLComponents()
        parts.path = "/plans/\(planId)/edit"
        var items: [URLQueryItem] = []
        if let startsAt { items.append(URLQueryItem(name: "starts_at", value: startsAt)) }
        if atPlaces { items.append(URLQueryItem(name: "place", value: "1")) }
        if !items.isEmpty { parts.queryItems = items }
        // A "+" in a time would be read as a space.
        parts.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        return parts.string ?? parts.path
    }
}

extension PlanChangeAsk {
    init(_ link: URLComponents?) {
        startsAt = link?.queryItems?.first { $0.name == "starts_at" }?.value
        atPlaces = link?.queryItems?.first { $0.name == "place" }?.value == "1"
    }
}

extension PlansRoute {
    /// A screen a link opens over its plan: "Who's coming" (`/plans/:id/guests`), the check (`/plans/:id/check`) or its
    /// changes (`/plans/:id/edit`).
    static func screen(over link: DeepLinkRouter.Destination) -> PlansRoute? {
        switch link {
        case let .planGuests(id): .whosComing(planId: id)
        case let .planCheck(id): .check(planId: id)
        case let .planChange(id, ask): .change(planId: id, ask: ask)
        default: nil
        }
    }

    /// The plan this route is the page of.
    var openedPlan: String? {
        if case let .plan(id, _) = self { return id }
        return nil
    }

    /// The plan one of its own pages belongs to: a link to the page opens it beside that plan on a wide screen
    /// (`PlansPagesBeside`).
    var planOfPage: String? {
        switch self {
        case let .requests(id), let .whosComing(id), let .bringList(id), let .change(id, _), let .pickDate(id), let .check(id),
             let .checks(id): id
        case let .planChat(chat): chat.planId
        case .plan, .profile, .post, .editPost, .chat, .chatAbout, .insights: nil
        }
    }
}

/// Hand-off into the Plans tab's stack from outside it: a deep link, a push,
/// a Today card. `PlansTabRoot` consumes it.
@Observable
@MainActor
final class PlansNavigator {
    static let shared = PlansNavigator()

    /// A route to push once the Plans tab shows.
    var pending: PlansRoute?
    /// Open the composer.
    var pendingHost: PlansHostRequest?
    /// A sentence for the next Plans screen that opens (a push button that didn't go through).
    var notice: String?
    /// A confirmation for the next plan screen that opens, as its toast (a skipped date's next one, Plans step 2).
    var toast: String?
    /// The same for one plan alone, whose screen may be open beside the page that says it.
    var said: Said?

    struct Said: Equatable {
        let planId: String
        let words: String
    }

    private init() {}
}

/// "Host a plan", optionally at a kind (and a game), or a private plan (Plans step 1).
struct PlansHostRequest: Identifiable, Hashable {
    let id = UUID()
    let start: PlansHostStart?
    /// Opens on "Only people I invite" (the empty state's "Plan with people you know").
    var isPrivate = false
}
