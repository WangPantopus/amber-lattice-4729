//
//  MailboxPlace.swift
//  Pantopus
//
//  The Mailbox stays at the mail it showed when it is laid out anew: the open
//  iPhone Duo turned, folded or unfolded, an iPad turned, a window dragged
//  wider or narrower, a piece opened beside it and closed again. A piece's
//  own page has `MailReadingPlace`.
//

import SwiftUI

/// Each layout of the Mail tab (one column, two halves) draws its own Mailbox: a new one opens at the piece open
/// beside it, or at the mail the last one showed. The same Mailbox in another number of columns stays at that mail too.
/// Phones have one layout.
struct MailboxPlaceKeeper: ViewModifier {
    let model: MailboxRootViewModel
    let openPieceId: String?
    let proxy: ScrollViewProxy

    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            if WideLayout.mayBeBigScreen {
                content.modifier(MailboxPiecePlace(model: model, openPieceId: openPieceId, proxy: proxy))
            } else {
                content.modifier(KeptScrollOffset(offset: model.keptScrollOffset) { model.keptScrollOffset = $0 })
            }
        } else {
            content
        }
    }
}

/// Keeps the first piece of mail in view, by its id. A drawing is as tall two across as one across, so the same
/// distance down is other mail in other columns: the distance only counts above the mail and at its first piece.
@available(iOS 18.0, *)
private struct MailboxPiecePlace: ViewModifier {
    let model: MailboxRootViewModel
    let openPieceId: String?
    let proxy: ScrollViewProxy
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var position = ScrollPosition(edge: .top)
    @State private var inView = MailInView()
    @State private var placed = false
    @State private var layout = Layout()
    /// The piece a new layout goes to, until it is there.
    @State private var goal: Goal?

    private struct Layout: Equatable {
        var width: CGFloat = 0
        var across = 1
    }

    private struct Goal: Equatable {
        let piece: String
        let anchor: UnitPoint
        /// How the list lay: in each new width it goes there again.
        let layout: Layout
    }

    func body(content: Content) -> some View {
        // As `MailPieceGrid` has it: one column at the largest text sizes.
        let hasColumns = WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
        content
            .environment(\.mailInView, inView)
            .scrollPosition($position)
            .onScrollGeometryChange(for: CGFloat.self) { geometry in
                geometry.contentOffset.y + geometry.contentInsets.top
            } action: { _, offset in
                if placed, goal == nil { model.keptScrollOffset = offset }
            }
            // Scrolled by a finger, a wheel, a key or a tap on the status bar. A new layout moves the list by itself.
            .onScrollPhaseChange { _, phase in
                if phase == .interacting || phase == .animating { goal = nil }
                inView.noting = phase == .idle || goal != nil ? nil : model
            }
            .onGeometryChange(for: Layout.self) { proxy in
                let width = proxy.size.width
                return Layout(width: width, across: hasColumns ? MailPadLayout.piecesAcross(in: width) : 1)
            } action: { old, new in
                layout = new
                guard placed, goal != nil || old.across != new.across, let piece = goal?.piece ?? keptPiece else { return }
                go(to: piece, goal?.anchor ?? .top)
            }
            // The list only guesses how tall the mail is that it hasn't drawn yet, so it looks where it came out and
            // goes again; until an animated change is over, for rows on their way out still count as in view. It is over
            // once the piece has stood there for a while: a turn of the Duo can take longer than any fixed time.
            .task(id: goal) {
                guard let goal else { return }
                var rests = 0
                for _ in 0..<40 where rests < 8 {
                    try? await Task.sleep(for: .milliseconds(80))
                    guard !Task.isCancelled else { return }
                    rests = isThere(goal) ? rests + 1 : 0
                    if rests == 0 { scroll(to: goal) }
                }
                self.goal = nil
            }
            .task {
                guard !placed else { return }
                if let openPieceId, model.mailOnShow.contains(openPieceId) {
                    model.keptPieceIds = Array(model.mailOnShow.drop { $0 != openPieceId })
                    go(to: openPieceId, .center)
                } else if let keptPiece {
                    go(to: keptPiece, .top)
                } else if model.keptScrollOffset > 0 {
                    position.scrollTo(y: model.keptScrollOffset)
                }
                placed = true
            }
    }

