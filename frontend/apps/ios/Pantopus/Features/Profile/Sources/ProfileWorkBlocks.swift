//
//  ProfileWorkBlocks.swift
//  Pantopus
//
//  The Work tab's blocks (board 7, CONTRACT.md §3.2, §3.6): Can do counted
//  from pieces, pinned pieces with their covers, the work rings opened flat
//  with a dot per piece, the list of pieces, and Owns. Phase 1 draws what the
//  phase 1 server sends; credits and the work circle wait on the founder (9.1).
//

import SwiftUI

// MARK: - can_do

struct ProfileCanDoBlock: View {
    let title: String
    let subtitle: String?
    let skills: [ProfileSkillLineDTO]

    var body: some View {
        let most = max(1, skills.map(\.pieces).max() ?? 1)
        ProfileBlockCard {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                HStack(alignment: .firstTextBaseline) {
                    ProfileBlockTitle(title: title)
                    Spacer(minLength: Spacing.s2)
                    if let subtitle {
                        Text(subtitle).scaledFont(12).foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .padding(.bottom, 6)
                ForEach(Array(skills.enumerated()), id: \.offset) { index, skill in
                    if index > 0 { ProfileRowDivider(inset: 0) }
                    row(skill, most: most, position: index)
                }
            }
        }
    }

    @ViewBuilder
    private func row(_ skill: ProfileSkillLineDTO, most: Int, position: Int) -> some View {
        let source = skill.line.sourceLine(at: position)
        if skill.pieces > 0, let inks = skill.inks {
            VStack(alignment: .leading, spacing: 7) {
                HStack(alignment: .firstTextBaseline) {
                    Text(skill.name)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: Spacing.s2)
                    Text(skill.line.how)
                        .scaledFont(12)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                GeometryReader { proxy in
                    ProfileRecordMeter(seen: inks.seen, signed: inks.signed, said: inks.said)
                        .frame(width: proxy.size.width * CGFloat(skill.pieces) / CGFloat(most))
                }
                .frame(height: 8)
                Text(Self.mix(inks))
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .padding(.vertical, 10)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(skill.name). \(skill.line.how). \(Self.mix(inks))")
        } else {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
                Text(skill.name)
                    .profileSaidFont(source.ink == .said ? ProfileSourceType.said : ProfileSourceType.body)
                    .foregroundStyle(Theme.Color.appTextStrong)
                Spacer(minLength: Spacing.s2)
                Text(source.source)
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.trailing)
            }
            .padding(.vertical, 10)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(source.spoken)
        }
    }

    /// "4 Seen · 3 Signed · 2 Said", as the web's inkCounts writes it: the meter is never read by its line style alone.
    static func mix(_ inks: ProfileSkillLineDTO.Inks) -> String {
        [(inks.seen, ProfileInk.seen), (inks.signed, .signed), (inks.said, .said)]
            .filter { $0.0 > 0 }
            .map { "\($0.0) \($0.1.word)" }
            .joined(separator: " · ")
    }
}

// MARK: - pieces

struct ProfilePiecesBlock: View {
    let title: String?
    let block: ProfilePiecesDTO
    let context: ProfileBlockContext

    private var style: String {
        block.style
    }

    private var subtitle: String? {
        block.subtitle
    }

    private var pieces: [ProfilePieceDTO] {
        block.pieces
    }

    private var filters: [String] {
        block.filters
    }

    private var more: ProfilePageMoreDTO? {
        block.more
    }

    @State private var filter: String?

    var body: some View {
        if style == "pinned" {
            pinned
        } else {
            list
        }
    }

    private var pinned: some View {
        VStack(alignment: .leading, spacing: 10) {
            header.padding(.horizontal, 4)
            if let first = pieces.first {
                ProfilePieceCover(piece: first, large: true, context: context)
            }
            let rest = Array(pieces.dropFirst())
            if !rest.isEmpty {
                // The web's auto-fit grid under the first card: a lone piece takes the row, two share it.
                ProfileAutoFitGrid {
                    ForEach(rest) { piece in
                        ProfilePieceCover(piece: piece, large: false, context: context)
                    }
                }
                .padding(.top, Spacing.s1)
            }
        }
    }

    private var shownPieces: [ProfilePieceDTO] {
        pieces.filter { piece in
            filter == nil || piece.kind == filter
        }
    }

