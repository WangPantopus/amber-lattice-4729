//
//  ReinventedAtlasPosts.swift
//  Pantopus
//
//  My Atlas → Posts (the original Pulse beside Moments), as the web's (`AtlasPosts.tsx`): the posts this person
//  published and the posts they saved, as short rows that open the post. Nothing new is read for it: Published is
//  My posts' read (`GET /api/posts/user/:userId`) and Saved is its Saved tab's (`GET /api/posts/saved`). ☰ → My posts
//  stays as it is. Only shown while `pulse_reinvented` is on (My Atlas is).
//

import Observation
import SwiftUI

@Observable
@MainActor
final class ReinventedAtlasPostsModel {
    enum Shelf: String, CaseIterable {
        case published, saved

        var title: String {
            self == .published ? "Published" : "Saved"
        }
    }

    enum Phase { case loading, loaded, failed }

    struct Row: Identifiable, Hashable {
        let id: String
        let title: String
        let meta: String
        let picture: URL?
        /// How many photos and videos the post has.
        let mediaCount: Int
        /// The kind's name, drawn in the tile of a post without a picture.
        let kind: String
    }

    private struct Shelved {
        var rows: [Row] = []
        var phase = Phase.loading
        var loadingMore = false
        /// Published pages by time, Saved by offset; nil at the end.
        var cursor: (createdAt: String, id: String)?
        var offset: Int?
    }

    private(set) var shelf = Shelf.published
    private var shelves: [Shelf: Shelved] = [.published: Shelved(), .saved: Shelved()]
    @ObservationIgnored private var generation: [Shelf: Int] = [:]
    private static let pageSize = 20

    var rows: [Row] {
        shelves[shelf]?.rows ?? []
    }

    var phase: Phase {
        shelves[shelf]?.phase ?? .loading
    }

    var loadingMore: Bool {
        shelves[shelf]?.loadingMore ?? false
    }

    /// The shelf picked: read on every visit, quietly over what is already listed (posts saved since show up).
    func pick(_ shelf: Shelf) async {
        self.shelf = shelf
        await load()
    }

    func load() async {
        let shelf = shelf
        let turn = (generation[shelf] ?? 0) + 1
        generation[shelf] = turn
        do {
            let page = try await read(shelf, cursor: nil, offset: 0)
            guard generation[shelf] == turn else { return }
            var now = Shelved()
            now.rows = page.rows
            now.phase = .loaded
            now.cursor = page.cursor
            now.offset = page.offset
            shelves[shelf] = now
        } catch {
            guard generation[shelf] == turn else { return }
            // A failed refresh keeps the list on screen; a failed first read is not an empty shelf.
            if shelves[shelf]?.phase != .loaded { shelves[shelf]?.phase = .failed }
        }
    }

    func loadMoreIfNeeded(after row: Row) async {
        let shelf = shelf
        guard var now = shelves[shelf], now.phase == .loaded, !now.loadingMore, row.id == now.rows.last?.id,
              now.cursor != nil || now.offset != nil else { return }
        let turn = generation[shelf] ?? 0
        now.loadingMore = true
        shelves[shelf] = now
        let page = try? await read(shelf, cursor: now.cursor, offset: now.offset ?? 0)
        guard generation[shelf] == turn, var after = shelves[shelf] else { return }
        after.loadingMore = false
        if let page {
            let known = Set(after.rows.map(\.id))
            after.rows += page.rows.filter { !known.contains($0.id) }
            after.cursor = page.cursor
            after.offset = page.offset
        }
        shelves[shelf] = after
    }

    private struct Page {
        let rows: [Row]
        let cursor: (createdAt: String, id: String)?
        let offset: Int?
    }

    private func read(_ shelf: Shelf, cursor: (createdAt: String, id: String)?, offset: Int) async throws -> Page {
        switch shelf {
        case .published:
            guard case let .signedIn(user) = AuthManager.shared.state else { throw URLError(.userAuthenticationRequired) }
            let response: MyPostsResponse = try await APIClient.shared.request(
                PostsEndpoints.userPosts(
                    userId: user.id,
                    limit: Self.pageSize,
                    cursorCreatedAt: cursor?.createdAt,
                    cursorId: cursor?.id
                )
            )
            var next: (createdAt: String, id: String)?
            if let paging = response.pagination, paging.hasMore == true,
               let id = paging.nextCursor, let createdAt = paging.nextCursorCreatedAt {
                next = (createdAt, id)
            }
            return Page(rows: Self.rows(response.posts, cards: response.feedPosts, named: false), cursor: next, offset: nil)
        case .saved:
            let response: SavedPostsResponse = try await APIClient.shared.request(
                PostsEndpoints.savedPosts(limit: Self.pageSize, offset: offset)
            )
            let more = response.pagination?.hasMore == true ? response.pagination?.nextOffset : nil
            return Page(rows: Self.rows(response.posts, cards: response.feedPosts, named: true), cursor: nil, offset: more)
        }
    }

