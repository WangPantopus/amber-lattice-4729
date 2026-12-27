//
//  PostMediaComponents.swift
//  Pantopus
//
//  Shared media tiles + grid for Pulse posts. Renders images, videos
//  (poster + play disc), and Live Photos (still + LIVE dot; long-press
//  crossfades to the companion clip with a haptic, mirroring the RN
//  app's `LivePhotoMedia`). The grid handles the design's 1/2/3/4+
//  layouts and presents the full-screen `MediaViewerView` on tile tap.
//

import AVFoundation
import SwiftUI

// swiftlint:disable file_length

// MARK: - Still image

/// AsyncImage with the standard Pulse loading / failure placeholders.
///
/// Built on a `Color.clear` base so the view's geometry is always the
/// size its container proposes — a flexible frame around a fill-mode
/// image otherwise adopts the *image's* expanded size, inflating the
/// tile and pushing badge overlays into the clipped band.
struct MediaStillImage: View {
    let url: URL?
    /// `.fill` for grid cells, `.fit` for full-screen viewer slides.
    var contentMode: ContentMode = .fill
    var keepsOnDisk = true
    var maxPixelSize: Int?
    var fallbackURL: URL?
    /// With `.fit`: the size the picture is drawn at.
    var onFitted: ((CGSize) -> Void)?
    /// The picture, and its fallback, could not load: a grid that leaves such pictures out hears it here.
    var onFailure: (@MainActor () -> Void)?

    var body: some View {
        Color.clear
            .overlay {
                CachedAsyncImage(url: url, keepsOnDisk: keepsOnDisk, maxPixelSize: maxPixelSize) { phase in
                    switch phase {
                    case let .success(image):
                        if contentMode == .fill {
                            image.resizable().scaledToFill()
                        } else {
                            image
                                .resizable()
                                .scaledToFit()
                                .onGeometryChange(for: CGSize.self) { $0.size } action: { onFitted?($0) }
                        }
                    case .failure:
                        if let fallbackURL, fallbackURL != url {
                            CachedAsyncImage(url: fallbackURL) { fallback in
                                if let image = fallback.image {
                                    if contentMode == .fill {
                                        image.resizable().scaledToFill()
                                    } else {
                                        image.resizable().scaledToFit()
                                    }
                                } else if case .failure = fallback {
                                    failedTile
                                } else {
                                    Theme.Color.appSurfaceSunken
                                        .overlay(Icon(.alertCircle, size: 22, color: Theme.Color.appTextMuted))
                                }
                            }
                        } else {
                            failedTile
                        }
                    case .empty:
                        Theme.Color.appSurfaceSunken.overlay(ProgressView())
                    @unknown default:
                        Theme.Color.appSurfaceSunken
                    }
                }
            }
            .clipped()
    }

    /// The tile of a picture that could not load.
    private var failedTile: some View {
        Theme.Color.appSurfaceSunken
            .overlay(Icon(.alertCircle, size: 22, color: Theme.Color.appTextMuted))
            .onAppear { onFailure?() }
    }
}

/// Read one sharp frame without starting playback or saving a video to disk.
/// The server poster remains visible if the asset cannot supply a frame.
private struct PostVideoPoster: View {
    let item: PostMediaItem
    @State private var frame: UIImage?
    @State private var frameURL: URL?

    var body: some View {
        Color.clear
            .overlay {
                if let frame {
                    Image(uiImage: frame).resizable().scaledToFill()
                } else if let thumbnail = item.thumbnailURL {
                    MediaStillImage(url: thumbnail)
                } else {
                    Theme.Color.appSurfaceSunken
                }
            }
            .clipped()
            .task(id: item.url) {
                // Tab switches restart this task even when the tile survives.
                // Keep its completed poster instead of reading the video again.
                guard frame == nil || frameURL != item.url else { return }
                frame = nil
                let generator = AVAssetImageGenerator(asset: AVURLAsset(url: item.url))
                generator.appliesPreferredTrackTransform = true
                generator.maximumSize = CGSize(width: 1600, height: 1600)
                let result = await withTaskCancellationHandler {
                    try? await generator.image(at: .zero)
                } onCancel: {
                    generator.cancelAllCGImageGeneration()
                }
                guard !Task.isCancelled, let result else { return }
                frame = UIImage(cgImage: result.image)
                frameURL = item.url
            }
    }
}

