//
//  BusinessDoorPhoto.swift
//  Pantopus
//
//  "I left it at the door": the camera opens at once, never the photo library, and the photo says that the order was delivered. Where it
//  was
//  taken is asked for by a tap, for this photo alone; without it the photo counts all the same. Until the server has the photo, the ticket
//  says that it waits.
//

import SwiftUI

@MainActor
struct BusinessDoorPhotoSheet: View {
    let opened: BusinessOrderDTO
    let viewModel: BusinessOrdersViewModel

    private enum Spot: Equatable {
        case notAsked, reading
        case shared(DeliveryPhotos.Waiting.Place)
        case failed(String)
    }

    @State private var taken: DeliveryPhotoTaken?
    @State private var spot: Spot = .notAsked
    /// How the seal is, for one that left with a seal.
    @State private var seal: OrderDeliveryStepBody.Seal?
    @State private var problem: String?
    @State private var reader = FastCheckLocationReader()
    @Environment(\.dismiss) private var dismiss

    /// The place is where the photo was taken only while they still stand there.
    private static let stillThere: TimeInterval = 3 * 60

    private static let exactEnough: Double = 100

    private var customer: String {
        opened.customer.firstName
    }

    /// The number they have to say something of.
    private var toCheck: String? {
        opened.delivery?.seal.flatMap { $0.isToCheck ? $0.number : nil }
    }

    var body: some View {
        DeliveryCameraSheet(
            title: "Left at the door",
            purpose: "say that it was left at the door",
            photoLabel: "Your photo of the order at the door",
            identifier: "doorPhoto",
            taken: $taken,
            below: { below($0) },
            buttons: { taken, again in sending(taken, again) }
        )
        // Another photo is of another moment: its place is asked for anew.
        .onChange(of: taken) { _, _ in (spot, problem) = (.notAsked, nil) }
        .closesOnceMoved(opened, in: viewModel, isSending: false, byStep: true, byContents: false, byRefund: false)
    }

    // MARK: - The photo

    @ViewBuilder
    private func below(_ taken: DeliveryPhotoTaken) -> some View {
        words("\(customer) gets the photo with the time. \(customer) sees where it was taken only if you share it.")
        if let toCheck { check(toCheck) }
        place(taken)
        if let problem {
            StorefrontNotice(icon: .alertCircle, text: problem, tone: .error)
                .accessibilityIdentifier("doorPhoto.error")
        }
    }

    private func check(_ number: String) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(verbatim: "Is seal \(number) unbroken?")
                .scaledFont(16, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            StorefrontChoiceRow(title: "Yes, it is unbroken", isOn: seal == .unbroken) { seal = .unbroken }
                .accessibilityIdentifier("doorPhoto.seal.unbroken")
            StorefrontChoiceRow(title: "No, it is broken", isOn: seal == .broken) { seal = .broken }
                .accessibilityIdentifier("doorPhoto.seal.broken")
            words("It is written down either way, and \(customer) reads it.")
        }
    }

    @ViewBuilder
    private func place(_ taken: DeliveryPhotoTaken) -> some View {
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

    private func share(_ taken: DeliveryPhotoTaken) async {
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

    @ViewBuilder
    private func sending(_ taken: DeliveryPhotoTaken, _ again: @escaping @MainActor () -> Void) -> some View {
        PantopusButton(
            title: "Mark as delivered",
            kind: .business,
            isEnabled: spot != .reading && (toCheck == nil || seal != nil)
        ) { send(taken) }
            .accessibilityIdentifier("doorPhoto.send")
        GhostButton(title: "Take it again", isEnabled: spot != .reading) { again() }
            .accessibilityIdentifier("doorPhoto.again")
    }

    private func send(_ taken: DeliveryPhotoTaken) {
        var place: DeliveryPhotos.Waiting.Place?
        if case let .shared(here) = spot { place = here }
        if viewModel.leftAtDoor(opened, taken.jpeg, .init(takenAt: taken.at, place: place, seal: toCheck == nil ? nil : seal)) {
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
}

/// On the ticket: how the delivery stands, and once it is delivered the photo of the door, where there is one.
@MainActor
struct BusinessOrderDeliveryHead: View {
    let order: BusinessOrderDTO
    let loadPhoto: @MainActor () async throws -> OrderDeliveryPhotoDTO
    let loadSeal: @MainActor () async throws -> OrderSealPhotoDTO

    var body: some View {
        if let delivery = order.delivery {
            BusinessOrderDeliveryAbout(order: order, delivery: delivery)
            if let seal = delivery.seal {
                OrderSealRow(
                    seal: seal,
                    zone: order.pickupTimezone.flatMap(TimeZone.init(identifier:)),
                    identifier: "businessOrders.delivery.seal.row",
                    load: loadSeal,
                    isWaiting: order.refundAsk?.isOpen == true,
                    door: order.status == .completed ? delivery.proof.map { .init(proof: $0, load: loadPhoto) } : nil
                )
            }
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
