//
//  CardTableOrientation.swift
//  Pantopus
//
//  Which ways the iPhone may turn (cards on big screens, founder 2026-11-29,
//  option B): the app stays upright, and turns sideways only while the card
//  table, a card with its reply, or a card's larger view is up, with the
//  card round's switch on. Closing them turns the phone's screen back
//  upright. An iPad turns everywhere, as before.
//

import SwiftUI
import UIKit

@MainActor
enum CardTableOrientation {
    /// How many of those screens are up now (one can open over another: a card's reply over its table).
    private static var holders = 0

    /// What the app allows now (the app delegate's answer).
    static var supported: UIInterfaceOrientationMask {
        if WideLayout.isPad { return .all }
        return holders > 0 ? .allButUpsideDown : .portrait
    }

    static func hold() {
        holders += 1
        if holders == 1 { refresh(upright: false) }
    }

    static func release() {
        holders = max(0, holders - 1)
        if holders == 0 { refresh(upright: true) }
    }

    /// Tells every window the allowed ways changed, and turns the screen back upright when they close.
    private static func refresh(upright: Bool) {
        guard !WideLayout.isPad else { return }
        for scene in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }) {
            for window in scene.windows {
                window.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
            }
            if upright {
                scene.requestGeometryUpdate(.iOS(interfaceOrientations: .portrait))
            }
        }
    }
}

extension View {
    /// While this screen is up, the iPhone may turn sideways (the card table, a card with its reply, a card's larger
    /// view; only with the round's switch on).
    func cardTableTurns(_ isOn: Bool) -> some View {
        modifier(CardTableTurns(isOn: isOn))
    }
}

private struct CardTableTurns: ViewModifier {
    let isOn: Bool
    @State private var holding = false

    func body(content: Content) -> some View {
        content
            .onAppear { set(isOn) }
            .onDisappear { set(false) }
            .onChange(of: isOn) { _, now in set(now) }
    }

    private func set(_ on: Bool) {
        guard on != holding else { return }
        holding = on
        if on { CardTableOrientation.hold() } else { CardTableOrientation.release() }
    }
}
