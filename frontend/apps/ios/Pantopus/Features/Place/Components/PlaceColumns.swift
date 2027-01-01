//
//  PlaceColumns.swift
//  Pantopus
//
//  Place and Today in two columns where the screen holds two phone-wide
//  columns: the open iPhone Duo held sideways. Each column keeps to its own
//  side of the hinge, so half folded like a book each half of the screen is
//  one column. Everywhere else (a phone, the closed Duo, the open Duo
//  upright) the sections stay one column in the order they're written in,
//  as they do at the accessibility text sizes (as Messages does). The
//  sections are the same views either way, so folding keeps what is open,
//  scrolled to and typed.
//

import SwiftUI

/// The column a section goes in when there are two.
enum PlaceColumn {
    case leading
    case trailing
}

private struct PlaceColumnPlacement {
    var column = PlaceColumn.leading
    /// Top padding that is the gap below the section above it in one column, left out when it starts a column.
    var trimsTop: CGFloat = 0
}

private struct PlaceColumnKey: LayoutValueKey {
    static let defaultValue = PlaceColumnPlacement()
}

extension View {
    /// The column this section goes in when `PlaceColumns` lays out two; one column keeps the written order.
    /// `order`: its place in that one-column order, which VoiceOver keeps in two columns too (it would otherwise
    /// read across both columns line by line). `trimsTop`: how much of its top padding to leave out when it starts
    /// its column, so the two columns start level.
    func placeColumn(_ column: PlaceColumn, order: Int, trimsTop: CGFloat = 0) -> some View {
        modifier(PlaceSectionReadingOrder(order: order))
            .layoutValue(key: PlaceColumnKey.self, value: PlaceColumnPlacement(column: column, trimsTop: trimsTop))
    }
}

/// Where two columns may come, a section is read whole, in the written order. A phone's one column reads in that order
/// by itself, so its rows stay as they were before the columns.
private struct PlaceSectionReadingOrder: ViewModifier {
    let order: Int
    @Environment(\.placeSectionsGroupOnPhones) private var groupsOnPhones

    func body(content: Content) -> some View {
        if groupsOnPhones || WideLayout.mayBeBigScreen {
            // A container, so the priority orders the section as a whole and its rows keep their own frames (a priority
            // on a single row's wrapper would stretch the row's VoiceOver frame to the wrapper).
            content
                .accessibilityElement(children: .contain)
                .accessibilitySortPriority(-Double(order))
        } else {
            content
        }
    }
}

private struct PlaceSectionsGroupOnPhonesKey: EnvironmentKey {
    static let defaultValue = false
}

private extension EnvironmentValues {
    var placeSectionsGroupOnPhones: Bool {
        get { self[PlaceSectionsGroupOnPhonesKey.self] }
        set { self[PlaceSectionsGroupOnPhonesKey.self] = newValue }
    }
}

private struct PlaceColumnsSplitKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    /// The sections are in two columns (`PlaceColumns`), for the gaps that differ between the two layouts.
    var placeColumnsSplit: Bool {
        get { self[PlaceColumnsSplitKey.self] }
        set { self[PlaceColumnsSplitKey.self] = newValue }
    }
}

/// Sections in two columns where both fit beside each other, else in one.
struct PlaceColumns<Content: View>: View {
    /// Each section goes in whichever column is shorter so far, in the written order, instead of the column it names
    /// (a Place section page, whose sections come and go with the home and the viewer): neither column is left empty.
    var balanced = false
    /// One column in the written order while a side has nothing to show (`PlaceColumnsLayout.oneColumnWhenOneSided`).
    /// `placeColumnsSplit` still says whether two columns fit, so a section that reads it should not rely on it then.
    var oneColumnWhenOneSided = false
    /// VoiceOver takes each section as a group on a phone too, as Your Place and Today have had it.
    var groupsOnPhones = false
    @ViewBuilder let content: () -> Content
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var hinge: PlaceHinge?
    @State private var width: CGFloat = 0

