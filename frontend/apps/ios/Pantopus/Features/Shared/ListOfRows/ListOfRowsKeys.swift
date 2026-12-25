//
//  ListOfRowsKeys.swift
//  Pantopus
//
//  Every list of rows from an iPad's keyboard: ↑ ↓ go through the rows the list shows, ↩ does what a tap on the row they
//  are on does. Going over a row opens nothing. Phones have none of this.
//

import SwiftUI

extension EnvironmentValues {
    /// The row ↑ ↓ are on in this list; nil for none.
    @Entry var listOfRowsKeyRow: String?
}

/// On the list itself. Its rows show the one the keys are on (`listOfRowsKeyHighlight(_:cornerRadius:)`).
struct ListOfRowsKeys: ViewModifier {
    /// The rows the list shows, top to bottom.
    let rows: [RowModel]
    /// The row open beside the list, which the keys go on from.
    let openedRowID: String?
    let isOn: Bool
    let proxy: ScrollViewProxy
    let open: @MainActor (RowModel) -> Void
    @State private var row: String?

    func body(content: Content) -> some View {
        content
            .environment(\.listOfRowsKeyRow, row)
            // In a view of its own behind the list, so typing and hidden pages turn off these buttons alone.
            .background {
                ListOfRowsKeyButtons(row: $row, rows: rows, openedRowID: openedRowID, isOn: isOn, proxy: proxy, open: open)
            }
            // The opened row has its own tint.
            .onChange(of: openedRowID) { _, id in
                if id != nil { row = nil }
            }
    }
}

/// The unseen buttons the keys press.
private struct ListOfRowsKeyButtons: View {
    @Binding var row: String?
    let rows: [RowModel]
    let openedRowID: String?
    let isOn: Bool
    let proxy: ScrollViewProxy
    let open: @MainActor (RowModel) -> Void
    /// Opened beside another list, whose keys these are.
    @Environment(\.isOpenedBesideList) private var isOpenedBesideList
    @Environment(\.isHiddenSubTab) private var isHiddenSubTab
    @Environment(\.appSceneID) private var sceneID

    var body: some View {
        let ids = ids
        ZStack {
            // While anything is typed (a search, a message beside the list) the keys are the text's.
            if isOn, !isOpenedBesideList, !isHiddenSubTab, !TextEditingState.shared.isEditing(in: sceneID) {
                Color.clear
                    .arrowKeysMove(selection: place(in: ids), through: ids, scrollingWith: proxy) { id in
                        // The row already open beside the list isn't opened again.
                        if id == openedRowID { row = nil } else if let target = rows.first(where: { $0.id == id }) { open(target) }
                    }
            }
        }
        .frame(width: 1, height: 1)
        // Another tab, or the row has left the list: the keys start again.
        .onChange(of: ids) { _, ids in
            if let row, !ids.contains(row) { self.row = nil }
        }
    }

    /// Each row once: one that shows in two sections is passed once.
    private var ids: [String] {
        var seen = Set<String>()
        return rows.map(\.id).filter { seen.insert($0).inserted }
    }

    /// Where the keys are: the row they went to, else the one open beside the list.
    private func place(in ids: [String]) -> Binding<String?> {
        Binding(
            get: { row ?? openedRowID.flatMap { ids.contains($0) ? $0 : nil } },
            set: { row = $0 }
        )
    }
}

extension View {
    /// The tint of what the arrow keys are on, over a card that paints its own background.
    func arrowKeyTint(_ isOn: Bool, cornerRadius: CGFloat) -> some View {
        overlay {
            if isOn {
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .fill(Theme.Color.primary600.opacity(0.12))
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
        }
    }

    /// A row's tint while ↑ ↓ are on it. Over the row, whose card paints its own background.
    func listOfRowsKeyHighlight(_ id: String, cornerRadius: CGFloat = Radii.lg) -> some View {
        modifier(ListOfRowsKeyHighlight(id: id, cornerRadius: cornerRadius))
    }
}

private struct ListOfRowsKeyHighlight: ViewModifier {
    let id: String
    let cornerRadius: CGFloat
    @Environment(\.listOfRowsKeyRow) private var keyRow

    func body(content: Content) -> some View {
        content.arrowKeyTint(keyRow == id, cornerRadius: cornerRadius)
    }
}
