//
//  CrewDayVisitDock.swift
//  Pantopus
//
//  Yes and no to what a visit costs, together: at the page's foot, or as the page's last section while a message is written.
//

import SwiftUI

struct CrewDayVisitDock: View {
    let actions: [CrewDayActionDTO]
    let model: CrewDayVisitModel
    /// Somebody is writing: it ends the page, and never stands over it.
    var endsPage = false
    /// A message just went, and the page moved with it: a tap meant for "Send" does nothing here.
    var isHeld = false

    var body: some View {
        if endsPage {
            CrewDayPanel(identifier: "crewDay.visit.dock") { content }
                .overlay { if isHeld { Color.clear.contentShape(Rectangle()).accessibilityHidden(true) } }
        } else {
            CrewDayDock { content }
        }
    }

    @ViewBuilder private var content: some View {
        if model.sheet == nil { CrewDayProblemNote(text: model.problem) }
        CrewDayExtraCardButton(model: model)
        if model.unsure == nil, let pay = model.visit?.payBeside("looks_good"), actions.contains(where: { $0.key == "looks_good" }) {
            CrewDayPayWords(pay: pay)
        }
        // Beside each other on a big screen, which is wide and not tall: the photos keep the height. In a column one
        // stands under the other.
        let isBeside = WideLayout.isBigScreen && !endsPage
        let layout = isBeside ? AnyLayout(HStackLayout(spacing: Spacing.s3)) : AnyLayout(VStackLayout(spacing: Spacing.s2))
        layout {
            ForEach(isBeside ? actions.reversed() : actions) { action in
                if let perform = model.step(for: action.key) { button(action, perform) }
            }
        }
    }

    @ViewBuilder
    private func button(_ action: CrewDayActionDTO, _ perform: @escaping @MainActor () -> Void) -> some View {
        if action.key == "report" {
            CrewDayIconButton(title: action.label, icon: .alertCircle, perform: perform)
                .disabled(model.busy != nil)
                .accessibilityIdentifier("crewDay.action.report")
        } else {
            CrewDayActionButton(action: action, busy: model.busy, perform: perform)
        }
    }
}
