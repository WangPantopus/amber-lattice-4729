//
//  BusinessMapItemRows.swift
//  Pantopus
//
//  What people sell, on the business map (Wave D): the items of "Items nearby", each with its price, who sells it and
//  how to get it; and, under a business a search found, the few items that made it match. Nothing here is paid for.
//

import SwiftUI

/// How a person gets an item, in a word.
enum BusinessItemWay {
    case order, soldOut, book, quote, see

    init(_ item: MatchedCatalogItemDTO, canAskQuote: Bool = false) {
        if item.isOrderable {
            self = item.inStock ? .order : .soldOut
        } else if item.bookable {
            self = .book
        } else {
            self = canAskQuote ? .quote : .see
        }
    }

    var words: String? {
        switch self {
        case .order: "Order"
        case .soldOut: "Sold out"
        case .book: "Book"
        case .quote: "Ask for a quote"
        case .see: nil
        }
    }
}

/// "Sourdough loaf · $9.00 · Order", under a business that matched by what it sells.
struct BusinessMatchedItems: View {
    let items: [MatchedCatalogItemDTO]

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            ForEach(items.prefix(3)) { item in
                let way = BusinessItemWay(item)
                (Text(item.name).fontWeight(.semibold).foregroundStyle(Theme.Color.appText)
                    + Text([item.priceText].compactMap { $0 }.map { " \u{00B7} \($0)" }.joined())
                    .foregroundStyle(Theme.Color.appText)
                    + Text(way.words.map { " \u{00B7} \($0)" } ?? "")
                    .fontWeight(.semibold)
                    .foregroundStyle(way == .soldOut ? Theme.Color.appTextSecondary : Theme.Color.business))
                    .pulseFont(sized: 13)
                    .lineLimit(WideLayout.isBigScreen ? 2 : 1)
            }
        }
        .accessibilityIdentifier("businessMap.row.items")
    }
}

/// One item of "Items nearby".
struct BusinessItemRow: View {
    let item: BusinessItemSearchResponse.Item
    let action: () -> Void

    private var way: BusinessItemWay {
        BusinessItemWay(item.match, canAskQuote: item.canAskQuote)
    }

    private var seller: String {
        let business = item.business
        let rating = business.averageRating.flatMap { business.reviewCount > 0 ? String(format: "%.1f\u{2605}", $0) : nil }
        let distance = business.distanceMiles.map { String(format: "%.1f mi", max($0, 0.1)) }
        return [business.name, business.verified ? "Verified" : nil, rating, distance, business.openNow == true ? "Open now" : nil]
            .compactMap { $0 }
            .joined(separator: " \u{00B7} ")
    }

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                StorefrontItemPicture(url: item.imageURL.flatMap(URL.init(string:)), size: 52)
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.match.name)
                        .pulseFont(sized: 15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(2)
                    Text(seller)
                        .pulseFont(sized: 13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(2)
                    HStack(spacing: Spacing.s2) {
                        if let price = item.match.priceText {
                            Text(price)
                                .pulseFont(sized: 14, weight: .bold)
                                .foregroundStyle(Theme.Color.appText)
                        }
                        if let words = way.words {
                            Text(words)
                                .pulseFont(sized: 12, weight: .semibold)
                                .foregroundStyle(way == .soldOut ? Theme.Color.appTextSecondary : Theme.Color.business)
                                .padding(.horizontal, Spacing.s2)
                                .padding(.vertical, 2)
                                .background(
                                    Capsule().fill(way == .soldOut ? Theme.Color.appSurfaceSunken : Theme.Color.businessBg)
                                )
                        }
                    }
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: Spacing.s0)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, 10)
            .contentShape(Rectangle())
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("businessMap.item")
    }
}
