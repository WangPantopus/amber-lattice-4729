//
//  BusinessMapFlags.swift
//  Pantopus
//
//  The business map (founder, 2026-12-09: every business in the catalog on one map) sits behind one server switch,
//  `business_map`: off, on for chosen accounts, or on for everyone. While it is on for the person, the side menu's
//  "Discover businesses" row shows and opens the map (`BusinessMapView`), whatever the build key `business_directory`
//  says; off, the app is exactly as it was. There is no build key.
//
//  Read the way `PulseReinventedFlags` reads `pulse_reinvented`: at launch and on foreground through
//  `GET /api/feature-flags/business_map`; anything but a clear `true` is off. The last answer is remembered per
//  account, so the menu is right on the first frame after a relaunch; a failed check keeps the last answer.
//

import Foundation
import Observation

@Observable
@MainActor
final class BusinessMapFlags {
    static let shared = BusinessMapFlags()

    /// The server switch's name (`FeatureFlag.name`).
    static let flagName = "business_map"

    /// The business map is on for the signed-in account.
    private(set) var isOn = false

    /// Checks closer together than this reuse the last answer.
    static let recheckAfter: TimeInterval = 30

    @ObservationIgnored private var account: String?
    @ObservationIgnored private var lastChecked: Date?
    @ObservationIgnored private var inFlight: Task<Void, Never>?
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let injectedAPI: APIClient?

    init(api: APIClient? = nil, defaults: UserDefaults = .standard) {
        injectedAPI = api
        self.defaults = defaults
    }

    /// Re-reads the switch for `account` (the signed-in user id); nil turns it off. `force` skips the 30-second reuse.
    func refresh(account newAccount: String?, force: Bool = false) async {
        guard let newAccount else {
            inFlight?.cancel()
            inFlight = nil
            account = nil
            lastChecked = nil
            apply(false)
            return
        }
        if newAccount != account {
            inFlight?.cancel()
            inFlight = nil
            account = newAccount
            lastChecked = nil
            apply(defaults.bool(forKey: Self.key(newAccount)))
        }
        if !force, let lastChecked, Date().timeIntervalSince(lastChecked) < Self.recheckAfter { return }
        if let inFlight {
            await inFlight.value
            return
        }
        let task = Task { await check(account: newAccount) }
        inFlight = task
        await task.value
        if inFlight == task { inFlight = nil }
    }

    /// The answer a listing's link acts on: on when the last one for the signed-in account says so, else the server's now.
    /// This phone may not know it yet (their first sign-in here).
    func ready() async -> Bool {
        guard case let .signedIn(user) = AuthManager.shared.state else { return false }
        if isOn, account == user.id { return true }
        await refresh(account: user.id, force: true)
        return isOn
    }

    /// A route of the map answered 404 (the switch went off for this account): read it again now.
    func recheck() async {
        await refresh(account: account, force: true)
    }

    private func check(account checked: String) async {
        let api = injectedAPI ?? APIClient.shared
        let answer: Bool? = await {
            do {
                let flag: FeatureFlagDTO = try await api.request(PlansEndpoints.flag(Self.flagName))
                return flag.enabled
            } catch {
                return nil
            }
        }()
        // An account switch while the check ran: its answer isn't this account's.
        guard account == checked, let answer else { return }
        lastChecked = Date()
        apply(answer)
        defaults.set(answer, forKey: Self.key(checked))
    }

    private func apply(_ on: Bool) {
        if isOn != on { isOn = on }
    }

    private nonisolated static func key(_ account: String) -> String {
        "pantopus.businessMap.flag.\(account)"
    }
}
