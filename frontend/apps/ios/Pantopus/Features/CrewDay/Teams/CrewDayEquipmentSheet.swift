//
//  CrewDayEquipmentSheet.swift
//  Pantopus
//
//  One vehicle or piece of equipment, and when it is out of use. A team that has it can't work a day it is out.
//

import SwiftUI

struct CrewDayEquipmentSheet: View {
    private struct Off: Identifiable, Equatable {
        let id = UUID()
        var from: Date?
        var to: Date?
        var isOpenEnded = false
    }

    private struct Draft: Equatable {
        var name = ""
        var kind = "vehicle"
        var out: [Off] = []
    }

    let equipment: CrewDayTeamsDTO.Equipment?
    let model: CrewDayTeamsModel
    @State private var draft: Draft
    @State private var pressed = false
    @State private var asksDelete = false
    /// Made here for a new one, so a second tap makes no second one.
    private let id: String
    private let initial: Draft

    init(equipment: CrewDayTeamsDTO.Equipment?, model: CrewDayTeamsModel) {
        self.equipment = equipment
        self.model = model
        id = equipment?.id ?? UUID().uuidString.lowercased()
        var draft = Draft()
        if let equipment {
            draft.name = equipment.name
            draft.kind = equipment.kind
            draft.out = equipment.out.map {
                Off(from: CrewDayClock.date($0.from), to: CrewDayClock.date($0.to), isOpenEnded: $0.to == nil)
            }
        }
        initial = draft
        _draft = State(initialValue: draft)
    }

    private var missing: String? {
        if draft.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "Give it a name." }
        if draft.out.contains(where: { $0.from == nil || (!$0.isOpenEnded && $0.to == nil) }) {
            return "Pick the dates it is out, or remove them."
        }
        return nil
    }

    var body: some View {
        CrewDaySheet(
            title: equipment == nil ? "Add a vehicle or equipment" : "Edit",
            holdsWork: draft != initial,
            isBusy: model.busy != nil,
            detents: [.large],
            onClose: close
        ) {
            CrewDayTextBox(label: "Name", text: $draft.name, limit: 40, identifier: "crewDay.equipment.name")
            CrewDayPicker(
                label: "What it is",
                choices: [(value: "vehicle", words: "Vehicle"), (value: "equipment", words: "Equipment")],
                selection: $draft.kind,
                identifier: "crewDay.equipment.kind"
            )
            outOfUse
            if equipment != nil { deleting }
        } dock: {
            CrewDayProblemNote(text: model.problem ?? (pressed ? missing : nil))
            ForEach(model.inUse) { day in CrewDayQuietLine(icon: .calendar, text: "\(day.dateText), \(day.title)") }
            PrimaryButton(title: "Save", isLoading: model.busy == "equipment") { await save() }
                .accessibilityIdentifier("crewDay.equipment.save")
        }
        .environment(\.mainButtonKind, .business)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.equipment.sheet")
    }

    private func close() {
        model.sheet = nil
    }

    private var outOfUse: some View {
        CrewDayField(label: "Out of use", isGroup: true) {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                ForEach(draft.out) { off in
                    CrewDayBeside(alignment: .bottom) {
                        CrewDayDateBox(
                            label: "From",
                            date: $draft.out.row(off).from,
                            range: CrewDayClock.fromToday(-31)...CrewDayClock.fromToday(730),
                            identifier: "crewDay.equipment.outFrom"
                        )
                        if !off.isOpenEnded {
                            CrewDayDateBox(
                                label: "Until",
                                date: $draft.out.row(off).to,
                                range: CrewDayClock.fromToday(-31)...CrewDayClock.fromToday(730),
                                identifier: "crewDay.equipment.outTo"
                            )
                        }
                        CrewDayRemoveButton(label: "Remove these dates") { $draft.out.remove(off) }
                    }
                    CrewDayChoice(title: "Until further notice", isBox: true, isOn: off.isOpenEnded) {
                        $draft.out.row(off).wrappedValue.isOpenEnded.toggle()
                    }
                }
                CrewDayQuietButton(title: "Add time out of use", icon: .plus, fills: false) { draft.out.append(.init()) }
                    .accessibilityIdentifier("crewDay.equipment.addOut")
            }
        }
    }

    private func save() async {
        pressed = true
        guard missing == nil else { return }
        let body = CrewDayEquipmentBody(
            id: equipment == nil ? id : nil,
            name: draft.name.trimmingCharacters(in: .whitespacesAndNewlines),
            kind: draft.kind,
            out: draft.out.compactMap { off in
                guard let from = off.from else { return nil }
                return .init(from: CrewDayClock.day(from), to: off.isOpenEnded ? nil : off.to.map(CrewDayClock.day(_:)))
            }
        )
        let endpoint = CrewDayTeamEndpoints.save(equipment: body, id: equipment?.id, businessId: model.businessId)
        await model.write("equipment", endpoint, done: "Saved.")
    }

    @ViewBuilder private var deleting: some View {
        if asksDelete {
            CrewDayWords(text: "Delete it? It comes off every team that has it.")
            DestructiveButton(title: "Delete", isLoading: model.busy == "delete") {
                await model.write("delete", CrewDayTeamEndpoints.delete(equipment: id, businessId: model.businessId), done: "Deleted.")
            }
            .accessibilityIdentifier("crewDay.equipment.deleteYes")
        } else {
            CrewDayQuietButton(title: "Delete this", icon: .trash2) { asksDelete = true }
                .accessibilityIdentifier("crewDay.equipment.delete")
        }
    }
}
