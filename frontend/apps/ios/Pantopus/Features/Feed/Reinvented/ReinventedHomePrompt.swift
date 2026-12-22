//
//  ReinventedHomePrompt.swift
//  Pantopus
//
//  "Set your Home once" (founder, 2026-11-30). Someone with no Home can post from anywhere, and a post made at their
//  house would show where it was taken. When they post again near where they posted before (the server's word, in the
//  new Moment's answer: `home_prompt`), the app offers once, on this phone and for this account, to set their Home:
//  from then on what they post there floats over the town. "Set my Home" starts adding one on Place. Only while
//  "Pulse, reinvented" is on for them; the words are the founder's.
//

import Foundation
import Observation
import SwiftUI

@Observable
@MainActor
final class ReinventedHomePrompt {
    static let shared = ReinventedHomePrompt()

    /// The founder's words (2026-11-30), as given.
    static let words = "Set your Home once so Pantopus automatically blurs your exact house and keeps your address private."

    /// The offer is showing over the tabs.
    var isPresented = false

    @ObservationIgnored private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    /// The server offered it after a post (`offered`): shown once per account, a moment after the composer has closed.
    func offer(if offered: Bool) {
        guard offered, PulseReinventedFlags.shared.isOn, case let .signedIn(user) = AuthManager.shared.state else { return }
        let key = "pantopus.homePrompt.shown.\(user.id)"
        guard !defaults.bool(forKey: key) else { return }
        defaults.set(true, forKey: key)
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(900))
            isPresented = true
        }
    }
}

/// The offer over the signed-in tabs: "Set my Home" or "Not now".
struct ReinventedHomePromptModifier: ViewModifier {
    @State private var prompt = ReinventedHomePrompt.shared
    @Environment(\.appSceneID) private var sceneID
    let onSetHome: () -> Void

    func body(content: Content) -> some View {
        content.alert(ReinventedHomePrompt.words, isPresented: AppScenes.shared.oneWindow($prompt.isPresented, "pulse.home", in: sceneID)) {
            Button("Set my Home", action: onSetHome)
            Button("Not now", role: .cancel) {}
        }
    }
}
