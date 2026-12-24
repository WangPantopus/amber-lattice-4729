//
//  PayQRScannerSheet.swift
//  Pantopus
//
//  Pay & Wallet's Scan QR: the camera, and what it says of a code it can't open.
//

import AVFoundation
import SwiftUI

/// Reads a QR code and opens it in the app when it is a Pantopus link (a business's counter QR, a pay link, a
/// booking page, a coupon's page); any other code says so and scans again. The camera is the one the Add Home Wi-Fi
/// step and the profile handshake use.
struct PayQRScannerSheet: View {
    let onOpen: (URL) -> Void
    let onClose: () -> Void

    @State private var authorization = AVCaptureDevice.authorizationStatus(for: .video)
    @State private var isLocked = false
    /// Why the code just read opens nothing.
    @State private var refusal: Refusal?

    private enum Refusal {
        /// Another site's, or no link at all.
        case notOurs
        /// A screen this version of the app doesn't have.
        case notYet

        var words: String {
            switch self {
            case .notOurs: "This isn't a Pantopus code. Try a business's counter QR."
            case .notYet: "That part of Pantopus isn't in the app yet."
            }
        }
    }

    private var isLive: Bool {
        #if targetEnvironment(simulator)
        false
        #else
        authorization == .authorized
        #endif
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            header
            ZStack {
                if isLive {
                    #if !targetEnvironment(simulator)
                    WifiQRScannerPreview(isPaused: isLocked) { payload in handle(payload) }
                    #endif
                } else {
                    VStack(spacing: Spacing.s2) {
                        Icon(.camera, size: 28, strokeWidth: 2, color: Theme.Color.appTextInverse.opacity(0.5))
                        Text(unavailableText)
                            .font(.system(size: 12.5))
                            .multilineTextAlignment(.center)
                            .foregroundStyle(Theme.Color.appTextInverse.opacity(0.7))
                            .padding(.horizontal, Spacing.s5)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("payWallet.scanner.unavailable")
                }
                VStack(spacing: Spacing.s3) {
                    Spacer()
                    if isLive || refusal != nil {
                        Text(refusal?.words ?? "Point your camera at a business's counter QR or a Pantopus code.")
                            .font(.system(size: 12.5))
                            .multilineTextAlignment(.center)
                            .foregroundStyle(Theme.Color.appTextInverse)
                            .padding(Spacing.s3)
                            .frame(maxWidth: .infinity)
                            .background(Color.black.opacity(0.55))
                            .accessibilityIdentifier("payWallet.scanner.hint")
                    }
                    if refusal != nil {
                        action("Scan again", identifier: "payWallet.scanner.again") {
                            refusal = nil
                            isLocked = false
                        }
                    } else if cameraIsOff {
                        action("Open Settings", identifier: "payWallet.scanner.settings") {
                            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.black)
        }
        .background(Theme.Color.appBg)
        .closesOnEscape("Close scanner", perform: onClose)
        .accessibilityIdentifier("payWallet.scanner")
        .task {
            guard authorization == .notDetermined else { return }
            authorization = await AVCaptureDevice.requestAccess(for: .video) ? .authorized : .denied
        }
    }

    private var header: some View {
        HStack {
            Button(action: onClose) {
                Icon(.x, size: 22, strokeWidth: 2, color: Theme.Color.appText)
                    .frame(width: 44, height: 44)
            }
            .buttonStyle(.plain)
            .pointerHighlight(cornerRadius: Radii.pill)
            .accessibilityLabel("Close scanner")
            .accessibilityIdentifier("payWallet.scanner.close")
            Spacer()
            Text("Scan QR")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            Color.clear.frame(width: 44, height: 44)
        }
        .padding(.horizontal, Spacing.s2)
        .background(Theme.Color.appSurface)
    }

    /// The one button at the bottom of the camera.
    private func action(_ title: String, identifier: String, perform: @escaping () -> Void) -> some View {
        Button(action: perform) {
            Text(title)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextInverse)
                .padding(.horizontal, Spacing.s5)
                .frame(minHeight: 44)
                .background(Theme.Color.primarySolid, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        }
        .buttonStyle(.plain)
        .pointerLift(cornerRadius: Radii.md)
        .padding(.bottom, Spacing.s5)
        .accessibilityIdentifier(identifier)
    }

    /// The person said no to the camera: only the phone's Settings can turn it on.
    private var cameraIsOff: Bool {
        authorization == .denied
    }

    private var unavailableText: String {
        switch authorization {
        case .denied, .restricted: "Camera access is off. Turn it on in Settings to scan a QR code."
        default: "The camera isn't available here."
        }
    }

    private func handle(_ payload: String) {
        guard !isLocked else { return }
        isLocked = true
        let text = payload.trimmingCharacters(in: .whitespacesAndNewlines)
        // Only our own addresses open: another site's page can end in the same words as one of ours.
        guard let url = URL(string: text), CheckoutLinks.isOurs(url) else {
            refusal = .notOurs
            return
        }
        let destination = DeepLinkRouter.shared.resolve(url: url)
        if case .unknown = destination {
            // A person's own address or a page only the web has: it opens there.
            guard ExternalLink.isWeb(url) else {
                refusal = .notOurs
                return
            }
        } else if !destination.isAvailableAtLaunch, !CheckoutLinks.isCheckout(destination) {
            refusal = .notYet
            return
        }
        onOpen(url)
    }
}
