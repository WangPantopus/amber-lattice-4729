//
//  ShopDraft.swift
//  Pantopus
//
//  "Find it nearby" on a plan's bring list: "Order, book & shop" with the thing's name waiting in its box. It is a
//  draft: nothing is looked for until the person searches or changes the words. Only the words come along, and only in
//  the app's own memory.
//

import SwiftUI

@MainActor
enum ShopDraft {
    private static var words: String?

    static func leave(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        words = trimmed.isEmpty ? nil : trimmed
    }

    /// The draft, once.
    static func take() -> String? {
        defer { words = nil }
        return words
    }
}

extension OrderBookShopModel {
    /// The page opens with these words in its box, unsearched.
    func hold(_ words: String) {
        draft = words
        query = words
    }

    /// The keyboard's Search key: a draft is looked for too.
    func submit() async {
        draft = nil
        await search()
    }
}

/// "Find it nearby" under a thing's name. Nothing where that page isn't there to open.
struct FindNearbyLink: View {
    let words: String

    @Environment(RootTabModel.self) private var tabs: RootTabModel?

    var body: some View {
        if let tabs, LaunchFeatures.businessDirectory {
            Button {
                ShopDraft.leave(words)
                tabs.openOrderBookShop()
            } label: {
                Text("Find it nearby")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Find \(words) nearby")
            .accessibilityIdentifier("planBringFindNearby")
        }
    }
}
