//
//  OnboardingLivePreview.swift
//  Pantopus
//
//  The home's or the business's booking page as its setup will make it, beside the steps on a big screen. Each answer
//  shows from its own step on, so the page never shows a choice the person hasn't seen yet.
//

import SwiftUI

struct OnboardingLivePreview: View {
    let model: SchedulingOnboardingModel

    var body: some View {
        BookingPageLivePreview(
            accent: model.accent,
            accentBg: model.accentBg,
            link: link,
            services: showsService ? [service] : [],
            facts: model.flow == .home ? homeFacts : businessFacts
        )
    }

    /// A home's page gets its address when the setup finishes.
    private var link: String? {
        model.flow == .home && model.pageSlug == nil ? nil : model.shareLink
    }

    private var showsService: Bool {
        model.flow == .home || model.stepIndex >= 2
    }

    private var service: BookingPageLivePreview.Service {
        .init(id: "first", name: model.serviceName, minutes: model.duration, locationMode: model.serviceLocationMode)
    }

    private var homeFacts: [BookingPageLivePreview.Fact] {
        var facts: [BookingPageLivePreview.Fact] = []
        if let hosts = names(of: model.selectedMembers) {
            facts.append(.init(icon: .users, text: "With \(hosts)"))
        }
        if model.stepIndex >= 2 {
            facts.append(
                model.combineMode == "round_robin"
                    ? .init(icon: .arrowsRepeat, text: "Whoever's free gets the booking")
                    : .init(icon: .calendarCheck, text: "Times when everyone is free")
            )
        }
        return facts
    }

    private var businessFacts: [BookingPageLivePreview.Fact] {
        var facts: [BookingPageLivePreview.Fact] = []
        if model.stepIndex >= 2, model.paidEnabled, let dollars = Int(model.priceText), dollars > 0 {
            facts.append(.init(icon: .tag, text: "$\(dollars.formatted())"))
        }
        if model.stepIndex >= 3, let hosts = names(of: model.seatedTeam) {
            facts.append(.init(icon: .users, text: "With \(hosts)"))
        }
        if model.stepIndex >= 4 {
            facts.append(
                model.confirmMode == "approve"
                    ? .init(icon: .userCheck, text: "You approve each booking")
                    : .init(icon: .zap, text: "Bookings confirm automatically")
            )
        }
        return facts
    }

    /// "Ana, Ben, and Cy"; more than three as the first two and how many others. Nil while nobody is chosen.
    private func names(of ids: Set<String>) -> String? {
        let chosen = model.people.filter { ids.contains($0.id) }.map(\.name)
        guard !chosen.isEmpty else { return nil }
        guard chosen.count > 3 else { return chosen.formatted(.list(type: .and)) }
        return "\(chosen[0]), \(chosen[1]) and \(chosen.count - 2) others"
    }
}

/// What finishing the setup makes to book, and where it takes place; `finishSetup()` sends the same.
extension SchedulingOnboardingModel {
    var serviceName: String {
        guard flow == .business else { return "Household meeting" }
        return switch serviceType {
        case "quote": "Quote visit"
        case "survey": "Site survey"
        case "service_call": "Service call"
        default: "Consultation"
        }
    }

    var serviceLocationMode: String {
        flow == .business ? "in_person" : "video"
    }
}
