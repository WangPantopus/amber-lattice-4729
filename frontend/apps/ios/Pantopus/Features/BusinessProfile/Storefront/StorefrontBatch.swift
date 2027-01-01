//
//  StorefrontBatch.swift
//  Pantopus
//
//  An item offered as one batch: when it is picked up and until when it can be ordered, on its row and in its sheet; and what
//  its sheet says once it can't be had any more.
//

import SwiftUI

/// "Pickup Sat, Jan 2, 9:00 AM – 12:00 PM" and "Order until Fri, Jan 1, 12:00 PM", as the server says them.
@MainActor
struct StorefrontBatchWords: View {
    let batch: ItemBatchDTO
    var size: CGFloat = 12

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(batch.pickupWords)
                .scaledFont(size, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
            Text(batch.orderWords)
                .scaledFont(size)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
    }
}

extension StorefrontItem {
    /// What happened to it, in its sheet: "Orders closed Fri, Jan 1, 12:00 PM".
    func goneWords(shop: String) -> String {
        guard let batch else { return "Sold out right now" }
        return switch whyNot {
        case .closed: batch.closedWords
        case .off: "\(shop) isn't offering this right now"
        case .soldOut, nil: "Sold out"
        }
    }

    /// "It was for pickup Sat, Jan 2, 9:00 AM – 12:00 PM.": for a batch that can't be had any more.
    var wasForWords: String? {
        guard let batch, let whyNot, whyNot != .off else { return nil }
        return "It was for \(batch.pickupWords.replacingOccurrences(of: "Pickup", with: "pickup", options: .anchored))."
    }

    /// Beside it: the link is worth keeping.
    func laterWords(shop: String) -> String {
        "Keep the link: when \(shop) \(batch == nil ? "has" : "offers") it again, it opens here."
    }
}

extension StorefrontShop {
    /// Something else of theirs can be ordered.
    func sellsOther(than itemId: String) -> Bool {
        storefront.items.contains { $0.id != itemId && $0.canOrder && $0.whyNot == nil }
    }
}

extension ItemBatchDTO {
    /// Waits for the last moment to order: true once it has passed, false when nobody waits any more or it was over before.
    func closes() async -> Bool {
        guard state() == .open, let end = StorefrontTime.date(orderUntil) else { return false }
        try? await Task.sleep(for: .seconds(max(0, end.timeIntervalSinceNow) + 0.5))
        return !Task.isCancelled
    }
}
