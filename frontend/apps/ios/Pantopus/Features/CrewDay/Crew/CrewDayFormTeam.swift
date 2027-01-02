//
//  CrewDayFormTeam.swift
//  Pantopus
//
//  Which team goes, and what it brings. A business with several teams says so for every new day and offer; only that team's
//  time closes. The server judges the rest and says what is in the way.
//

import SwiftUI

@Observable
@MainActor
final class CrewDayTeamRead {
    private let session = AuthManager.shared.requestSessionGeneration
    var replacing = false
    var loading = false
    var failure: String?
    var denied = false

    var current: Bool {
        !denied && isSameReader
    }

    var isSameReader: Bool {
        session == AuthManager.shared.requestSessionGeneration
    }

    func read(_ businessId: String) async throws -> CrewDayTeamsDTO {
        guard current else { throw CancellationError() }
        return try await APIClient.shared.request(
            CrewDayTeamEndpoints.teams(businessId: businessId), expectedSessionGeneration: session
        )
    }
}

extension CrewDayFormModel {
    /// Read with the form, and only where the business may run several routes. A saved day keeps its own.
    func readTeams(_ list: CrewDayListDTO) async {
        guard list.canEdit else { return }
        do {
            let page = try await teamRead.read(businessId)
            guard teamRead.current, !Task.isCancelled else { return }
            teams = usable(page)
            guard let team = saved?.team else { return }
            guard teams?.teams.contains(where: { $0.id == team.id }) == true else {
                clearTeam()
                return
            }
            draft.teamId = team.id
            draft.equipment = team.equipment.map(\.id).sorted()
        } catch {
            // A server without teams has no route yet. A refusal after a team was required is different.
            if case .notFound = error as? APIError, saved?.team == nil { return }
            if lostTeamAccess(error) { return }
            if saved?.team != nil { clearTeam() }
        }
    }

    private func usable(_ page: CrewDayTeamsDTO) -> CrewDayTeamsDTO? {
        let ids = page.teams.map(\.id)
        guard page.on, !ids.isEmpty, Set(ids).count == ids.count, !ids.contains(""),
              page.teams.allSatisfy({ !$0.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }) else { return nil }
        return page
    }

    private func lostTeamAccess(_ error: any Error) -> Bool {
        switch error as? APIError {
        case .unauthorized, .forbidden, .notFound:
            teams = nil
            teamRead.denied = true
            denyTeamAccess()
            return true
        default:
            return false
        }
    }

    /// The crew's usual terms were refused. An older server has none of them, so "not found" closes nothing.
    func closes(after error: any Error) -> Bool {
        switch error as? APIError {
        case .unauthorized, .forbidden: lostTeamAccess(error)
        default: false
        }
    }

    /// The form was closed to this reader. Once they may plan days here again it is read anew, as if it had just been opened:
    /// nothing typed before comes back. Nil while it stays closed.
    func openedAgain() async -> CrewDayFormModel? {
        guard phase.isRefused, teamRead.isSameReader else { return nil }
        let anew = CrewDayFormModel(businessId: businessId, start: start, editing: editing)
        await anew.load()
        return anew.list?.canEdit == true && !Task.isCancelled && teamRead.isSameReader ? anew : nil
    }

    /// Asked again while the form is open: whoever may not plan days here any more loses it. Nothing of the answer goes into
    /// the form, so what is typed stays, also where no answer came.
    func askAccess() async {
        guard let list, busy == nil, teamRead.current else { return }
        do {
            let now: CrewDayListDTO = try await APIClient.shared.request(CrewDayCrewEndpoints.list(businessId: businessId))
            if let editing { let _: CrewDayDetailDTO = try await APIClient.shared.request(CrewDayCrewEndpoints.day(editing)) }
            guard teamRead.current, list.canEdit, !now.canEdit else { return }
            (teams, teamRead.denied) = (nil, true)
            denyTeamAccess()
        } catch {
            if teamRead.current, CrewDayErrors.deniesAccess(error) {
                (teams, teamRead.denied) = (nil, true)
                denyTeamAccess()
            }
        }
    }

