//
//  BusinessInvoiceCard.swift
//  Pantopus
//
//  One invoice, pay-link or counter payment on the owner Invoices screen and
//  the Money hub: who · dates · total · kind badge · status pill · line
//  items · platform fee. An open pay-link offers Copy link / Share; a paid
//  one opens its payment (and refund); an open one can be voided.
//

import SwiftUI

@MainActor
struct BusinessInvoiceCard: View {
    let row: BusinessInvoiceRow
    var showsLineItems = true
    /// The kind badge and pay-link actions, while pay-links are on.
    var showsPayLinks = false
    /// The server's tax / tip / refunded lines, while the money hub is on.
    var showsExtras = false
    /// Nil hides Void (no finance.manage).
    var onVoid: (@MainActor (BusinessInvoiceRow) -> Void)?
    /// Opens the payment detail sheet for a paid row.
    var onOpenPayment: (@MainActor (String) -> Void)?
    var onCopied: @MainActor () -> Void = {}
    var onShare: @MainActor (MoneyShareItem) -> Void = { _ in }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let paymentId = row.paymentId, let onOpenPayment {
                Button { onOpenPayment(paymentId) } label: { summary(opens: true) }
                    .buttonStyle(.plain)
                    .accessibilityHint("Opens the payment")
                    .accessibilityIdentifier("businessInvoices.open.\(row.id)")
            } else {
                summary(opens: false)
            }

            if showsLineItems {
                Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
                lineItems
            }

            if showsPayLinks, let url = row.payLinkURL {
                MoneyLinkActions(url: url, onCopied: onCopied, onShare: onShare)
                    .padding(.top, Spacing.s1)
            }

            if row.canVoid, let onVoid {
                Button { onVoid(row) } label: {
                    Text(row.kind == "pay_link" ? "Void link" : "Void invoice")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.error)
                }
                .buttonStyle(.plain)
                .padding(.top, Spacing.s1)
                .accessibilityIdentifier("businessInvoices.void.\(row.id)")
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessInvoices.row.\(row.id)")
    }

    private func summary(opens: Bool) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(alignment: .top, spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: Spacing.s2) {
                        Text(row.recipientName)
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                            .lineLimit(1)
                        if showsPayLinks {
                            kindBadge
                        }
                    }
                    Text([row.createdLabel, row.dueLabel].compactMap { $0 }.joined(separator: " · "))
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer(minLength: Spacing.s2)
                VStack(alignment: .trailing, spacing: Spacing.s1) {
                    Text(row.totalLabel)
                        .font(.system(size: 18, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                    statusPill
                }
                if opens {
                    Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                        .padding(.top, 4)
                }
            }
            if let memo = row.memo {
                Text(memo)
                    .font(.system(size: 13))
                    .italic()
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .contentShape(Rectangle())
    }

    private var kindBadge: some View {
        Text(row.kindLabel)
            .font(.system(size: 10.5, weight: .semibold))
            .foregroundStyle(row.kind == "invoice" ? Theme.Color.appTextSecondary : Theme.Color.business)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(row.kind == "invoice" ? Theme.Color.appSurfaceSunken : Theme.Color.businessBg)
            .clipShape(Capsule())
            .accessibilityIdentifier("businessInvoices.kind")
    }

    private var lineItems: some View {
        VStack(spacing: 2) {
            ForEach(showsExtras ? row.lineItems + row.extras : row.lineItems) { item in
                HStack {
                    Text(item.title)
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Spacer(minLength: Spacing.s2)
                    Text(item.amountLabel)
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            if let fee = row.feeLabel {
                HStack {
                    Text("Platform fee")
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextMuted)
                    Spacer(minLength: Spacing.s2)
                    Text(fee)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
                .padding(.top, Spacing.s1)
            }
        }
    }

    private var statusPill: some View {
        Text(row.statusLabel)
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(Self.statusForeground(row.status))
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, 2)
            .background(Self.statusBackground(row.status))
            .clipShape(Capsule())
    }

    static func statusForeground(_ status: String) -> Color {
        switch status {
        case "paid": Theme.Color.success
        case "void": Theme.Color.error
        case "overdue": Theme.Color.warning
        case "sent", "viewed", "partly_refunded": Theme.Color.info
        default: Theme.Color.appTextSecondary
        }
    }

    static func statusBackground(_ status: String) -> Color {
        switch status {
        case "paid": Theme.Color.successBg
        case "void": Theme.Color.errorBg
        case "overdue": Theme.Color.warningBg
        case "sent", "viewed", "partly_refunded": Theme.Color.infoBg
        default: Theme.Color.appBorderSubtle
        }
    }
}
