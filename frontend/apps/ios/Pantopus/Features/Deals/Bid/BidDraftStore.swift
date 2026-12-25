//
//  BidDraftStore.swift
//  Pantopus
//
//  A bid someone hasn't sent yet, kept on this phone for the person who wrote it ("Save draft", the design's 09B). It says
//  nothing to anyone, and `SavedDrafts` says when it goes. Travel numbers aren't part of it: those are the helper's own and
//  are never kept with a bid.
//

import Foundation

struct BidDraft: Codable, Equatable {
    var total: String
    var startsAt: String?
    var endsAt: String?
    var answers: [String: GigScopeAnswer]
    var extras: [String: BidExtraDraft]
    var note: String
    /// The bid it changes, as it was then; nil for a first one.
    var bidUpdatedAt: String?
}

struct BidExtraDraft: Codable, Equatable {
    var quantity: Int
    /// Dollars, as typed.
    var amount: String
}

@MainActor
enum BidDraftStore {
    private static let key = "pantopus.bidDrafts.v1"
    /// The oldest go first.
    private static let most = 20

    private struct Kept: Codable {
        let owner: String
        let gigId: String
        let savedAt: Date
        let draft: BidDraft
    }

    static func draft(for gigId: String) -> BidDraft? {
        let owner = ScreenStore.accountKey
        return all.last { $0.owner == owner && $0.gigId == gigId && !SavedDrafts.isOver($0.savedAt) }?.draft
    }

    static func keep(_ draft: BidDraft, for gigId: String) {
        let owner = ScreenStore.accountKey
        var kept = all.filter { $0.owner != owner || $0.gigId != gigId }
        kept.append(Kept(owner: owner, gigId: gigId, savedAt: Date(), draft: draft))
        save(Array(kept.suffix(most)))
    }

    static func remove(for gigId: String) {
        let owner = ScreenStore.accountKey
        save(all.filter { $0.owner != owner || $0.gigId != gigId })
    }

    /// Drops the drafts of accounts that don't stay, and those older than a month.
    static func keepOnly(_ stays: (String) -> Bool) {
        guard UserDefaults.standard.data(forKey: key) != nil else { return }
        save(all.filter { stays($0.owner) && !SavedDrafts.isOver($0.savedAt) })
    }

    private static var all: [Kept] {
        UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode([Kept].self, from: $0) } ?? []
    }

    private static func save(_ kept: [Kept]) {
        if kept.isEmpty {
            UserDefaults.standard.removeObject(forKey: key)
        } else if let data = try? JSONEncoder().encode(kept) {
            UserDefaults.standard.set(data, forKey: key)
        }
    }
}
