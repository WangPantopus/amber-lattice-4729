//
//  PulseComposePreview.swift
//  Pantopus
//
//  The post being written, as Pulse will show it, beside the composer on a big screen (founder, 2026-12-20: the
//  iPhone Duo and iPad screens are "there for a reason ... not the same as iPhone simply"). `FormShell.livePreview`
//  puts it beside the fields in a column of its own, so typing never scrolls it away. Phones and narrow windows never
//  make it: the composer is as before.
//

import SwiftUI

extension FormShell {
    /// The post beside the composer's fields, once there is one to show: an edit's words are read first.
    func showingPost(of viewModel: PulseComposeViewModel) -> Self {
        viewModel.prefillState == .ready ? livePreview { PulseComposePreview(viewModel: viewModel) } : self
    }
}

/// The draft as a Pulse card, drawn by Pulse's own card from what the composer sends (`buildRequest`), so a rating, a
/// "Last seen" line, an event's time and a quoted post stand where the feed puts them.
struct PulseComposePreview: View {
    let viewModel: PulseComposeViewModel
    /// The card on screen. It follows the draft once the typing pauses, so a key press doesn't draw it again.
    @State private var shown: PulsePostCardContent?
    /// The draft's photos as files the card can load, made off the main thread when the photos change.
    @State private var media: [PostMediaItem] = []
    @State private var files = PulseComposePreviewFiles()

    var body: some View {
        let draft = content
        let card = shown ?? draft
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("Preview")
                .pantopusTextStyle(.small)
                .fontWeight(.semibold)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
            PulseComposePreviewCard(content: card)
                .equatable()
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                // A picture of the post, not a post: nothing on it opens or reacts, by touch, keyboard or VoiceOver.
                .allowsHitTesting(false)
                .focusable(false)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Self.spoken(card))
                .accessibilityIdentifier("composePulsePreviewCard")
            Text("How your post will look in Pulse. It changes as you write.")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("composePulsePreview")
        .task(id: draft) {
            if shown != nil { try? await Task.sleep(for: .milliseconds(150)) }
            // A newer draft started its own task.
            guard !Task.isCancelled else { return }
            shown = draft
        }
        .task(id: viewModel.photos.map(\.id)) {
            let photos = viewModel.photos
            let files = files
            let items = await Task.detached(priority: .utility) { files.media(for: photos) }.value
            // A newer set of photos started its own task: this one's list is out of date.
            guard !Task.isCancelled else { return }
            media = items
        }
        // The copies are only for this preview: none stay once it closes.
        .onDisappear { [files] in
            Task.detached(priority: .utility) { files.removeAll() }
        }
    }

    private var content: PulsePostCardContent {
        let request = viewModel.buildRequest()
        let state = viewModel.contentState
        let penName = state.postAs?.chosen
        let author = Self.author(penName: penName)
        let intent = PulseIntent.from(postType: request.postType)
        let isEmpty = request.content.isEmpty && request.title == nil
        let place = Self.place(for: request, state: state)
        var card = PulsePostCardContent(
            id: "composePreview",
            authorName: author.name,
            authorInitials: Self.initials(author.name),
            authorVerified: false,
            authorAvatarURL: author.avatar,
            meta: ["Just now", place].compactMap(\.self).joined(separator: " · "),
            intent: intent,
            title: request.title,
            body: isEmpty ? "What you write shows here." : request.content,
            event: PulseEventDetails(
                postType: request.postType,
                startsAt: request.eventDate,
                endsAt: request.eventEndDate,
                venue: request.eventVenue
            ),
            reaction: PulseReaction(kind: PostReactionKind(postType: request.postType), likeCount: 0),
            attendees: nil,
            userHasReacted: false,
            // A post under a made-up name is words only.
            media: penName == nil ? media : [],
            actions: PulsePostActions(isOwner: true),
            chipLabel: intent.chipLabel(lostFoundType: request.lostFoundType),
            quoted: state.quoted
        )
        if let penName {
            card.madeUp = PulseMadeUpAuthor(penNameId: penName.id, isYou: true)
        }
        return card
    }

    /// "Preview. Ana Lopez. Porch light. It's been out since Monday."
    private static func spoken(_ card: PulsePostCardContent) -> String {
        var parts = ["Preview", card.authorName, card.title ?? "", card.body, card.event?.when ?? "", card.event?.place ?? ""]
        if !card.media.isEmpty { parts.append("\(card.media.count) attached \(card.media.count == 1 ? "photo" : "photos")") }
        if let quoted = card.quoted { parts.append(quoted.spoken) }
        return parts.filter { !$0.isEmpty }.joined(separator: ". ")
    }

    /// The place other people will read on the post, by the server's rule (`placeLabelForOthers`,
    /// `backend/services/feedService.js`): the place the person picked, but a Home post says where the home is, a
    /// made-up name's post drops the picked place, and a street address gives way to its area.
    private static func place(for request: PostCreateRequest, state: PulseComposeContentState) -> String? {
        guard request.postAs != "home", state.postAs?.chosen == nil, let picked = state.selectedPlaceTag?.name else {
            return state.postingTargetLabel
        }
        // A house number and then a word ("4014 Tacoma Court"), as the server reads one.
        let isStreetAddress = picked.range(of: #"^\s*\d+[A-Za-z]?(-\d+)?\s+\S"#, options: .regularExpression) != nil
        return isStreetAddress ? state.skyArea : picked
    }

    /// The made-up name while it is chosen, else the signed-in person: Pulse names them whichever identity posts.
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

/// Pulse's card, drawn again only when what it shows changes: looking for links in the words is most of its work.
private struct PulseComposePreviewCard: View, Equatable {
    let content: PulsePostCardContent

    var body: some View {
        PulsePostCard(content: content, onTap: {}, onPickReaction: { _ in })
    }
}

/// The draft's photos as files the card's image loader reads (`PantopusImagePipeline` reads file URLs), in the app's
/// temporary folder, named by the photo's id so each is written once. Every preview has a folder of its own, so two
/// composers open at once never remove each other's copies, and empties it when it closes.
struct PulseComposePreviewFiles {
    private let id = UUID().uuidString

    private static let root = FileManager.default.temporaryDirectory.appendingPathComponent("compose-preview", isDirectory: true)

    /// Copies an earlier run of the app left (it was closed with a composer open), cleared before this run's first.
    private static let clearedEarlierRuns: Void = {
        try? FileManager.default.removeItem(at: root)
    }()

    private var folder: URL {
        Self.root.appendingPathComponent(id, isDirectory: true)
    }

    func media(for photos: [PulseComposePhoto]) -> [PostMediaItem] {
        // Stills only: a video's first frame isn't worth decoding for a preview, and a PDF isn't a picture.
        let stills = photos.filter { $0.mimeType.map { $0.hasPrefix("image/") } ?? true }
        guard !stills.isEmpty else { return [] }
        _ = Self.clearedEarlierRuns
        let manager = FileManager.default
        try? manager.createDirectory(at: folder, withIntermediateDirectories: true)
        return stills.compactMap { photo in
            let url = folder.appendingPathComponent(photo.id.uuidString).appendingPathExtension("img")
            if !manager.fileExists(atPath: url.path) {
                guard (try? photo.data.write(to: url, options: .atomic)) != nil else { return nil }
            }
            return PostMediaItem(id: photo.id.uuidString, kind: .image, url: url)
        }
    }

    func removeAll() {
        try? FileManager.default.removeItem(at: folder)
    }
}
