//
//  ShareInSending.swift
//  Pantopus
//
//  What is going to be sent, before anybody is picked: the pictures and the
//  words, so it can be seen to be the right one before it goes anywhere. On an
//  iPad and the open iPhone Duo it stands beside the people or plans to send
//  to (`ShareInSending`); where only their list fits, on one line under it
//  (`ShareInSendingRow`).
//

import SwiftUI

struct ShareInSending: View {
    let attachments: [ChatQueuedAttachment]
    let text: String
    /// Shared videos' first frames, by attachment.
    let firstFrames: [String: UIImage]
    /// What to do next: "Pick who to send it to."; nil while there is nobody to pick.
    let note: String?

    /// Read here, for both arrangements below: the second one comes with the keyboard.
    @State private var pictures: [String: UIImage] = [:]
    /// Width over height of the only picture, known before it is drawn, so nothing moves when it is.
    @State private var shape: CGFloat = 4 / 3
    @Environment(\.displayScale) private var displayScale

    var body: some View {
        // Centered while it fits; many words over a keyboard scroll.
        ViewThatFits(in: .vertical) {
            sending
            ScrollView { sending.frame(maxWidth: .infinity) }
        }
        .task { await read() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("shareIn.sending")
    }

    private var sending: some View {
        ShareInSendingColumn {
            Text("What you're sending")
                .scaledFont(20, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
            if !attachments.isEmpty {
                ShareInTiles(shape: attachments.count == 1 ? shape : nil) {
                    ForEach(attachments) { attachment in
                        ShareInTile(attachment: attachment, picture: pictures[attachment.id])
                    }
                }
                .layoutValue(key: ShareInPicturesRoom.self, value: ShareInPicturesRoom.Room(
                    smallest: ShareInTiles.smallest(for: attachments.count),
                    // Two or three lines of pictures take what the words leave.
                    share: attachments.count < 3 ? 0.6 : 0.85
                ))
            }
            if !words.text.isEmpty || words.link != nil { wordsBox }
            if let note {
                Text(note)
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("shareIn.besidePlaceholder")
            }
        }
        .padding(Spacing.s5)
    }

    private var words: ShareInWords {
        ShareInWords(text)
    }

    private var wordsBox: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if !words.text.isEmpty {
                Text(words.text)
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(8)
            }
            if let link = words.link {
                // On a line of its own: last in a long text, it was what the "…" left out.
                HStack(spacing: Spacing.s2) {
                    Icon(.link, size: 16, color: Theme.Color.primaryInk)
                    Text(link)
                        .scaledFont(15)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }
                .accessibilityElement(children: .combine)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Spacing.s4)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1)
        )
    }

    private func read() async {
        if attachments.count == 1, let whole = firstFrames[attachments[0].id] ?? ShareInTile.whole(attachments[0]) {
            shape = whole.size.width / whole.size.height
        }
        for attachment in attachments where pictures[attachment.id] == nil {
            pictures[attachment.id] = if let frame = firstFrames[attachment.id] {
                frame
            } else {
                await ShareInTile.picture(attachment, longest: 600 * displayScale)
            }
        }
    }
}

/// Under the people or plans where their list has the window to itself (the open Duo upright, a narrow iPad window): the
/// first picture small, and the first line.
struct ShareInSendingRow: View {
    let attachments: [ChatQueuedAttachment]
    let text: String
    let firstFrames: [String: UIImage]
    /// Kept by the page: the line goes while a name is typed, and its picture is there when it comes back.
    @Binding var picture: UIImage?
    @Environment(\.displayScale) private var displayScale
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        HStack(spacing: Spacing.s3) {
            if let first = attachments.first {
                ShareInTile(attachment: first, picture: picture, isSmall: true)
                    .frame(width: 44, height: 44)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text("What you're sending")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Text(line)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    // The largest text has no room beside the people for what is sent: here is all it shows.
                    .lineLimit(dynamicTypeSize.isAccessibilitySize ? 3 : 1)
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s2)
        .frame(maxWidth: .infinity, minHeight: 60, alignment: .leading)
        .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("What you're sending: \(line)")
        .accessibilityIdentifier("shareIn.sendingRow")
        .task {
            guard picture == nil, let first = attachments.first else { return }
            picture = if let frame = firstFrames[first.id] {
                frame
            } else {
                await ShareInTile.picture(first, longest: 120 * displayScale)
            }
        }
    }

