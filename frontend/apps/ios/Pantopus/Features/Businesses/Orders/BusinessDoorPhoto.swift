//
//  BusinessDoorPhoto.swift
//  Pantopus
//
//  "I left it at the door": the camera opens at once, never the photo library, and the photo says that the order was delivered. Where it
//  was
//  taken is asked for by a tap, for this photo alone; without it the photo counts all the same. Until the server has the photo, the ticket
//  says that it waits.
//

import AVFoundation
import SwiftUI

@MainActor
struct BusinessDoorPhotoSheet: View {
    let opened: BusinessOrderDTO
    let viewModel: BusinessOrdersViewModel

    private struct Taken {
        let image: UIImage
        let jpeg: Data
        let at: Date
    }

    private enum Spot: Equatable {
        case notAsked, reading
        case shared(DeliveryPhotos.Waiting.Place)
        case failed(String)
    }

    @State private var taken: Taken?
    @State private var spot: Spot = .notAsked
    @State private var isCameraOpen = false
    /// Why there is no camera; nil while there is one.
    @State private var noCamera: String?
    @State private var problem: String?
    @State private var reader = FastCheckLocationReader()
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 640

    /// The place is where the photo was taken only while they still stand there.
    private static let stillThere: TimeInterval = 3 * 60

    private static let exactEnough: Double = 100

