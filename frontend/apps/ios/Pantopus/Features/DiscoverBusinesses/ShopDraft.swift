//
//  ShopDraft.swift
//  Pantopus
//
//  "Find it nearby" on a plan's bring list: "Order, book & shop" with the thing's name waiting in its box. It is a
//  draft: nothing is looked for until the person searches or changes the words. Only the words come along, and only in
//  the app's own memory.
//

import SwiftUI

/// The words on their way from a tap to the page it opens: for that opening alone, in the same window and by the same
/// person, once. An opening that doesn't come within a few seconds leaves nothing behind.
@Observable
@MainActor
final class ShopDraft {
    static let shared = ShopDraft()

    struct Waiting: Equatable {
        let id = UUID()
        let words: String
        let person: String
        let window: ObjectIdentifier
        let until: Date
    }

    private static let wait: TimeInterval = 5
    private(set) var waiting: Waiting?

    private static var person: String? {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return nil
    }

    func leave(_ text: String, in tabs: RootTabModel) {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let person = Self.person, !words.isEmpty else {
            waiting = nil
            return
        }
        let left = Waiting(words: words, person: person, window: ObjectIdentifier(tabs), until: Date().addingTimeInterval(Self.wait))
        waiting = left
        Task {
            try? await Task.sleep(for: .seconds(Self.wait))
            if waiting?.id == left.id { waiting = nil }
        }
    }

    /// The words, once; none for another window (they aren't its), another person, or too late.
    func take(in tabs: RootTabModel?) -> String? {
        guard let left = waiting, let tabs, left.window == ObjectIdentifier(tabs) else { return nil }
        waiting = nil
        return left.person == Self.person && left.until > Date() ? left.words : nil
    }
}

/// "Order, book & shop" takes the words as it comes up: a new page, or the one that was open already.
struct TakesShopDraft: ViewModifier {
    let model: OrderBookShopModel
    let taken: @MainActor () -> Void

    @Environment(RootTabModel.self) private var tabs: RootTabModel?
    @State private var isShown = false

    func body(content: Content) -> some View {
        content
            .onAppear {
                isShown = true
                take()
            }
            .onDisappear { isShown = false }
            .onChange(of: ShopDraft.shared.waiting) { _, _ in if isShown { take() } }
    }

    private func take() {
        guard let words = ShopDraft.shared.take(in: tabs) else { return }
        model.hold(words)
        taken()
    }
}

extension OrderBookShopModel {
    /// These words stand in the box, unsearched; what an earlier search found goes.
    func hold(_ words: String) {
        draft = words
        query = words
        if !searched.isEmpty { Task { await search() } }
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
                ShopDraft.shared.leave(words, in: tabs)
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
