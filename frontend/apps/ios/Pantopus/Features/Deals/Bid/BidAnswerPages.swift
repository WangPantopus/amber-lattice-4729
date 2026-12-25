//
//  BidAnswerPages.swift
//  Pantopus
//
//  What each row of "What will you provide?" opens (`docs/product/deal-agent/03-seven-screens.html`, 17): included, excluded
//  or unsure, and what part of the total is for something beside the work.
//

import SwiftUI

/// 17A: one row's answer. Unsure is a fair one, and the poster sees it as that.
struct BidAnswerPage: View {
    @Bindable var model: BidFormModel
    let key: String
    let onClose: () -> Void
    @State private var answer: GigScopeAnswer?

    init(model: BidFormModel, key: String, onClose: @escaping () -> Void) {
        self.model = model
        self.key = key
        self.onClose = onClose
        _answer = State(initialValue: model.answers[key])
    }

    private var row: GigRequirementRow? {
        model.rows.first { $0.key == key }
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: model.screenTitle, onBack: back, onClose: onClose)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    DealHeading(text: row?.label ?? "")
                    DealNote(text: "The poster asked for this.")
                    ForEach(GigScopeAnswer.allCases, id: \.self) { option in
                        DealCard(
                            title: option.label,
                            line: line(option),
                            isChosen: answer == option,
                            identifier: "bidAnswer.\(option.rawValue)"
                        ) { answer = option }
                    }
                    if !model.extraOptions.isEmpty { extras }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
            DealBottomBar(
                primary: DealAct(title: "Save", isEnabled: answer != nil, identifier: "bidAnswer.save") {
                    model.answers[key] = answer
                    back()
                },
                quiet: DealAct(title: "Clear my answer", isEnabled: answer != nil, identifier: "bidAnswer.clear") {
                    model.answers[key] = nil
                    back()
                }
            )
        }
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("bidAnswer")
    }

    private func line(_ option: GigScopeAnswer) -> String {
        switch option {
        case .included: model.totalText.map { "It\u{2019}s part of your \($0)." } ?? "It\u{2019}s part of your price."
        case .excluded:
            model.excludedLines[key] ?? "The poster sees that it\u{2019}s not included."
        case .unsure: "The poster sees that you haven\u{2019}t said yet."
        }
    }

    private var extras: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            DealOverline(text: "Paid extra")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(model.extraOptions) { option in
                    if option.key != model.extraOptions.first?.key { PlaceRowDivider() }
                    DealRow(label: option.label, value: model.extraText(option), opens: true, identifier: "bidAnswer.extra.\(option.key)") {
                        // What is chosen here isn't lost by looking at the extras.
                        if let answer { model.answers[key] = answer }
                        model.path.append(.extras)
                    }
                }
            }
            DealNote(text: "An extra is part of your total, so the poster always sees one price.")
        }
    }

    private func back() {
        if !model.path.isEmpty { model.path.removeLast() }
    }
}

/// What part of the total is for something beside the work.
struct BidExtrasPage: View {
    @Bindable var model: BidFormModel
    let onClose: () -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Other paid extras", onBack: back, onClose: onClose)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    DealNote(text: "An extra is part of your total, so the poster always sees one price.")
                    ForEach(model.extraOptions) { option in card(option) }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
            .scrollDismissesKeyboard(.interactively)
            DealBottomBar(primary: DealAct(title: "Done", identifier: "bidExtras.done") {
                Keyboard.close()
                back()
            })
        }
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("bidExtras")
    }

    private func card(_ option: GigExtraOption) -> some View {
        let quantity = Binding<Int>(
            get: { model.extras[option.key]?.quantity ?? 0 },
            set: { count in
                if count == 0 {
                    model.extras[option.key] = nil
                } else {
                    model.extras[option.key, default: BidExtraDraft(quantity: 0, amount: "")].quantity = count
                }
            }
        )
        return PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            VStack(alignment: .leading, spacing: 0) {
                Text(option.label)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .padding(.vertical, Spacing.s3)
                    .accessibilityAddTraits(.isHeader)
                DealStepper(
                    label: "How many",
                    value: quantity,
                    range: 0...max(1, option.maxQuantity ?? 1),
                    identifier: "bidExtras.\(option.key).count"
                ) { count in
                    guard count > 0 else { return "None" }
                    guard let unit = option.unit else { return option.maxQuantity == 1 ? "Yes" : "\(count)" }
                    return "\(count) \(unit)\(count == 1 ? "" : "s")"
                }
                if quantity.wrappedValue > 0 {
                    PlaceRowDivider()
                    DealAmountRow(
                        label: "For all of them",
                        placeholder: "$0",
                        text: Binding(
                            get: { model.extras[option.key]?.amount ?? "" },
                            set: { model.extras[option.key]?.amount = $0 }
                        ),
                        identifier: "bidExtras.\(option.key).amount"
                    )
                }
            }
        }
    }

    private func back() {
        if !model.path.isEmpty { model.path.removeLast() }
    }
}
