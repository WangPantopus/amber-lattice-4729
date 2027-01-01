//
//  TeamMembersTable.swift
//  Pantopus
//
//  Team performance on a big screen: one row per member, with their share of the bookings under the name, and their
//  numbers in columns to compare down the team. The names of the two columns the page can sort by sort it, as the
//  bar's chip does.
//

import SwiftUI

/// The team's balance over the table: what it says in the names' column, the bar over the numbers'.
struct TeamBalanceRow: View {
    let model: TeamPerformanceViewModel
    let columns: SchedulingTableColumns

    var body: some View {
        InsightsCard(padding: 0) {
            SchedulingTableRow(columns: columns) {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    HStack(spacing: 6) {
                        InsightsOverline(text: "Round-robin balance")
                        Icon(.gauge, size: 14, color: model.accent)
                    }
                    Text(model.balanceLabel)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(2)
                        .accessibilityLabel("Round-robin balance: \(model.balanceLabel)")
                }
            } values: {
                TeamBalanceBar(rows: model.hostRows, accent: model.accent)
            }
            .padding(.vertical, 14)
        }
    }
}

struct TeamMembersTable: View {
    let model: TeamPerformanceViewModel
    let columns: SchedulingTableColumns

    var body: some View {
        let rows = model.hostRows
        InsightsCard(padding: 0) {
            VStack(spacing: Spacing.s0) {
                header
                ForEach(rows) { row in
                    line
                    memberRow(row)
                }
                if rows.count > 1 {
                    Rectangle().fill(Theme.Color.appBorderStrong).frame(height: 1)
                    totals(rows)
                }
            }
        }
    }

    private var header: some View {
        SchedulingTableRow(columns: columns) {
            InsightsOverline(text: "Members")
        } values: {
            sortableName("Bookings", sort: .bookings)
            columnName("Completed")
            columnName("Cancelled")
            sortableName("No-show", sort: .noShow)
        }
        .background(Theme.Color.appSurfaceSunken)
    }

    private func columnName(_ name: String, sorted: Bool = false) -> some View {
        HStack(spacing: 3) {
            if sorted { Icon(.arrowDown, size: 10, strokeWidth: 2.6, color: Theme.Color.appText) }
            Text(name)
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(sorted ? Theme.Color.appText : Theme.Color.appTextSecondary)
                .lineLimit(1)
                .minimumScaleFactor(0.85)
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .trailing)
        // Each row says what its numbers are.
        .accessibilityHidden(true)
    }

    private func sortableName(_ name: String, sort: HostSort) -> some View {
        let sorted = model.sort == sort
        return Button {
            if !sorted { model.toggleSort() }
        } label: {
            columnName(name, sorted: sorted).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerRowHover(cornerRadius: Radii.sm)
        .accessibilityLabel("Sort by \(sort.title)")
        .accessibilityAddTraits(sorted ? .isSelected : [])
        .accessibilityIdentifier("scheduling.insights.sort.\(sort.rawValue)")
    }

    private func memberRow(_ row: HostRow) -> some View {
        let share = Int((row.share * 100).rounded())
        return SchedulingTableRow(columns: columns) {
            HStack(spacing: 11) {
                TeamMemberInitials(row: row, accent: model.accent)
                VStack(alignment: .leading, spacing: 5) {
                    Text(row.name)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                    HStack(spacing: Spacing.s2) {
                        ProportionBar(value: row.share, accent: model.accent)
                        Text("\(share)% of bookings")
                            .font(.system(size: 11))
                            .monospacedDigit()
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize()
                            // As wide as "100% of bookings", so the bars end at one line from row to row.
                            .frame(minWidth: 96, alignment: .trailing)
                    }
                }
            }
        } values: {
            number("\(row.bookings)", isStrong: true)
            number("\(row.completed)")
            number("\(row.cancelled)")
            number(InsightsFormat.percent(row.noShowRate))
        }
        .padding(.vertical, Spacing.s3)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(
            "\(row.name), \(bookingsInWords(row.bookings)), \(row.completed) completed, \(row.cancelled) cancelled, "
                + "\(InsightsFormat.percent(row.noShowRate)) no-show, \(share) percent of bookings"
        )
    }

    private func totals(_ rows: [HostRow]) -> some View {
        let bookings = rows.map(\.bookings).reduce(0, +)
        let completed = rows.map(\.completed).reduce(0, +)
        let cancelled = rows.map(\.cancelled).reduce(0, +)
        let noShows = rows.map(\.noShow).reduce(0, +)
        let rate = InsightsFormat.percent(bookings > 0 ? Double(noShows) / Double(bookings) * 100 : 0)
        return SchedulingTableRow(columns: columns) {
            Text("Total")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
        } values: {
            number("\(bookings)", isStrong: true)
            number("\(completed)")
            number("\(cancelled)")
            number(rate)
        }
        .padding(.vertical, Spacing.s3)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(
            "Total, \(bookingsInWords(bookings)), \(completed) completed, \(cancelled) cancelled, \(rate) no-show"
        )
    }

    private func bookingsInWords(_ count: Int) -> String {
        "\(count) booking\(count == 1 ? "" : "s")"
    }

    private func number(_ value: String, isStrong: Bool = false) -> some View {
        Text(value)
            .font(.system(size: 14, weight: isStrong ? .semibold : .regular))
            .monospacedDigit()
            .foregroundStyle(isStrong ? Theme.Color.appText : Theme.Color.appTextStrong)
            .lineLimit(1)
            .frame(maxWidth: .infinity, alignment: .trailing)
    }

    private var line: some View {
        Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
    }
}
