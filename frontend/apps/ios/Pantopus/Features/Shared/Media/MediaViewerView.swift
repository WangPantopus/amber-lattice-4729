//
//  MediaViewerView.swift
//  Pantopus
//
//  Full-screen paged media viewer for Pulse posts — images, videos
//  (native AVKit controls), and Live Photos (LIVE replay pill +
//  long-press, same gesture as the grid tile). Mirrors the RN app's
//  `ImageViewerModal`.
//

import AVKit
import Combine
import PDFKit
import SwiftUI

/// Full-screen, horizontally paged gallery over a post's media.
public struct MediaViewerView: View {
    private let items: [PostMediaItem]
    /// Offers the system's share sheet for the one on screen: Save to Photos, or another app.
    private let sharesItems: Bool
    /// "Pulse, reinvented": the post whose first photo carries what its author placed in the Studio, drawn over that
    /// photo here (`ReinventedPostLayersOverlay`). Nil everywhere else: today's viewer.
    private let cover: PostMediaCover?
    @State private var selection: Int
    /// How far the media has been pulled down: past a short pull the viewer
    /// closes (founder request 2026-10-29). 0 at rest.
    @State private var pullDown: CGFloat = 0
    /// A drag's direction, settled by its first few points: across pages, or
    /// down to close.
    @State private var pullAxis: PullAxis = .undecided
    /// The photo shown is enlarged, or being pinched: a drag moves around it, and the arrow keys rest.
    @State private var isZoomed = false
    /// The half-folded Duo's crease, where it runs through a page at rest. Read here: the pages pass it as they turn.
    @State private var fold: CGRect?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    /// On a big screen wide enough, a post with several items shows them all as a filmstrip down the trailing side, to
    /// jump between; the pages keep the rest of the screen. Phones page as before.
    private func showsFilmstrip(width: CGFloat) -> Bool {
        items.count > 1 && WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
            && width >= MediaViewerFilmstrip.screenWidth
    }

    private enum PullAxis {
        case undecided
        case vertical
        case horizontal
    }

    public init(items: [PostMediaItem], startIndex: Int = 0, sharesItems: Bool = false) {
        self.init(items: items, startIndex: startIndex, cover: nil, sharesItems: sharesItems)
    }

    init(items: [PostMediaItem], startIndex: Int, cover: PostMediaCover?, sharesItems: Bool = false) {
        self.sharesItems = sharesItems
        self.items = items
        self.cover = cover
        _selection = State(initialValue: min(max(0, startIndex), max(0, items.count - 1)))
    }

    public var body: some View {
        if WideLayout.mayBeBigScreen {
            // The width read in the layout pass, so the first frame already lays the pages out beside the strip (a
            // paged view resized just after it appears can stop between pages).
            GeometryReader { proxy in
                viewer(width: proxy.size.width)
            }
        } else {
            viewer(width: 0)
        }
    }

    private func viewer(width: CGFloat) -> some View {
        let filmstrip = showsFilmstrip(width: width)
        return ZStack(alignment: .top) {
            // Fades as the media is pulled down, so the screen behind shows.
            Color.black
                .opacity(Double(1 - pullProgress * 0.7))
                .ignoresSafeArea()

            TabView(selection: $selection) {
                ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                    slide(item, isActive: index == selection, first: index == 0)
                        .tag(index)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .ignoresSafeArea(edges: .bottom)
            // Beside the filmstrip, not under it.
            .padding(.trailing, filmstrip ? MediaViewerFilmstrip.width : 0)
            .offset(y: pullDown)
            .scaleEffect(reduceMotion ? 1 : 1 - pullProgress * 0.15)
            .simultaneousGesture(pullToClose)

            topBar
                .opacity(Double(1 - pullProgress))

            if filmstrip {
                MediaViewerFilmstrip(items: items, selection: $selection)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .trailing)
                    .padding(.top, 56)
                    .opacity(Double(1 - pullProgress))
            }
        }
        .readsActiveFold($fold)
        .presentationBackground(.clear)
        .statusBarHidden()
        .accessibilityAction(.escape) { dismiss() }
        // From an iPad's keyboard: Escape closes, the arrows go to the item before and after.
        .closesOnEscape { dismiss() }
        .unseenShortcut("Previous", KeyboardShortcut(.leftArrow, modifiers: []), enabled: selection > 0 && !isZoomed) { selection -= 1 }
        .unseenShortcut("Next", KeyboardShortcut(.rightArrow, modifiers: []), enabled: selection < items.count - 1 && !isZoomed) {
            selection += 1
        }
        .onChange(of: isZoomed) { _, zoomed in if zoomed { pullDown = 0 } }
        // A photo that was left is at rest, also when a jump took its page away before it could say so.
        .onChange(of: selection) { isZoomed = false }
        .accessibilityIdentifier("mediaViewer")
        .onReceive(NotificationCenter.default.publisher(for: ChatLocalStore.historyRetired)) { _ in
            if items.contains(where: { ChatMediaURL.isChatFile($0.url) }) { dismiss() }
        }
    }

