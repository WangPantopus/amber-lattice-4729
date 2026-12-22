//
//  ShareInSending.swift
//  Pantopus
//
//  Beside the people or plans to send to, until one is picked (an iPad, the
//  open iPhone Duo): what is going to be sent, the pictures and the words, so
//  it can be seen to be the right one before it goes anywhere.
//

import SwiftUI

struct ShareInSending: View {
    let attachments: [ChatQueuedAttachment]
    let text: String
    /// What to do next: "Pick who to send it to."
    let note: String

    var body: some View {
        // Centered while it fits; five pictures over many words scroll.
        ViewThatFits(in: .vertical) {
            sending
            ScrollView { sending.frame(maxWidth: .infinity) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("shareIn.sending")
    }

    private var sending: some View {
        VStack(spacing: Spacing.s4) {
            Text("What you're sending")
                .scaledFont(20, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
            if !attachments.isEmpty { pictures }
            if !words.isEmpty {
                Text(words)
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(Spacing.s4)
                    .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1)
                    )
            }
            Text(note)
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("shareIn.besidePlaceholder")
        }
        .frame(maxWidth: 360)
        .padding(Spacing.s5)
    }

    private var words: String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// One picture whole; more of them side by side in twos.
    @ViewBuilder private var pictures: some View {
        if attachments.count == 1 {
            ShareInPicture(attachment: attachments[0], fillsTile: false)
                .frame(maxHeight: 300)
        } else {
            VStack(spacing: Spacing.s2) {
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    HStack(spacing: Spacing.s2) {
                        ForEach(row) { attachment in
                            ShareInPicture(attachment: attachment, fillsTile: true)
                                .frame(height: 132)
                        }
                    }
                }
            }
        }
    }

    /// Two to a row, an odd one out on its own at the top.
    private var rows: [[ChatQueuedAttachment]] {
        let odd = attachments.count % 2
        return (odd == 1 ? [[attachments[0]]] : [])
            + stride(from: odd, to: attachments.count, by: 2).map { [attachments[$0], attachments[$0 + 1]] }
    }
}

/// A shared picture read straight to the size it is drawn at; a video or a file by its icon.
private struct ShareInPicture: View {
    let attachment: ChatQueuedAttachment
    /// Fills its tile, the edges cut off; else the whole picture, in its own shape.
    let fillsTile: Bool
    @State private var picture: UIImage?
    /// Width over height, known before the picture is drawn, so nothing moves when it is.
    @State private var shape: CGFloat = 4 / 3
    @Environment(\.displayScale) private var displayScale

    var body: some View {
        Group {
            if fillsTile {
                tile
            } else {
                tile.aspectRatio(shape, contentMode: .fit)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityElement()
        .accessibilityLabel(name)
        .task(id: attachment.id) { await read() }
    }

    private var tile: some View {
        Theme.Color.appSurfaceSunken
            .overlay {
                if let picture {
                    Image(uiImage: picture)
                        .resizable()
                        .scaledToFill()
                } else if attachment.kind != .image {
                    VStack(spacing: Spacing.s2) {
                        Icon(isVideo ? .playCircle : .fileText, size: 32, strokeWidth: 1.8, color: Theme.Color.primaryInk)
                        Text(name)
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }
                    .padding(Spacing.s2)
                }
            }
    }

    private var isVideo: Bool {
        attachment.mimeType.hasPrefix("video/")
    }

    private var name: String {
        if attachment.kind == .image { return "Photo" }
        return isVideo ? "Video" : attachment.filename
    }

    private func read() async {
        guard attachment.kind == .image, let whole = attachment.data.flatMap(UIImage.init(data:)),
              whole.size.width > 0, whole.size.height > 0 else { return }
        shape = whole.size.width / whole.size.height
        // No larger than it can be drawn here, so a camera's original is never held in memory whole.
        let scale = min(1, 540 * displayScale / max(whole.size.width, whole.size.height))
        let size = CGSize(width: whole.size.width * scale, height: whole.size.height * scale)
        picture = await whole.byPreparingThumbnail(ofSize: size) ?? whole
    }
}
