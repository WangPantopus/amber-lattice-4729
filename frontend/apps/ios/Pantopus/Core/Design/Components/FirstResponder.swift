//
//  FirstResponder.swift
//  Pantopus
//
//  What the keyboard is typing into now, for the keyboard's own rules (`KeyboardDismissal.swift`).
//

import UIKit

/// The responder the keyboard is typing into, found by asking the responder
/// chain (an action sent to no target goes to the first responder).
@MainActor
enum FirstResponder {
    fileprivate weak static var found: UIResponder?

    static var current: UIResponder? {
        found = nil
        UIApplication.shared.sendAction(#selector(UIResponder.pantopusReportFirstResponder), to: nil, from: nil, for: nil)
        return found
    }
}

private extension UIResponder {
    @objc func pantopusReportFirstResponder() {
        FirstResponder.found = self
    }
}
