//
//  PlanPastLines.swift
//  Pantopus
//
//  The lines "People from a past plan" (`PlanPastPeople.swift`) writes: a plan's day and people, how each is invited,
//  and the button's count.
//

import Foundation

enum PlanPastLines {
    /// "Nov 21 · 12 people".
    static func planLine(_ plan: PlanPastPlanDTO) -> String {
        let people = plan.count == 1 ? "1 person" : "\(plan.count) people"
        return plan.dateText.isEmpty ? people : "\(plan.dateText) · \(people)"
    }

    static func via(_ via: PlanPastVia) -> String {
        switch via {
        case .pantopus: "On Pantopus"
        case .email: "By email"
        case .text: "Can only be reached by text"
        }
    }

    static func sendTitle(_ count: Int) -> String {
        count == 1 ? "Invite 1 person" : "Invite \(count) people"
    }
}
