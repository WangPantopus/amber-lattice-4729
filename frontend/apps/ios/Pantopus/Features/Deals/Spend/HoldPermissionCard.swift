//
//  HoldPermissionCard.swift
//  Pantopus
//
//  What a buyer lets Pantopus agree to by itself, on the page of their search (`docs/product/deal-agent/09-commitment-contract.md`,
//  section 10.1): what stands, with the way to take it back right under it, or that nothing is allowed yet.
//

import SwiftUI

/// "Handle everything" was chosen on a sheet: the search's own page asks for the permission, once. Nothing is allowed by it.
@MainActor
enum HoldAsk {
    private static var next: String?

    static func after(_ dealId: String) {
        next = dealId
    }

    static func take(_ dealId: String) -> Bool {
        guard next == dealId else { return false }
        next = nil
        return true
    }
}

struct HoldPermissionCard: View {
    let dealId: String
    let permission: HoldPermission
    /// Nil on its own page.
    var onOpen: (() -> Void)?
    /// "Change hours".
    let onHours: () -> Void
    /// Taken back, or why it couldn't be. The page is read again either way.
    let onSaid: (String, ToastKind) -> Void
    @State private var asks = false
    @State private var isBusy = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            DealCard(
                title: permission.title,
                line: permission.line,
                tone: permission.takeBack == nil ? .plain : .info,
                opens: onOpen != nil,
                identifier: "deal.permission",
                action: onOpen
            )
            if let hours = permission.hours { standing(hours) }
            if let takeBack = permission.takeBack {
                DealQuietButton(
                    act: DealAct(title: takeBack.label, isBusy: isBusy, identifier: "deal.permission.takeBack") { asks = true },
                    rests: isBusy || !NetworkMonitor.shared.isOnline
                )
                .alert(takeBack.confirm.title, isPresented: $asks) {
                    Button(takeBack.confirm.yes, role: .destructive) { Task { await run() } }
                    Button(takeBack.confirm.no, role: .cancel) {}
                } message: { Text(takeBack.confirm.body) }
            }
        }
    }

    /// When it may be held, and the way to other hours.
    private func standing(_ hours: HoldHoursStanding) -> some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            if let change = hours.change {
                DealRow(
                    label: "Hours",
                    value: hours.text,
                    note: change.label,
                    opens: true,
                    identifier: "deal.permission.hours",
                    action: onHours
                )
            } else {
                DealRow(label: "Hours", value: hours.text, identifier: "deal.permission.hours")
            }
        }
        .padding(.top, Spacing.s1)
    }

    private func run() async {
        isBusy = true
        defer { isBusy = false }
        switch await HoldTakenBack.run(dealId: dealId) {
        case .success: onSaid("Taken back. I ask you before I agree to anything.", .success)
        case let .failure(said): onSaid(said.words, .error)
        }
    }
}