    /// The piece to stay at, or the next one once it has left the list; nil above the mail and at its first piece.
    private var keptPiece: String? {
        let order = model.mailOnShow
        guard let row = model.keptPieceIds.lazy.compactMap({ order.firstIndex(of: $0) }).first, row > 0 else { return nil }
        return order[row]
    }

    private func go(to piece: String, _ anchor: UnitPoint) {
        let goal = Goal(piece: piece, anchor: anchor, layout: layout)
        self.goal = goal
        inView.noting = nil
        scroll(to: goal)
    }

    private func scroll(to goal: Goal) {
        var still = Transaction()
        still.disablesAnimations = true
        withTransaction(still) { proxy.scrollTo(goal.piece, anchor: goal.anchor) }
    }

    /// In the first line of mail in view, or for a piece open beside the list, in view.
    private func isThere(_ goal: Goal) -> Bool {
        if goal.anchor == .top { return inView.isFirst(goal.piece, of: model.mailOnShow, across: goal.layout.across) }
        return inView.holds(goal.piece)
    }
}

/// The pieces of mail in view in one Mailbox. Not observed: they change while the list scrolls.
@MainActor
final class MailInView {
    /// The piece of each row in view. By the row, since an animated change can draw a piece's new row before its old
    /// one has gone.
    private var rows: [Namespace.ID: String] = [:]
    /// The Mailbox to note the first piece in view for, while somebody scrolls it; nil while the list lies still or
    /// moves by itself.
    var noting: MailboxRootViewModel?

    func set(_ row: Namespace.ID, piece: String?) {
        rows[row] = piece
        guard let noting else { return }
        let ids = Set(rows.values)
        noting.keptPieceIds = Array(noting.mailOnShow.drop { !ids.contains($0) })
    }

    /// The row goes with its Mailbox, under a piece opened over the list, or with its tab: nobody scrolled.
    func leave(_ row: Namespace.ID) {
        rows[row] = nil
    }

    func holds(_ id: String) -> Bool {
        rows.values.contains(id)
    }

    func isFirst(_ id: String, of order: [String], across: Int) -> Bool {
        let ids = Set(rows.values)
        guard ids.contains(id), let first = order.firstIndex(where: { ids.contains($0) }),
              let place = order.firstIndex(of: id) else { return false }
        return place - first < across
    }
}

extension EnvironmentValues {
    /// The Mailbox around this row, to tell when it comes into view; nil in other lists of mail.
    @Entry var mailInView: MailInView?
}

/// Tells the Mailbox around this row when a third of it or more is in view, and when no longer.
struct MailRowInView: ViewModifier {
    let id: String
    @Environment(\.mailInView) private var inView
    @Namespace private var row
    /// Not drawn from: what the row says again when it comes back.
    @State private var isInView = false

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: Bool.self) { proxy in
                let frame = proxy.frame(in: .scrollView(axis: .vertical))
                let height = proxy.bounds(of: .scrollView(axis: .vertical))?.height ?? .infinity
                return frame.maxY > frame.height / 3 && frame.minY < height - frame.height / 3
            } action: { isIn in
                isInView = isIn
                inView?.set(row, piece: isIn ? id : nil)
            }
            .onAppear { if isInView { inView?.set(row, piece: id) } }
            .onDisappear { inView?.leave(row) }
    }
}

/// On a phone, a piece's page drawn again opens where the last one was scrolled to. A big screen's page keeps the words
/// being read instead (`MailReadingPlace`).
struct MailPageScrollPlace: ViewModifier {
    let offset: CGFloat
    let onChange: (CGFloat) -> Void

    func body(content: Content) -> some View {
        if #available(iOS 18.0, *), !WideLayout.mayBeBigScreen {
            content.modifier(KeptScrollOffset(offset: offset, onChange: onChange))
        } else {
            content
        }
    }
}

/// Keeps the scroll offset of the scroll view within, outside it, and scrolls a new one there.
@available(iOS 18.0, *)
struct KeptScrollOffset: ViewModifier {
    let offset: CGFloat
    let onChange: (CGFloat) -> Void
    @State private var position = ScrollPosition(edge: .top)
    @State private var placed = false

    func body(content: Content) -> some View {
        content
            .scrollPosition($position)
            .onScrollGeometryChange(for: CGFloat.self) { geometry in
                geometry.contentOffset.y + geometry.contentInsets.top
            } action: { _, offset in
                if placed { onChange(offset) }
            }
            .task {
                guard !placed else { return }
                if offset > 0 { position.scrollTo(y: offset) }
                placed = true
            }
    }
}
