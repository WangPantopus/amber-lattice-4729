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
    var hint = "After the fee, travel and costs."

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealAmountRow(
                label: "First offer, by the hour",
                placeholder: model.level == .handle ? "None" : "$0",
                text: $model.target,
                unit: " / hour",
                problem: model.problems["target_cents_per_hour"],
                identifier: "findWork.target"
            )
            FindItemHint(words: hint)
        }
        .id("findWork.at.target_cents_per_hour")
    }
}

/// "Jobs, at most": how many times it may say yes in this search.
struct FindWorkJobs: View {
    @Bindable var model: FindWorkModel

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealStepper(
                label: "Jobs, at most",
                value: Binding(
                    get: { model.terms.auto?.mostJobs ?? 1 },
                    set: { model.terms.auto = HelperTerms.Automatic(mostJobs: $0) }
                ),
                range: 1...model.mostJobs,
                saysName: true,
                identifier: "findWork.jobs"
            ) { "\($0)" }
            if let words = model.problems["auto"] { FindItemHint(words: words) }
        }
        .id("findWork.at.auto")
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

    /// "Handle everything" suggests terms only from a first offer they set themselves.
    private var talks: Bool {
        model.level == .negotiate || model.terms.targetCentsPerHour != nil
    }

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            if model.level == .handle {
                FindWorkFirstOffer(model: model, hint: "It can stay empty: then I only say yes to posted prices.")
                PlaceRowDivider()
            }
            if talks {
                last
                PlaceRowDivider()
            }
            setup
            if talks {
                PlaceRowDivider()
                discussions
            }
        }
    }

    private var last: some View {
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
    }

    private var discussions: some View {
        VStack(alignment: .leading, spacing: 0) {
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
                label: "New discussions a day",
                value: "\(model.terms.perDay)",
                opens: true,
                isOpen: model.open == .perDay,
                identifier: "findWork.perDay"
            ) { onToggle(.perDay) }
            if model.open == .perDay {
                DealStepper(
                    label: "New discussions a day", value: $model.terms.perDay, range: 1...5, identifier: "findWork.perDay.stepper"
                ) { "\($0) \($0 == 1 ? "discussion" : "discussions")" }
            }
        }
    }
}