// MARK: - AVPlayer layer

/// Control-free AVPlayer surface (SwiftUI's `VideoPlayer` always draws
/// chrome; Live Photo playback needs a bare layer).
struct PlayerLayerView: UIViewRepresentable {
    let player: AVPlayer
    let gravity: AVLayerVideoGravity

    final class PlayerContainerView: UIView {
        override static var layerClass: AnyClass {
            AVPlayerLayer.self
        }

        var playerLayer: AVPlayerLayer? {
            layer as? AVPlayerLayer
        }
    }

    func makeUIView(context _: Context) -> PlayerContainerView {
        let view = PlayerContainerView()
        view.playerLayer?.player = player
        view.playerLayer?.videoGravity = gravity
        return view
    }

    func updateUIView(_ view: PlayerContainerView, context _: Context) {
        view.playerLayer?.player = player
        view.playerLayer?.videoGravity = gravity
    }
}

// MARK: - Live Photo tile

/// Still image that crossfades into its companion clip on long-press
/// (haptic + 1.05× zoom, 150ms fade — RN `LivePhotoMedia` parity).
/// The player is created lazily on the first long-press so feed
/// scrolling never pays video setup cost.
struct LivePhotoTileView: View {
    let stillURL: URL
    /// Fallback only: legacy thumbnails are too small for a feed-width still.
    let thumbnailURL: URL?
    let videoURL: URL
    var usesSharpPreview = false
    /// `.fill` for grid cells, `.fit` for the full-screen viewer.
    let contentMode: ContentMode
    /// Yellow indicator dot (hidden in the viewer, which shows a pill).
    var isActive = true
    var showsDot = true
    /// Viewer slide: render a LIVE pill that replays the clip once.
    var showsReplayButton = false
    /// With `.fit`: the size the still is drawn at.
    var onFitted: ((CGSize) -> Void)?
    var onTap: (() -> Void)?

    @State private var player: AVPlayer?
    /// A chat clip's protected local copy, kept while this tile holds its player.
    @State private var clipFile: URL?
    @State private var clipLoad: Task<Void, Never>?
    @State private var isShowingVideo = false
    /// True while a tap-triggered play-once run is in flight.
    @State private var isPlayingOnce = false
    /// Tracks the press-and-hold. `GestureState` resets to false the
    /// moment the finger lifts (the open-ended second stage fails),
    /// which is what ends playback.
    @GestureState private var isPressing = false

    var body: some View {
        ZStack(alignment: .topLeading) {
            mediaLayers
            if showsReplayButton {
                replayButton
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
            }
        }
        .overlay(alignment: .topLeading) {
            if showsDot {
                Circle()
                    .fill(Theme.Color.liveBadge)
                    .frame(width: 7, height: 7)
                    .padding(Spacing.s2)
                    .accessibilityHidden(true)
            }
        }
        .contentShape(Rectangle())
        .pointerCardHover(cornerRadius: 0, when: onTap != nil)
        .onTapGesture { onTap?() }
        .holdsLivePhoto(before18: pressAndHold, onChange: pressChanged)
        .onChange(of: isPressing) { _, pressing in pressChanged(pressing) }
        .onChange(of: isActive) { _, active in
            if !active { stopPlayback() }
        }
        .onDisappear(perform: releasePlayer)
        .onReceive(NotificationCenter.default.publisher(for: ChatLocalStore.historyRetired)) { _ in
            if ChatMediaURL.isChatFile(videoURL) { releasePlayer() }
        }
        .onReceive(
            NotificationCenter.default.publisher(
                for: AVPlayerItem.didPlayToEndTimeNotification,
                object: player?.currentItem
            )
        ) { _ in
            if isPlayingOnce { stopPlayback() }
        }
        .accessibilityElement()
        .accessibilityLabel("Live Photo")
        .accessibilityHint("Hold to play")
        .accessibilityIdentifier("livePhotoTile")
    }

