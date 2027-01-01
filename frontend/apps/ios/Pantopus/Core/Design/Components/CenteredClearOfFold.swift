//
//  CenteredClearOfFold.swift
//  Pantopus
//
//  Placeholders and short centered notes keep off the iPhone Duo's fold
//  (founder, 2026-11-04). Half folded, the Duo's hinge is a crease across
//  the inner screen: down the middle like a book held sideways, across it
//  like a laptop held upright. Centered on a screen, a placeholder such as
//  Messages' "Pick a conversation" sits right on it. Apple reports the
//  hinge as a division region, active only while the Duo is half folded
//  (lying open it is flat, and inactive); this centers the content in the
//  larger part beside it instead, when the content fits there. Open flat,
//  closed and on every other iPhone, it centers as before.
//
//  Also compiled into the share extension (`project.yml`): SwiftUI only, nothing of the app's own.
//

import SwiftUI

public extension View {
    /// Fills the space offered and centers this view in it, as `.frame(maxWidth: .infinity, maxHeight: .infinity)`
    /// does; while the iPhone Duo is half folded across it, in the larger part beside the fold instead, when this
    /// view fits there. For placeholders and short notes (an empty column, an error with Try again), not for content
    /// that scrolls.
    func centeredClearOfFold() -> some View {
        modifier(CenteredClearOfFold(minHeight: 0, bottomClearance: 0))
    }

    /// The same for a placeholder in a scroll view, which offers no height: at least `minHeight` tall (pass the
    /// scroll view's height, so the placeholder fills the screen and still scrolls when the text is large), as
    /// `.frame(minHeight:)` would make it. Beside the fold it also stays above the bottom `bottomClearance` points,
    /// where a floating button sits over it.
    func centeredClearOfFold(minHeight: CGFloat, bottomClearance: CGFloat = 0) -> some View {
        modifier(CenteredClearOfFold(minHeight: minHeight, bottomClearance: bottomClearance))
    }

    /// For a bar's button that stays put while the screen scrolls (a form's bottom button, a wizard's Continue):
    /// while the iPhone Duo is half folded like a book with the fold down through it, the button takes the larger
    /// side beside the fold, at that side's width, instead of running across the fold. Everywhere else it keeps the
    /// width offered. `isOn` false keeps the width offered there too, and the view its state.
    func besideFold(_ isOn: Bool = true) -> some View {
        modifier(BesideFold(keepsSize: false, isOn: isOn))
    }
}

extension View {
    /// `besideFold()` for a view that keeps its own size (a toast's banner, centred by what holds it): where the half-folded
    /// Duo's fold runs down through it, it takes the width offered and keeps to the larger side; everywhere else it
    /// lays out exactly as it would without this. Only for a view that fills what holds it up to a phone's width or so,
    /// as a toast does: a small one near the fold's edge would go back and forth between its two layouts.
    func besideFoldKeepingSize() -> some View {
        modifier(BesideFold(keepsSize: true))
    }

    /// `besideFold()` for a page of a pager: `fold` as the pager reads it (`readsActiveFold`), which stays put while its
    /// pages move. A page that reads it itself sees it pass by, and changes sides as it comes to rest.
    func besideFold(_ isOn: Bool = true, at fold: CGRect?) -> some View {
        FoldSideLayout(fold: isOn ? fold : nil) { self }
    }
}

private struct BesideFold: ViewModifier {
    let keepsSize: Bool
    var isOn = true
    @State private var fold: CGRect?

    func body(content: Content) -> some View {
        FoldSideLayout(fold: isOn ? fold : nil, keepsSize: keepsSize) { content }
            .readsActiveFold($fold)
    }
}

/// Lays its one subview out across the width offered, or, where a fold runs down through it, in the larger side
/// beside the fold (the leading one when they match) at that side's width. `keepsSize`: with no fold through it, the
/// subview keeps its own size, as if this weren't there.
private struct FoldSideLayout: Layout {
    let fold: CGRect?
    var keepsSize = false

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        guard let content = subviews.first else { return .zero }
        if keepsSize, !crossesFold(proposal: proposal) {
            return content.sizeThatFits(proposal)
        }
        let width = proposal.width ?? content.sizeThatFits(proposal).width
        let side = side(in: CGRect(x: 0, y: 0, width: width, height: proposal.height ?? 0))?.width ?? width
        return CGSize(width: width, height: content.sizeThatFits(ProposedViewSize(width: side, height: proposal.height)).height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        guard let content = subviews.first else { return }
        if keepsSize, side(in: bounds) == nil {
            content.place(at: CGPoint(x: bounds.midX, y: bounds.midY), anchor: .center, proposal: proposal)
            return
        }
        let area = side(in: bounds) ?? bounds
        content.place(
            at: CGPoint(x: area.midX, y: bounds.midY),
            anchor: .center,
            // As it was measured: the measured height itself would be shared out again and cut a text short.
            proposal: ProposedViewSize(width: area.width, height: proposal.height)
        )
    }

