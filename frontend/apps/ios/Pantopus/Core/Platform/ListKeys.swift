//
//  ListKeys.swift
//  Pantopus
//
//  A page's own list or grid from an iPad's keyboard: ↑ ↓ (and ← → in columns) go through what it shows, ↩ does what a
//  tap on the one they are on does. Going over one opens nothing. Phones have none of this. A `ListOfRowsView`, Mail and
//  Pulse bring their own.
//

import SwiftUI

extension View {
    /// On the list's scroll view; each row wears `listKeyHighlight(_:)`. `rows` are what its `ForEach` goes through, top to
    /// bottom, `columns` how many lie side by side in a list this wide (`WideLayout.gridColumnCount`), `opened` the one
    /// open beside the list, `marked` the one the list marks by itself (its pin on the map was tapped), both of which the
    /// keys go on from, and `open` what a tap on one does.
    func listKeys<Row: Identifiable>(
        _ rows: [Row],
        columns: @escaping @MainActor (CGFloat) -> Int = { _ in 1 },
        opened: String? = nil,
        marked: String? = nil,
        isOn: Bool = true,
        open: @escaping @MainActor (Row) -> Void
    ) -> some View where Row.ID == String {
        listKeys(opened: opened, marked: marked, isOn: isOn, lines: { rows.map(\.id).inLines(of: columns($0)) }, open: { id in
            if let row = rows.first(where: { $0.id == id }) { open(row) }
        })
    }

    /// The same for a grid that says itself how many lie `across` (one that keeps its cards clear of the Duo's fold).
    func listKeys<Row: Identifiable>(
        _ rows: [Row],
        across: Int,
        opened: String? = nil,
        marked: String? = nil,
        isOn: Bool = true,
        open: @escaping @MainActor (Row) -> Void
    ) -> some View where Row.ID == String {
        listKeys(rows, columns: { _ in across }, opened: opened, marked: marked, isOn: isOn, open: open)
    }

    /// For a list of several kinds, or of sections in columns: `lines` gives the ids line by line, as they lie in a list
    /// this wide.
    func listKeys(
        opened: String? = nil,
        marked: String? = nil,
        isOn: Bool = true,
        lines: @escaping @MainActor (CGFloat) -> [[String]],
        open: @escaping @MainActor (String) -> Void
    ) -> some View {
        modifier(ListKeys(opened: opened, marked: marked, isOn: isOn, lines: lines, open: open))
    }

    /// The tint of the one ↑ ↓ are on (`listKeys`), over its card or row.
    func listKeyHighlight(_ id: String, cornerRadius: CGFloat = Radii.lg) -> some View {
        modifier(ListKeyHighlight(id: id, cornerRadius: cornerRadius))
    }
}

/// A page of several lists or grids one under the other, for `listKeys`: a plain stack where there are keys, since a lazy one
/// can't be scrolled to a row of a list it hasn't made yet, or has let go. Its lists and grids stay lazy. A phone keeps the
/// lazy stack.
struct ListKeySections<Content: View>: View {
    var spacing: CGFloat = Spacing.s0
    @ViewBuilder let content: () -> Content

    var body: some View {
        if WideLayout.mayBeBigScreen {
            VStack(alignment: .leading, spacing: spacing, content: content)
                .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            LazyVStack(alignment: .leading, spacing: spacing, content: content)
        }
    }
}

private extension EnvironmentValues {
    /// What ↑ ↓ are on in this list; nil for nothing.
    @Entry var listKeyRow: String?
}

private struct ListKeys: ViewModifier {
    let opened: String?
    let marked: String?
    let isOn: Bool
    let lines: @MainActor (CGFloat) -> [[String]]
    let open: @MainActor (String) -> Void
    @State private var row: String?
    @State private var width: CGFloat = 0

    func body(content: Content) -> some View {
        if WideLayout.mayBeBigScreen {
            ScrollViewReader { proxy in
                content
                    .environment(\.listKeyRow, row)
                    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
                    // In a view of its own behind the list, so typing and hidden pages turn off these buttons alone.
                    .background {
                        ListKeyButtons(
                            row: $row,
                            lines: lines(width),
                            opened: opened,
                            marked: marked,
                            isOn: isOn,
                            proxy: proxy,
                            open: open
                        )
                    }
            }
            // The opened one and the marked one have a look of their own.
            .onChange(of: opened) { _, id in
                if id != nil { row = nil }
            }
            .onChange(of: marked) { _, id in
                if id != nil { row = nil }
            }
        } else {
            content
        }
    }
}

/// The unseen buttons the keys press.
private struct ListKeyButtons: View {
    @Binding var row: String?
    let lines: [[String]]
    let opened: String?
    let marked: String?
    let isOn: Bool
    let proxy: ScrollViewProxy
    let open: @MainActor (String) -> Void
    /// Opened beside another list, whose keys these are.
    @Environment(\.isOpenedBesideList) private var isOpenedBesideList
    @Environment(\.appSceneID) private var sceneID

    var body: some View {
        ZStack {
            // While anything is typed in this window (a search, a message beside the list) the keys are the text's.
            if isOn, !isOpenedBesideList, !TextEditingState.shared.isEditing(in: sceneID) {
                Color.clear
                    .arrowKeysMove(selection: place, through: lines, scrollingWith: proxy) { id in
                        // The one already open beside the list isn't opened again.
                        if id == opened { row = nil } else { open(id) }
                    }
            }
        }
        .frame(width: 1, height: 1)
        // Another filter, or it has left the list: the keys start again.
        .onChange(of: lines) { _, lines in
            if let row, !lines.contains(where: { $0.contains(row) }) { self.row = nil }
        }
    }

    /// Where the keys are: what they went to, else the one open beside the list, else the one it marks.
    private var place: Binding<String?> {
        Binding(get: { row ?? opened ?? marked }, set: { row = $0 })
    }
}

private struct ListKeyHighlight: ViewModifier {
    let id: String
    let cornerRadius: CGFloat
    @Environment(\.listKeyRow) private var keyRow

    func body(content: Content) -> some View {
        content.overlay {
            if keyRow == id {
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .fill(Theme.Color.primary600.opacity(0.12))
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
        }
    }
}
