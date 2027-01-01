//
//  OrderActivityAttributes.swift
//  Pantopus
//
//  The ActivityKit contract for a pickup order's card (founder, 2026-12-21): who it is from, the step it is on and when
//  it will be ready, on the Lock Screen and in the Dynamic Island. The words are the server's (`orderViews.liveCard`):
//  the app puts the card up (`OrderLiveActivityController`), and each step then reaches it as a push while the app is
//  closed (`backend/services/liveCards.js`), so `ContentState` is exactly what that push carries. Anyone near the phone
//  can read a card: never add what was ordered, what it cost, or an address. Compiled into BOTH the app target and the
//  PantopusWidgets extension (which draws it) — see the explicit sources entry in `project.yml`. Keep it
//  self-contained: no Theme / DTO / feature imports.
//

import ActivityKit
import Foundation

public struct OrderActivityAttributes: ActivityAttributes, Sendable {
    public struct ContentState: Codable, Hashable, Sendable {
        /// `sent`, `accepted`, `preparing`, `ready`, `picked_up` or `ended`. One from a newer server is drawn as its words alone.
        public var step: String
        /// "Being prepared".
        public var title: String
        /// "Ready around 2:40 PM".
        public var line: String?
        /// "2:40 PM", for the Dynamic Island.
        public var time: String?
    }

    public let orderId: String
    public let businessName: String

    /// Where a tap on the card goes: the order (`DeepLinkRouter`, `/order/:id`).
    public var link: URL? {
        URL(string: "pantopus://order/\(orderId)")
    }
}
