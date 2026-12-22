//
//  SearchListKeys.swift
//  Pantopus
//
//  A search's results from an iPad's keyboard (`SearchListShell.opensFromKeys`): ↓ in the field goes to the first of
//  them, ↑ ↓ through them (← → too where they stand side by side), ↩ does what a tap on the one they are on does. Going
//  over a result opens nothing. Phones have none of this.
//

import GameController
import SwiftUI

extension EnvironmentValues {
    /// The keys are on this result of the search: its row tints itself (`searchResultKeyTint(cornerRadius:)`).
    @Entry var isSearchKeyRow = false
}

/// Where the keys are. Read by the rows and the keys alone, so a step doesn't draw the whole search anew.
@Observable
@MainActor
final class SearchListKeys<Result: Hashable> {
    /// The result they are on; nil for none.
    var row: Result?
    /// The results' width, for how many stand in a line.
    var width: CGFloat = 0
}

/// On each result: tells its row when the keys are on it.
struct SearchListKeyPlace<Result: Hashable>: ViewModifier {
    let result: Result
    let keys: SearchListKeys<Result>

    func body(content: Content) -> some View {
        content.environment(\.isSearchKeyRow, keys.row == result)
    }
}

extension View {
    /// Once, as the screen opens on an iPad or a Duo with a keyboard attached. Not on the way back to it, nor for one
    /// attached later.
    func onOpeningWithKeyboard(perform: @escaping @MainActor () -> Void) -> some View {
        modifier(OpeningWithKeyboard(perform: perform))
    }

    /// A result's tint while the keys are on it. On its card, inside the row's own margins.
    func searchResultKeyTint(cornerRadius: CGFloat = Radii.lg) -> some View {
        modifier(SearchResultKeyTint(cornerRadius: cornerRadius))
    }
}

private struct OpeningWithKeyboard: ViewModifier {
    let perform: @MainActor () -> Void
    /// The screen is just opening, and still shows.
    @State private var isOpening = true

    func body(content: Content) -> some View {
        if WideLayout.mayBeBigScreen {
            content
                .onAppear { performIfAttached() }
                .onDisappear { isOpening = false }
                // The first time the app asks for the attached keyboard, the answer comes a moment later, as this.
                .onReceive(NotificationCenter.default.publisher(for: .GCKeyboardDidConnect)) { _ in performIfAttached() }
                .task {
                    try? await Task.sleep(for: .seconds(2))
                    isOpening = false
                }
        } else {
            content
        }
    }

    private func performIfAttached() {
        guard isOpening, GCKeyboard.coalesced != nil else { return }
        isOpening = false
        perform()
    }
}

private struct SearchResultKeyTint: ViewModifier {
    let cornerRadius: CGFloat
    @Environment(\.isSearchKeyRow) private var isKeyRow

    func body(content: Content) -> some View {
        content.arrowKeyTint(isKeyRow, cornerRadius: cornerRadius)
    }
}

/// The unseen buttons the keys press, in a view of its own behind the results.
struct SearchListKeyButtons<Result: Hashable>: View {
    let keys: SearchListKeys<Result>
    let results: [Result]
    let columns: [GridItem]?
    /// The result open beside the results, which the keys go on from.
    let opened: Result?
    let isOn: Bool
    let proxy: ScrollViewProxy
    let open: @MainActor (Result) -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    /// Opened beside another list, whose keys these are.
    @Environment(\.isOpenedBesideList) private var isOpenedBesideList
    @Environment(\.isHiddenSubTab) private var isHiddenSubTab
    @Environment(\.appSceneID) private var sceneID

    var body: some View {
        ZStack {
            // While anything is typed (the search, a message beside it) the keys are the text's.
            if isOn, WideLayout.isBigScreen, !isOpenedBesideList, !isHiddenSubTab,
               !TextEditingState.shared.isEditing(in: sceneID) {
                Color.clear
                    .arrowKeysMove(selection: place, through: results.inLines(of: across), scrollingWith: proxy) { result in
                        // The result already open beside the others isn't opened again.
                        if result == opened { keys.row = nil } else { open(result) }
                    }
            }
        }
        .frame(width: 1, height: 1)
        // ↓ in the field, with the results scrolled down: the first comes back into view.
        .onChange(of: keys.row) { before, row in
            if before == nil, let row { withAnimation(.easeOut(duration: 0.15)) { proxy.scrollTo(row) } }
        }
        // What the keys were on is no longer found: they start again.
        .onChange(of: results) { _, results in
            if let row = keys.row, !results.contains(row) { keys.row = nil }
        }
    }

    /// Where the keys are: the result they went to, else the one open beside the others.
    private var place: Binding<Result?> {
        Binding(get: { keys.row ?? opened }, set: { keys.row = $0 })
    }

    /// How many results stand in a line, by the grid's own sum (`SearchResultRows`).
    private var across: Int {
        guard let columns, let first = columns.first, !dynamicTypeSize.isAccessibilitySize else { return 1 }
        guard columns.count == 1, case let .adaptive(minimum, _) = first.size else { return columns.count }
        return WideLayout.gridColumnCount(width: keys.width, phone: 1, minimum: minimum, spacing: first.spacing ?? 0)
    }
}
