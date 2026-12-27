//
//  QuoteBillSheet.swift
//  Pantopus
//
//  "Send the final bill" from an accepted quote (business Wave C): what is
//  left to pay, as the server filled it in, and one button. Another line,
//  sales tax and a due date are one tap each. A wide sheet keeps the bill
//  beside what is added to it.
//

import SwiftUI

struct QuoteBillSheet: View {
    @Bindable var viewModel: QuoteBillViewModel
    /// The bill went out; the host closes the sheet and says so.
    let onSent: @MainActor (BusinessQuoteCardDTO) -> Void
    let onDismiss: @MainActor () -> Void
    let onOpenPayouts: @MainActor () -> Void
    /// What the sheet holds is this tall: an iPad's card is as tall. The bill's usual height until it is measured.
    @State private var height: CGFloat = 440

    var body: some View {
        NavigationStack {
            QuoteFormBeside(identifier: "quoteBill", contentHeight: $height) { isBeside in
                job
                if !viewModel.payoutsReady {
                    QuotePayoutsBanner(
                        text: viewModel.preview?.payoutsText,
                        identifier: "quoteBill",
                        onOpenPayouts: onOpenPayouts
                    )
                }
                if !isBeside {
                    bill(isBeside: false)
                    fees
                }
                additions
            } result: {
                LivePreviewHeading(text: "The bill they get")
                bill(isBeside: true)
                if viewModel.preview?.quote?.lines.isEmpty == false { LivePreviewHeading(text: "What you get") }
                fees
            } bar: {
                QuoteSendBar(
                    title: "Send final bill",
                    error: viewModel.sendError,
                    isSending: viewModel.isSending,
                    isEnabled: viewModel.preview != nil && viewModel.payoutsReady,
                    identifier: "quoteBill"
                ) {
                    Keyboard.close()
                    if let card = await viewModel.send() { onSent(card) }
                }
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Final bill")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Cancel", action: onDismiss)
                        .disabled(viewModel.isSending)
                        .accessibilityIdentifier("quoteBill.cancel")
                }
            }
        }
        .quoteCardHeight(height)
        .keepsTypedWords(!viewModel.hasNothingTyped, isBusy: viewModel.isSending)
        // A few rows: page-wide on an iPad and only as tall as they are. Phones keep their sheet.
        .presentationSizingPageFittedOnIPad([.large], dragIndicator: .visible)
        .accessibilityIdentifier("quoteBill")
        .closesOnEscape("Cancel", enabled: !viewModel.isSending && viewModel.hasNothingTyped, perform: onDismiss)
        .onChange(of: viewModel.previewInput, initial: true) { _, _ in viewModel.schedulePreview() }
    }

    // MARK: - The bill

    private var job: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(viewModel.card.title)
                .scaledFont(17, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
            if let customer = viewModel.card.customer?.displayName {
                Text("For \(customer)")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .accessibilityElement(children: .combine)
    }

    /// The bill as it goes out. Beside what is added to it, its due date and its tips are on it too; over them they
    /// would say what stands just under.
    @ViewBuilder private func bill(isBeside: Bool) -> some View {
        if let preview = viewModel.preview {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                ForEach(Array(preview.bill.lines.enumerated()), id: \.offset) { _, line in
                    QuoteAmountRow(
                        label: line.quantity > 1 ? "\(line.description) × \(line.quantity)" : line.description,
                        text: line.totalText ?? ""
                    )
                }
                Divider()
                if let tax = preview.bill.taxText, preview.bill.taxCents > 0 {
                    if let subtotal = preview.bill.subtotalText { QuoteAmountRow(label: "Subtotal", text: subtotal, isQuiet: true) }
                    QuoteAmountRow(label: "Sales tax", text: tax, isQuiet: true)
                }
                if let total = preview.bill.totalText { QuoteAmountRow(label: "Total", text: total, isTotal: true) }
                if let deposit = preview.bill.depositPaidText { term("\(deposit) deposit paid, already taken off") }
                if isBeside, viewModel.has(.dueDate) {
                    term("Due \(viewModel.dueDate.formatted(date: .abbreviated, time: .omitted))")
                }
                if isBeside, preview.bill.tipsAvailable, viewModel.tipsOn { term("They can add a tip when they pay.") }
            }
            .quotePanel()
            .opacity(viewModel.isPreviewing ? 0.5 : 1)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("quoteBill.lines")
        } else if let error = viewModel.previewError {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Text(error)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                GhostButton(title: "Try again") { viewModel.schedulePreview() }
                    .accessibilityIdentifier("quoteBill.retry")
            }
            .quotePanel()
        } else {
            Shimmer(height: 140, cornerRadius: Radii.lg)
            Shimmer(height: 110, cornerRadius: Radii.lg)
        }
    }

    private func term(_ words: String) -> some View {
        Text(words)
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder private var fees: some View {
        if let quote = viewModel.preview?.quote, !quote.lines.isEmpty {
            SendQuoteBlock(quote: quote, identifier: "quoteBill")
                .opacity(viewModel.isPreviewing ? 0.5 : 1)
        }
    }

    // MARK: - What can be added

    @ViewBuilder private var additions: some View {
        ForEach($viewModel.extraLines) { $line in
            QuoteLineFields(line: $line) { viewModel.removeLine(line.id) }
        }
        if viewModel.has(.tax) {
            QuoteExtraSection(title: "Sales tax", identifier: "quoteBill.tax") { viewModel.remove(.tax) } content: {
                PantopusTextField(
                    "Sales tax",
                    text: $viewModel.taxText,
                    placeholder: "0.00",
                    keyboardType: .decimalPad,
                    identifier: "quoteBill.tax.text",
                    leadingText: "$"
                )
            }
        }
        if viewModel.has(.dueDate) {
            QuoteExtraSection(title: "Due date", identifier: "quoteBill.dueDate") { viewModel.remove(.dueDate) } content: {
                QuotePickerRow(title: "Pay by") {
                    DatePicker("Pay by", selection: $viewModel.dueDate, in: Date()..., displayedComponents: .date)
                        .labelsHidden()
                        .tint(Theme.Color.business)
                        .accessibilityIdentifier("quoteBill.dueDate.date")
                }
            }
        }
        if viewModel.preview?.bill.tipsAvailable == true {
            Toggle(isOn: Binding(get: { viewModel.tipsOn }, set: { viewModel.setTips($0) })) {
                Text("Accept tips")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
            }
            .tint(Theme.Color.business)
            .quotePanel()
            .accessibilityIdentifier("quoteBill.tips")
        }
        ClaimChipFlow(spacing: Spacing.s2) {
            if viewModel.extraLines.count < 10 {
                QuoteAddChip(label: "Add a line", spoken: "Add a line", identifier: "quoteBill.addLine") { viewModel.addLine() }
            }
            ForEach(viewModel.offeredExtras) { extra in
                QuoteAddChip(
                    label: extra.label,
                    spoken: extra == .tax ? "Add sales tax" : "Add a due date",
                    identifier: "quoteBill.\(extra.rawValue)"
                ) { viewModel.add(extra) }
            }
        }
    }
}
