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
    /// The plan is read again once a table was asked for.
    let onAsked: () async -> Void
    @State private var isAsking = false
    @State private var asked: String?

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
        .sheet(isPresented: $isAsking, onDismiss: { openAsked() }, content: {
            if let ask = row.ask { sheet(ask) }
        })
    }

    private func sheet(_ ask: PlanTableRowDTO.Ask) -> some View {
        let place = TablePlacesResponse.Place(id: ask.locationId, name: ask.businessName, timeZone: ask.timeZone)
        let given = StorefrontTime.date(ask.at).map {
            WantedTable.Wanted(at: $0, people: ask.people, planId: ask.planId, until: .distantFuture)
        }
        let target = TableAskTarget(businessId: ask.businessId, businessName: ask.businessName, places: [place])
        return AskForTableSheet(target: target, given: given) { asked = $0.id }
    }

    private func open() {
        if row.ask != nil {
            isAsking = true
        } else if let link = row.link {
            DeepLinkRouter.shared.handle(path: link)
        }
    }

    /// The request's own page, once the sheet has gone.
    private func openAsked() {
        guard let asked else { return }
        self.asked = nil
        Task { await onAsked() }
        DeepLinkRouter.shared.handle(path: "/tables/\(asked)")
    }
}
