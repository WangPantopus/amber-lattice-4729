//
//  CrewDayHomeSave.swift
//  Pantopus
//
//  "Save to my home": one paid visit put into the home's shared record, only on a press, after reading who will see it. The
//  receipt stays private either way; the price is left out unless it is ticked. Nothing is saved by itself.
//

import SwiftUI

/// On a paid visit. A server that has no such record, or a person who may not write it, sees nothing here.
struct CrewDayHomeSave: View {
    let visitId: String
    @State private var record: CrewDayHomeSaveDTO?
    @State private var isOpen = false

    var body: some View {
        // Always there, so what it reads can arrive later; the page's gap under it only comes with something to show.
        VStack(spacing: Spacing.s0) {
            if let record, record.saved {
                CrewDayPanel(identifier: "crewDay.homeSave.saved") {
                    CrewDayQuietLine(icon: .checkCircle, text: "Saved in your home's record.")
                }
            } else if let record, record.canSave {
                CrewDayPanel(title: "Save to my home?", identifier: "crewDay.homeSave") {
                    CrewDayWords(text: "Keep what was done and when with your home. This receipt stays private to you.")
                    CrewDayIconButton(title: "See what is saved", icon: .home) { isOpen = true }
                        .accessibilityIdentifier("crewDay.homeSave.open")
                }
            }
        }
        .padding(.bottom, record?.saved == true || record?.canSave == true ? Spacing.s4 : Spacing.s0)
        .task(id: visitId) { record = try? await APIClient.shared.request(CrewDayEndpoints.homeSave(visit: visitId)) }
        .sheet(isPresented: $isOpen) {
            if let record { CrewDayHomeSaveSheet(visitId: visitId, record: $record, shown: record) { isOpen = false } }
        }
    }
}

private struct CrewDayHomeSaveSheet: View {
    let visitId: String
    @Binding var record: CrewDayHomeSaveDTO?
    let shown: CrewDayHomeSaveDTO
    let onClose: @MainActor () -> Void
    @State private var showsPrice = false
    @State private var isSaving = false
    @State private var problem: String?

    var body: some View {
        CrewDaySheet(title: "Save to my home", isBusy: isSaving, detents: [.large], onClose: onClose) {
            CrewDayPanel(title: "What is saved") { CrewDayRows(rows: rows) }
            if let price = shown.priceCents {
                CrewDayChoice(
                    title: "Also save the price, \(CrewDayMoney.text(price))",
                    detail: "Left out unless you tick this.",
                    isBox: true,
                    isOn: showsPrice
                ) { showsPrice.toggle() }
                    .accessibilityIdentifier("crewDay.homeSave.price")
            }
            CrewDayPanel(title: "Who can read it", identifier: "crewDay.homeSave.readers") {
                CrewDayWords(text: shown.readersText)
                CrewDayQuietLine(icon: .lock, text: "Never your photos, notes or a report.")
            }
        } dock: {
            CrewDayProblemNote(text: problem)
            PrimaryButton(title: "Save to my home", isLoading: isSaving) { await save() }
                .accessibilityIdentifier("crewDay.homeSave.save")
        }
    }

    private var rows: [CrewDayRows.Row] {
        guard let entry = shown.entry else { return [] }
        return [("Work", entry.title), ("Date", entry.dateText), ("What was agreed", entry.scope), ("Crew", entry.crew ?? "")]
            .filter { !$0.1.isEmpty }
            .map { .init(label: $0.0, value: $0.1) }
    }

    private func save() async {
        isSaving = true
        problem = nil
        defer { isSaving = false }
        do {
            record = try await APIClient.shared.request(CrewDayEndpoints.saveToHome(visit: visitId, showsPrice: showsPrice))
            onClose()
        } catch {
            problem = CrewDayErrors.message(error)
        }
    }
}