    private var mediaLayers: some View {
        ZStack {
            MediaStillImage(
                url: contentMode == .fill && !usesSharpPreview ? (thumbnailURL ?? stillURL) : stillURL,
                contentMode: contentMode,
                keepsOnDisk: !showsReplayButton,
                maxPixelSize: usesSharpPreview && contentMode == .fill ? 2400 : nil,
                fallbackURL: thumbnailURL,
                onFitted: onFitted
            )
            if let player {
                PlayerLayerView(
                    player: player,
                    gravity: contentMode == .fill ? .resizeAspectFill : .resizeAspect
                )
                .opacity(isShowingVideo ? 1 : 0)
                .allowsHitTesting(false)
            }
        }
        .scaleEffect(isShowingVideo ? 1.05 : 1)
        .animation(.easeOut(duration: 0.15), value: isShowingVideo)
        .clipped()
    }

    private var replayButton: some View {
        Button {
            playOnce()
        } label: {
            HStack(spacing: Spacing.s1) {
                Circle().fill(Theme.Color.liveBadge).frame(width: 7, height: 7)
                Text("LIVE")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(Color.white)
            }
            .padding(.horizontal, 10)
            .frame(height: 26)
            .background(Color.black.opacity(0.55))
            .clipShape(Capsule())
            .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .padding(Spacing.s3)
        .accessibilityLabel("Play Live Photo")
        .accessibilityIdentifier("livePhotoReplay")
    }

    /// Press-and-hold before iOS 18: a 0.3s long press chains into an
    /// open-ended second stage that never completes, so `isPressing` stays
    /// true exactly while the finger is down and resets on lift. Built this
    /// way (vs. LongPress + Drag with `.gesture`) because it keeps
    /// working inside ScrollView feeds, the paging TabView, and the
    /// card's outer Button. A plain tap never reaches the long-press
    /// minimum so `onTap` stays clean.
    private var pressAndHold: some Gesture {
        LongPressGesture(minimumDuration: 0.3)
            .sequenced(before: LongPressGesture(minimumDuration: .infinity, maximumDistance: 80))
            .updating($isPressing) { value, state, _ in
                if case .second = value { state = true }
            }
    }

    private func pressChanged(_ pressing: Bool) {
        if pressing {
            startPlayback()
        } else if !isPlayingOnce {
            stopPlayback()
        }
    }

    private func startPlayback() {
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        if player == nil {
            if ChatMediaURL.isChatFile(videoURL) { loadChatClip() } else { player = AVPlayer(url: videoURL) }
        }
        player?.seek(to: .zero)
        player?.isMuted = false
        player?.play()
        isShowingVideo = true
    }

    /// A chat clip takes the account-fenced download and encrypted media cache that
    /// chat photos and videos take, so it plays offline once seen and goes with the
    /// account. The player reads a protected local copy, removed with the tile.
    private func loadChatClip() {
        guard clipLoad == nil else { return }
        clipLoad = Task {
            let file = try? await ChatMediaURL.download(raw: videoURL.absoluteString, filename: "live.mp4", mimeType: "video/mp4")
            guard !Task.isCancelled else {
                if let file { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
                return
            }
            clipLoad = nil
            guard let file else { return }
            clipFile = file
            player = AVPlayer(url: file)
            if isShowingVideo { player?.play() }
        }
    }

    private func releasePlayer() {
        stopPlayback()
        player?.replaceCurrentItem(with: nil)
        player = nil
        clipLoad?.cancel()
        clipLoad = nil
        if let clipFile { try? FileManager.default.removeItem(at: clipFile.deletingLastPathComponent()) }
        clipFile = nil
    }

    private func playOnce() {
        isPlayingOnce = true
        startPlayback()
    }

    private func stopPlayback() {
        isPlayingOnce = false
        player?.pause()
        isShowingVideo = false
    }
}

private extension View {
    /// From iOS 18 SwiftUI's long press held every scroll that started on a
    /// Live Photo, so the feed wouldn't move under a finger on one and the
    /// viewer wouldn't page. UIKit's long press leaves the drag to the page.
    @ViewBuilder
    func holdsLivePhoto(before18 press: some Gesture, onChange: @escaping (Bool) -> Void) -> some View {
        if #available(iOS 18, *) {
            gesture(LivePhotoPress(onChange: onChange))
        } else {
            simultaneousGesture(press)
        }
    }
}

/// A Live Photo's touch and hold (0.3 s), until the finger lifts or the page
/// under it moves. A drag that starts on the tile is the page's, and one that
/// starts after a hold is too: the page moves and the clip stops.
@available(iOS 18, *)
private struct LivePhotoPress: UIGestureRecognizerRepresentable {
    let onChange: (Bool) -> Void