    private var topBar: some View {
        HStack {
            if items.count > 1 {
                Text("\(selection + 1) / \(items.count)")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Color.white)
                    .padding(.horizontal, 10)
                    .frame(height: 28)
                    .background(Color.black.opacity(0.45))
                    .clipShape(Capsule())
                    .accessibilityLabel("Item \(selection + 1) of \(items.count)")
            }
            Spacer()
            if sharesItems, items.indices.contains(selection) { MediaShareButton(item: items[selection]).id(items[selection].id) }
            Button {
                dismiss()
            } label: {
                Icon(.x, size: 18, strokeWidth: 2.4, color: Color.white)
                    .frame(width: 36, height: 36)
                    .background(Color.black.opacity(0.45))
                    .clipShape(Circle())
                    .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close")
            .accessibilityIdentifier("mediaViewerClose")
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s2)
    }

    // MARK: - Pull down to close

    /// 0 at rest, 1 once the media is pulled well down.
    private var pullProgress: CGFloat {
        min(1, pullDown / 400)
    }

    /// A document scrolls its own pages, so a drag down there scrolls it; an enlarged photo is moved around.
    private var closesOnPull: Bool {
        !isZoomed && items.indices.contains(selection) && items[selection].kind != .document
    }

    /// Drag the media down to close the viewer; sideways still pages. Let go
    /// early and it settles back.
    private var pullToClose: some Gesture {
        DragGesture(minimumDistance: 12)
            .onChanged { value in
                // A pinch stays one until every finger is up: the last of them doesn't pull.
                if isZoomed { pullAxis = .horizontal }
                if pullAxis == .undecided {
                    pullAxis = value.translation.height > abs(value.translation.width) ? .vertical : .horizontal
                }
                guard pullAxis == .vertical, closesOnPull else { return }
                pullDown = max(0, value.translation.height)
            }
            .onEnded { value in
                defer { pullAxis = .undecided }
                guard pullAxis == .vertical, closesOnPull else { return }
                if value.translation.height > 120 || value.predictedEndTranslation.height > 260 {
                    dismiss()
                } else {
                    withAnimation(reduceMotion ? nil : .snappy(duration: 0.25)) { pullDown = 0 }
                }
            }
    }

    @ViewBuilder
    private func slide(_ item: PostMediaItem, isActive: Bool, first: Bool) -> some View {
        switch item.kind {
        case .image:
            MediaPhotoSlide(url: item.url, layers: first ? cover : nil, isActive: isActive, isZoomed: $isZoomed, fold: fold)
        case .document:
            // Half folded like a book, the pages are read on one side of the Duo's fold.
            PostPDFSlide(url: item.url).besideFold(at: fold)
        case .video:
            VideoSlideView(url: item.url, isActive: isActive, fold: fold)
        case .livePhoto:
            LivePhotoSlide(item: item, isActive: isActive, fold: fold)
        }
    }
}

/// One Live Photo page; half folded like a book, an upright one is on one side of the Duo's fold.
private struct LivePhotoSlide: View {
    let item: PostMediaItem
    let isActive: Bool
    let fold: CGRect?
    @State private var isUpright = true

