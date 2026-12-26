//
//  TodaySwitch.swift
//  Pantopus
//
//  A part of the simpler Today behind a server switch of its own, besides `taken_care_of`: "Finding things"
//  (`finding_things`) and "Your week" (`your_week`, both 2026-12-24). On only while both are; with either off, the app
//  asks the server for nothing new and looks as it did. The deal agent's two (`gig_scope`, `deal_agent`, 2026-12-25) are
//  read the same way, each with its own needs.
//
//  Read the way `TakenCareOfFlags` reads its own, and only while that one is on; anything but a clear `true` is off. The
//  last answer is remembered per account; a failed check keeps it.
//

import Foundation
import Observation
import os

/// One good idea at a time (`docs/product/autopilot-v2/11-finding-things-contract.md`).
enum FindingThingsFlags {
    @MainActor static let shared = TodaySwitch(name: "finding_things", key: "findingThings", mirror: mirror)

    /// The same answer for code off the main actor (what the assistant is told this app has).
    static var isOnAnywhere: Bool {
        mirror.withLock { $0 } && TakenCareOfFlags.isOnAnywhere
    }

    private static let mirror = OSAllocatedUnfairLock(initialState: false)
}

/// A few jobs for the house and what sends a message, on Sunday (`docs/product/autopilot-v2/12-your-week-contract.md`).
enum YourWeekFlags {
    @MainActor static let shared = TodaySwitch(name: "your_week", key: "yourWeek", mirror: mirror)

    private static let mirror = OSAllocatedUnfairLock(initialState: false)
}

/// Asking a café for a table (`docs/product/autopilot-v2/15-friends-and-plans-contract.md`, section 6): only the button on a
/// café's page needs it. What was asked already stays visible to both sides without it.
enum TableRequestsFlags {
    @MainActor static let shared = TodaySwitch(name: "table_requests", key: "tableRequests", mirror: mirror)

    private static let mirror = OSAllocatedUnfairLock(initialState: false)
}

/// "Home while you're away" (`docs/product/autopilot-v2/16-home-while-away-contract.md`): only the door under the travel dates
/// needs it. Whether there is such a page the server says: what was paused from it can still be turned on afterwards.
enum HomeAwayFlags {
    @MainActor static let shared = TodaySwitch(name: "home_while_away", key: "homeWhileAway", mirror: mirror)

    private static let mirror = OSAllocatedUnfairLock(initialState: false)
}

/// What a job must include, the answers in a bid, the take-home estimate and Compare bids
/// (`docs/product/deal-agent/02-pilot-contract.md`, section 1). It stands by itself; like every Gigs screen it also needs
/// the launch key `open_gigs`.
enum GigScopeFlags {
    @MainActor static let shared = TodaySwitch(name: "gig_scope", key: "gigScope", mirror: mirror) { LaunchFeatures.openGigs }

    /// The same answer for code off the main actor.
    static var isOnAnywhere: Bool {
        mirror.withLock { $0 } && LaunchFeatures.openGigs
    }

    private static let mirror = OSAllocatedUnfairLock(initialState: false)
}

/// "Let Pantopus handle it", "Find work for me", the recommendation, and deals in "Taken care of" and "Needs you". Only
/// together with `gig_scope` and `taken_care_of`, whose page is where a person sees and stops what runs.
enum DealAgentFlags {
    @MainActor static let shared = TodaySwitch(name: "deal_agent", key: "dealAgent", mirror: mirror) {
        GigScopeFlags.shared.isOn && TakenCareOfFlags.shared.isOn
    }

    /// The same answer for code off the main actor (what the assistant is told this app has).
    static var isOnAnywhere: Bool {
        mirror.withLock { $0 } && GigScopeFlags.isOnAnywhere && TakenCareOfFlags.isOnAnywhere
    }

    private static let mirror = OSAllocatedUnfairLock(initialState: false)
}

/// What a seller confirms about an item, when it changes hands, offers with a day and an hour, and a seller's offers in one list
/// (`docs/product/deal-agent/07-items-contract.md`, section 2). Like every Marketplace screen it also needs the launch key
/// `marketplace`; `gig_scope` isn't needed.
enum DealItemsFlags {
    @MainActor static let shared = TodaySwitch(name: "deal_items", key: "dealItems", mirror: mirror) { LaunchFeatures.marketplace }

    private static let mirror = OSAllocatedUnfairLock(initialState: false)
}

/// "Find it for me" and "Sell with Pantopus": the deal agent's own switch, with the needs an item has.
enum ItemDealsFlags {
    @MainActor static let shared = TodaySwitch(name: "deal_agent", key: "itemDeals", mirror: mirror) {
        DealItemsFlags.shared.isOn && TakenCareOfFlags.shared.isOn
    }

    /// The same answer for code off the main actor (what the assistant is told this app has).
    static var isOnAnywhere: Bool {
        mirror.withLock { $0 } && TakenCareOfFlags.isOnAnywhere
    }

    private static let mirror = OSAllocatedUnfairLock(initialState: false)
}

/// Private matches beside public listings (`docs/product/deal-agent/08-private-matches-contract.md`, section 2). What two people agreed
/// on privately goes on at its own page whatever this says.
enum DealPrivateFlags {
    @MainActor static let shared = TodaySwitch(name: "deal_private", key: "dealPrivate", mirror: mirror) {
        DealItemsFlags.shared.isOn && DispatchFlags.shared.isOn
    }

