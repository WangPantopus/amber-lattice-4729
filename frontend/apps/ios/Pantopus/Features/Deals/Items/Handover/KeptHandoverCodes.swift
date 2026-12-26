//
//  KeptHandoverCodes.swift
//  Pantopus
//
//  A buyer's code for a door without a connection (`docs/product/deal-agent/09-commitment-contract.md`, section 5.1). It pays the
//  seller, so it lies in this phone's keychain and nowhere else, under the account it belongs to, and goes with the hold, with a
//  sign-out, and after the week an item is kept at most.
//

import Foundation

@MainActor
enum KeptHandoverCodes {
    private struct Kept: Codable {
        let owner: String
        let listingId: String
        let offerId: String
        let savedAt: Date
        let code: HandoverCode
    }

    private static let store = KeychainStore(service: "app.pantopus.ios.handover")
    private static let name = "codes"
    private static let week: TimeInterval = 9 * 24 * 60 * 60

    private static var all: [Kept] {
        let kept = store.getData(name).flatMap { try? JSONDecoder().decode([Kept].self, from: $0) } ?? []
        return kept.filter { Date().timeIntervalSince($0.savedAt) < week }
    }

    /// `offerId` nil: whichever there is for this item.
    static func code(listingId: String, offerId: String?) -> HandoverCode? {
        all.last { $0.owner == ScreenStore.accountKey && $0.listingId == listingId && (offerId == nil || $0.offerId == offerId) }?.code
    }

    /// Of which offer there is one for this item.
    static func offer(listingId: String) -> String? {
        all.last { $0.owner == ScreenStore.accountKey && $0.listingId == listingId }?.offerId
    }

    static func keep(_ code: HandoverCode, listingId: String, offerId: String) {
        let others = all.filter { $0.offerId != offerId }
        write(others + [Kept(owner: ScreenStore.accountKey, listingId: listingId, offerId: offerId, savedAt: Date(), code: code)])
    }

    static func forget(listingId: String, offerId: String?) {
        let kept = all
        let left = kept.filter { $0.listingId != listingId || offerId != nil && $0.offerId != offerId }
        if left.count < kept.count { write(left) }
    }

    /// Whoever signs out, or isn't the next one to sign in, takes theirs along.
    static func keepOnly(_ stays: (String) -> Bool) {
        let kept = all
        let left = kept.filter { stays($0.owner) }
        if left.count < kept.count { write(left) }
    }

    private static func write(_ kept: [Kept]) {
        if !kept.isEmpty, let data = try? JSONEncoder().encode(kept) {
            try? store.setData(data, for: name)
        } else {
            try? store.delete(name)
        }
    }
}
