//
//  PulseComposePreview.swift
//  Pantopus
//
//  The post being written, as Pulse will show it to other people, beside the composer on a big screen (founder,
//  2026-12-20: the iPhone Duo and iPad screens are "there for a reason ... not the same as iPhone simply").
//  `FormShell.livePreview` puts it beside the fields in a column of its own, so typing never scrolls it away. Over it
//  stands who gets to see the post. Phones and narrow windows never make it: the composer is as before.
//

import SwiftUI
import UniformTypeIdentifiers

extension FormShell {
    /// The post beside the composer's fields. An edit has it from the start, with placeholders until its post is read:
    /// a preview added later would build the fields anew. A post that can't be read has none, and nothing typed to lose.
    /// `isShown` is true while the preview is on screen: what stands in it needn't stand in the form too.
    func showingPost(of viewModel: PulseComposeViewModel, isShown: Binding<Bool>) -> Self {
        if case .error = viewModel.prefillState { return self }
        return livePreview {
            PulseComposePreview(viewModel: viewModel)
                .onAppear { isShown.wrappedValue = true }
                .onDisappear { isShown.wrappedValue = false }
        }
    }
}

/// The draft as a Pulse card, drawn by Pulse's own card from what the composer sends (`buildRequest`) and what other
/// people read around it (`previewFacts`), so a rating, a "Last seen" line, an event's time and a quoted post stand where
/// the feed puts them. Its words are there in full, where a list cuts them: nowhere else can the whole post be read
/// before it goes out.
struct PulseComposePreview: View {
    let viewModel: PulseComposeViewModel
    /// The card on screen. It follows the draft once the typing pauses, so a key press doesn't draw it again.
    @State private var shown: PulsePostCardContent?
    /// The draft's attachments as files the card can load, made off the main thread when they change.
    @State private var media: [PostMediaItem] = []
    /// Where those files are: a folder of this preview's own, kept as long as the preview is and gone with it.
    @State private var files: PulseComposePreviewFiles?

