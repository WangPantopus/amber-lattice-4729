//
//  MediaPhotoSlide.swift
//  Pantopus
//
//  One photo of the full-screen viewer. On a big screen (an iPad, the open iPhone Duo) a pinch or a double-tap
//  enlarges it and a finger moves around it, as in the system's photo viewer; at its resting size a drag pages or
//  closes, as before. Phones, and the closed Duo, keep the photo as it was.
//

import SwiftUI
import UIKit

struct MediaPhotoSlide: View {
    let url: URL
    /// What the author placed on the photo, drawn over it ("Pulse, reinvented"); nil for nothing.
    let layers: PostMediaCover?
    /// The page shown now: a page left goes back to its resting size.
    let isActive: Bool
    @Binding var isZoomed: Bool
    /// The half-folded Duo's crease through the page at rest, as the viewer reads it.
    let fold: CGRect?

    /// Taller than wide: half folded like a book, it is shown on one side of the Duo's fold. So is the spinner, until the
    /// photo's shape is known.
    @State private var isUpright = true

    var body: some View {
        if WideLayout.mayBeBigScreen {
            // One view, folded or open; it enlarges only while the Duo is open.
            MediaZoom(enlarges: WideLayout.isBigScreen, isActive: isActive, isZoomed: $isZoomed) { zoom in
                photo { size in
                    zoom.view?.fitted = size
                    isUpright = size.height > size.width
                }
                .accessibilityZoomAction { zoom.view?.step(larger: $0.direction == .zoomIn) }
            }
            .besideFold(isUpright, at: fold)
        } else {
            photo { _ in }
        }
    }

