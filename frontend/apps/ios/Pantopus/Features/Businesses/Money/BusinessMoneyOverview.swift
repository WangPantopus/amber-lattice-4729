//
//  BusinessMoneyOverview.swift
//  Pantopus
//
//  The Money hub's top card: this month's paid out / on its way / tips from
//  the statement (while it's on), then Send (finance.manage) and the Counter
//  QR (while pay-links are on). Every figure is the server's cents, formatted.
//

import SwiftUI

@MainActor
struct BusinessMoneyOverview: View {
    let viewModel: BusinessMoneyViewModel
    let onSend: @MainActor () -> Void
    let onCounterQR: @MainActor () -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if viewModel.showsStatement {
                HStack {
                    Text(viewModel.statement.map { BusinessMoneyFormat.monthTitle($0.month) } ?? "This month")
                        .font(.system(size: 11, weight: .bold))
                        .tracking(0.3)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Spacer()
                }
                .padding(.horizontal, 14)
                .padding(.top, 9)
                .padding(.bottom, 7)
                Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
                if let totals = viewModel.statement?.totals {
                    HStack(spacing: Spacing.s0) {
                        tile(BusinessMoneyFormat.money(totals.paidOutCents), label: "Paid out this month", id: "paidOut")
                        divider
                        tile(BusinessMoneyFormat.money(totals.waitingCents), label: "On its way", id: "onItsWay")
                        divider
                        tile(BusinessMoneyFormat.money(totals.tipsCents), label: "Tips", id: "tips")
                    }
                    .fixedSize(horizontal: false, vertical: true)
                } else if let error = viewModel.statementError {
                    Text(error)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .padding(Spacing.s3)
                } else {
                    Shimmer(height: 52, cornerRadius: Radii.sm).padding(Spacing.s3)
                }
                Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
            }
            quickActions
        }
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessMoney.overview")
    }

    private var divider: some View {
        Rectangle().fill(Theme.Color.appBorderSubtle).frame(width: 1).frame(maxHeight: .infinity)
    }

    private func tile(_ value: String, label: String, id: String) -> some View {
        VStack(spacing: 2) {
            Text(value)
                .font(.system(size: 15, weight: .bold))
                .tracking(-0.3)
                .foregroundStyle(Theme.Color.appText)
                .monospacedDigit()
                .minimumScaleFactor(0.7)
                .lineLimit(1)
            Text(label.uppercased())
                .font(.system(size: 9.5, weight: .semibold))
                .tracking(0.3)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, 11)
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("businessMoney.tile.\(id)")
    }

    /// Send needs finance.manage; the counter QR shows to anyone who sees the
    /// money while pay-links are on (tips on it stay finance.manage).
    @ViewBuilder private var quickActions: some View {
        let showsSend = viewModel.canManage
        let showsCounter = viewModel.showsPayLinks
        if showsSend || showsCounter {
            HStack(spacing: Spacing.s2) {
                if showsSend {
                    quickButton("Send", icon: .send, identifier: "businessMoney.send", action: onSend)
                }
                if showsCounter {
                    quickButton("Counter QR", icon: .qrCode, identifier: "businessMoney.counterQR", action: onCounterQR)
                }
            }
            .padding(Spacing.s3)
        }
    }

    private func quickButton(
        _ title: String,
        icon: PantopusIcon,
        identifier: String,
        action: @escaping @MainActor () -> Void
    ) -> some View {
        Button { action() } label: {
            HStack(spacing: Spacing.s2) {
                Icon(icon, size: 16, strokeWidth: 2, color: Theme.Color.business)
                Text(title)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.business)
            }
            .frame(maxWidth: .infinity, minHeight: 40)
            .background(Theme.Color.businessBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .pointerLift(cornerRadius: Radii.md)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}
