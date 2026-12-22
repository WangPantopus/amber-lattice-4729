//
//  ViewAsPosts.swift
//  Pantopus
//
//  On a big screen each "View as" preview also shows what differs most from one audience to the next: how many of the
//  person's latest posts it sees, the newest of them, and the photo. Phones keep the card they had.
//

import SwiftUI

/// The posts one audience sees.
public struct ViewAsPosts: Sendable, Hashable {
    public struct Line: Sendable, Hashable, Identifiable {
        public let id: String
        public let text: String
    }

    /// Of the latest ones read, those this audience sees, and all of them.
    public let seen: Int
    public let total: Int
    public let newest: [Line]

    /// Nil where the person has no posts, or an older server didn't say.
    init?(counts: ViewAsResponse.Counts?, sample: ViewAsResponse.Sample?) {
        guard let counts, let seen = counts.visiblePosts else { return nil }
        total = seen + (counts.hiddenPosts ?? 0)
        guard total > 0 else { return nil }
        self.seen = seen
        newest = (sample?.posts ?? []).prefix(3).map { post in
            let words = [post.title, post.content]
                .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
                .first { !$0.isEmpty }
            return Line(id: post.id, text: words ?? "A post without words")
        }
    }

    var field: ViewAsField {
        ViewAsField(id: "posts", icon: .fileText, label: "Posts", disclosure: seen == 0 ? .hidden : .visible(howMany))
    }

    private var howMany: String {
        if total == 1 { return "Your one post" }
        return seen == total ? "All of your latest \(total)" : "\(seen) of your latest \(total)"
    }
}

/// How many they see, then the newest of them.
@MainActor
struct ViewAsPostsRow: View {
    let posts: ViewAsPosts

    var body: some View {
        ViewAsFieldRow(field: posts.field)
        if !posts.newest.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                ForEach(posts.newest) { post in
                    Text(post.text)
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(2)
                        .padding(.leading, Spacing.s3)
                        .overlay(alignment: .leading) {
                            Capsule().fill(Theme.Color.appBorderStrong).frame(width: 2)
                        }
                }
            }
            // Under the row's words, past its icon.
            .padding(.leading, 41)
            .padding(.vertical, Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("viewAsPosts")
        }
    }
}

/// The photo over the initials, which stay until it is read or where it can't be.
@MainActor
struct ViewAsPhoto: View {
    let url: URL

    var body: some View {
        CachedAsyncImage(url: url) { phase in
            if case let .success(image) = phase {
                image.resizable().scaledToFill()
            } else {
                // Not nothing: the download starts from what is drawn here.
                Color.clear
            }
        }
        .frame(width: 60, height: 60)
        .clipShape(Circle())
    }
}
