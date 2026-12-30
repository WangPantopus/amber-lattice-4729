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
    @State private var editsProfile = false

    /// The one reason a person can do something about here.
    private var needsAge: String? {
        record?.whyKey == "age" ? record?.why : nil
    }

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
            } else if let needsAge {
                CrewDayPanel(title: "Save to my home?", identifier: "crewDay.homeSave.age") {
                    CrewDayWords(text: needsAge)
                    CrewDayWords(text: "In the form it stands under “Only you see this.”", isQuiet: true)
                    CrewDayIconButton(title: "Add my date of birth", icon: .user) { editsProfile = true }
                        .accessibilityIdentifier("crewDay.homeSave.addAge")
                }
            }
        }
        .padding(.bottom, record?.saved == true || record?.canSave == true || needsAge != nil ? Spacing.s4 : Spacing.s0)
        .task(id: visitId) { await read() }
        .sheet(isPresented: $editsProfile, onDismiss: { Task { await read() } }, content: {
            EditProfileView().presentationSizingPageOnIPad()
        })
        .sheet(isPresented: $isOpen) {
            if record != nil { CrewDayHomeSaveSheet(visitId: visitId, record: $record) { isOpen = false } }
        }
    }

    private func read() async {
        guard let now: CrewDayHomeSaveDTO = try? await APIClient.shared.request(CrewDayEndpoints.homeSave(visit: visitId)) else { return }
        record = now
    }
}

private struct CrewDayHomeSaveSheet: View {
    let visitId: String
    @Binding var record: CrewDayHomeSaveDTO?
    let onClose: @MainActor () -> Void
    @State private var showsPrice = false
    @State private var isSaving = false
    @State private var problem: String?

    var body: some View {
        CrewDaySheet(title: "Save to my home", isBusy: isSaving, detents: [.large], onClose: onClose) {
            CrewDayPanel(title: "What is saved") { CrewDayRows(rows: rows) }
            if let price = record?.priceCents {
                CrewDayChoice(
                    title: "Also save the price, \(CrewDayMoney.text(price))",
                    detail: "Left out unless you tick this.",
                    isBox: true,
                    isOn: showsPrice
                ) { showsPrice.toggle() }
                    .accessibilityIdentifier("crewDay.homeSave.price")
            }
            CrewDayPanel(title: "Who can read it", identifier: "crewDay.homeSave.readers") {
                CrewDayWords(text: record?.readersText ?? "")
                CrewDayQuietLine(icon: .lock, text: "Never your photos, notes or a report.")
            }
        } dock: {
            CrewDayProblemNote(text: problem)
            PrimaryButton(title: "Save to my home", isLoading: isSaving) { await save() }
                .accessibilityIdentifier("crewDay.homeSave.save")
        }
    }

    private var rows: [CrewDayRows.Row] {
        guard let entry = record?.entry else { return [] }
        return [("Work", entry.title), ("Date", entry.dateText), ("What was agreed", entry.scope), ("Crew", entry.crew ?? "")]
            .filter { !$0.1.isEmpty }
            .map { .init(label: $0.0, value: $0.1) }
    }

    private func save() async {
        isSaving = true
        problem = nil
        defer { isSaving = false }
        do {
            record = try await APIClient.shared.request(
                CrewDayEndpoints.saveToHome(visit: visitId, showsPrice: showsPrice, shown: record?.shown)
            )
            onClose()
        } catch {
            problem = CrewDayErrors.message(error)
            if ["CHANGED", "OPEN_AGAIN", "NOT_ALLOWED"].contains(CrewDayErrors.code(error) ?? "") { await lookAgain() }
        }
    }

    /// Somebody else can read it now, or the price isn't the same: both stand here anew, and the price is ticked anew. A person
    /// who may not save it any more reads why on the page.
    private func lookAgain() async {
        guard let now: CrewDayHomeSaveDTO = try? await APIClient.shared.request(CrewDayEndpoints.homeSave(visit: visitId)) else { return }
        (record, showsPrice) = (now, false)
        if !now.canSave { onClose() }
    }
}
