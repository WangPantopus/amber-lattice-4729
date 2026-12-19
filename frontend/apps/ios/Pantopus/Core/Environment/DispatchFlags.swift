//
//  DispatchFlags.swift
//  Pantopus
//
//  "What do you need?" (Track A, Real-World Dispatch Stage 2) sits behind the founder's server switch
//  `real_world_dispatch` (a `FeatureFlag` row, per person: off, chosen accounts, or everyone). While it is off for
//  the person nothing of it is drawn: no entry on Today, no card in Pantopus AI, no row in Orders & receipts, no
//  quote requests in a business's Quotes tab, no notification it opens. There is no build key.
//
//  The server says it in the profile the app already reads at start (`GET /api/users/profile`, read by
//  `GuidanceCenter`): a `dispatch` key, present only while the switch is on for the person (addendum `ta-core` B),
//  with the two later sub-gates beside it. Between profile reads (coming back to the app) the same per-caller
//  answer is checked through `GET /api/feature-flags/real_world_dispatch`, as the app's other switches are; a server
//  that has never heard of the switch answers off either way. The last answer is kept per account, so the entry is
//  there on the first frame after a relaunch; a failed check keeps the last answer, and a new account starts from its
//  own. A dispatch list answering 404 (the routes are off for this caller) turns it off at once.
//

import Foundation
import Observation

@Observable
@MainActor
final class DispatchFlags {
    static let shared = DispatchFlags()

    /// The server switch's name (`FeatureFlag.flag_name`).
    static let flagName = "real_world_dispatch"

    /// "What do you need?" is on for the signed-in account.
    private(set) var isOn = false
    /// 2B: paid help from people is on too (the main switch and its own).
    private(set) var paidHelp = false
    /// 2C: paid goods are on too.
    private(set) var paidGoods = false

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

    /// What the profile just said for `account`: its `dispatch` key, or nil (off).
    func set(_ answer: DispatchSwitchDTO?, account profileAccount: String) {
        guard profileAccount == account || account == nil else { return }
        let on = answer?.enabled == true
        apply(on)
        paidHelp = on && answer?.paidHelp == true
        paidGoods = on && answer?.paidGoods == true
        defaults.set(on, forKey: Self.key(profileAccount))
    }

    /// A dispatch route answered 404 for this person: it is off now (it was switched off since the last check).
    func noteOff() {
        guard isOn, let account else { return }
        apply(false)
        defaults.set(false, forKey: Self.key(account))
    }

    /// Nobody is signed in: off, and no check of the last account's left running.
    func signedOut() {
        inFlight?.cancel()
        inFlight = nil
        account = nil
        lastChecked = nil
        apply(false)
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
        guard account == checked, let answer else { return }
        lastChecked = Date()
        apply(answer)
        defaults.set(answer, forKey: Self.key(checked))
    }

    private func apply(_ on: Bool) {
        if isOn != on { isOn = on }
        if !on {
            paidHelp = false
            paidGoods = false
        }
    }

    private nonisolated static func key(_ account: String) -> String {
        "pantopus.dispatch.flag.\(account)"
    }
}

extension ProfileResponse {
    /// The switches the profile carries for `account`: the house on Today (`today_house`) and "What do you need?"
    /// (`dispatch`).
    @MainActor
    func applySwitches(account: String) {
        TodayHouseSwitch.shared.set(todayHouse, account: account)
        DispatchFlags.shared.set(dispatch, account: account)
    }
}
