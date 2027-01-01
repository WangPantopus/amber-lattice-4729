//
//  CrewDayInstead.swift
//  Pantopus
//
//  Other open days of the same crew. The home takes one with a yes of its own and keeps its visit until that worked; "Not this
//  one" only puts the suggestion away.
//

import SwiftUI

/// Where they stand: a home that needs another day reads them with its steps, one that has its day further down.
struct CrewDayOtherDays: View {
    let visit: CrewDayVisitDTO
    let model: CrewDayVisitModel
    let isOff: Bool

    var body: some View {
        if model.showsOtherDays, visit.visit.off == isOff {
            CrewDayInstead(visit: visit, model: model).crewDaySection(.leading, isOff ? 3 : 9)
        }
    }
}

struct CrewDayInstead: View {
    static let id = "crewDay.instead"
    let visit: CrewDayVisitDTO
    let model: CrewDayVisitModel

    private var crew: String {
        visit.day.crew?.name ?? "the crew"
    }

    private var line: String {
        if !visit.visit.off { return "Your visit stays as it is unless you move it." }
        return visit.proposal?.dates.isEmpty == false
            ? "Take one of these, or pick the crew's new date above. Either one keeps your spot. Hiding a day doesn't answer the crew."
            : "You can take one of these in place of your visit."
    }

    var body: some View {
        CrewDayPanel(title: "Other days \(crew) comes", identifier: Self.id) {
            CrewDayProblemNote(text: model.moving.problem)
            if !model.otherDays.isEmpty { CrewDayWords(text: line, isQuiet: true) }
            ForEach(Array(model.otherDays.enumerated()), id: \.element.id) { index, day in
                if index > 0 { Divider() }
                CrewDayInsteadDay(day: day, keeps: !visit.visit.off, model: model)
            }
            if let day = model.moving.undoable {
                CrewDayBeside(spacing: Spacing.s3) {
                    CrewDayWords(text: "We don't show \(day.dateText) any more.", isQuiet: true)
                    CrewDayQuietButton(title: "Undo") { model.bringBack() }
                        .accessibilityLabel("Undo: show \(day.dateText) again")
                        .accessibilityIdentifier("crewDay.instead.undo")
                }
            }
        }
        .id(Self.id)
    }
}

private struct CrewDayInsteadDay: View {
    let day: CrewDayInsteadDTO
    /// The visit still has its day.
    let keeps: Bool
    let model: CrewDayVisitModel
    @State private var asks = false
    /// The day as it was when the question was opened: a yes is to exactly that.
    @State private var asked: CrewDayInsteadDTO?

    private static func name(_ day: CrewDayInsteadDTO) -> String {
        "\(day.dateText), \(day.windowText)"
    }

    private static func words(_ day: CrewDayInsteadDTO) -> String {
        [day.priceText.map { "\($0)." }, day.text].compactMap { $0 }.joined(separator: " ")
    }

    var body: some View {
        let name = Self.name(day)
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayWhen(text: name)
            CrewDayWords(text: Self.words(day))
            if let card = day.cardText, !card.isEmpty { CrewDayQuietLine(icon: .creditCard, text: card) }
            CrewDayBeside(spacing: Spacing.s3) {
                GhostButton(title: "Move to this day", isLoading: model.moving.to == day.code, isEnabled: model.mayMove) {
                    (asked, asks) = (day, true)
                }
                .accessibilityLabel("Move to \(name)")
                .accessibilityIdentifier("crewDay.instead.move")
                .confirmationDialog(
                    "Move your visit to \(Self.name(asked ?? day))?",
                    isPresented: $asks,
                    titleVisibility: .visible,
                    presenting: asked
                ) { asked in
                    Button("Yes, move it") { Task { await model.move(to: asked) } }
                    Button(keeps ? "Keep my day" : "Not now", role: .cancel) {}
                } message: { asked in
                    Text([Self.words(asked), asked.cardText].compactMap { $0 }.joined(separator: " "))
                }
                CrewDayQuietButton(title: "Not this one") { model.putAway(day) }
                    .disabled(!model.isFree)
                    .accessibilityLabel("Not \(name)")
                    .accessibilityIdentifier("crewDay.instead.no")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
