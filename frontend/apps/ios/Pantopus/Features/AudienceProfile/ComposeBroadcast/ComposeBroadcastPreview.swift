//
//  ComposeBroadcastPreview.swift
//  Pantopus
//
//  The broadcast being written, as its card will look on the Beacon's page: beside the composer on a big screen wide
//  enough for two columns, under it on one that isn't (the open iPhone Duo and an iPad mini held upright). The page's
//  own card (`PublicProfileBroadcastCard`) draws it from the draft. Phones draw nothing here: the composer is as before.
//

import SwiftUI

struct ComposeBroadcastPreview: View {
    let draft: ComposeBroadcastDraft
    /// The picked photos as files the card can load, by attachment, written off the main thread when they change.
    @State private var stills: [String: URL] = [:]
    /// Where those files are: this composer's own folder, kept while it is open (one column or two) and gone with it.
    @State private var files: ComposeBroadcastPreviewFiles?

    var body: some View {
        if WideLayout.isBigScreen {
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
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Preview, not sent. \(post.body)")
                Text("How your broadcast will look on your Beacon. It changes as you write.")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("composeBroadcastPreview")
            .task(id: draft.media.map(\.id)) {
                let folder = files ?? ComposeBroadcastPreviewFiles()
                files = folder
                let written = await folder.stills(for: draft.media)
                // A newer set of attachments started its own task: this one's list is out of date.
                guard !Task.isCancelled else { return }
                stills = written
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
                url: hosted ?? URL(fileURLWithPath: media.id),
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

/// One composer's photos as files the card's image loader reads, in a folder of their own in the app's temporary folder,
/// named by the attachment so each is written once. Photos taken out of the draft go, and the folder goes with the
/// composer.
private actor ComposeBroadcastPreviewFiles {
    private static let parent = FileManager.default.temporaryDirectory.appendingPathComponent("broadcast-preview", isDirectory: true)
    /// What an app that was closed in the middle of a broadcast left behind, cleared before the first folder is made.
    private static let clearedLeftovers = (try? FileManager.default.removeItem(at: parent)) != nil

    private let folder = ComposeBroadcastPreviewFiles.parent.appendingPathComponent(UUID().uuidString, isDirectory: true)

    deinit {
        let folder = folder
        Task.detached(priority: .utility) { try? FileManager.default.removeItem(at: folder) }
    }

    func stills(for media: [ComposeMediaPreview]) -> [String: URL] {
        _ = Self.clearedLeftovers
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

    private func file(for media: ComposeMediaPreview) -> URL {
        folder.appendingPathComponent(media.id).appendingPathExtension("img")
    }
}
