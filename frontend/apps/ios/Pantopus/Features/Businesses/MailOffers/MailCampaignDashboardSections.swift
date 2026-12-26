//
//  MailCampaignDashboardSections.swift
//  Pantopus
//
//  The cards of a campaign's numbers (Wave E, Surface 3): the budget meter, the funnel, the three headline tiles and
//  the paper comparison. Every figure is the server's. A withheld count shows "Kept private" with an empty bar.
//

import SwiftUI

// MARK: - Budget meter

@MainActor
struct MailDashboardBudgetCard: View {
    let budget: MailCampaignMetricsDTO.Budget

    private var fraction: Double {
        guard budget.fundedCents > 0 else { return 0 }
        return min(1, max(0, Double(budget.spentCents) / Double(budget.fundedCents)))
    }

    /// What went back to the card, what is on its way, or what would.
    private var refundText: String {
        if let refunded = budget.refundedCents, refunded > 0 {
            return "\(MailOffersFormat.dollars(cents: refunded)) refunded to your card"
        }
        if let pending = budget.refundPendingCents, pending > 0 {
            return "\(MailOffersFormat.dollars(cents: pending)) on its way back to your card"
        }
        return "\(budget.remainingText) refunds automatically if unspent"
    }

    var body: some View {
        MailOffersCard(title: "Budget", identifier: "mailOffers.dashboard.budget") {
            VStack(alignment: .leading, spacing: 2) {
                Text("\(budget.spentText) spent of \(budget.fundedText)")
                    .scaledFont(17, weight: .bold)
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appText)
                Text("\(MailOffersFormat.count(budget.billedReads)) of \(MailOffersFormat.count(budget.totalReads)) reads")
                    .scaledFont(13)
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            MailDashboardBar(fraction: fraction, tint: Theme.Color.primary600)
                .accessibilityHidden(true)
            if let note = budget.refundNote {
                MailOffersNoteLine(icon: .alertCircle, text: note, color: Theme.Color.warning)
            } else {
                MailOffersNoteLine(icon: .rotateCcw, text: refundText)
            }
            if let fee = budget.cancellationFeeCents, fee > 0 {
                MailOffersNoteLine(icon: .info, text: "\(MailOffersFormat.dollars(cents: fee)) fee kept (ended unused)")
            }
            if budget.releasedReads > 0 {
                MailOffersNoteLine(
                    icon: .shieldCheck,
                    text: budget.releasedReads == 1
                        ? "1 flagged read was credited back"
                        : "\(MailOffersFormat.count(budget.releasedReads)) flagged reads were credited back"
                )
            }
        }
    }
}

/// A rounded bar filled to `fraction`.
@MainActor
struct MailDashboardBar: View {
    let fraction: Double
    let tint: Color
    var height: CGFloat = 10

    var body: some View {
        GeometryReader { proxy in
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.Color.appSurfaceSunken)
                if fraction > 0 {
                    Capsule()
                        .fill(tint)
                        .frame(width: max(height, proxy.size.width * CGFloat(fraction)))
                }
            }
        }
        .frame(height: height)
    }
}

// MARK: - Funnel

@MainActor
struct MailDashboardFunnelCard: View {
    let metrics: MailCampaignMetricsDTO
    /// A customer note has no coupon: only delivered and opened are shown.
    let isNote: Bool

    private var steps: [MailCampaignMetricsDTO.Step] {
        isNote ? metrics.funnel.filter { $0.key == "delivered" || $0.key == "opened" } : metrics.funnel
    }

    private var title: String {
        if isNote { return "Delivered and opened" }
        return steps.contains { $0.key == "redeemed" } ? "From delivered to redeemed" : "From delivered to read"
    }

    private var delivered: Int? {
        metrics.funnel.first { $0.key == "delivered" }?.count
    }

    var body: some View {
        MailOffersCard(title: title, identifier: "mailOffers.dashboard.funnel") {
            ForEach(steps) { step in
                row(step)
            }
        }
    }

