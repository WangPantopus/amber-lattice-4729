//
//  MomentsCameraTurn.swift
//  Pantopus
//
//  Keeps a Moments camera upright on a screen that turns: an iPad, and the open
//  iPhone Duo held sideways. The camera's live picture was always turned for a
//  screen held upright, so on an iPad held sideways the picture, and the photo
//  or video taken, lay on their side. The system says how far to turn each
//  camera for the screen as it is held (an iPad's front camera may sit on its
//  long edge, so front and back can differ), and what is taken turns as the live
//  picture does. Held sideways the camera sees wide while its frame is tall, so a
//  photo is then cut to the frame (`cutToTallFrame`), and a video fills its canvas
//  (`MomentsComposerModel.tookVideo`). An iPhone keeps the app upright, so nothing
//  here runs there.
//

import AVFoundation
import UIKit

/// One camera's turn: the way its live picture, and what it takes, is turned to stay upright.
@MainActor
final class MomentsCameraTurn {
    /// Upright on a screen held upright: every iPhone, always.
    nonisolated static let upright: CGFloat = 90

    private weak var layer: AVCaptureVideoPreviewLayer?
    private var device: AVCaptureDevice?
    private var coordinator: AVCaptureDevice.RotationCoordinator?
    private var watch: NSKeyValueObservation?
    /// The new angle, for what the camera takes.
    private let onTurn: (CGFloat) -> Void

    init(onTurn: @escaping (CGFloat) -> Void) {
        self.onTurn = onTurn
    }

    /// The camera now running, or the other one after a switch.
    func use(_ device: AVCaptureDevice) {
        self.device = device
        follow()
    }

    /// The live picture is on screen in `layer`: call it again whenever the layer enters a window, since the system
    /// answers only for a layer on screen.
    func show(on layer: AVCaptureVideoPreviewLayer) {
        self.layer = layer
        follow()
    }

    private func follow() {
        watch = nil
        coordinator = nil
        guard WideLayout.mayBeBigScreen, let device, let layer else { return }
        let made = AVCaptureDevice.RotationCoordinator(device: device, previewLayer: layer)
        coordinator = made
        // Told on the main queue, now and each time the screen turns (a half turn doesn't lay the screen out again).
        watch = made.observe(\.videoRotationAngleForHorizonLevelPreview, options: [.initial, .new]) { [weak self] _, change in
            guard let angle = change.newValue else { return }
            MainActor.assumeIsolated { self?.turn(to: angle) }
        }
    }

    private func turn(to angle: CGFloat) {
        guard let connection = layer?.connection, connection.isVideoRotationAngleSupported(angle) else { return }
        if connection.videoRotationAngle != angle { connection.videoRotationAngle = angle }
        onTurn(angle)
    }
}

extension UIImage {
    /// A camera's photo as its tall frame showed it: a wide one (taken on a screen held sideways) keeps its middle, 9:16.
    /// Any other is returned untouched, so an iPhone's always is.
    func cutToTallFrame() -> UIImage {
        guard size.width > size.height else { return self }
        let frame = CGSize(width: (size.height * MomentPlacement.canvas).rounded(), height: size.height)
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = scale
        format.opaque = true
        return UIGraphicsImageRenderer(size: frame, format: format).image { _ in
            draw(at: CGPoint(x: (frame.width - size.width) / 2, y: 0))
        }
    }
}
