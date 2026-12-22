//
//  ReinventedPulseListKeys.swift
//  Pantopus
//
//  The new Pulse's list from an iPad's keyboard: ↑ and ↓ go from line to line, ← and → between two Moments side by side,
//  ↩ opens what is marked. The keys start at the reader's place in the list, not back at its top. They rest
//  (`keysRest(while:)`) while the list is put away or lowered, and while a Moment plays in the window over the map, whose
//  own keys ← and → are.
//
//  My Atlas goes by the same keys: its photos in their grid, day by day, and its posts.
//
//  And the row of the post or Moment open in the window over the map: tinted, with the keys' ring round it.
//

import SwiftUI

/// Which row the arrow keys have marked, and which lines are on the screen.
@MainActor
@Observable
final class ReinventedListKeys {
    /// The marked row, by its id in the model's rows; nil until an arrow is pressed.
    fileprivate(set) var row: String?
    @ObservationIgnored fileprivate var onScreen: Set<String> = []
    @ObservationIgnored private var steppedAt: TimeInterval = 0

    /// A row opened by hand: the keys, once in use, go on from it.
    func opened(_ id: String) {
        if row != nil { row = id }
    }

    /// Goes to `id`; whether the list has time to glide there. A held key steps faster than that.
    fileprivate func step(to id: String) -> Bool {
        let now = ProcessInfo.processInfo.systemUptime
        defer { steppedAt = now }
        row = id
        return now - steppedAt > 0.15
    }
}

extension ReinventedPulseLine {
    /// The rows of this line the keys can mark, from left to right; none for a band's label or a heading.
    fileprivate var keyRows: [String] {
        switch self {
        case let .row(row):
            switch row {
            case .band, .heading: []
            case .moment, .post: [row.id]
            }
        case let .pair(first, second): [first.rowId, second.rowId]
        case let .lead(cell), let .waiting(cell): [cell.rowId]
        }
    }

    /// What ↩ on the marked row `id` opens; nil when it isn't on this line.
    func opens(_ id: String) -> ReinventedKeyTarget? {
        guard keyRows.contains(id) else { return nil }
        switch self {
        case let .row(.post(card, _)): return .post(card.id)
        case let .row(.moment(moment, _, _)): return .moment(moment)
        case .row: return nil
        case let .pair(first, second): return .moment(first.rowId == id ? first.moment : second.moment)
        case let .lead(cell), let .waiting(cell): return .moment(cell.moment)
        }
    }
}

/// What a marked row opens: the same as a tap on it.
enum ReinventedKeyTarget {
    case post(String)
    case moment(MomentDTO)

    func open(post: (String) -> Void, moment: (MomentDTO) -> Void) {
        switch self {
        case let .post(id): post(id)
        case let .moment(opened): moment(opened)
        }
    }
}

/// One line of a list as the keys go through it: its id, and its rows from left to right.
struct ReinventedKeyLine {
    let id: String
    let rows: [String]
    /// What it is under, scrolled to first when the keys come to it: a day of My Atlas far down isn't laid out yet.
    var section: String?
}

extension ReinventedKeyLine {
    init(_ line: ReinventedPulseLine) {
        self.init(id: line.id, rows: line.keyRows)
    }
}

/// On the list: the keys themselves.
struct ReinventedListArrowKeys: ViewModifier {
    let keys: ReinventedListKeys
    let lines: [ReinventedKeyLine]
    let proxy: ScrollViewProxy
    let onOpen: (String) -> Void

    func body(content: Content) -> some View {
        content.arrowKeysMove(
            selection: Binding(get: { place }, set: { go(to: $0) }),
            through: lines.map(\.rows).filter { !$0.isEmpty }
        ) { row in
            // Only a marked row opens, not the place the keys would start from.
            if row == keys.row { onOpen(row) }
        }
        // A tile's ring lies a little outside it: not cut where the keys stop at the list's edge.
        .safeAreaPadding(.vertical, WideLayout.isBigScreen ? Spacing.s1 : 0)
    }

    /// The marked row or, before one is marked (or once it has left the list), the first on the screen; nil at the top,
    /// where the keys start at the first row.
    private var place: String? {
        let marked = lines.filter { !$0.rows.isEmpty }
        if let row = keys.row, marked.contains(where: { $0.rows.contains(row) }) { return row }
        guard let first = marked.firstIndex(where: { keys.onScreen.contains($0.id) }), first > 0 else { return nil }
        return marked[first].rows.first
    }

