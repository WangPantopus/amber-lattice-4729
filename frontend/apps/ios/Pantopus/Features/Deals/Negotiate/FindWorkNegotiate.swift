//
//  FindWorkNegotiate.swift
//  Pantopus
//
//  The rows "Negotiate for me" adds to "Find work with Pantopus" (`docs/product/deal-agent/17-founder-review.md`, 2.1): the first offer
//  and what the helper does and brings among the rules, the rest behind the closed row. Pantopus never promises anything that isn't
//  ticked here, and never sends a bid.
//

import SwiftUI

/// "First offer": what they are left with by the hour, which nobody else's price can suggest, so it is always asked.
struct FindWorkFirstOffer: View {
    @Bindable var model: FindWorkModel

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealAmountRow(
                label: "First offer, by the hour",
                placeholder: "$0",
                text: $model.target,
                unit: " / hour",
                problem: model.problems["target_cents_per_hour"],
                identifier: "findWork.target"
            )
            FindItemHint(words: "After the fee, travel and costs.")
        }
        .id("findWork.at.target_cents_per_hour")
    }
}

/// "What I do and bring": nothing here is ever filled by a guess.
struct FindWorkCovers: View {
    @Bindable var model: FindWorkModel
    let onToggle: (FindWorkModel.Row) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: "What I do and bring",
                value: model.coversText,
                problem: model.problems["covers"],
                opens: true,
                isOpen: model.open == .covers,
                identifier: "findWork.covers"
            ) { onToggle(.covers) }
                .id("findWork.at.covers")
            if model.open == .covers {
                Text("I never promise anything you don\u{2019}t tick.")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                ForEach(model.coversOptions) { group in
                    DealOverline(text: group.category)
                    ForEach(group.items) { item in
                        DealTickRow(
                            title: item.label,
                            isOn: model.terms.covers.contains(item.key),
                            identifier: "findWork.covers.\(item.key)"
                        ) { model.toggle(covering: item.key) }
                    }
                }
                Color.clear.frame(height: Spacing.s2)
            }
        }
    }
}

/// Under "Adjust negotiation preferences": the last offer, what a job takes besides, and how many discussions a day.
struct FindWorkNegotiate: View {
    @Bindable var model: FindWorkModel
    let onToggle: (FindWorkModel.Row) -> Void

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            VStack(alignment: .leading, spacing: 0) {
                DealAmountRow(
                    label: "Last offer, by the hour",
                    placeholder: "None",
                    text: $model.last,
                    unit: " / hour",
                    problem: model.problems["last_cents_per_hour"],
                    identifier: "findWork.last"
                )
                FindItemHint(words: "It can stay empty.")
            }
            .id("findWork.at.last_cents_per_hour")
            PlaceRowDivider()
            setup
            PlaceRowDivider()
            Toggle(isOn: $model.terms.startsTalks) {
                Text("Start discussions for me")
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appText)
            }
            .tint(Theme.Color.primary600)
            .padding(.vertical, Spacing.s2)
            .frame(minHeight: 48)
            .accessibilityIdentifier("findWork.startsTalks")
            if model.terms.startsTalks {
                PlaceRowDivider()
                perDay
            }
        }
    }

    private var setup: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: "Setup and disposal time",
                value: "\(model.terms.otherMinutes) min",
                opens: true,
                isOpen: model.open == .setup,
                identifier: "findWork.setup"
            ) { onToggle(.setup) }
            if model.open == .setup {
                DealStepper(
                    label: "Setup and disposal time",
                    value: $model.terms.otherMinutes,
                    range: 0...480,
                    step: 5,
                    identifier: "findWork.setup.stepper"
                ) { "\($0) min" }
            }
        }
    }

    private var perDay: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: "At most a day",
                value: "\(model.terms.perDay)",
                opens: true,
                isOpen: model.open == .perDay,
                identifier: "findWork.perDay"
            ) { onToggle(.perDay) }
            if model.open == .perDay {
                DealStepper(
                    label: "At most a day", value: $model.terms.perDay, range: 1...5, identifier: "findWork.perDay.stepper"
                ) { "\($0) \($0 == 1 ? "discussion" : "discussions")" }
            }
        }
    }
}