    private func clearTeam() {
        clearTeamHours()
        teamRead.replacing = true
        draft.teamId = nil
        draft.equipment = nil
    }

    /// A refusal invalidates the entire choice, even if the old list was successfully read.
    func askTeamAgain(after error: any Error) async {
        guard !lostTeamAccess(error), CrewDayErrors.code(error) == "TEAM_NEEDED" else { return }
        teams = nil
        clearTeam()
        back(to: .work)
        await reloadTeams()
    }

    func reloadTeams() async {
        guard teamRead.replacing, teamRead.current, !teamRead.loading, list?.canEdit == true, teams == nil else { return }
        teamRead.loading = true
        teamRead.failure = nil
        defer { teamRead.loading = false }
        do {
            let page = try await teamRead.read(businessId)
            guard !Task.isCancelled, teamRead.current else { return }
            teams = usable(page)
            if teams == nil { teamRead.failure = "No teams are available. Your changes are still here." }
            problem = missingTeam
        } catch {
            guard !lostTeamAccess(error), teamRead.current else { return }
            teamRead.failure = "We couldn't reload the teams. Your changes are still here."
        }
    }

    /// The picked team, or the only one there is.
    var team: CrewDayTeamsDTO.Team? {
        guard let all = teams?.teams else { return nil }
        guard let picked = draft.teamId else { return all.count == 1 && editing == nil && !teamRead.replacing ? all.first : nil }
        return all.first { $0.id == picked }
    }

    /// Worth a question: there is more than one team, or the one has things that may stay behind. A day that is over has none.
    var asksTeam: Bool {
        if teamRead.replacing { return true }
        let open = ["draft", "declined", "pending_review", "awaiting_crew", "open", "in_progress"]
        guard let all = teams?.teams, saved.map({ open.contains($0.status) }) ?? true else { return false }
        return all.count > 1 || team?.equipmentIds.isEmpty == false
    }

    var missingTeam: String? {
        if teamRead.replacing, team == nil {
            return teams == nil ? "Reload the teams to continue." : "Pick which team goes."
        }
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
        if !teamRead.replacing, saved != nil, draft.teamId == original.teamId, draft.equipment == original.equipment { return nil }
        return (team.id, draft.equipment)
    }

    var otherTeamsWords: String? {
        guard !otherTeamJobs.isEmpty else { return nil }
        let each = otherTeamJobs.map { job in
            "\(job.what), \(job.timeText)" + (job.teamName.map { " (\($0))" } ?? "")
        }
        return "Other teams then: \(each.joined(separator: "; ")). That time stays open for this one."
    }

    private func clearTeamHours() {
        // Busy hours filled from the other team's jobs go with it; ones typed by hand stay.
        let filled = (jobs ?? []).map { [$0.start, $0.end] }
        if draft.busy.map({ [CrewDayClock.hour($0.from), CrewDayClock.hour($0.until)] }) == filled { draft.busy = [] }
        (onDate, onRainDate, check, rainCheck) = (nil, nil, nil, nil)
    }

    func pick(team id: String) {
        guard teamRead.current, teams?.teams.contains(where: { $0.id == id }) == true, id != team?.id else { return }
        clearTeamHours()
        draft.teamId = id
        draft.equipment = nil
        problem = nil
    }

    func brings(_ id: String) -> Bool {
        draft.equipment?.contains(id) ?? team?.equipmentIds.contains(id) ?? false
    }

    /// Ticked and unticked among what the team has; with everything ticked nothing is said.
    func toggle(equipment id: String) {
        guard let all = team?.equipmentIds, all.contains(id) else { return }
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
                if model.teamRead.replacing || page.teams.count > 1 {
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
            } else {
                CrewDayProblemNote(text: model.teamRead.failure)
                GhostButton(title: "Reload teams", isLoading: model.teamRead.loading) {
                    await model.reloadTeams()
                }
                .accessibilityIdentifier("crewDay.form.team.retry")
            }
        }
        .id("crewDay.form.team")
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
