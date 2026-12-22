//
//  OrderBookShopView+Rows.swift
//  Pantopus
//
//  Result rows (items, Pantopus businesses, and nearby catalog listings) for `OrderBookShopView`.
//

import SwiftUI

extension OrderBookShopView {
    struct Pill {
        let label: String
        let background: Color
        let foreground: Color
    }

    func pill(_ item: BusinessItemSearchResponse.Item) -> Pill {
        if item.match.isOrderable {
            return item.match.inStock
                ? Pill(label: "Order", background: Theme.Color.successBg, foreground: Theme.Color.success)
                : Pill(label: "Sold out", background: Theme.Color.errorBg, foreground: Theme.Color.error)
        }
        if item.match.bookable { return Pill(label: "Book", background: Theme.Color.businessBg, foreground: Theme.Color.business) }
        if item.canAskQuote {
            return Pill(label: "Ask quote", background: Theme.Color.warningBg, foreground: Theme.Color.warningStrong)
        }
        return Pill(label: "View", background: Theme.Color.appSurfaceSunken, foreground: Theme.Color.appTextSecondary)
    }

    /// The results as they lie in a page this wide: ↑ ↓ ← → go through them (`listKeys`).
    func resultLines(width: CGFloat) -> [[String]] {
        guard !model.failed else { return [] }
        let columns = WideLayout.gridColumnCount(width: width - 2 * Spacing.s4, phone: 1, minimum: 280, spacing: Spacing.s3)
        return [model.shownItems.map(\.id), model.shownBusinesses.map(\.id), model.shownListings.map(\.id)]
            .flatMap { $0.inLines(of: columns) }
    }

    /// What a tap on it does.
    func openResult(_ id: String) {
        if let item = model.shownItems.first(where: { $0.id == id }) {
            open(item)
        } else if model.shownBusinesses.contains(where: { $0.id == id }) {
            actions.openBusiness(id)
        } else {
            actions.openMap?()
        }
    }

    private func open(_ item: BusinessItemSearchResponse.Item) {
        StorefrontOpening.want(.item(item.id), businessId: item.business.id)
        actions.openBusiness(item.business.id)
    }

    func itemRow(_ item: BusinessItemSearchResponse.Item) -> some View {
        Button { open(item) } label: {
            row(
                title: item.match.name,
                subtitle: [item.business.name, item.match.priceText, item.business.distanceMiles.map { String(format: "%.1f mi", $0) }]
                    .compactMap { $0 }.joined(separator: " \u{00B7} "),
                pill: pill(item)
            )
            .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("orderBookShop.item")
    }

    func businessRow(_ business: BusinessDiscoverySearchResponse.Item) -> some View {
        let open = business.isOpenNow == true ? "Open now" : nil
        let label = model.intent?.businessPill ?? "View"
        return Button { actions.openBusiness(business.businessUserId) } label: {
            row(
                title: business.name,
                subtitle: [String(format: "%.1f mi", business.distanceMiles), open, business.categories.first]
                    .compactMap { $0 }.joined(separator: " \u{00B7} "),
                pill: Pill(label: label, background: Theme.Color.primary50, foreground: Theme.Color.primaryInk)
            )
            .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("orderBookShop.business")
    }

    func listingRow(_ listing: BusinessMapSearchListing) -> some View {
        let dist = listing.distanceM.map { BusinessMapWords.distance(meters: $0) }
        let whereText = listing.servesArea ? (listing.city.map { "Serves \($0)" } ?? "Serves this area") : (dist ?? listing.city)
        let open = listing.openNow == true ? "Open now" : nil
        return Button { actions.openMap?() } label: {
            row(
                title: listing.name,
                subtitle: [listing.category, whereText, open].compactMap { $0 }.joined(separator: " \u{00B7} "),
                pill: Pill(label: "On map", background: Theme.Color.appSurfaceSunken, foreground: Theme.Color.appTextSecondary)
            )
            .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("orderBookShop.listing")
    }

    func row(title: String, subtitle: String, pill: Pill) -> some View {
        HStack(spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                if !subtitle.isEmpty {
                    Text(subtitle)
                        .scaledFont(12.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(2)
                }
            }
            Spacer(minLength: Spacing.s2)
            Text(pill.label)
                .scaledFont(12.5, weight: .bold)
                .foregroundStyle(pill.foreground)
                .padding(.horizontal, 10)
                .frame(minHeight: 28)
                .background(pill.background, in: Capsule())
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}
