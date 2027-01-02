//
//  BusinessStatementSections.swift
//  Pantopus
//
//  The statement's cards (board M2): the four tiles, "What you sold" folded
//  into one card per channel, "How it adds up", the payouts, and the mail
//  campaigns. Each shows the server's cents, formatted; a deduction is the server's figure with a
//  minus sign in front.
//

import SwiftUI

private func money(_ cents: Int) -> String {
    BusinessMoneyFormat.money(cents)
}

/// "+ $9.80"; after a later refund a corrected fee can be "− $0.67".
func signedMoney(_ cents: Int) -> String {
    "\(cents < 0 ? "−" : "+") \(money(abs(cents)))"
}

@MainActor
func statementCard(@ViewBuilder _ content: () -> some View) -> some View {
    VStack(spacing: Spacing.s0, content: content)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
}

@MainActor
func statementOverline(_ text: String) -> some View {
    Text(text.uppercased())
        .font(.system(size: 12, weight: .bold))
        .tracking(1)
        .foregroundStyle(Theme.Color.appTextSecondary)
        .accessibilityAddTraits(.isHeader)
        .padding(.top, Spacing.s2)
}

/// Sales · Paid by customers · Pantopus kept · Paid out to you, two by two.
@MainActor
struct StatementTiles: View {
    let totals: BusinessStatementDTO.Totals

    var body: some View {
        Grid(horizontalSpacing: Spacing.s3, verticalSpacing: Spacing.s3) {
            GridRow {
                sales
                paid
            }
            GridRow {
                kept
                paidOut
            }
        }
    }

    private var sales: some View {
        tile(
            "Sales",
            value: "\(totals.sales)",
            sub: "to \(totals.customers) \(totals.customers == 1 ? "customer" : "customers")",
            id: "sales"
        )
    }

    private var paid: some View {
        tile(
            "Paid by customers",
            value: money(totals.paidCents),
            sub: totals.refundedCents > 0 ? "\(money(totals.refundedCents)) refunded" : nil,
            id: "paid"
        )
    }

    private var kept: some View {
        tile(
            "Pantopus kept",
            value: money(totals.pantopusFeeCents),
            sub: totals.cardFeeCents > 0 ? "+ \(money(totals.cardFeeCents)) card fees" : nil,
            id: "kept"
        )
    }

    private var paidOut: some View {
        tile(
            "Paid out to you",
            value: money(totals.paidOutCents),
            sub: "\(money(totals.waitingCents)) on its way",
            id: "paidOut"
        )
    }

    private func tile(_ label: String, value: String, sub: String?, id: String) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(label)
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
            Text(value)
                .font(.system(size: 22, weight: .bold))
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appText)
                .minimumScaleFactor(0.6)
                .lineLimit(1)
            Text(sub ?? " ")
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .lineLimit(2)
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurfaceMuted)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("statement.tile.\(id)")
    }
}

/// "What you sold", one card row per channel with who brought the customer.
@MainActor
struct StatementSoldSection: View {
    let channels: [BusinessStatementDTO.Channel]
    let refunded: Bool
    /// The business recorded sales of its own this month: "No sales" would be wrong.
    var hasRecorded = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            statementOverline("What you sold")
            if channels.isEmpty {
                Text(hasRecorded ? "No payments through Pantopus this month." : "No sales this month.")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            } else {
                statementCard {
                    ForEach(Array(channels.enumerated()), id: \.element.id) { index, channel in
                        if index > 0 {
                            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.horizontal, Spacing.s4)
                        }
                        row(channel)
                    }
                }
                if refunded {
                    Text("Paid and kept are after refunds.")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("statement.sold")
    }

