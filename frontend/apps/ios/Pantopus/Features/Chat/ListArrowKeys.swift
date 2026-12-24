//
//  ListArrowKeys.swift
//  Pantopus
//
//  ↑ ↓ ↩ through a list of people or chats from an iPad's keyboard (Messages,
//  Following, the Creator inbox, What Pantopus remembers): the arrows go from
//  row to row, ↩ opens the row they are on as a tap does. Going over a row
//  opens nothing, since opening a chat marks it read. A row tints under the
//  pointer. iPhones that never open to a wide screen have none of this.
//

import SwiftUI

extension EnvironmentValues {
    /// The row the arrow keys are on in this list; nil for none.
    @Entry fileprivate var arrowKeyRow: String?
    /// Whether the arrow keys are this list's now. Not while something else lies over it (chat search over the chats).
    @Entry var listTakesArrowKeys = true
}

extension View {
    /// ↑ ↓ ↩ through the list this is put on, inside its `ScrollViewReader`. `rows` are the ids it scrolls to, top to
    /// bottom, `openRow` the one open beside it. Its rows show where the keys are with `listRowEffects(id:)`.
    func listArrowKeys(
        _ rows: [String],
        openRow: String?,
        proxy: ScrollViewProxy,
        open: @escaping @MainActor (String) -> Void
    ) -> some View {
        modifier(ListArrowKeys(rows: rows, openRow: openRow, proxy: proxy, open: open))
    }

    /// A row of such a list under the pointer and the arrow keys. Put it on the row's content, before a background of
    /// the row's own: the keys' tint lies between the two.
    func listRowEffects(id: String, cornerRadius: CGFloat = 0) -> some View {
        modifier(ListRowEffects(id: id, cornerRadius: cornerRadius))
    }
}

private struct ListArrowKeys: ViewModifier {
    let rows: [String]
    let openRow: String?
    let proxy: ScrollViewProxy
    let open: @MainActor (String) -> Void
    @State private var row: String?

    func body(content: Content) -> some View {
        if WideLayout.mayBeBigScreen {
            content
                .environment(\.arrowKeyRow, row)
                // In a view of its own behind the list: typing somewhere on the screen draws that again, not the list.
                .background { ListArrowKeyButtons(rows: rows, openRow: openRow, proxy: proxy, open: open, row: $row) }
                // The row opened beside the list has its own tint, and the keys go on from it.
                .onChange(of: openRow) { _, id in
                    if id != nil { row = nil }
                }
                // Another filter, or the row has left the list: the keys start again.
                .onChange(of: rows) { _, rows in
                    if let row, !rows.contains(row) { self.row = nil }
                }
        } else {
            content
        }
    }
}

/// The unseen buttons the keys press.
private struct ListArrowKeyButtons: View {
    let rows: [String]
    let openRow: String?
    let proxy: ScrollViewProxy
    let open: @MainActor (String) -> Void
    @Binding var row: String?
    @Environment(\.listTakesArrowKeys) private var takesKeys
    @Environment(\.appSceneID) private var sceneID

    var body: some View {
        ZStack {
            // While anything is typed (a message beside the list, the list's own search) the keys are the text's.
            if takesKeys, !TextEditingState.shared.isEditing(in: sceneID) {
                Color.clear
                    .arrowKeysMove(
                        selection: Binding(get: { row ?? openRow }, set: { row = $0 }),
                        through: rows,
                        scrollingWith: proxy
                    ) { target in
                        // The row already open beside the list isn't opened again.
                        if target == openRow { row = nil } else { open(target) }
                    }
            }
        }
        .frame(width: 1, height: 1)
    }
}

private struct ListRowEffects: ViewModifier {
    let id: String
    let cornerRadius: CGFloat
    @Environment(\.arrowKeyRow) private var keyRow

    func body(content: Content) -> some View {
        content
            .arrowKeyHighlight(keyRow == id)
            .pointerRowHover(cornerRadius: cornerRadius)
    }
}
