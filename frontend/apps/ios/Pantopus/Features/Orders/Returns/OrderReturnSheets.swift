//
//  OrderReturnSheets.swift
//  Pantopus
//
//  "Send something back" (what, why, how, and what comes back) and "Your tracking number".
//

import SwiftUI

extension View {
    @MainActor
    func asksAboutReturns(_ model: OrderReturnModel, in order: StorefrontOrderDTO?) -> some View {
        sheet(item: Binding(get: { model.sheet }, set: { if $0 == nil { model.close() } })) { sheet in
            if let order {
                Group {
                    switch sheet {
                    case .ask: OrderReturnAskSheet(order: order, model: model)
                    case .sent: OrderReturnSentSheet(order: order, model: model)
                    }
                }
                .sheetLeavesScreenColumn()
            }
        }
    }
}

/// One shape for both sheets: the form, what went wrong above the button, and the button.
@MainActor
private struct ReturnForm<Content: View>: View {
    let title: String
    let button: String
    let identifier: String
    let sendIdentifier: String
    let model: OrderReturnModel
    let holdsWork: Bool
    let canSend: Bool
    let send: @MainActor () -> Void
    @ViewBuilder let content: () -> Content
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 640

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    content()
                    if !NetworkMonitor.shared.isOnline {
                        StorefrontNotice(icon: .wifiOff, text: OrderHelpWords.offline, tone: .warning)
                    } else if let problem = model.problem {
                        StorefrontNotice(icon: .alertCircle, text: problem, tone: .warning)
                            .accessibilityIdentifier("orderReturn.problem")
                    }
                }
                .padding(Spacing.s4)
                .disabled(model.busy != nil)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.Color.appBg)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { model.close() }.disabled(model.busy != nil) }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                PantopusButton(
                    title: button,
                    kind: .business,
                    isLoading: model.busy != nil,
                    isEnabled: canSend && NetworkMonitor.shared.isOnline
                ) {
                    Keyboard.close()
                    send()
                }
                .accessibilityIdentifier(sendIdentifier)
                .padding(Spacing.s4)
                .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
            }
        }
        .keepsTypedWords(holdsWork, isBusy: model.busy != nil)
        .dismissesKeyboardOnTapOutside()
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.large])
        .closesOnEscape("Cancel", enabled: model.busy == nil && !holdsWork) { model.close() }
        .accessibilityIdentifier(identifier)
    }
}

private struct ReturnQuestion: View {
    let text: String

    var body: some View {
        Text(verbatim: text)
            .scaledFont(17, weight: .bold)
            .foregroundStyle(Theme.Color.appText)
            .accessibilityAddTraits(.isHeader)
    }
}

@MainActor
private struct OrderReturnAskSheet: View {
    let order: StorefrontOrderDTO
    @Bindable var model: OrderReturnModel

    private var choose: OrderReturnsDTO.Choose? {
        model.choices(of: order)?.choose
    }

    var body: some View {
        ReturnForm(
            title: "Send something back",
            button: model.choices(of: order)?.buttonText ?? "Ask \(order.business.name)",
            identifier: "orderReturn.sheet",
            sendIdentifier: "orderReturn.send",
            model: model,
            holdsWork: model.holdsChoice,
            canSend: choose.map { model.canAsk($0) } ?? false,
            send: { if let choose { model.ask(choose, about: order) } },
            content: {
                if let choose {
                    what(choose)
                    why(choose)
                    how(choose)
                    sums(choose)
                }
            }
        )
    }

