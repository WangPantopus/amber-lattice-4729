//
//  StorefrontElsewhere.swift
//  Pantopus
//
//  One other shop that has something like a thing that can't be ordered here now, below what happened to it, never in its
//  place (web: components/storefront/Elsewhere.tsx). The person chooses. There it is a bag of its own, at that shop's
//  prices; nothing goes along. It draws nothing until there is one, so the sheet never waits for it.
//

import SwiftUI

@MainActor
struct StorefrontElsewhere: View {
    let item: StorefrontItem
    let shop: StorefrontShop
    /// To the other shop's page at that thing (`/b/:username?item=…&order=1&source=elsewhere`).
    let onOpen: (String) -> Void
    @State private var found: BusinessItemSearchResponse.Item?

    var body: some View {
        // A stack even while there is nothing, so that it reads once it is on the page.
        VStack(alignment: .leading, spacing: Spacing.s0) {
            if let found, let path = Self.path(found) {
                card(found, path)
                    .padding(.top, Spacing.s5)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .task(id: item.id) { await read() }
    }

    private func card(_ found: BusinessItemSearchResponse.Item, _ path: String) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Another shop has something like it")
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Button { onOpen(path) } label: {
                HStack(spacing: Spacing.s3) {
                    words(found)
                    Spacer(minLength: Spacing.s0)
                    Icon(.chevronRight, size: 18, color: Theme.Color.appTextSecondary)
                }
                .padding(Spacing.s3)
                .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
                .contentShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            }
            .buttonStyle(.plain)
            .pointerHighlight(cornerRadius: Radii.lg)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("storefront.item.elsewhere")
            Text("It’s another shop, with its own prices and a bag of its own.")
                .scaledFont(12)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func words(_ found: BusinessItemSearchResponse.Item) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text([found.match.name, found.match.priceText].compactMap(\.self).joined(separator: " · "))
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
            Text([found.business.name, found.business.town].compactMap(\.self).joined(separator: ", "))
                .scaledFont(12)
                .foregroundStyle(Theme.Color.appTextSecondary)
            if let miles = found.business.distanceMiles {
                Text("\(miles < 0.1 ? "Under 0.1" : String(format: "%g", miles)) mi from \(shop.name)")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            if let ready = found.readyText {
                Text(ready)
                    .scaledFont(12, weight: .medium)
                    .foregroundStyle(Theme.Color.appText)
            }
            if let orderBy = found.orderByText {
                Text(orderBy)
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
    }

    /// Nil for a shop with no address of its own to open.
    private static func path(_ found: BusinessItemSearchResponse.Item) -> String? {
        guard let username = found.business.username,
              let name = username.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) else { return nil }
        return "/b/\(name)?item=\(found.match.id)&order=1&source=\(StorefrontWayIn.elsewhere)"
    }

    private func read() async {
        // From the place this order would be picked up at, else the first that sells it.
        let place = StorefrontBags.shared.bag(shop.businessId)?.locationId
            ?? shop.storefront.places.first { item.soldAt?.contains($0.id) ?? true }?.id
        let answer: ItemElsewhereResponse? = try? await StorefrontAPI.send(
            StorefrontEndpoints.itemElsewhere(businessId: shop.businessId, itemId: item.id, locationId: place), api: .shared
        )
        found = answer?.item
    }
}
