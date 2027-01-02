//
//  TradeOfferModel.swift
//  Pantopus
//
//  Offering a trade for an item: what of mine is on sale, what I picked, any money and a note.
//

import Foundation
import Observation

@Observable
@MainActor
final class TradeOfferModel {
    let target: ListingDTO
    /// Nil while they are read.
    private(set) var mine: [ListingDTO]?
    private(set) var isUnread = false
    private(set) var picked: Set<String> = []
    var money = ""
    var note = ""
    var search = ""
    private(set) var refusal: String?
    private(set) var isSending = false

    @ObservationIgnored private let api: APIClient

    init(target: ListingDTO, api: APIClient = .shared) {
        self.target = target
        self.api = api
    }

    var isTouched: Bool {
        !picked.isEmpty || !money.isEmpty || !note.isEmpty
    }

    var first: String {
        TradeWords.known(target.creator)?.split(separator: " ").first.map(String.init) ?? "the seller"
    }

    /// The first word of a sentence.
    var firstCapital: String {
        first == "the seller" ? "The seller" : first
    }

    var title: String {
        target.title ?? "this item"
    }

    var chosen: [ListingDTO] {
        (mine ?? []).filter { picked.contains($0.id) }
    }

    /// Those with the typed words in their names.
    var shown: [ListingDTO] {
        let words = search.trimmingCharacters(in: .whitespaces)
        guard !words.isEmpty else { return mine ?? [] }
        return (mine ?? []).filter { ($0.title ?? "").localizedCaseInsensitiveContains(words) }
    }

    var cash: Double? {
        // A trade accepts a decimal point or comma, never a grouping separator or a partial number.
        let amount = money.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")
        guard amount.range(of: #"^[0-9]{0,8}(\.[0-9]{0,2})?$"#, options: .regularExpression) != nil else { return nil }
        return Double(amount)
    }

    /// Nothing, or an amount that can be read; 0 is no money.
    var isMoneyRight: Bool {
        money.trimmingCharacters(in: .whitespaces).isEmpty || cash != nil
    }

    var canSend: Bool {
        !picked.isEmpty && isMoneyRight && !isSending
    }

    /// "You give the oak step stool and $20. You get the walnut floor lamp."
    var summary: String {
        guard !chosen.isEmpty else { return "Pick at least one thing." }
        guard isMoneyRight else { return "Write the money in dollars, like 20 or 12.50." }
        let given = chosen.map { $0.title ?? "an item" } + ((cash ?? 0) > 0 ? [TradeWords.cash(cash ?? 0)] : [])
        return "You give \(TradeWords.listed(given)). You get \(title)."
    }

    func toggle(_ id: String) {
        if picked.remove(id) == nil { picked.insert(id) }
        refusal = nil
    }

    func read() async {
        isUnread = false
        do {
            let response: MyListingsResponse = try await api.request(
                ListingsEndpoints.myListings(status: "active", limit: 100)
            )
            mine = response.listings.filter { $0.id != target.id && $0.isWanted != true }
        } catch {
            isUnread = true
        }
    }

    /// True once it is offered.
    func send() async -> Bool {
        guard canSend else { return false }
        isSending = true
        defer { isSending = false }
        refusal = nil
        let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
        refusal = await TradeRequests.propose(
            listingId: target.id,
            body: ProposeTradeBody(
                offeredListingIds: chosen.map(\.id),
                message: words.isEmpty ? nil : words,
                cashSupplement: (cash ?? 0) > 0 ? cash : nil
            ),
            api: api
        )
        return refusal == nil
    }
}
