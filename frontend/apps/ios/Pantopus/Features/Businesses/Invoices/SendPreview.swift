//
//  SendPreview.swift
//  Pantopus
//
//  The Send sheet in two columns where it is wide enough (page-sized on an
//  iPad): the form on the left, and on the right the invoice or pay-link as
//  the customer gets it, filling in as the form does, over the fees and Send.
//  A QR takes the left side, bigger, with its link and actions on the right.
//  On a phone, and in the narrower sheet of the open iPhone Duo, each is one
//  column, in the same order, without the preview.
//

import SwiftUI

/// The Send sheet's form, and what comes of it: beside it on a wide sheet, under it on a phone.
@MainActor
struct SendColumns<Fields: View, Result: View>: View {
    @ViewBuilder let fields: () -> Fields
    @ViewBuilder let result: () -> Result

    var body: some View {
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s4) { fields() }
                .placeColumn(.leading, order: 0)
            VStack(alignment: .leading, spacing: Spacing.s4) { result() }
                // In one column the gap is the stack's own; at the top of the other column it is left out.
                .padding(.top, Spacing.s4)
                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
        }
    }
}

/// A QR with what can be done with its link: beside it on a wide sheet, under it on a phone.
@MainActor
struct SendQRColumns<Actions: View>: View {
    /// Nil while it is read.
    let url: String?
    /// The QR's size in one column.
    let side: CGFloat
    @ViewBuilder let actions: () -> Actions

    var body: some View {
        WideColumns {
            SendQR(url: url, side: side)
                .placeColumn(.leading, order: 0)
            VStack(spacing: Spacing.s4) { actions() }
                .frame(maxWidth: .infinity)
                .padding(.top, Spacing.s4)
                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
        }
    }
}

/// As big as a column holds beside the actions.
private struct SendQR: View {
    let url: String?
    let side: CGFloat
    @Environment(\.wideColumnsSplit) private var isBeside

    var body: some View {
        let side = isBeside ? 340 : side
        Group {
            if let url {
                MoneyQRCode(url: url, side: side)
            } else {
                Shimmer(width: side, height: side, cornerRadius: Radii.md)
            }
        }
        .frame(maxWidth: .infinity)
    }
}

/// The invoice or pay-link as the customer gets it, as far as it is typed. Only beside the form: under it, it would
/// say again what is just above. The total and the fees are the server's, in the quote under it.
@MainActor
struct SendPreview: View {
    let viewModel: BusinessSendViewModel
    @Environment(\.wideColumnsSplit) private var isBeside

    var body: some View {
        if isBeside { card }
    }

    private var card: some View {
        DraftPreviewCard(
            title: viewModel.isAtShop ? "Payment code" : viewModel.tab == .payLink ? "Pay-link" : "Invoice",
            who: who,
            date: viewModel.hasDueDate ? "Due \(viewModel.dueDate.formatted(date: .abbreviated, time: .omitted))" : nil,
            lines: viewModel.typedLines,
            emptyNote: "What you bill for shows here as you type.",
            memo: viewModel.memo.typed
        ) {
            if viewModel.offersTipsAndTax, viewModel.tipsOn {
                Text("They can add a tip when they pay.")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .accessibilityIdentifier("createInvoice.preview")
    }

    /// The staff's own note of who a pay-link is for stays theirs.
    private var who: String {
        if viewModel.isAtShop { return "For whoever scans the code, paid once" }
        if viewModel.tab == .payLink { return "For whoever opens the link, paid once" }
        return viewModel.recipient.map { "To \($0.name)" } ?? "Pick who it's for"
    }
}

/// What is being written, as whoever gets it will see it: what it is and who it is for, each line and its price, then
/// what else it says. An invoice, a pay-link, a quote.
@MainActor
struct DraftPreviewCard<Notes: View>: View {
    let title: String
    let who: String?
    /// When it is due, or how long it stands.
    let date: String?
    let lines: [BusinessInvoiceRow.LineItem]
    /// While there is no line yet.
    let emptyNote: String
    /// The writer's own words, under the lines.
    let memo: String?
    @ViewBuilder let notes: () -> Notes

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .scaledFont(17, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                    if let who {
                        Text(who)
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                Spacer(minLength: Spacing.s2)
                if let date {
                    Text(date)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
            if lines.isEmpty {
                Text(emptyNote)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
            ForEach(lines) { line in
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                    Text(line.title)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: Spacing.s2)
                    Text(line.amountLabel)
                        .scaledFont(14, weight: .medium)
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appText)
                }
            }
            if let memo {
                Text(memo)
                    .scaledFont(13)
                    .italic()
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            notes()
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .combine)
    }
}

extension BusinessMoneyFormat {
    /// A typed line's price times how many; a dash while either can't be read.
    static func lineTotal(_ cents: Int?, times quantity: Int?) -> String {
        guard let cents, let quantity else { return "—" }
        let (total, overflows) = cents.multipliedReportingOverflow(by: quantity)
        return overflows ? "—" : money(total)
    }
}

private extension BusinessSendViewModel {
    /// The lines and the sales tax as typed so far, as the sent one lists them. An amount that can't be read yet is a dash.
    var typedLines: [BusinessInvoiceRow.LineItem] {
        var lines = lineItems.enumerated().compactMap { index, item -> BusinessInvoiceRow.LineItem? in
            let cents = BusinessMoneyFormat.cents(fromDollars: item.amount)
            let what = item.description.typed
            guard what != nil || cents != nil else { return nil }
            let quantity = item.quantity.typed.flatMap { Int($0) }.flatMap { (1...10000).contains($0) ? $0 : nil }
            let title = what ?? "Line \(index + 1)"
            return BusinessInvoiceRow.LineItem(
                id: index,
                title: (quantity ?? 1) > 1 ? "\(title) ×\(quantity ?? 1)" : title,
                amountLabel: BusinessMoneyFormat.lineTotal(cents, times: quantity)
            )
        }
        if case let .success(tax?) = parsedTax() {
            lines.append(BusinessInvoiceRow.LineItem(id: -1, title: "Sales tax", amountLabel: BusinessMoneyFormat.money(tax)))
        }
        return lines
    }
}

private extension String {
    /// What was typed, without the spaces around it; nil for nothing.
    var typed: String? {
        let words = trimmingCharacters(in: .whitespacesAndNewlines)
        return words.isEmpty ? nil : words
    }
}
