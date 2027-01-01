//
//  CrewDayTeamsView.swift
//  Pantopus
//
//  Teams, vehicles and equipment, and barriers. A crew with several teams plans each day for one of them: its people and
//  equipment are never in two places at once. Homes read none of it.
//

import SwiftUI

struct CrewDayTeamsView: View {
    let onBack: @MainActor () -> Void
    let open: CrewDayOpen
    @State private var model: CrewDayTeamsModel

    init(businessId: String, onBack: @escaping @MainActor () -> Void, open: @escaping CrewDayOpen) {
        _model = State(initialValue: CrewDayTeamsModel(businessId: businessId))
        self.onBack = onBack
        self.open = open
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Teams", onBack: onBack, action: nil, scalesType: true)
            if let page = model.phase.value, page.on {
                CrewDayColumns(onRefresh: model.load) { sections(page) }
            } else if model.phase.value != nil {
                CrewDayPanel { CrewDayWords(text: "Teams aren't available here.") }.padding(Spacing.s4)
                Spacer()
            } else {
                CrewDayPhaseNote(phase: model.phase, gone: "Teams aren't available here") { await model.load() }
            }
        }
        .readsAgain(every: .seconds(60)) { await model.load() }
        .crewDayToast($model.toast)
        .sheet(item: $model.sheet) { sheet($0) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.teams")
    }

    @ViewBuilder
    private func sheet(_ sheet: CrewDayTeamsModel.Sheet) -> some View {
        if let page = model.phase.value {
            switch sheet {
            case let .team(team): CrewDayTeamSheet(team: team, page: page, model: model)
            case let .equipment(one): CrewDayEquipmentSheet(equipment: one, model: model)
            case let .barrier(one): CrewDayBarrierSheet(barrier: one, page: page, model: model)
            }
        }
    }

    @ViewBuilder
    private func sections(_ page: CrewDayTeamsDTO) -> some View {
        teams(page).crewDaySection(.leading, 0)
        if !page.withoutTeam.isEmpty { loose(page.withoutTeam).crewDaySection(.leading, 2) }
        equipment(page.equipment).crewDaySection(.trailing, 1)
        barriers(page.barriers).crewDaySection(.trailing, 3)
    }

    private func teams(_ page: CrewDayTeamsDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if page.teams.isEmpty {
                CrewDayPanel {
                    CrewDayWords(text: "Put people into teams, and each Crew Day belongs to one of them. Only that team's time closes.")
                }
            }
            ForEach(page.teams) { team in card(team, page: page) }
            PrimaryButton(title: "Add a team") { model.sheet = .team(nil) }.accessibilityIdentifier("crewDay.teams.add")
            if !page.teams.isEmpty {
                CrewDayIconButton(title: "Each team's schedule", icon: .calendar) {
                    open(.crewDay(.schedule(businessId: model.businessId)))
                }
                .accessibilityIdentifier("crewDay.teams.schedule")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func card(_ team: CrewDayTeamsDTO.Team, page: CrewDayTeamsDTO) -> some View {
        CrewDayPanel(title: team.name, identifier: "crewDay.team") {
            CrewDayWords(text: names(team.people))
            ForEach(team.work, id: \.service) { work in
                // The server words the date alone; the work it is for stands beside it.
                let line = [work.label, work.text].filter { !$0.isEmpty }.joined(separator: ": ")
                CrewDayQuietLine(icon: work.over ? .alertCircle : .wrench, text: line)
            }
            let has = page.equipment.filter { team.equipmentIds.contains($0.id) }.map(\.name)
            if !has.isEmpty { CrewDayQuietLine(icon: .truck, text: has.joined(separator: ", ")) }
            ForEach(team.needs, id: \.self) { CrewDayQuietLine(icon: .alertCircle, text: $0) }
            if let far = team.far, far.allowed, !far.text.isEmpty { CrewDayWords(text: far.text, isQuiet: true) }
            if team.coming > 0 {
                CrewDayWords(text: "\(team.coming) open \(team.coming == 1 ? "day" : "days") ahead", isQuiet: true)
            }
            CrewDayIconButton(title: "Edit \(team.name)", icon: .pencil) { model.sheet = .team(team) }
                .accessibilityIdentifier("crewDay.team.edit")
        }
    }

    private func names(_ people: [CrewDayTeamsDTO.Member]) -> String {
        people.isEmpty ? "Nobody yet" : people.map { $0.left ? "\($0.name) (no longer in the business)" : $0.name }
            .joined(separator: ", ")
    }

    private func loose(_ days: [CrewDayTeamsDTO.LooseDay]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayHeading(text: "Days without a team")
            CrewDayWords(text: "A day without a team or anyone assigned blocks time for the whole business.", isQuiet: true)
            ForEach(days) { day in
                CrewDayRowButton(identifier: "crewDay.teams.looseDay") {
                    open(.crewDay(.crewDay(businessId: model.businessId, dayId: day.id)))
                } content: {
                    Text("\(day.dateText), \(day.title)")
                        .scaledFont(15, weight: .medium)
                        .foregroundStyle(Theme.Color.appText)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func equipment(_ list: [CrewDayTeamsDTO.Equipment]) -> some View {
        CrewDayPanel(title: "Vehicles and equipment", identifier: "crewDay.equipment") {
            if list.isEmpty { CrewDayWords(text: "None yet.", isQuiet: true) }
            ForEach(list) { one in
                CrewDayRowButton(identifier: "crewDay.equipment.row") {
                    model.sheet = .equipment(one)
                } content: {
                    Text(one.name).scaledFont(15.5, weight: .medium).foregroundStyle(Theme.Color.appText)
                    Text(Self.line(one)).scaledFont(13.5).foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            CrewDayIconButton(title: "Add a vehicle or equipment", icon: .plus) { model.sheet = .equipment(nil) }
                .accessibilityIdentifier("crewDay.equipment.add")
        }
    }

    private static func line(_ one: CrewDayTeamsDTO.Equipment) -> String {
        var words = [one.kind == "vehicle" ? "Vehicle" : "Equipment"]
        if !one.teams.isEmpty { words.append(one.teams.joined(separator: ", ")) }
        let out = one.out.map { off in
            off.to.map { "out \(short(off.from)) to \(short($0))" } ?? "out from \(short(off.from)) until further notice"
        }
        return (words + out).joined(separator: ". ")
    }

    private static func short(_ day: String) -> String {
        CrewDayClock.date(day)?.formatted(.dateTime.month(.abbreviated).day()) ?? day
    }

    private func barriers(_ list: [CrewDayTeamsDTO.Barrier]) -> some View {
        CrewDayPanel(title: "Barriers", identifier: "crewDay.barriers") {
            CrewDayWords(
                text: "A river or a road where the way around takes longer. A home on the other side isn't in a day's area.",
                isQuiet: true
            )
            ForEach(list) { barrier in
                CrewDayRowButton(identifier: "crewDay.barrier.row") {
                    model.sheet = .barrier(barrier)
                } content: {
                    Text(barrier.name).scaledFont(15.5, weight: .medium).foregroundStyle(Theme.Color.appText)
                    Text("Adds \(barrier.minutes) minutes").scaledFont(13.5).foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            CrewDayIconButton(title: "Add a barrier", icon: .plus) { model.sheet = .barrier(nil) }
                .accessibilityIdentifier("crewDay.barrier.add")
        }
    }
}
