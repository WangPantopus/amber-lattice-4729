//
//  CrewDayFormTeam.swift
//  Pantopus
//
//  Which team goes, and what it brings. A business with several teams says so for every new day and offer; only that team's
//  time closes. The server judges the rest and says what is in the way.
//

import SwiftUI

extension CrewDayFormModel {
    /// Read with the form, and only where the business may run several routes. A saved day keeps its own.
    func readTeams(_ list: CrewDayListDTO) async {
        guard list.canEdit else { return }
        let page: CrewDayTeamsDTO? = try? await APIClient.shared.request(CrewDayTeamEndpoints.teams(businessId: businessId))
        guard let page, page.on, !page.teams.isEmpty else { return }
        teams = page
        guard let team = saved?.team else { return }
        draft.teamId = team.id
        draft.equipment = team.equipment.map(\.id).sorted()
    }

    /// The teams' answer was lost when the form opened, and the server wants to know which goes: they are read now and
    /// the form goes back to that question, with everything typed still there.
    func askTeamAgain(after error: any Error) async {
        guard CrewDayErrors.code(error) == "TEAM_NEEDED", teams == nil, let list else { return }
        await readTeams(list)
        guard asksTeam else { return }
        back(to: .work)
        problem = missingTeam
    }

    /// The picked team, or the only one there is.
    var team: CrewDayTeamsDTO.Team? {
        guard let all = teams?.teams else { return nil }
        guard let picked = draft.teamId else { return all.count == 1 && editing == nil ? all.first : nil }
        return all.first { $0.id == picked }
    }

    /// Worth a question: there is more than one team, or the one has things that may stay behind. A day that is over has none.
    var asksTeam: Bool {
        let open = ["draft", "declined", "pending_review", "awaiting_crew", "open", "in_progress"]
        guard let all = teams?.teams, saved.map({ open.contains($0.status) }) ?? true else { return false }
        return all.count > 1 || team?.equipmentIds.isEmpty == false
    }

    var missingTeam: String? {
        let mustSay = editing == nil || ["draft", "declined"].contains(saved?.status ?? "")
        return mustSay && (teams?.teams.count ?? 0) > 1 && team == nil ? "Pick which team goes." : nil
    }

    /// The far distance, for a team Pantopus said yes to; its words are the server's.
    var farReach: (value: Int, words: String)? {
        guard team?.far?.allowed == true else { return nil }
        return teams?.reaches.first(where: \.needsYes).map { ($0.meters, $0.label) }
    }

    /// What changes when the team or its things do, so the date is read again.
    var teamKey: String {
        "\(team?.id ?? "") \(draft.equipment?.joined(separator: ",") ?? "all")"
    }

    func hoursKey(_ times: Date?...) -> String {
        times.map { String($0?.timeIntervalSince1970 ?? 0) }.joined(separator: " ")
    }

    /// For the date check: the team, and the day as the form stands.
    var jobsTeam: CrewDayJobsTeam? {
        team.map {
            CrewDayJobsTeam(id: $0.id, equipment: draft.equipment, service: draft.service, place: draft.center, radius: draft.radius)
        }
    }

    /// What goes with the form: for a saved day only a change, so nothing is taken back by saving.
    var teamToSend: (id: String, equipment: [String]?)? {
        guard let team else { return nil }
        if saved != nil, draft.teamId == original.teamId, draft.equipment == original.equipment { return nil }
        return (team.id, draft.equipment)
    }

    var otherTeamsWords: String? {
        guard !otherTeamJobs.isEmpty else { return nil }
        let each = otherTeamJobs.map { job in
            "\(job.what), \(job.timeText)" + (job.teamName.map { " (\($0))" } ?? "")
        }
        return "Other teams then: \(each.joined(separator: "; ")). That time stays open for this one."
    }

    func pick(team id: String) {
        guard id != team?.id else { return }
        // Busy hours filled from the other team's jobs go with it; ones typed by hand stay.
        let filled = (jobs ?? []).map { [$0.start, $0.end] }
        if draft.busy.map({ [CrewDayClock.hour($0.from), CrewDayClock.hour($0.until)] }) == filled { draft.busy = [] }
        draft.teamId = id
        draft.equipment = nil
    }

    func brings(_ id: String) -> Bool {
        draft.equipment?.contains(id) ?? team?.equipmentIds.contains(id) ?? false
    }

    /// Ticked and unticked among what the team has; with everything ticked nothing is said.
    func toggle(equipment id: String) {
        guard let all = team?.equipmentIds else { return }
        var picked = Set(draft.equipment ?? all)
        if picked.remove(id) == nil { picked.insert(id) }
        draft.equipment = picked == Set(all) ? nil : picked.sorted()
    }
}

struct CrewDayFormTeam: View {
    let model: CrewDayFormModel

    var body: some View {
        FormFieldGroup("Who goes") {
            if let page = model.teams {
                if page.teams.count > 1 {
                    VStack(spacing: Spacing.s2) {
                        ForEach(page.teams) { team in
                            CrewDayChoice(title: team.name, detail: people(team), isOn: model.team?.id == team.id) {
                                model.pick(team: team.id)
                            }
                        }
                    }
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("crewDay.form.team")
                }
                brought(page)
            }
        }
    }

    @ViewBuilder
    private func brought(_ page: CrewDayTeamsDTO) -> some View {
        let has = page.equipment.filter { model.team?.equipmentIds.contains($0.id) == true }
        if !has.isEmpty {
            CrewDayField(label: "Vehicles and equipment for this day", isGroup: true) {
                VStack(spacing: Spacing.s2) {
                    ForEach(has) { one in
                        CrewDayChoice(title: one.name, isBox: true, isOn: model.brings(one.id)) { model.toggle(equipment: one.id) }
                    }
                }
            }
        }
    }

    private func people(_ team: CrewDayTeamsDTO.Team) -> String {
        team.people.map(\.name).joined(separator: ", ")
    }
}
