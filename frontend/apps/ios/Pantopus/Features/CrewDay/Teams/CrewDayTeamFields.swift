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
        let key = service.key
        let ends = draft.ending.contains(key)
        // Indented under its work, so it doesn't read as another kind of work.
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayChoice(title: "No end date for \(service.label.lowercased())", isBox: true, isOn: !ends) {
                if ends { draft.ending.remove(key) } else { draft.ending.insert(key) }
            }
            if ends {
                CrewDayDateBox(
                    label: "Last date",
                    date: Binding(get: { draft.lasts[key] }, set: { draft.lasts[key] = $0 }),
                    range: CrewDayClock.fromToday(0)...CrewDayClock.fromToday(1825),
                    identifier: "crewDay.team.until.\(key)"
                )
            }
        }
        .padding(.leading, Spacing.s5)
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
                    if !draft.anyHours { ForEach(0..<7, id: \.self) { day($0) } }
                }
            }
            daysOff
        }
    }

    @ViewBuilder
    private func day(_ index: Int) -> some View {
        let isOn = !draft.week[index].isEmpty
        CrewDayChoice(title: Self.names[index], isBox: true, isOn: isOn) {
            draft.week[index] = isOn ? [] : [usual]
        }
        ForEach(draft.week[index]) { hours in
            CrewDayBeside(alignment: .bottom) {
                CrewDayTimeBox(label: "From", time: $draft.week[index].row(hours).from)
                CrewDayTimeBox(label: "Until", time: $draft.week[index].row(hours).until)
                CrewDayRemoveButton(label: "Remove these hours") { $draft.week[index].remove(hours) }
            }
        }
        if isOn {
            CrewDayQuietButton(title: "More hours on \(Self.names[index])", icon: .plus, fills: false) {
                draft.week[index].append(usual)
            }
        }
    }

    private var usual: CrewDayTeamDraft.Hours {
        .init(from: CrewDayClock.time("09:00"), until: CrewDayClock.time("17:00"))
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
                    // Only the point is kept, so a saved area has no words to put back in the box.
                    placeholder: draft.latitude == nil ? "Address or street" : "Saved place. Type to change it",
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
        return all.map { (value: $0, words: Self.words(meters: $0)) }
    }

    /// "5 km, about 3 miles", as the street distances name both.
    private static func words(meters: Int) -> String {
        let metric = meters.isMultiple(of: 1000) ? "\(meters / 1000) km" : "\(meters) meters"
        let miles = Double(meters) / 1609.344
        let rounded = miles < 3 ? (miles * 10).rounded() / 10 : miles.rounded()
        let number = rounded.formatted(.number.precision(.fractionLength(0...1)).locale(Locale(identifier: "en_US")))
        return "\(metric), about \(number) \(rounded == 1 ? "mile" : "miles")"
    }
}

/// Delete, asked once more where it was pressed. The question opens at the end of the sheet, behind the sheet's own
/// bottom button, so it asks to be scrolled into view.
struct CrewDayTeamDelete: View {
    let title: String
    let question: String
    let yes: String
    let identifier: String
    let isBusy: Bool
    let delete: @MainActor () async -> Void
    @State private var asks = false
    @Environment(\.crewDayShowAtTop) private var showAtTop

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            if asks {
                CrewDayWords(text: question)
                DestructiveButton(title: yes, isLoading: isBusy) { await delete() }
                    .accessibilityIdentifier("\(identifier).deleteYes")
            } else {
                CrewDayQuietButton(title: title, icon: .trash2) { asks = true }
                    .accessibilityIdentifier("\(identifier).delete")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .id("\(identifier).deleting")
        // After the question has its place, or there is nothing further down to scroll to yet.
        .onChange(of: asks) { Task { showAtTop("\(identifier).deleting") } }
    }
}
