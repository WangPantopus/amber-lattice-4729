//
//  UniversalSearchKeys.swift
//  Pantopus
//
//  The search's results from an iPad's keyboard: ↓ in the field goes to the first of them, ↑ ↓ through them (← → along the
//  items and across two columns), ↩ opens the one the keys are on. Phones have none of this.
//

import SwiftUI

extension EnvironmentValues {
    /// The result the keys are on (`UniversalSearchKeyLines`); nil for none.
    @Entry var universalSearchKeyRow: String?
}

/// What the search found, line by line as it lies on the page, for the arrow keys.
struct UniversalSearchKeyLines {
    var lines: [[String]] = []

    static func id(_ result: UniversalSearchResult) -> String {
        "\(result.kind.rawValue)_\(result.id)"
    }

    static func id(_ item: BusinessItemSearchResponse.Item) -> String {
        "item_\(item.id)"
    }

    /// Each once: one that shows twice is passed once.
    mutating func add(_ ids: [String], across columns: Int) {
        var seen = Set(lines.flatMap(\.self))
        lines += ids.filter { seen.insert($0).inserted }.inLines(of: columns)
    }
}

extension View {
    /// On what opens a result: its place for the keys, and its tint while they are on it.
    func universalSearchKeyPlace(_ id: String, cornerRadius: CGFloat = Radii.lg) -> some View {
        modifier(UniversalSearchKeyPlace(id: id, cornerRadius: cornerRadius)).id(id)
    }
}

private struct UniversalSearchKeyPlace: ViewModifier {
    let id: String
    let cornerRadius: CGFloat
    @Environment(\.universalSearchKeyRow) private var keyRow

    func body(content: Content) -> some View {
        content.arrowKeyTint(keyRow == id, cornerRadius: cornerRadius)
    }
}

/// The unseen buttons the keys press, in a view of its own behind the results. While anything is typed the keys are the
/// text's.
struct UniversalSearchKeyButtons: View {
    @Binding var row: String?
    let lines: [[String]]
    let proxy: ScrollViewProxy
    let open: @MainActor (String) -> Void
    @Environment(\.appSceneID) private var sceneID

    var body: some View {
        ZStack {
            if WideLayout.isBigScreen, !TextEditingState.shared.isEditing(in: sceneID) {
                Color.clear
                    .arrowKeysMove(selection: $row, through: lines, scrollingWith: proxy, open: open)
            }
        }
        .frame(width: 1, height: 1)
        // ↓ in the field, with the results scrolled down: the first comes back into view.
        .onChange(of: row) { before, row in
            if before == nil, let row { withAnimation(.easeOut(duration: 0.15)) { proxy.scrollTo(row) } }
        }
        // What the keys were on is no longer found: they start again.
        .onChange(of: lines) { _, lines in
            if let row, !lines.contains(where: { $0.contains(row) }) { self.row = nil }
        }
    }
}