    private func row(_ channel: BusinessStatementDTO.Channel) -> some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("\(channel.label) · \(channel.sales)")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                badge(channel)
            }
            Spacer(minLength: Spacing.s2)
            VStack(alignment: .trailing, spacing: 2) {
                Text(money(channel.netPaidCents))
                    .font(.system(size: 17, weight: .bold))
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appText)
                Text("kept \(money(channel.pantopusFeeCents))")
                    .font(.system(size: 13))
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if channel.cardFeeIncluded {
                    Text("card fee included")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                } else if channel.cardFeeCents > 0 {
                    Text("+ \(money(channel.cardFeeCents)) card fee")
                        .font(.system(size: 12))
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
        }
        .padding(Spacing.s4)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("statement.channel.\(channel.feature)")
    }

    private func badge(_ channel: BusinessStatementDTO.Channel) -> some View {
        let byPantopus = channel.broughtBy == "pantopus"
        let rate = channel.ratePct.map { " · \(Self.percent($0))" } ?? ""
        return Text((byPantopus ? "Pantopus brought them" : "You brought them") + rate)
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(byPantopus ? Theme.Color.primary700 : Theme.Color.appTextStrong)
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s1)
            .background(byPantopus ? Theme.Color.primary100 : Theme.Color.appSurfaceSunken)
            .clipShape(Capsule())
    }

    /// `15` → "15%", `2.5` → "2.5%" (the server's rate, as written).
    static func percent(_ value: Double) -> String {
        value.rounded() == value ? "\(Int(value))%" : "\(value)%"
    }
}

/// "How it adds up": paid, less refunds and fees, is yours; then where it is.
@MainActor
struct StatementAddsUpSection: View {
    let totals: BusinessStatementDTO.Totals

    private struct Line: Identifiable {
        let id: String
        let label: String
        let value: String
        var bold = false
    }

    private var lines: [Line] {
        var lines = [
            Line(id: "paid", label: "Paid by customers", value: money(totals.paidCents)),
            Line(id: "refunded", label: "Refunded", value: "− \(money(totals.refundedCents))"),
            Line(id: "kept", label: "Pantopus kept", value: "− \(money(totals.pantopusFeeCents))"),
            Line(id: "cardFees", label: "Card fees", value: "− \(money(totals.cardFeeCents))")
        ]
        if let held = totals.taxHeldCents, held > 0 {
            lines.append(Line(id: "taxHeld", label: "Sales tax Pantopus sends in", value: "− \(money(held))"))
        }
        if let corrected = totals.feeCorrectedCents, corrected != 0 {
            lines.append(Line(id: "feeCorrected", label: "Fees corrected", value: signedMoney(corrected)))
        }
        lines += [
            Line(id: "yours", label: "Yours", value: money(totals.yoursCents), bold: true),
            Line(id: "paidOut", label: "Paid out", value: money(totals.paidOutCents)),
            Line(id: "waiting", label: "On its way", value: money(totals.waitingCents))
        ]
        if totals.disputedHeldCents > 0 {
            lines.append(Line(id: "disputed", label: "Held in disputes", value: money(totals.disputedHeldCents)))
        }
        if totals.tipsCents > 0 {
            lines.append(Line(id: "tips", label: "Tips", value: money(totals.tipsCents)))
        }
        if totals.tipCardFeeCents > 0 {
            lines.append(Line(id: "tipCardFee", label: "Card fee on tips", value: "− \(money(totals.tipCardFeeCents))"))
        }
        // Less what Pantopus sends in, which has its own line above.
        let collected = totals.taxCents - (totals.taxHeldCents ?? 0)
        if collected > 0 {
            lines.append(Line(id: "tax", label: "Sales tax you collected", value: money(collected)))
        }
        return lines
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            statementOverline("How it adds up")
            statementCard {
                ForEach(Array(lines.enumerated()), id: \.element.id) { index, line in
                    if index > 0 {
                        Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.horizontal, Spacing.s4)
                    }
                    HStack {
                        Text(line.label)
                            .font(.system(size: 16, weight: line.bold ? .bold : .regular))
                            .foregroundStyle(Theme.Color.appText)
                        Spacer(minLength: Spacing.s2)
                        Text(line.value)
                            .font(.system(size: 16, weight: line.bold ? .bold : .regular))
                            .monospacedDigit()
                            .foregroundStyle(Theme.Color.appText)
                    }
                    .padding(.horizontal, Spacing.s4)
                    .padding(.vertical, 14)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("statement.line.\(line.id)")
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("statement.addsUp")
    }
}

/// The fees corrected in the month: their sales stay as they were, in the month they were made.
@MainActor
struct StatementFeeCorrectionsSection: View {
    let corrections: [BusinessStatementDTO.FeeCorrection]

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            statementOverline("Fees corrected")
            Text("These sales were to customers of your own. The sales themselves stay as they were.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
            statementCard {
                ForEach(Array(corrections.enumerated()), id: \.element.id) { index, correction in
                    if index > 0 {
                        Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.horizontal, Spacing.s4)
                    }
                    HStack(alignment: .top) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(correction.what)
                                .font(.system(size: 16))
                                .foregroundStyle(Theme.Color.appText)
                            Text("Sold \(day(correction.soldOn)), corrected \(day(correction.on))")
                                .font(.system(size: 13))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        Spacer(minLength: Spacing.s2)
                        Text(signedMoney(correction.cents))
                            .font(.system(size: 16))
                            .monospacedDigit()
                            .foregroundStyle(Theme.Color.appText)
                    }
                    .padding(.horizontal, Spacing.s4)
                    .padding(.vertical, 14)
                    .accessibilityElement(children: .combine)
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("statement.feeCorrections")
    }

