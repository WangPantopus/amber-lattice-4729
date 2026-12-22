//
//  ListingCard.swift
//  Pantopus
//
//  A listing as the Marketplace's grid shows it; the listing composer draws the draft with it too.
//

import SwiftUI

/// One listing in the grid; also the listing composer's preview of the draft (`ListingComposeDraftPreview`).
struct ListingCard: View {
    let content: MarketplaceCardContent
    /// Drawn in place of the listing's photo: the composer's preview passes the draft's own photo. Nil in the grid.
    var photo: Image?
    /// The photo's height; the grid's wider cards on a big screen take a taller one.
    var photoHeight: CGFloat = 104

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            ListingImage(content: content, photo: photo)
                .frame(maxWidth: .infinity)
                .frame(height: photoHeight)
            VStack(alignment: .leading, spacing: 3) {
                Text(content.title)
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                    .frame(minHeight: 28, alignment: .top)
                Text(content.price)
                    .font(.system(size: 12.5, weight: .bold))
                    .foregroundStyle(content.isFree ? Theme.Color.success : Theme.Color.primaryInk)
                Text(content.metaLine)
                    .font(.system(size: 9.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(1)
            }
            .padding(.horizontal, 10)
            .padding(.top, Spacing.s2)
            .padding(.bottom, 10)
        }
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}

private struct ListingImage: View {
    let content: MarketplaceCardContent
    var photo: Image?

    var body: some View {
        ZStack(alignment: .topLeading) {
            LinearGradient(
                colors: [content.placeholderGradient.start, content.placeholderGradient.end],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
            if let photo {
                // Laid over a clear box of the photo area's size, so a tall photo is cut to it.
                Color.clear
                    .overlay { photo.resizable().aspectRatio(contentMode: .fill) }
                    .clipped()
            } else if let url = content.imageUrl {
                CachedAsyncImage(url: url) { phase in
                    switch phase {
                    case let .success(image):
                        if WideLayout.isBigScreen {
                            // Cut to the photo's area, as the draft's photo above: a tall one would run under the title. The
                            // closed Duo keeps the iPhone's card.
                            Color.clear
                                .overlay { image.resizable().aspectRatio(contentMode: .fill) }
                                .clipped()
                        } else {
                            image
                                .resizable()
                                .aspectRatio(contentMode: .fill)
                        }
                    default:
                        Icon(content.placeholderIcon, size: 34, strokeWidth: 1.6, color: .white.opacity(0.85))
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                Icon(content.placeholderIcon, size: 34, strokeWidth: 1.6, color: .white.opacity(0.85))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            if let badge = content.conditionBadge {
                Text(badge.uppercased())
                    .font(.system(size: 9, weight: .bold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(Color.black.opacity(0.78))
                    .clipShape(Capsule())
                    .padding(.top, 6)
                    .padding(.leading, 6)
                    .accessibilityLabel("Condition: \(badge)")
            }
        }
        .clipped()
    }
}