    private var customer: String {
        opened.customer.firstName
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if let taken {
                        photo(taken)
                    } else if let problem {
                        StorefrontNotice(icon: .alertCircle, text: problem, tone: .error)
                        GhostButton(title: "Take it again") { await openCamera() }
                    } else if let noCamera {
                        StorefrontNotice(icon: .camera, title: "A photo is needed", text: noCamera, tone: .warning)
                            .accessibilityIdentifier("doorPhoto.noCamera")
                        if AVCaptureDevice.authorizationStatus(for: .video) == .denied {
                            GhostButton(title: "Open Settings") {
                                if let settings = URL(string: UIApplication.openSettingsURLString) { openURL(settings) }
                            }
                        }
                        #if targetEnvironment(simulator)
                        GhostButton(title: "Use a test picture (simulator only)") { keep(Self.testPicture) }
                            .accessibilityIdentifier("doorPhoto.testPicture")
                        #endif
                    }
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Left at the door")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if let taken { sending(taken) }
            }
        }
        .task { await openCamera() }
        .fullScreenCover(isPresented: $isCameraOpen, onDismiss: cameraClosed) {
            SystemCameraPicker(isPresented: $isCameraOpen) { keep($0) }
                .ignoresSafeArea()
                .sheetLeavesScreenColumn()
        }
        .closesOnceMoved(opened, in: viewModel, isSending: false, byStep: true, byMoney: false)
        .hiddenInAppSwitcher()
        .keepsTypedWords(taken != nil, isBusy: false)
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.large])
        .closesOnEscape("Cancel", enabled: taken == nil) { dismiss() }
        .accessibilityIdentifier("doorPhoto")
    }

    // MARK: - The camera

    private func openCamera() async {
        guard taken == nil, !isCameraOpen else { return }
        guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
            noCamera = "This device has no camera. Use a phone to say that it was left at the door."
            return
        }
        if AVCaptureDevice.authorizationStatus(for: .video) == .notDetermined { _ = await AVCaptureDevice.requestAccess(for: .video) }
        guard AVCaptureDevice.authorizationStatus(for: .video) == .authorized else {
            noCamera = "Pantopus can\u{2019}t use the camera. Allow it in Settings, then take a photo of the order at the door."
            return
        }
        isCameraOpen = true
    }

    /// Nothing taken: back to the ticket.
    private func cameraClosed() {
        if taken == nil, problem == nil { dismiss() }
    }

    /// Made small enough to send, without anything the camera wrote into it.
    private func keep(_ image: UIImage) {
        guard let jpeg = ListingPhotoProcessor.uploadData(from: image), let small = UIImage(data: jpeg) else {
            problem = "That photo couldn\u{2019}t be read. Take it again."
            return
        }
        // Another photo is of another moment: its place is asked for anew.
        (taken, spot, problem) = (Taken(image: small, jpeg: jpeg, at: Date()), .notAsked, nil)
    }

    // MARK: - The photo

    @ViewBuilder
    private func photo(_ taken: Taken) -> some View {
        Image(uiImage: taken.image)
            .resizable()
            .scaledToFit()
            .frame(maxWidth: .infinity, maxHeight: 380)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .accessibilityLabel("Your photo of the order at the door")
        words("\(customer) gets the photo with the time. \(customer) sees where it was taken only if you share it.")
        place(taken)
        if let problem {
            StorefrontNotice(icon: .alertCircle, text: problem, tone: .error)
                .accessibilityIdentifier("doorPhoto.problem")
        }
    }

    @ViewBuilder
    private func place(_ taken: Taken) -> some View {
        switch spot {
        case .notAsked, .reading:
            GhostButton(title: "Share where it was taken", isLoading: spot == .reading) { await share(taken) }
                .accessibilityIdentifier("doorPhoto.share")
            words("For this photo alone. Your shop sees only how far it is from the address.")
        case .shared:
            HStack(spacing: Spacing.s2) {
                Icon(.mapPin, size: 18, color: Theme.Color.success)
                    .accessibilityHidden(true)
                Text("Place shared")
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Spacer(minLength: Spacing.s2)
                Button { spot = .notAsked } label: {
                    Text("Take it off")
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.business)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("doorPhoto.unshare")
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("doorPhoto.shared")
        case let .failed(why):
            words(why)
                .accessibilityIdentifier("doorPhoto.notShared")
        }
    }

    private func share(_ taken: Taken) async {
        guard spot == .notAsked else { return }
        guard Date().timeIntervalSince(taken.at) < Self.stillThere else {
            spot = .failed("Place not shared: this photo was taken a while ago. Take it again at the door to share it.")
            return
        }
        spot = .reading
        let answer = await reader.read()
        // Taken again meanwhile: this was asked for the one before.
        guard self.taken?.at == taken.at, spot == .reading else { return }
        switch answer {
        // A rough one would say "2 miles away" of somebody at the door.
        case let .reading(place) where place.accuracyMeters > Self.exactEnough:
            spot = .failed("Place not shared: your phone knows only roughly where it is. The photo counts without it.")
        case let .reading(place):
            spot = .shared(.init(latitude: place.latitude, longitude: place.longitude, accuracyMeters: place.accuracyMeters))
        case .denied:
            spot = .failed("Place not shared: Pantopus may not use your location. The photo counts without it.")
        case .unavailable:
            spot = .failed("Place not shared: your phone couldn\u{2019}t tell where it is. The photo counts without it.")
        }
        AccessibilityNotification.Announcement(spotSaid).post()
    }

    private var spotSaid: String {
        if case let .failed(why) = spot { return why }
        return "Place shared"
    }

    private func sending(_ taken: Taken) -> some View {
        VStack(spacing: Spacing.s2) {
            PantopusButton(title: "Mark as delivered", kind: .business, isEnabled: spot != .reading) { send(taken) }
                .accessibilityIdentifier("doorPhoto.send")
            GhostButton(title: "Take it again", isEnabled: spot != .reading) { isCameraOpen = await mayOpenAgain() }
                .accessibilityIdentifier("doorPhoto.again")
        }
        .padding(Spacing.s4)
        .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
    }

    private func mayOpenAgain() async -> Bool {
        guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
            // Only the simulator gets here: its test picture is taken anew.
            taken = nil
            return false
        }
        return true
    }

    private func send(_ taken: Taken) {
        var place: DeliveryPhotos.Waiting.Place?
        if case let .shared(here) = spot { place = here }
        if viewModel.leftAtDoor(opened, taken.jpeg, takenAt: taken.at, place: place) {
            dismiss()
        } else {
            problem = "This phone couldn\u{2019}t keep the photo. Make some room on it and try again."
            if let problem { AccessibilityNotification.Announcement(problem).post() }
        }
    }

    private func words(_ text: String) -> some View {
        Text(verbatim: text)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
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

/// On the ticket: how the delivery stands, and once it is delivered the photo of the door, where there is one.
@MainActor
struct BusinessOrderDeliveryHead: View {
    let order: BusinessOrderDTO
    let loadPhoto: @MainActor () async throws -> OrderDeliveryPhotoDTO

    var body: some View {
        if let delivery = order.delivery {
            BusinessOrderDeliveryAbout(order: order, delivery: delivery)
            if order.status == .completed, let proof = delivery.proof {
                OrderDeliveryPhotoRow(
                    proof: proof,
                    zone: order.pickupTimezone.flatMap(TimeZone.init(identifier:)),
                    identifier: "businessOrders.delivery.photo",
                    load: loadPhoto
                )
            }
        }
    }
}

/// On the ticket: the photo isn't with the server yet, so the order isn't delivered yet, or why it can't be used.
@MainActor
struct BusinessDoorPhotoWaiting: View {
    let photo: DeliveryPhotos.Waiting

    private var isSending: Bool {
        DeliveryPhotos.shared.sending == photo.orderId
    }

    var body: some View {
        if let said = photo.said {
            StorefrontNotice(icon: .alertCircle, title: "\(photo.orderNumber) isn\u{2019}t marked as delivered", text: said, tone: .error)
                .accessibilityIdentifier("businessOrders.delivery.photoRefused")
        } else {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                StorefrontNotice(
                    icon: .camera,
                    title: isSending ? "Sending your photo\u{2026}" : "\(photo.orderNumber) isn\u{2019}t marked as delivered yet",
                    text: isSending ? "Then \(photo.orderNumber) is delivered."
                        :
                        "Your photo waits on this phone and goes by itself while Pantopus is open. "
                        + "Your customer isn\u{2019}t told until then.",
                    tone: isSending ? .info : .warning
                )
                if !isSending {
                    HStack(spacing: Spacing.s4) {
                        link("Send it now", id: "photoSend") { DeliveryPhotos.shared.sendWaiting(now: true) }
                        link("Don\u{2019}t use this photo", id: "photoDrop") { DeliveryPhotos.shared.remove(photo.orderId) }
                    }
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("businessOrders.delivery.photoWaits")
        }
    }

    private func link(_ title: String, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.business)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("businessOrders.delivery.\(id)")
    }
}
