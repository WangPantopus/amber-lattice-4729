//
//  KeyPlace.swift
//  Pantopus
//
//  Where a screen's own keys live (`AppKeyboardShortcuts.swift`), and whether they are in use now.
//

import SwiftUI
import UIKit

/// Where a screen's keys live: in use while its view is in a window and no sheet, cover or popover is up over it.
@MainActor
final class KeyPlace {
    weak var view: UIView?

    var isInUse: Bool {
        guard let view, view.window != nil else { return false }
        // Something presented by this view's controller or one above it covers the screen.
        if let presented = controller?.presentedViewController, !presented.isBeingDismissed { return false }
        return !isLeaving
    }

    /// The page or sheet this is in is on its way out: a second press, or the key still held, is for what shows after it.
    private var isLeaving: Bool {
        var next = controller
        while let page = next {
            if page.isBeingDismissed { return true }
            if let stack = page.parent as? UINavigationController, !stack.viewControllers.contains(page) { return true }
            next = page.parent
        }
        return false
    }

    /// The side menu is slid over the page. It is a layer over the window's tabs, not a sheet, and a sheet is above it.
    func isUnderMenu(of tabs: RootTabModel?) -> Bool {
        tabs?.showsNavigationMenu == true && view?.window?.rootViewController?.presentedViewController == nil
    }

    /// The sheet the view is in may close on a swipe now, asked the two ways UIKit asks: the controller it presents, and
    /// that presentation's delegate.
    var sheetCanBeSwipedAway: Bool {
        guard var sheet = controller else { return true }
        while let parent = sheet.parent {
            sheet = parent
        }
        guard !sheet.isModalInPresentation else { return false }
        guard let presentation = sheet.presentationController else { return true }
        return presentation.delegate?.presentationControllerShouldDismiss?(presentation) ?? true
    }

    private var controller: UIViewController? {
        var responder: UIResponder? = view
        while let next = responder, !(next is UIViewController) {
            responder = next.next
        }
        return responder as? UIViewController
    }
}

/// When each key was last heard. A key that is held comes again and again, also to the page that shows once the one it
/// closed has gone, so the time belongs to the key and not to a page. One for all windows: only one has the keyboard.
@MainActor
enum HeldKeys {
    private static var last: [KeyboardShortcut: TimeInterval] = [:]
    /// Whether the key heard last was pressed anew, and isn't one that is still held.
    private(set) static var isNewPress = true

    static func hear(_ key: KeyboardShortcut) {
        let now = ProcessInfo.processInfo.systemUptime
        isNewPress = last[key].map { now - $0 > 0.7 } ?? true
        last[key] = now
    }
}

struct KeyPlaceProbe: UIViewRepresentable {
    let place: KeyPlace

    func makeUIView(context _: Context) -> UIView {
        let view = UIView()
        view.isUserInteractionEnabled = false
        place.view = view
        return view
    }

    func updateUIView(_ view: UIView, context _: Context) {
        place.view = view
    }
}
