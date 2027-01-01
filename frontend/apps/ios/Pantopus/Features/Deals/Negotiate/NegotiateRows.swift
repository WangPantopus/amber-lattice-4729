//
//  NegotiateRows.swift
//  Pantopus
//
//  The rows "Negotiate for me" adds to a poster's sheet (`docs/product/deal-agent/17-review-screens.html`, 77B).
//

import SwiftUI

/// "First offer": from the typical price where there is one, else asked. Never from the limit.
struct NegotiateFirstOffer: View {
    @Bindable var model: LetPantopusModel

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealAmountRow(
                label: "First offer",
                placeholder: model.negotiation.level == .handle ? "None" : "$0",
                text: $model.negotiation.target,
                problem: model.problems[.target],
                identifier: "letPantopus.target"
            )
            if model.isTargetSuggested, let suggested = model.suggested {
                DealSuggested(suggestion: suggested)
            } else if model.negotiation.level == .handle {
                let hint = "It can stay empty: then I don\u{2019}t negotiate."
                FindItemHint(words: [hint, model.typical].compactMap(\.self).joined(separator: " "))
            } else {
                FindItemHint(words: model.typical ?? "What I suggest to a helper first.").accessibilityIdentifier("letPantopus.typical")
            }
        }
        .id(LetPantopusModel.Row.target.place)
    }
}

struct NegotiateLastOffer: View {
    @Bindable var model: LetPantopusModel

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealAmountRow(
                label: "Last offer",
                placeholder: "None",
                text: $model.negotiation.last,
                problem: model.problems[.last],
                identifier: "letPantopus.last"
            )
            FindItemHint(words: "My second and last one. It can stay empty.").accessibilityIdentifier("letPantopus.lastHint")
        }
        .id(LetPantopusModel.Row.last.place)
    }
}

/// What may be traded and asked, under "Must include". Each opens in place.
struct NegotiateTrades: View {
    @Bindable var model: LetPantopusModel
    let onToggle: (LetPantopusModel.Row) -> Void

    private var extra: [LetPantopusModel.Requirement] {
        NegotiateDraft.tradeable(model.requirements, must: model.must)
    }

    private var supplies: [LetPantopusModel.Requirement] {
        model.requirements.filter(\.isSupply)
    }

    var body: some View {
        if !extra.isEmpty || model.problems[.more] != nil {
            PlaceRowDivider()
            row(.more, label: "Worth more to me", value: model.negotiation.moreText(extra)) {
                ForEach(extra) { item in
                    DealAmountRow(
                        label: "\(item.short ?? item.label), up to",
                        placeholder: "Nothing more",
                        text: Binding(
                            get: { model.negotiation.more[item.id] ?? "" },
                            set: { model.negotiation.more[item.id] = $0.isEmpty ? nil : $0 }
                        ),
                        identifier: "letPantopus.more.\(item.id)"
                    )
                }
            }
        }
        if !supplies.isEmpty {
            PlaceRowDivider()
            row(.provide, label: "I can provide", value: model.negotiation.providesText(supplies)) {
                ForEach(supplies) { item in
                    DealTickRow(
                        title: item.short ?? item.label,
                        isOn: model.negotiation.provides.contains(item.id),
                        identifier: "letPantopus.provide.\(item.id)"
                    ) { model.negotiation.provides.formSymmetricDifference([item.id]) }
                }
            }
        }
        PlaceRowDivider()
        row(.questions, label: "I may ask about", value: model.negotiation.questionsText) {
            ForEach(DealQuestion.allCases, id: \.self) { question in
                DealTickRow(
                    title: question.label,
                    isOn: model.negotiation.questions.contains(question),
                    identifier: "letPantopus.question.\(question.rawValue)"
                ) { model.negotiation.questions.formSymmetricDifference([question]) }
            }
        }
    }

    private func row(
        _ row: LetPantopusModel.Row, label: String, value: String, @ViewBuilder content: () -> some View
    ) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: label,
                value: value,
                problem: model.problems[row],
                opens: true,
                isOpen: model.open == row,
                identifier: "letPantopus.\(row)"
            ) { onToggle(row) }
            if model.open == row { content().padding(.bottom, Spacing.s1) }
        }
        .id(row.place)
    }
}
