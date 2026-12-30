//
//  CrewDaysToday.swift
//  Pantopus
//
//  On Today, beside the Plans cards: a visit that needs this person or is close, else one day coming to their street,
//  which they can wave away for good. And on a crew's page: the open days it chose to be found by, and asking it for one.
//

import SwiftUI

@Observable
@MainActor
final class CrewDaysTodayModel {
    private(set) var today: CrewDaysTodayDTO?

    func load() async {
        // Today is where the app opens: a crew's report that waited for a connection goes from here too.
        CrewDayReports.shared.sendWaiting()
        if let read: CrewDaysTodayDTO = try? await APIClient.shared.request(CrewDayEndpoints.today()) { today = read }
    }

    /// "Not for me": the card goes for good.
    func dismiss(_ day: CrewDayOfferDTO) {
        today?.nearby.removeAll { $0.id == day.id }
        Task { _ = try? await APIClient.shared.request(CrewDayEndpoints.dismiss(dayId: day.id)) }
    }
}

struct CrewDaysToday: View {
    @State private var model = CrewDaysTodayModel()
    /// What a card opens lies over Today, so Back returns to it.
    @State private var pages = PagesOver()
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        let visits = model.today?.visits ?? []
        let nearby = visits.isEmpty ? model.today?.nearby.first : nil
        let isEmpty = visits.isEmpty && nearby == nil
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if !isEmpty { CrewDayHeading(text: visits.isEmpty ? "Coming to your street" : "Your Crew Day") }
            ForEach(visits) { visit in CrewDayVisitRow(visit: visit) { pages.open(.crewDay(.visit(id: visit.id))) } }
            if let nearby {
                CrewDayNearbyRow(day: nearby) { pages.open(.crewDay(.invitation(code: nearby.code, via: .nearby))) }
                CrewDayQuietButton(title: "Not for me", fills: false) { model.dismiss(nearby) }
                    .accessibilityIdentifier("crewDay.today.dismiss")
            }
        }
        .padding(.top, isEmpty ? 0 : Spacing.s6)
        .task(id: scenePhase == .active) { if scenePhase == .active { await model.load() } }
        .onReceive(NotificationCenter.default.publisher(for: .crewDaysChanged)) { _ in Task { await model.load() } }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.today")
        .opens(pages) { Task { await model.load() } }
    }
}

/// `canAsk`: it does work for people, and the reader isn't on its team.
struct CrewDaysOfBusiness: View {
    let businessId: String
    let canAsk: Bool
    let name: String
    @State private var days: [CrewDayOfferDTO] = []
    /// Asks for another reading: a day's time is over, or the app is in front again.
    @State private var round = 0
    @Environment(\.scenePhase) private var scenePhase
    /// The page's own: what is opened here lies over it.
    @Environment(PagesOver.self) private var pages: PagesOver?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if !days.isEmpty || canAsk { BizSectionHeader(title: "Crew Days") }
            ForEach(days, id: \.code) { day in
                CrewDayNearbyRow(day: day) { pages?.open(.crewDay(.invitation(code: day.code, via: .search))) }
            }
            if canAsk {
                CrewDayIconButton(title: "Ask for a Crew Day on your street", icon: .calendarPlus) {
                    pages?.open(.crewDay(.ask(businessId: businessId, crewName: name)))
                }
                .accessibilityIdentifier("businessProfile.askCrewDay")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        // What a crew's page is drawn with everywhere else is its violet.
        .environment(\.mainButtonKind, .business)
        .onChange(of: businessId) { days = [] }
        .onChange(of: scenePhase) { _, now in
            guard now == .active else { return }
            days.removeAll(where: \.isOver)
            round += 1
        }
        .task(id: "\(businessId) \(round)") { await read() }
        // The time itself takes a day away, whatever a reading does.
        .task(id: days.compactMap(\.end).min()) {
            guard let end = days.compactMap(\.end).min() else { return }
            try? await Task.sleep(for: .seconds(max(0, end.timeIntervalSinceNow)))
            guard !Task.isCancelled else { return }
            days.removeAll(where: \.isOver)
            round += 1
        }
    }

    /// A reading that fails, or brings a day whose time is over already, is followed by another.
    private func read() async {
        guard !businessId.isEmpty else { return }
        var wait = 5
        while !Task.isCancelled {
            let read: CrewDaysOfBusinessDTO? = try? await APIClient.shared.request(CrewDayEndpoints.ofBusiness(businessId))
            guard !Task.isCancelled else { return }
            if let read {
                days = read.days.filter { !$0.isOver }
                if days.count == read.days.count { return }
            }
            try? await Task.sleep(for: .seconds(wait))
            wait = min(60, wait * 2)
        }
    }
}

private extension CrewDayOfferDTO {
    /// Nil from a server that says none: then it stands as before.
    var end: Date? {
        until.flatMap(StorefrontTime.date)
    }

    var isOver: Bool {
        end.map { $0 <= Date() } ?? false
    }
}