    private func row(_ step: MailCampaignMetricsDTO.Step) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                Text(step.label)
                    .scaledFont(13.5)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s2)
                Text(valueText(step))
                    .scaledFont(13.5, weight: .semibold)
                    .monospacedDigit()
                    .foregroundStyle(step.suppressed ? Theme.Color.appTextMuted : Theme.Color.appText)
            }
            MailDashboardBar(fraction: fraction(step), tint: tint(step.key))
            if step.key == "redeemed", let split = redeemedSplit {
                Text(split)
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("mailOffers.dashboard.funnel.\(step.key)")
    }

    /// "392 · 57.6%"; a withheld count is never a number (it can be above ten, so the floor isn't named either).
    private func valueText(_ step: MailCampaignMetricsDTO.Step) -> String {
        guard !step.suppressed, let count = step.count else { return "Kept private" }
        let number = MailOffersFormat.count(count)
        guard let rate = step.rateOfDelivered else { return number }
        return "\(number) \u{00B7} \(String(format: "%.1f", rate))%"
    }

    private func fraction(_ step: MailCampaignMetricsDTO.Step) -> Double {
        guard !step.suppressed, let count = step.count, count > 0 else { return 0 }
        if step.key == "delivered" { return 1 }
        if let rate = step.rateOfDelivered { return min(1, max(0, rate / 100)) }
        guard let delivered, delivered > 0 else { return 0 }
        return min(1, Double(count) / Double(delivered))
    }

    private func tint(_ key: String) -> Color {
        switch key {
        case "delivered": Theme.Color.primary600
        case "opened": Theme.Color.primary600.opacity(0.75)
        case "verified_read": Theme.Color.primary600.opacity(0.55)
        case "clipped": Theme.Color.warningSolid
        case "redeemed": Theme.Color.successSolid
        default: Theme.Color.primary600.opacity(0.4)
        }
    }

    /// "19 online · 22 in store", when neither count is withheld.
    private var redeemedSplit: String? {
        guard let redeemed = metrics.redeemed,
              !redeemed.online.suppressed, !redeemed.inStore.suppressed,
              let online = redeemed.online.count, let inStore = redeemed.inStore.count
        else { return nil }
        return "\(MailOffersFormat.count(online)) online \u{00B7} \(MailOffersFormat.count(inStore)) in store"
    }
}

// MARK: - Headline tiles

@MainActor
struct MailDashboardKPIStrip: View {
    let metrics: MailCampaignMetricsDTO
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // Three across; one above the other at the accessibility text sizes.
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(spacing: Spacing.s2))
            : AnyLayout(HStackLayout(alignment: .top, spacing: Spacing.s2))
        layout {
            // Only a coupon brings recorded sales. A postcard still has its comparison with paper.
            if metrics.sales?.suppressed == false {
                tile("Attributed sales", salesText, key: "sales", ink: Theme.Color.appText)
                tile("Return on ad spend", roasText, key: "roas", ink: Theme.Color.success)
            }
            tile("Saved vs. paper", savedText, key: "saved", ink: Theme.Color.appText)
        }
    }

    private var salesText: String {
        guard let sales = metrics.sales, !sales.suppressed, let text = sales.attributedText else { return "\u{2014}" }
        return text
    }

    private var roasText: String {
        guard let sales = metrics.sales, !sales.suppressed, let roas = sales.roas else { return "\u{2014}" }
        return "\(String(format: "%.1f", roas))x"
    }

    private var savedText: String {
        guard let paper = metrics.paperComparison, !paper.suppressed, let text = paper.savedText else { return "\u{2014}" }
        return text
    }

    private func tile(_ title: String, _ value: String, key: String, ink: Color) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(title)
                .scaledFont(11.5, weight: .semibold)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            Text(value)
                .scaledFont(18, weight: .heavy)
                .monospacedDigit()
                .foregroundStyle(ink)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, minHeight: 84, alignment: .topLeading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("mailOffers.dashboard.kpi.\(key)")
    }
}

// MARK: - Paper comparison

@MainActor
struct MailDashboardPaperCallout: View {
    let metrics: MailCampaignMetricsDTO

    var body: some View {
        if let paper = metrics.paperComparison, !paper.suppressed, let cost = paper.paperCostText, let saved = paper.savedText {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text("Compared with sending paper postcards to the same homes (\(cost)), you saved \(saved).")
                    .scaledFont(14, weight: .medium)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                if let sales = metrics.sales, !sales.suppressed, let perCustomer = sales.costPerCustomerCents {
                    Text("That\u{2019}s \(MailOffersFormat.dollars(cents: perCustomer)) per customer.")
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .padding(Spacing.s4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.successBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("mailOffers.dashboard.paper")
        }
    }
}
