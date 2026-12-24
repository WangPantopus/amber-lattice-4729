//
//  FindingThingsFlags.swift
//  Pantopus
//
//  "Finding things", one good idea at a time, sits behind a second server switch, `finding_things`. It shows only while
//  both switches are on for the person, `taken_care_of` and this one; with either off nothing of it is drawn, and the
//  server is asked for no idea.
//
//  Read the way `FindingThingsFlags` reads its own, and only while that one is on; anything but a clear `true` is off.
//

import Foundation
import Observation
import os

@Observable
@MainActor
final class FindingThingsFlags {
    static let shared = FindingThingsFlags()

    /// The server switch's name (`FeatureFlag.name`).
    static let flagName = "finding_things"

    /// The server's own answer for the signed-in account.
    private var isOnHere = false

    /// Both switches are on for the person.
    var isOn: Bool {
        isOnHere && TakenCareOfFlags.shared.isOn
    }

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

    /// Asked only while the simpler Today is on for the person; with that off this one isn't even read.
    func follow(account: String?) async {
        if TakenCareOfFlags.shared.isOn { await refresh(account: account) } else { signedOut() }
    }

    /// Sign-out: off at once, and nothing of the last account's answer is left for the next.
    func signedOut() {
        inFlight?.cancel()
        inFlight = nil
        account = nil
        lastChecked = nil
        apply(false)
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
        if isOnHere != on { isOnHere = on }
        Self.mirror.withLock { $0 = on }
    }

    /// The same answer for code off the main actor (what the assistant is told this app has).
    nonisolated static var isOnAnywhere: Bool {
        mirror.withLock { $0 } && TakenCareOfFlags.isOnAnywhere
    }

    private nonisolated static let mirror = OSAllocatedUnfairLock(initialState: false)

    private nonisolated static func key(_ account: String) -> String {
        "pantopus.findingThings.flag.\(account)"
    }
}