    var body: some View {
        let splits = !dynamicTypeSize.isAccessibilitySize
        PlaceColumnsLayout(splits: splits, hinge: hinge, balanced: balanced, oneColumnWhenOneSided: oneColumnWhenOneSided) {
            content()
        }
        .modifier(PlaceSectionsReadTogether())
        .environment(\.placeSectionsGroupOnPhones, groupsOnPhones)
        .environment(\.placeColumnsSplit, splits && PlaceColumnsSplit(width: width, hinge: hinge) != nil)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
    }
}

/// The sections' reading order stays among themselves: a bar above and a button below keep their places. Only where
/// two columns may come, as the order itself (`PlaceSectionReadingOrder`).
struct PlaceSectionsReadTogether: ViewModifier {
    func body(content: Content) -> some View {
        if WideLayout.mayBeBigScreen {
            content.accessibilityElement(children: .contain)
        } else {
            content
        }
    }
}

/// Where the two columns go, in the sections' own coordinates.
struct PlaceColumnsSplit: Equatable {
    /// The narrowest a column gets: an iPhone SE's content width, where every section already fits.
    static let minimumColumn: CGFloat = 343
    /// Between the columns where no hinge runs down the screen.
    static let gap = Spacing.s6
    /// The narrowest width that holds two columns.
    static var minimumWidth: CGFloat {
        2 * minimumColumn + gap
    }

    /// The narrowest screen that holds two columns with a 16-pt margin each side, as Place and Today have: the
    /// screen asks the reading column around it for its whole width from there (`readableColumnWidens`).
    static var minimumScreenWidth: CGFloat {
        minimumWidth + 2 * Spacing.s4
    }

    let leadingWidth: CGFloat
    let trailingX: CGFloat
    let trailingWidth: CGFloat

    /// Two columns, each on its own side of the hinge where one runs down the sections and leaves both room;
    /// else halves. Nil when two don't fit. `gap` and `minimumColumn` are Place's unless a screen gives its own (the
    /// iPad's `WideColumns`).
    init?(
        width: CGFloat,
        hinge: PlaceHinge?,
        gap: CGFloat = PlaceColumnsSplit.gap,
        minimumColumn: CGFloat = PlaceColumnsSplit.minimumColumn
    ) {
        guard width >= 2 * minimumColumn + gap else { return nil }
        if let hinge, hinge.minX >= minimumColumn, width - hinge.maxX >= minimumColumn {
            leadingWidth = hinge.minX
            trailingX = hinge.maxX
            trailingWidth = width - hinge.maxX
        } else {
            let column = ((width - gap) / 2).rounded(.down)
            leadingWidth = column
            trailingX = width - column
            trailingWidth = column
        }
    }
}

/// One column in the written order, or the leading sections beside the trailing ones, each column in the
/// written order. The sections keep their identity when the arrangement changes.
struct PlaceColumnsLayout: Layout {
    /// False keeps one column at any width.
    var splits = true
    var hinge: PlaceHinge?
    /// Between the columns where no hinge runs down the screen.
    var gap = PlaceColumnsSplit.gap
    /// The narrowest a column gets.
    var minimumColumn = PlaceColumnsSplit.minimumColumn
    /// Each section in the column that is shorter so far, instead of the one it names (`PlaceColumns(balanced:)`).
    var balanced = false
    /// When one of the two columns would have nothing in it (every section of that side absent), one column in the
    /// written order instead of the other side squeezed beside a blank half. Off for Your Place and At home, as before.
    var oneColumnWhenOneSided = false
    /// The widest that one column gets, centred (`oneColumnWhenOneSided`): a reading width on a screen that took the
    /// window's width for its two columns. A screen no wider than its reading column (`oneSidedWidth` and its margins,
    /// `oneSidedMargins`) keeps its width, so the column's edges stay in line with what stands around it.
    var oneSidedWidth: CGFloat = .infinity
    var oneSidedMargins: CGFloat = 0
    /// While the Duo is half folded like a book, that one column takes the larger side beside the fold, as a bar's
    /// button does (`besideFold()`), instead of lying across it. Off for Your Place and Today, as before.
    var oneSidedKeepsOffFold = false

    private func split(width: CGFloat) -> PlaceColumnsSplit? {
        PlaceColumnsSplit(width: width, hinge: hinge, gap: gap, minimumColumn: minimumColumn)
    }

