//
//  ViewAsPosts.swift
//  Pantopus
//
//  On a big screen each "View as" preview also shows what differs most from one audience to the next: how many of the
//  person's posts it sees, and the newest of them. Phones keep the card they had.
//

import SwiftUI

/// The posts one audience sees on the person's profile (`ViewAsViewModel.seenPosts`).
public struct ViewAsPosts: Sendable, Hashable {
    public struct Line: Sendable, Hashable, Identifiable {
        public let id: String
        public let text: String
    }

    private let howMany: ViewAsFieldDisclosure
    public let newest: [Line]

    /// Someone who isn't signed in gets a profile without its posts, as in Preview as (`ProfileSignInRequiredCard`).
    static let afterSignIn = ViewAsPosts(howMany: .coarse("After they sign in"), newest: [])

    private init(howMany: ViewAsFieldDisclosure, newest: [Line]) {
        self.howMany = howMany
        self.newest = newest
    }

    /// Nil where the answer can't tell: none among the newest, and older ones it didn't read.
    init?(_ answer: FeedResponse) {
        let seen = answer.posts.count
        let isAll = answer.pagination?.hasMore == false
        guard seen > 0 || isAll else { return nil }
        guard seen > 0 else {
            self.init(howMany: .visible("None"), newest: [])
            return
        }
        self.init(
            howMany: .visible(isAll ? "\(seen) post\(seen == 1 ? "" : "s")" : "\(seen) or more posts"),
            newest: answer.posts.prefix(3).map { post in
                let words = [post.title, post.content]
                    .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
                    .first { !$0.isEmpty }
                return Line(id: post.id, text: words ?? "A post without words")
            }
        )
    }

    var field: ViewAsField {
        ViewAsField(id: "posts", icon: .fileText, label: "Posts", disclosure: howMany)
    }
}

/// How many they see, then the newest of them.
@MainActor
struct ViewAsPostsRow: View {
    let posts: ViewAsPosts

    var body: some View {
        ViewAsFieldRow(field: posts.field, showsLine: posts.newest.isEmpty)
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
            .padding(.bottom, Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(alignment: .bottom) { ViewAsRowLine() }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("viewAsPosts")
        }
    }
}
