//
//  ChatAttachmentStrip.swift
//  Pantopus
//
//  Photos and files waiting to go with the next message.
//

import SwiftUI

struct AttachmentStripView: View {
    let attachments: [ChatQueuedAttachment]
    /// Another is still being made ready (`ChatMediaPreparation`), which takes a moment for a video.
    var isPreparing = false
    let onRemove: @MainActor (String) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                ForEach(attachments) { attachment in
                    AttachmentTile(attachment: attachment, onRemove: onRemove)
                }
                if isPreparing {
                    ProgressView()
                        .frame(width: 64, height: 64)
                        .background(Theme.Color.appSurfaceSunken)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                        .accessibilityLabel("Getting your file ready")
                        .accessibilityIdentifier("chatAttachmentPreparing")
                }
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.top, 10)
            .padding(.bottom, 6)
        }
        .background(Theme.Color.appSurface)
        .overlay(alignment: .top) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1).startsAtPanelEdge()
        }
        .accessibilityIdentifier("chatAttachmentStrip")
    }
}

struct AttachmentTile: View {
    let attachment: ChatQueuedAttachment
    let onRemove: @MainActor (String) -> Void

    var body: some View {
        ZStack(alignment: .topTrailing) {
            tileBody
                .frame(width: 64, height: 64)
                .background(Theme.Color.appSurfaceSunken)
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                // The photo placeholder is wider than the tile; clipped, it still took the touches over the tile
                // before it, whose Remove button then did nothing. Only the last tile's worked.
                .contentShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            Button { onRemove(attachment.id) } label: {
                ZStack {
                    Circle()
                        .fill(Theme.Color.appText.opacity(0.78))
                        // Dark under white words in dark mode too (appText is near white there).
                        .environment(\.colorScheme, .light)
                        .frame(width: 18, height: 18)
                    Icon(.x, size: 11, strokeWidth: 3, color: Theme.Color.appTextInverse)
                }
                .pointerLift(cornerRadius: Radii.pill)
                .frame(width: 44, height: 44, alignment: .topTrailing)
                .padding(.top, 3)
                .padding(.trailing, 3)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Remove \(attachment.filename)")
            .accessibilityIdentifier("chatAttachmentRemove_\(attachment.id)")
        }
        .frame(width: 64, height: 64)
        .overlay(alignment: .bottomLeading) {
            if attachment
                .liveVideo != nil { Text("LIVE").font(.caption2).padding(2).background(.black.opacity(0.6)).foregroundStyle(.white) }
        }
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder private var tileBody: some View {
        switch attachment.kind {
        case .image:
            PhotoBubblePlaceholder()
                .accessibilityLabel("Queued image \(attachment.filename)")
        case .document:
            VStack(spacing: 3) {
                Icon(.fileText, size: 22, color: Theme.Color.primaryInk)
                Text(attachment.filename)
                    .font(.system(size: 9, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .lineLimit(1)
                    .padding(.horizontal, Spacing.s1)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.Color.appSurface)
            .accessibilityLabel("Queued document \(attachment.filename)")
        }
    }
}

/// The format a picked photo's bytes are actually in, so its upload is named
/// and typed by what was handed over, not by what the library first offered.
enum ChatImageSniffer {
    static func type(of data: Data) -> (mimeType: String, fileExtension: String)? {
        let head = [UInt8](data.prefix(12))
        if head.count >= 3, head[0] == 0xFF, head[1] == 0xD8, head[2] == 0xFF { return ("image/jpeg", "jpg") }
        if head.count >= 4, head[0] == 0x89, head[1] == 0x50, head[2] == 0x4E, head[3] == 0x47 { return ("image/png", "png") }
        if head.count >= 12, head[8] == 0x57, head[9] == 0x45, head[10] == 0x42, head[11] == 0x50 { return ("image/webp", "webp") }
        return nil
    }
}
