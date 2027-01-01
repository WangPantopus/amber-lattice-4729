//
//  BusinessOrderCarSide.swift
//  Pantopus
//
//  On the shop's ticket: the order goes out to a car, and once its customer said they are there, what to look for.
//

import SwiftUI

@MainActor
struct BusinessOrderCarSide: View {
    let side: TicketCarSideDTO
    let firstName: String

    private var isHere: Bool {
        side.hereAt != nil
    }

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.car, size: 18, color: isHere ? Theme.Color.success : Theme.Color.business)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .scaledFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                if let word = side.word, isHere {
                    Text(verbatim: "Look for: \(word)")
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s3)
        .background(
            isHere ? Theme.Color.successBg : Theme.Color.appSurface,
            in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(isHere ? Theme.Color.success : Theme.Color.appBorder, lineWidth: isHere ? 2 : 1)
        )
        .accessibilityElement(children: .combine)
        // Somebody is at the door: it is read out as it comes.
        .onChange(of: isHere) { _, now in
            if now { AccessibilityNotification.Announcement(title).post() }
        }
        .accessibilityIdentifier("businessOrders.car")
    }

    private var title: String {
        guard isHere else { return "Bring it out to the car. They tap \u{201C}I\u{2019}m here\u{201D} when they arrive." }
        let since = StorefrontTime.date(side.hereAt).map { " \u{00B7} \(StorefrontTime.clock($0))" } ?? ""
        return "\(firstName) is here, in the car\(since)"
    }
}

extension BusinessOrdersViewModel {
    /// " · 1 in a car", beside "Ready", while somebody waits there.
    func inCarWords(_ tab: BusinessOrdersTab) -> String {
        let waiting = tab == .ready ? orders(.ready).filter { $0.carSide?.hereAt != nil }.count : 0
        return waiting > 0 ? " \u{00B7} \(waiting) in a car" : ""
    }

    /// Whoever waits in a car comes first, the longest waiting at the top; the others stay as they were.
    static func carsFirst(_ orders: [BusinessOrderDTO]) -> [BusinessOrderDTO] {
        orders.filter { $0.carSide?.hereAt != nil }.sorted { ($0.carSide?.hereAt ?? "") < ($1.carSide?.hereAt ?? "") }
            + orders.filter { $0.carSide?.hereAt == nil }
    }
}

/// "Bring orders to the car" in the storefront's settings, with where to park.
@MainActor
struct CarSideSection: View {
    @Binding var side: CarSideSettings
    /// Where to park at each location, for a shop with several.
    @Binding var places: [LocationWordsDTO]
    let canEdit: Bool

    static let parkMissing = "Say where to park, so that you find each other."

    var body: some View {
        Section {
            Toggle("Bring orders to the car", isOn: $side.isOn)
                .accessibilityIdentifier("storefrontSettings.car")
            if side.isOn {
                TextField("Where to park: \u{201C}The two spots by the side door\u{201D}", text: $side.parkAt, axis: .vertical)
                    .lineLimit(2...4)
                    .onChange(of: side.parkAt) { _, new in if new.count > 300 { side.parkAt = String(new.prefix(300)) } }
                    .accessibilityLabel("Where to park")
                    .accessibilityIdentifier("storefrontSettings.car.parkAt")
                BusinessLocationWords(
                    field: \.parkAt, about: "Where to park", tag: "parkAt", shop: side.parkAt, places: $places, canEdit: canEdit
                )
            }
        } footer: {
            Text(
                "People can choose it in their bag. When their order is ready they tell you they\u{2019}re here, and what to look for."
                    + (side.isOn ? " Anybody filling a bag can read where to park." : "")
            )
        }
        .disabled(!canEdit)
    }
}
