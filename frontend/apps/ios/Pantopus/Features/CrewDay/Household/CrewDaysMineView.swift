//
//  CrewDaysMineView.swift
//  Pantopus
//
//  Your Crew Days: visits, days this person asked for, and days near their home that a crew chose to show.
//

import SwiftUI

@Observable
@MainActor
final class CrewDaysMineModel {
    private(set) var phase = CrewDayPhase<CrewDaysMineDTO>.loading
    private(set) var withdrawing: String?
    var toast: ToastMessage?

    func load() async {
        do {
            phase = try await .loaded(APIClient.shared.request(CrewDayEndpoints.mine()))
        } catch is CancellationError {
            return
        } catch {
            phase = .after(error, showing: phase)
        }
    }

    func withdraw(_ request: CrewDayRequestDTO) async {
        guard withdrawing == nil else { return }
        withdrawing = request.id
        defer { withdrawing = nil }
        do {
            _ = try await APIClient.shared.request(CrewDayEndpoints.withdraw(requestId: request.id))
            toast = ToastMessage(text: request.status == "requested" ? "Taken back." : "Removed.", kind: .success)
            await load()
        } catch {
            if CrewDayErrors.leavesOpen(error) {
                await load()
                // It arrived, and only its answer was lost: the list says it.
                if let list = phase.value, !list.requests.contains(where: { $0.id == request.id }) { return }
            }
            toast = ToastMessage(text: CrewDayErrors.message(error), kind: .error)
        }
    }
}

