//
//  BusinessPageBeacons.swift
//  Pantopus
//
//  Wave F (spec §4.1): the business's funnel counts taps on its public surfaces (a map card opened; Call, Directions,
//  Message, Ask for a quote, Book), and its page views say where people came from. A beacon is fire-and-forget: it
//  never waits, never blocks navigation, and a failure is dropped. The server keeps only the business, the event and
//  the allowlisted source, never who tapped, and leaves out taps by the business's own team.
//

import SwiftUI

/// Sends one public-event beacon for a business.
@MainActor
enum BusinessBeacon {
    /// Fire-and-forget `POST …/public-events`.
    static func send(
        _ event: BusinessPublicEvent,
        businessId: String,
        source: BusinessPageSource,
        client: APIClient = .shared
    ) {
        guard !businessId.isEmpty else { return }
        let endpoint = BusinessInsightsEndpoints.publicEvent(businessId: businessId, event: event, source: source)
        Task.detached(priority: .utility) {
            _ = try? await client.request(endpoint, as: EmptyResponse.self)
        }
    }
}

/// Where the next business page about to open came from, for its page-view `source`.
///
/// Business pages open through one route from dozens of places; the few that are a source (the Business Map, a
/// Moment, a Pulse reply, Search) mark the business just before they navigate, and the page takes the mark when it
/// first reads. A mark is used once and expires after a few seconds, so it can never be carried to a later open.
@MainActor
enum BusinessPageOpenSource {
    private static var marks: [String: (source: BusinessPageSource, at: Date)] = [:]
    private static let lifetime: TimeInterval = 15

    /// Marks the next open of `businessKey` (an id or a username, as the route carries it).
    static func mark(_ source: BusinessPageSource, businessKey: String) {
        guard !businessKey.isEmpty else { return }
        let now = Date()
        marks = marks.filter { now.timeIntervalSince($0.value.at) < lifetime }
        marks[businessKey] = (source, now)
    }

    /// The mark for `businessKey`, once; nil when there is none or it has expired.
    static func take(_ businessKey: String, now: Date = Date()) -> BusinessPageSource? {
        guard let mark = marks.removeValue(forKey: businessKey),
              now.timeIntervalSince(mark.at) < lifetime else { return nil }
        return mark.source
    }
}

/// A tap on the business page that counts for its funnel. Set by `BusinessProfileView` for the page's lifetime, so two
/// values are always the same action; nil (nothing counted) in the owner's preview.
struct BusinessPageTap: Equatable {
    let count: @MainActor (BusinessPublicEvent) -> Void

    static func == (_: Self, _: Self) -> Bool {
        true
    }
}

extension EnvironmentValues {
    @Entry var businessPageTap: BusinessPageTap?
}
