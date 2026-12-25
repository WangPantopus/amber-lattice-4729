//
//  UsageSharing.swift
//  Pantopus
//
//  "Share how I use Pantopus" (Settings → Privacy): off unless the person
//  signed in turned it on. Only while it is on does anything go to the
//  analytics vendor. The trail kept for crash reports (`Observability`)
//  doesn't go by it. Android: `data/analytics/UsageSharing.kt`.
//

import Foundation

@MainActor
final class UsageSharing {
    static let shared = UsageSharing()

    /// The answer lives on the server with the account's other privacy
    /// settings. This phone keeps a copy while the account is signed in, so a
    /// launch without a connection goes by the last one.
    private static let copyPrefix = "pantopus.usageSharing."

    private let defaults = UserDefaults.standard
    private var account: String?

    private init() {}

    /// Someone signed in (or, with nil, the session ended).
    func accountChanged(to userId: String?) {
        guard userId != account else { return }
        if let account, userId == nil { defaults.removeObject(forKey: Self.copyPrefix + account) }
        account = userId
        PostHogAnalytics.shared.stop()
        // Without a vendor key there is nothing to ask the server for.
        guard let userId, PostHogAnalytics.isConfigured else { return }
        if defaults.bool(forKey: Self.copyPrefix + userId) { PostHogAnalytics.shared.start(as: userId) }
        Task { await readSetting(of: userId) }
    }

    /// The setting as the server just said it: read or saved on the Privacy
    /// screen, or read here after a sign-in (it may have been changed on the
    /// web or another phone).
    func learned(_ isOn: Bool, for userId: String) {
        guard userId == account else { return }
        defaults.set(isOn, forKey: Self.copyPrefix + userId)
        if isOn {
            PostHogAnalytics.shared.start(as: userId)
        } else {
            PostHogAnalytics.shared.stop()
        }
    }

    /// A failed read leaves the copy as it was.
    private func readSetting(of userId: String) async {
        guard let response = try? await APIClient.shared.request(PrivacyEndpoints.settings, as: PrivacySettingsResponse.self)
        else { return }
        learned(response.settings.usageAnalytics ?? false, for: userId)
    }
}
