//
//  MailCampaignFlags.swift
//  Pantopus
//
//  Wave E (the Digital Mailbox for businesses: mailers to verified homes, coupons, the staff scanner) sits behind
//  one server switch, `business_mail_campaigns`: off, on for chosen accounts, or on for everyone. While it is on for
//  the person, a business they run shows "Mail & Offers" and "Scan coupon"; off, the app is exactly as it was. The
//  resident's side needs no flag read: the Home drawer simply carries no `local_offers_shelf`. There is no build key.
//
//  Read the way `BusinessMapFlags` reads `business_map`: at launch and on foreground through
//  `GET /api/feature-flags/business_mail_campaigns`; anything but a clear `true` is off. The last answer is
//  remembered per account; a failed check keeps the last answer.
//

import Foundation
import Observation

@Observable
@MainActor
final class MailCampaignFlags {
    static let shared = MailCampaignFlags()

    /// The server switch's name (`FeatureFlag.name`).
    static let flagName = "business_mail_campaigns"

    /// Mail campaigns are on for the signed-in account.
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

    /// A campaign route answered 404 (the switch went off for this account): read it again now.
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
        "pantopus.mailCampaigns.flag.\(account)"
    }
}