    private func photo(onFitted: @escaping (CGSize) -> Void) -> some View {
        CachedAsyncImage(url: url, keepsOnDisk: false) { phase in
            switch phase {
            case let .success(image):
                image
                    .resizable()
                    .scaledToFit()
                    .onGeometryChange(for: CGSize.self) { $0.size } action: { onFitted($0) }
                    // Over the photo's own frame: what its author placed on it.
                    .overlay {
                        if let layers {
                            ReinventedPostLayersOverlay(postId: layers.postId, authorId: layers.authorId)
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
    }
}

/// For the content of a `MediaZoom` to tell the scroll view around it what it needs.
@MainActor
final class MediaZoomHandle {
    fileprivate(set) weak var view: MediaZoomView?
}

/// Its content, as large as the room offered, in a scroll view that enlarges it. The content sits in the screen as any
/// part of it does: it has the screen's environment, and what it opens (a sheet) opens over the screen.
private struct MediaZoom<Content: View>: UIViewControllerRepresentable {
    let enlarges: Bool
    let isActive: Bool
    @Binding var isZoomed: Bool
    let content: (MediaZoomHandle) -> Content

    func makeCoordinator() -> MediaZoomHandle {
        MediaZoomHandle()
    }

    func makeUIViewController(context: Context) -> MediaZoomController {
        let controller = MediaZoomController(content: hosted(context))
        context.coordinator.view = controller.zoomView
        return controller
    }

    func updateUIViewController(_ controller: MediaZoomController, context: Context) {
        controller.host.rootView = hosted(context)
        controller.zoomView.onZoomed = { if isZoomed != $0 { isZoomed = $0 } }
        controller.zoomView.enlarges = enlarges
        if !isActive { controller.zoomView.rest() }
    }

    private func hosted(_ context: Context) -> AnyView {
        AnyView(content(context.coordinator).environment(\.self, context.environment))
    }
}

final class MediaZoomController: UIViewController {
    let host: UIHostingController<AnyView>
    let zoomView: MediaZoomView

    init(content: AnyView) {
        host = UIHostingController(rootView: content)
        host.safeAreaRegions = []
        host.view.backgroundColor = .clear
        zoomView = MediaZoomView(page: host.view)
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func loadView() {
        view = zoomView
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        addChild(host)
        zoomView.addSubview(host.view)
        host.didMove(toParent: self)
    }
}

final class MediaZoomView: UIScrollView, UIScrollViewDelegate {
    /// The photo's size at rest, in the middle of the room; the bars beside it aren't moved into. Zero until there is one.
    var fitted: CGSize = .zero {
        didSet {
            setLimits()
            keepOffBars()
        }
    }

    /// Off on the closed Duo, where a photo stays as it is on a phone.
    var enlarges = true {
        didSet {
            guard enlarges != oldValue else { return }
            if !enlarges { rest() }
            setLimits()
        }
    }

    var onZoomed: (Bool) -> Void = { _ in }

    private let page: UIView
    private let twice = UITapGestureRecognizer()
    private var laidOutFor: CGSize = .zero
    private var isEnlarged = false
    /// The part of the photo in the middle of the room, as shares of its width and height: a turn or a resize keeps it.
    private var middle = CGPoint(x: 0.5, y: 0.5)

    init(page: UIView) {
        self.page = page
        super.init(frame: .zero)
        delegate = self
        backgroundColor = .clear
        showsVerticalScrollIndicator = false
        showsHorizontalScrollIndicator = false
        contentInsetAdjustmentBehavior = .never
        decelerationRate = .fast
        bouncesZoom = false
        // At rest the pages' own swipe and the pull that closes have the finger.
        panGestureRecognizer.isEnabled = false
        twice.addTarget(self, action: #selector(doubleTapped(_:)))
        twice.numberOfTapsRequired = 2
        addGestureRecognizer(twice)
        setLimits()
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let room = bounds.size
        guard room != laidOutFor, room.width > 0, room.height > 0 else { return }
        // Turned or resized: the photo fits the new room and, enlarged, stays as large against it, the same part of it in
        // the middle.
        let scale = zoomScale
        let kept = middle
        laidOutFor = room
        zoomScale = 1
        page.frame = CGRect(origin: .zero, size: room)
        contentSize = room
        if scale > 1.01, fitted.width > 0, fitted.height > 0 {
            let fit = min(room.width / fitted.width, room.height / fitted.height)
            fitted = CGSize(width: fitted.width * fit, height: fitted.height * fit)
            zoomScale = scale
            show(kept)
        }
        keepOffBars()
        settle()
    }

    /// Moves the enlarged photo so this part of it is in the middle of the room, or as near as its edges allow.
    private func show(_ part: CGPoint) {
        keepOffBars()
        func place(_ share: CGFloat, room: CGFloat, photo: CGFloat, before: CGFloat, length: CGFloat) -> CGFloat {
            // The bar before the photo is out of reach (`before`, below zero), and so is the one after it.
            let first = -before
            let last = max(first, length + before - room)
            return min(max((room / 2 + (share - 0.5) * photo) * zoomScale - room / 2, first), last)
        }
        contentOffset = CGPoint(
            x: place(part.x, room: laidOutFor.width, photo: fitted.width, before: contentInset.left, length: contentSize.width),
            y: place(part.y, room: laidOutFor.height, photo: fitted.height, before: contentInset.top, length: contentSize.height)
        )
    }

    func scrollViewDidScroll(_: UIScrollView) {
        // Not while the room changes: the offset is still the old room's.
        guard bounds.size == laidOutFor, fitted.width > 0, fitted.height > 0 else { return }
        let seen = convert(CGPoint(x: bounds.midX, y: bounds.midY), to: page)
        middle = CGPoint(
            x: 0.5 + (seen.x - page.bounds.midX) / fitted.width,
            y: 0.5 + (seen.y - page.bounds.midY) / fitted.height
        )
    }

    /// Nothing to enlarge until the photo is there, nor on the closed Duo.
    private func setLimits() {
        let canEnlarge = enlarges && fitted.width > 0 && fitted.height > 0
        maximumZoomScale = canEnlarge ? 5 : 1
        twice.isEnabled = canEnlarge
    }

    /// Back to the resting size, for a page that was left.
    func rest() {
        guard isEnlarged else { return }
        zoomScale = 1
        settle()
    }

    /// One step larger or smaller, for VoiceOver's zoom.
    func step(larger: Bool) {
        setZoomScale(min(maximumZoomScale, max(1, zoomScale * (larger ? 1.5 : 1 / 1.5))), animated: true)
    }

    /// The bars beside a photo grow with it. As much of them as the photo leaves room for stays; past that they are
    /// kept out of reach, so the photo's edge stops at the screen's.
    private func keepOffBars() {
        func bar(_ room: CGFloat, _ photo: CGFloat) -> CGFloat {
            guard photo > 0 else { return 0 }
            return -max(0, min((room - photo) / 2 * zoomScale, room * (zoomScale - 1) / 2))
        }
        let across = bar(laidOutFor.width, fitted.width)
        let down = bar(laidOutFor.height, fitted.height)
        contentInset = UIEdgeInsets(top: down, left: across, bottom: down, right: across)
    }

    private func settle() {
        tell(zoomScale > 1.01)
    }

    private func tell(_ enlarged: Bool) {
        panGestureRecognizer.isEnabled = enlarged
        guard enlarged != isEnlarged else { return }
        isEnlarged = enlarged
        // After the layout or update pass that may have led here.
        Task { @MainActor [weak self] in
            guard let self else { return }
            onZoomed(isEnlarged)
        }
    }

    @objc private func doubleTapped(_ tap: UITapGestureRecognizer) {
        guard zoomScale <= 1.01 else {
            setZoomScale(1, animated: true)
            return
        }
        let point = tap.location(in: page)
        let size = CGSize(width: bounds.width / 2.5, height: bounds.height / 2.5)
        zoom(to: CGRect(x: point.x - size.width / 2, y: point.y - size.height / 2, width: size.width, height: size.height), animated: true)
    }

    func viewForZooming(in _: UIScrollView) -> UIView? {
        page
    }

    /// From the pinch's first moment, so its fingers don't also pull the viewer closed.
    func scrollViewWillBeginZooming(_: UIScrollView, with _: UIView?) {
        tell(true)
    }

    func scrollViewDidZoom(_: UIScrollView) {
        keepOffBars()
    }

    func scrollViewDidEndZooming(_: UIScrollView, with _: UIView?, atScale _: CGFloat) {
        settle()
    }
}