    /// The rows of one page: each post's words (`MyPostDTO`) with its picture (the feed's reading of the same post).
    /// `named`: a saved post says who wrote it.
    private static func rows(_ posts: [MyPostDTO], cards: [FeedPostDTO], named: Bool) -> [Row] {
        let byId = Dictionary(cards.map { ($0.id, $0) }) { first, _ in first }
        return posts.map { post in
            let card = byId[post.id]
            let kind = ReinventedPostKind(post)
            let parts = [named ? post.authorName : nil, kind.nameAndEnding, dateWords(post.createdAt)]
                .compactMap { $0 }
                .filter { !$0.isEmpty }
            return Row(
                id: post.id,
                title: title(of: post),
                meta: parts.joined(separator: " · "),
                picture: card.flatMap(picture),
                mediaCount: card?.mediaURLs.count ?? 0,
                kind: kind.name
            )
        }
    }

    /// The row's title: the post's own, or its first line.
    private static func title(of post: MyPostDTO) -> String {
        let title = (post.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !title.isEmpty { return title }
        let line = post.content.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: "\n").first.map(String.init)
        return line ?? "A post without words"
    }

    /// The first picture of a post, or a video's poster; nil when it has none.
    private static func picture(_ card: FeedPostDTO) -> URL? {
        for (index, url) in card.mediaURLs.enumerated() {
            if index < card.mediaThumbnails.count, !card.mediaThumbnails[index].isEmpty {
                return URL(string: card.mediaThumbnails[index])
            }
            let type = index < card.mediaTypes.count ? card.mediaTypes[index] : "image"
            if !type.hasPrefix("video") { return URL(string: url) }
        }
        return nil
    }

    private static func dateWords(_ iso: String) -> String {
        guard let date = isoWithFraction.date(from: iso) ?? isoPlain.date(from: iso) else { return "" }
        let sameYear = Calendar.current.isDate(date, equalTo: Date(), toGranularity: .year)
        return date.formatted(sameYear ? .dateTime.month(.abbreviated).day() : .dateTime.month(.abbreviated).day().year())
    }

    private static let isoWithFraction: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    private static let isoPlain = ISO8601DateFormatter()
}

/// Moments | Posts, at the top of My Atlas: one quiet pill, drawn as the Map | Atlas switch is.
struct ReinventedAtlasShelfPill: View {
    @Binding var showsPosts: Bool

    var body: some View {
        HStack(spacing: 2) {
            side("Moments", lit: !showsPosts, id: "moments") { showsPosts = false }
            side("Posts", lit: showsPosts, id: "posts") { showsPosts = true }
        }
        .padding(.horizontal, 2)
        // Drawn 32 pt tall; each side is 44 pt to the finger.
        .background(Capsule().fill(Theme.Color.appSurfaceRaised).frame(height: 32))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Your Atlas shows")
    }

