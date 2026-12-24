//
//  ChatBubbleRow+Media.swift
//  Pantopus
//
//  Photos and files in a bubble.
//

import SwiftUI

extension ChatBubbleRow {
    var isLockedIncoming: Bool {
        content.lockedTier != nil && content.side == .incoming
    }

    /// A file's tap action, or nil when it can't be opened: no stored URL,
    /// or locked behind a fan tier.
    func attachmentOpenAction(fileURL: String?, filename: String, mimeType: String?) -> (@MainActor () -> Void)? {
        guard fileURL != nil, !isLockedIncoming else { return nil }
        return { onOpenAttachment(fileURL, filename, mimeType) }
    }

    /// Photo message: the first photo ("+N" when it carries more; a tap
    /// opens them all full screen) and its caption in a bubble below.
    func photoMessage(url: URL?, caption: String?, moreURLs: [URL]) -> some View {
        VStack(alignment: alignment, spacing: 2) {
            // A photo still sending opens once it is sent.
            if let url, !isLockedIncoming, url.scheme != ChatPhotoPreviews.scheme {
                Button { onOpenPhotos([url] + moreURLs, 0) } label: {
                    photoBubble(url, moreCount: moreURLs.count)
                }
                .buttonStyle(.plain)
                .pointerCardHover(cornerRadius: 18)
                .accessibilityHint("Opens the photo full screen")
            } else {
                photoBubble(url, moreCount: moreURLs.count)
            }
            if let caption, !isLockedIncoming {
                bubbleContainer { captionText(caption) }
            }
        }
    }

    func photoBubble(_ url: URL?, moreCount: Int) -> some View {
        ZStack(alignment: .bottom) {
            imageBody(url)
                .frame(width: 200, height: 130)
                .background(Theme.Color.appSurfaceSunken)
                .overlay(alignment: .bottomTrailing) {
                    if moreCount > 0 {
                        Text("+\(moreCount)")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(Color.white)
                            .padding(.horizontal, Spacing.s2)
                            .padding(.vertical, 2)
                            .background(Color.black.opacity(0.55), in: Capsule())
                            .padding(Spacing.s2)
                    }
                }
            if let tier = content.lockedTier, content.side == .incoming {
                lockedPaywallOverlay(tier: tier)
            }
        }
        .clipShape(bubbleShape)
        .overlay(
            bubbleShape.stroke(
                content.side == .incoming ? Theme.Color.appBorder : Color.clear,
                lineWidth: content.side == .incoming ? 1 : 0
            )
        )
        .shadow(color: .black.opacity(0.04), radius: 1.5, y: 1)
        .accessibilityLabel(moreCount > 0 ? "Photo attachment and \(moreCount) more" : "Photo attachment")
        .accessibilityIdentifier("chatPhotoBubble_\(content.id)")
    }

    /// A photo's or file's caption: the bubble text style, without the
    /// reply quote.
    func captionText(_ text: String) -> some View {
        Text(linkStyled(text))
            .font(.system(size: 13.5))
            .multilineTextAlignment(.leading)
            .lineSpacing(4.5)
    }

    @ViewBuilder
    func imageBody(_ url: URL?) -> some View {
        if let url, url.scheme == ChatPhotoPreviews.scheme {
            // Sending: the picture just picked, from memory.
            previewOrPlaceholder(url)
        } else if let url {
            CachedAsyncImage(url: ChatMediaURL.thumbnail(url)) { phase in
                switch phase {
                case let .success(image): image.resizable().scaledToFill()
                // A photo just sent keeps its picked preview until its copy loads.
                default: previewOrPlaceholder(url)
                }
            }
        } else {
            PhotoBubblePlaceholder()
        }
    }

    @ViewBuilder
    func previewOrPlaceholder(_ url: URL) -> some View {
        if let preview = ChatPhotoPreviews.shared.image(for: url) {
            Image(uiImage: preview).resizable().scaledToFill()
        } else {
            PhotoBubblePlaceholder()
        }
    }

    /// A file: its row (a tap downloads and previews it when `onOpen` is
    /// set) and its caption.
    func attachmentBody(
        filename: String,
        sizeLabel: String?,
        caption: String?,
        onOpen: (@MainActor () -> Void)?
    ) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            if let onOpen {
                Button(action: onOpen) {
                    attachmentFileRow(filename: filename, sizeLabel: sizeLabel)
                }
                .buttonStyle(.plain)
                .pointerHighlightsWords()
                .accessibilityHint("Opens the file")
                .accessibilityIdentifier("chatAttachmentOpen_\(content.id)")
            } else {
                attachmentFileRow(filename: filename, sizeLabel: sizeLabel)
            }
            if let caption {
                captionText(caption)
            }
        }
    }

    func attachmentFileRow(filename: String, sizeLabel: String?) -> some View {
        HStack(spacing: Spacing.s2) {
            // primaryInk is the outgoing bubble's own colour: on your own file the icon vanished.
            Icon(.file, size: 18, color: content.side == .outgoing ? Theme.Color.appTextInverse : Theme.Color.primaryInk)
            VStack(alignment: .leading, spacing: 1) {
                Text(filename)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(content.side == .outgoing ? Theme.Color.appTextInverse : Theme.Color.appText)
                    .lineLimit(2)
                if let sizeLabel {
                    Text(sizeLabel)
                        .font(.system(size: 11))
                        .foregroundStyle(content.side == .outgoing ? Theme.Color.appTextInverse.opacity(0.7) : Theme.Color.appTextSecondary)
                }
            }
            .frame(maxWidth: bubbleTextMaxWidth, alignment: .leading)
        }
    }
}

struct PhotoBubblePlaceholder: View {
    var body: some View {
        ZStack(alignment: .bottomLeading) {
            Theme.Color.appSurfaceSunken
            HStack(spacing: 10) {
                ForEach(0..<6, id: \.self) { index in
                    RoundedRectangle(cornerRadius: Radii.xs, style: .continuous)
                        .fill(Theme.Color.appSurface.opacity(index.isMultiple(of: 2) ? 0.38 : 0.22))
                        .frame(width: 18)
                        .rotationEffect(.degrees(24))
                        .offset(y: CGFloat(index % 3) * 7)
                }
            }
            .padding(.leading, Spacing.s2)
            .accessibilityHidden(true)
            Text("Photo")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .padding(.horizontal, 7)
                .padding(.vertical, 2)
                .background(Theme.Color.appSurface.opacity(0.72), in: Capsule())
                .padding(.leading, 10)
                .padding(.bottom, Spacing.s2)
        }
    }
}
