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
    /// Another one of these pages, in its place.
    let onOpen: (MemoryPage) -> Void

    var body: some View {
        switch page {
        case .learning: LearningScreen(onBack: onBack)
        case let .preference(id): PreferenceView(memoryId: id, onBack: onBack)
        }
    }
}

/// "What I can learn from", with a preference over it: Back from that leads here again.
struct LearningScreen: View {
    let onBack: @MainActor () -> Void
    @State private var opened: MemoryPage?

    var body: some View {
        LearningView(onBack: onBack) { opened = .preference($0) }
            .navigationDestination(item: $opened) { page in
                PreferenceView(memoryId: page.memoryId) { opened = nil }
                    .readableColumn()
                    .toolbar(.hidden, for: .navigationBar)
                    .pushedPage(page)
            }
            .pushedPage(MemoryPage.learning)
    }
}

/// "See this preference" from a sheet: over it, so that what was typed stays.
struct PreferenceSheet: View {
    let memoryId: String
    let onChanged: () -> Void
    let onClose: @MainActor () -> Void

    var body: some View {
        NavigationStack {
            PreferenceView(memoryId: memoryId, onBack: onClose, onChanged: onChanged)
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
        }
        .presentationSizingPageOnIPad()
    }
}
