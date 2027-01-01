//
//  CrewDayTeamSheet.swift
//  Pantopus
//
//  One team: who is on it, what it does, when and where it works, and the minutes between its streets.
//

import SwiftUI

struct CrewDayTeamSheet: View {
    let team: CrewDayTeamsDTO.Team?
    let page: CrewDayTeamsDTO
    let model: CrewDayTeamsModel
    @State private var draft: CrewDayTeamDraft
    @State private var pressed = false
    private let initial: CrewDayTeamDraft

    init(team: CrewDayTeamsDTO.Team?, page: CrewDayTeamsDTO, model: CrewDayTeamsModel) {
        self.team = team
        self.page = page
        self.model = model
        let draft = CrewDayTeamDraft(team: team)
        initial = draft
        _draft = State(initialValue: draft)
    }

    /// Everybody who can be on it, and those on it who have left, so they can be taken off.
    private var everybody: [CrewDayTeamsDTO.Person] {
        let left = team?.people.filter(\.left) ?? []
        return page.people + left.map { CrewDayTeamsDTO.Person(id: $0.id, name: "\($0.name) (no longer in the business)") }
    }

    var body: some View {
        CrewDaySheet(
            title: team == nil ? "Add a team" : "Edit team",
            holdsWork: draft != initial,
            isBusy: model.busy != nil,
            detents: [.large],
            onClose: close
        ) {
            CrewDayTextBox(label: "Name", text: $draft.name, limit: 40, identifier: "crewDay.team.name")
            peoplePicker
            CrewDayTeamWorkFields(draft: $draft, services: page.services)
            CrewDayTeamHoursFields(draft: $draft)
            CrewDayTeamAreaFields(draft: $draft)
            reachAndMinutes
            if !page.equipment.isEmpty { equipmentPicker }
            if team != nil { deleting }
        } dock: {
            CrewDayProblemNote(text: model.problem ?? (pressed ? draft.missing : nil))
            ForEach(model.inUse) { day in CrewDayQuietLine(icon: .calendar, text: "\(day.dateText), \(day.title)") }
            PrimaryButton(title: "Save", isLoading: model.busy == "team") { await save() }
                .accessibilityIdentifier("crewDay.team.save")
        }
        .environment(\.mainButtonKind, .business)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.team.sheet")
    }

    private func close() {
        model.sheet = nil
    }

    private func save() async {
        pressed = true
        guard draft.missing == nil else { return }
        let endpoint = CrewDayTeamEndpoints.save(team: draft.body(), id: draft.isNew ? nil : draft.id, businessId: model.businessId)
        await model.write("team", endpoint, done: "Saved.")
    }

    /// "Also on South team": ticking a person or a thing shares it between the teams; it doesn't move it.
    private func alsoOn(_ has: (CrewDayTeamsDTO.Team) -> Bool) -> String? {
        let names = page.teams.filter { $0.id != team?.id && has($0) }.map(\.name)
        return names.isEmpty ? nil : "Also on \(names.formatted(.list(type: .and)))"
    }

    private var peoplePicker: some View {
        CrewDayField(label: "Who is on it", isGroup: true) {
            VStack(spacing: Spacing.s2) {
                ForEach(everybody) { person in
                    CrewDayChoice(
                        title: person.name,
                        detail: alsoOn { $0.people.contains { $0.id == person.id } },
                        isBox: true,
                        isOn: draft.people.contains(person.id)
                    ) {
                        if draft.people.contains(person.id) { draft.people.remove(person.id) } else { draft.people.insert(person.id) }
                    }
                }
            }
        }
    }

    private var equipmentPicker: some View {
        CrewDayField(label: "Its vehicles and equipment", isGroup: true) {
            VStack(spacing: Spacing.s2) {
                ForEach(page.equipment) { one in
                    CrewDayChoice(
                        title: one.name,
                        detail: alsoOn { $0.equipmentIds.contains(one.id) },
                        isBox: true,
                        isOn: draft.equipment.contains(one.id)
                    ) {
                        if draft.equipment.contains(one.id) { draft.equipment.remove(one.id) } else { draft.equipment.insert(one.id) }
                    }
                }
            }
        }
    }

    private var reachAndMinutes: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            // The far distance is Pantopus's to say yes to, not a setting of the team; its card says whether it did.
            CrewDayPicker(
                label: "How far it goes along a street",
                choices: page.reaches.filter { !$0.needsYes }.map { (value: $0.meters, words: $0.label) },
                selection: $draft.reach,
                identifier: "crewDay.team.reach"
            )
            CrewDayTextBox(
                label: "Minutes between streets",
                text: $draft.minutes,
                hint: "How many minutes from one street to the next, packing up included?",
                limit: 3,
                keyboard: .numberPad,
                identifier: "crewDay.team.minutes"
            )
        }
    }

    private var deleting: some View {
        CrewDayTeamDelete(
            title: "Delete this team",
            question: "Delete this team? Homes that reserved keep their visits.",
            yes: "Delete the team",
            identifier: "crewDay.team",
            isBusy: model.busy == "delete"
        ) {
            await model.write("delete", CrewDayTeamEndpoints.delete(team: draft.id, businessId: model.businessId), done: "Deleted.")
        }
    }
}
