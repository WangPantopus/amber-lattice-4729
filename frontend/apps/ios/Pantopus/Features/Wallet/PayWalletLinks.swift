//
//  PayWalletLinks.swift
//  Pantopus
//
//  Pay & Wallet's two rows under the balance (spec 2.3): the saved cards, and the receipts of what was paid. Both open
//  where they already live.
//

import SwiftUI

struct PayWalletLinks: View {
    let onOpenPaymentMethods: (() -> Void)?
    let onOpenReceipts: (() -> Void)?

    var body: some View {
        if onOpenPaymentMethods != nil || onOpenReceipts != nil {
            VStack(spacing: Spacing.s0) {
                if let onOpenPaymentMethods {
                    row(icon: .creditCard, title: "Payment methods", identifier: "payWallet.paymentMethods", action: onOpenPaymentMethods)
                }
                if onOpenPaymentMethods != nil, onOpenReceipts != nil {
                    Divider().background(Theme.Color.appBorderSubtle)
                }
                if let onOpenReceipts {
                    row(icon: .receiptText, title: "Receipts", identifier: "payWallet.receipts", action: onOpenReceipts)
                }
            }
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        }
    }

    private func row(icon: PantopusIcon, title: String, identifier: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                Icon(icon, size: 18, strokeWidth: 2.2, color: Theme.Color.primaryInk)
                Text(title)
                    .scaledFont(14.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                Spacer(minLength: Spacing.s2)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
            .frame(minHeight: 52)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerRowHover(cornerRadius: Radii.lg)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier(identifier)
    }
}
