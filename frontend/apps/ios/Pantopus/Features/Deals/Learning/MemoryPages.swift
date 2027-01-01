//
//  MemoryPages.swift
//  Pantopus
//
//  The pages behind "What Pantopus remembers" for people with the deal agent's learning: what may be learned from, and one
//  preference. Over the list on a phone, beside it on a big screen.
//

import SwiftUI

public enum MemoryPage: Hashable, Sendable {
    case learning
    case preference(String)

    /// Beside the list a page is known by an id, as a fact is: this one is no fact's.
    static let learningId = "learning"

    /// The last part of `pantopus://settings/memory/…`.
    init?(link part: String) {
        if part == Self.learningId {
            self = .learning
        } else if UUID(uuidString: part) != nil {
            self = .preference(part.lowercased())
        } else {
            return nil
        }
    }

    var memoryId: String {
        switch self {
        case .learning: Self.learningId
        case let .preference(id): id
        }
    }
}

struct MemoryPageView: View {
    let page: MemoryPage
    let onBack: @MainActor () -> Void
    /// Something was changed or put aside here: a list beside it reads again. What was forgotten waits for "Done".
    var onChanged: () -> Void = {}
    /// Another one of these pages, in its place.
    let onOpen: (MemoryPage) -> Void

    var body: some View {
        switch page {
        case .learning: LearningScreen(onBack: onBack, onChanged: onChanged)
        case let .preference(id):
            PreferenceView(memoryId: id, onBack: onBack) { isForgotten in if !isForgotten { onChanged() } }
        }
    }
}

/// From a link. While learning is switched off the list stands there: what was remembered can be read and forgotten in it.
struct MemoryLinkScreen: View {
    let page: MemoryPage
    let onBack: @MainActor () -> Void
    let onOpen: (MemoryPage) -> Void

    var body: some View {
        if DealLearningFlags.shared.isOn {
            MemoryPageView(page: page, onBack: onBack, onOpen: onOpen)
        } else {
            AssistantMemoryView(onBack: onBack)
        }
    }
}

/// "What I can learn from", with a preference over it: Back from that leads here again.
struct LearningScreen: View {
    let onBack: @MainActor () -> Void
    var onChanged: () -> Void = {}
    @State private var opened: MemoryPage?

    var body: some View {
        LearningView(onBack: onBack, onChanged: onChanged) { opened = .preference($0) }
            .navigationDestination(item: $opened) { page in
                PreferenceView(memoryId: page.memoryId) { opened = nil }
                    .readableColumn()
                    .toolbar(.hidden, for: .navigationBar)
                    .pushedPage(page)
            }
            // Back from a preference that was kept, changed or forgotten.
            .onChange(of: opened) { before, after in if before != nil, after == nil { onChanged() } }
            .pushedPage(MemoryPage.learning)
    }
}

/// "See this preference" from a sheet: over it, so that what was typed stays. A search that uses it opens in here too.
struct PreferenceSheet: View {
    /// A search, by its id.
    private struct Opened: Hashable, Identifiable {
        let id: String
    }

    let memoryId: String
    let onChanged: () -> Void
    let onClose: @MainActor () -> Void
    @State private var deal: Opened?

    var body: some View {
        NavigationStack {
            PreferenceView(
                memoryId: memoryId,
                onBack: onClose,
                onChanged: { _ in onChanged() },
                onOpenDeal: { deal = Opened(id: $0) }
            )
            .readableColumn()
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(item: $deal) { one in
                DealPageView(id: one.id) { deal = nil }
                    .readableColumn()
                    .toolbar(.hidden, for: .navigationBar)
                    .pushedPage(one)
            }
            .pushedPage(memoryId)
        }
        // A few short cards: on an iPad the sheet is as tall as they need, not a whole page.
        .frame(idealHeight: 560)
        .presentationSizingPageFittedOnIPad()
    }
}
