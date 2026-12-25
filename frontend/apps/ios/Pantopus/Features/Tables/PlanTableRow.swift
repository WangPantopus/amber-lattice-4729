//
//  PlanTableRow.swift
//  Pantopus
//
//  One quiet row on the host's own plan (contract 15, section 6.7): "Ask Alder Cup for a table", or how the table stands. The
//  whole row opens the sheet or the table's page. Nobody else is sent it.
//

import SwiftUI

struct PlanTableRow: View {
    let row: PlanTableRowDTO
    /// Opens the sheet, which belongs to the plan's screen: this row comes and goes with every read of the plan.
    let onAsk: (PlanTableRowDTO.Ask) -> Void
    @Environment(PagesOver.self) private var pages: PagesOver?
    @Environment(RootTabModel.self) private var tabs: RootTabModel?

    var body: some View {
        Button(action: open) {
            HStack(spacing: Spacing.s3) {
                Icon(.store, size: 18, strokeWidth: 2.1, color: Theme.Color.business)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.title)
                        .planFont(.smallStrong)
                        .foregroundStyle(Theme.Color.appText)
                    if let line = row.line, !line.isEmpty {
                        Text(line)
                            .planFont(.footnote)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                Icon(.chevronRight, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                    .accessibilityHidden(true)
            }
            .padding(.vertical, Spacing.s2)
            .frame(minHeight: 48)
            .contentShape(Rectangle())
            .pointerTextRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("plan.tableRow.\(row.state)")
    }

    private func open() {
        if let ask = row.ask {
            onAsk(ask)
        } else if let link = row.link {
            PagesOver.open(link, over: pages, tabs: tabs)
        }
    }
}

/// The sheet the row opens, with the plan's café, time and people filled in.
struct AsksTableForPlan: ViewModifier {
    @Binding var ask: PlanTableRowDTO.Ask?
    /// The plan is read again once a table was asked for.
    let onAsked: () async -> Void
    @State private var asked: TableRequestDTO?
    @Environment(PagesOver.self) private var pages: PagesOver?

    func body(content: Content) -> some View {
        content.sheet(item: $ask, onDismiss: { openAsked() }, content: { sheet($0) })
    }

    private func sheet(_ ask: PlanTableRowDTO.Ask) -> some View {
        let place = TablePlacesResponse.Place(id: ask.locationId, name: ask.businessName, timeZone: ask.timeZone)
        let given = StorefrontTime.date(ask.at).map {
            WantedTable.Wanted(at: $0, people: ask.people, planId: ask.planId, until: .distantFuture)
        }
        let target = TableAskTarget(businessId: ask.businessId, businessName: ask.businessName, places: [place])
        return AskForTableSheet(target: target, given: given) { asked = $0 }
    }

    /// The request's own page, once the sheet has gone.
    private func openAsked() {
        guard let asked else { return }
        self.asked = nil
        Task { await onAsked() }
        PagesOver.openTable(asked, over: pages)
    }
}
