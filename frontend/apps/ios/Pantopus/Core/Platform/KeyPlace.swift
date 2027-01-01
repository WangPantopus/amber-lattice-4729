//
//  KeyPlace.swift
//  Pantopus
//
//  Where a screen's own keys live (`AppKeyboardShortcuts.swift`), and whether they are in use now.
//

import SwiftUI
import UIKit

/// Where a screen's keys live: in use while its view is in a window and no other page, sheet, cover or popover is up over it.
@MainActor
final class KeyPlace {
    let id = UUID()
    weak var view: UIView?

    var isInUse: Bool {
        guard let view, view.window != nil else { return false }
        // Something presented by this view's controller or one above it covers the screen.
        if let presented = controller?.presentedViewController, !presented.isBeingDismissed { return false }
        return !isLeaving
    }

    /// The page or sheet this is in is on its way out, or another page slides in over it, however long that takes: a second
    /// press, or the key still held, is for what shows after it, and a second Return opens nothing twice.
    private var isLeaving: Bool {
        var next = controller
        while let page = next {
            if page.isBeingDismissed { return true }
            if let stack = page.parent as? UINavigationController, stack.topViewController !== page { return true }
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

/// When each key was last heard: a key that is held comes again and again. The time belongs to the key and not to a page, so
/// Return pressed twice opens one page, and a second Command-Return never sends on the page under a sheet. One for all
/// windows: only one has the keyboard.
@MainActor
enum HeldKeys {
    private static var last: [KeyboardShortcut: (time: TimeInterval, place: UUID?)] = [:]
    /// Whether the key heard last was pressed anew, and isn't one that is still held.
    private(set) static var isNewPress = true

    /// `place`, for Esc: UIKit repeats a held key for the button it was pressed for and for no other, so Esc heard by another
    /// page was pressed again, and closes that one too.
    static func hear(_ key: KeyboardShortcut, at place: KeyPlace? = nil) {
        let now = ProcessInfo.processInfo.systemUptime
        isNewPress = last[key].map { now - $0.time > ($0.place == place?.id ? 0.7 : 0.2) } ?? true
        last[key] = (now, place?.id)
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
