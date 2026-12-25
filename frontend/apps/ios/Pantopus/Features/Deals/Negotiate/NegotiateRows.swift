//
//  NegotiateRows.swift
//  Pantopus
//
//  The rows "Negotiate for me" adds to a poster's sheet (`docs/product/deal-agent/06-six-screens.html`, 23A).
//

import SwiftUI

/// "Aim for" and "Last offer", under the limit.
struct NegotiatePrices: View {
    @Bindable var model: LetPantopusModel

    var body: some View {
        PlaceRowDivider()
        VStack(alignment: .leading, spacing: 0) {
            DealAmountRow(
                label: "Aim for",
                placeholder: "$0",
                text: $model.negotiation.target,
                problem: model.problems[.target],
                identifier: "letPantopus.target"
            )
            hint(["My first offer.", model.typical].compactMap(\.self).joined(separator: " "), identifier: "letPantopus.typical")
        }
        .id(LetPantopusModel.Row.target.place)
        PlaceRowDivider()
        VStack(alignment: .leading, spacing: 0) {
            DealAmountRow(
                label: "Last offer",
                placeholder: "None",
                text: $model.negotiation.last,
                problem: model.problems[.last],
                identifier: "letPantopus.last"
            )
            hint("My second and last one. It can stay empty.", identifier: "letPantopus.lastHint")
        }
        .id(LetPantopusModel.Row.last.place)
    }

    private func hint(_ words: String, identifier: String) -> some View {
        Text(words)
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, -6)
            .padding(.bottom, Spacing.s3)
            .accessibilityIdentifier(identifier)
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
