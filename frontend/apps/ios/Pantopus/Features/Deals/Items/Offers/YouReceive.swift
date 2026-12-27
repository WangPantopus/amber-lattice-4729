//
//  YouReceive.swift
//  Pantopus
//
//  "You receive $344.25 after the card fee", right under what a seller types (`docs/product/deal-agent/17-founder-review.md`, 1.5). The
//  server works it out for this seller, a moment after the last key; until it has answered, nothing stands there.
//

import SwiftUI

struct YouReceive: View {
    let cents: Int?
    let identifier: String
    @State private var said: (cents: Int, line: String)?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let said, said.cents == cents {
                Text(said.line)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier(identifier)
            }
        }
        .isSum(said?.line, id: identifier)
        .task(id: cents) {
            guard let cents, cents > 0, said?.cents != cents else { return }
            try? await Task.sleep(for: .milliseconds(500))
            guard !Task.isCancelled,
                  let answer: YouReceiveAnswer = try? await APIClient.shared.request(ListingItemEndpoints.youReceive(cents: [cents])),
                  !Task.isCancelled, let line = answer.sums.first?.line else { return }
            said = (cents, line)
        }
    }
}

extension ItemOfferView {
    /// "You receive $377.50 after the card fee": right under what the buyer pays, by the server's own sum.
    var receives: String? {
        guard let cents = money?.youReceiveCents, totalCents > 0 else { return nil }
        return "You receive \(DealMoney.text(cents: cents)) after the card fee"
    }
}

/// The thing itself: its photo, or a drawing of its kind where there is none. Never an empty box.
struct ItemPicture: View {
    let card: ItemCard?
    /// What is known without a card.
    var url: String?
    var size: CGFloat = 72
    /// Over the whole width of its card, as the first thing in it.
    var isWide = false

    var hasPhoto: Bool {
        address != nil
    }

    private static let drawings: [String: PantopusIcon] = [
        "sofa": .sofa, "desk": .lampDesk, "bed": .bedDouble, "crib": .bedDouble, "fridge": .refrigerator, "tv": .tv,
        "computer": .laptop, "phone": .smartphone, "stroller": .baby, "bike": .bike, "power_tool": .hammer, "other_tool": .hammer,
        "mower": .flower, "other_garden": .flower
    ]

    /// By its kind, else by its category.
    private static func drawing(of thing: ItemCard.Thing) -> PantopusIcon {
        if let drawing = thing.kind.flatMap({ drawings[$0] }) { return drawing }
        return thing.category == "furniture" ? .armchair : MarketplaceViewModel.placeholderIcon(category: thing.category, layer: nil)
    }

    private var address: URL? {
        (card?.photoUrl ?? url).flatMap { URL(string: $0) }
    }

    var body: some View {
        if let address {
            AsyncImage(url: address) { image in
                image.resizable().scaledToFill()
            } placeholder: {
                Theme.Color.appSurfaceSunken
            }
            .frame(maxWidth: isWide ? .infinity : size)
            .frame(width: isWide ? nil : size, height: isWide ? 180 : size)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .accessibilityHidden(true)
        } else if let thing = card?.thing {
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .fill(Theme.Color.primary50)
                .overlay {
                    Icon(Self.drawing(of: thing), size: size * 0.42, color: Theme.Color.primaryInk)
                }
                .frame(width: size, height: size)
                .accessibilityHidden(true)
        }
    }
}
