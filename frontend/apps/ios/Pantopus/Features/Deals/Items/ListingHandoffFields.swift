//
//  ListingHandoffFields.swift
//  Pantopus
//
//  "Pickup and delivery" on the listing form (`docs/product/deal-agent/12-eight-screens.html`, 28B), in the place of "Delivery
//  available". With neither on, the listing doesn't say, as before. Never an address.
//

import SwiftUI

struct ListingHandoffFields: View {
    @Bindable var model: ListingItemModel
    @State private var opensMiles = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealOverline(text: "Pickup and delivery")
            pickup.id("item.at.pickup")
            delivery.id("item.at.delivery")
            if model.asksLoading { loading }
            DealNote(text: "Your exact address isn\u{2019}t here. You share it yourself after you say yes to an offer.")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("listingItem.handoff")
    }

    private var pickup: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            toggle(
                "Pickup",
                line: "Say when, and buyers can offer a day and an hour.",
                isOn: $model.draft.picksUp,
                identifier: "listingItem.pickup"
            )
            if model.draft.picksUp {
                ListingHours(hours: $model.draft.pickup, problem: model.problems["pickup"], identifier: "listingItem.pickup")
            }
        }
        .dealBox()
    }

    private var delivery: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            toggle(
                "You deliver",
                line: "You bring it yourself, as far as you say.",
                isOn: $model.draft.delivers,
                identifier: "listingItem.delivery"
            )
            if model.draft.delivers {
                ListingHours(hours: $model.draft.delivery, problem: model.problems["delivery"], identifier: "listingItem.delivery")
                VStack(alignment: .leading, spacing: 0) {
                    PlaceRowDivider()
                    DealRow(
                        label: "Up to",
                        value: miles(model.draft.miles),
                        opens: true,
                        isOpen: opensMiles,
                        identifier: "listingItem.delivery.miles"
                    ) {
                        Keyboard.close()
                        withAnimation(.easeInOut(duration: 0.2)) { opensMiles.toggle() }
                    }
                    if opensMiles {
                        DealStepper(
                            label: "Up to",
                            value: $model.draft.miles,
                            range: 1...50,
                            identifier: "listingItem.delivery.miles.stepper"
                        ) { miles($0) }
                    }
                    PlaceRowDivider()
                    if model.isFree {
                        DealRow(label: "Price for delivery", value: "Free")
                    } else {
                        DealAmountRow(
                            label: "Price for delivery",
                            placeholder: "Free",
                            text: $model.draft.price,
                            problem: model.problems["price"],
                            identifier: "listingItem.delivery.price"
                        )
                        .id("item.at.price")
                        DealNote(text: "Comes on top of the price of the item.")
                    }
                }
            }
        }
        .dealBox()
    }

    private var loading: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Who loads it at pickup?")
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            DealSegments(
                choices: ["buyer", "seller", ""],
                chosen: Binding(get: { model.draft.loading ?? "" }, set: { model.draft.loading = $0.isEmpty ? nil : $0 }),
                identifier: "listingItem.loading",
                about: "Who loads it at pickup?"
            ) { ["buyer": "The buyer", "seller": "I help"][$0] ?? "Leave open" }
        }
        .dealBox()
    }

    private func toggle(_ title: String, line: String, isOn: Binding<Bool>, identifier: String) -> some View {
        Toggle(isOn: isOn.animation(.easeInOut(duration: 0.2))) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                if !isOn.wrappedValue {
                    Text(line)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .tint(Theme.Color.primary600)
        .accessibilityIdentifier(identifier)
    }

    private func miles(_ count: Int) -> String {
        "\(count) mile\(count == 1 ? "" : "s")"
    }
}

/// One or more stretches of hours in the same box.
private struct ListingHours: View {
    @Binding var hours: [ListingItemDraft.Hours]
    let problem: String?
    let identifier: String

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            ForEach($hours) { $slot in
                if slot.id != hours.first?.id { PlaceRowDivider() }
                HoursFields(
                    window: $slot.window,
                    onRemove: hours.count > 1 ? { hours.removeAll { $0.id == slot.id } } : nil,
                    identifier: "\(identifier).\(hours.firstIndex { $0.id == slot.id } ?? 0)"
                )
            }
            if let problem {
                Text(problem)
                    .scaledFont(13, weight: .medium)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if hours.count < 7 {
                Button { hours.append(ListingItemDraft.Hours(window: ItemHours(days: [], from: "09:00", to: "17:00"))) } label: {
                    Text("Add other hours")
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("\(identifier).add")
            }
        }
    }
}
