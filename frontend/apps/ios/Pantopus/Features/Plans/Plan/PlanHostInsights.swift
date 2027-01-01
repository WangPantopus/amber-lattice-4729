//
//  PlanHostInsights.swift
//  Pantopus
//
//  "View insights" on a plan you host yourself (docs/product/insights-2026-12-25, part 3): the plan screen's ⋯, where a
//  guest has Report and Block. A business's plan is told about in its own Insights.
//

import SwiftUI

@MainActor
struct PlanHostInsightsButton: View {
    let card: PlanCardDTO
    let isHosting: Bool
    @State private var insights: InsightsPath?

    var body: some View {
        if isHosting, card.business == nil {
            Menu {
                Button("View insights") { insights = InsightsPath(path: "plan/\(card.id)") }
                    .accessibilityIdentifier("planInsights")
            } label: {
                PlanGlassIcon(icon: .moreHorizontal)
            }
            .accessibilityLabel("More: insights")
            .accessibilityIdentifier("planHostMore")
            // The plan is right under it: "Answer them" and "Plan the next one" are on its screen.
            .opensInsights($insights, own: ["open_plan": { _ in }, "plan_again": { _ in }])
        }
    }
}
