//
//  MailReadingPlace.swift
//  Pantopus
//
//  A letter half read stays at the words being read when its page is laid
//  out anew on a big screen: an iPad turned, a window dragged wider or
//  narrower, the iPhone Duo turned, folded or unfolded.
//

import SwiftUI

/// Where somebody is in a piece of mail. The page's model keeps it, for the Mail tab draws another page when its own
/// layout changes (`mailReadingPlace(_:)`).
@MainActor
final class MailReadingPlace {
    /// How far through the piece the line being read is; nil while the piece's start is in view. Not in points: in
    /// another width its lines break elsewhere, and the same distance down is other words.
    fileprivate(set) var line: CGFloat?
    /// How far the page is scrolled, for a place above the piece (a letter's envelope).
    fileprivate(set) var offset: CGFloat = 0
    /// "Pantopus read this for you" was opened with More.
    var noteIsOpen = false
}

/// The scroll view around a piece, to go to a place in it.
private struct MailReadingScroll {
    let place: MailReadingPlace
    let proxy: ScrollViewProxy
}

extension EnvironmentValues {
    /// The place the page's model keeps.
    @Entry var mailReadingPlace: MailReadingPlace?
}

private extension EnvironmentValues {
    /// Set by `keepsReadingPlace()`.
    @Entry var mailReadingScroll: MailReadingScroll?
}

extension View {
    /// Around the pages of a piece: the place they keep, held by their model. A phone has one layout, so its pages stay
    /// as they are.
    func mailReadingPlace(_ place: MailReadingPlace) -> some View {
        environment(\.mailReadingPlace, WideLayout.mayBeBigScreen ? place : nil)
    }

    /// On the scroll view of a piece's page, with `marksReadingPiece()` on the piece in it.
    func keepsReadingPlace() -> some View {
        modifier(ReadingPlaceKeeper())
    }

    /// What is read on a page that `keepsReadingPlace`: a letter's paper, not the envelope above it.
    func marksReadingPiece() -> some View {
        modifier(ReadingPiece())
    }
}

private struct ReadingPlaceKeeper: ViewModifier {
    @Environment(\.mailReadingPlace) private var place

    func body(content: Content) -> some View {
        if let place {
            ScrollViewReader { proxy in
                content
                    .environment(\.mailReadingScroll, MailReadingScroll(place: place, proxy: proxy))
                    .modifier(PointsAbovePiece(place: place))
            }
        } else {
            content
        }
    }
}

private struct PointsAbovePiece: ViewModifier {
    let place: MailReadingPlace

    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content.modifier(KeptScrollOffset(offset: place.line == nil ? place.offset : 0) { place.offset = $0 })
        } else {
            content
        }
    }
}

private struct ReadingPiece: ViewModifier {
    @Environment(\.mailReadingScroll) private var scroll
    @Environment(\.mailItemSidePanel) private var isBesidePanel
    @Namespace private var piece
    /// How it lay when last measured. In a box of its own, so scrolling draws nothing again.
    @State private var measured = Measured()
    /// The line a new layout goes to, until it is there.
    @State private var goal: Goal?

    /// How the piece lies on the screen, and where it is.
    private struct Lay: Equatable {
        var size: CGSize
        var isBesidePanel: Bool
        var viewHeight: CGFloat
        /// Its top, from the screen's.
        var top: CGFloat

        /// The line being read, a third of the way down the screen, as a part of the piece.
        var line: CGFloat? {
            top < 0 && size.height > 0 ? (viewHeight / 3 - top) / size.height : nil
        }

        func isAsWide(as other: Lay) -> Bool {
            size.width == other.size.width && isBesidePanel == other.isBesidePanel
        }
    }

    private final class Measured {
        var lay: Lay?
    }

    private struct Goal: Equatable {
        let line: CGFloat
        /// In each new size it goes there again.
        let size: CGSize
        let isBesidePanel: Bool
        let viewHeight: CGFloat

        init(line: CGFloat, in lay: Lay) {
            self.line = line
            size = lay.size
            isBesidePanel = lay.isBesidePanel
            viewHeight = lay.viewHeight
        }

        /// Puts the line where it was read: this part of the piece lies at the same part of the screen then.
        var anchor: UnitPoint {
            let room = size.height - viewHeight
            return UnitPoint(x: 0, y: abs(room) < 1 ? 0 : (line * size.height - viewHeight / 3) / room)
        }
    }

    func body(content: Content) -> some View {
        if let scroll {
            let isBeside = isBesidePanel
            content
                .id(piece)
                .onGeometryChange(for: Lay.self) { proxy in
                    let frame = proxy.frame(in: .scrollView(axis: .vertical))
                    let view = proxy.bounds(of: .scrollView(axis: .vertical))?.height ?? 0
                    return Lay(size: frame.size, isBesidePanel: isBeside, viewHeight: view, top: frame.minY)
                } action: { new in
                    let old = measured.lay
                    measured.lay = new
                    if let goal {
                        go(to: goal.line, in: new)
                    } else if let old, new.isAsWide(as: old) {
                        // Scrolled, or grown (a picture that came): the page stays by itself.
                        scroll.place.line = new.line
                    } else {
                        // A new page comes at its top; its keeper scrolls it down for a place above the piece. The
                        // piece's start stays in view where it was.
                        let top = old == nil ? new.top - scroll.place.offset : new.top
                        let start = top < 0 ? new.viewHeight / 3 / max(1, new.size.height) : nil
                        if let line = scroll.place.line ?? start { go(to: line, in: new) }
                    }
                }
                // The first time can come before the new page is laid out whole.
                .task(id: goal) {
                    guard goal != nil else { return }
                    for wait in [40, 80, 160] {
                        try? await Task.sleep(for: .milliseconds(wait))
                        guard !Task.isCancelled else { return }
                        showGoal()
                    }
                    goal = nil
                }
        } else {
            content
        }
    }

    private func go(to line: CGFloat, in lay: Lay) {
        let next = Goal(line: line, in: lay)
        guard next != goal else { return }
        goal = next
        show(next)
    }

    private func showGoal() {
        if let goal { show(goal) }
    }

    private func show(_ goal: Goal) {
        var still = Transaction()
        still.disablesAnimations = true
        withTransaction(still) { scroll?.proxy.scrollTo(piece, anchor: goal.anchor) }
    }
}
