//
//  ProfilePieceSheet.swift
//  Pantopus
//
//  One piece of work, opened from Work (board 8; `GET …/piece/:id`, CONTRACT.md §5 and P2.2): its pictures and
//  video, kind, month and city, the person's own words, how we know it (each source its own line), the skills it
//  shows, what is attached (a video plays, a document opens as the app opens documents, a link is a card of words),
//  and what the person who hired them wrote. A piece that isn't there for this viewer closes the sheet. It opens in
//  a sheet with its own navigation stack, so it opens from every place the profile does (DECISIONS, phase 2).
//

import SwiftUI
import UniformTypeIdentifiers

struct ProfilePieceSheet: View {
    let model: ProfilePageModel
    /// Your own piece: Change (the editor, pushed in this sheet's own stack) and who sees it.
    var isOwner = false
    /// Opening a person named on the piece, from the page around the sheet.
    var onOpenLink: ((ProfilePageLinkDTO) -> Void)?
    let onClose: () -> Void

    @State private var changing: String?

    @Environment(\.openURL) private var openURL
    /// The gallery opened full screen, from this item.
    @State private var viewing: ProfilePieceViewing?
    @State private var documentURL: URL?
    @State private var openingDocument: String?
    @State private var documentFailed = false
    /// The sheet's width: on a page-sized sheet (an iPad) the gallery sits left of the words, else above them.
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var typeSize
    private var sideBySide: Bool {
        WideLayout.splits(width: width, dynamicTypeSize: typeSize)
    }

    /// The page's margin beside the two sides, as on every page of two columns.
    private var margin: CGFloat {
        WideLayout.margin(in: width)
    }

    private var sideWidth: CGFloat {
        max(0, (width - 2 * margin - WideLayout.gap) / 2)
    }

