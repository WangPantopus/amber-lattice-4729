//
//  ChatRichCardViews.swift
//  Pantopus
//
//  Rich message cards for location, gig offer, and listing offer —
//  mirrors `frontend/apps/web/src/components/chat/ChatRichCard.tsx`.
//

import SwiftUI

struct ChatLocationCardView: View {
    let card: ChatLocationCard
    let isOutgoing: Bool
    let onOpen: () -> Void

    var body: some View {
        Button(action: onOpen) {
            VStack(alignment: .leading, spacing: 0) {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    HStack(spacing: Spacing.s2) {
                        Text("📍")
                            .font(.system(size: 18))
                        Text("Location")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(isOutgoing ? Theme.Color.appTextInverse : Theme.Color.appText)
                    }
                    Text(card.address)
                        .pantopusTextStyle(.small)
                        .foregroundStyle(isOutgoing ? Theme.Color.appTextInverse.opacity(0.85) : Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.leading)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                Divider()
                    .overlay(isOutgoing ? Theme.Color.primary500.opacity(0.5) : Theme.Color.appBorder)
                HStack(spacing: 6) {
                    Text("🧭")
                        .pantopusTextStyle(.caption)
                    Text("Open in Maps")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(isOutgoing ? Theme.Color.appTextInverse : Theme.Color.primaryInk)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
            }
            .frame(maxWidth: 260, alignment: .leading)
            .background(isOutgoing ? Theme.Color.primarySolid : Theme.Color.appSurface)
            .clipShape(richCardShape)
            .overlay(
                richCardShape.stroke(isOutgoing ? Theme.Color.primary500 : Theme.Color.appBorder, lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
        .pointerCardHover(cornerRadius: Radii.xl)
        .accessibilityLabel("Location: \(card.address)")
    }

    private var richCardShape: UnevenRoundedRectangle {
        UnevenRoundedRectangle(
            topLeadingRadius: Radii.xl,
            bottomLeadingRadius: isOutgoing ? Radii.xl : 4,
            bottomTrailingRadius: isOutgoing ? 4 : Radii.xl,
            topTrailingRadius: Radii.xl
        )
    }
}

struct ChatGigOfferCardView: View {
    let card: ChatGigOfferCard
    let isOutgoing: Bool
    let onOpen: () -> Void

    var body: some View {
        Button(action: onOpen) {
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .top, spacing: Spacing.s2) {
                    Text("💼")
                        .font(.system(size: 18))
                    VStack(alignment: .leading, spacing: 4) {
                        Text(card.title)
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(isOutgoing ? Theme.Color.appTextInverse : Theme.Color.appText)
                            .lineLimit(2)
                            .multilineTextAlignment(.leading)
                        HStack(spacing: Spacing.s2) {
                            if let category = card.category, !category.isEmpty {
                                Text(category)
                                    .font(.system(size: 11))
                                    .foregroundStyle(isOutgoing ? Theme.Color.appTextInverse.opacity(0.75) : Theme.Color.appTextSecondary)
                            }
                            if let status = card.status, !status.isEmpty {
                                Text(status.replacingOccurrences(of: "_", with: " ").capitalized)
                                    .font(.system(size: 11))
                                    .foregroundStyle(isOutgoing ? Theme.Color.appTextInverse.opacity(0.75) : Theme.Color.appTextSecondary)
                            }
                        }
                    }
                    if let priceLabel = card.priceLabel {
                        Text(priceLabel)
                            .font(.system(size: 14, weight: .bold))
                            .foregroundStyle(isOutgoing ? Theme.Color.appTextInverse : Theme.Color.appText)
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                Divider()
                    .overlay(isOutgoing ? Theme.Color.primary500.opacity(0.5) : Theme.Color.appBorder)
                HStack(spacing: 6) {
                    Text("🔗")
                        .pantopusTextStyle(.caption)
                    Text("View Task")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(isOutgoing ? Theme.Color.appTextInverse : Theme.Color.primaryInk)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
            }
            .frame(maxWidth: 260, alignment: .leading)
            .background(isOutgoing ? Theme.Color.primarySolid : Theme.Color.appSurface)
            .clipShape(richCardShape)
            .overlay(
                richCardShape.stroke(isOutgoing ? Theme.Color.primary500 : Theme.Color.appBorder, lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
        .pointerCardHover(cornerRadius: Radii.xl)
        .accessibilityLabel("Task: \(card.title)")
    }

    private var richCardShape: UnevenRoundedRectangle {
        UnevenRoundedRectangle(
            topLeadingRadius: Radii.xl,
            bottomLeadingRadius: isOutgoing ? Radii.xl : 4,
            bottomTrailingRadius: isOutgoing ? 4 : Radii.xl,
            topTrailingRadius: Radii.xl
        )
    }
}

struct ChatListingOfferCardView: View {
    let card: ChatListingOfferCard
    let isOutgoing: Bool
    let onOpen: () -> Void

    var body: some View {
        Button(action: onOpen) {
            VStack(alignment: .leading, spacing: 0) {
                if let imageURL = card.imageURL {
                    ZStack(alignment: .topTrailing) {
                        CachedAsyncImage(url: imageURL) { phase in
                            switch phase {
                            case let .success(image):
                                image.resizable().scaledToFill()
                            default:
                                Rectangle().fill(Theme.Color.appSurfaceSunken)
                            }
                        }
                        .frame(height: 128)
                        .clipped()
                        Text(card.priceLabel)
                            .font(.system(size: 11, weight: .bold))
                            .foregroundStyle(Theme.Color.appTextInverse)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .background(card.priceLabel == "FREE" ? Theme.Color.successSolid : Theme.Color.appSurface)
                            .clipShape(Capsule())
                            .padding(8)
                    }
                }
                HStack(alignment: .top, spacing: Spacing.s2) {
                    if card.imageURL == nil {
                        Text("🏷️")
                            .font(.system(size: 18))
                    }
                    VStack(alignment: .leading, spacing: 4) {
                        Text(card.title)
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(isOutgoing ? Theme.Color.appTextInverse : Theme.Color.appText)
                            .lineLimit(2)
                            .multilineTextAlignment(.leading)
                        HStack(spacing: Spacing.s2) {
                            if let category = card.category, !category.isEmpty {
                                Text(Self.categoryLabel(category))
                                    .font(.system(size: 11))
                                    .foregroundStyle(isOutgoing ? Theme.Color.appTextInverse.opacity(0.75) : Theme.Color.appTextSecondary)
                            }
                            if let condition = card.condition, !condition.isEmpty {
                                Text(Self.conditionLabel(condition))
                                    .font(.system(size: 11))
                                    .foregroundStyle(isOutgoing ? Theme.Color.appTextInverse.opacity(0.75) : Theme.Color.appTextSecondary)
                            }
                        }
                    }
                    if card.imageURL == nil {
                        Text(card.priceLabel)
                            .font(.system(size: 14, weight: .bold))
                            .foregroundStyle(isOutgoing ? Theme.Color.appTextInverse : Theme.Color.appText)
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                Divider()
                    .overlay(isOutgoing ? Theme.Color.primary500.opacity(0.5) : Theme.Color.appBorder)
                HStack(spacing: 6) {
                    Text("🔗")
                        .pantopusTextStyle(.caption)
                    Text("View Listing")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(isOutgoing ? Theme.Color.appTextInverse : Theme.Color.primaryInk)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
            }
            .frame(maxWidth: 260, alignment: .leading)
            .background(isOutgoing ? Theme.Color.primarySolid : Theme.Color.appSurface)
            .clipShape(richCardShape)
            .overlay(
                richCardShape.stroke(isOutgoing ? Theme.Color.primary500 : Theme.Color.appBorder, lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
        .pointerCardHover(cornerRadius: Radii.xl)
        .accessibilityLabel("Listing: \(card.title)")
    }

    /// Listing category name for a marketplace category key, from the marketplace contract
    /// (`packages/ui-utils/src/marketplace-contract.ts`).
    static func categoryLabel(_ raw: String) -> String {
        listingCategoryLabels[raw] ?? raw.replacingOccurrences(of: "_", with: " ").capitalized
    }

    private static let listingCategoryLabels: [String: String] = [
        "furniture": "Furniture",
        "electronics": "Electronics",
        "clothing": "Clothing",
        "kids_baby": "Kids & Baby",
        "tools": "Tools",
        "home_garden": "Home & Garden",
        "sports_outdoors": "Sports & Outdoors",
        "vehicles": "Vehicles",
        "books_media": "Books & Media",
        "collectibles": "Collectibles",
        "appliances": "Appliances",
        "free_stuff": "Free Stuff",
        "food_baked_goods": "Food & Baked Goods",
        "plants_garden": "Plants & Garden",
        "pet_supplies": "Pet Supplies",
        "arts_crafts": "Arts & Crafts",
        "tickets_events": "Tickets & Events",
        "other": "Other"
    ]

    private static func conditionLabel(_ raw: String) -> String {
        switch raw {
        case "new": "New"
        case "like_new": "Like New"
        case "good": "Good"
        case "fair": "Fair"
        case "poor": "Poor"
        default: raw.replacingOccurrences(of: "_", with: " ").capitalized
        }
    }

    private var richCardShape: UnevenRoundedRectangle {
        UnevenRoundedRectangle(
            topLeadingRadius: Radii.xl,
            bottomLeadingRadius: isOutgoing ? Radii.xl : 4,
            bottomTrailingRadius: isOutgoing ? 4 : Radii.xl,
            topTrailingRadius: Radii.xl
        )
    }
}
