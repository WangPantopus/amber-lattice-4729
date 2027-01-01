//
//  FindItemNegotiate.swift
//  Pantopus
//
//  What "Negotiate for me" adds for a buyer, under "Adjust negotiation preferences" (`docs/product/deal-agent/17-founder-review.md`,
//  2.1). A first offer comes from a typical price or from the person, never from the limit.
//

import SwiftUI

/// Where "First offer" is asked: among the rules, or behind the closed row where the server suggested one. It is decided once the terms
/// were read with "Negotiate for me", and never moved under somebody's fingers.
enum DealTargetPlace {
    case rules, adjust

    static func after(_ last: DealTargetPlace?, isNegotiating: Bool, isSuggested: Bool) -> DealTargetPlace? {
        guard isNegotiating else { return nil }
        return last ?? (isSuggested ? .adjust : .rules)
    }
}

/// The first offer, and where it comes from while it stands as it was suggested.
struct FindItemFirstOffer: View {
    @Bindable var model: FindItemModel

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            FindItemAmount(
                model: model,
                label: "First offer",
                text: $model.target,
                hint: model.isTargetSuggested ? nil : "With delivery.",
                field: "target_cents"
            )
            if model.isTargetSuggested, let suggested = model.suggestedTarget { DealSuggested(suggestion: suggested) }
        }
    }
}

/// The first offer, where it was suggested, the last one, what the same day is worth, and how many sellers in a day.
struct FindItemNegotiate: View {
    @Bindable var model: FindItemModel

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            if model.targetPlace == .adjust {
                FindItemFirstOffer(model: model)
                PlaceRowDivider()
            }
            FindItemAmount(
                model: model,
                label: "Last offer",
                text: $model.last,
                hint: "My second and last one. It can stay empty.",
                field: "last_cents"
            )
            PlaceRowDivider()
            FindItemAmount(
                model: model,
                label: "More for the same day",
                text: $model.sameDay,
                hint: "Up to this much more to have it today. It can stay empty.",
                field: "same_day_cents"
            )
            PlaceRowDivider()
            Toggle(isOn: $model.terms.canLoad) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("I can load it").scaledFont(15).foregroundStyle(Theme.Color.appText)
                    Text("Then I may offer that, too.").scaledFont(13).foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .tint(Theme.Color.primary600)
            .padding(.vertical, Spacing.s3)
            .accessibilityIdentifier("findItem.canLoad")
            PlaceRowDivider()
            perDay
        }
    }

    private var perDay: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: "Sellers a day, at most",
                value: "\(model.terms.perDay)",
                opens: true,
                isOpen: model.open == .perDay,
                identifier: "findItem.perDay"
            ) { model.toggle(.perDay) }
            if model.open == .perDay {
                DealStepper(label: "Sellers a day", value: $model.terms.perDay, range: 1...5, identifier: "findItem.perDay.stepper") {
                    "\($0) \($0 == 1 ? "seller" : "sellers")"
                }
            }
        }
    }
}
