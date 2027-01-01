//
//  MomentsStudioFrontBack.swift
//  Pantopus
//
//  "Pulse, reinvented", front and back together (DESIGN row 7): the back camera and the front camera in one shot,
//  the small picture inside the big one. It is a mode the person picks in the Studio's camera ("Front and back"),
//  never the default, and only while the switch is on and the phone can run two cameras at once
//  (`AVCaptureMultiCamSession.isMultiCamSupported`). Today's camera and its capture session are left exactly as they
//  are: they stop while this mode is open and start again when it closes, and the shot reaches the Studio as an
//  ordinary photo (`tookPhoto`), so nothing new is sent and a reader with the switch off sees the same picture.
//
//  A simulator has no camera: on simulator builds only, two stand-in pictures go through this same code (the small
//  picture inside the big one, swapping them, the Studio taking the result), so what runs on the phone is seen
//  running. The real two-camera capture needs a real iPhone.
//

import AVFoundation
import SwiftUI
import UIKit

enum MomentsFrontBack {
    /// This phone runs two cameras at once; a simulator build runs the stand-in.
    static var available: Bool {
        #if targetEnvironment(simulator)
        true
        #else
        AVCaptureMultiCamSession.isMultiCamSupported
        #endif
    }

    /// The small picture on the screen: 118 by 157 points, 16 from the left and 140 under the top of the safe area, so
    /// the viewer's name row and chips, over the top of every Moment, never cover it.
    static func smallFrame(safeTop: CGFloat) -> CGRect {
        CGRect(x: 16, y: safeTop + 140, width: 118, height: 157)
    }

    /// The same in a tall frame `width` wide on a wide screen (an iPad window, the open Duo), which is wider or narrower
    /// than a phone: sized and placed by the frame, so on a phone it shows as big as one taken there. 28 more from the
    /// top: a 9:16 picture reaches the very top of the shortest phones, under their status bar.
    static func smallFrame(inFrame width: CGFloat) -> CGRect {
        let scale = width / phoneWidth
        return smallFrame(safeTop: 28).applying(CGAffineTransform(scaleX: scale, y: scale))
    }

    /// The phone the small picture's numbers were drawn on.
    private static let phoneWidth: CGFloat = 393

    /// The picture exactly as the screen showed it: `big` cut to the screen's shape (centred, as the preview fills
    /// the screen), and `small` filling `inset` (in the screen's points) with rounded corners and a white edge. So the
    /// viewer, which fills the screen the same way, shows all of it, the small picture included.
    static func compose(big: UIImage, small: UIImage, screen: CGSize, inset: CGRect) -> UIImage {
        let crop = fill(big.size, in: screen)
        // The output keeps the big picture's own detail: as many pixels as the part of it that showed.
        let points = CGSize(width: screen.width * crop.scale, height: screen.height * crop.scale)
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = big.scale
        format.opaque = true
        return UIGraphicsImageRenderer(size: points, format: format).image { _ in
            big.draw(in: CGRect(
                x: -crop.offset.x,
                y: -crop.offset.y,
                width: big.size.width,
                height: big.size.height
            ))
            let box = CGRect(
                x: inset.minX * crop.scale,
                y: inset.minY * crop.scale,
                width: inset.width * crop.scale,
                height: inset.height * crop.scale
            )
            let edge = 3 * crop.scale
            let radius = 14 * crop.scale
            UIColor.white.setFill()
            UIBezierPath(roundedRect: box.insetBy(dx: -edge / 2, dy: -edge / 2), cornerRadius: radius + edge / 2).fill()
            UIBezierPath(roundedRect: box.insetBy(dx: edge / 2, dy: edge / 2), cornerRadius: radius - edge / 2).addClip()
            let inner = fill(small.size, in: box.size)
            small.draw(in: CGRect(
                x: box.minX - inner.offset.x / inner.scale,
                y: box.minY - inner.offset.y / inner.scale,
                width: small.size.width / inner.scale,
                height: small.size.height / inner.scale
            ))
        }
    }

    /// How `picture` fills `frame` centred (aspect fill): `scale` is the picture's points per frame point, `offset`
    /// where the frame's corner falls in the picture.
    static func fill(_ picture: CGSize, in frame: CGSize) -> (scale: CGFloat, offset: CGPoint) {
        let scale = min(picture.width / max(frame.width, 1), picture.height / max(frame.height, 1))
        let shown = CGSize(width: frame.width * scale, height: frame.height * scale)
        return (scale, CGPoint(x: (picture.width - shown.width) / 2, y: (picture.height - shown.height) / 2))
    }
}

