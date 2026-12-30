//
//  CrewDayOtherWays.swift
//  Pantopus
//
//  A home that no offer fits yet: an open day nearby, or a change of its own request that helps. Its request stays as it is until
//  it presses one. The titles and their words are the server's; a way this app doesn't know is left out.
//

import SwiftUI

extension CrewDayRequestDTO {
    /// What this page can do. A home that joined only opens a day.
    var otherWays: [Alternative] {
        alternatives.filter { way in
            way.key == "day" ? !(way.code ?? "").isEmpty : !joined && CrewDayOtherWay(rawValue: way.key) != nil
        }
    }

    func offersWay(_ way: CrewDayOtherWay) -> Bool {
        otherWays.contains { $0.key == way.rawValue }
    }
}

/// A change of the home's own request.
enum CrewDayOtherWay: String {
    case months, neighbors, askOthers = "ask_others"

    var button: String {
        switch self {
        case .months: "Open it"
        case .neighbors: "Allow it"
        case .askOthers: "Ask them"
        }
    }

    var change: CrewDayRequestChange {
        switch self {
        case .months: .init(months: ["any"])
        case .neighbors: .init(neighbors: true)
        case .askOthers: .init(askOthers: true)
        }
    }

    var done: String {
        switch self {
        case .months: "Saved. Any month suits you now."
        case .neighbors: "Neighbors can count themselves in now."
        case .askOthers: "Other local crews hear about your street now."
        }
    }
}

struct CrewDayOtherWays: View {
    let request: CrewDayRequestDTO
    let model: CrewDayRequestModel
    let open: CrewDayOpen

    var body: some View {
        CrewDayPanel(
            title: request.offers.isEmpty ? "Other ways to get it done" : "None of them fits you?",
            identifier: "crewDay.request.otherWays"
        ) {
            ForEach(request.otherWays, id: \.self) { way in
                if let code = way.code, way.key == "day" {
                    CrewDayRowButton(identifier: "crewDay.request.day") {
                        open(.crewDay(.invitation(code: code, via: .request)))
                    } content: { words(way) }
                } else if let change = CrewDayOtherWay(rawValue: way.key) {
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        words(way)
                        GhostButton(title: change.button, isLoading: model.busy == way.key, isEnabled: model.busy == nil) {
                            await model.change(way.key, change.change, done: change.done)
                        }
                        .accessibilityLabel("\(change.button): \(way.title)")
                        .accessibilityIdentifier("crewDay.request.\(way.key)")
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func words(_ way: CrewDayRequestDTO.Alternative) -> some View {
        Text(way.title).scaledFont(15.5, weight: .semibold).foregroundStyle(Theme.Color.appText)
        CrewDayWords(text: way.text, isQuiet: true)
    }
}