    private func side(_ title: String, lit: Bool, id: String, tap: @escaping () -> Void) -> some View {
        Button(action: tap) {
            Text(title)
                .pulseFont(sized: 12, weight: .semibold)
                .foregroundStyle(lit ? Color.white : Theme.Color.appTextSecondary)
                .padding(.horizontal, Spacing.s3)
                .frame(height: 28)
                // The side that is on is filled, so it shows in dark mode too.
                .background(Capsule().fill(lit ? Theme.Color.primarySolid : Color.clear))
                .pointerControl(filled: lit, cornerRadius: Radii.pill)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(lit ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("reinventedAtlas.shelf.\(id)")
    }
}

/// The Posts side of My Atlas: Published | Saved, then the rows.
struct ReinventedAtlasPostsView: View {
    let model: ReinventedAtlasPostsModel
    let onOpenPost: (String) -> Void
    @State private var keys = ReinventedListKeys()

    var body: some View {
        ScrollViewReader { proxy in
            list.modifier(ReinventedListArrowKeys(
                keys: keys,
                lines: model.phase == .loaded ? model.rows.map { ReinventedKeyLine(id: $0.id, rows: [Self.key($0)]) } : [],
                proxy: proxy
            ) { key in
                if let row = model.rows.first(where: { Self.key($0) == key }) { onOpenPost(row.id) }
            })
        }
    }

    /// The row's name for the keys and for the window that shows its post (`ReinventedPostWindowModel.openRow`).
    private static func key(_ row: ReinventedAtlasPostsModel.Row) -> String {
        "post-\(row.id)"
    }

    private var list: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Spacing.s2) {
                shelves
                switch model.phase {
                case .loading:
                    ForEach(0..<5, id: \.self) { _ in
                        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                            .fill(Theme.Color.appSurfaceRaised)
                            .frame(height: 64)
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Loading your posts")
                case .failed:
                    VStack(spacing: Spacing.s3) {
                        Text(model.shelf == .published ? "Your posts couldn't load." : "Your saved posts couldn't load.")
                            .pulseFont(15, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                        Button("Try again") { Task { await model.load() } }
                            .accessibilityIdentifier("reinventedAtlas.posts.retry")
                    }
                    .frame(maxWidth: .infinity, minHeight: 160)
                case .loaded:
                    if model.rows.isEmpty {
                        Text(
                            model.shelf == .published
                                ? "Nothing here yet. The posts you publish stay on Pulse, and are listed here."
                                : "Nothing saved yet. Save a post from its card, and it is kept here."
                        )
                        .pulseFont(15)
                        .foregroundStyle(Theme.Color.appText)
                        .padding(.vertical, Spacing.s6)
                        .accessibilityIdentifier("reinventedAtlas.posts.empty")
                    }
                    ForEach(model.rows) { row in
                        rowView(row)
                            .reinventedKeyLine(row.id, keys)
                            .task { await model.loadMoreIfNeeded(after: row) }
                    }
                    if model.loadingMore {
                        ProgressView().frame(maxWidth: .infinity)
                    }
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.bottom, Spacing.s6)
            .modifier(ReinventedRaisesSheet())
        }
        .refreshable { await model.load() }
        .task { await model.load() }
        .accessibilityIdentifier("reinventedAtlas.posts")
    }

    private var shelves: some View {
        HStack(spacing: Spacing.s2) {
            ForEach(ReinventedAtlasPostsModel.Shelf.allCases, id: \.self) { shelf in
                let lit = model.shelf == shelf
                Button { Task { await model.pick(shelf) } } label: {
                    Text(shelf.title)
                        .pulseFont(sized: 12, weight: .semibold)
                        .foregroundStyle(lit ? Color.white : Theme.Color.appText)
                        .padding(.horizontal, Spacing.s3)
                        .frame(height: 28)
                        .background(Capsule().fill(lit ? Theme.Color.primarySolid : Theme.Color.appSurface))
                        .overlay(Capsule().stroke(lit ? Color.clear : Theme.Color.appBorder, lineWidth: 1))
                        .pointerLift(cornerRadius: Radii.pill)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(lit ? [.isButton, .isSelected] : .isButton)
                .accessibilityIdentifier("reinventedAtlas.posts.shelf.\(shelf.rawValue)")
            }
        }
    }

    private func rowView(_ row: ReinventedAtlasPostsModel.Row) -> some View {
        Button {
            keys.opened(Self.key(row))
            onOpenPost(row.id)
        } label: {
            HStack(spacing: Spacing.s3) {
                tile(row)
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.title)
                        .pulseFont(sized: 14, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                    Text(row.meta)
                        .pulseFont(sized: 12)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .padding(Spacing.s2)
            .background(ReinventedCardFill().clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous)))
            .overlay(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(row.title). \(row.meta)")
        .accessibilityAddTraits(.isButton)
        .modifier(ReinventedOpenTrait())
        .accessibilityIdentifier("reinventedAtlas.post.\(row.id)")
        .reinventedKeyRing(keys, row: Self.key(row), cornerRadius: Radii.md)
    }

    private func tile(_ row: ReinventedAtlasPostsModel.Row) -> some View {
        Group {
            if let picture = row.picture {
                Color.clear.overlay {
                    CachedAsyncImage(url: picture, keepsOnDisk: false, maxPixelSize: 720) { image in
                        image.resizable().scaledToFill()
                    } placeholder: {
                        Theme.Color.appSurfaceRaised
                    }
                }
                .clipped()
                .overlay(alignment: .bottomTrailing) {
                    if row.mediaCount > 1 {
                        Text("\(row.mediaCount)")
                            .pulseFont(sized: 10, weight: .bold)
                            .foregroundStyle(.white)
                            .padding(.horizontal, 5)
                            .background(Capsule().fill(Color.black.opacity(0.55)))
                            .padding(3)
                    }
                }
            } else {
                Theme.Color.appSurfaceRaised.overlay {
                    Text(row.kind)
                        .pulseFont(sized: 11, weight: .bold)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.center)
                        .lineLimit(2)
                        .minimumScaleFactor(0.7)
                        .padding(.horizontal, 2)
                }
            }
        }
        .frame(width: 48, height: 48)
        .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
    }
}