/// Both cameras at once (`AVCaptureMultiCamSession`), each with its own picture and preview. Made only when the
/// person opens the mode; today's `MomentsCameraController` is not touched.
final class MomentsFrontBackCamera: NSObject, @unchecked Sendable {
    let session = AVCaptureMultiCamSession()
    let backPreview: AVCaptureVideoPreviewLayer
    let frontPreview: AVCaptureVideoPreviewLayer
    private let queue = DispatchQueue(label: "app.pantopus.ios.moments.frontback")
    private var outputs: [AVCaptureDevice.Position: AVCapturePhotoOutput] = [:]
    private var configured: Bool?
    private var shots: [Shot] = []
    /// Keep each camera's live picture, and its half of the shot, upright on an iPad or the open Duo held sideways.
    @MainActor private(set) lazy var turns: [AVCaptureDevice.Position: MomentsCameraTurn] = [
        .back: turn(.back), .front: turn(.front)
    ]

    override init() {
        backPreview = AVCaptureVideoPreviewLayer(sessionWithNoConnection: session)
        frontPreview = AVCaptureVideoPreviewLayer(sessionWithNoConnection: session)
        backPreview.videoGravity = .resizeAspectFill
        frontPreview.videoGravity = .resizeAspectFill
        super.init()
    }

    /// Sets up both cameras and starts them; false where the phone can't (or the camera isn't allowed).
    func start() async -> Bool {
        guard AVCaptureMultiCamSession.isMultiCamSupported, await AVCaptureDevice.requestAccess(for: .video) else { return false }
        return await withCheckedContinuation { continuation in
            queue.async { [self] in
                if configured == nil { configured = configure() }
                if configured == true, !session.isRunning { session.startRunning() }
                if configured == true { turnsWithCameras() }
                continuation.resume(returning: configured == true)
            }
        }
    }

    func stop() {
        queue.async { [self] in
            if session.isRunning { session.stopRunning() }
        }
    }

    /// On `queue`, once both run: each is kept upright from now on.
    private func turnsWithCameras() {
        let devices = session.inputs.compactMap { ($0 as? AVCaptureDeviceInput)?.device }
        Task { @MainActor in
            for device in devices {
                turns[device.position]?.use(device)
            }
        }
    }

    @MainActor
    private func turn(_ position: AVCaptureDevice.Position) -> MomentsCameraTurn {
        MomentsCameraTurn { [weak self] angle in
            guard let self else { return }
            queue.async {
                guard let connection = self.outputs[position]?.connection(with: .video),
                      connection.isVideoRotationAngleSupported(angle) else { return }
                connection.videoRotationAngle = angle
            }
        }
    }

    /// Both pictures, taken together; nil if either failed.
    func take() async -> (back: UIImage, front: UIImage)? {
        async let back = take(.back)
        async let front = take(.front)
        guard let back = await back, let front = await front else { return nil }
        return (back, front)
    }

    private func take(_ position: AVCaptureDevice.Position) async -> UIImage? {
        await withCheckedContinuation { continuation in
            queue.async { [self] in
                // Only running cameras with a live connection take a photo (asked otherwise, the system raises an
                // exception that ends the app).
                guard session.isRunning, let output = outputs[position], let connection = output.connection(with: .video),
                      connection.isActive, connection.isEnabled else { return continuation.resume(returning: nil) }
                let shot = Shot()
                shot.done = { [weak self, weak shot] image in
                    continuation.resume(returning: image)
                    guard let self, let shot else { return }
                    queue.async { self.shots.removeAll { $0 === shot } }
                }
                shots.append(shot)
                output.capturePhoto(with: AVCapturePhotoSettings(), delegate: shot)
            }
        }
    }

    private func configure() -> Bool {
        session.beginConfiguration()
        defer { session.commitConfiguration() }
        for (position, preview) in [(AVCaptureDevice.Position.back, backPreview), (.front, frontPreview)] {
            guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: position),
                  let input = try? AVCaptureDeviceInput(device: device), session.canAddInput(input) else { return false }
            session.addInputWithNoConnections(input)
            guard let port = input.ports(for: .video, sourceDeviceType: device.deviceType, sourceDevicePosition: position).first
            else { return false }
            let output = AVCapturePhotoOutput()
            guard session.canAddOutput(output) else { return false }
            session.addOutputWithNoConnections(output)
            let taking = AVCaptureConnection(inputPorts: [port], output: output)
            guard session.canAddConnection(taking) else { return false }
            session.addConnection(taking)
            upright(taking, front: position == .front)
            let showing = AVCaptureConnection(inputPort: port, videoPreviewLayer: preview)
            guard session.canAddConnection(showing) else { return false }
            session.addConnection(showing)
            upright(showing, front: position == .front)
            outputs[position] = output
        }
        // Two cameras at full size can be more than the phone can run: then the mode says so and stays shut.
        return session.hardwareCost <= 1
    }

    /// Portrait to start with (an iPad and the open Duo then turn with the screen, `turns`); the front camera as a
    /// mirror, as today's camera shows it.
    private func upright(_ connection: AVCaptureConnection, front: Bool) {
        let angle = MomentsCameraTurn.upright
        if connection.isVideoRotationAngleSupported(angle) { connection.videoRotationAngle = angle }
        if front, connection.isVideoMirroringSupported {
            connection.automaticallyAdjustsVideoMirroring = false
            connection.isVideoMirrored = true
        }
    }

    private final class Shot: NSObject, AVCapturePhotoCaptureDelegate, @unchecked Sendable {
        var done: ((UIImage?) -> Void)?
        private let lock = NSLock()

        /// Answers once: with the photo, or with none when the capture ended without one.
        private func finish(_ image: UIImage?) {
            lock.lock()
            let answer = done
            done = nil
            lock.unlock()
            answer?(image)
        }

        func photoOutput(_: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error _: (any Error)?) {
            finish(photo.fileDataRepresentation().flatMap(UIImage.init(data:)))
        }

        /// A capture that failed before a photo was made calls only this: without it the shot was waited for for good.
        func photoOutput(_: AVCapturePhotoOutput, didFinishCaptureFor _: AVCaptureResolvedPhotoSettings, error _: (any Error)?) {
            finish(nil)
        }
    }
}