    private func go(to row: String?) {
        guard let row, let at = lines.firstIndex(where: { $0.rows.contains(row) }) else { return }
        let line = lines[at]
        let last = keys.row.flatMap { last in lines.firstIndex { $0.rows.contains(last) } }
        let glides = keys.step(to: row)
        guard let section = line.section, !isLaidOut(section) else {
            return withAnimation(glides ? .easeOut(duration: 0.15) : nil) { proxy.scrollTo(line.id) }
        }
        // The section's lines can be found only once it is laid out.
        proxy.scrollTo(section)
        Task { @MainActor in
            for _ in 0..<8 where !isLaidOut(section) {
                try? await Task.sleep(for: .milliseconds(17))
            }
            guard keys.row == row else { return }
            proxy.scrollTo(line.id, anchor: at < last ?? 0 ? .top : nil)
        }
    }

    /// Some line of the section is on the screen, or just off it.
    private func isLaidOut(_ section: String) -> Bool {
        lines.contains { $0.section == section && keys.onScreen.contains($0.id) }
    }
}

extension View {
    /// The ring round a row the keys have marked, and the look of the row open in the window over the map. `rows`: every
    /// row a tile of several Moments stands for. `outset`: for a tile, which has no edge of its own.
    func reinventedKeyRing(_ keys: ReinventedListKeys, row: String, rows: [String]? = nil, outset: CGFloat = 0) -> some View {
        modifier(ReinventedKeyRing(keys: keys, row: row, rows: rows ?? [row], outset: outset))
    }

    /// The same for a card of My Atlas, with corners of its own.
    func reinventedKeyRing(_ keys: ReinventedListKeys, row: String, cornerRadius: CGFloat) -> some View {
        modifier(ReinventedKeyRing(keys: keys, row: row, rows: [row], outset: 0, cornerRadius: cornerRadius))
    }

    /// Tells the keys which lines are on the screen.
    func reinventedKeyLine(_ id: String, _ keys: ReinventedListKeys) -> some View {
        onAppear { keys.onScreen.insert(id) }
            .onDisappear { keys.onScreen.remove(id) }
    }
}

/// Reads the marked row and the open one by itself, so a step or an opening draws the rings again and not the list.
private struct ReinventedKeyRing: ViewModifier {
    let keys: ReinventedListKeys
    let row: String
    let rows: [String]
    let outset: CGFloat
    var cornerRadius: CGFloat?
    /// Only in the list window beside the map (`ReinventedPulseView.panel`).
    @Environment(ReinventedPostWindowModel.self) private var window: ReinventedPostWindowModel?

    func body(content: Content) -> some View {
        let open = window?.openRow.map(rows.contains) ?? false
        // A tile's ring lies outside its picture's round corners.
        let corner = cornerRadius ?? (outset > 0 ? Radii.xl2 : Radii.lg)
        content
            .environment(\.reinventedRowIsOpen, open)
            // Today's card tints itself, and says that it is selected.
            .environment(\.selectedPulsePostId, open && row.hasPrefix("post-") ? String(row.dropFirst(5)) : nil)
            .background {
                if open, outset > 0 {
                    RoundedRectangle(cornerRadius: corner, style: .continuous)
                        .fill(Theme.Color.primary100)
                        .padding(-outset)
                }
            }
            .arrowKeyRing(isRinged(open: open), outset: outset, cornerRadius: corner)
    }

    /// One row has the ring: the one the keys are at, else the open one. While a Moment plays the keys rest, and it goes
    /// along with what plays.
    private func isRinged(open: Bool) -> Bool {
        if window?.openRow != nil, window?.watching != nil || keys.row == nil { return open }
        return keys.row == row
    }
}

/// A card's fill in the new Pulse's lists: tinted while what it shows is open in the window over the map.
struct ReinventedCardFill: View {
    @Environment(\.reinventedRowIsOpen) private var isOpen

    var body: some View {
        isOpen ? Theme.Color.primary100 : Theme.Color.appSurface
    }
}

/// A row that is open says so to VoiceOver.
struct ReinventedOpenTrait: ViewModifier {
    @Environment(\.reinventedRowIsOpen) private var isOpen

    func body(content: Content) -> some View {
        content.accessibilityAddTraits(isOpen ? .isSelected : [])
    }
}

extension EnvironmentValues {
    /// This row of the new Pulse's list is open in the window over the map.
    @Entry var reinventedRowIsOpen = false
}