    var body: some View {
        LivePhotoTileView(
            stillURL: item.url,
            thumbnailURL: nil,
            videoURL: item.liveVideoURL ?? item.url,
            contentMode: .fit,
            isActive: isActive,
            showsDot: false,
            showsReplayButton: true,
            onFitted: readShape
        )
        .besideFold(isUpright, at: fold)
    }

    private func readShape(_ size: CGSize) {
        isUpright = size.height > size.width
    }
}

// MARK: - Video slide

/// One video page — AVKit player with native controls. Playback starts
/// when the page becomes the selection and pauses when swiped away.
private struct VideoSlideView: View {
    let url: URL
    let isActive: Bool
    let fold: CGRect?

    @State private var player: AVPlayer?
    @State private var localFile: URL?
    @State private var failed = false
    /// Streaming a chat's video didn't work: it is fetched whole instead.
    @State private var needsWholeFile = false
    /// Half folded like a book, an upright video is on one side of the Duo's fold; so is what shows until its shape is known.
    @State private var isUpright = true

    var body: some View {
        ZStack {
            if let player {
                VideoPlayer(player: player)
            } else if failed {
                Text("Couldn't open this video.").foregroundStyle(.white)
            } else {
                ProgressView().tint(Color.white)
            }
        }
        .besideFold(isUpright, at: fold)
        .task(id: needsWholeFile) {
            if player == nil {
                do {
                    let source: URL
                    if ChatMediaURL.isChatFile(url), !needsWholeFile, let stream = await ChatMediaURL.stream(url) {
                        // Plays from its first second while the rest arrives.
                        let item = AVPlayerItem(asset: stream)
                        player = AVPlayer(playerItem: item)
                        if isActive { player?.play() }
                        await readShape()
                        for await status in item.publisher(for: \.status).values where status == .failed {
                            player = nil
                            needsWholeFile = true
                            return
                        }
                        return
                    } else if ChatMediaURL.isChatFile(url) {
                        let file = try await ChatMediaURL.download(raw: url.absoluteString, filename: "video.mp4", mimeType: "video/mp4")
                        if Task.isCancelled {
                            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
                            return
                        }
                        localFile = file
                        source = file
                    } else {
                        source = url
                    }
                    player = AVPlayer(url: source)
                } catch is CancellationError {
                    return
                } catch {
                    failed = true
                }
            }
            if isActive { player?.play() }
            await readShape()
        }
        .onChange(of: isActive) { _, nowActive in
            if nowActive {
                player?.play()
            } else {
                player?.pause()
            }
        }
        .onDisappear {
            player?.pause()
            player = nil
            if let localFile { try? FileManager.default.removeItem(at: localFile.deletingLastPathComponent()) }
            localFile = nil
        }
        .accessibilityLabel("Video player")
    }

    private func readShape() async {
        guard WideLayout.mayBeBigScreen, let asset = player?.currentItem?.asset,
              let track = try? await asset.loadTracks(withMediaType: .video).first,
              let (natural, transform) = try? await track.load(.naturalSize, .preferredTransform) else { return }
        let shown = CGRect(origin: .zero, size: natural).applying(transform)
        isUpright = shown.height > shown.width
    }
}

#Preview("Viewer — mixed media") {
    MediaViewerView(
        items: [
            PostMediaItem(
                id: "0",
                kind: .image,
                url: URL(string: "https://picsum.photos/900/1200")!
            ),
            PostMediaItem(
                id: "1",
                kind: .livePhoto,
                url: URL(string: "https://picsum.photos/901/1200")!,
                liveVideoURL: URL(string: "https://example.com/clip.mov")
            )
        ],
        startIndex: 0
    )
}

/// PDFKit renders every page with scrolling and pinch-to-zoom inside the gallery.
private struct PostPDFSlide: View {
    let url: URL
    @State private var document: PDFDocument?
    @State private var failed = false
    @State private var attempt = 0