    private static let mirror = OSAllocatedUnfairLock(initialState: false)
}

/// What Pantopus may learn from, "Repeat this" and "Plan my weekend" (`docs/product/deal-agent/10-learning-contract.md`, section 1):
/// together with the deal agent, for work or for things. What was remembered stays in the list without it, and can be forgotten.
enum DealLearningFlags {
    @MainActor static let shared = TodaySwitch(name: "deal_learning", key: "dealLearning", mirror: mirror) {
        DealAgentFlags.shared.isOn || ItemDealsFlags.shared.isOn
    }

    private static let mirror = OSAllocatedUnfairLock(initialState: false)
}

@Observable
@MainActor
final class TodaySwitch {
    /// Every one there is.
    static let all = [
        FindingThingsFlags.shared, YourWeekFlags.shared, TableRequestsFlags.shared, HomeAwayFlags.shared,
        GigScopeFlags.shared, DealAgentFlags.shared, DealItemsFlags.shared, ItemDealsFlags.shared,
        DealPrivateFlags.shared, DealLearningFlags.shared
    ]

    /// The deal agent needs these two, so they are read before it.
    private static let first = [GigScopeFlags.shared, DealItemsFlags.shared]
    /// This one needs the deal agent, so it is read after it.
    private static let last = [DealLearningFlags.shared]

    /// The server switch's name (`FeatureFlag.name`).
    let name: String

    /// The server's own answer for the signed-in account.
    private var isOnHere = false

    /// It is on for the person, and so is what it needs.
    var isOn: Bool {
        isOnHere && needs()
    }

    /// Checks closer together than this reuse the last answer.
    static let recheckAfter: TimeInterval = 30

    @ObservationIgnored private let key: String
    @ObservationIgnored private let mirror: OSAllocatedUnfairLock<Bool>
    /// What else has to be on: the simpler Today, for most of them. While it isn't, the switch isn't even read.
    @ObservationIgnored private let needs: @MainActor () -> Bool
    @ObservationIgnored private var account: String?
    @ObservationIgnored private var lastChecked: Date?
    @ObservationIgnored private var inFlight: Task<Void, Never>?

    init(
        name: String,
        key: String,
        mirror: OSAllocatedUnfairLock<Bool>,
        needs: @escaping @MainActor () -> Bool = { TakenCareOfFlags.shared.isOn }
    ) {
        self.name = name
        self.key = key
        self.mirror = mirror
        self.needs = needs
    }

    /// The first switch turned on or off, the app came back, or another account signed in. One whose own needs are off
    /// isn't even read.
    static func followAll(account: String?) async {
        await follow(first, account: account)
        await follow(all.filter { part in !(first + last).contains { $0 === part } }, account: account)
        await follow(last, account: account)
    }

    private static func follow(_ parts: [TodaySwitch], account: String?) async {
        let reads = parts.map { part in Task { await part.follow(account: account) } }
        for read in reads {
            await read.value
        }
    }

    private func follow(account: String?) async {
        if needs() { await refresh(account: account) } else { signedOut() }
    }

    /// A route of this part answered 404: the switch may have gone off for the person, so it is asked again now.
    func recheck() async {
        lastChecked = nil
        await refresh(account: account)
    }

    /// Both switches, by the server's own answers of this session: what an earlier session remembered is enough to show
    /// the choices, but not to ask for anything. Offline the remembered answer stands; nothing is sent then anyway.
    func isSureOn(for person: String? = nil) async -> Bool {
        await TakenCareOfFlags.shared.askedOnce()
        guard needs() else { return false }
        if lastChecked == nil, let person = person ?? account { await refresh(account: person) }
        return isOn
    }

    private func refresh(account newAccount: String?) async {
        guard let newAccount else {
            signedOut()
            return
        }
        if newAccount != account {
            inFlight?.cancel()
            inFlight = nil
            account = newAccount
            lastChecked = nil
            apply(UserDefaults.standard.bool(forKey: stored(newAccount)))
        }
        if let lastChecked, Date().timeIntervalSince(lastChecked) < Self.recheckAfter { return }
        if let inFlight {
            await inFlight.value
            return
        }
        let task = Task { await check(account: newAccount) }
        inFlight = task
        await task.value
        if inFlight == task { inFlight = nil }
    }

    /// Sign-out: off at once, and nothing of the last account's answer is left for the next.
    func signedOut() {
        inFlight?.cancel()
        inFlight = nil
        account = nil
        lastChecked = nil
        apply(false)
    }

    /// The server just answered as it does with the switch off for this person: the screens from before it show now, and
    /// the switch is read again the next time the app comes back.
    func wentOff() {
        apply(false)
        if let account { UserDefaults.standard.set(false, forKey: stored(account)) }
    }

    private func check(account checked: String) async {
        let flag: FeatureFlagDTO? = try? await APIClient.shared.request(PlansEndpoints.flag(name))
        // An account switch while the check ran: its answer isn't this account's.
        guard account == checked, let flag else { return }
        lastChecked = Date()
        apply(flag.enabled)
        UserDefaults.standard.set(flag.enabled, forKey: stored(checked))
    }

    private func apply(_ on: Bool) {
        if isOnHere != on { isOnHere = on }
        mirror.withLock { $0 = on }
    }

    private func stored(_ account: String) -> String {
        "pantopus.\(key).flag.\(account)"
    }
}
