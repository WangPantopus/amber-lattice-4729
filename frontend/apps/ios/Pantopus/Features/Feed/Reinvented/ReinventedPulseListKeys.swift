//
//  ReinventedPulseListKeys.swift
//  Pantopus
//
//  The new Pulse's list from an iPad's keyboard: ↑ and ↓ go from line to line, ← and → between two Moments side by side,
//  ↩ opens what is marked. The keys start at the reader's place in the list, not back at its top. They rest
//  (`keysRest(while:)`) while the list is put away or lowered, and while a Moment plays in the window over the map, whose
//  own keys ← and → are.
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

/// On the list: the keys themselves.
struct ReinventedListArrowKeys: ViewModifier {
    let keys: ReinventedListKeys
    let lines: [ReinventedPulseLine]
    let proxy: ScrollViewProxy
    let onOpen: (String) -> Void

    func body(content: Content) -> some View {
        content.arrowKeysMove(
            selection: Binding(get: { place }, set: { go(to: $0) }),
            through: lines.map(\.keyRows).filter { !$0.isEmpty }
        ) { row in
            // Only a marked row opens, not the place the keys would start from.
            if row == keys.row { onOpen(row) }
        }
    }

    /// The marked row or, before one is marked (or once it has left the list), the first on the screen; nil at the top,
    /// where the keys start at the first row.
    private var place: String? {
        let marked = lines.filter { !$0.keyRows.isEmpty }
        if let row = keys.row, marked.contains(where: { $0.keyRows.contains(row) }) { return row }
        guard let first = marked.firstIndex(where: { keys.onScreen.contains($0.id) }), first > 0 else { return nil }
        return marked[first].keyRows.first
    }

    private func go(to row: String?) {
        guard let row, let line = lines.first(where: { $0.keyRows.contains(row) }) else { return }
        withAnimation(keys.step(to: row) ? .easeOut(duration: 0.15) : nil) { proxy.scrollTo(line.id) }
    }
}

extension View {
    /// The ring round a row the keys have marked, and the look of the row open in the window over the map. `rows`: every
    /// row a tile of several Moments stands for. `outset`: for a tile, which has no edge of its own.
    func reinventedKeyRing(_ keys: ReinventedListKeys, row: String, rows: [String]? = nil, outset: CGFloat = 0) -> some View {
        modifier(ReinventedKeyRing(keys: keys, row: row, rows: rows ?? [row], outset: outset))
    }

    /// The look of the row open in the window, in a list without keys of its own (My Atlas's posts).
    func reinventedOpenRow(_ row: String, cornerRadius: CGFloat) -> some View {
        modifier(ReinventedOpenRow(row: row, cornerRadius: cornerRadius))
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
    /// Only in the list window beside the map (`ReinventedPulseView.panel`).
    @Environment(ReinventedPostWindowModel.self) private var window: ReinventedPostWindowModel?

    func body(content: Content) -> some View {
        let open = window?.openRow.map(rows.contains) ?? false
        content
            .environment(\.reinventedRowIsOpen, open)
            // Today's card tints itself, and says that it is selected.
            .environment(\.selectedPulsePostId, open && row.hasPrefix("post-") ? String(row.dropFirst(5)) : nil)
            .background {
                if open, outset > 0 {
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .fill(Theme.Color.primary100)
                        .padding(-outset)
                }
            }
            .arrowKeyRing(isRinged(open: open), outset: outset)
    }

    /// One row has the ring: the one the keys are at, else the open one. While a Moment plays the keys rest, and it goes
    /// along with what plays.
    private func isRinged(open: Bool) -> Bool {
        if window?.openRow != nil, window?.watching != nil || keys.row == nil { return open }
        return keys.row == row
    }
}

private struct ReinventedOpenRow: ViewModifier {
    let row: String
    let cornerRadius: CGFloat
    @Environment(ReinventedPostWindowModel.self) private var window: ReinventedPostWindowModel?

    func body(content: Content) -> some View {
        let open = window?.openRow == row
        content
            .environment(\.reinventedRowIsOpen, open)
            .arrowKeyRing(open, cornerRadius: cornerRadius)
            .accessibilityAddTraits(open ? .isSelected : [])
    }
}

/// A card's fill in the new Pulse's lists: tinted while what it shows is open in the window over the map.
struct ReinventedCardFill: View {
    @Environment(\.reinventedRowIsOpen) private var isOpen

    var body: some View {
        isOpen ? Theme.Color.primary100 : Theme.Color.appSurface
    }
}

extension EnvironmentValues {
    /// This row of the new Pulse's list is open in the window over the map.
    @Entry var reinventedRowIsOpen = false
}
