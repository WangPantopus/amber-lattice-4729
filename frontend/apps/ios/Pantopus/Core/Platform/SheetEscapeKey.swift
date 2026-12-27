//
//  SheetEscapeKey.swift
//  Pantopus
//
//  Esc on a sheet or a full-screen page of a big screen. iPadOS closes both on Esc by itself, without a question, and
//  its key is found before any button of the page: words half typed went with one press, where the page's own Esc
//  (`closesOnEscape`, `dismissesOnEscape`) leaves the text box first, asks, or rests. So those pages also give their Esc
//  to the sheet's controller, ahead of the system's. A page that has no Esc of its own closes as iPadOS does it.
//

import SwiftUI
import UIKit

/// What a page's own Esc does now, for the sheet it is in.
struct EscapeAnswer {
    /// The page is the one that shows. While it is, Esc is its own, also where it does nothing (words not sent yet).
    var isShowing = false
    var acts = false
    var press: @MainActor () -> Void = {}
}

/// Marks the page (`KeyPlace`) and gives its Esc to the sheet or cover around it.
struct EscapeProbe: UIViewRepresentable {
    let place: KeyPlace
    let answer: EscapeAnswer

    func makeUIView(context _: Context) -> EscapeProbeView {
        let view = EscapeProbeView()
        view.isUserInteractionEnabled = false
        place.view = view
        view.answer = answer
        return view
    }

    func updateUIView(_ view: EscapeProbeView, context _: Context) {
        place.view = view
        view.answer = answer
    }
}

final class EscapeProbeView: UIView {
    private static var turns = 0

    /// Of two pages that both answer, the one that began last has the key.
    private(set) var turn = 0
    private weak var sheet: UIViewController?

    var answer = EscapeAnswer() {
        didSet {
            if answer.acts, !oldValue.acts {
                Self.turns += 1
                turn = Self.turns
            }
            if answer.isShowing != oldValue.isShowing { offer() }
        }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        offer()
        // As the page comes in, its controller isn't in the sheet's yet.
        Task { [weak self] in self?.offer() }
    }

    private func offer() {
        let now = window == nil || !answer.isShowing || !WideLayout.mayBeBigScreen ? nil : sheetAround
        if sheet !== now, let sheet { SheetEscapeKey.shared.remove(self, from: sheet) }
        sheet = now
        if let now { SheetEscapeKey.shared.add(self, to: now) }
    }

    /// The controller of the sheet or cover this is in; nil on a page of the window itself.
    private var sheetAround: UIViewController? {
        var responder: UIResponder? = self
        while let next = responder, !(next is UIViewController) {
            responder = next.next
        }
        guard let top = (responder as? UIViewController)?.outermost, top.presentingViewController != nil else { return nil }
        return top
    }
}

/// Every open sheet's pages with an Esc of their own.
@MainActor
final class SheetEscapeKey {
    static let shared = SheetEscapeKey()

    private final class Pages {
        let probes = NSHashTable<EscapeProbeView>.weakObjects()
        let key = UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(UIViewController.pageEscape(_:)))
    }

    private let sheets = NSMapTable<UIViewController, Pages>.weakToStrongObjects()

    func add(_ probe: EscapeProbeView, to sheet: UIViewController) {
        if let pages = sheets.object(forKey: sheet) { return pages.probes.add(probe) }
        let pages = Pages()
        pages.probes.add(probe)
        sheets.setObject(pages, forKey: sheet)
        sheet.addKeyCommand(pages.key)
    }

    func remove(_ probe: EscapeProbeView, from sheet: UIViewController) {
        guard let pages = sheets.object(forKey: sheet) else { return }
        pages.probes.remove(probe)
        guard pages.probes.allObjects.isEmpty else { return }
        sheet.removeKeyCommand(pages.key)
        sheets.removeObject(forKey: sheet)
    }

    fileprivate func press(in sheet: UIViewController) {
        let answering = sheets.object(forKey: sheet)?.probes.allObjects.filter { $0.window != nil && $0.answer.acts }
        answering?.max { $0.turn < $1.turn }?.answer.press()
    }
}

private extension UIViewController {
    var outermost: UIViewController {
        var top = self
        while let parent = top.parent {
            top = parent
        }
        return top
    }

    /// Found by the key on the way up from the text box: the sheet's controller, or one inside it.
    @objc func pageEscape(_: UIKeyCommand) {
        SheetEscapeKey.shared.press(in: outermost)
    }
}