    private func what(_ choose: OrderReturnsDTO.Choose) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ReturnQuestion(text: "What goes back?")
            ForEach(choose.items) { item in
                let count = model.chosen[item.id] ?? 0
                StorefrontChoiceRow(
                    title: item.name,
                    isOn: count > 0,
                    isCheckbox: true,
                    line: BusinessMoneyFormat.money(item.back[max(count, 1) - 1].goodsCents)
                ) { model.chosen[item.id] = count > 0 ? 0 : 1 }
                    .accessibilityIdentifier("orderReturn.item.\(item.id)")
                if count > 0, item.most > 1 {
                    HStack {
                        Text("How many")
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .accessibilityHidden(true)
                        Spacer()
                        StorefrontQuantity(quantity: count, least: 1, name: item.name) {
                            model.chosen[item.id] = max(1, min($0, item.most))
                        }
                        .accessibilityIdentifier("orderReturn.item.\(item.id).count")
                    }
                }
            }
        }
    }

    private func why(_ choose: OrderReturnsDTO.Choose) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ReturnQuestion(text: "Why?")
            ForEach(choose.reasons) { reason in
                StorefrontChoiceRow(title: reason.label, isOn: model.reason == reason.key) { model.reason = reason.key }
                    .accessibilityIdentifier("orderReturn.reason.\(reason.key)")
            }
            if let reason = model.reason {
                PantopusTextField(
                    reason == "other" ? "What is it?" : "Anything else? (optional)",
                    text: $model.words,
                    identifier: "orderReturn.words"
                )
                .onChange(of: model.words) { _, now in
                    if now.utf16.count > OrderReturnModel.mostWords { model.words = now.studioCut(OrderReturnModel.mostWords) }
                }
            }
        }
    }

    private func how(_ choose: OrderReturnsDTO.Choose) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ReturnQuestion(text: "How?")
            ForEach(choose.ways) { way in
                StorefrontChoiceRow(title: way.label, isOn: model.way == way.key, line: way.line) { model.way = way.key }
                    .accessibilityIdentifier("orderReturn.way.\(way.key)")
            }
        }
    }

    /// Nothing is added up except the server's figures for the chosen counts.
    @ViewBuilder
    private func sums(_ choose: OrderReturnsDTO.Choose) -> some View {
        let lines: [(item: OrderReturnsDTO.Choose.Item, back: OrderReturnsDTO.Choose.Back)] = choose.items.compactMap { item in
            let count = min(model.chosen[item.id] ?? 0, item.most)
            return count > 0 ? (item, item.back[count - 1]) : nil
        }
        if !lines.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                ForEach(lines, id: \.item.id) { line in
                    let count = min(model.chosen[line.item.id] ?? 1, line.item.most)
                    row(count > 1 ? "\(count) \u{00D7} \(line.item.name)" : line.item.name, line.back.goodsCents)
                }
                let tax = lines.reduce(0) { $0 + $1.back.taxCents }
                if tax > 0 { row("Its tax", tax) }
                row("You get back", lines.reduce(0) { $0 + $1.back.cents }, isTotal: true)
                    .accessibilityIdentifier("orderReturn.back")
                if let words = choose.notRefunded {
                    Text(verbatim: words)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    private func row(_ label: String, _ cents: Int, isTotal: Bool = false) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(verbatim: label)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s2)
            Text(verbatim: BusinessMoneyFormat.money(cents))
                .monospacedDigit()
                .wholePrice()
        }
        .scaledFont(isTotal ? 16 : 14, weight: isTotal ? .bold : .regular)
        .foregroundStyle(Theme.Color.appText)
        .accessibilityElement(children: .combine)
    }
}

@MainActor
private struct OrderReturnSentSheet: View {
    let order: StorefrontOrderDTO
    @Bindable var model: OrderReturnModel

    private var returns: OrderReturnsDTO? {
        model.parcel(of: order)
    }

    var body: some View {
        ReturnForm(
            title: "Your tracking number",
            button: returns?.state == .sent ? "Save"
                : model.number.trimmingCharacters(in: .whitespaces).isEmpty ? "I sent it, without a number" : "I sent it",
            identifier: "orderReturn.sent",
            sendIdentifier: "orderReturn.sent.send",
            model: model,
            holdsWork: model.holdsNumber,
            canSend: !model.carrier.isEmpty || model.number.trimmingCharacters(in: .whitespaces).isEmpty,
            send: { model.sendNumber(about: order) },
            content: {
                if let carriers = returns?.carriers, !carriers.isEmpty {
                    HStack {
                        Text("Carrier")
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                        Spacer(minLength: Spacing.s2)
                        Picker("Carrier", selection: $model.carrier) {
                            Text("Choose one").tag("")
                            ForEach(carriers) { Text(verbatim: $0.name).tag($0.key) }
                        }
                        .pickerStyle(.menu)
                        .accessibilityIdentifier("orderReturn.carrier")
                    }
                }
                PantopusTextField(
                    "Number (optional)",
                    text: $model.number,
                    identifier: "orderReturn.number"
                )
                .autocorrectionDisabled()
                .textInputAutocapitalization(.characters)
                Text("With it, both of you can see it arrive.")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        )
    }
}