    /// The gallery and the words beside it, or one over the other, `spacing` apart.
    private func halves(spacing: CGFloat) -> AnyLayout {
        sideBySide
            ? AnyLayout(HStackLayout(alignment: .top, spacing: WideLayout.gap))
            : AnyLayout(VStackLayout(alignment: .leading, spacing: spacing))
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                if let piece = model.openedPiece?.piece {
                    content(piece)
                } else {
                    skeleton
                }
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .wideColumnsScreen() // Side by side the sheet's whole width is used; else the profile's column.
            .profileColumn()
            .background(Theme.Color.appBg)
            .navigationTitle("Piece")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", action: onClose)
                }
                if isOwner, let piece = model.openedPiece?.piece {
                    ToolbarItem(placement: .primaryAction) {
                        Button("Change") { changing = piece.summary.id }
                            .accessibilityIdentifier("profilePieceChange")
                    }
                }
            }
            .closesOnEscape(perform: onClose)
            .navigationDestination(item: $changing) { pieceId in
                ProfilePieceEditor(start: .change(pieceId: pieceId)) { outcome in
                    changing = nil
                    if case .removed = outcome { onClose() }
                }
                .pushedPage(pieceId)
            }
        }
        .accessibilityIdentifier("profilePieceSheet")
        .fullScreenCover(item: $viewing) { viewing in
            MediaViewerView(items: viewing.items, startIndex: viewing.start)
        }
        .quickLookPreview($documentURL)
        .alert("Couldn't open that document", isPresented: $documentFailed) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("Check your connection and try again.")
        }
    }

    private var skeleton: some View {
        let layout = halves(spacing: Spacing.s3)
        let height = sideBySide ? ProfilePieceGallery.besideHeight(sideWidth) : 290
        return layout {
            Shimmer(height: height, cornerRadius: sideBySide ? Radii.xl : 0)
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Shimmer(width: 220, height: 24, cornerRadius: Radii.sm)
                Shimmer(height: 14, cornerRadius: Radii.sm)
                Shimmer(height: 14, cornerRadius: Radii.sm)
            }
            .padding(.horizontal, sideBySide ? Spacing.s0 : Spacing.s4)
        }
        .padding(.horizontal, sideBySide ? margin : Spacing.s0)
        .padding(.top, sideBySide ? Spacing.s4 : Spacing.s0)
        .accessibilityHidden(true)
    }

    private func content(_ piece: ProfilePieceReadDTO.Piece) -> some View {
        let summary = piece.summary
        let shown = piece.attachments.filter { $0.kind == "photo" || $0.kind == "video" }
        let others = piece.attachments.filter { $0.kind != "photo" }
        // Side by side: the gallery at its side's width and the words beside it. The same two views either way, so the
        // chosen picture stays.
        let layout = halves(spacing: Spacing.s4)
        return layout {
            ProfilePieceGallery(summary: summary, items: shown, besideWidth: sideBySide ? sideWidth : nil) { index in
                viewing = ProfilePieceViewing(items: shown.compactMap(Self.mediaItem), start: index)
            }
            .frame(width: sideBySide ? sideWidth : nil)
            VStack(alignment: .leading, spacing: Spacing.s4) {
                heading(piece)
                if !piece.howWeKnow.isEmpty {
                    ProfileBlockCard {
                        ProfileBlockTitle(title: "How we know").padding(.bottom, Spacing.s3)
                        VStack(alignment: .leading, spacing: 14) {
                            ForEach(Array(piece.howWeKnow.enumerated()), id: \.offset) { index, line in
                                ProfileInkLineView(line: line.sourceLine(at: index))
                            }
                        }
                    }
                }
                if !piece.credits.isEmpty {
                    ProfileWhoWasOnIt(
                        piece: piece,
                        ownerName: ownerName,
                        ownerPortrait: model.openedPieceOwner == nil ? model.content?.header.portraitURL : nil,
                        onThisProfile: model.openedPieceOwner == nil,
                        onOpenPerson: onOpenLink.map { open in
                            { party in open(.profile(userId: party.userId, username: party.username)) }
                        }
                    )
                }
                if !piece.showsCan.isEmpty {
                    skills(piece.showsCan, firstName: model.content?.header.firstName)
                }
                if !others.isEmpty || !piece.links.isEmpty {
                    attached(others: others, links: piece.links, shown: shown)
                }
                ForEach(Array(piece.written.enumerated()), id: \.offset) { index, line in
                    ProfilePieceWritten(line: line, position: index)
                }
            }
            .padding(.horizontal, sideBySide ? Spacing.s0 : Spacing.s4)
            .padding(.bottom, Spacing.s6)
        }
        .padding(.horizontal, sideBySide ? margin : Spacing.s0)
        .padding(.top, sideBySide ? Spacing.s4 : Spacing.s0)
    }

    // MARK: Heading

    private func heading(_ piece: ProfilePieceReadDTO.Piece) -> some View {
        let summary = piece.summary
        return VStack(alignment: .leading, spacing: Spacing.s3) {
            let chips = [summary.when, summary.place].compactMap(\.self)
            if ProfilePieceCover.kindWord(summary.kind) != nil || !chips.isEmpty {
                ProfileWrapLayout(spacing: Spacing.s2) {
                    if let kind = ProfilePieceCover.kindWord(summary.kind) {
                        ProfilePieceChip(text: kind, tinted: true)
                    }
                    ForEach(chips, id: \.self) { ProfilePieceChip(text: $0, tinted: false) }
                }
                .accessibilityElement(children: .combine)
            }
            Text(summary.title)
                .scaledFont(24, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            if isOwner, let seenBy = Self.whoSees(summary) {
                HStack(spacing: 6) {
                    Icon(summary.draft || summary.hidden ? .eyeOff : .eye, size: 14, color: Theme.Color.appTextSecondary)
                    Text(seenBy).scaledFont(13, weight: .semibold).foregroundStyle(Theme.Color.appTextStrong)
                }
                .accessibilityElement(children: .combine)
            }
            if piece.howWeKnow.isEmpty, piece.description == nil {
                let source = summary.line.sourceLine(at: 0)
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    ProfileInkGlyph(ink: source.ink, size: 9)
                    Text(source.source)
                        .scaledFont(ProfileSourceType.how)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(source.source)
            }
            if let description = piece.description {
                let line = description.sourceLine(at: 0)
                VStack(alignment: .leading, spacing: 6) {
                    Text(line.text)
                        .profileSaidFont(17)
                        .foregroundStyle(Theme.Color.appTextStrong)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(line.source)
                        .scaledFont(ProfileSourceType.how)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(line.spoken)
            }
        }
        .padding(.top, Spacing.s1)
    }

    // MARK: Skills

    private func skills(_ names: [String], firstName: String?) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ProfileBlockTitle(title: firstName.map { "Shows \($0) can" } ?? "Shows they can").padding(.horizontal, 4)
            ProfileWrapLayout(spacing: Spacing.s2) {
                ForEach(names, id: \.self) { ProfilePieceChip(text: $0, tinted: true) }
            }
            .accessibilityElement(children: .combine)
        }
    }

    // MARK: Attached

    private func attached(
        others: [ProfilePieceReadDTO.Attachment],
        links: [ProfilePieceReadDTO.LinkCard],
        shown: [ProfilePieceReadDTO.Attachment]
    ) -> some View {
        ProfileBlockCard(padded: false) {
            ProfileBlockTitle(title: "Attached")
                .padding(.horizontal, Spacing.s4)
                .padding(.top, 14)
                .padding(.bottom, Spacing.s1)
            ForEach(Array(others.enumerated()), id: \.offset) { index, item in
                if index > 0 { ProfileRowDivider() }
                ProfilePieceAttachmentRow(item: item, opening: openingDocument == item.url) {
                    open(item, shown: shown)
                }
            }
            if !links.isEmpty {
                VStack(spacing: Spacing.s3) {
                    ForEach(Array(links.enumerated()), id: \.offset) { _, card in
                        ProfileLinkCardView(card: card) { url in openURL(url) }
                    }
                }
                .padding(.horizontal, Spacing.s3)
                .padding(.top, others.isEmpty ? Spacing.s1 : Spacing.s2)
            }
            Color.clear.frame(height: Spacing.s3)
        }
    }

    private func open(_ item: ProfilePieceReadDTO.Attachment, shown: [ProfilePieceReadDTO.Attachment]) {
        switch item.kind {
        case "video":
            let items = shown.compactMap(Self.mediaItem)
            let start = shown.firstIndex { $0.url == item.url } ?? 0
            viewing = ProfilePieceViewing(items: items, start: start)
        default:
            guard openingDocument == nil else { return }
            openingDocument = item.url
            Task {
                defer { openingDocument = nil }
                do {
                    // The type from the file's own name, so the document opens as what it is (a PDF, a sheet).
                    let ext = URL(string: item.url)?.pathExtension ?? ""
                    documentURL = try await ChatMediaURL.download(
                        raw: item.url,
                        filename: item.title ?? "Document",
                        mimeType: UTType(filenameExtension: ext)?.preferredMIMEType
                    )
                } catch {
                    documentFailed = true
                }
            }
        }
    }

    /// The piece's owner: this page's person, or whose it is when it is another person's ("With Maria Kovács").
    private var ownerName: String {
        if model.openedPieceOwner != nil { return model.openedPieceOwnerName ?? "" }
        return model.content?.header.name ?? ""
    }

    /// "Who sees it: People on Pantopus", or that only you do (a draft, a hidden piece).
    static func whoSees(_ summary: ProfilePieceDTO) -> String? {
        if summary.draft { return "A draft: only you see it" }
        if summary.hidden { return "Hidden: only you see it" }
        guard let audience = summary.audience.flatMap(ProfilePieceEditorModel.Audience.init(rawValue:)) else { return nil }
        return "Who sees it: \(audience.words)"
    }

    static func mediaItem(_ item: ProfilePieceReadDTO.Attachment) -> PostMediaItem? {
        guard let url = URL(string: item.url) else { return nil }
        return PostMediaItem(
            id: item.id ?? item.url,
            kind: item.kind == "video" ? .video : .image,
            url: url,
            thumbnailURL: item.thumbnailURL.flatMap(URL.init(string:))
        )
    }
}