struct CrewDaysMineView: View {
    @State private var model = CrewDaysMineModel()
    /// Being taken back or removed: asked first, since it can't be undone.
    @State private var leaving: CrewDayRequestDTO?
    /// A crew's report, written where its route can't be read.
    @State private var writing: CrewDayWork?
    /// Stop, where a crew's route can't be read.
    @State private var isStopping = false
    let onBack: @MainActor () -> Void
    let open: CrewDayOpen

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(
                title: "Your Crew Days",
                onBack: onBack,
                action: ContentDetailTopBarAction(icon: .plus, accessibilityLabel: "Ask for a day") {
                    Task { @MainActor in ask() }
                },
                scalesType: true
            )
            if let list = model.phase.value {
                CrewDayColumns(onRefresh: model.load) { sections(list) }
            } else {
                // Also the way in for somebody who works a route: it is in the menu when a business can't be opened.
                CrewDayUnreadPage(phase: model.phase, gone: "Nothing here") {
                    writing = $0
                } onStop: {
                    isStopping = true
                } retry: { await model.load() }
            }
        }
        .readsAgain(every: .seconds(60)) { await model.load() }
        .crewDayToast($model.toast)
        .sheet(item: $writing) { work in
            CrewDayFinishSheet(work: work) { writing = nil }
        }
        .crewDayStopping($isStopping)
        .alert(
            leaving?.status == "requested" ? "Take back this request?" : "Remove this from your list?",
            isPresented: Binding(get: { leaving != nil }, set: { if !$0 { leaving = nil } }),
            presenting: leaving
        ) { request in
            Button(request.status == "requested" ? "Take it back" : "Remove", role: .destructive) {
                Task { await model.withdraw(request) }
            }
            Button("Keep it", role: .cancel) {}
        } message: { request in
            Text(
                request.status == "requested"
                    ? "It leaves your list, and crews stop seeing your street. You can ask again any time."
                    : "You can ask for a day again any time."
            )
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.mine")
    }

    private func openRequest(_ id: String) {
        open(.crewDay(.request(id: id)))
    }

    private func ask() {
        open(.crewDay(.ask(businessId: nil, crewName: nil)))
    }

    @ViewBuilder
    private func sections(_ list: CrewDaysMineDTO) -> some View {
        let isNew = list.upcoming.isEmpty && list.requests.isEmpty && list.joinedRequests.isEmpty && list.past.isEmpty
        if isNew { firstTime.crewDaySection(.leading, 0) }
        if !list.upcoming.isEmpty { visits("Coming up", list.upcoming).crewDaySection(.leading, 1) }
        if !list.requests.isEmpty {
            group("Days you asked for") { ForEach(list.requests) { requestCard($0) } }.crewDaySection(.leading, 2)
        }
        if !list.joinedRequests.isEmpty {
            group("Days you joined") { ForEach(list.joinedRequests) { requestCard($0) } }.crewDaySection(.leading, 2)
        }
        if !list.nearbyRequests.isEmpty {
            group("Interested nearby") {
                ForEach(list.nearbyRequests) { near in
                    CrewDayRowButton(icon: .home, identifier: "crewDay.nearbyRequest", onOpen: { openRequest(near.id) }, content: {
                        Text(near.title).scaledFont(15.5, weight: .semibold).foregroundStyle(Theme.Color.appText)
                        Text(near.joined ? "You're in. Nothing is booked." : near.line)
                            .scaledFont(13.5)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    })
                }
            }
            .crewDaySection(.trailing, 3)
        }
        if !list.nearby.isEmpty {
            group("Coming near your home") {
                ForEach(list.nearby) { day in
                    CrewDayNearbyRow(day: day) { open(.crewDay(.invitation(code: day.code, via: .nearby))) }
                }
            }
            .crewDaySection(.trailing, 3)
        }
        if !list.past.isEmpty { visits("Past", list.past).crewDaySection(.trailing, 4) }
        if !isNew {
            CrewDayIconButton(title: "Ask for a day", icon: .plus) { ask() }
                .accessibilityIdentifier("crewDay.mine.ask")
                .crewDaySection(.leading, 5)
        }
    }

    private func group(_ title: String, @ViewBuilder _ rows: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayHeading(text: title)
            rows()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func visits(_ title: String, _ visits: [CrewDayVisitCardDTO]) -> some View {
        group(title) {
            ForEach(visits) { visit in CrewDayVisitRow(visit: visit) { open(.crewDay(.visit(id: visit.id))) } }
        }
    }

    private func requestCard(_ request: CrewDayRequestDTO) -> some View {
        CrewDayPanel(identifier: "crewDay.request") {
            Text("\(request.serviceLabel) on \(request.streetLabel)")
                .scaledFont(15.5, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            CrewDayWords(text: request.crew?.name ?? "Any local crew", isQuiet: true)
            // Reserved: that is what stands, and the street's own words ask for a yes to a day.
            if let reservation = request.reservation, reservation.isWaiting {
                CrewDayWords(text: reservation.title)
            } else {
                CrewDayChip(
                    text: request.statusText,
                    tone: request.offer != nil ? "good" : request.status == "no_crew" ? "neutral" : "info"
                )
                if let note = request.answerNote, !note.isEmpty { CrewDayWords(text: note) }
            }
            if let word = request.nextWord, !word.text.isEmpty { CrewDayWords(text: word.text, isQuiet: true) }
            // A server that has a page for it keeps every step there.
            if request.can != nil, request.offer == nil, request.status != "no_crew" {
                let live = request.offers.filter { $0.status == "pending" }.count
                if request.reservation?.isWaiting == true {
                    GhostButton(title: "Open this request") { openRequest(request.id) }.accessibilityIdentifier("crewDay.request.open")
                } else if let opened = request.openDaysTitle {
                    PrimaryButton(title: opened) { openRequest(request.id) }
                        .accessibilityIdentifier("crewDay.request.open")
                } else if live > 0 {
                    PrimaryButton(title: live == 1 ? "See the offer" : "Compare \(live) offers") { openRequest(request.id) }
                        .accessibilityIdentifier("crewDay.request.open")
                } else {
                    GhostButton(title: "Open this request") { openRequest(request.id) }.accessibilityIdentifier("crewDay.request.open")
                }
            } else if let offer = request.offer {
                PrimaryButton(title: "Check my price and share") { open(.crewDay(.invitation(code: offer.code, via: .request))) }
            } else {
                if request.status == "no_crew" { GhostButton(title: "Ask again") { ask() } }
                CrewDayQuietButton(
                    title: request.status == "requested" ? "Take back this request" : "Remove",
                    isBusy: model.withdrawing == request.id
                ) { leaving = request }
                    .accessibilityIdentifier("crewDay.request.withdraw")
            }
        }
    }

    private var firstTime: some View {
        CrewDayPanel(identifier: "crewDay.mine.empty") {
            VStack(spacing: Spacing.s3) {
                Icon(.calendarDays, size: 30, color: Theme.Color.appTextSecondary).accessibilityHidden(true)
                Text("One crew, several homes, one trip")
                    .scaledFont(17, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                Text("Ask a crew you like to spend a day on your street. Each home gets its own price and pays only for its own work.")
                    .scaledFont(14.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                PrimaryButton(title: "Ask for a day") { ask() }
                    .accessibilityIdentifier("crewDay.mine.ask")
            }
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity)
        }
    }
}
