//
//  ComposeBroadcastPreview.swift
//  Pantopus
//
//  The broadcast being written, as its card will look on the Beacon's page, beside the composer on a big screen wide
//  enough for two columns. The page's own card (`PublicProfileBroadcastCard`) draws it from the draft. Phones and
//  narrow windows draw nothing here: the composer is as before.
//

import SwiftUI

struct ComposeBroadcastPreview: View {
    let draft: ComposeBroadcastDraft
    @Environment(\.wideColumnsSplit) private var split
    /// The picked photos as files the card can load, by attachment, written off the main thread when they change.
    @State private var stills: [String: URL] = [:]

    var body: some View {
        if split {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("PREVIEW")
                    .font(.system(size: 10.5, weight: .bold))
                    .kerning(0.6)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityLabel("Preview")
                    .accessibilityAddTraits(.isHeader)
                PublicProfileBroadcastCard(post: post) {}
                    // A picture of the broadcast, not one: nothing on it opens.
                    .allowsHitTesting(false)
                    .accessibilityElement(children: .combine)
                Text("How your broadcast will look on your Beacon. It changes as you write.")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("composeBroadcastPreview")
            .task(id: draft.media.map(\.id)) {
                let picked = draft.media
                let files = await Task.detached(priority: .utility) { ComposeBroadcastPreviewFiles.stills(for: picked) }.value
                // A newer set of attachments started its own task: this one's list is out of date.
                guard !Task.isCancelled else { return }
                stills = files
            }
            // The copies are only for this preview: none stay once it closes.
            .onDisappear {
                Task.detached(priority: .utility) { ComposeBroadcastPreviewFiles.removeAll() }
            }
        }
    }

    private var post: PublicProfilePost {
        let words = draft.body.trimmingCharacters(in: .whitespacesAndNewlines)
        return PublicProfilePost(
            id: "composePreview",
            body: words.isEmpty ? "What you write shows here." : words,
            media: draft.media.compactMap(item),
            timeAgo: "Just now",
            visibility: visibility
        )
    }

    private func item(_ media: ComposeMediaPreview) -> PostMediaItem? {
        let hosted = media.remoteURL.flatMap(URL.init(string:))
        let poster = media.thumbnailURL.flatMap(URL.init(string:))
        switch media.kind {
        case .image, .livePhoto:
            return (hosted ?? stills[media.id]).map { PostMediaItem(id: media.id, kind: .image, url: $0) }
        case .video:
            // The card draws a play button over the poster, or over a dark tile, and never reads the clip itself.
            return PostMediaItem(
                id: media.id,
                kind: .video,
                url: hosted ?? ComposeBroadcastPreviewFiles.file(for: media),
                thumbnailURL: poster
            )
        }
    }

    private var visibility: PublicProfilePost.Visibility {
        switch draft.audience {
        case .allBeacons, .followersOnly: .free
        case .bronzePlus: .bronze
        case .silverPlus: .silver
        case .goldOnly: .gold
        }
    }
}

/// The draft's photos as files the card's image loader reads, in the app's temporary folder, named by the attachment
/// so each is written once. Photos taken out of the draft go, and the folder is emptied when the preview closes.
enum ComposeBroadcastPreviewFiles {
    private static var folder: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("broadcast-preview", isDirectory: true)
    }

    static func stills(for media: [ComposeMediaPreview]) -> [String: URL] {
        let manager = FileManager.default
        try? manager.createDirectory(at: folder, withIntermediateDirectories: true)
        let photos = media.filter { $0.kind == .image && $0.data != nil }
        let kept = Set(photos.map { file(for: $0).lastPathComponent })
        for name in (try? manager.contentsOfDirectory(atPath: folder.path)) ?? [] where !kept.contains(name) {
            try? manager.removeItem(at: folder.appendingPathComponent(name))
        }
        var stills: [String: URL] = [:]
        for photo in photos {
            let url = file(for: photo)
            if !manager.fileExists(atPath: url.path) {
                guard let data = photo.data, (try? data.write(to: url, options: .atomic)) != nil else { continue }
            }
            stills[photo.id] = url
        }
        return stills
    }

    static func removeAll() {
        try? FileManager.default.removeItem(at: folder)
    }

    static func file(for media: ComposeMediaPreview) -> URL {
        folder.appendingPathComponent(media.id).appendingPathExtension("img")
    }
}
