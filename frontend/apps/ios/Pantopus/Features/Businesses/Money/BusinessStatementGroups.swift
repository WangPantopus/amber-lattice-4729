//
//  BusinessStatementGroups.swift
//  Pantopus
//
//  What stands beside the statement's totals, as on the web (StatementGroups.tsx, ClosedMonthCard.tsx): the sales the
//  business recorded itself, the month by location, and the comparison of a month that is over, which is read only when
//  it is asked for. Every amount is the server's cents, formatted; nothing is added up here.
//

import SwiftUI

private func money(_ cents: Int) -> String {
    BusinessMoneyFormat.money(cents)
}

private func counted(_ count: Int, _ one: String, _ many: String) -> String {
    "\(count) \(count == 1 ? one : many)"
}

/// A name with an amount, and a smaller line under the name.
@MainActor
private struct StatementAmountRow: View {
    let title: String
    var sub: String?
    let value: String
    var bold = false

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .scaledFont(16, weight: bold ? .bold : .regular)
                    .foregroundStyle(Theme.Color.appText)
                if let sub {
                    Text(sub)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s0)
            Text(value)
                .scaledFont(16, weight: bold ? .bold : .regular)
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appText)
                .wholePrice()
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .accessibilityElement(children: .combine)
    }
}

@MainActor
private func divider() -> some View {
    Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.horizontal, Spacing.s4)
}

@MainActor
private func note(_ text: String, size: CGFloat = 13) -> some View {
    Text(text)
        .scaledFont(size)
        .foregroundStyle(Theme.Color.appTextSecondary)
        .fixedSize(horizontal: false, vertical: true)
}

// MARK: - Recorded by you

/// Sales paid to the business directly and recorded by it: a group of its own, in none of the statement's totals.
@MainActor
struct StatementRecordedSection: View {
    let recorded: BusinessStatementDTO.RecordedByYou
    @State private var showsAll = false

    private static let first = 10

    private var summary: String {
        let sales = counted(recorded.sales, "sale", "sales")
        return recorded.taxCents > 0 ? "\(sales), with \(money(recorded.taxCents)) of sales tax" : sales
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            statementOverline(recorded.label)
            note(
                "Orders customers paid for at your counter, in cash or another way. You already have this money. Pantopus took no "
                    + "fee on it. It is not in the other amounts on this page or in your payouts."
            )
            statementCard {
                VStack(alignment: .leading, spacing: 2) {
                    Text(money(recorded.paidCents))
                        .scaledFont(22, weight: .bold)
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appText)
                    note(summary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(Spacing.s4)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("statement.recorded.total")
                ForEach(showsAll ? recorded.list : Array(recorded.list.prefix(Self.first))) { order in
                    divider()
                    StatementAmountRow(
                        title: "\(order.what) \u{00B7} \(order.customer)",
                        sub: [BusinessMoneyFormat.shortDay(order.on), order.location].compactMap { $0 }.joined(separator: " \u{00B7} "),
                        value: money(order.paidCents)
                    )
                    .accessibilityIdentifier("statement.recorded.\(order.id)")
                }
            }
            if recorded.list.count > Self.first {
                GhostButton(title: showsAll ? "Show fewer" : "Show all \(recorded.list.count)") { showsAll.toggle() }
                    .accessibilityIdentifier("statement.recorded.all")
            }
            note(
                "If you gave money back at the counter, Pantopus does not know about it. If a customer paid with your counter QR "
                    + "code and did not write the order number, the order can be here too.",
                size: 12
            )
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("statement.recorded")
    }
}

// MARK: - By location

/// The month by the location each sale's own record names. Every line adds up to the statement's total.
@MainActor
struct StatementLocationsSection: View {
    let rows: [BusinessStatementDTO.Location]

    private struct Line: Identifiable {
        let id: String
        let label: String
        let value: String
        var bold = false
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            statementOverline("By location")
            note("Together, the locations add up to the amounts on this page.")
            FittingColumns(minimum: 280, spacing: Spacing.s3) {
                ForEach(rows) { row in location(row) }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("statement.locations")
    }

