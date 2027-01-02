//
//  HoldPermissionCard.swift
//  Pantopus
//
//  What a buyer lets Pantopus agree to by itself, on the page of their search (`docs/product/deal-agent/09-commitment-contract.md`,
//  section 10.1): what stands, with the way to take it back right under it, or that nothing is allowed yet.
//

import SwiftUI

/// "Handle everything" was chosen on a sheet: the page of the search, or of a poster's instructions, asks for the permission, once.
/// Nothing is allowed by it.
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
    /// It books a helper for a task.
    var isTask = false
    /// What is said once it was taken back.
    var takenBack: String?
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
            // After the way back, which is about all of it.
            if let hours = permission.hours { standing(hours) }
        }
    }

    /// When it may be held, and the way to other hours. No way while the bank is being asked.
    private func standing(_ hours: HoldHoursStanding) -> some View {
        DealCard(
            title: "Hours",
            line: hours.text.dotsStay,
            leads: hours.change?.label,
            opens: hours.change != nil,
            identifier: "deal.permission.hours",
            action: hours.change == nil ? nil : onHours
        )
    }

    static let taskTakenBack = "Taken back. I reserve one helper, and you pay to book."

    private func run() async {
        isBusy = true
        defer { isBusy = false }
        switch await HoldTakenBack.run(dealId: dealId) {
        case .success: onSaid(takenBack ?? (isTask ? Self.taskTakenBack : "Taken back. I ask you before I agree to anything."), .success)
        case let .failure(said): onSaid(said.words, .error)
        }
    }
}

/// "Take this back?", asked where somebody goes back to being asked first.
struct AsksToTakeBack: ViewModifier {
    let dealId: String
    @Binding var asked: Bool
    let confirm: HoldPermission.TakeBack.Question?
    let onDone: () -> Void
    let onFailed: (String) -> Void

    func body(content: Content) -> some View {
        content.alert(confirm?.title ?? "", isPresented: $asked, presenting: confirm) { confirm in
            Button(confirm.yes, role: .destructive) {
                Task {
                    switch await HoldTakenBack.run(dealId: dealId) {
                    case .success: onDone()
                    case let .failure(said): onFailed(said.words)
                    }
                }
            }
            Button(confirm.no, role: .cancel) {}
        } message: { Text($0.body) }
    }
}
