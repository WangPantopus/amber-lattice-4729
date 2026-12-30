//
//  BusinessSealSheet.swift
//  Pantopus
//
//  Before an order leaves, at a shop that seals what it brings: a photo of it while it is still open, so that what is in it shows, and the
//  number on the seal it is closed with. Without an answer the very same is sent again.
//

import SwiftUI

@MainActor
struct BusinessSealSheet: View {
    let opened: BusinessOrderDTO
    let viewModel: BusinessOrdersViewModel
    @State private var taken: DeliveryPhotoTaken?
    @State private var number = ""
    /// The request's own, for this photo with this number: another choice is another request.
    @State private var request = UUID()
    @State private var problem: String?
    @State private var isSending = false
    @Environment(\.dismiss) private var dismiss

    private static let most = 20

    var body: some View {
        DeliveryCameraSheet(
            title: "Seal \(opened.orderNumber)",
            purpose: "take a photo of what is packed",
            photoLabel: "Your photo of what is packed",
            identifier: "sealPhoto",
            taken: $taken,
            isSending: isSending,
            below: { _ in below },
            buttons: { taken, again in
                PantopusButton(title: "Save the seal", kind: .business, isLoading: isSending, isEnabled: !number.isEmpty) {
                    Keyboard.close()
                    await send(taken)
                }
                .accessibilityIdentifier("sealPhoto.send")
                GhostButton(title: "Take it again", isEnabled: !isSending) { again() }
                    .accessibilityIdentifier("sealPhoto.again")
            }
        )
        .onChange(of: taken) { _, _ in (request, problem) = (UUID(), nil) }
        .closesOnceMoved(opened, in: viewModel, isSending: isSending, byStep: true)
    }

    @ViewBuilder private var below: some View {
        words("Everything in it should show. Then close it, and type the number on the seal.")
        PantopusTextField(
            "Number on the seal",
            text: Binding(
                get: { number },
                set: {
                    let typed = String($0.uppercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-") }.prefix(Self.most))
                    guard typed != number else { return }
                    (number, request, problem) = (typed, UUID(), nil)
                }
            ),
            placeholder: "As it is on the seal",
            keyboardType: .asciiCapable,
            identifier: "sealPhoto.number"
        )
        .textInputAutocapitalization(.characters)
        .autocorrectionDisabled()
        .disabled(isSending)
        words("\(opened.customer.firstName) sees the photo and the number once it is delivered.")
        if let problem {
            StorefrontNotice(icon: .alertCircle, text: problem, tone: .error)
                .accessibilityIdentifier("sealPhoto.problem")
        }
    }

    private func send(_ taken: DeliveryPhotoTaken) async {
        guard !isSending else { return }
        isSending = true
        problem = nil
        switch await viewModel.seal(opened, taken.jpeg, number: number, requestId: request.uuidString.lowercased()) {
        case .done: return dismiss()
        case .moved:
            viewModel.sayMoved(opened)
            return dismiss()
        case let .refused(words): problem = words
        case .unsure: problem = "We couldn\u{2019}t tell if that went through. Send it again: it only counts once."
        }
        isSending = false
        if let problem { AccessibilityNotification.Announcement(problem).post() }
    }

    private func words(_ text: String) -> some View {
        Text(verbatim: text)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }
}
