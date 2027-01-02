//
//  LocalRequestFlags.swift
//  Pantopus
//
//  Local requests (new public tasks shown to a business that asked for such work) sit behind one server switch,
//  `business_task_leads`: off, on for chosen accounts, or on for everyone. Off, or while it isn't known, nothing of it is
//  drawn. Read when a place that says something about it comes up, through `GET /api/feature-flags/business_task_leads`.
//

import Foundation
import Observation

@Observable
@MainActor
final class LocalRequestFlags {
    static let shared = LocalRequestFlags()

    /// Checks closer together than this reuse the last answer.
    private static let recheckAfter: TimeInterval = 30

    /// The account it is on for, as last read.
    private var onFor: String?
    @ObservationIgnored private var checked: (account: String, at: Date)?
    private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    private var account: String? {
        guard case let .signedIn(user) = AuthManager.shared.state else { return nil }
        return user.id
    }

    /// On for the signed-in account.
    var isOn: Bool {
        onFor != nil && onFor == account
    }

    /// Reads the switch; a failed read keeps the last answer.
    func refresh() async {
        guard let account else { return }
        if let checked, checked.account == account, Date().timeIntervalSince(checked.at) < Self.recheckAfter { return }
        let answer: FeatureFlagDTO? = try? await api.request(PlansEndpoints.flag(LocalRequestEndpoints.flagName))
        // Another account signed in meanwhile: this answer isn't theirs.
        guard let answer, account == self.account else { return }
        checked = (account, Date())
        onFor = answer.enabled ? account : nil
    }
}