    /// Where the one column goes in a screen this wide, and its width: centred, or beside the fold.
    private func oneSidedColumn(in width: CGFloat) -> (x: CGFloat, width: CGFloat) {
        if oneSidedKeepsOffFold, let hinge, hinge.isHalfFolded, hinge.minX > 0, hinge.maxX < width {
            let trailing = width - hinge.maxX
            return hinge.minX >= trailing ? (0, hinge.minX) : (hinge.maxX, trailing)
        }
        let column = width > oneSidedWidth + oneSidedMargins ? oneSidedWidth : width
        return (((width - column) / 2).rounded(.down), column)
    }

    /// Where everything goes in one column as wide as the screen: the largest text sizes' (`splits` false) takes one side
    /// of the half-folded Duo's crease too, instead of running across it.
    private func wholeColumn(in width: CGFloat) -> (x: CGFloat, width: CGFloat) {
        guard !splits, oneSidedKeepsOffFold, hinge?.isHalfFolded == true else { return (0, width) }
        return oneSidedColumn(in: width)
    }

    /// Which column each balanced section went in, kept while the columns and the sections stay, so a section that
    /// grows or shrinks in use (a toast, a part that loads) doesn't send the ones after it to the other column.
    struct Cache {
        /// The columns they were balanced for: the width, and where the Duo's fold put them.
        var split: PlaceColumnsSplit?
        var inLeading: [Bool] = []
        /// Each balanced section's height in either column, measured once for the size and the placing of a pass.
        var measured: (split: PlaceColumnsSplit, heights: [(leading: CGFloat, trailing: CGFloat)])?
    }

    func makeCache(subviews _: Subviews) -> Cache {
        Cache()
    }

    /// A section came, went or changed, so the heights are measured again. The columns are kept:
    /// `columns(_:split:width:cache:)` decides when the sections go in them anew.
    func updateCache(_ cache: inout Cache, subviews _: Subviews) {
        cache.measured = nil
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout Cache) -> CGSize {
        let width = proposal.width ?? PlaceColumnsSplit.minimumColumn
        guard splits, let split = split(width: width) else {
            return CGSize(width: width, height: Self.frames(subviews[...], width: wholeColumn(in: width).width, trims: false).height)
        }
        let columns = columns(subviews, split: split, width: width, cache: &cache)
        if oneSided(columns, split: split) {
            return CGSize(width: width, height: Self.frames(subviews[...], width: oneSidedColumn(in: width).width, trims: false).height)
        }
        let leading = Self.frames(columns.leading, width: split.leadingWidth, trims: true)
        let trailing = Self.frames(columns.trailing, width: split.trailingWidth, trims: true)
        return CGSize(width: width, height: max(leading.height, trailing.height))
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache: inout Cache) {
        guard splits, let split = split(width: bounds.width) else {
            let column = wholeColumn(in: bounds.width)
            Self.place(subviews[...], at: CGPoint(x: bounds.minX + column.x, y: bounds.minY), width: column.width, trims: false)
            return
        }
        let columns = columns(subviews, split: split, width: bounds.width, cache: &cache)
        if oneSided(columns, split: split) {
            let column = oneSidedColumn(in: bounds.width)
            Self.place(
                subviews[...],
                at: CGPoint(x: bounds.minX + column.x, y: bounds.minY),
                width: column.width,
                trims: false
            )
            return
        }
        Self.place(columns.leading, at: bounds.origin, width: split.leadingWidth, trims: true)
        Self.place(
            columns.trailing,
            at: CGPoint(x: bounds.minX + split.trailingX, y: bounds.minY),
            width: split.trailingWidth,
            trims: true
        )
    }

