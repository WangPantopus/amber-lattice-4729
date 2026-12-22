//
//  MarkedShareButton.swift
//  Pantopus
//
//  A share list pointing at a button that goes away while the list is made: a document is read again before a copy of it
//  is handed on, and its page shows the loading frame meanwhile. The button marks where it stands; the screen, which
//  stays, holds the share there. On phones it is the sheet it always was.
//

import SwiftUI

private struct ShareButtonBoundsKey: PreferenceKey {
    static let defaultValue: Anchor<CGRect>? = nil

    static func reduce(value: inout Anchor<CGRect>?, nextValue: () -> Anchor<CGRect>?) {
        value = value ?? nextValue()
    }
}

extension View {
    /// This is the button `sharesFromMarkedButton(item:items:)` points at.
    func marksShareButton() -> some View {
        anchorPreference(key: ShareButtonBoundsKey.self, value: .bounds) { $0 }
    }

    /// The system share list for `item`, from the marked button's place, or where it last stood.
    func sharesFromMarkedButton<Item: Identifiable>(
        item: Binding<Item?>,
        items: @escaping @MainActor (Item) -> [Any]
    ) -> some View {
        modifier(MarkedShare(item: item, items: items))
    }
}

private struct MarkedShare<Item: Identifiable>: ViewModifier {
    @Binding var item: Item?
    let items: @MainActor (Item) -> [Any]
    /// Where the button last stood.
    @State private var place: CGRect?

    func body(content: Content) -> some View {
        content.overlayPreferenceValue(ShareButtonBoundsKey.self) { bounds in
            GeometryReader { proxy in
                let now = bounds.map { proxy[$0] }
                let frame = now ?? place ?? CGRect(origin: .zero, size: proxy.size)
                Color.clear
                    .frame(width: frame.width, height: frame.height)
                    .systemShareSheet(item: $item, items: items)
                    .position(x: frame.midX, y: frame.midY)
                    .onChange(of: now, initial: true) { _, now in if let now { place = now } }
            }
            .allowsHitTesting(false)
        }
    }
}