    /// A fold runs down through the width offered.
    private func crossesFold(proposal: ProposedViewSize) -> Bool {
        guard let width = proposal.width, width.isFinite else { return false }
        return side(in: CGRect(x: 0, y: 0, width: width, height: proposal.height ?? 0)) != nil
    }

    /// The larger side of `bounds` beside a fold that runs down through it; nil for no fold or one across it.
    private func side(in bounds: CGRect) -> CGRect? {
        guard let fold else { return nil }
        let crease = fold.offsetBy(dx: bounds.minX, dy: bounds.minY)
        guard crease.height > crease.width, crease.minX > bounds.minX, crease.maxX < bounds.maxX else { return nil }
        let leading = CGRect(x: bounds.minX, y: bounds.minY, width: crease.minX - bounds.minX, height: bounds.height)
        let trailing = CGRect(x: crease.maxX, y: bounds.minY, width: bounds.maxX - crease.maxX, height: bounds.height)
        return leading.width >= trailing.width ? leading : trailing
    }
}

private struct CenteredClearOfFold: ViewModifier {
    let minHeight: CGFloat
    let bottomClearance: CGFloat
    /// The active fold where it crosses this view, with the room to keep clear beside it, in its own coordinates.
    @State private var fold: CGRect?

    func body(content: Content) -> some View {
        FoldClearCentering(fold: fold, minHeight: minHeight, bottomClearance: bottomClearance) { content }
            .readsActiveFold($fold)
    }
}

/// Centers its one subview in the space offered (at least `minHeight` tall), or in the larger part beside `fold`
/// (above the bottom `bottomClearance`) when the subview fits there.
private struct FoldClearCentering: Layout {
    let fold: CGRect?
    let minHeight: CGFloat
    let bottomClearance: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        guard let content = subviews.first else { return .zero }
        let natural = content.sizeThatFits(proposal)
        let width = proposal.width ?? natural.width
        var height = max(proposal.height ?? natural.height, minHeight)
        // Offered no height (in a scroll view), it grows to the content's height beside a fold that runs down through
        // it, where the content wraps narrower, so it can sit there.
        if proposal.height == nil, let fold, fold.height > fold.width, fold.minX > 0, fold.maxX < width {
            let side = max(fold.minX, width - fold.maxX)
            let beside = content.sizeThatFits(ProposedViewSize(width: side, height: nil))
            if beside.width <= side + 0.5 {
                height = max(height, beside.height + bottomClearance)
            }
        }
        return CGSize(width: width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        guard let content = subviews.first else { return }
        let area = clearArea(in: bounds, for: content) ?? bounds
        content.place(at: CGPoint(x: area.midX, y: area.midY), anchor: .center, proposal: proposal(for: content, in: area))
    }

    /// The area's size for content that fills it or doesn't fit in it; its width alone for content that has a height of its
    /// own. Given that height as a limit, a stack shares it out among its parts, and a text over a few lines came out
    /// one line short, with "…" for its last words.
    private func proposal(for content: LayoutSubview, in area: CGRect) -> ProposedViewSize {
        let ownHeight = ProposedViewSize(width: area.width, height: nil)
        let natural = content.sizeThatFits(ownHeight).height
        guard natural <= area.height + 0.5 else { return ProposedViewSize(area.size) }
        let filling = content.sizeThatFits(ProposedViewSize(area.size)).height
        return filling > natural + 0.5 ? ProposedViewSize(area.size) : ownHeight
    }

