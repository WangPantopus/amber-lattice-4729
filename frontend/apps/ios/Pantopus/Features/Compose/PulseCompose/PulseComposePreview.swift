//
//  PulseComposePreview.swift
//  Pantopus
//
//  The post being written, as Pulse will show it, beside the composer on a big screen (founder, 2026-12-20: the
//  iPhone Duo and iPad screens are "there for a reason ... not the same as iPhone simply"). Where the window holds two
//  columns (`WideColumns`) the composer's fields sit on the left and this card on the right, drawn by Pulse's own
//  card from the draft and updated as the person types. Phones and narrow windows draw nothing here: the composer is
//  as before.
//

import SwiftUI

/// The composer's fields, with the post as Pulse will show it beside them where the window holds two columns; one
/// column (phones, narrow windows) is the fields alone, as before.
struct PulseComposeBesidePreview<Fields: View>: View {
    let state: PulseComposeContentState
    let postType: String
    @ViewBuilder let fields: () -> Fields

    var body: some View {
        WideColumns {
            fields()
                .placeColumn(.leading, order: 0)
            PulseComposePreviewColumn(state: state, postType: postType)
                .placeColumn(.trailing, order: 1)
        }
        // On a window that holds both columns the composer takes the window's whole width.
        .wideColumnsScreen()
    }
}

/// The draft as a Pulse card, in the composer's trailing column. Nothing at all in one column.
struct PulseComposePreviewColumn: View {
    let state: PulseComposeContentState
    /// The type the post is sent with (`PulseComposeViewModel.effectivePostType`), which picks the card's kind.
    let postType: String
    @Environment(\.wideColumnsSplit) private var split
    /// The draft's photos as files the card can load, made off the main thread when the photos change.
    @State private var media: [PostMediaItem] = []

    var body: some View {
        if split {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Text("Preview")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityAddTraits(.isHeader)
                PulsePostCard(content: content, onTap: {}, onPickReaction: { _ in })
                    // A picture of the post, not a post: nothing on it opens or reacts.
                    .allowsHitTesting(false)
                    .accessibilityElement(children: .combine)
                Text("How your post will look in Pulse. It changes as you write.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, Spacing.s4)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("composePulsePreview")
            .task(id: state.photos.map(\.id)) {
                let photos = state.photos
                media = await Task.detached(priority: .utility) { PulseComposePreviewFiles.media(for: photos) }.value
            }
        }
    }

    private var content: PulsePostCardContent {
        let author = Self.author(penName: state.postAs?.chosen)
        var card = PulsePostCardContent(
            id: "composePreview",
            authorName: author.name,
            authorInitials: Self.initials(author.name),
            authorVerified: false,
            authorAvatarURL: author.avatar,
            meta: ["Just now", state.postingTargetLabel].compactMap(\.self).joined(separator: " · "),
            intent: PulseIntent.from(postType: postType),
            title: text(.title) ?? text(.recommendBusiness),
            body: text(.body) ?? "What you write shows here.",
            reaction: PulseReaction(kind: PostReactionKind(postType: postType), likeCount: 0),
            attendees: nil,
            userHasReacted: false,
            // A post under a made-up name is words only.
            media: state.postAs?.chosen == nil ? media : [],
            actions: PulsePostActions(isOwner: true)
        )
        if let penName = state.postAs?.chosen {
            card.madeUp = PulseMadeUpAuthor(penNameId: penName.id, isYou: true)
        }
        return card
    }

    private func text(_ field: PulseComposeField) -> String? {
        let value = state.fields[field]?.value.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return value.isEmpty ? nil : value
    }

    /// The made-up name while it is chosen, else the signed-in person.
    private static func author(penName: PenNameDTO?) -> (name: String, avatar: URL?) {
        if let penName {
            return (penName.name, penName.avatarURL.flatMap(URL.init(string:)))
        }
        guard case let .signedIn(user) = AuthManager.shared.state else { return ("You", nil) }
        let name = user.displayName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return (name.isEmpty ? user.username : name, user.avatarURL)
    }

    private static func initials(_ name: String) -> String {
        let letters = name.split(separator: " ").prefix(2).compactMap(\.first)
        return letters.isEmpty ? "?" : String(letters).uppercased()
    }
}

/// The draft's photos as files the card's image loader reads (`PantopusImagePipeline` reads file URLs), in the app's
/// temporary folder, named by the photo's id so each is written once.
enum PulseComposePreviewFiles {
    static func media(for photos: [PulseComposePhoto]) -> [PostMediaItem] {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("compose-preview", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return photos.compactMap { photo in
            // Stills only: a video's first frame isn't worth decoding for a preview.
            guard photo.mimeType?.hasPrefix("video") != true else { return nil }
            let url = folder.appendingPathComponent(photo.id.uuidString).appendingPathExtension("img")
            if !FileManager.default.fileExists(atPath: url.path) {
                guard (try? photo.data.write(to: url, options: .atomic)) != nil else { return nil }
            }
            return PostMediaItem(id: photo.id.uuidString, kind: .image, url: url)
        }
    }
}
