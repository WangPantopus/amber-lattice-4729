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

    /// A message with something attached: its photos and videos in one group, then its files, then its words.
    func mediaMessage(_ media: ChatMedia) -> some View {
        VStack(alignment: alignment, spacing: 2) {
            if content.replyPreview != nil, attachmentCaption == nil { bubbleContainer { replyPreview } }
            if !media.items.isEmpty {
                ChatMediaGrid(items: media.items, onOpen: openMedia(media))
            }
            ForEach(media.files) { file in bubbleContainer { fileRow(file) } }
            if let caption = attachmentCaption { bubbleContainer { textBody(caption) } }
        }
    }

    /// Nil while the message is still on its way.
    private func openMedia(_ media: ChatMedia) -> (@MainActor (Int) -> Void)? {
        guard !content.id.hasPrefix("client_") else { return nil }
        return { index in onOpenMedia(media.items.map(\.viewerItem), index) }
    }

    private func fileRow(_ file: ChatAttachmentDTO) -> some View {
        let name = file.originalFilename ?? "Attachment"
        let isOut = content.side == .outgoing
        return Button { onOpenAttachment(file.fileURL, name, file.mimeType) } label: {
            HStack(spacing: 10) {
                Icon(.fileText, size: 19, color: isOut ? Theme.Color.appTextInverse : Theme.Color.primaryInk)
                    .frame(width: 38, height: 38)
                    .background(
                        isOut ? Theme.Color.appTextInverse.opacity(0.18) : Theme.Color.primary50,
                        in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    )
                VStack(alignment: .leading, spacing: 1) {
                    Text(name).font(.system(size: 14, weight: .medium)).lineLimit(1).truncationMode(.middle)
                    Text(file.kindAndSize).font(.system(size: 12)).opacity(0.8)
                }
                Spacer(minLength: Spacing.s0)
            }
            .frame(width: 220)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerHighlightsWords()
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens the file")
        .accessibilityIdentifier("chatAttachmentOpen_\(file.id)")
    }

    /// A locked photo keeps its shape under the lock.
    func photoBubble() -> some View {
        ZStack(alignment: .bottom) {
            PhotoBubblePlaceholder().frame(width: 200, height: 130).background(Theme.Color.appSurfaceSunken)
            if let tier = content.lockedTier, content.side == .incoming { lockedPaywallOverlay(tier: tier) }
        }
        .clipShape(bubbleShape)
        .overlay(bubbleShape.stroke(content.side == .incoming ? Theme.Color.appBorder : Color.clear, lineWidth: 1))
        .accessibilityLabel("Photo attachment")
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