    /// The sections of each column, in the written order: the ones each names, or, balanced, each in the column that
    /// is shorter when it comes (the leading one on a tie). A balanced page keeps its columns while its columns and
    /// sections stay and the two columns stay within a screenful-ish of each other.
    private func columns(
        _ subviews: Subviews,
        split: PlaceColumnsSplit,
        width: CGFloat,
        cache: inout Cache
    ) -> (leading: [LayoutSubview], trailing: [LayoutSubview]) {
        guard balanced else {
            return (
                subviews.filter { $0[PlaceColumnKey.self].column == .leading },
                subviews.filter { $0[PlaceColumnKey.self].column == .trailing }
            )
        }
        let heights = heights(subviews, split: split, cache: &cache)
        let inLeading: [Bool]
        if !width.isFinite {
            // A stack asking how wide this could grow: answer it without forgetting the columns kept for the screen.
            inLeading = Self.balance(heights)
        } else {
            if cache.split != split || cache.inLeading.count != subviews.count || Self.unbalanced(cache.inLeading, heights) {
                cache.split = split
                cache.inLeading = Self.balance(heights)
            }
            inLeading = cache.inLeading
        }
        var leading: [LayoutSubview] = []
        var trailing: [LayoutSubview] = []
        for (subview, inLeading) in zip(subviews, inLeading) {
            if inLeading { leading.append(subview) } else { trailing.append(subview) }
        }
        return (leading, trailing)
    }

    private func heights(
        _ subviews: Subviews,
        split: PlaceColumnsSplit,
        cache: inout Cache
    ) -> [(leading: CGFloat, trailing: CGFloat)] {
        if let measured = cache.measured, measured.split == split, measured.heights.count == subviews.count {
            return measured.heights
        }
        let heights = subviews.map { subview in
            (
                leading: subview.sizeThatFits(ProposedViewSize(width: split.leadingWidth, height: nil)).height,
                trailing: subview.sizeThatFits(ProposedViewSize(width: split.trailingWidth, height: nil)).height
            )
        }
        cache.measured = (split, heights)
        return heights
    }

    /// `oneColumnWhenOneSided` and a column with nothing in it: no section taller than the gap it keeps above itself.
    private func oneSided(_ columns: (leading: [LayoutSubview], trailing: [LayoutSubview]), split: PlaceColumnsSplit) -> Bool {
        guard oneColumnWhenOneSided else { return false }
        func empty(_ column: [LayoutSubview], width: CGFloat) -> Bool {
            !column.contains {
                $0.sizeThatFits(ProposedViewSize(width: width, height: nil)).height > $0[PlaceColumnKey.self].trimsTop
            }
        }
        return empty(columns.leading, width: split.leadingWidth) || empty(columns.trailing, width: split.trailingWidth)
    }

    /// Each section in the column that is shorter when it comes, the leading one on a tie.
    private static func balance(_ heights: [(leading: CGFloat, trailing: CGFloat)]) -> [Bool] {
        var leadingHeight: CGFloat = 0
        var trailingHeight: CGFloat = 0
        return heights.map { height in
            if leadingHeight <= trailingHeight {
                leadingHeight += height.leading
                return true
            }
            trailingHeight += height.trailing
            return false
        }
    }

    /// The kept columns have drifted far apart (a part loaded much taller): more than a third of the taller column and
    /// more than 320 pt. Or one has nothing left in it while the other has sections to share. A toast or a line of
    /// text never moves a section.
    private static func unbalanced(_ inLeading: [Bool], _ heights: [(leading: CGFloat, trailing: CGFloat)]) -> Bool {
        var leadingHeight: CGFloat = 0
        var trailingHeight: CGFloat = 0
        for (inLeading, height) in zip(inLeading, heights) {
            if inLeading { leadingHeight += height.leading } else { trailingHeight += height.trailing }
        }
        if min(leadingHeight, trailingHeight) == 0 {
            return heights.count { $0.leading > 0 } > 1
        }
        let gap = abs(leadingHeight - trailingHeight)
        return gap > 320 && gap > max(leadingHeight, trailingHeight) / 3
    }

    /// Each section's top and height in a column of this width, and the column's height. The first section with
    /// any height starts `trimsTop` higher when `trims`.
    private static func frames(
        _ column: some Collection<LayoutSubview>,
        width: CGFloat,
        trims: Bool
    ) -> (tops: [CGFloat], height: CGFloat) {
        var tops: [CGFloat] = []
        var y: CGFloat = 0
        var started = false
        for subview in column {
            let height = subview.sizeThatFits(ProposedViewSize(width: width, height: nil)).height
            if trims, !started, height > 0 {
                y -= min(subview[PlaceColumnKey.self].trimsTop, height)
            }
            started = started || height > 0
            tops.append(y)
            y += height
        }
        return (tops, max(0, y))
    }