    func makeCoordinator(converter _: CoordinateSpaceConverter) -> Coordinator {
        Coordinator()
    }

    func makeUIGestureRecognizer(context: Context) -> UILongPressGestureRecognizer {
        let recognizer = UILongPressGestureRecognizer()
        recognizer.minimumPressDuration = 0.3
        recognizer.delegate = context.coordinator
        return recognizer
    }

    func handleUIGestureRecognizerAction(_ recognizer: UILongPressGestureRecognizer, context: Context) {
        switch recognizer.state {
        case .began:
            onChange(true)
        case .changed:
            guard context.coordinator.pageMoved else { return }
            // Ends the press: the recognizer comes back here cancelled.
            recognizer.isEnabled = false
            recognizer.isEnabled = true
        case .ended, .cancelled, .failed:
            onChange(false)
        default:
            break
        }
    }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        /// The pages that could take this touch, and where each was before it moved.
        private var pages: [(page: UIScrollView, offset: CGPoint)] = []

        var pageMoved: Bool {
            pages.contains { $0.page.contentOffset != $0.offset }
        }

        func gestureRecognizerShouldBegin(_: UIGestureRecognizer) -> Bool {
            pages = []
            return true
        }

        /// Alongside the page's scrolling and nothing else: the hold is what the
        /// finger did, so the lift isn't a tap on the tile or the card around it.
        func gestureRecognizer(_: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
            guard let page = other.view as? UIScrollView, other === page.panGestureRecognizer else { return false }
            if !pages.contains(where: { $0.page === page }) {
                pages.append((page, page.contentOffset))
            }
            return true
        }
    }
}

// MARK: - Single tile

/// One grid cell — dispatches on the item kind.
struct PostMediaTileView: View {
    let item: PostMediaItem
    var usesSharpPreview = false
    var onTap: (() -> Void)?
    /// A still picture that could not load (`PostMediaGridView.dropsFailed`).
    var onFailure: (@MainActor () -> Void)?

    var body: some View {
        switch item.kind {
        case .image:
            MediaStillImage(
                url: usesSharpPreview ? item.url : (item.thumbnailURL ?? item.url),
                keepsOnDisk: true,
                maxPixelSize: usesSharpPreview ? 2400 : nil,
                fallbackURL: item.thumbnailURL,
                onFailure: onFailure
            )
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: 0, when: onTap != nil)
            .onTapGesture { onTap?() }
            .accessibilityElement()
            .accessibilityLabel("Photo")
            .accessibilityAddTraits(.isImage)
        case .document:
            Button { onTap?() } label: {
                VStack(spacing: Spacing.s2) {
                    Icon(.fileText, size: 32, color: Theme.Color.appText)
                    Text("PDF").font(.headline)
                    Text("Tap to read").font(.caption)
                }
                .foregroundStyle(Theme.Color.appText)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Theme.Color.appSurfaceSunken)
                .pointerCardHover(cornerRadius: 0)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Open PDF")
        case .video:
            ZStack {
                if usesSharpPreview {
                    PostVideoPoster(item: item)
                } else if let thumbnail = item.thumbnailURL {
                    MediaStillImage(url: thumbnail)
                } else {
                    Theme.Color.appText.opacity(0.85)
                }
                playDisc
            }
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: 0, when: onTap != nil)
            .onTapGesture { onTap?() }
            .accessibilityElement()
            .accessibilityLabel("Video")
            .accessibilityHint("Opens the player")
        case .livePhoto:
            // Dot drawn here (not inside the tile) so it stays above the
            // player layer regardless of the host container.
            LivePhotoTileView(
                stillURL: item.url,
                thumbnailURL: item.thumbnailURL,
                videoURL: item.liveVideoURL ?? item.url,
                usesSharpPreview: usesSharpPreview,
                contentMode: .fill,
                showsDot: false,
                onTap: onTap
            )
            .overlay(alignment: .topLeading) {
                Circle()
                    .fill(Theme.Color.liveBadge)
                    .frame(width: 7, height: 7)
                    .padding(Spacing.s2)
                    .accessibilityHidden(true)
            }
        }
    }

    private var playDisc: some View {
        ZStack {
            Circle().fill(Color.black.opacity(0.45))
            Icon(.play, size: 18, color: Color.white)
                .padding(.leading, 2) // optical centering of the triangle
        }
        .frame(width: 44, height: 44)
    }
}