/// The gallery opened full screen.
struct ProfilePieceViewing: Identifiable {
    let id = UUID()
    let items: [PostMediaItem]
    let start: Int
}

// MARK: - Attached rows and link cards

/// A video (plays on the piece) or a document (opens as the app opens documents).
private struct ProfilePieceAttachmentRow: View {
    let item: ProfilePieceReadDTO.Attachment
    let opening: Bool
    let onOpen: () -> Void

    private var title: String {
        item.title ?? (item.kind == "video" ? "Video" : "Document")
    }

    private var detail: String? {
        item.detail.flatMap { $0 == title ? nil : $0 }
    }

    var body: some View {
        let video = item.kind == "video"
        Button(action: onOpen) {
            HStack(spacing: Spacing.s3) {
                ZStack {
                    if video {
                        ProfileVideoBackdrop(url: item.thumbnailURL.flatMap(URL.init(string:)))
                        ProfilePlayMark(size: 24)
                    } else {
                        Theme.Color.appSurfaceSunken
                        Icon(.fileText, size: 22, color: Theme.Color.appTextSecondary)
                    }
                }
                .frame(width: 64, height: 48)
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    if let detail {
                        Text(detail).scaledFont(12).foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if opening {
                    ProgressView()
                } else if !video {
                    Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerRowHover()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([title, detail].compactMap(\.self).joined(separator: ". "))
        .accessibilityHint(video ? "Plays it" : "Opens it")
        .accessibilityAddTraits(.isButton)
    }
}
