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
        /// The terms and the total it counts for.
        var terms: String?
    }

    private static let store = KeychainStore(service: "app.pantopus.ios.handover")
    private static let name = "codes"
    private static let week: TimeInterval = 9 * 24 * 60 * 60

    private static var all: [Kept] {
        lying.filter { Date().timeIntervalSince($0.savedAt) < week }
    }

    /// All that lies in the keychain, what has run out too.
    private static var lying: [Kept] {
        store.getData(name).flatMap { try? JSONDecoder().decode([Kept].self, from: $0) } ?? []
    }

    /// `offerId` nil: whichever there is for this item.
    static func code(listingId: String, offerId: String?) -> HandoverCode? {
        all.last { $0.owner == ScreenStore.accountKey && $0.listingId == listingId && (offerId == nil || $0.offerId == offerId) }?.code
    }

    /// Of which offer there is one for this item.
    static func offer(listingId: String) -> String? {
        all.last { $0.owner == ScreenStore.accountKey && $0.listingId == listingId }?.offerId
    }

    static func keep(_ code: HandoverCode, for terms: String, listingId: String, offerId: String) {
        let others = all.filter { $0.offerId != offerId }
        let kept = Kept(
            owner: ScreenStore.accountKey, listingId: listingId, offerId: offerId, savedAt: Date(), code: code, terms: terms
        )
        write(others + [kept])
    }

    /// The one that is here counts for something else than `terms`.
    static func isForOther(terms: String, offerId: String?) -> Bool {
        let kept = all.last { $0.owner == ScreenStore.accountKey && $0.offerId == offerId }
        return kept?.terms.map { $0 != terms } ?? false
    }

    /// A buyer's offer has a code to get, for this hold, this total and these terms.
    static func wanted(_ offer: ListingOfferDTO) -> (key: String, body: HandoverTotalBody)? {
        guard offer.reservation?.now?.code?.fetch == true, let confirm = offer.checkout?.confirm else { return nil }
        let body = HandoverTotalBody(totalCents: confirm.totalCents, termsKey: confirm.termsKey)
        return ("\(confirm.termsKey)|\(confirm.totalCents)", body)
    }

    /// Onto this phone while there is a connection, also for somebody who first opens the handover at the door.
    static func bring(_ offer: ListingOfferDTO, listingId: String, api: APIClient) async {
        guard let wanted = wanted(offer), !all.contains(where: {
            $0.owner == ScreenStore.accountKey && $0.offerId == offer.id && $0.terms == wanted.key
        }) else { return }
        let owner = ScreenStore.accountKey
        let endpoint = ListingOffersEndpoints.handoverCode(listingId: listingId, offerId: offer.id, body: wanted.body)
        guard let fresh: HandoverCode = try? await api.request(endpoint), owner == ScreenStore.accountKey else { return }
        keep(fresh, for: wanted.key, listingId: listingId, offerId: offer.id)
    }

    static func forget(listingId: String, offerId: String?) {
        let kept = all
        let left = kept.filter { $0.listingId != listingId || offerId != nil && $0.offerId != offerId }
        if left.count < kept.count { write(left) }
    }

    /// Whoever signs out, or isn't the next one to sign in, takes theirs along.
    static func keepOnly(_ stays: (String) -> Bool) {
        let left = all.filter { stays($0.owner) }
        // One that has run out goes as well: it would stay in the keychain for good otherwise.
        if left.count < lying.count { write(left) }
    }

    private static func write(_ kept: [Kept]) {
        if !kept.isEmpty, let data = try? JSONEncoder().encode(kept) {
            try? store.setData(data, for: name)
        } else {
            try? store.delete(name)
        }
    }
}
