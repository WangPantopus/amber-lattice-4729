//
//  CardTableOrientation.swift
//  Pantopus
//
//  Which ways the iPhone may turn (cards on big screens, founder 2026-11-29,
//  option B): the app stays upright, and turns sideways only while the card
//  table, a card with its reply, or a card's larger view is up, with the
//  card round's switch on. Closing them turns the phone's screen back
//  upright. An iPad turns everywhere, as before, and so does the open iPhone
//  Duo (founder, 2026-12-20: "Yes, open Duo turns"); closing the Duo turns
//  its outer screen back upright, as on any iPhone. Each screen tells its own
//  window scene, which it finds from inside its window.
//

import SwiftUI
import UIKit

@MainActor
enum CardTableOrientation {
    /// How many of those screens are up now (one can open over another: a card's reply over its table).
    private static var holders = 0

    /// What the app allows in this window (the app delegate's answer): every way on an iPad and on the open Duo's inner
    /// screen; upright on an iPhone (the closed Duo included), and sideways too while one of those screens is up.
    /// Before a window exists the device decides.
    static func supported(in window: UIWindow?) -> UIInterfaceOrientationMask {
        let pad = window.map { $0.traitCollection.userInterfaceIdiom == .pad } ?? WideLayout.isPad
        if pad { return .all }
        if let window, BigScreenWatch.hasFold(window) { return .all }
        return holders > 0 ? .allButUpsideDown : .portrait
    }

    /// The Duo opened or closed: every window asks again which ways it may turn, and a closed Duo's screen turns back
    /// upright unless one of those screens is up.
    static func duoOpenedOrClosed() {
        for scene in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }) {
            refresh(scene, upright: holders == 0)
        }
    }

    static func hold(in scene: UIWindowScene) {
        holders += 1
        if holders == 1 { refresh(scene, upright: false) }
    }

    static func release(in scene: UIWindowScene) {
        holders = max(0, holders - 1)
        if holders == 0 { refresh(scene, upright: true) }
    }

    /// Tells the scene's windows the allowed ways changed, and turns its screen back upright when they close (not on
    /// the open Duo, which turns every way anyway).
    private static func refresh(_ scene: UIWindowScene, upright: Bool) {
        guard scene.traitCollection.userInterfaceIdiom != .pad else { return }
        for window in scene.windows {
            window.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
        }
        if upright, !scene.windows.contains(where: { BigScreenWatch.hasFold($0) }) {
            scene.requestGeometryUpdate(.iOS(interfaceOrientations: .portrait))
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
    /// The window scene this screen is in, once it's in a window.
    @State private var scene: UIWindowScene?
    /// The scene it holds the sideways ways in, while it does.
    @State private var held: UIWindowScene?

    func body(content: Content) -> some View {
        content
            .background(CardTableSceneProbe { scene = $0 })
            .onChange(of: scene) { _, _ in update(on: isOn) }
            .onChange(of: isOn) { _, now in update(on: now) }
            .onDisappear { update(on: false) }
    }

    private func update(on: Bool) {
        let wanted = on ? scene : nil
        guard wanted !== held else { return }
        if let held { CardTableOrientation.release(in: held) }
        held = wanted
        if let wanted { CardTableOrientation.hold(in: wanted) }
    }
}

/// Finds the window scene around the screen once it's in a window.
private struct CardTableSceneProbe: UIViewRepresentable {
    let onScene: (UIWindowScene?) -> Void

    func makeUIView(context _: Context) -> ProbeView {
        let view = ProbeView()
        view.isHidden = true
        view.isUserInteractionEnabled = false
        view.onScene = onScene
        return view
    }

    func updateUIView(_ view: ProbeView, context _: Context) {
        view.onScene = onScene
    }

    final class ProbeView: UIView {
        var onScene: ((UIWindowScene?) -> Void)?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            let scene = window?.windowScene
            // Out of the view update that put it in the window.
            Task { @MainActor [weak self] in self?.onScene?(scene) }
        }
    }
}
