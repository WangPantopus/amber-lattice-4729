//
//  TakenCareOfFlags.swift
//  Pantopus
//
//  The simpler Today (founder, 2026-12-24) sits behind one server switch, `taken_care_of`: off, on for chosen accounts,
//  or on for everyone. On: the one Ask bar, "Needs you" one thing at a time, and the page "Taken care of". Off: Today,
//  the side menu and "What Pantopus does for you" are what they were, the four quick buttons included.
//
//  Read the way `BusinessMapFlags` reads `business_map`: at launch and on foreground through
//  `GET /api/feature-flags/taken_care_of`; anything but a clear `true` is off. The last answer is remembered per account,
//  so the right Today is there on the first frame after a relaunch; a failed check keeps the last answer.
//

import Foundation
import Observation
import os

@Observable
@MainActor
final class TakenCareOfFlags {
    static let shared = TakenCareOfFlags()

    /// The server switch's name (`FeatureFlag.name`).
    static let flagName = "taken_care_of"

    /// The simpler Today and "Taken care of" are on for the signed-in account.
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
            signedOut()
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

    /// Waits for the server's first answer of this session, when it hasn't come yet.
    func askedOnce() async {
        if lastChecked == nil, let account { await refresh(account: account) }
    }

    /// Sign-out: off at once, and nothing of the last account's answer is left for the next.
    func signedOut() {
        inFlight?.cancel()
        inFlight = nil
        account = nil
        lastChecked = nil
        apply(false)
        TakenCareOfCount.shared.reset()
        TodaySwitch.all.forEach { $0.signedOut() }
        IdeaPause.reset()
        YourWeekModel.forgetKept()
        PlanTells.signedOut()
        TableAsks.signedOut()
        PlansNavigator.shared.said = nil
    }

    /// A route of the page answered 404 (the switch went off for this account): read it again now.
    func recheck() async {
        await refresh(account: account, force: true)
    }

    /// The server just answered as it does with the switch off for this person: the screens from before it show now, and
    /// the switch is read again the next time the app comes back.
    func wentOff() {
        apply(false)
        if let account { defaults.set(false, forKey: Self.key(account)) }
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
        Self.mirror.withLock { $0 = on }
    }

    /// The same answer for code off the main actor (what the assistant is told this app has).
    nonisolated static var isOnAnywhere: Bool {
        mirror.withLock { $0 }
    }

    private nonisolated static let mirror = OSAllocatedUnfairLock(initialState: false)

    private nonisolated static func key(_ account: String) -> String {
        "pantopus.takenCareOf.flag.\(account)"
    }
}