    var body: some View {
        let isLoading = viewModel.prefillState == .loading
        let isReinvented = PulseReinventedFlags.shared.isOn
        let request = viewModel.buildRequest()
        let facts = viewModel.previewFacts(for: request)
        let draft = content(of: request, facts: facts)
        let card = shown ?? draft
        VStack(alignment: .leading, spacing: Spacing.s3) {
            // Over the card: a long post or the keyboard never hides the last thing to check before Post.
            if isLoading || facts.reach != nil {
                heading("Who sees it")
                if let reach = facts.reach, !isLoading {
                    PulseComposeReachCard(reach: reach)
                } else {
                    Shimmer(height: 64, cornerRadius: Radii.lg)
                }
                Spacer().frame(height: Spacing.s1)
            }
            heading("Preview")
            Group {
                if isLoading {
                    FeedSkeletonCard(withTitle: true, edgeToEdge: true)
                } else {
                    PulseComposePreviewCard(
                        content: card,
                        isCoverPlaced: viewModel.postLayersNow?.fields() != nil,
                        isReinvented: isReinvented
                    )
                    .equatable()
                    // A picture of the post, not a post: nothing on it opens or reacts, by touch, keyboard or VoiceOver.
                    .allowsHitTesting(false)
                    .focusable(false)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(Self.spoken(card, isReinvented: isReinvented))
                    .accessibilityIdentifier("composePulsePreviewCard")
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            Text("How your post will look in Pulse. In the list, only its first lines show.")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("composePulsePreview")
        .task { await viewModel.loadPublicProfile() }
        .task(id: draft) {
            // The form isn't the post yet.
            guard !isLoading else { return }
            if shown != nil { try? await Task.sleep(for: .milliseconds(150)) }
            // A newer draft started its own task.
            guard !Task.isCancelled else { return }
            shown = draft
        }
        .task(id: viewModel.photos.map(\.id)) {
            let folder = files ?? PulseComposePreviewFiles()
            files = folder
            let items = await folder.media(for: viewModel.photos)
            // A newer set of photos started its own task: this one's list is out of date.
            guard !Task.isCancelled else { return }
            media = items
        }
    }

    private func heading(_ words: String) -> some View {
        Text(words)
            .pantopusTextStyle(.small)
            .fontWeight(.semibold)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .accessibilityAddTraits(.isHeader)
    }

    private func content(of request: PostCreateRequest, facts: PulseComposePostFacts) -> PulsePostCardContent {
        let penName = viewModel.contentState.postAs?.chosen
        let author = author(facts: facts, penName: penName)
        let intent = PulseIntent.from(postType: request.postType)
        let isEmpty = request.content.isEmpty && request.title == nil
        // The line others read, in the feed's order (`PulseFeedViewModel.metaString`).
        let meta: [String?] = [
            penName == nil ? nil : "Verified home nearby",
            facts.postedAt.map(PulseFeedViewModel.relative(timestamp:)) ?? "Just now",
            facts.note,
            facts.place
        ]
        let reaction = facts.reaction ?? Self.noReaction(postType: request.postType)
        var card = PulsePostCardContent(
            id: Self.cardId,
            authorName: author.name,
            authorInitials: PulseFeedViewModel.initials(from: author.name),
            authorVerified: false,
            authorAvatarURL: author.photo,
            meta: meta.compactMap(\.self).joined(separator: " · "),
            intent: intent,
            title: request.title,
            body: isEmpty ? "What you write shows here." : request.content,
            event: PulseEventDetails(
                postType: request.postType,
                startsAt: request.eventDate,
                endsAt: request.eventEndDate,
                venue: request.eventVenue
            ),
            reaction: reaction,
            attendees: intent == .event
                ? PulseAttendeeStrip(avatars: [], goingCount: reaction.likeCount, userIsGoing: false)
                : nil,
            userHasReacted: false,
            // A post under a made-up name is words only.
            media: penName == nil ? facts.media + media : [],
            commentCount: facts.commentCount,
            actions: PulsePostActions(isSolved: facts.isSolved, isOwner: true),
            chipLabel: intent.chipLabel(lostFoundType: request.lostFoundType),
            quoted: facts.quoted
        )
        if let penName {
            card.madeUp = PulseMadeUpAuthor(penNameId: penName.id, isYou: true)
        }
        card.postKind = facts.postKind ?? ReinventedPostKind(postType: request.postType)
        card.postKind.lostFoundType = request.lostFoundType
        if let safetyAlertKind = request.safetyAlertKind { card.postKind.safetyAlertKind = safetyAlertKind }
        return card
    }

    private static let cardId = "composePreview"

    /// A post nobody has seen yet: Going on an event, else the new Pulse's signals or today's emoji.
    private static func noReaction(postType: String?) -> PulseReaction {
        var reaction = PulseReaction(kind: PostReactionKind(postType: postType), likeCount: 0)
        if reaction.kind == .emoji, PulseReinventedFlags.shared.isOn {
            reaction.signals = PostSignals(postId: cardId, signals: [], userSignal: nil)
        }
        return reaction
    }

    /// Whose name and photo other people see on the post: the made-up name while it is chosen, a saved post's author, or
    /// the person's own as others know them. "You" until that is read: never the account's name, which stays private.
    private func author(facts: PulseComposePostFacts, penName: PenNameDTO?) -> (name: String, photo: URL?) {
        if let penName {
            return (penName.name, penName.avatarURL.flatMap(URL.init(string:)))
        }
        if let name = facts.authorName { return (name, facts.authorPhoto) }
        guard let profile = viewModel.publicProfile else { return ("You", nil) }
        return (profile.displayName, profile.avatarUrl.flatMap(URL.init(string:)))
    }

    /// "Preview. Question · no answers yet. Ana Lopez. Just now · Camas, WA. Porch light. It's been out since Monday."
    private static func spoken(_ card: PulsePostCardContent, isReinvented: Bool) -> String {
        let kind = isReinvented ? ReinventedPulseList.status(of: card) : card.chipLabel
        var parts = ["Preview", kind, card.authorName, card.meta, card.title ?? "", card.body]
        parts += [card.event?.when ?? "", card.event?.place ?? ""]
        if !card.media.isEmpty {
            let areStills = card.media.allSatisfy { $0.kind == .image || $0.kind == .livePhoto }
            let noun = areStills ? "photo" : "file"
            parts.append("\(card.media.count) attached \(card.media.count == 1 ? noun : noun + "s")")
        }
        if let quoted = card.quoted { parts.append(quoted.spoken) }
        return parts.filter { !$0.isEmpty }.joined(separator: ". ")
    }
}

/// Pulse's card, drawn again only when what it shows changes: looking for links in the words is most of its work. It has
/// the feed's own controls, which do nothing here.
private struct PulseComposePreviewCard: View, Equatable {
    let content: PulsePostCardContent
    /// Something is placed on the first photo (Stamp, Play, Illuminate): the new Pulse marks that photo.
    let isCoverPlaced: Bool
    /// The new Pulse says the kind in a line over the card, which has no chip and no ⋯, and draws a border around both
    /// (`ReinventedPulseList`).
    let isReinvented: Bool

    var body: some View {
        let nothing: @MainActor () -> Void = {}
        VStack(alignment: .leading, spacing: Spacing.s0) {
            if isReinvented {
                Text(ReinventedPulseList.status(of: content))
                    .pulseFont(12.5, weight: .bold)
                    .foregroundStyle(Theme.Color.primaryTint)
                    .padding(.horizontal, Spacing.s3)
                    .padding(.top, Spacing.s3)
            }
            PulsePostCard(
                content: content,
                showsKind: !isReinvented,
                showsAllWords: true,
                onTap: nothing,
                onPickReaction: { _ in },
                onRSVP: content.attendees == nil ? nil : nothing,
                onOverflow: isReinvented ? nil : nothing,
                onToggleSave: nothing,
                onToggleRepost: nothing
            )
            .environment(
                \.postMediaCover,
                isCoverPlaced ? PostMediaCover(postId: content.id, authorId: "", placed: true) : nil
            )
        }
        .background(Theme.Color.appSurface)
        .overlay {
            if isReinvented {
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1)
            }
        }
    }
}

/// "People near Camas, WA", with what the map shows of the place, where else the post stands and who can open it.
private struct PulseComposeReachCard: View {
    let reach: PulseComposeReach

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            Icon(reach.icon, size: 20, strokeWidth: 2, color: Theme.Color.primaryTint)
            VStack(alignment: .leading, spacing: 2) {
                Text(reach.who)
                    .pantopusTextStyle(.small)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text(reach.detail)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("composePulsePreviewReach")
    }
}

/// The draft's attachments as files the card's own tiles read (`PantopusImagePipeline` reads file URLs), in the app's
/// temporary folder, named by the attachment's id so each is written once. Every preview has a folder of its own, so two
/// composers open at once never remove each other's copies, and the folder goes when its preview does.
private actor PulseComposePreviewFiles {
    private static let root = FileManager.default.temporaryDirectory.appendingPathComponent("compose-preview", isDirectory: true)

    /// Copies an earlier run of the app left (it was closed with a composer open), cleared before this run's first.
    private static let clearedEarlierRuns: Void = {
        try? FileManager.default.removeItem(at: root)
    }()

    private let folder = PulseComposePreviewFiles.root.appendingPathComponent(UUID().uuidString, isDirectory: true)

    deinit {
        let folder = folder
        Task.detached(priority: .utility) { try? FileManager.default.removeItem(at: folder) }
    }

    func media(for photos: [PulseComposePhoto]) -> [PostMediaItem] {
        guard !photos.isEmpty else { return [] }
        _ = Self.clearedEarlierRuns
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return photos.compactMap { item(for: $0) }
    }

    /// One attachment as the feed's grid draws it. Only what its tile reads is written: a photo's still, and a video,
    /// whose tile takes its first frame from it. A PDF's tile has no picture, and a Live Photo's clip plays only when held,
    /// which nothing here can be.
    private func item(for photo: PulseComposePhoto) -> PostMediaItem? {
        let id = photo.id.uuidString
        let type = photo.mimeType.flatMap { UTType(mimeType: $0) } ?? .image
        if type.conforms(to: .pdf) {
            return PostMediaItem(id: id, kind: .document, url: folder.appendingPathComponent("\(id).pdf"))
        }
        if type.conforms(to: .movie) {
            // A video is read by its extension.
            return copy(photo.data, to: "\(id).\(type.preferredFilenameExtension ?? "mp4")").map {
                PostMediaItem(id: id, kind: .video, url: $0)
            }
        }
        guard let still = copy(photo.data, to: "\(id).img") else { return nil }
        let isLive = photo.liveVideo != nil
        return PostMediaItem(
            id: id,
            kind: isLive ? .livePhoto : .image,
            url: still,
            liveVideoURL: isLive ? folder.appendingPathComponent("\(id).mp4") : nil
        )
    }

    /// The person's own photo: like the app's other copies, it can't be read while the phone is locked.
    private func copy(_ data: Data, to name: String) -> URL? {
        let url = folder.appendingPathComponent(name)
        if !FileManager.default.fileExists(atPath: url.path) {
            guard (try? data.write(to: url, options: [.atomic, .completeFileProtection])) != nil else { return nil }
        }
        return url
    }
}
