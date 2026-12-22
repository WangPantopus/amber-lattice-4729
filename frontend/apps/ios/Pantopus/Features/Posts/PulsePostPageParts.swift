//
//  PulsePostPageParts.swift
//  Pantopus
//
//  The post page on a big screen: the post in the panel on the leading side and its conversation beside it
//  (`ContentDetailShell.headerBeside()`). The page's parts read here whether they are beside, so the reply box and the
//  replies stay the same views as an iPad's window changes size or the iPhone Duo opens, turns and folds.
//

import SwiftUI

/// Part of a detail page's header that is there only while the header is in the panel beside the body.
struct ShownInDetailPanel<Content: View>: View {
    @Environment(\.contentDetailIsBeside) private var isBeside
    @ViewBuilder let content: Content

    var body: some View {
        if isBeside { content }
    }
}

/// The post page's body: the post and its conversation down one page, or only the conversation beside the post.
struct PulsePostPageBody<Content: View>: View {
    @Environment(\.contentDetailIsBeside) private var isBeside
    @ViewBuilder let content: (BodyReactionsParts) -> Content

    var body: some View {
        content(isBeside ? .conversation : .all)
    }
}

extension View {
    /// The reply bar beside the post: its background runs the pane's width and the box keeps to the replies' column. As it
    /// is on one page.
    func keepsRepliesWidthBeside() -> some View {
        modifier(RepliesWidthBeside())
    }
}

private struct RepliesWidthBeside: ViewModifier {
    @Environment(\.contentDetailIsBeside) private var isBeside

    func body(content: Content) -> some View {
        content
            .frame(maxWidth: isBeside ? ContentDetailBeside.bodyReadingWidth : nil, alignment: .leading)
            .frame(maxWidth: isBeside ? .infinity : nil)
    }
}

/// The page opens the post's photos and its "Read at …" story itself on a big screen: the post moves between the panel and
/// the page as the window turns or the Duo folds, and what it had open would close with it. A screen that already does it
/// for the page (Today's Around you) keeps doing it. Phones: the post opens them, as before.
struct PulsePostPagePresentations: ViewModifier {
    /// The screen that already does it, read by the page: what the page opens over itself must not see it.
    let outer: PostPresentationHost?
    @State private var own = PostPresentationHost()

    func body(content: Content) -> some View {
        if WideLayout.mayBeBigScreen, outer == nil {
            content.presentsPosts(own)
        } else {
            content.environment(\.postPresentationHost, outer)
        }
    }
}

/// The post page before its post is read. On a big screen its parts are already where the post's will be.
struct PulsePostPageLoading: View {
    let onBack: @MainActor () -> Void
    @Environment(\.pulsePostShowsBack) private var showsBack

    var body: some View {
        if WideLayout.mayBeBigScreen {
            ContentDetailShell(
                title: "Post",
                onBack: showsBack ? { onBack() } : nil,
                header: { post.padding(.horizontal, Spacing.s4) },
                body: { ShownInDetailPanel { conversation.padding(.horizontal, Spacing.s4) } }
            )
            .headerBeside()
        } else {
            VStack(spacing: Spacing.s0) {
                ContentDetailTopBar(title: "Post", onBack: showsBack ? { onBack() } : nil, action: nil)
                post.padding(Spacing.s4)
                Spacer()
            }
            .background(Theme.Color.appBg)
        }
    }

    private var post: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Shimmer(width: 220, height: 22, cornerRadius: Radii.sm)
            Shimmer(height: 16, cornerRadius: Radii.sm)
            Shimmer(height: 16, cornerRadius: Radii.sm)
            Shimmer(height: 160, cornerRadius: Radii.lg)
            HStack(spacing: Spacing.s2) {
                Shimmer(width: 80, height: 32, cornerRadius: Radii.pill)
                Shimmer(width: 80, height: 32, cornerRadius: Radii.pill)
                Shimmer(width: 80, height: 32, cornerRadius: Radii.pill)
            }
        }
    }

    /// The reply box and the first replies.
    private var conversation: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            Shimmer(height: 44, cornerRadius: Radii.lg)
            ForEach(0..<3, id: \.self) { _ in
                HStack(alignment: .top, spacing: Spacing.s3) {
                    Shimmer(width: 32, height: 32, cornerRadius: Radii.xl)
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        Shimmer(width: 120, height: 11, cornerRadius: Radii.xs)
                        Shimmer(height: 11, cornerRadius: Radii.xs)
                    }
                }
            }
        }
        .accessibilityHidden(true)
    }
}
