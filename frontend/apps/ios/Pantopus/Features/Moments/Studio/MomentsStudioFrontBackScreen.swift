//
//  MomentsStudioFrontBackScreen.swift
//  Pantopus
//
//  The screen of front and back together (`MomentsStudioFrontBack.swift`): the big picture, the small one inside it,
//  the shutter, swap and close. Full screen on a phone; on a wide screen (an iPad window, the open Duo held sideways)
//  the shot is framed on the left with the controls on the right, as the Studio's camera is; on the Duo standing on a
//  table it is framed on the half that stands, with the controls on the flat one.
//

import AVFoundation
import SwiftUI
import UIKit

/// Front and back together, full screen: the big picture, the small one at the top left (a tap on it swaps them),
/// the shutter, and close. `done` gets the one picture, exactly as the screen showed it, or nil when the person closes it.
struct MomentsFrontBackScreen: View {
    let done: (UIImage?) -> Void
    /// Made only on a phone that can run two cameras at once (never on a simulator).
    @State private var camera: MomentsFrontBackCamera?
    /// nil while starting; false where it can't run here.
    @State private var ready: Bool?
    /// The front camera is the big picture.
    @State private var frontBig = false
    @State private var taking = false
    /// The screen's safe area (a reader that ignores it sees none, so it is read behind the screen).
    @State private var safe = EdgeInsets()
    /// How the screen is held: the Studio's until this screen reads its own.
    @Environment(\.momentsDuoScreen) private var opener
    @State private var ownScreen: MomentsDuoScreen?

    private var duo: MomentsDuoScreen {
        ownScreen ?? opener
    }

