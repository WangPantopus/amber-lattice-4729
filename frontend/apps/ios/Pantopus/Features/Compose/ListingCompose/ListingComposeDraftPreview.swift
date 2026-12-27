//
//  ListingComposeDraftPreview.swift
//  Pantopus
//
//  The listing being made, as it will look in the Marketplace grid, beside the listing composer's step on a big screen
//  (`WizardShell.livePreview`; founder, 2026-12-20: the iPhone Duo and iPad screens are "there for a reason ... not the
//  same as iPhone simply"). Drawn by the Marketplace's own `ListingCard` from the draft, at a grid card's width, and
//  updated as the person fills it in. Phones and narrow windows never show it: the composer is as before.
//

import ImageIO
import SwiftUI
import UIKit

/// The draft listing as a Marketplace card, with a caption.
struct ListingComposeDraftPreview: View {
    let form: ListingComposeFormState
    /// An existing listing is being edited: how long ago it was posted isn't known here, so the card leaves it out.
    let isEditing: Bool
    /// The listing being edited is still on its way: the card's outline, not an empty listing.
    let isLoading: Bool
    /// The listing is up (the last step): it no longer changes as the person fills it in.
    let isListed: Bool
    /// Only people it fits see it: the picture is of what they see, and it never stands in the Marketplace.
    var isPrivate = false

    /// The draft's first photo, decoded once when it changes (not on every keystroke) and scaled down for the card.
    @State private var heroPhoto: Image?
    @Environment(\.displayScale) private var displayScale

    /// About a card's width in the Marketplace's two-across grid on a phone.
    private static let cardWidth: CGFloat = 200

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text(isListed ? "Your listing" : "Preview")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
            ListingCard(content: content, photo: heroPhoto)
                .frame(width: Self.cardWidth)
                .redacted(reason: isLoading ? .placeholder : [])
                // A picture of the listing, not a listing: nothing on it opens.
                .allowsHitTesting(false)
                .accessibilityElement(children: .combine)
                .accessibilityHidden(isLoading)
            Text(caption)
                .font(.system(size: 12))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("listingComposePreview")
        .task(id: form.photos.first?.id) {
            heroPhoto = nil
            guard let data = form.photos.first?.localImageData else { return }
            // Its longer side at twice the card's width: a tall photo fills the card's width without going soft.
            let pixels = Int(Self.cardWidth * 2 * displayScale)
            let image = await Task.detached(priority: .userInitiated) { Self.thumbnail(data, pixels: pixels) }.value
            // Another photo took the first place meanwhile: its own task draws it.
            guard !Task.isCancelled, let image else { return }
            heroPhoto = Image(uiImage: image)
        }
    }

    private var caption: String {
        if isPrivate { return "A private match: only verified neighbors it fits see it, never the Marketplace." }
        return isListed
            ? "The card people see in the Marketplace."
            : "The card people see in the Marketplace. It updates as you fill it in."
    }

    private var content: MarketplaceCardContent {
        let isFree = form.priceKind == .free || form.category == .free
        let layer = form.category?.layer
        let title = form.title.trimmingCharacters(in: .whitespacesAndNewlines)
        // An already-uploaded photo (editing a listing) loads from its address, as in the grid.
        let remote = form.photos.first.flatMap { $0.isRemote ? URL(string: $0.token) : nil }
        // "Price" until there is one; the grid's own words from then on ("Free", "$40", "$120 / wk").
        let isWanted = form.category?.isWanted == true
        let price = isWanted ? WantedWords.card(amount.flatMap { $0 >= 0.5 ? Int($0.rounded()) : nil }) : isFree || amount != nil
            ? MarketplaceViewModel.priceLabel(price: amount, isFree: isFree, layer: layer, listingType: form.category?.listingType)
            : "Price"
        return MarketplaceCardContent(
            id: "composePreview",
            title: title.isEmpty ? "Your item's title" : title,
            imageUrl: remote,
            placeholderGradient: ListingGradient.from(id: "composePreview"),
            placeholderIcon: MarketplaceViewModel.placeholderIcon(
                category: form.backendCategory ?? form.category?.fallbackBackendCategory,
                layer: layer
            ),
            price: price,
            isFree: isFree,
            metaLine: isEditing ? " " : "now",
            conditionBadge: MarketplaceViewModel.conditionBadge(condition: form.condition?.rawValue, layer: layer, isFree: isFree),
            category: .all
        )
    }

    /// The price typed so far. A pasted figure can be far past what the card writes as whole dollars.
    private var amount: Double? {
        guard let value = Double(form.priceAmount), value >= 0, value < 1_000_000_000 else { return nil }
        return value
    }

    /// A taken or picked photo's bytes as a small image, turned the way it was taken; read straight to that size, so a
    /// large photo is never held in memory whole.
    private nonisolated static func thumbnail(_ data: Data, pixels: Int) -> UIImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                  kCGImageSourceCreateThumbnailFromImageAlways: true,
                  kCGImageSourceCreateThumbnailWithTransform: true,
                  kCGImageSourceThumbnailMaxPixelSize: pixels,
                  kCGImageSourceShouldCacheImmediately: true
              ] as CFDictionary)
        else { return nil }
        return UIImage(cgImage: image)
    }
}