// MARK: - Grid

/// Pulse media grid — the design's 1 (16:9) / 2 / 3 / 4+ ("+N" overflow)
/// layouts. Owns the full-screen viewer presentation: tapping any tile
/// opens `MediaViewerView` paged across **all** items (including the
/// ones hidden behind the "+N" cap). A screen that is made anew when the
/// iPhone Duo folds presents the viewer itself (`PostPresentationHost`), so
/// the viewer stays open through the fold.
///
/// A post whose pictures are an outlet's own files (it names where it was
/// published, `PostSource`) leaves out a picture that cannot load
/// (`dropsFailed`): the outlet moved or removed it, and a gray tile with a
/// warning would stand where the story's picture was. The pictures that did
/// load take the layout for their number, and with none there is no grid.
public struct PostMediaGridView: View {
    /// Tile heights differ between the feed card and the detail screen.
    public enum Style: Sendable {
        case compact // feed card
        case regular // post detail

        var twoUpHeight: CGFloat {
            self == .compact ? 140 : 160
        }

        var threeUpHeight: CGFloat {
            self == .compact ? 160 : 200
        }
    }

    private let allItems: [PostMediaItem]
    private let style: Style
    private let accessibilityID: String
    /// Place label drawn on the last visible tile (A10.4 map-pin badge).
    private let locationBadge: String?
    private let usesSharpPreviews: Bool
    private let edgeToEdge: Bool
    private let dropsFailed: Bool

    @State private var viewerSelection: MediaViewerSelection?
    /// The pictures that could not load, left out when `dropsFailed`.
    @State private var failed: Set<URL> = []
    @Environment(\.postPresentationHost) private var host
    /// "Pulse, reinvented": the post these pictures belong to, set only while the switch is on (`PostMediaCover`).
    @Environment(\.postMediaCover) private var cover

    public init(
        items: [PostMediaItem],
        style: Style,
        accessibilityID: String = "postMediaGrid",
        locationBadge: String? = nil,
        usesSharpPreviews: Bool = false,
        edgeToEdge: Bool = false,
        dropsFailed: Bool = false
    ) {
        allItems = items
        self.style = style
        self.accessibilityID = accessibilityID
        self.locationBadge = locationBadge
        self.usesSharpPreviews = usesSharpPreviews
        self.edgeToEdge = edgeToEdge
        self.dropsFailed = dropsFailed
    }

    /// The pictures shown: all of them, or, for an outlet's, the ones that didn't fail.
    private var items: [PostMediaItem] {
        dropsFailed && !failed.isEmpty ? allItems.filter { !failed.contains($0.url) } : allItems
    }

    /// The post's first picture, a photo, still shown first (an outlet's picture that failed is left out): what was
    /// placed belongs to it (`postMediaCover`).
    private var coverShown: PostMediaCover? {
        guard let cover, let first = items.first, first.kind == .image, first.url == allItems.first?.url else { return nil }
        return cover
    }

    /// Something is placed on that photo: its tile carries the mark, and the viewer draws it there.
    private var marksCover: Bool {
        guard let cover = coverShown else { return false }
        return cover.placed || ReinventedPostLayersStore.shared.shim(for: cover.postId) != nil
    }

    public var body: some View {
        if items.isEmpty {
            EmptyView()
        } else {
            grid
                // The first tile is the grid's top left in every layout: the mark sits on it.
                .overlay(alignment: .topLeading) { if marksCover { ReinventedPostCoverMark() } }
                .accessibilityIdentifier(accessibilityID)
                .fullScreenCover(item: $viewerSelection) { selection in
                    MediaViewerView(items: items, startIndex: selection.index, cover: marksCover ? coverShown : nil)
                }
                // Whether anything is placed, asked once per post (the list already knows: it asks nothing).
                .task(id: coverShown) {
                    if let cover = coverShown, !cover.placed {
                        await ReinventedPostLayersStore.shared.read(postId: cover.postId, authorId: cover.authorId, again: false)
                    }
                }
        }
    }

