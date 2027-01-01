//
//  DispatchNeedPeoplePanel.swift
//  Pantopus
//
//  "What do you need?" asking people (Track A Sub-Wave 2B; addendum `ta-core` 2B.3, 2B.7): how many verified people
//  near them said they can help (only ever a count, 10+ at most), the offer for paid help with the card held first, and
//  a crew already coming near them to join (its window only, never which homes or how many).
//

import SwiftUI

struct DispatchNeedPeoplePanel: View {
    @Bindable var model: DispatchNeedModel

    /// People who said they can help: only ever how many, never who (D2-INV-3).
    var body: some View {
        DispatchPanel(identifier: "dispatch.need.people") {
            let count = model.peopleCount ?? 0
            let many = count >= 10 ? "10+" : String(count)
            DispatchHeading(text: model.isPaidHelp ? "Paid help near you" : "A favor from someone near you")
            Text("\(many) verified people near you said they can help with this.")
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("dispatch.need.peopleCount")
            Text("They're asked privately. The first one to say yes helps; nobody sees who else was asked.")
                .scaledFont(13.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            if model.isPaidHelp { offerField }
            peopleWhenPicker
            PrimaryButton(
                title: model
                    .isPaidHelp ? "Hold \(model.offerText.isEmpty ? "the amount" : "$" + model.offerText) and ask" : "Ask privately",
                isLoading: model.isSending,
                isEnabled: model.canAskPeople
            ) { await model.askPeople() }
                .accessibilityIdentifier("dispatch.need.askPeople")
            if !model.businesses.isEmpty {
                GhostButton(title: "Ask a business instead") { model.chooseBusinesses() }
                    .accessibilityIdentifier("dispatch.need.askBusinesses")
            }
        }
    }

    private var offerField: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text("You offer").scaledFont(14.5)
                Spacer(minLength: Spacing.s2)
                Text("$").scaledFont(15).foregroundStyle(Theme.Color.appTextSecondary)
                TextField("40", text: $model.offerText)
                    .keyboardType(.decimalPad)
                    .multilineTextAlignment(.trailing)
                    .frame(width: 90)
                    .textFieldStyle(.roundedBorder)
                    .accessibilityIdentifier("dispatch.need.offer")
            }
            if let hint = model.draft?.help?.priceHintText {
                Text(hint).scaledFont(12.5).foregroundStyle(Theme.Color.appTextSecondary)
            }
            Text(
                "Held on your card now, and charged when you confirm the work. If you don't answer or report a problem within three "
                    + "days after it's marked done, it counts as confirmed."
            )
            .scaledFont(12.5)
            .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }

    private var peopleWhenPicker: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            DispatchHeading(text: "When")
            HStack(spacing: Spacing.s2) {
                ForEach(model.peopleWhens) { choice in
                    let on = model.when == choice
                    Button { model.when = choice } label: {
                        // All of the chip on a big screen.
                        Text(choice.label).hitAreaOnBigScreens(horizontal: Spacing.s3, vertical: 14)
                    }
                    .scaledFont(13.5, weight: .medium)
                    .foregroundStyle(on ? Theme.Color.appTextInverse : Theme.Color.appText)
                    .padding(.horizontal, Spacing.s3)
                    .frame(minHeight: 36)
                    .background(on ? Theme.Color.primarySolid : Theme.Color.appSurfaceSunken, in: Capsule())
                    .pointerLift(cornerRadius: Radii.pill)
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("dispatch.need.peopleWhen.\(choice.rawValue)")
                }
            }
        }
    }
}

struct DispatchNeedCrewDayCard: View {
    let crew: DispatchCrewDayDTO
    let model: DispatchNeedModel

    /// A crew already coming near them: its window only, never which homes or how many.
    var body: some View {
        DispatchPanel(identifier: "dispatch.need.crewDay") {
            DispatchHeading(text: "Crew Day")
            Text(crew.text ?? "A crew is already coming near you.")
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            if let business = crew.business { DispatchBusinessLine(business: business) }
            if let window = crew.window?.shown { QuoteAmountRow(label: "When", text: window) }
            PrimaryButton(title: "Join their day", isLoading: model.isSending) { await model.joinCrewDay(crew.groupId) }
                .accessibilityIdentifier("dispatch.need.crewDayJoin")
            DispatchNote(text: "They quote your home on its own; you approve your own price.", icon: .info)
        }
    }
}
