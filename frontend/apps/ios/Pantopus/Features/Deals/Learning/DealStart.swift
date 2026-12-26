//
//  DealStart.swift
//  Pantopus
//
//  The forms a link begins (`docs/product/deal-agent/10-learning-contract.md`, section 11): a search that repeats, instructions for each new
//  task, and a weekend plan. While they are switched off the ordinary form stands there, or "Taken care of" where there
//  is none. A link starts nothing.
//

import SwiftUI

public enum DealStart: Hashable, Sendable {
    case repeatItem, repeatWork, repeatTasks, planWeekend

    /// `pantopus://deals/new?role=…`; nil for an ordinary one.
    init?(role: String?, repeats: Bool, plan: String?) {
        switch role {
        case "buyer" where repeats: self = .repeatItem
        case "poster" where repeats: self = .repeatTasks
        case "helper" where plan == "weekend", nil where plan == "weekend": self = .planWeekend
        case "helper" where repeats, nil where repeats: self = .repeatWork
        default: return nil
        }
    }

    var isAboutItems: Bool {
        self == .repeatItem
    }
}

/// The form, then the page of what it started, in its place.
struct DealStartScreen: View {
    let start: DealStart
    let onBack: @MainActor () -> Void
    @State private var started: String?

    var body: some View {
        if let started {
            DealPageView(id: started, onBack: onBack)
        } else if !DealLearningFlags.shared.isOn {
            switch start {
            case .repeatItem: FindItemScreen(start: FindItemStart(), onBack: onBack)
            case .repeatWork: FindWorkScreen(onBack: onBack)
            case .repeatTasks, .planWeekend: AssistantRulesScreen(onBack: onBack)
            }
        } else {
            switch start {
            case .planWeekend: PlanWeekendView(model: PlanWeekendModel(), onBack: onBack) { started = $0 }
            case .repeatItem: FindItemView(model: .repeating(), onBack: onBack) { started = $0 }
            case .repeatWork: FindWorkView(model: .repeating(), onBack: onBack) { started = $0 }
            case .repeatTasks: RepeatTasksView(model: RepeatTasksModel(), isSheet: false, onBack: onBack) { started = $0 }
            }
        }
    }
}

extension FindItemModel {
    /// "Repeat this" is on already.
    static func repeating() -> FindItemModel {
        let model = FindItemModel()
        model.repeating.isOn = true
        return model
    }
}

extension FindWorkModel {
    static func repeating() -> FindWorkModel {
        let model = FindWorkModel()
        model.repeating.isOn = true
        return model
    }
}
