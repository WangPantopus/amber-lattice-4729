//
//  ChatMediaItem.swift
//  Pantopus
//
//  A photo or video of a message, as the group in its bubble and the
//  full-screen viewer show it.
//

import Foundation

struct ChatMediaItem: Identifiable, Hashable {
    let id: String
    let kind: PostMediaKind
    let url: URL
    /// A small copy of a photo, or a video's first frame; nil when a video has none.
    let stillURL: URL?
    var liveURL: URL?
    /// Width over height, upright, when the server knows it.
    var ratio: CGFloat?
    var durationMs: Int?

    var viewerItem: PostMediaItem {
        PostMediaItem(id: id, kind: kind, url: url, thumbnailURL: stillURL, liveVideoURL: liveURL)
    }

    /// "0:07", "1:02:30"
    var lengthLabel: String? {
        guard kind == .video, let durationMs, durationMs > 0 else { return nil }
        let total = max(1, Int((Double(durationMs) / 1000).rounded()))
        let (hours, minutes, seconds) = (total / 3600, total % 3600 / 60, total % 60)
        return hours > 0 ? String(format: "%d:%02d:%02d", hours, minutes, seconds) : String(format: "%d:%02d", minutes, seconds)
    }
}

/// What a message carries: photos and videos in the order they were sent, and the files that are neither.
@MainActor
struct ChatMedia {
    let items: [ChatMediaItem]
    let files: [ChatAttachmentDTO]

    init(_ content: ChatBubbleContent) {
        let attachments = content.attachments
        guard !attachments.isEmpty else {
            // Still sending: the pictures just picked, from memory.
            if case let .image(url?, _, more) = content.body {
                items = ([url] + more).map { ChatMediaItem(id: $0.absoluteString, kind: .image, url: $0, stillURL: $0) }
            } else {
                items = []
            }
            files = []
            return
        }
        var items: [ChatMediaItem] = []
        var files: [ChatAttachmentDTO] = []
        for file in attachments where !Self.isClip(file, in: attachments) {
            if let item = Self.item(file, in: attachments) { items.append(item) } else { files.append(file) }
        }
        self.items = items
        self.files = files
    }

    /// The moving half of a live photo goes with its still.
    private static func isClip(_ file: ChatAttachmentDTO, in all: [ChatAttachmentDTO]) -> Bool {
        all.contains { $0.liveVideoFileId == file.id && file.livePhotoFileId == $0.id }
    }

    private static func item(_ file: ChatAttachmentDTO, in all: [ChatAttachmentDTO]) -> ChatMediaItem? {
        let mime = file.mimeType ?? ""
        guard mime.hasPrefix("image/") || mime.hasPrefix("video/"), let url = ChatMediaURL.resolve(raw: file.fileURL) else { return nil }
        let isPhoto = mime.hasPrefix("image/")
        let clip = all.first { $0.id == file.liveVideoFileId && $0.livePhotoFileId == file.id }
        let live = isPhoto ? ChatMediaURL.resolve(raw: clip?.fileURL) : nil
        let ratio: CGFloat? = if let width = file.width, let height = file.height, width > 0, height > 0 {
            CGFloat(width) / CGFloat(height)
        } else {
            nil
        }
        return ChatMediaItem(
            id: file.id,
            kind: isPhoto ? (live == nil ? .image : .livePhoto) : .video,
            url: url,
            stillURL: ChatMediaURL.resolve(raw: file.thumbnailURL) ?? (isPhoto ? ChatMediaURL.thumbnail(url) : nil),
            liveURL: live,
            ratio: ratio,
            durationMs: file.durationMs
        )
    }
}

extension ChatAttachmentDTO {
    /// "PDF · 2.4 MB"
    @MainActor var kindAndSize: String {
        [kindLabel, ChatMessageKinds.sizeLabel(fileSize)].compactMap(\.self).joined(separator: " \u{00B7} ")
    }

    private var kindLabel: String {
        let mime = mimeType ?? ""
        let known = [
            ("application/pdf", "PDF"), ("wordprocessingml", "Word document"), ("msword", "Word document"), (
                "spreadsheetml",
                "Spreadsheet"
            ),
            ("ms-excel", "Spreadsheet"), ("csv", "Spreadsheet"), ("presentationml", "Presentation"), ("powerpoint", "Presentation"),
            ("audio/", "Audio"), ("zip", "Archive"), ("text/", "Text")
        ]
        if let match = known.first(where: { mime.contains($0.0) }) { return match.1 }
        let ending = (originalFilename ?? "").split(separator: ".").last.map(String.init) ?? ""
        return (1...5).contains(ending.count) && ending != originalFilename ? ending.uppercased() : "File"
    }
}
