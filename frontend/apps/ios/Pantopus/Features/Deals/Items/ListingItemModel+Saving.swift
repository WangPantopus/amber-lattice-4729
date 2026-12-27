//
//  ListingItemModel+Saving.swift
//  Pantopus
//
//  Saves what changed on a listing that is up, over the version it was changed on: two devices can't undo each other
//  (`docs/product/deal-agent/07-items-contract.md`, section 3.2). And the seller's answers in a few words.
//

import Foundation

extension ListingItemModel {
    enum Saved: Equatable {
        case saved
        case refused(String)
    }

    /// True once the server said so. Changed elsewhere meanwhile, it shows what stands there now.
    func save(listingId: String, category: String) async -> Saved {
        guard let changes else { return .saved }
        guard NetworkMonitor.shared.isOnline else { return .refused(DealWords.offline) }
        do {
            let block: ListingItemBlock = try await api.request(ListingItemEndpoints.save(listingId: listingId, body: changes))
            open(block, category: category)
            return .saved
        } catch {
            if DealWords.code(of: error) == "LISTING_CHANGED" { return await reread(listingId: listingId, category: category) }
            // The answer got lost: what stands there now decides.
            if DealWords.refused(error) == nil, let block = try? await now(listingId: listingId), holds(block) {
                open(block, category: category)
                return .saved
            }
            return .refused(DealWords.words(for: error))
        }
    }

    private func reread(listingId: String, category: String) async -> Saved {
        guard let block = try? await now(listingId: listingId) else { return .refused(DealWords.unread) }
        open(block, category: category)
        return .refused("The facts or hours were changed somewhere else. They show as they are now: make your change again.")
    }

    private func now(listingId: String) async throws -> ListingItemBlock {
        try await api.request(ListingItemEndpoints.item(listingId: listingId))
    }

    /// The listing says what the form says.
    private func holds(_ block: ListingItemBlock) -> Bool {
        let there = Dictionary(block.facts.compactMap { fact in fact.value.map { (fact.key, $0) } }) { first, _ in first }
        return there == answers && block.handoff?.editable == handoff
    }

    // MARK: In words

    /// "The legs come off · 3 seats · 84 × 36 × 33 in".
    var factsText: String {
        facts.compactMap { fact -> String? in
            switch answers[fact.key] {
            case let .choice(value)?: fact.choices?.first { $0.value == value }?.label
            case let .count(number)?: "\(number) \(fact.unit ?? "")".trimmingCharacters(in: .whitespaces)
            case let .size(size)?: [size.wide, size.deep, size.tall].map(Self.typed).joined(separator: " \u{00D7} ") + " in"
            case nil: nil
            }
        }
        .joined(separator: " \u{00B7} ")
    }

    /// "Mon–Fri · 4–6 PM; delivery within 10 miles, $15".
    var handoffText: String {
        var said: [String] = []
        if draft.picksUp { said.append("Pickup \u{00B7} " + draft.pickup.map { FindWorkModel.text($0.window) }.joined(separator: "; ")) }
        if draft.delivers {
            let price = isFree ? nil : DealMoney.cents(typed: draft.price).map(DealMoney.text(cents:))
            let hours = draft.delivery.map { FindWorkModel.text($0.window) }.joined(separator: "; ")
            said.append("Delivery within \(draft.miles) mile\(draft.miles == 1 ? "" : "s") \u{00B7} \(price ?? "Free") \u{00B7} \(hours)")
        }
        return said.isEmpty ? "Not said" : said.joined(separator: "\n")
    }
}