    var body: some View {
        Group {
            if let document {
                PostPDFView(document: document)
            } else if failed {
                VStack(spacing: 16) {
                    Text("Couldn't open this PDF.").foregroundStyle(.white)
                    Button("Try again") { attempt += 1 }
                }
            } else {
                ProgressView().tint(.white)
            }
        }
        .padding(.top, 52)
        .task(id: "\(url)-\(attempt)") {
            failed = false
            do {
                let data = try await loadPDF()
                try Task.checkCancellation()
                guard let pdf = PDFDocument(data: data), !pdf.isLocked, pdf.pageCount > 0 else { throw URLError(.cannotDecodeContentData) }
                document = pdf
            } catch is CancellationError {
                return
            } catch {
                failed = true
            }
        }
    }

    private func loadPDF() async throws -> Data {
        if ChatMediaURL.isChatFile(url) { return try await ChatMediaURL.openedData(url, limit: 25 * 1024 * 1024) }
        var request = URLRequest(url: url)
        request.timeoutInterval = 30
        let (bytes, response) = try await URLSession.shared.bytes(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              response.expectedContentLength <= 25 * 1024 * 1024 else { throw URLError(.badServerResponse) }
        var data = Data()
        for try await byte in bytes {
            guard data.count < 25 * 1024 * 1024 else { throw URLError(.dataLengthExceedsMaximum) }
            data.append(byte)
        }
        return data
    }
}

private struct PostPDFView: UIViewRepresentable {
    let document: PDFDocument

    func makeUIView(context _: Context) -> PDFView {
        let view = PDFView()
        view.autoScales = true
        view.displayMode = .singlePageContinuous
        view.displayDirection = .vertical
        view.document = document
        return view
    }

    func updateUIView(_ view: PDFView, context _: Context) {
        if view.document !== document { view.document = document }
    }
}

/// Every item of the post as a thumbnail down the trailing side of the viewer, on a big screen: tap one to show it.
struct MediaViewerFilmstrip: View {
    let items: [PostMediaItem]
    @Binding var selection: Int

    /// The narrowest viewer that keeps the strip beside the pages.
    static let screenWidth: CGFloat = 720
    /// The strip's width, its margins included.
    static let width: CGFloat = 104

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView(.vertical, showsIndicators: false) {
                VStack(spacing: Spacing.s2) {
                    ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                        Button {
                            selection = index
                        } label: {
                            thumbnail(item)
                                .frame(width: 72, height: 72)
                                .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
                                .overlay(
                                    RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
                                        .stroke(Color.white.opacity(index == selection ? 1 : 0), lineWidth: 2)
                                )
                                .opacity(index == selection ? 1 : 0.6)
                                .pointerLift(cornerRadius: Radii.sm)
                        }
                        .buttonStyle(.plain)
                        .id(index)
                        .accessibilityLabel("Item \(index + 1) of \(items.count)")
                        .accessibilityAddTraits(index == selection ? .isSelected : [])
                    }
                }
                .padding(.vertical, Spacing.s3)
                .frame(width: Self.width)
            }
            // The item open shows in the strip: from the start (once the strip is laid out), and as the pages move.
            .onAppear {
                Task { @MainActor in proxy.scrollTo(selection, anchor: .center) }
            }
            .onChange(of: selection) { _, now in
                withAnimation { proxy.scrollTo(now, anchor: .center) }
            }
        }
        .accessibilityIdentifier("mediaViewerFilmstrip")
    }

    @ViewBuilder
    private func thumbnail(_ item: PostMediaItem) -> some View {
        let still: URL? = switch item.kind {
        case .image, .livePhoto: item.thumbnailURL ?? item.url
        case .video, .document: item.thumbnailURL
        }
        // Memory only, as the slides: chat photos must not stay on disk.
        CachedAsyncImage(url: still, keepsOnDisk: false, maxPixelSize: 216) { phase in
            if case let .success(image) = phase {
                image.resizable().scaledToFill()
            } else {
                ZStack {
                    Color.white.opacity(0.12)
                    Icon(item.kind == .document ? .fileText : item.kind == .video ? .play : .image, size: 22, color: .white)
                }
            }
        }
    }
}