    private static func place(_ column: some Collection<LayoutSubview>, at origin: CGPoint, width: CGFloat, trims: Bool) {
        let tops = frames(column, width: width, trims: trims).tops
        for (subview, top) in zip(column, tops) {
            // The same open height the column was measured with, so each section takes the height it asked for. A
            // fixed height made a section's stack share it out again, squeezing an opened "Coming up at home" row's
            // title lines over its details.
            subview.place(
                at: CGPoint(x: origin.x, y: origin.y + top),
                anchor: .topLeading,
                proposal: ProposedViewSize(width: width, height: nil)
            )
        }
    }
}

/// The Duo's hinge where it runs down the view (held sideways), in the view's coordinates.
struct PlaceHinge: Equatable {
    let minX: CGFloat
    let maxX: CGFloat
    /// The Duo is half folded like a book, not lying open.
    var isHalfFolded = false
}

#if compiler(>=6.4)
/// Reads the Duo's hinge: a division region, inactive while the Duo lies open. Its frame takes in the margins
/// Apple keeps clear beside the fold.
@available(iOS 27.1, *)
private struct PlaceHingeReader: ViewModifier {
    @Binding var hinge: PlaceHinge?

    func body(content: Content) -> some View {
        content.onGeometryChange(for: PlaceHinge?.self) { proxy in
            proxy.reservedRegions(kind: .division, options: .includeInactive)
                .first { $0.frame.height > $0.frame.width && $0.frame.minX > 0 && $0.frame.maxX < proxy.size.width }
                .map { PlaceHinge(minX: $0.frame.minX, maxX: $0.frame.maxX, isHalfFolded: $0.isActive) }
        } action: { hinge = $0 }
    }
}
#endif

extension View {
    /// Keeps `hinge` at the Duo's hinge where it runs down this view (held sideways, open flat or half folded like
    /// a book); nil everywhere else. Today's Around you reads it too, for its two pages.
    func readsPlaceHinge(_ hinge: Binding<PlaceHinge?>) -> some View {
        #if compiler(>=6.4)
        if #available(iOS 27.1, *) {
            return AnyView(modifier(PlaceHingeReader(hinge: hinge)))
        }
        #endif
        return AnyView(self)
    }
}

extension View {
    /// For a screen with something for both sides of the Duo's fold (`PlaceColumns`, `WideColumns`), which half folded
    /// like a book uses both. At the accessibility text sizes its sections are one column: there it keeps to the
    /// larger page beside the fold, as a screen of one column does (`readableColumnBesideFold()`).
    func placeKeepsBesideFoldInOneColumn() -> some View {
        modifier(PlaceOneColumnBesideFold())
    }
}

extension View {
    /// For a page of `PlaceColumns` inside `readableColumn()`: from the width where two columns fit, the reading column
    /// leaves it the screen's. At the accessibility text sizes its sections are one column, which keeps the reading
    /// column's width (it has grown with the text). `widens`: false while the page has nothing for a second column.
    func placeColumnsWiden(_ widens: Bool = true) -> some View {
        modifier(PlaceColumnsWiden(widens: widens))
    }
}

private struct PlaceColumnsWiden: ViewModifier {
    let widens: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    func body(content: Content) -> some View {
        content.readableColumnWidens(from: widens && !typeSize.isAccessibilitySize ? PlaceColumnsSplit.minimumScreenWidth : .infinity)
    }
}

private struct PlaceOneColumnBesideFold: ViewModifier {
    @Environment(\.dynamicTypeSize) private var typeSize

    func body(content: Content) -> some View {
        // Asked from behind the screen, so a new text size doesn't make the screen anew.
        content.background { if typeSize.isAccessibilitySize { Color.clear.readableColumnBesideFold() } }
    }
}

/// The gap above a section that differs between one column and two (the section above it changes).
struct PlaceColumnGap: ViewModifier {
    let oneColumn: CGFloat
    let twoColumns: CGFloat
    @Environment(\.placeColumnsSplit) private var split

    func body(content: Content) -> some View {
        content.padding(.top, split ? twoColumns : oneColumn)
    }
}
