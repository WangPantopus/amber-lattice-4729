//
//  StorefrontCheckoutSheet+Car.swift
//  Pantopus
//
//  "Bring it to my car" in the bag, with where to park once it is chosen.
//

import SwiftUI

extension StorefrontCheckoutSheet {
    private static let carId = "checkout.car.gone"

    /// Where it says why nothing was ordered.
    var whyId: String {
        if model.isBringing ? model.delivery.timeProblem != nil || model.delivery.refused != nil : model.delivery.not != nil {
            return Self.deliveryId
        }
        return model.carGone ? Self.carId : model.problem == nil ? Self.noticeId : Self.problemId
    }

    @ViewBuilder var car: some View {
        if let parkAt = model.carParkAt {
            card {
                Toggle(isOn: Binding(get: { model.goesToCar }, set: { model.setToCar($0) })) {
                    HStack(spacing: Spacing.s2) {
                        Icon(.car, size: 18, color: Theme.Color.business)
                            .accessibilityHidden(true)
                        Text("Bring it to my car")
                            .scaledFont(15, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .tint(Theme.Color.businessSolid)
                .frame(minHeight: 44)
                .accessibilityIdentifier("checkout.car")
                if model.goesToCar {
                    Text(OrderCarSide.said(
                        "Where to park:",
                        "\(parkAt)\nOnce it\u{2019}s ready, tap \u{201C}I\u{2019}m here\u{201D} on your order."
                    ))
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("checkout.car.how")
                }
            }
            .disabled(model.isPlacing)
        } else if model.carGone {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                StorefrontNotice(icon: .car, text: "They don\u{2019}t bring orders out to the car right now.", tone: .warning)
                    .accessibilityIdentifier("checkout.car.off")
                GhostButton(title: "Pick it up inside") { model.setToCar(false) }
                    .accessibilityIdentifier("checkout.car.inside")
            }
            .id(Self.carId)
            .onAppear { AccessibilityNotification.Announcement("They don\u{2019}t bring orders out to the car right now.").post() }
        }
    }
}