    private var list: some View {
        ProfileBlockCard {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                header
                if filters.count > 1 {
                    Picker("Show", selection: $filter) {
                        Text("All").tag(String?.none)
                        ForEach(filters, id: \.self) { kind in
                            Text(ProfilePieceCover.kindWord(kind) ?? kind.capitalized).tag(String?.some(kind))
                        }
                    }
                    .pickerStyle(.segmented)
                    .padding(.vertical, Spacing.s3)
                }
                ProfilePieceList(pieces: shownPieces, context: context)
                ProfileMoreLink(more: more, context: context)
            }
        }
    }

    @ViewBuilder private var header: some View {
        if title != nil || subtitle != nil {
            HStack(alignment: .firstTextBaseline) {
                if let title { ProfileBlockTitle(title: title) }
                Spacer(minLength: Spacing.s2)
                if let subtitle {
                    Text(subtitle).scaledFont(12).foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
        }
    }
}

/// A pinned piece (board 7's PieceCard): its picture with "Built · 2026" and what it holds on it, then the title and
/// how we know it. With no picture, or one that doesn't load, there is no picture box: the card reads kind and year,
/// title, ink line.
struct ProfilePieceCover: View {
    let piece: ProfilePieceDTO
    let large: Bool
    let context: ProfileBlockContext

    @State private var coverFailed = false

    static func kindWord(_ kind: String?) -> String? {
        switch kind {
        case "did": "Did"
        case "built": "Built"
        case "owns": "Owns"
        default: nil
        }
    }

    private var tag: String? {
        let parts = piece.ownerFlags + [Self.kindWord(piece.kind), piece.year.map(String.init) ?? piece.when].compactMap(\.self)
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    var body: some View {
        let source = piece.line.sourceLine(at: 0)
        Button { context.openLink(piece.opening) } label: {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                if let url = coverFailed ? nil : piece.coverURL {
                    ZStack(alignment: .bottomLeading) {
                        // The web's 3:2 (first) and 4:3 boxes; the picture fills its box and never widens it.
                        Theme.Color.appSurfaceSunken
                            .aspectRatio(large ? 3 / 2 : 4 / 3, contentMode: .fit)
                            .frame(maxWidth: .infinity)
                            .overlay { picture(url) }
                            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
                        HStack(alignment: .bottom) {
                            if let tag { ProfileCoverTag(text: tag) }
                            Spacer(minLength: 0)
                            if large, let media = ProfilePieceRow.mediaText(piece.media, kinds: [.photos, .videos]) {
                                ProfileCoverTag(text: media)
                            }
                        }
                        .padding(Spacing.s2)
                    }
                }
                VStack(alignment: .leading, spacing: 2) {
                    if coverFailed || piece.coverURL == nil, let tag {
                        Text(tag)
                            .scaledFont(12, weight: .semibold)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Text(piece.title)
                        .scaledFont(large ? 17 : 14, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        ProfileInkGlyph(ink: source.ink, size: 9)
                        Text(source.source)
                            .scaledFont(12)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(.horizontal, 4)
            }
        }
        .buttonStyle(.plain)
        .pointerCardHover(cornerRadius: Radii.xl)
        // A new cover gets its own try, whatever happened to the one before it.
        .onChange(of: piece.coverURL) { coverFailed = false }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([piece.title, tag, source.source].compactMap(\.self).joined(separator: ". "))
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("profilePiece_\(piece.id)")
    }

    /// The picture over the sunken fill while it loads; one that fails leaves the card without a picture box.
    private func picture(_ url: URL) -> some View {
        CachedAsyncImage(url: url) { phase in
            switch phase {
            case let .success(image): image.resizable().scaledToFill()
            case .failure: Theme.Color.appSurfaceSunken.onAppear { coverFailed = true }
            default: Theme.Color.appSurfaceSunken
            }
        }
        .clipped()
        .accessibilityHidden(true)
    }
}

struct ProfilePieceRow: View {
    let piece: ProfilePieceDTO
    let context: ProfileBlockContext
    /// The picture across the tile with the row's words under it (`ProfilePieceList`).
    var asTile = false

    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var coverFailed = false

    enum MediaPart {
        case photos, videos, documents, links
    }

    /// "5 photos · 1 video": what a piece holds, of the parts asked for.
    static func mediaText(
        _ media: ProfilePieceDTO.Media?,
        kinds: Set<MediaPart> = [.photos, .videos, .documents, .links]
    ) -> String? {
        guard let media else { return nil }
        let parts = [
            (media.photos, "photo", MediaPart.photos), (media.videos, "video", .videos),
            (media.documents, "document", .documents), (media.links, "link", .links)
        ]
        .filter { $0.0 > 0 && kinds.contains($0.2) }
        .map { ($0.0, $0.1) }
        .map { "\($0.0) \($0.1)\($0.0 == 1 ? "" : "s")" }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// "Hidden · Did · October 2026 · Said · In Maria's words", in the web's order: the owner's flags, the kind, when,
    /// whose piece it is ("With Maria K.", unless how already says it), then the ink and how we know it.
    private var detail: String {
        let source = piece.line.sourceLine(at: 0)
        let name = piece.with?.name?.trimmingCharacters(in: .whitespacesAndNewlines)
        let with = name.flatMap { $0.isEmpty || (source.how ?? "").contains($0) ? nil : "With \($0)" }
        return (piece.ownerFlags + [ProfilePieceCover.kindWord(piece.kind), piece.when, with, source.source].compactMap(\.self))
            .joined(separator: " · ")
    }

    /// The picture, only when there is one that loads: with none, the words start at the row's edge (the web's
    /// PieceRow).
    private var cover: URL? {
        coverFailed ? nil : piece.coverURL
    }

    /// The picture's box: a small square in a row, the pinned cards' 4:3 across a tile.
    @ViewBuilder private var pictureBox: some View {
        if asTile {
            Theme.Color.appSurfaceSunken.aspectRatio(4 / 3, contentMode: .fit).frame(maxWidth: .infinity)
        } else {
            Theme.Color.appSurfaceSunken.frame(width: 52, height: 52)
        }
    }

    private func picture(_ url: URL) -> some View {
        pictureBox
            .overlay {
                CachedAsyncImage(url: url) { phase in
                    switch phase {
                    case let .success(image): image.resizable().scaledToFill()
                    case .failure: Color.clear.onAppear { coverFailed = true }
                    default: Color.clear
                    }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: asTile ? Radii.xl : 10, style: .continuous))
            .accessibilityHidden(true)
    }

    private func words(_ source: ProfileSourceLine) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(piece.title)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                ProfileInkGlyph(ink: source.ink, size: 9)
                Text(detail)
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    var body: some View {
        let source = piece.line.sourceLine(at: 0)
        Button { context.openLink(piece.opening) } label: {
            Group {
                if asTile {
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        if let cover { picture(cover) }
                        words(source).frame(maxWidth: .infinity, alignment: .leading)
                    }
                } else if typeSize.isAccessibilitySize, let cover {
                    // The words get the full width: the small picture sits on its own line above them.
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        HStack {
                            picture(cover)
                            Spacer(minLength: 0)
                            Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                        }
                        words(source)
                    }
                } else {
                    HStack(spacing: Spacing.s3) {
                        if let cover { picture(cover) }
                        words(source).frame(maxWidth: .infinity, alignment: .leading)
                        Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                    }
                }
            }
            .padding(.vertical, asTile ? 0 : Spacing.s3)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerRowHoverPastEdges(vertical: asTile ? Spacing.s2 : 0, cornerRadius: asTile ? Radii.xl : Radii.md)
        // As the cover card: a new cover gets its own try.
        .onChange(of: piece.coverURL) { coverFailed = false }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([piece.title, detail].joined(separator: ". "))
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("profilePiece_\(piece.id)")
    }
}

// MARK: - owns

struct ProfileOwnsBlock: View {
    let title: String
    let lines: [ProfileOwnsLineDTO]
    let context: ProfileBlockContext

    var body: some View {
        ProfileBlockCard(padded: false) {
            ProfileBlockTitle(title: title)
                .padding(.horizontal, Spacing.s4)
                .padding(.top, 14)
                .padding(.bottom, 2)
            ForEach(Array(lines.enumerated()), id: \.offset) { index, item in
                if index > 0 { ProfileRowDivider() }
                let source = item.line.sourceLine(at: index)
                let row = HStack(spacing: Spacing.s3) {
                    badge(item.badge)
                    VStack(alignment: .leading, spacing: 2) {
                        // A Said line ("Tools she brings") is the person's own words, in their serif (board 7).
                        if source.ink == .said {
                            Text(item.line.text)
                                .profileSaidFont(15)
                                .foregroundStyle(Theme.Color.appTextStrong)
                                .fixedSize(horizontal: false, vertical: true)
                        } else {
                            Text(item.line.text)
                                .scaledFont(14, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            ProfileInkGlyph(ink: source.ink, size: 9)
                            Text(source.source)
                                .scaledFont(12)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if item.line.link != nil {
                        Icon(.chevronRight, size: 18, color: Theme.Color.appTextMuted)
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s3)
                .contentShape(Rectangle())
                if let link = item.line.link {
                    Button { context.openLink(link) } label: { row }
                        .buttonStyle(.plain)
                        .pointerRowHover()
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(source.spoken)
                        .accessibilityAddTraits(.isButton)
                } else {
                    row.accessibilityElement(children: .ignore).accessibilityLabel(source.spoken)
                }
            }
            Color.clear.frame(height: Spacing.s1)
        }
    }

    private func badge(_ badge: ProfileOwnsLineDTO.Badge?) -> some View {
        ZStack {
            RoundedRectangle(cornerRadius: 9, style: .continuous).fill(Theme.Color.businessBg)
            if let url = badge?.pictureURL.flatMap(URL.init(string:)) {
                CachedAsyncImage(url: url) { phase in
                    if let image = phase.image { image.resizable().scaledToFill() } else { Color.clear }
                }
                .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
            } else if let initials = badge?.initials {
                Text(initials).scaledFont(13, weight: .bold).foregroundStyle(Theme.Color.business)
            } else {
                Icon(.badgeCheck, size: 18, color: Theme.Color.business)
            }
        }
        .frame(width: 36, height: 36)
        .accessibilityHidden(true)
    }
}

extension ProfilePieceDTO {
    /// Where a tap opens it: on this page, or on its owner's when it is theirs ("With Maria Kovács").
    var opening: ProfilePageLinkDTO {
        if case let .piece(id, owner?) = line.link { return .piece(id: id, owner: owner) }
        if let with, let owner = with.userId ?? with.username { return .piece(id: id, owner: owner) }
        return .piece(id: id)
    }
}
