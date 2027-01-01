//
//  SwipeBack.swift
//  Pantopus
//
//  Swipe from the left edge to go back, the screen following the finger as
//  in Settings or Mail (founder request 2026-10-29). The stacks hide UIKit's
//  navigation bar and draw their own top bars, and UIKit's edge swipe won't
//  start while its bar is hidden, so no screen went back with a swipe.
//  `swipesBackFromEdge()` on a stack's root lets that stack's edge swipe
//  start whenever a screen is behind the top one; `swipeBackDisabled(_:)`
//  keeps it off on a screen while its own Back asks first (unsaved typing),
//  goes back a step inside the screen, or isn't there at all.
//

import SwiftUI
import UIKit

extension View {
    /// Lets the screens pushed on the enclosing NavigationStack go back with
    /// a swipe from the left edge. Apply once, to the stack's root view
    /// (inside the NavigationStack).
    func swipesBackFromEdge() -> some View {
        background(SwipeBackStackProbe())
    }

    /// Keeps the edge swipe off on this pushed screen while `disabled`, as
    /// `interactiveDismissDisabled` does for a sheet's swipe down: the
    /// screen's own Back stays the way out. `onlyStepsBack`: it goes back a
    /// step inside the screen and nothing typed is lost, so taking the screen
    /// away needs no "Discard changes?".
    func swipeBackDisabled(_ disabled: Bool = true, onlyStepsBack: Bool = false) -> some View {
        background(SwipeBackScreenProbe(isDisabled: disabled, holdsUnfinished: disabled && !onlyStepsBack))
    }
}

/// Finds the stack around the root view once it is in a window.
private struct SwipeBackStackProbe: UIViewRepresentable {
    func makeUIView(context _: Context) -> SwipeBackStackView {
        let view = SwipeBackStackView()
        view.isHidden = true
        view.isUserInteractionEnabled = false
        return view
    }

    func updateUIView(_: SwipeBackStackView, context _: Context) {}
}

private final class SwipeBackStackView: UIView {
    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard window != nil, let navigation = owningController?.navigationController else { return }
        SwipeBackGesture.install(on: navigation)
    }
}

/// Marks the pushed screen it sits in while the swipe is to stay off.
private struct SwipeBackScreenProbe: UIViewRepresentable {
    let isDisabled: Bool
    let holdsUnfinished: Bool

    func makeUIView(context _: Context) -> SwipeBackScreenView {
        let view = SwipeBackScreenView()
        view.isHidden = true
        view.isUserInteractionEnabled = false
        return view
    }

    func updateUIView(_ view: SwipeBackScreenView, context _: Context) {
        view.keepsSwipeOff = isDisabled
        view.holdsUnfinished = holdsUnfinished
    }
}

private final class SwipeBackScreenView: UIView {
    var keepsSwipeOff = false
    var holdsUnfinished = false

    /// Whether a probe in this screen's views keeps the swipe off.
    static func isSwipeOff(in view: UIView) -> Bool {
        anyProbe(in: view) { $0.keepsSwipeOff }
    }

    /// Whether a probe in this screen's views marks something that would be lost with the screen.
    static func isUnfinished(in view: UIView) -> Bool {
        anyProbe(in: view) { $0.holdsUnfinished }
    }

    private static func anyProbe(in view: UIView, where matches: (SwipeBackScreenView) -> Bool) -> Bool {
        if let probe = view as? SwipeBackScreenView { return matches(probe) }
        return view.subviews.contains { anyProbe(in: $0, where: matches) }
    }
}

extension UINavigationController {
    /// A screen on this stack keeps the edge swipe off because its own Back asks first (unsaved typing) or goes back a
    /// step of a flow, so taking the screen off the stack another way would lose what is in it. The stack's own first
    /// screen counts only with `countingFirst`: it stays when the stack is emptied.
    func holdsUnfinishedScreen(countingFirst: Bool) -> Bool {
        viewControllers.dropFirst(countingFirst ? 0 : 1).contains { $0.viewIfLoaded.map(SwipeBackScreenView.isUnfinished) ?? false }
    }
}

/// The edge swipe's delegate on a stack whose root asked for it. The swipe
/// starts only with a screen to go back to, no push or pop under way (a
/// swipe then would leave the stack out of step with its path), and no
/// probe on the top screen keeping it off. The recognizer holds its
/// delegate weakly, so the stack keeps this one for as long as it lives.
@MainActor
private final class SwipeBackGesture: NSObject, UIGestureRecognizerDelegate {
    private static var ownerKey: UInt8 = 0
    private weak var navigation: UINavigationController?

    private init(navigation: UINavigationController) {
        self.navigation = navigation
    }

    static func install(on navigation: UINavigationController) {
        guard let recognizer = navigation.interactivePopGestureRecognizer,
              !(recognizer.delegate is SwipeBackGesture) else { return }
        let delegate = SwipeBackGesture(navigation: navigation)
        objc_setAssociatedObject(navigation, &ownerKey, delegate, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
        recognizer.delegate = delegate
    }

    func gestureRecognizerShouldBegin(_: UIGestureRecognizer) -> Bool {
        guard let navigation, navigation.transitionCoordinator == nil, let screen = screenWithOneBehind else { return false }
        return !SwipeBackScreenView.isSwipeOff(in: screen)
    }

    /// The top screen's own gestures wait for the swipe to fail. Otherwise a
    /// drag the screen listens for, like a chat thread's, starts first and the
    /// swipe never does. A touch away from the edge fails the swipe at once,
    /// so they start as before.
    func gestureRecognizer(_: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
        guard let screen = screenWithOneBehind, let view = other.view else { return false }
        return view.isDescendant(of: screen)
    }

    /// The top screen while there is one behind it to go back to.
    private var screenWithOneBehind: UIView? {
        guard let navigation, navigation.viewControllers.count > 1 else { return nil }
        return navigation.topViewController?.viewIfLoaded
    }
}

private extension UIView {
    /// The view controller whose view holds this one.
    var owningController: UIViewController? {
        var responder = next
        while let current = responder {
            if let controller = current as? UIViewController { return controller }
            responder = current.next
        }
        return nil
    }
}
