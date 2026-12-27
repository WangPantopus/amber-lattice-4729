//
//  UnfinishedItem.swift
//  Pantopus
//
//  What a seller confirmed on a listing they are still writing, and what only they may read of it: kept on this device alone.
//

import Foundation

/// What a seller confirmed on a listing they are still writing, with the hours somebody is at home. Beside the form, which waits with
/// its window, for the same reason as the instructions above.
@MainActor
enum UnfinishedItem {
    private struct Kept: Codable {
        let owner: String
        let savedAt: Date
        let draft: ListingItemDraft
    }

    private static let file = PhoneOnlyFile(name: "unfinished-items")
    /// By the form they belong to; read once.
    private static var all: [String: Kept] = file.read().flatMap { try? JSONDecoder().decode([String: Kept].self, from: $0) } ?? [:]

    static func draft(for form: String) -> ListingItemDraft? {
        guard let kept = all[form], kept.owner == ScreenStore.accountKey, !SavedDrafts.isOver(kept.savedAt) else { return nil }
        return kept.draft
    }

    static func keep(_ draft: ListingItemDraft?, for form: String) {
        let wanted = draft.flatMap { $0.isEmpty ? nil : $0 }
        guard all[form]?.draft != wanted else { return }
        all[form] = wanted.map { Kept(owner: ScreenStore.accountKey, savedAt: Date(), draft: $0) }
        save()
    }

    static func keepOnly(_ stays: (String) -> Bool) {
        let kept = all.filter { stays($0.value.owner) && !SavedDrafts.isOver($0.value.savedAt) }
        guard kept.count < all.count else { return }
        all = kept
        save()
    }

    private static func save() {
        file.write(all.isEmpty ? nil : try? JSONEncoder().encode(all))
    }
}