    @ViewBuilder private var grid: some View {
        switch items.count {
        case 1:
            tile(0)
                .aspectRatio(16.0 / 9.0, contentMode: .fit)
                .clipped()
                .overlay(alignment: .bottomLeading) { badgeView }
                .clipShape(RoundedRectangle(cornerRadius: edgeToEdge ? 0 : Radii.lg, style: .continuous))
        case 2:
            HStack(spacing: Spacing.s2) {
                sizedTile(0, height: style.twoUpHeight)
                sizedTile(1, height: style.twoUpHeight)
            }
            .clipShape(RoundedRectangle(cornerRadius: edgeToEdge ? 0 : Radii.lg, style: .continuous))
        case 3:
            let halfHeight = (style.threeUpHeight - Spacing.s2) / 2
            HStack(spacing: Spacing.s2) {
                sizedTile(0, height: style.threeUpHeight)
                VStack(spacing: Spacing.s2) {
                    sizedTile(1, height: halfHeight)
                    sizedTile(2, height: halfHeight)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: edgeToEdge ? 0 : Radii.lg, style: .continuous))
        default:
            let overflow = items.count - 4
            LazyVGrid(
                columns: [
                    GridItem(.flexible(), spacing: Spacing.s2),
                    GridItem(.flexible(), spacing: Spacing.s2)
                ],
                spacing: Spacing.s2
            ) {
                ForEach(0..<4, id: \.self) { index in
                    ZStack {
                        tile(index)
                        if index == 3, overflow > 0 {
                            Theme.Color.appText.opacity(0.4)
                                .allowsHitTesting(false)
                            Text("+\(overflow)")
                                .font(.system(size: 18, weight: .bold))
                                .foregroundStyle(Theme.Color.appTextInverse)
                                .allowsHitTesting(false)
                        }
                    }
                    .aspectRatio(1, contentMode: .fill)
                    .clipped()
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: edgeToEdge ? 0 : Radii.lg, style: .continuous))
        }
    }

    private func tile(_ index: Int) -> some View {
        let item = items[index]
        let shown = items
        var onFailure: (@MainActor () -> Void)?
        if dropsFailed {
            // Offline, every picture fails for a while: only a link that fails with a connection is a dead one.
            onFailure = { if NetworkMonitor.shared.isOnline { failed.insert(item.url) } }
        }
        return PostMediaTileView(
            item: item,
            usesSharpPreview: usesSharpPreviews,
            onTap: {
                if let host {
                    host.viewer = PostMediaViewerPresentation(items: shown, index: index, cover: marksCover ? coverShown : nil)
                } else {
                    viewerSelection = MediaViewerSelection(index: index)
                }
            },
            onFailure: onFailure
        )
        // Every tile opens the viewer; the grid's own corners cut the tint.
        .pointerCardHover(cornerRadius: 0)
        // A tile that takes a dropped picture's place is that picture's own, not the dropped one's.
        .id(item.url)
    }

    /// Pins the tile's geometry to the visible cell so badge overlays
    /// (LIVE dot, play disc) anchor to what's on screen — a fill-mode
    /// image otherwise inflates the tile beyond the row height and the
    /// top-left corner lands in the clipped band.
    private func sizedTile(_ index: Int, height: CGFloat) -> some View {
        tile(index)
            .frame(maxWidth: .infinity)
            .frame(height: height)
            .clipped()
            .overlay(alignment: .bottomLeading) {
                if index == badgeTileIndex {
                    badgeView
                }
            }
    }

    /// The A10.4 frame pins the place badge to the trailing tile.
    private var badgeTileIndex: Int {
        min(items.count, 4) - 1
    }

    @ViewBuilder private var badgeView: some View {
        if let locationBadge {
            HStack(spacing: Spacing.s1) {
                Icon(.mapPin, size: 10, color: Color.white)
                Text(locationBadge)
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(Color.white)
                    .lineLimit(1)
            }
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, 3)
            .background(Color.black.opacity(0.55))
            .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
            .padding(Spacing.s3)
            .accessibilityLabel("Location: \(locationBadge)")
        }
    }
}

/// `fullScreenCover(item:)` payload — which tile launched the viewer.
struct MediaViewerSelection: Identifiable {
    let index: Int
    var id: Int {
        index
    }
}
