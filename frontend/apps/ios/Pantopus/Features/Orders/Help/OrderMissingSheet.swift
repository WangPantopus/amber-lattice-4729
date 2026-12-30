//
//  OrderMissingSheet.swift
//  Pantopus
//
//  "What was missing?": chosen from what was brought, for a day after a sealed order was delivered. It is the note or the request every
//  order
//  has, so who sees it, what happens then and the buttons are the server's.
//

import SwiftUI

extension View {
    func asksWhatWasMissing(_ model: OrderHelpModel, in order: StorefrontOrderDTO?) -> some View {
        sheet(isPresented: Binding(
            get: { if case .items = model.step { order != nil } else { false } },
            set: { if !$0, case .items = model.step { model.close() } }
        )) {
            if let order { OrderMissingSheet(order: order, model: model) }
        }
    }
}

@MainActor
private struct OrderMissingSheet: View {
    let order: StorefrontOrderDTO
    @Bindable var model: OrderHelpModel
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 560

    private var help: OrderHelpDTO? {
        model.help(of: order)
    }

    private var ask: OrderHelpDTO.Ask? {
        help?.state == .canAsk ? help?.ask : nil
    }

    private var canSend: Bool {
        NetworkMonitor.shared.isOnline && model.missing.values.contains { $0 > 0 }
    }

    /// What was left out was never brought, and its money went back already.
    private func brought(_ line: StorefrontOrderLineDTO) -> Int {
        order.delivery?.left(of: line) ?? line.quantity
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    VStack(spacing: Spacing.s3) {
                        ForEach(order.items.filter { brought($0) > 0 }) { line in
                            OrderCountRow(
                                line: line,
                                detail: "\(brought(line)) delivered",
                                chosen: model.missing[line.id] ?? 0,
                                most: brought(line),
                                word: "missing",
                                changes: model.busy == nil
                            ) { model.missing[line.id] = max(0, min($0, brought(line))) }
                        }
                    }
                    PantopusTextField(
                        "Anything to add? (optional)",
                        text: $model.own,
                        placeholder: "In your own words",
                        identifier: "orderHelp.missing.words"
                    )
                    .onChange(of: model.own) { _, now in
                        if now.count > OrderHelpModel.mostWords { model.own = String(now.prefix(OrderHelpModel.mostWords)) }
                    }
                    .disabled(model.busy != nil)
                    VStack(alignment: .leading, spacing: 3) {
                        if let line = ask?.line { quiet(line) }
                        quiet(ask?.seenBy ?? "Only \(order.business.name) sees this")
                        if let after = ask?.after { quiet(after) }
                        if let told = help?.toldLine { quiet(told) }
                    }
                    if !NetworkMonitor.shared.isOnline {
                        StorefrontNotice(icon: .wifiOff, text: OrderHelpWords.offline, tone: .warning)
                    } else if let problem = model.problem {
                        StorefrontNotice(icon: .alertCircle, text: problem, tone: .warning)
                            .accessibilityIdentifier("orderHelp.missing.problem")
                    }
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("What was missing?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { model.close() }.disabled(model.busy != nil) }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) { buttons }
        }
        .keepsTypedWords(model.missing.values.contains { $0 > 0 }, isBusy: model.busy != nil)
        .dismissesKeyboardOnTapOutside()
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.large])
        .closesOnEscape("Cancel", enabled: model.busy == nil) { model.close() }
        .accessibilityIdentifier("orderHelp.missing")
    }

    private var buttons: some View {
        VStack(spacing: Spacing.s2) {
            if let button = help?.action(.ask) {
                PantopusButton(title: button.label, kind: .business, isLoading: model.busy == "ask", isEnabled: canSend) {
                    Keyboard.close()
                    model.sendMissing(order, ask: true)
                }
                .accessibilityIdentifier("orderHelp.missing.ask")
            }
            if let button = help?.action(.tell) {
                GhostButton(title: button.label, isLoading: model.busy == "tell", isEnabled: canSend) {
                    Keyboard.close()
                    model.sendMissing(order, ask: false)
                }
                .accessibilityIdentifier("orderHelp.missing.tell")
            }
        }
        .padding(Spacing.s4)
        .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
    }

    private func quiet(_ words: String) -> some View {
        Text(verbatim: words)
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }
}
