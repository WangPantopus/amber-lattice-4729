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
    /// Why it was refused, once the sheet with the names has closed over it.
    @State private var refusal: String?
    @Environment(\.scenePhase) private var scenePhase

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
            } else if let refusal {
                CrewDayPanel(identifier: "crewDay.homeSave.refused") { CrewDayProblemNote(text: refusal) }
            }
        }
        .padding(.bottom, showsSomething ? Spacing.s4 : Spacing.s0)
        .task(id: visitId) { await read() }
        // Who may read the home's record can change while the app is away. The open sheet asks for itself.
        .onChange(of: scenePhase) { _, now in if now == .active, !isOpen { Task { await read() } } }
        .sheet(isPresented: $editsProfile, onDismiss: { Task { await read() } }, content: {
            EditProfileView().presentationSizingPageOnIPad()
        })
        .sheet(isPresented: $isOpen) {
            if record != nil {
                CrewDayHomeSaveSheet(visitId: visitId, record: $record, refusal: $refusal) { isOpen = false }
            }
        }
    }

    private var showsSomething: Bool {
        record?.saved == true || record?.canSave == true || needsAge != nil || refusal != nil
    }

    private func read() async {
        do {
            let now: CrewDayHomeSaveDTO = try await APIClient.shared.request(CrewDayEndpoints.homeSave(visit: visitId))
            // The sheet opened meanwhile, and what it shows is its own.
            guard !isOpen else {
                if !now.canSave, !now.saved { closed(now.why) }
                return
            }
            record = now
            if now.canSave || now.saved { refusal = nil }
        } catch {
            guard CrewDayErrors.deniesAccess(error) else { return }
            if isOpen { closed(CrewDayErrors.message(error)) } else { record = nil }
        }
    }

    /// Refused just after the sheet opened: the names of the home's people go at once, and the page says why.
    private func closed(_ why: String?) {
        (record, refusal) = (nil, why)
        isOpen = false
    }
}

private struct CrewDayHomeSaveSheet: View {
    let visitId: String
    @Binding var record: CrewDayHomeSaveDTO?
    @Binding var refusal: String?
    let onClose: @MainActor () -> Void
    @State private var showsPrice = false
    @State private var isSaving = false
    @State private var problem: String?
    @Environment(\.scenePhase) private var scenePhase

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
        .onChange(of: scenePhase) { _, now in if now == .active, !isSaving { Task { await lookAgain() } } }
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
            // A refusal comes without its code: the names of the home's people go with it, whatever can be read after.
            if CrewDayErrors.deniesAccess(error) { return refused(CrewDayErrors.message(error)) }
            problem = CrewDayErrors.message(error)
            // It may be saved already, with only the answer lost: then the sheet closes.
            let isOld = ["CHANGED", "OPEN_AGAIN"].contains(CrewDayErrors.code(error) ?? "")
            if isOld || CrewDayErrors.leavesOpen(error) { await lookAgain() }
        }
    }

    /// Nothing of the home stays here, and the page says why.
    private func refused(_ why: String?) {
        (record, refusal) = (nil, why)
        onClose()
    }

    /// Somebody else can read it now, or the price isn't the same: both stand here anew, and the price is ticked anew. A person
    /// who may not save it any more reads why on the page.
    private func lookAgain() async {
        let before = record?.shown
        do {
            let now: CrewDayHomeSaveDTO = try await APIClient.shared.request(CrewDayEndpoints.homeSave(visit: visitId))
            // Saved, or closed over a refusal, meanwhile: that is newer than this answer.
            guard record?.shown == before, record?.canSave == true else { return }
            if !now.canSave, !now.saved { return refused(now.why) }
            if now.shown != before {
                showsPrice = false
                if problem == nil { problem = "Who can read this, or the price, isn't what you saw. Look again before you save." }
            }
            record = now
            if now.saved { onClose() }
        } catch {
            if CrewDayErrors.deniesAccess(error) { refused(CrewDayErrors.message(error)) }
        }
    }
}