    /// The words' first line, else the link, else what the pictures are.
    private var line: String {
        let words = ShareInWords(text)
        if let first = words.text.split(whereSeparator: \.isNewline).first { return String(first) }
        if let link = words.link { return link }
        if attachments.count == 1 { return ShareInTile.name(of: attachments[0]) }
        if attachments.allSatisfy({ $0.kind == .image }) { return "\(attachments.count) photos" }
        return attachments.allSatisfy(ShareInTile.isVideo) ? "\(attachments.count) videos" : "\(attachments.count) photos and videos"
    }
}

/// The words, and the link that stands last under them, without its "https://".
private struct ShareInWords {
    let text: String
    let link: String?

    init(_ shared: String) {
        let whole = shared.trimmingCharacters(in: .whitespacesAndNewlines)
        var lines = whole.components(separatedBy: .newlines)
        guard let last = lines.last?.trimmingCharacters(in: .whitespaces), let url = URL(string: last),
              let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme), url.host() != nil else {
            text = whole
            link = nil
            return
        }
        lines.removeLast()
        text = lines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        link = String(last.dropFirst(scheme.count + 3))
    }
}

/// On the part of `ShareInSendingColumn` that holds the pictures: how small they may get, and the most of the height
/// offered they take.
private struct ShareInPicturesRoom: LayoutValueKey {
    struct Room {
        let smallest: CGFloat
        let share: CGFloat
    }

    static let defaultValue: Room? = nil
}

/// One under the other, no wider than a photo looks right beside a list: the pictures take their share of the height
/// offered and what the words leave of it, and are at their smallest where no height is offered (in a scroll view).
private struct ShareInSendingColumn: Layout {
    private static let widest: CGFloat = 560
    private static let spacing = Spacing.s4

    private func sizes(_ proposal: ProposedViewSize, _ subviews: Subviews) -> [CGSize] {
        let width = min(proposal.width ?? Self.widest, Self.widest)
        let words = subviews.map { subview in
            subview[ShareInPicturesRoom.self] == nil ? subview.sizeThatFits(ProposedViewSize(width: width, height: nil)) : .zero
        }
        let taken = height(of: words)
        return zip(subviews, words).map { subview, size in
            guard let pictures = subview[ShareInPicturesRoom.self] else { return size }
            let room = proposal.height.map { max(pictures.smallest, min($0 * pictures.share, $0 - taken)) } ?? pictures.smallest
            return subview.sizeThatFits(ProposedViewSize(width: width, height: room))
        }
    }

    private func height(of sizes: [CGSize]) -> CGFloat {
        sizes.map(\.height).reduce(0, +) + Self.spacing * CGFloat(max(0, sizes.count - 1))
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let sizes = sizes(proposal, subviews)
        return CGSize(width: sizes.map(\.width).max() ?? 0, height: height(of: sizes))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        var y = bounds.minY
        for (subview, size) in zip(subviews, sizes(proposal, subviews)) {
            subview.place(at: CGPoint(x: bounds.midX, y: y), anchor: .top, proposal: ProposedViewSize(size))
            y += size.height + Self.spacing
        }
    }
}

/// One picture whole, in its own `shape`; more of them as squares, two to a row, an odd one out across the top.
private struct ShareInTiles: Layout {
    /// Width over height of the only picture; nil for more than one.
    let shape: CGFloat?
    private static let gap = Spacing.s2

    static func smallest(for count: Int) -> CGFloat {
        count == 1 ? 180 : 120 * CGFloat((count + 1) / 2)
    }

