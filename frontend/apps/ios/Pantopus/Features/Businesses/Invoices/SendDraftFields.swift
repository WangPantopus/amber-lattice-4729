//
//  SendDraftFields.swift
//  Pantopus
//
//  The fields a named invoice and a pay-link share in the Send sheet: line
//  items (description · dollars · quantity), an optional sales tax and
//  "Accept tips" (while the business's tips switch is on), a due date from
//  the native date picker, and a memo. Dollars stay text here; the view-model
//  parses them into integer cents when it sends. What the money comes to
//  (`SendDraftMoney`) follows them, or stands beside them on a wide sheet.
//

import SwiftUI

@MainActor
struct SendDraftFields: View {
    @Bindable var viewModel: BusinessSendViewModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            lineItemsSection
            if viewModel.offersTipsAndTax {
                PantopusTextField(
                    "Sales tax (optional)",
                    text: $viewModel.taxText,
                    placeholder: "0.00",
                    keyboardType: .decimalPad,
                    identifier: "createInvoice.tax",
                    leadingText: "$"
                )
                tipsToggle
            }
            dueDateField
            PantopusTextField(
                "Memo (optional)",
                text: $viewModel.memo,
                placeholder: "Note to recipient…",
                identifier: "createInvoice.memo"
            )
        }
        .onChange(of: viewModel.quoteInput, initial: true) { _, _ in viewModel.scheduleQuote() }
        .onChange(of: viewModel.tab) { _, _ in viewModel.scheduleQuote() }
    }

    // MARK: - Line items

    private var lineItemsSection: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            overline("LINE ITEMS")

            ForEach($viewModel.lineItems) { $item in
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    HStack(spacing: Spacing.s2) {
                        PantopusTextField(
                            "Description",
                            text: $item.description,
                            placeholder: "What are you billing for?",
                            identifier: "createInvoice.lineDescription"
                        )
                        if viewModel.lineItems.count > 1 {
                            Button { viewModel.removeLineItem(id: item.id) } label: {
                                Icon(.trash2, size: 16, color: Theme.Color.error)
                                    .pointerHighlight(outset: Spacing.s2)
                            }
                            .buttonStyle(.plain)
                            .padding(.top, 18)
                            .accessibilityLabel("Remove line item")
                            .accessibilityIdentifier("createInvoice.removeLineItem")
                        }
                    }
                    HStack(spacing: Spacing.s2) {
                        PantopusTextField(
                            "Amount",
                            text: $item.amount,
                            placeholder: "0.00",
                            keyboardType: .decimalPad,
                            identifier: "createInvoice.lineAmount",
                            leadingText: "$"
                        )
                        PantopusTextField(
                            "Qty",
                            text: $item.quantity,
                            placeholder: "1",
                            keyboardType: .numberPad,
                            identifier: "createInvoice.lineQuantity"
                        )
                        .frame(width: 84)
                    }
                }
                .padding(Spacing.s3)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
            }

            Button { viewModel.addLineItem() } label: {
                HStack(spacing: Spacing.s1) {
                    Icon(.plusCircle, size: 16, color: Theme.Color.business)
                    Text("Add line item")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.business)
                }
                .pointerHighlight(outset: Spacing.s2)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("createInvoice.addLineItem")
        }
    }

    // MARK: - Tips and due date

    private var tipsToggle: some View {
        Toggle(isOn: $viewModel.tipsOn) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Accept tips")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text("The customer can add a tip when they pay, or choose no tip.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .tint(Theme.Color.business)
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityIdentifier("createInvoice.tips")
    }

    private var dueDateField: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Toggle(isOn: $viewModel.hasDueDate) {
                Text("Due date")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
            }
            .tint(Theme.Color.business)
            .accessibilityIdentifier("createInvoice.dueDateToggle")
            if viewModel.hasDueDate {
                DatePicker(
                    "Due",
                    selection: $viewModel.dueDate,
                    in: Calendar.current.startOfDay(for: Date())...,
                    displayedComponents: .date
                )
                .datePickerStyle(.compact)
                .font(.system(size: 14))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .tint(Theme.Color.business)
                .accessibilityIdentifier("createInvoice.dueDate")
            }
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
    }

    private func overline(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 10.5, weight: .bold))
            .tracking(0.8)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .accessibilityAddTraits(.isHeader)
    }
}

/// What the draft as typed comes to: the server's quote, or why there is none.
@MainActor
struct SendDraftMoney: View {
    let viewModel: BusinessSendViewModel

    var body: some View {
        if let quote = viewModel.quote {
            SendQuoteBlock(quote: quote)
        } else if let error = viewModel.quoteError {
            Text(error)
                .font(.system(size: 12.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityIdentifier("createInvoice.feesError")
        }
    }
}

/// The money, said before it moves (money loop, step 2): the server's quote
/// line by line ("Customer pays", "Pantopus keeps (your own customer, 2%)",
/// "Card fee, estimated", "You get"), then when it is paid out.
@MainActor
struct SendQuoteBlock: View {
    let quote: MoneySendQuoteDTO
    var identifier = "createInvoice"

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ForEach(quote.lines) { line in
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                    Text(line.label)
                        .scaledFont(13, weight: isTotal(line) ? .semibold : .regular)
                        .foregroundStyle(isTotal(line) ? Theme.Color.appText : Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: Spacing.s2)
                    Text(line.text)
                        .scaledFont(isTotal(line) ? 15 : 13, weight: isTotal(line) ? .bold : .medium)
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appText)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("\(identifier).fee.\(Self.tag(line.key))")
                if line.key == "card_fee" || (line.key == "pantopus_fee" && !quote.lines.contains { $0.key == "card_fee" }) {
                    Divider()
                }
            }
            if let payout = quote.payoutText, !payout.isEmpty {
                Text(payout)
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("\(identifier).fee.payout")
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("\(identifier).fees")
    }

    private func isTotal(_ line: MoneyLineDTO) -> Bool {
        line.key == "you_get"
    }

    /// The row tags Android mirrors (`createInvoice.fee.customerPays` …).
    static func tag(_ key: String) -> String {
        switch key {
        case "customer_pays": "customerPays"
        case "pantopus_fee": "pantopusKeeps"
        case "card_fee": "cardFee"
        case "you_get": "youGet"
        default: key
        }
    }
}