/// The Studio camera's "Front and back" button, and the mode it opens. Nothing shows, and nothing of the mode runs,
/// with the switch off or on a phone that can't run two cameras at once.
struct MomentsStudioFrontBackEntry: View {
    let model: MomentsComposerModel
    @State private var flags = PulseReinventedFlags.shared
    @State private var open = false
    @Environment(\.appSceneID) private var sceneID
    @Environment(\.momentsDuoScreen) private var duo

    var body: some View {
        // Only once today's camera is running (the simulator's stand-in needs none): with the camera not allowed, the
        // mode opened and said this phone can't use both cameras.
        if flags.isOn, MomentsFrontBack.available, model.wantsCamera, !model.camera.recording,
           model.camera.ready == true || MomentsFrontBackStandIn.isOn {
            VStack {
                // In two halves (a big screen held sideways) it stands in the controls' half, under the flash: a third of
                // the way down the screen it lay over the button that switches cameras, or over the shutter.
                if duo.pose.isWide {
                    Color.clear.frame(height: max(duo.card.minY + 76 - duo.insets.top, 0))
                } else {
                    Spacer()
                }
                HStack {
                    Spacer()
                    Button { pick() } label: {
                        HStack(spacing: 10) {
                            Text("Front and back")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(.white)
                                .shadow(color: .black.opacity(0.55), radius: 4, x: 0, y: 1)
                            MomentsFrontBackGlyph()
                                .frame(width: 44, height: 44)
                                .background(Circle().fill(Color.black.opacity(0.42)))
                        }
                        .contentShape(Rectangle())
                        .pointerHighlight(cornerRadius: Radii.md)
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Front and back together")
                    .accessibilityHint("Takes the back and front cameras in one shot")
                    .accessibilityIdentifier("moments.studio.frontBack.open")
                }
                .padding(.trailing, duo.pose.isWide ? duo.size.width - duo.insets.trailing - duo.card.maxX : Spacing.s4)
                Spacer()
                Spacer()
            }
            .fullScreenCover(isPresented: $open) {
                MomentsFrontBackScreen { image in
                    open = false
                    if let image { model.tookPhoto(image) } else { Task { await model.camera.start() } }
                }
            }
            // This button, and the mode with it, went away while the mode was open (the switch was turned off): the
            // mode never answered, so today's camera, stopped to make room for it, starts again here. Left stopped, the
            // camera screen stayed black.
            .onDisappear {
                guard open else { return }
                open = false
                // Its window was closed: nothing shows the camera until the Studio comes up in another, which starts it.
                if let sceneID, AppScenes.scene(withID: sceneID) == nil { return }
                // Or the Studio was brought to another window, where the camera has started already.
                let studio = ReinventedStudioPresenter.shared
                if let open = studio.composing, open.model === model, !studio.isOver(sceneID) { return }
                if model.wantsCamera { Task { await model.camera.start() } }
            }
        }
    }

    /// Today's camera lets go of the back camera first; it starts again if the person comes back without a shot.
    private func pick() {
        model.camera.stop()
        open = true
    }
}

/// Two overlapping frames: the small picture inside the big one.
private struct MomentsFrontBackGlyph: View {
    var body: some View {
        ZStack(alignment: .topLeading) {
            RoundedRectangle(cornerRadius: 4).stroke(.white, lineWidth: 2.2).frame(width: 20, height: 22)
            RoundedRectangle(cornerRadius: 2.5).fill(.white).frame(width: 8, height: 10).offset(x: 3.5, y: 3.5)
        }
        .frame(width: 20, height: 22)
    }
}
