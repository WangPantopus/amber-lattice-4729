//
//  ProfileHandshakeScanner.swift
//  Pantopus
//
//  "Scan their code" (board 18): the camera reads the QR on the other person's phone and sends its text exactly as
//  scanned. The live camera is the app's QR reader (`WifiQRScannerPreview`), compiled out under the simulator. A
//  debug build on the simulator, which has no camera, takes a pasted code instead, so the handshake can be checked
//  there; no other build shows that.
//

import AVFoundation
import SwiftUI

struct ProfileHandshakeScanner: View {
    let model: ProfileHandshakeModel

    @State private var authorization = AVCaptureDevice.authorizationStatus(for: .video)
    /// A code was read and is being sent: the camera waits.
    @State private var paused = false
    /// The codes the server refused: the camera sees one on every frame, so none is sent again while the scanner is
    /// open (repeats would start the server's lockout; with only the last one kept, two in view were each sent again
    /// in turn). A different code is read at once.
    @State private var refused: Set<String> = []
    @State private var pasted = ""

    private var isSimulator: Bool {
        #if targetEnvironment(simulator)
        true
        #else
        false
        #endif
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ZStack {
                Color.black
                if authorization == .authorized, !isSimulator {
                    #if !targetEnvironment(simulator)
                    WifiQRScannerPreview(isPaused: paused || model.working) { payload in
                        guard !paused, !refused.contains(payload) else { return }
                        paused = true
                        Task {
                            await model.read(code: payload)
                            // A failed read leaves the model's problem sentence; success clears it.
                            if model.problem != nil { refused.insert(payload) }
                            paused = false
                        }
                    }
                    #endif
                } else {
                    unavailable
                }
                if WideLayout.isBigScreen, authorization == .authorized, !isSimulator {
                    // Across a big picture: a frame in the middle to hold the code in, the words right under it.
                    VStack(spacing: Spacing.s4) {
                        RoundedRectangle(cornerRadius: 28, style: .continuous)
                            .strokeBorder(Theme.Color.appTextInverse, lineWidth: 4)
                            .frame(maxWidth: 300, maxHeight: 300)
                            .aspectRatio(1, contentMode: .fit)
                            .accessibilityHidden(true)
                        hint
                            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                            .frame(maxWidth: 420)
                    }
                    .padding(Spacing.s4)
                    .centeredClearOfFold()
                } else {
                    VStack {
                        Spacer()
                        hint
                    }
                }
            }
            #if DEBUG
            if isSimulator { pasteBox }
            #endif
        }
        .navigationTitle("Scan their code")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            guard authorization == .notDetermined else { return }
            authorization = await AVCaptureDevice.requestAccess(for: .video) ? .authorized : .denied
        }
        .accessibilityIdentifier("profileHandshakeScanner")
    }

    private var hint: some View {
        Text(model.problem ?? "Point your camera at the code on their phone.")
            .scaledFont(14)
            .multilineTextAlignment(.center)
            .foregroundStyle(Theme.Color.appTextInverse)
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity)
            .background(Color.black.opacity(0.6))
            .accessibilityIdentifier("profileHandshakeScanHint")
    }

    private var unavailable: some View {
        VStack(spacing: Spacing.s2) {
            Icon(.camera, size: 28, strokeWidth: 2, color: Theme.Color.appTextInverse.opacity(0.6))
            Text(
                authorization == .denied || authorization == .restricted
                    ? "Camera access is off. Turn it on in Settings to scan their code."
                    : "There's no camera here."
            )
            .scaledFont(14)
            .multilineTextAlignment(.center)
            .foregroundStyle(Theme.Color.appTextInverse.opacity(0.8))
            .padding(.horizontal, Spacing.s5)
        }
        .accessibilityElement(children: .combine)
    }

    #if DEBUG
    /// The simulator has no camera: a debug build takes the code's text pasted from the rig's handshake tool.
    private var pasteBox: some View {
        HStack(spacing: Spacing.s2) {
            TextField("Paste a code (simulator)", text: $pasted)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .padding(.horizontal, Spacing.s3)
                .frame(minHeight: 44)
                .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .accessibilityIdentifier("profileHandshakePaste")
            Button("Read") {
                let code = pasted
                pasted = ""
                Task { await model.read(code: code) }
            }
            .frame(minWidth: 44, minHeight: 44)
            .pointerHighlightsWords()
            .accessibilityIdentifier("profileHandshakePasteRead")
        }
        .padding(Spacing.s4)
        .background(Theme.Color.appBg)
    }
    #endif
}
