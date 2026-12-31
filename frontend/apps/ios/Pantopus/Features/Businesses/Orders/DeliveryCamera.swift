//
//  DeliveryCamera.swift
//  Pantopus
//
//  A sheet that begins with the camera, never the photo library: the photo of a door, and of what was packed. Without a camera it says why.
//  Nothing taken, it closes again.
//

import AVFoundation
import SwiftUI

/// A photo just taken, small enough to send and without anything the camera wrote into it.
struct DeliveryPhotoTaken: Equatable {
    let image: UIImage
    let jpeg: Data
    let at: Date

    static func == (one: Self, other: Self) -> Bool {
        one.at == other.at
    }
}

@MainActor
struct DeliveryCameraSheet<Below: View, Buttons: View>: View {
    let title: String
    /// "say that it was left at the door": what can't be done without a camera.
    let purpose: String
    let photoLabel: String
    let identifier: String
    @Binding var taken: DeliveryPhotoTaken?
    var isSending = false
    @ViewBuilder let below: (DeliveryPhotoTaken) -> Below
    /// Given what takes the photo again.
    @ViewBuilder let buttons: (DeliveryPhotoTaken, _ again: @escaping @MainActor () -> Void) -> Buttons

    @State private var isCameraOpen = false
    /// Why there is no camera; nil while there is one.
    @State private var noCamera: String?
    @State private var isUnread = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 640
    /// What is asked below the photo shows without scrolling on an iPhone.
    private let photoHeight: CGFloat = 260

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if let taken {
                        Image(uiImage: taken.image)
                            .resizable()
                            .scaledToFit()
                            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                            .frame(maxWidth: .infinity, maxHeight: photoHeight)
                            .accessibilityLabel(photoLabel)
                        below(taken)
                    } else if isUnread {
                        StorefrontNotice(icon: .alertCircle, text: "That photo couldn\u{2019}t be read. Take it again.", tone: .error)
                        GhostButton(title: "Take it again") { await open() }
                    } else if let noCamera {
                        without(noCamera)
                    }
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(isSending) }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if let taken {
                    VStack(spacing: Spacing.s2) { buttons(taken) { again() } }
                        .padding(Spacing.s4)
                        .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
                }
            }
        }
        .task { if taken == nil { await open() } }
        .fullScreenCover(isPresented: $isCameraOpen, onDismiss: closed) {
            SystemCameraPicker(isPresented: $isCameraOpen) { keep($0) }
                .ignoresSafeArea()
                .sheetLeavesScreenColumn()
        }
        .hiddenInAppSwitcher()
        .keepsTypedWords(taken != nil, isBusy: isSending)
        .dismissesKeyboardOnTapOutside()
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.large])
        .closesOnEscape("Cancel", enabled: taken == nil) { dismiss() }
        .accessibilityIdentifier(identifier)
    }

    private func open() async {
        guard !isCameraOpen else { return }
        guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
            noCamera = "This device has no camera. Use a phone to \(purpose)."
            return
        }
        if AVCaptureDevice.authorizationStatus(for: .video) == .notDetermined { _ = await AVCaptureDevice.requestAccess(for: .video) }
        guard AVCaptureDevice.authorizationStatus(for: .video) == .authorized else {
            noCamera = "Pantopus can\u{2019}t use the camera. Allow it in Settings to \(purpose)."
            return
        }
        isCameraOpen = true
    }

    private func again() {
        // Only the simulator gets here without a camera: its test picture is taken anew.
        if noCamera != nil { taken = nil } else { isCameraOpen = true }
    }

    /// Nothing taken: back to the ticket.
    private func closed() {
        if taken == nil, !isUnread { dismiss() }
    }

    private func keep(_ image: UIImage) {
        guard let jpeg = ListingPhotoProcessor.uploadData(from: image), let small = UIImage(data: jpeg) else {
            isUnread = taken == nil
            return
        }
        isUnread = false
        taken = DeliveryPhotoTaken(image: small, jpeg: jpeg, at: Date())
    }

    @ViewBuilder
    private func without(_ why: String) -> some View {
        StorefrontNotice(icon: .camera, title: "A photo is needed", text: why, tone: .warning)
            .accessibilityIdentifier("\(identifier).noCamera")
        if AVCaptureDevice.authorizationStatus(for: .video) == .denied {
            GhostButton(title: "Open Settings") {
                if let settings = URL(string: UIApplication.openSettingsURLString) { openURL(settings) }
            }
        }
        #if targetEnvironment(simulator)
        GhostButton(title: "Use a test picture (simulator only)") { keep(Self.testPicture) }
            .accessibilityIdentifier("\(identifier).testPicture")
        #endif
    }

    #if targetEnvironment(simulator)
    private static var testPicture: UIImage {
        UIGraphicsImageRenderer(size: CGSize(width: 900, height: 1200)).image { context in
            UIColor.systemTeal.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 900, height: 1200))
            UIColor.brown.setFill()
            context.fill(CGRect(x: 250, y: 200, width: 400, height: 800))
        }
    }
    #endif
}
