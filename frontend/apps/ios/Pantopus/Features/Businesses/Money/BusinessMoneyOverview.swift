//
//  BusinessMoneyOverview.swift
//  Pantopus
//
//  The top of the Money hub: the ways to be paid first, Counter QR and Pay link (while pay-links are on) and Send
//  invoice (finance.manage), then this month's paid out / on its way / tips from the statement (while it's on). On a
//  wide window each stands over its own column of the hub. Every figure is the server's cents, formatted.
//

import SwiftUI

@MainActor
struct BusinessMoneyOverview: View {
    let viewModel: BusinessMoneyViewModel
    /// Opens the sheet that makes one, on that tab of it.
    let onSend: @MainActor (BusinessSendTab) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    /// Two sections of the hub's `WideColumns`.
    var body: some View {
        if !ways.isEmpty {
            waysToBePaid.placeColumn(.leading, order: 0)
        }
        if viewModel.showsStatement {
            let gap = ways.isEmpty ? Spacing.s0 : Spacing.s3
            month
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("businessMoney.overview")
                .padding(.top, gap)
                .placeColumn(.trailing, order: 1, trimsTop: gap)
        }
    }

    /// This month at a glance.
    private var month: some View {
        VStack(spacing: Spacing.s0) {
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
        }
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
    }

    private var divider: some View {
        Rectangle().fill(Theme.Color.appBorderSubtle).frame(width: 1).frame(maxHeight: .infinity)
    }

    /// Larger where a third of a column is wider than a third of a phone.
    private func tile(_ value: String, label: String, id: String) -> some View {
        VStack(spacing: 2) {
            Text(value)
                .font(.system(size: WideLayout.isBigScreen ? 20 : 15, weight: .bold))
                .tracking(-0.3)
                .foregroundStyle(Theme.Color.appText)
                .monospacedDigit()
                .minimumScaleFactor(0.7)
                .lineLimit(1)
            Text(label.uppercased())
                .font(.system(size: WideLayout.isBigScreen ? 11 : 9.5, weight: .semibold))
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

    /// A way to be paid, and the tab of the sheet it opens.
    private struct Way: Identifiable {
        let tab: BusinessSendTab
        let title: String
        let icon: PantopusIcon
        let identifier: String
        var id: String {
            tab.id
        }
    }

    /// Sending needs finance.manage; the counter QR shows to anyone who sees the money while pay-links are on (tips on
    /// it stay finance.manage).
    private var ways: [Way] {
        let payLinks = viewModel.showsPayLinks, canManage = viewModel.canManage
        var ways: [Way] = []
        if payLinks { ways.append(Way(tab: .counterQR, title: "Counter QR", icon: .qrCode, identifier: "businessMoney.counterQR")) }
        if payLinks, canManage { ways.append(Way(tab: .payLink, title: "Pay link", icon: .link, identifier: "businessMoney.payLink")) }
        if canManage { ways.append(Way(tab: .named, title: "Send invoice", icon: .receiptText, identifier: "businessMoney.send")) }
        return ways
    }

    /// Side by side, one under the other at the accessibility sizes.
    private var waysToBePaid: some View {
        let layout = typeSize
            .isAccessibilitySize ? AnyLayout(VStackLayout(spacing: Spacing.s2)) : AnyLayout(HStackLayout(spacing: Spacing.s2))
        return layout {
            ForEach(ways) { way in button(for: way) }
        }
    }

    private func button(for way: Way) -> some View {
        Button { onSend(way.tab) } label: {
            VStack(spacing: 5) {
                Icon(way.icon, size: 20, strokeWidth: 2.2, color: Theme.Color.business)
                Text(way.title)
                    .scaledFont(13, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.center)
            }
            .padding(.horizontal, Spacing.s1)
            .padding(.vertical, Spacing.s3)
            .frame(maxWidth: .infinity, minHeight: 68)
            .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .contentShape(Rectangle())
            .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier(way.identifier)
    }
}