    var body: some View {
        GeometryReader { geo in
            // On a wide screen (an iPad window, the open Duo held sideways) the shot is framed in the Moment's tall shape
            // on the left half with the controls on the right, as the camera's is; standing on a table, on the half that
            // stands (`tableFrame`); elsewhere it fills the screen.
            let wide = duo.pose.isWide
            let framed = wide ? duo.leftCard : duo.tableFrame
            let frame = framed ?? CGRect(origin: .zero, size: geo.size)
            let inset = framed == nil
                ? MomentsFrontBack.smallFrame(safeTop: safe.top)
                : MomentsFrontBack.smallFrame(inFrame: frame.width)
            ZStack(alignment: .topLeading) {
                Color.black
                ZStack {
                    // The big picture fills the frame centred, as the viewer will show the shot, and is never wider.
                    Color.clear
                        .overlay { big }
                        .clipped()
                    if ready == true || MomentsFrontBackStandIn.isOn {
                        small(inset.size).position(x: inset.midX, y: inset.midY)
                    }
                }
                .frame(width: frame.width, height: frame.height)
                .clipShape(RoundedRectangle(cornerRadius: wide ? 28 : 0, style: .continuous))
                .offset(x: frame.minX, y: frame.minY)
                if framed != nil {
                    halfControls(in: wide ? duo.card : duo.flatHalf, shot: frame.size, inset: inset)
                } else {
                    controls(screen: geo.size, inset: inset)
                        .padding(.top, safe.top)
                        .padding(.bottom, safe.bottom)
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
        }
        .ignoresSafeArea()
        .readsMomentsDuoScreen(Binding(get: { duo }, set: { ownScreen = $0 }))
        .background {
            GeometryReader { area in
                Color.clear
                    .onAppear { safe = area.safeAreaInsets }
                    .onChange(of: area.safeAreaInsets) { _, insets in safe = insets }
            }
        }
        .environment(\.colorScheme, .dark)
        .closesOnEscape { done(nil) }
        .task {
            guard !MomentsFrontBackStandIn.isOn else { return }
            guard AVCaptureMultiCamSession.isMultiCamSupported else {
                ready = false
                return
            }
            let made = camera ?? MomentsFrontBackCamera()
            camera = made
            ready = await made.start()
        }
        .restsWithItsWindow {
            camera?.stop()
        } wakes: {
            guard let camera else { return }
            Task { ready = await camera.start() }
        }
        .onDisappear { camera?.stop() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("moments.studio.frontBack")
    }

    private func controls(screen: CGSize, inset: CGRect) -> some View {
        VStack(spacing: 0) {
            HStack {
                Spacer()
                close(fill: Color.black.opacity(0.42))
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s2)
            Spacer(minLength: 0)
            if ready == false, !MomentsFrontBackStandIn.isOn {
                unavailable
                Spacer(minLength: 0)
            }
            title
                .shadow(color: .black.opacity(0.6), radius: 1.5, x: 0, y: 1)
                .padding(.bottom, Spacing.s4)
            HStack {
                Color.clear.frame(width: 86, height: 1)
                Spacer(minLength: 0)
                shutter(screen: screen, inset: inset)
                Spacer(minLength: 0)
                swapButton(fill: Color.black.opacity(0.42))
                    .frame(width: 86)
            }
            .padding(.horizontal, Spacing.s1)
            .padding(.bottom, 24)
        }
    }

    /// The half without the picture, over plain black: a wide screen's right half, in the places the camera's own controls
    /// have there (board O7), or the flat half on a table, the shutter and the swap as near each other as on the right one.
    private func halfControls(in column: CGRect, shot: CGSize, inset: CGRect) -> some View {
        VStack(spacing: 0) {
            HStack {
                close(fill: Color.white.opacity(0.14))
                Spacer(minLength: 0)
            }
            .padding(.top, 2)
            Spacer(minLength: 0)
                .frame(maxHeight: 120)
            HStack(spacing: 0) {
                Color.clear.frame(width: 50, height: 1)
                Spacer(minLength: 0)
                shutter(screen: shot, inset: inset)
                Spacer(minLength: 0)
                swapButton(fill: Color.white.opacity(0.14))
                    .frame(width: 50)
            }
            .padding(.horizontal, 30)
            .frame(maxWidth: duo.pose.isWide ? .infinity : 420)
            title
                .padding(.top, Spacing.s6)
            if ready == false, !MomentsFrontBackStandIn.isOn {
                unavailable
                    .padding(.top, Spacing.s4)
            }
            Spacer(minLength: 0)
        }
        .frame(width: column.width, height: column.height)
        .offset(x: column.minX, y: column.minY)
    }

    private func close(fill: Color) -> some View {
        Button { done(nil) } label: {
            Icon(.x, size: 22, strokeWidth: 2.4, color: .white)
                .frame(width: 44, height: 44)
                .background(Circle().fill(fill))
                .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Close front and back")
        .accessibilityIdentifier("moments.studio.frontBack.close")
    }

    private var title: some View {
        Text(MomentsFrontBackStandIn.isOn ? "Stand-in pictures: this build has no camera." : "Front and back together")
            .font(.system(size: 14, weight: .medium))
            .foregroundStyle(.white)
    }

    private var unavailable: some View {
        Text("This \(WideLayout.isPad ? "iPad" : "phone") can't use both cameras at once.")
            .font(.system(size: 15, weight: .semibold))
            .foregroundStyle(.white)
            .multilineTextAlignment(.center)
            .padding(.horizontal, Spacing.s6)
            .accessibilityIdentifier("moments.studio.frontBack.unavailable")
    }

    private func swapButton(fill: Color) -> some View {
        Button { swap() } label: {
            Icon(.switchCamera, size: 24, color: .white)
                .frame(width: 48, height: 48)
                .background(Circle().fill(fill))
                .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(frontBig ? "Show the back camera big" : "Show the front camera big")
        .accessibilityIdentifier("moments.studio.frontBack.swap")
    }

    private var big: some View {
        picture(front: frontBig)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(frontBig ? "Front camera" : "Back camera")
    }

    private func small(_ size: CGSize) -> some View {
        Button { swap() } label: {
            Color.clear
                .overlay { picture(front: !frontBig) }
                .frame(width: size.width, height: size.height)
                .clipShape(RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(.white, lineWidth: 3))
                .shadow(color: .black.opacity(0.35), radius: 6, x: 0, y: 2)
                .pointerLift(cornerRadius: 14)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(frontBig ? "Back camera, small. Tap to swap" : "Front camera, small. Tap to swap")
        .accessibilityIdentifier("moments.studio.frontBack.small")
    }

    @ViewBuilder
    private func picture(front: Bool) -> some View {
        if MomentsFrontBackStandIn.isOn {
            Image(uiImage: MomentsFrontBackStandIn.picture(front: front))
                .resizable()
                .scaledToFill()
        } else if ready == true, let camera {
            MomentsFrontBackPreview(
                layer: front ? camera.frontPreview : camera.backPreview,
                turn: camera.turns[front ? .front : .back]
            )
        } else {
            Color.black
        }
    }

    private func shutter(screen: CGSize, inset: CGRect) -> some View {
        Button { shoot(screen: screen, inset: inset) } label: {
            ZStack {
                Circle().stroke(.white, lineWidth: 4).frame(width: 80, height: 80)
                Circle().fill(.white).frame(width: 66, height: 66)
            }
            .opacity(taking ? 0.5 : 1)
            .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .disabled(taking || !(ready == true || MomentsFrontBackStandIn.isOn))
        .accessibilityLabel("Take front and back")
        .accessibilityIdentifier("moments.studio.frontBack.shutter")
    }

    private func swap() {
        withAnimation(.easeInOut(duration: 0.2)) { frontBig.toggle() }
    }

    private func shoot(screen: CGSize, inset: CGRect) {
        guard !taking, screen.width > 0, screen.height > 0 else { return }
        taking = true
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        Task {
            let pair: (back: UIImage, front: UIImage)? = MomentsFrontBackStandIn.isOn
                ? (MomentsFrontBackStandIn.picture(front: false), MomentsFrontBackStandIn.picture(front: true))
                : await camera?.take()
            taking = false
            guard let pair else { return }
            let big = frontBig ? pair.front : pair.back
            let small = frontBig ? pair.back : pair.front
            done(MomentsFrontBack.compose(big: big, small: small, screen: screen, inset: inset))
        }
    }
}

/// One camera's live picture, edge to edge.
private struct MomentsFrontBackPreview: UIViewRepresentable {
    let layer: AVCaptureVideoPreviewLayer
    let turn: MomentsCameraTurn?

    func makeUIView(context _: Context) -> Host {
        let view = Host()
        view.backgroundColor = .black
        view.turn = turn
        view.preview = layer
        return view
    }

    func updateUIView(_ view: Host, context _: Context) {
        view.turn = turn
        if view.preview !== layer { view.preview = layer }
    }

    final class Host: UIView {
        /// Keeps this camera upright; told again whenever its picture is on screen here (first shown, or swapped).
        var turn: MomentsCameraTurn?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            turnsWithScreen()
        }

        private func turnsWithScreen() {
            if window != nil, let preview { turn?.show(on: preview) }
        }

        var preview: AVCaptureVideoPreviewLayer? {
            didSet {
                // After a swap the other host may already hold the old layer: take it off only if it's still here.
                if let oldValue, oldValue.superlayer === layer { oldValue.removeFromSuperlayer() }
                if let preview { layer.addSublayer(preview) }
                setNeedsLayout()
                turnsWithScreen()
            }
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            preview?.frame = bounds
            CATransaction.commit()
        }
    }
}
