//
//  ChatLinkPreviewCard.swift
//  Pantopus
//
//  The card under a message with a link.
//

import SwiftUI

/// A15.2 `.link-bubble` preview card — white surface, 1px hairline,
/// 12pt radius, picture, site overline + title + description. The picture is
/// Pantopus's own copy: the page's would load from a host the sender picked,
/// showing it the recipient's IP address. Tap opens the URL in the system browser.
struct ChatLinkPreviewCard: View {
    let metadata: LinkPreviewMetadata
    @Environment(\.openURL) private var openURL

    var body: some View {
        Button { openURL(metadata.url) } label: {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                picture
                VStack(alignment: .leading, spacing: 2) {
                    Text(metadata.site)
                        .font(.system(size: 9.5, weight: .bold))
                        .tracking(0.4)
                        .textCase(.uppercase)
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .lineLimit(1)
                    if let title = metadata.title {
                        Text(title)
                            .font(.system(size: 12.5, weight: .bold))
                            .foregroundStyle(Theme.Color.appText)
                            .multilineTextAlignment(.leading)
                            .lineLimit(2)
                    }
                    if let description = metadata.description {
                        Text(description)
                            .font(.system(size: 11))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .multilineTextAlignment(.leading)
                            .lineLimit(2)
                    }
                }
                .padding(Spacing.s3)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
        .pointerCardHover(cornerRadius: Radii.lg)
        .accessibilityLabel("Link preview: \(metadata.title ?? metadata.description ?? metadata.site)")
        .accessibilityIdentifier("chatLinkPreview_\(metadata.url.absoluteString)")
    }

    @ViewBuilder private var picture: some View {
        if let url = metadata.imageURL {
            Color.clear
                .aspectRatio(1.91, contentMode: .fit)
                .overlay {
                    CachedAsyncImage(url: url) { phase in
                        if case let .success(image) = phase { image.resizable().scaledToFill() } else { Theme.Color.appSurfaceSunken }
                    }
                }
                .clipped()
                .accessibilityHidden(true)
        }
    }
}