    private func day(_ date: String) -> String {
        BusinessMoneyFormat.shortDay(date) ?? date
    }
}

/// The month's payouts and what is still on its way.
@MainActor
struct StatementPayoutsSection: View {
    let payouts: [BusinessStatementDTO.Payout]
    let waitingCents: Int

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            statementOverline("Payouts")
            statementCard {
                ForEach(Array(payouts.enumerated()), id: \.offset) { _, payout in
                    row(
                        BusinessMoneyFormat.shortDay(payout.sentOn) ?? payout.sentOn,
                        sub: payout.to == "owner_wallet" ? "To the owner's wallet" : nil,
                        value: money(payout.cents)
                    )
                    Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.horizontal, Spacing.s4)
                }
                row("On its way", sub: nil, value: money(waitingCents))
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("statement.payouts")
    }

    private func row(_ title: String, sub: String?, value: String) -> some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.system(size: 16))
                    .foregroundStyle(Theme.Color.appText)
                if let sub {
                    Text(sub)
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            Spacer(minLength: Spacing.s2)
            Text(value)
                .font(.system(size: 16))
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appText)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, 14)
        .accessibilityElement(children: .combine)
    }
}

/// "Mail campaigns": what the business paid Pantopus to send mail, apart from its sales, and what is left after it.
@MainActor
struct StatementMailSection: View {
    let spend: BusinessStatementDTO.MailSpend
    let netAfterCents: Int?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            statementOverline("Mail campaigns")
            Text("What you paid Pantopus to send mail. Not part of the totals above.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            statementCard {
                ForEach(Array(spend.campaigns.enumerated()), id: \.element.id) { index, campaign in
                    if index > 0 { divider }
                    row(campaign.name, sub: Self.details(campaign), cents: campaign.netCents)
                        .accessibilityIdentifier("statement.mail.\(campaign.id)")
                }
                if spend.campaigns.count > 1 {
                    divider
                    row("All campaigns", cents: spend.netCents)
                        .accessibilityIdentifier("statement.mail.all")
                }
                if let netAfterCents {
                    divider
                    row("Yours, less mail campaigns", cents: netAfterCents, bold: true)
                        .accessibilityIdentifier("statement.mail.net")
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("statement.mail")
    }

    private var divider: some View {
        Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.horizontal, Spacing.s4)
    }

    private func row(_ title: String, sub: String = "", cents: Int, bold: Bool = false) -> some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.system(size: 16, weight: bold ? .bold : .regular))
                    .foregroundStyle(Theme.Color.appText)
                if !sub.isEmpty {
                    Text(sub)
                        .font(.system(size: 13))
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: Spacing.s2)
            Text(cents < 0 ? "− \(money(-cents))" : money(cents))
                .font(.system(size: 16, weight: bold ? .bold : .regular))
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appText)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, 14)
        .accessibilityElement(children: .combine)
    }

    /// "$50.00 paid · $12.40 unspent, sent back · 31 reads used $37.60": what moved in the month.
    private static func details(_ campaign: BusinessStatementDTO.MailSpend.Campaign) -> String {
        var parts: [String] = []
        if campaign.paidCents != 0 { parts.append("\(money(campaign.paidCents)) paid") }
        if campaign.refundedCents != 0 { parts.append("\(money(campaign.refundedCents)) unspent, sent back") }
        if campaign.disputedCents > 0 { parts.append("\(money(campaign.disputedCents)) taken back by your bank") }
        if campaign.disputedCents < 0 { parts.append("\(money(-campaign.disputedCents)) of a dispute returned") }
        if campaign.reads > 0 {
            parts.append("\(campaign.reads) \(campaign.reads == 1 ? "read" : "reads") used \(money(campaign.usedCents))")
        }
        return parts.joined(separator: " · ")
    }
}
