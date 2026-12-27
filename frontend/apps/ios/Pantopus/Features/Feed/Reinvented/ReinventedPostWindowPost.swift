//
//  ReinventedPostWindowPost.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 6 (PHASE-6 §8 O; LEAD-11's GO of 22:09): in the window over the map a post with pictures
//  or a video opens as a Moment does: its media at 9:16 on black, as tall as fits, a pager when there are several (a
//  swipe), and beside it (on its side) or under it (upright) a 360 pt column that is today's post screen
//  (who, when, the words, the signals, Reply and the replies, Repost, Send, More), unedited but for its media, which
//  it leaves out here so nothing shows twice. A post with words only, a plan, a Heads-up without a picture keeps the
//  520 pt window. Only drawn while `pulse_reinvented` is on: the screen that draws it is the new Pulse's.
//

import AVKit
import SwiftUI

extension EnvironmentValues {
    /// False only in the new Pulse's window over the map, where a post's pictures show beside it: today's post screen
    /// then leaves them out. True everywhere else, so today's post screen draws as it always has.
    @Entry var pulsePostShowsMedia = true
}

/// A post in the window: with `media`, the media at `card` and the post screen beside it or under it at `column`;
/// without, the post screen alone at `column` (the 520 pt window). One layout either way, so the post screen keeps its
/// place (and what is typed in it) when its media arrives.
struct ReinventedPostWindowPost<Post: View>: View {
    let media: [PostMediaItem]?
    /// The post and its author, for what was placed on its first photo (`ReinventedPostLayersOverlay`).
    var layersOf: (post: String, author: String)?
    let beside: Bool
    let card: CGSize
    let column: CGSize
    @ViewBuilder let post: Post

    var body: some View {
        let stack = beside ? AnyLayout(HStackLayout(spacing: 0)) : AnyLayout(VStackLayout(spacing: 0))
        stack {
            if let media {
                ReinventedPostWindowMedia(items: media, layersOf: layersOf)
                    // Another post opened in the window starts at its own first picture: kept as the same pager, it
                    // stayed on the picture number the last post was left at.
                    .id(layersOf?.post)
                    .frame(width: card.width, height: card.height)
            }
            post
                .environment(\.pulsePostShowsMedia, media == nil)
                .frame(width: column.width, height: column.height)
        }
    }
}

extension ReinventedPostWindowHost {
    /// A post's window: with media, the media where a Moment's card goes and the post screen beside it (360 pt) or under
    /// it, the window then as large as a Moment's; without, the post screen filling the 520 pt window.
    func postWindow(
        media: [PostMediaItem]?,
        layersOf: (post: String, author: String)? = nil,
        frame: CGSize,
        @ViewBuilder post: () -> some View
    ) -> some View {
        let laid = layout
        let card = laid.beside ? laid.card : CGSize(width: frame.width, height: laid.card.height)
        let column = if media == nil {
            CGSize(width: frame.width, height: frame.height - Self.bar)
        } else if laid.beside {
            CGSize(width: Self.column, height: laid.card.height)
        } else {
            CGSize(width: frame.width, height: laid.column)
        }
        return ReinventedPostWindowPost(
            media: media,
            layersOf: layersOf,
            beside: media != nil && laid.beside,
            card: card,
            column: column,
            post: post
        )
    }
}

extension PulsePostDetailViewModel {
    /// The post's pictures, video or Live Photo once it is read; nil while it loads, for a post without any, and for one
    /// with a document (today's post screen keeps all its media then, so the document is not lost).
    var windowMedia: [PostMediaItem]? {
        guard case let .loaded(content) = state, !content.media.isEmpty,
              !content.media.contains(where: { $0.kind == .document })
        else { return nil }
        return content.media
    }

    /// The post's author, once it is read (for what was placed on its first photo).
    var windowAuthorId: String? {
        guard case let .loaded(content) = state else { return nil }
        return content.post.userId
    }
}

/// The post's media on black, each shown whole; a pager when there are several.
private struct ReinventedPostWindowMedia: View {
    let items: [PostMediaItem]
    var layersOf: (post: String, author: String)?
    @State private var selection = 0

    var body: some View {
        ZStack {
            Color.black
            TabView(selection: $selection) {
                ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                    slide(item, isActive: index == selection, first: index == 0)
                        .tag(index)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: items.count > 1 ? .always : .never))
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("reinventedPulse.window.media")
    }

    @ViewBuilder
    private func slide(_ item: PostMediaItem, isActive: Bool, first: Bool) -> some View {
        switch item.kind {
        case .image, .document:
            CachedAsyncImage(url: item.url, keepsOnDisk: false) { phase in
                switch phase {
                case let .success(image):
                    image
                        .resizable()
                        .scaledToFit()
                        // What the author placed belongs to the post's first photo, shown whole here: the overlay is
                        // that photo's own frame. No other picture carries it.
                        .overlay {
                            if first, item.kind == .image, let layersOf {
                                ReinventedPostLayersOverlay(postId: layersOf.post, authorId: layersOf.author)
                            }
                        }
                case .failure:
                    Icon(.alertCircle, size: 32, color: Theme.Color.appTextMuted)
                case .empty:
                    ProgressView().tint(Color.white)
                @unknown default:
                    Color.black
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .accessibilityLabel("Photo")
        case .video:
            ReinventedPostWindowVideo(url: item.url, isActive: isActive)
        case .livePhoto:
            LivePhotoTileView(
                stillURL: item.url,
                thumbnailURL: nil,
                videoURL: item.liveVideoURL ?? item.url,
                contentMode: .fit,
                isActive: isActive,
                showsDot: false,
                showsReplayButton: true
            )
        }
    }
}

/// A post's video in the window, with the system's controls: it plays while its page shows, and stops when it goes.
private struct ReinventedPostWindowVideo: View {
    let url: URL
    let isActive: Bool
    @Environment(\.appSceneID) private var sceneID
    @State private var player: AVPlayer?
    /// It would be playing, but something is over the window: it plays on when that closes.
    @State private var waits = false

    var body: some View {
        ZStack {
            if let player {
                VideoPlayer(player: player)
            } else {
                ProgressView().tint(Color.white)
            }
        }
        .task(id: url) {
            if player == nil { player = AVPlayer(url: url) }
            if isActive { start() }
        }
        .onChange(of: isActive) { _, active in
            if active {
                start()
            } else {
                waits = false
                player?.pause()
            }
        }
        // + over the window, as for a Moment. One the person had paused stays paused.
        .onChange(of: isUnder) { _, isUnder in
            if isUnder {
                waits = isActive && player.map { $0.timeControlStatus != .paused } ?? false
                player?.pause()
            } else if waits {
                start()
            }
        }
        .onDisappear {
            player?.pause()
            player = nil
        }
        .accessibilityLabel("Video player")
    }

    /// The Studio is over it, or a Retake or a sky piece opened from a row of this window's list.
    private var isUnder: Bool {
        ReinventedStudioPresenter.shared.isOver(sceneID)
            || covers(RetakePrompt.shared.fromList, "moments.retake.list")
            || covers(ConvergencePrompt.shared.fromList, "moments.sky.list")
    }

    /// The sheet `name` shows `item` in this window (`AppScenes.oneWindow`): just opened, in the one in use, where it comes up.
    private func covers(_ item: (some Identifiable)?, _ name: String) -> Bool {
        guard let item else { return false }
        guard AppScenes.windowScenes.count > 1 else { return true }
        return (AppScenes.shared.window(showing: item, name) ?? AppScenes.current)?.session.persistentIdentifier == sceneID
    }

    private func start() {
        waits = isUnder
        if !waits { player?.play() }
    }
}
