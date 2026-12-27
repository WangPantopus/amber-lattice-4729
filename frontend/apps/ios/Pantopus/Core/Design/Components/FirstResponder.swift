//
//  FirstResponder.swift
//  Pantopus
//
//  What the keyboard is typing into.
//

import UIKit

/// The responder the keyboard is typing into: an action sent to no target goes to the first responder.
@MainActor
enum FirstResponder {
    weak static var found: UIResponder?

    static var current: UIResponder? {
        found = nil
        UIApplication.shared.sendAction(#selector(UIResponder.pantopusReportFirstResponder), to: nil, from: nil, for: nil)
        return found
    }

    /// The text box being typed in. A PDF's page and a web page also take the keyboard, to select text in: with a PDF
    /// open, turning the iPad or the iPhone Duo scrolled it to its end.
    static var textBox: UIView? {
        let responder = current
        return responder as? UITextField ?? responder as? UITextView
    }
}

private extension UIResponder {
    @objc func pantopusReportFirstResponder() {
        FirstResponder.found = self
    }
}

extension FirstResponder {
    /// The box being typed in stands behind the keyboard.
    static var isUnderKeyboard: Bool {
        guard let box = textBox, let window = box.window else { return false }
        return box.convert(box.bounds, to: window).midY > window.keyboardLayoutGuide.layoutFrame.minY
    }
}
