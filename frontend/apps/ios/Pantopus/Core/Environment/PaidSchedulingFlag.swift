//
//  PaidSchedulingFlag.swift
//  Pantopus
//
//  Whether bookings that take money are open is the server's to say: its `public_scheduling` (LAUNCH_FEATURES on the
//  backend), read at launch and on foreground through `GET /api/feature-flags/public_scheduling`. Anything but a
//  clear `true` is off, so with the server's switch off nothing about paying for a booking shows.
//
//  The answer is one for the whole server, not the account, so the device keeps one (`SchedulingFeatureFlags
//  .paidEnabled`, which every screen reads): it is right on the first frame after a relaunch, and a failed check
//  keeps the last answer.
//

import Foundation

@MainActor
final class PaidSchedulingFlag {
    static let shared = PaidSchedulingFlag()

    /// The launch key's name, which the flag route answers for too.
    static let flagName = "public_scheduling"

    /// Checks closer together than this reuse the last answer.
    static let recheckAfter: TimeInterval = 30

    private var lastChecked: Date?
    private var inFlight: Task<Void, Never>?
    private let injectedAPI: APIClient?

    init(api: APIClient? = nil) {
        injectedAPI = api
    }

    /// Reads the switch for whoever is signed in (the route takes a session); nobody signed in keeps the last answer.
    func refresh(account: String?) async {
        guard account != nil else { return }
        if let lastChecked, Date().timeIntervalSince(lastChecked) < Self.recheckAfter { return }
        if let inFlight {
            await inFlight.value
            return
        }
        let task = Task { await check() }
        inFlight = task
        await task.value
        inFlight = nil
    }

    private func check() async {
        let api = injectedAPI ?? APIClient.shared
        guard let flag = try? await api.request(PlansEndpoints.flag(Self.flagName), as: FeatureFlagDTO.self) else { return }
        lastChecked = Date()
        if SchedulingFeatureFlags.paidEnabled != flag.enabled { SchedulingFeatureFlags.paidEnabled = flag.enabled }
    }
}
