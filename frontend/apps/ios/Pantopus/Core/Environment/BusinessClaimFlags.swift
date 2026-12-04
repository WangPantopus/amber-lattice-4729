//
//  BusinessClaimFlags.swift
//  Pantopus
//
//  Fast business onboarding (founder plan, December 2, 2026) sits behind two
//  server switches, both off until the founder turns them on:
//  `business_claim` (find your business, prove it's yours, the claim banner
//  and the public trust card) and `business_file` (the business file and its
//  notices). The app reads them at launch and on foreground through
//  `GET /api/feature-flags/:flagName`, which honors `enabled_for_internal_team`
//  and `beta_user_ids`, as `MomentsFlags` does for Moments.
//
//  Off: every business screen is exactly as before. The last answer is
//  remembered per account, so the create wizard opens on the right first step
//  after a relaunch; a failed check turns the switch off until a check answers.
//

import Foundation
import Observation

@Observable
@MainActor
final class BusinessClaimFlags {
    static let shared = BusinessClaimFlags()

    static let claimFlag = "business_claim"
    static let fileFlag = "business_file"

    /// Find, claim and the trust card are on for the signed-in account.
    private(set) var claim = false
    /// The business file is on for the signed-in account.
    private(set) var file = false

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

    /// Re-reads both switches for `account` (the signed-in user id); nil turns
    /// both off. `force` skips the 30-second reuse.
    func refresh(account newAccount: String?, force: Bool = false) async {
        guard let newAccount else {
            account = nil
            lastChecked = nil
            apply(claim: false, file: false)
            return
        }
        if newAccount != account {
            account = newAccount
            lastChecked = nil
            apply(
                claim: defaults.bool(forKey: Self.key(Self.claimFlag, newAccount)),
                file: defaults.bool(forKey: Self.key(Self.fileFlag, newAccount))
            )
        }
        if !force, let lastChecked, Date().timeIntervalSince(lastChecked) < Self.recheckAfter { return }
        if let inFlight {
            await inFlight.value
            return
        }
        let task = Task { await check(account: newAccount) }
        inFlight = task
        await task.value
        inFlight = nil
    }

    /// Re-reads for the account last read, when a business screen opens.
    func refreshCurrent() async {
        await refresh(account: account)
    }

    private func check(account checked: String) async {
        let api = injectedAPI ?? APIClient.shared
        async let claimAnswer = read(Self.claimFlag, api: api)
        async let fileAnswer = read(Self.fileFlag, api: api)
        let (claimOn, fileOn) = await (claimAnswer, fileAnswer)
        // An account switch while the check ran: its answer isn't this account's.
        guard account == checked else { return }
        if claimOn != nil, fileOn != nil { lastChecked = Date() }
        // A switch the server didn't answer for is off (as on the web): the screens never run on a guess. The
        // remembered answer is left as it was, and the next check asks again.
        apply(claim: claimOn ?? false, file: fileOn ?? false)
        if let claimOn { defaults.set(claimOn, forKey: Self.key(Self.claimFlag, checked)) }
        if let fileOn { defaults.set(fileOn, forKey: Self.key(Self.fileFlag, checked)) }
    }

    private func read(_ name: String, api: APIClient) async -> Bool? {
        do {
            let flag: FeatureFlagDTO = try await api.request(PlansEndpoints.flag(name))
            return flag.enabled
        } catch {
            return nil
        }
    }

    private func apply(claim claimOn: Bool, file fileOn: Bool) {
        if claim != claimOn { claim = claimOn }
        if file != fileOn { file = fileOn }
    }

    private static func key(_ flag: String, _ account: String) -> String {
        "pantopus.\(flag).flag.\(account)"
    }
}