    private func frames(in room: ProposedViewSize, count: Int) -> [CGRect] {
        let width = room.width ?? 320
        let height = room.height ?? Self.smallest(for: count)
        if let shape {
            let fitting = min(width, height * shape)
            return [CGRect(x: 0, y: 0, width: fitting, height: fitting / shape)]
        }
        let rows = CGFloat((count + 1) / 2)
        let side = max(0, min((width - Self.gap) / 2, (height - Self.gap * (rows - 1)) / rows))
        let odd = count % 2
        return (0..<count).map { index in
            guard index >= odd else { return CGRect(x: 0, y: 0, width: 2 * side + Self.gap, height: side) }
            let place = index + odd
            return CGRect(
                x: CGFloat(place % 2) * (side + Self.gap),
                y: CGFloat(place / 2) * (side + Self.gap),
                width: side,
                height: side
            )
        }
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let frames = frames(in: proposal, count: subviews.count)
        return CGSize(width: frames.map(\.maxX).max() ?? 0, height: frames.map(\.maxY).max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        for (subview, frame) in zip(subviews, frames(in: ProposedViewSize(bounds.size), count: subviews.count)) {
            subview.place(
                at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
                proposal: ProposedViewSize(frame.size)
            )
        }
    }
}

/// A shared picture or a video's first frame, filling its tile; a file, or a video that can't be read, by its icon.
private struct ShareInTile: View {
    let attachment: ChatQueuedAttachment
    let picture: UIImage?
    /// On the row under the list, where only an icon fits.
    var isSmall = false

    var body: some View {
        Theme.Color.appSurfaceSunken
            .overlay {
                if let picture {
                    Image(uiImage: picture)
                        .resizable()
                        .scaledToFill()
                }
            }
            .overlay {
                if attachment.kind != .image { mark }
            }
            .clipShape(RoundedRectangle(cornerRadius: isSmall ? Radii.md : Radii.lg, style: .continuous))
            .accessibilityElement()
            .accessibilityLabel(Self.name(of: attachment))
    }

    @ViewBuilder private var mark: some View {
        if picture != nil {
            // The play mark a post's video has.
            Icon(.play, size: isSmall ? 12 : 18, color: .white)
                .frame(width: isSmall ? 24 : 48, height: isSmall ? 24 : 48)
                .background(.black.opacity(0.45), in: Circle())
        } else {
            VStack(spacing: Spacing.s2) {
                Icon(
                    Self.isVideo(attachment) ? .playCircle : .fileText,
                    size: isSmall ? 20 : 32,
                    strokeWidth: 1.8,
                    color: Theme.Color.primaryInk
                )
                if !isSmall {
                    Text(Self.name(of: attachment))
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }
            }
            .padding(Spacing.s1)
        }
    }

    static func isVideo(_ attachment: ChatQueuedAttachment) -> Bool {
        attachment.mimeType.hasPrefix("video/")
    }

    static func name(of attachment: ChatQueuedAttachment) -> String {
        if attachment.kind == .image { return "Photo" }
        return isVideo(attachment) ? "Video" : attachment.filename
    }

    /// The picture as it was shared, not decoded yet: for its shape.
    static func whole(_ attachment: ChatQueuedAttachment) -> UIImage? {
        guard attachment.kind == .image, let whole = attachment.data.flatMap(UIImage.init(data:)),
              whole.size.width > 0, whole.size.height > 0 else { return nil }
        return whole
    }

    /// The picture no larger than it can be drawn here, so a camera's original is never held in memory whole.
    static func picture(_ attachment: ChatQueuedAttachment, longest: CGFloat) async -> UIImage? {
        guard let whole = whole(attachment) else { return nil }
        let scale = min(1, longest / max(whole.size.width, whole.size.height))
        let size = CGSize(width: whole.size.width * scale, height: whole.size.height * scale)
        return await whole.byPreparingThumbnail(ofSize: size) ?? whole
    }
}

#Preview("What you're sending") {
    ShareInSending(
        attachments: (0..<3).map { ChatQueuedAttachment(id: "p\($0)", kind: .image, filename: "photo.jpg") },
        text: "Is this the shelf you meant?\nhttps://example.com/shelves/oak",
        firstFrames: [:],
        note: "Pick who to send it to."
    )
    .background(Theme.Color.appBg)
}