    private func location(_ row: BusinessStatementDTO.Location) -> some View {
        statementCard {
            VStack(alignment: .leading, spacing: 2) {
                Text(row.name + (row.closed ? " (closed)" : ""))
                    .scaledFont(17, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                if row.locationId == nil { note("These sales do not say where they were made.") }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s4)
            .padding(.bottom, Spacing.s1)
            ForEach(Array(Self.lines(of: row).enumerated()), id: \.element.id) { index, line in
                if index > 0 { divider() }
                StatementAmountRow(title: line.label, value: line.value, bold: line.bold)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("statement.location.\(row.id)")
    }

    private static func lines(of row: BusinessStatementDTO.Location) -> [Line] {
        var lines: [Line] = []
        if row.sales > 0 || (row.feeCorrectedCents ?? 0) != 0 {
            lines = [
                Line(id: "sales", label: "Sales", value: "\(row.sales)"),
                Line(id: "paid", label: "Paid by customers", value: money(row.paidCents))
            ]
            if row.refundedCents > 0 { lines.append(Line(id: "refunded", label: "Refunded", value: "− \(money(row.refundedCents))")) }
            lines += [
                Line(id: "kept", label: "Pantopus kept", value: "− \(money(row.pantopusFeeCents))"),
                Line(id: "cardFees", label: "Card fees", value: "− \(money(row.cardFeeCents))")
            ]
            if let held = row.taxHeldCents, held > 0 {
                lines.append(Line(id: "taxHeld", label: "Sales tax Pantopus sends in", value: "− \(money(held))"))
            }
            if let corrected = row.feeCorrectedCents, corrected != 0 {
                lines.append(Line(id: "feeCorrected", label: "Fees corrected", value: signedMoney(corrected)))
            }
            lines += [
                Line(id: "yours", label: "Yours", value: money(row.yoursCents), bold: true),
                Line(id: "paidOut", label: "Paid out", value: money(row.paidOutCents)),
                Line(id: "waiting", label: "On its way", value: money(row.waitingCents))
            ]
            if row.disputedHeldCents > 0 {
                lines.append(Line(id: "disputed", label: "Held in disputes", value: money(row.disputedHeldCents)))
            }
        }
        if row.recordedSales > 0 {
            lines.append(
                Line(id: "recorded", label: "Recorded by you, not paid through Pantopus", value: money(row.recordedCents))
            )
        }
        return lines
    }
}

// MARK: - A month that is over

/// A month that is over, by product and location. Asked for with a button, never on its own: the first answer is the
/// only one the month can have, and the server shows nothing once something in the month has changed.
@MainActor
struct StatementClosedMonthSection: View {
    let state: BusinessClosedMonthState
    let onShow: @MainActor () async -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            statementOverline("Compare what you sold")
            note(
                "This month is over. See it by product and location. If a payment or a booking of this month changes after you look, "
                    + "we can’t show it again."
            )
            switch state {
            case .notAsked:
                GhostButton(title: "Show the comparison") { await onShow() }
                    .accessibilityIdentifier("statement.closedMonth.show")
            case .loading:
                Shimmer(height: 180, cornerRadius: Radii.lg)
                    .accessibilityElement()
                    .accessibilityLabel("Loading the comparison…")
                    .accessibilityIdentifier("statement.closedMonth.loading")
            case let .error(message):
                Text(message)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("statement.closedMonth.error")
                GhostButton(title: "Try again") { await onShow() }
                    .accessibilityIdentifier("statement.closedMonth.retry")
            case let .loaded(answer):
                if let report = answer.report {
                    comparison(report)
                } else {
                    Text(Self.unavailable(answer))
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("statement.closedMonth.none")
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("statement.closedMonth")
        // The button that was pressed is gone: VoiceOver says what came in its place.
        .onChange(of: state) { _, now in
            guard let words = Self.spoken(now) else { return }
            AccessibilityNotification.Announcement(words).post()
        }
    }

    private static func unavailable(_ answer: BusinessClosedMonthDTO) -> String {
        "We can’t show a comparison for this month. To protect your customers, every group needs at least "
            + "\(answer.minDistinctCustomers) different customers with an account, and nothing in the month may have changed since "
            + "the first look."
    }

    private static func spoken(_ state: BusinessClosedMonthState) -> String? {
        switch state {
        case .notAsked: nil
        case .loading: "Loading the comparison…"
        case let .error(message): message
        case let .loaded(answer):
            answer.report.map { "All payments through Pantopus, \(money($0.afterRefundsAndFeesCents))" } ?? unavailable(answer)
        }
    }

    @ViewBuilder
    private func comparison(_ report: BusinessClosedMonthDTO.Report) -> some View {
        statementCard {
            StatementAmountRow(
                title: "All payments through Pantopus",
                sub: "\(Self.payments(report.payments)) \u{00B7} after refunds and fees",
                value: money(report.afterRefundsAndFeesCents),
                bold: true
            )
            ForEach(Array(report.byLocation.enumerated()), id: \.offset) { _, place in
                divider()
                StatementAmountRow(title: place.name, value: money(place.afterRefundsAndFeesCents), bold: true)
                    .accessibilityAddTraits(.isHeader)
                ForEach(place.byProduct, id: \.label) { product in
                    StatementAmountRow(
                        title: product.label,
                        sub: Self.payments(product.payments),
                        value: money(product.afterRefundsAndFeesCents)
                    )
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("statement.closedMonth.report")
        note(Self.visits(report))
        note("\(report.confirmedRequests) confirmed \(report.confirmedRequests == 1 ? "job" : "jobs") from customer requests.")
        note(
            "One visit can have two payments, such as a deposit and a final bill. Money paid at your counter is not here.",
            size: 12
        )
    }

    private static func payments(_ count: Int) -> String {
        counted(count, "payment", "payments")
    }

    /// "12 booked visits: 10 completed, 2 canceled."
    private static func visits(_ report: BusinessClosedMonthDTO.Report) -> String {
        let all = "\(report.visits) booked \(report.visits == 1 ? "visit" : "visits")"
        let parts = report.visitsByStatus.map { "\($0.visits) \($0.label.lowercased())" }
        return parts.isEmpty ? "\(all)." : "\(all): \(parts.joined(separator: ", "))."
    }
}
