//
//  InvoiceTipSheet.swift
//  Pantopus
//
//  Wave A — the tip step before the shipped PaymentSheet, for an invoice
//  that takes a tip. The server's 18% / 20% / 25% (each with its amount),
//  Custom and No tip, all drawn alike and none picked; Pay stays off until
//  the payer picks one, and every amount and total is the server's quote.
//

import SwiftUI

@MainActor
struct InvoiceTipSheet: View {
    @Bindable var viewModel: InvoiceDetailViewModel
    @FocusState private var customFocused: Bool

    private let columns = [GridItem(.flexible(), spacing: Spacing.s2), GridItem(.flexible(), spacing: Spacing.s2)]

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if let quote = viewModel.quote {
                        MoneyLinesCard(lines: quote.lines.filter { $0.key != "total" })
                        choices(quote)
                        if viewModel.showsCustomTipField {
                            customField(quote)
                        }
                        if let note = quote.tipNote {
                            Text(note)
                                .font(.system(size: 12))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .fixedSize(horizontal: false, vertical: true)
                                .accessibilityIdentifier("tipSheet.note")
                        }
                    }
                    totalRow
                    if let message = viewModel.tipMessage {
                        Text(message)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(Theme.Color.error)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("tipSheet.message")
                    }
                    PrimaryButton(
                        title: viewModel.chosenTip.map { "Pay \($0.totalText)" } ?? "Pay",
                        isLoading: viewModel.isPayingWithTip,
                        isEnabled: viewModel.chosenTip != nil
                    ) {
                        await viewModel.payWithTip()
                    }
                    .accessibilityIdentifier("tipSheet.pay")
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Add a tip")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Cancel") { viewModel.isTipSheetPresented = false }
                        .disabled(viewModel.isPayingWithTip)
                        .accessibilityIdentifier("tipSheet.cancel")
                }
            }
        }
        // The card's height on an iPad, whether or not the stack passes its content's height through; phones keep
        // the full sheet (an ideal height only applies where the sheet asks for one).
        .cardIdealHeight(560)
        .presentationDetentsFittingContentOnIPad([.large], dragIndicator: .visible)
        .keepsTypedWords(!viewModel.customTipText.isEmpty, isBusy: viewModel.isPayingWithTip)
        .accessibilityIdentifier("tipSheet")
        // No ⌘↩: a key never pays.
        .closesOnEscape("Cancel", enabled: !viewModel.isPayingWithTip && viewModel.customTipText.isEmpty) {
            viewModel.isTipSheetPresented = false
        }
    }

    private func choices(_ quote: InvoicePayQuoteDTO) -> some View {
        LazyVGrid(columns: columns, spacing: Spacing.s2) {
            ForEach(quote.tipChoices) { choice in
                choiceButton(
                    title: choice.label,
                    detail: choice.tipText,
                    selection: .preset(key: choice.key),
                    identifier: "tipSheet.choice.\(choice.key)"
                )
            }
            choiceButton(title: "Custom", detail: "Your amount", selection: .custom, identifier: "tipSheet.choice.custom")
            if quote.noTip != nil {
                choiceButton(title: "No tip", detail: " ", selection: .noTip, identifier: "tipSheet.choice.none")
            }
        }
    }

    private func choiceButton(
        title: String,
        detail: String,
        selection: InvoiceTipSelection,
        identifier: String
    ) -> some View {
        // Custom stays lit while its field is open, priced or not; Pay waits for the price.
        let isOn = selection == .custom ? viewModel.showsCustomTipField : viewModel.tipSelection == selection
        return Button {
            viewModel.selectTip(selection)
            if selection == .custom { customFocused = true }
        } label: {
            VStack(spacing: 2) {
                Text(title)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text(detail)
                    .font(.system(size: 13))
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .frame(maxWidth: .infinity, minHeight: 60)
            .background(isOn ? Theme.Color.primary50 : Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(isOn ? Theme.Color.primary600 : Theme.Color.appBorder, lineWidth: isOn ? 2 : 1)
            )
            .pointerLift(cornerRadius: Radii.md)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? .isSelected : [])
        .accessibilityIdentifier(identifier)
    }

    private func customField(_ quote: InvoicePayQuoteDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(spacing: Spacing.s2) {
                HStack(spacing: Spacing.s1) {
                    Text("$")
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .allowsHitTesting(false)
                    TextField("0.00", text: $viewModel.customTipText)
                        .keyboardType(.decimalPad)
                        .focused($customFocused)
                        .accessibilityLabel("Custom tip in dollars")
                        .accessibilityIdentifier("tipSheet.customAmount")
                }
                .font(.system(size: 16))
                .padding(.horizontal, Spacing.s3)
                .frame(height: 44)
                .typesInFieldOnTap($customFocused)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
                Button {
                    Keyboard.close()
                    Task { await viewModel.quoteCustomTip() }
                } label: {
                    Group {
                        if viewModel.isQuotingCustomTip {
                            ProgressView()
                        } else {
                            Text("Apply")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(Theme.Color.primaryInk)
                        }
                    }
                    .frame(minWidth: 64, minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("tipSheet.customApply")
            }
            if let custom = quote.customTip {
                Text("From \(BusinessMoneyFormat.money(custom.minCents)) up to \(BusinessMoneyFormat.money(custom.maxCents)).")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
    }

    private var totalRow: some View {
        HStack {
            Text("Total")
                .font(.system(size: 17, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Spacer()
            Text(viewModel.chosenTip?.totalText ?? "Choose a tip")
                .font(.system(size: 17, weight: viewModel.chosenTip == nil ? .regular : .bold))
                .monospacedDigit()
                .foregroundStyle(viewModel.chosenTip == nil ? Theme.Color.appTextSecondary : Theme.Color.appText)
        }
        .padding(.horizontal, Spacing.s1)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("tipSheet.total")
    }
}
