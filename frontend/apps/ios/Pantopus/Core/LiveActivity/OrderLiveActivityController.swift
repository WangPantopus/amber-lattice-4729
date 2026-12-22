//
//  OrderLiveActivityController.swift
//  Pantopus
//
//  App-side driver for a pickup order's card (founder, 2026-12-21). Every read of an order comes by here (placing it,
//  its page, "Active now"): the card goes up for an order that is for now, or whose pickup starts within three hours,
//  and follows it. While the app is closed the server moves it (`LiveCardLink`).
//
//  What iOS allows shapes it: a card can only be put up while the app is on screen, and stays at most eight hours. So
//  an order for a later day has none until the app is opened close to its pickup. It goes up once: a card someone
//  swiped away doesn't come back.
//

import ActivityKit
import Foundation

@MainActor
final class OrderLiveActivityController {
    static let shared = OrderLiveActivityController()

    private typealias Card = Activity<OrderActivityAttributes>

    /// How far off a pickup may be for its card to go up.
    private static let soon: TimeInterval = 3 * 3600
    private static let startedKey = "orderCards.started"

    private let isSuppressed: Bool
    private let link: LiveCardLink
    private let defaults: UserDefaults

    init(
        environment: [String: String] = ProcessInfo.processInfo.environment,
        link: LiveCardLink = .shared,
        defaults: UserDefaults = .standard
    ) {
        isSuppressed = environment["XCTestConfigurationFilePath"] != nil
            || environment["XCODE_RUNNING_FOR_PREVIEWS"] == "1"
        self.link = link
        self.defaults = defaults
    }

    /// Where an order stands, as the server just said it.
    func follow(_ order: StorefrontOrderDTO) {
        // No words: it was never sent, or the server is from before live cards.
        guard !isSuppressed, let now = order.card, let state = now.state else { return }
        let content = ActivityContent(state: state, staleDate: now.staleAt)
        if let card = Card.activities.first(where: { $0.attributes.orderId == order.id && $0.activityState != .dismissed }) {
            if now.over {
                // The app is open and says it itself.
                Task { await card.end(content, dismissalPolicy: .immediate) }
            } else if card.content.state != state {
                Task { await card.update(content) }
            }
            return
        }
        guard !now.over, isSoon(order), !started.contains(order.id), ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        let attributes = OrderActivityAttributes(orderId: order.id, businessName: order.business.name)
        guard let card = LiveCardLink.put(up: attributes, content) else { return }
        started = Array((started + [order.id]).suffix(40))
        link.follow(card, as: .order, about: order.id)
    }

    /// The app is open again: cards an earlier run put up are followed again, and catch up.
    func resume() {
        guard !isSuppressed else { return }
        for card in Card.activities where card.activityState == .active || card.activityState == .stale {
            link.follow(card, as: .order, about: card.attributes.orderId)
        }
    }

    /// Sign-out: nothing of the last account's stays on the Lock Screen.
    func removeAll() {
        started = []
        guard !isSuppressed else { return }
        for card in Card.activities {
            Task { await card.end(nil, dismissalPolicy: .immediate) }
        }
    }

    private func isSoon(_ order: StorefrontOrderDTO) -> Bool {
        guard let pickup = MomentTime.parse(order.scheduledForAt) else { return true }
        return pickup.timeIntervalSinceNow <= Self.soon
    }

    /// The orders whose card went up on this phone.
    private var started: [String] {
        get { defaults.stringArray(forKey: Self.startedKey) ?? [] }
        set { defaults.set(newValue, forKey: Self.startedKey) }
    }
}