    /// The larger part of `bounds` beside the fold (the top or leading one when they match), if the fold runs across
    /// `bounds` and the content fits in that part at its width.
    private func clearArea(in bounds: CGRect, for content: LayoutSubview) -> CGRect? {
        guard let fold else { return nil }
        let crease = fold.offsetBy(dx: bounds.minX, dy: bounds.minY)
        let bottom = bounds.maxY - bottomClearance
        let sides: [CGRect] = if crease.height > crease.width {
            [
                CGRect(x: bounds.minX, y: bounds.minY, width: crease.minX - bounds.minX, height: bottom - bounds.minY),
                CGRect(x: crease.maxX, y: bounds.minY, width: bounds.maxX - crease.maxX, height: bottom - bounds.minY)
            ]
        } else {
            [
                CGRect(x: bounds.minX, y: bounds.minY, width: bounds.width, height: crease.minY - bounds.minY),
                CGRect(x: bounds.minX, y: crease.maxY, width: bounds.width, height: bottom - crease.maxY)
            ]
        }
        // Only a fold through the content's space: one along its edge leaves nothing to avoid.
        guard sides.allSatisfy({ $0.width > 0 && $0.height > 0 }),
              let side = sides.max(by: { $0.width * $0.height < $1.width * $1.height }) else { return nil }
        let size = content.sizeThatFits(ProposedViewSize(width: side.width, height: nil))
        return size.width <= side.width + 0.5 && size.height <= side.height + 0.5 ? side : nil
    }
}

extension View {
    /// Keeps `fold` at the iPhone Duo's fold while it is half folded and the fold crosses this view; nil otherwise.
    /// `ReadableColumn` reads it too.
    @ViewBuilder
    func readsActiveFold(_ fold: Binding<CGRect?>) -> some View {
        #if compiler(>=6.4)
        if #available(iOS 27.1, *) {
            modifier(ActiveFoldReader(fold: fold))
        } else {
            self
        }
        #else
        self
        #endif
    }
}

// MARK: - Buttons below the crease

extension EnvironmentValues {
    /// The Duo half folded on a table: where the crease runs across a page that scrolls, from the top of what it scrolls.
    @Entry var creaseInPage: ClosedRange<CGFloat>?
}

extension View {
    /// On a page's `ScrollView`: tells what it scrolls where the crease is.
    func readsCreaseForButtons() -> some View {
        modifier(CreaseReader())
    }

    /// On what the `ScrollView` scrolls: the ground its buttons are measured on.
    func buttonsClearOfCrease() -> some View {
        coordinateSpace(.named(BelowCrease.page))
    }

    /// On a page's buttons: read above the crease, tap below it. Moved down only where the crease would run through them, or
    /// they stood above it with their words; everywhere else nothing changes.
    func belowCrease() -> some View {
        modifier(BelowCrease())
    }
}

private struct CreaseReader: ViewModifier {
    @State private var fold: CGRect?

    func body(content: Content) -> some View {
        content
            .readsActiveFold($fold)
            .environment(\.creaseInPage, fold.flatMap { $0.width > $0.height ? $0.minY...$0.maxY : nil })
    }
}

private struct BelowCrease: ViewModifier {
    static let page = "belowCrease.page"
    /// Buttons that end this far above the crease aren't near it.
    private static let near: CGFloat = 24
    @Environment(\.creaseInPage) private var crease
    /// Where they stand by themselves, and how tall they are: neither changes with the room put above them.
    @State private var top: CGFloat = 0
    @State private var height: CGFloat = 0

    private var room: CGFloat {
        guard let crease, top < crease.upperBound, top + height > crease.lowerBound - Self.near else { return 0 }
        return crease.upperBound - top + 16
    }

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
            .padding(.top, room)
            .onGeometryChange(for: CGFloat.self) { $0.frame(in: .named(Self.page)).minY } action: { top = $0 }
    }
}

#if compiler(>=6.4)
/// The hinge is a division region. Lying open it is inactive (and left out here); half folded it is active. Its
/// frame takes in its margins, the room Apple asks to keep clear beside it.
@available(iOS 27.1, *)
private struct ActiveFoldReader: ViewModifier {
    @Binding var fold: CGRect?

    func body(content: Content) -> some View {
        content.onGeometryChange(for: CGRect?.self) { proxy in
            let bounds = CGRect(origin: .zero, size: proxy.size)
            return proxy.reservedRegions(kind: .division)
                .first { $0.isActive && $0.frame.intersects(bounds) }?.frame
        } action: { fold = $0 }
    }
}
#endif
