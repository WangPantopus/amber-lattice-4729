//
//  CrewDayTeamFields.swift
//  Pantopus
//
//  The parts of a team's form: what it does, when it works, and where.
//

import SwiftUI

struct CrewDayTeamWorkFields: View {
    @Binding var draft: CrewDayTeamDraft
    let services: [CrewDayTeamsDTO.Service]

    var body: some View {
        CrewDayField(label: "What it does", isGroup: true) {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                ForEach(services) { service in
                    CrewDayChoice(title: service.label, isBox: true, isOn: draft.services.contains(service.key)) {
                        if draft.services.contains(service.key) { draft.services.remove(service.key) } else {
                            draft.services.insert(service.key)
                        }
                    }
                    if draft.services.contains(service.key) { until(service) }
                }
            }
        }
    }

    @ViewBuilder
    private func until(_ service: CrewDayTeamsDTO.Service) -> some View {
        let ends = draft.ending.contains(service.key)
        CrewDayChoice(title: "No end date for \(service.label.lowercased())", isBox: true, isOn: !ends) {
            if ends { draft.ending.remove(service.key) } else { draft.ending.insert(service.key) }
        }
        if ends {
            CrewDayDateBox(
                label: "Last date",
                date: Binding(get: { draft.lasts[service.key] }, set: { draft.lasts[service.key] = $0 }),
                range: CrewDayClock.fromToday(0)...CrewDayClock.fromToday(1825),
                identifier: "crewDay.team.until.\(service.key)"
            )
        }
    }
}

struct CrewDayTeamHoursFields: View {
    @Binding var draft: CrewDayTeamDraft
    private static let names = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            CrewDayField(label: "When it works", isGroup: true) {
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    CrewDayChoice(title: "Any day, any hour", isBox: true, isOn: draft.anyHours) { draft.anyHours.toggle() }
                        .accessibilityIdentifier("crewDay.team.anyHours")
                    if !draft.anyHours { ForEach(1...7, id: \.self) { day($0) } }
                }
            }
            daysOff
        }
    }

    @ViewBuilder
    private func day(_ number: Int) -> some View {
        let isOn = draft.week[number]?.isEmpty == false
        CrewDayChoice(title: Self.names[number - 1], isBox: true, isOn: isOn) {
            draft.week[number] = isOn ? nil : [usual]
        }
        ForEach(draft.week[number] ?? []) { hours in
            CrewDayBeside(alignment: .bottom) {
                CrewDayTimeBox(label: "From", time: bind(number, hours, \.from))
                CrewDayTimeBox(label: "Until", time: bind(number, hours, \.until))
                CrewDayRemoveButton(label: "Remove these hours") { draft.week[number]?.removeAll { $0.id == hours.id } }
            }
        }
        if isOn {
            CrewDayQuietButton(title: "More hours on \(Self.names[number - 1])", icon: .plus, fills: false) {
                draft.week[number, default: []].append(usual)
            }
        }
    }

    private var usual: CrewDayTeamDraft.Hours {
        .init(from: CrewDayClock.time("09:00"), until: CrewDayClock.time("17:00"))
    }

    private func bind(
        _ day: Int,
        _ hours: CrewDayTeamDraft.Hours,
        _ part: WritableKeyPath<CrewDayTeamDraft.Hours, Date>
    ) -> Binding<Date> {
        Binding(
            get: { draft.week[day]?.first { $0.id == hours.id }?[keyPath: part] ?? hours[keyPath: part] },
            set: { value in
                guard let index = draft.week[day]?.firstIndex(where: { $0.id == hours.id }) else { return }
                draft.week[day]?[index][keyPath: part] = value
            }
        )
    }

    private var daysOff: some View {
        CrewDayField(label: "Days off", isGroup: true) {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                ForEach(draft.daysOff) { off in
                    CrewDayBeside(alignment: .bottom) {
                        CrewDayDateBox(
                            label: "First day off",
                            date: $draft.daysOff.row(off).from,
                            range: CrewDayClock.fromToday(-31)...CrewDayClock.fromToday(730),
                            identifier: "crewDay.team.offFrom"
                        )
                        CrewDayDateBox(
                            label: "Last day off",
                            date: $draft.daysOff.row(off).to,
                            range: CrewDayClock.fromToday(-31)...CrewDayClock.fromToday(730),
                            identifier: "crewDay.team.offTo"
                        )
                        CrewDayRemoveButton(label: "Remove these days off") { $draft.daysOff.remove(off) }
                    }
                }
                CrewDayQuietButton(title: "Add days off", icon: .plus, fills: false) { draft.daysOff.append(.init()) }
                    .accessibilityIdentifier("crewDay.team.addOff")
            }
        }
    }
}

struct CrewDayTeamAreaFields: View {
    @Binding var draft: CrewDayTeamDraft
    private static let radii = [1000, 2000, 5000, 10000, 20000]

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            CrewDayChoice(
                title: "Only in one area",
                detail: "A street outside it can't be planned for this team.",
                isBox: true,
                isOn: draft.hasArea
            ) { draft.hasArea.toggle() }
                .accessibilityIdentifier("crewDay.team.hasArea")
            if draft.hasArea {
                CrewDayAddressField(
                    label: "The middle of the area",
                    hint: draft.latitude == nil ? nil : "The team works around this place.",
                    placeholder: "Address or street",
                    unpicked: "Pick an address from the list.",
                    typed: $draft.typed,
                    isPicked: draft.latitude != nil,
                    identifier: "crewDay.team.address",
                    onPick: { address in
                        guard let latitude = address.latitude, let longitude = address.longitude else { return }
                        (draft.latitude, draft.longitude) = (latitude, longitude)
                        draft.typed = address.address ?? draft.typed
                    },
                    onEdit: { (draft.latitude, draft.longitude) = (nil, nil) }
                )
                CrewDayPicker(
                    label: "How far around it",
                    choices: radiusChoices,
                    selection: $draft.radius,
                    identifier: "crewDay.team.radius"
                )
            }
        }
    }

    /// The usual distances, and the saved one where it is another.
    private var radiusChoices: [(value: Int, words: String)] {
        let all = Self.radii.contains(draft.radius) ? Self.radii : (Self.radii + [draft.radius]).sorted()
        return all.map { (value: $0, words: $0.isMultiple(of: 1000) ? "\($0 / 1000) km" : "\($0) meters") }
    }
}
