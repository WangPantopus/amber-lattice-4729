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
import UIKit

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

    /// Counts the offers taken: Pulse asks when it is quiet.
    private(set) var offers = 0
    /// When this run of the app took the offer; nil for one kept from before.
    @ObservationIgnored private var offeredAt: Date?
    @ObservationIgnored private var answered = false

    /// The server offered it after a post (`offered`): kept until Pulse can ask (`askWhenQuiet`), once per account.
    func offer(if offered: Bool) {
        guard offered, PulseReinventedFlags.shared.isOn, let user, !defaults.bool(forKey: Self.shown(user)) else { return }
        defaults.set(true, forKey: Self.waits(user))
        offeredAt = Date()
        offers += 1
    }

    /// While Pulse is in front: asks 8 seconds after the new post was shown or later, with nothing open over it, no
    /// finger on the screen and a quiet second (founder, 2026-12-21: it used to come over the post just made). Pulse left
    /// before that ends this; coming back starts it again. `sceneID` is Pulse's window (`\.appSceneID`): with two, the
    /// one in use asks, and once for both.
    func askWhenQuiet(in sceneID: String?) async {
        guard let user, defaults.bool(forKey: Self.waits(user)) else { return }
        var quiet = 0
        while !Task.isCancelled {
            try? await Task.sleep(for: .milliseconds(250))
            // Asked in the other window meanwhile.
            guard defaults.bool(forKey: Self.waits(user)) else { return }
            // Set since the server offered it: nothing to ask any more.
            if RootTabOrder.knownHome(defaults: defaults) { return defaults.removeObject(forKey: Self.waits(user)) }
            guard isDue, !isPresented, AppScenes.shared.takesLinks(in: sceneID),
                  ReinventedFront.isClear(in: sceneID), !ReinventedFront.isTouched(in: sceneID) else {
                quiet = 0
                continue
            }
            quiet += 1
            if quiet >= 4, await ask(in: sceneID) {
                defaults.set(true, forKey: Self.shown(user))
                defaults.removeObject(forKey: Self.waits(user))
                return
            }
        }
    }

    /// Eight seconds after its row showed; for a post that never came to show (held for review), a while after it, and
    /// never while a Moment's files are still going up or its row is still to be shown.
    private var isDue: Bool {
        let own = ReinventedOwnPost.shared
        guard own.waiting == nil else { return false }
        if let shownAt = own.shownAt, shownAt >= offeredAt ?? .distantPast { return Date().timeIntervalSince(shownAt) >= 8 }
        guard let offeredAt else { return true }
        return Date().timeIntervalSince(offeredAt) >= 60 && !MomentsUploader.shared.postings.contains { $0.phase != .live }
    }

    /// Whether the question really came up: something else opening at that moment can keep it away.
    private func ask(in sceneID: String?) async -> Bool {
        answered = false
        isPresented = true
        try? await Task.sleep(for: .milliseconds(700))
        if answered || (isPresented && !ReinventedFront.isClear(in: sceneID)) { return true }
        isPresented = false
        return false
    }

    /// A button of it was tapped.
    func answer() {
        answered = true
    }

    private var user: String? {
        guard case let .signedIn(user) = AuthManager.shared.state else { return nil }
        return user.id
    }

    private static func shown(_ user: String) -> String {
        "pantopus.homePrompt.shown.\(user)"
    }

    private static func waits(_ user: String) -> String {
        "pantopus.homePrompt.waits.\(user)"
    }
}

/// The offer over the signed-in tabs: "Set my Home" or "Not now".
struct ReinventedHomePromptModifier: ViewModifier {
    @State private var prompt = ReinventedHomePrompt.shared
    @Environment(\.appSceneID) private var sceneID
    let onSetHome: () -> Void

    func body(content: Content) -> some View {
        content.alert(ReinventedHomePrompt.words, isPresented: AppScenes.shared.oneWindow($prompt.isPresented, "pulse.home", in: sceneID)) {
            Button("Set my Home") {
                prompt.answer()
                onSetHome()
            }
            Button("Not now", role: .cancel) { prompt.answer() }
        }
    }
}
