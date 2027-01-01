//
//  CrewDayPageTeam.swift
//  Pantopus
//
//  The team a day belongs to, as its crew reads it: what it brings, and what is missing for this day.
//

import SwiftUI

struct CrewDayDayTeam: View {
    let team: CrewDayDayTeamDTO

    var body: some View {
        CrewDayPanel(title: team.name, identifier: "crewDay.day.team") {
            if !team.equipment.isEmpty {
                CrewDayQuietLine(icon: .truck, text: team.equipment.map(\.name).joined(separator: ", "))
            }
            ForEach(team.needs, id: \.self) { CrewDayQuietLine(icon: .alertCircle, text: $0) }
        }
    }
}
