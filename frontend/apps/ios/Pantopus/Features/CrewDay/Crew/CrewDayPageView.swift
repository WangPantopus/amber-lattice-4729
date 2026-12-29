//
//  CrewDayPageView.swift
//  Pantopus
//
//  One Crew Day for its crew: the next stop, the route, what needs an answer, the money, and what they can do about the
//  day. A home opens beside it where both fit, and over it on a phone.
//

import SwiftUI

struct CrewDayPageView: View {
    /// A home open beside the day; `reports` opens "Report done" on it.
    private struct Opened: Hashable {
        let homeId: String
        var reports = false
        /// Asked again for the same home, after its report was closed: it opens again.
        var turn = 0
    }

    @State private var model: CrewDayPageModel
    @State private var opened: Opened?
    private let onBack: @MainActor () -> Void
    private let open: CrewDayOpen

    init(
        businessId: String,
        dayId: String,
        homeId: String?,
        onBack: @escaping @MainActor () -> Void,
        open: @escaping CrewDayOpen
    ) {
        _model = State(initialValue: CrewDayPageModel(businessId: businessId, dayId: dayId))
        _opened = State(initialValue: homeId.map { Opened(homeId: $0) })
        self.onBack = onBack
        self.open = open
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Crew Day", onBack: onBack, action: edit, scalesType: true)
            if let day = model.day {
                ListBesideDetail(
                    opened: $opened,
                    hasRows: day.groups.contains { !$0.homes.isEmpty },
                    isNew: !day.groups.contains { !$0.homes.isEmpty },
                    onItemChanged: reload,
                    list: { beside in
                        CrewDayColumns(onRefresh: model.load) { sections(day, beside: beside) }
                    },
                    detail: { home in
                        CrewDayHomeView(homeId: home.homeId, reports: home.reports) { opened = nil }
                    },
                    placeholder: {
                        BesideListNote(icon: .home, title: "Homes", line: "Pick a home to see it here.", counts: [
                            .init(label: "Reserved", value: day.card.committed),
                            .init(label: "Waiting for you", value: day.card.needsReply)
                        ])
                    }
                )
            } else {
                CrewDayKeptReports(dayId: model.dayId).padding(Spacing.s4)
                CrewDayPhaseNote(phase: model.phase, gone: "This Crew Day isn't available") { await model.load() }
            }
        }
        .readsAgain(every: .seconds(30)) { if model.sheet == nil { await model.load() } }
        .onReceive(NotificationCenter.default.publisher(for: .crewDaysChanged)) { _ in Task { await model.load() } }
        .crewDayToast($model.toast)
        .sheet(item: $model.sheet) { sheet in
            if let day = model.day {
                CrewDayPageSheet(sheet: sheet, day: day, model: model, open: open)
                    .environment(\.mainButtonKind, .business)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.day")
    }

    private var edit: ContentDetailTopBarAction? {
        guard let day = model.day, day.canEdit, !day.editableFields.isEmpty else { return nil }
        return ContentDetailTopBarAction(icon: .pencil, accessibilityLabel: "Edit this day") {
            Task { @MainActor in open(.crewDay(.editDay(businessId: model.businessId, dayId: model.dayId))) }
        }
    }

    private func reload() {
        Task { @MainActor in await model.load() }
    }

    private func openHome(_ home: CrewDayHomeDTO, beside: Bool, reports: Bool = false) {
        if beside {
            opened = Opened(homeId: home.id, reports: reports, turn: (opened?.turn ?? 0) + (reports ? 1 : 0))
        } else {
            open(.crewDay(.crewHome(homeId: home.id, reports: reports)))
        }
    }

    // MARK: The sections

    @ViewBuilder
    private func sections(_ day: CrewDayDetailDTO, beside: Bool) -> some View {
        header(day).crewDaySection(.leading, 0)
        if CrewDayKeptReports.any(dayId: day.id) { CrewDayKeptReports(dayId: day.id).crewDaySection(.leading, 0) }
        if let next = model.nextStop {
            CrewDayNextStop(home: next, model: model) { reports in openHome(next, beside: beside, reports: reports) }
                .id("\(next.id) \(next.state.label)")
                .crewDaySection(.leading, 1)
        }
        state(day).crewDaySection(.leading, 2)
        if model.isOnDay, let route = model.route, route.total + route.offRoute.count > 0 {
            CrewDayRouteSection(day: day, route: route, model: model, chosen: opened?.homeId) { openHome($0, beside: beside) }
                .crewDaySection(.leading, 3)
        }
        ForEach(Array(model.groups.enumerated()), id: \.element.id) { index, group in
            CrewDayGroupSection(group: group, chosen: opened?.homeId) { openHome($0, beside: beside) }
                .crewDaySection(.leading, 4 + index)
        }
        if day.status == "open", !day.groups.contains(where: { !$0.homes.isEmpty }) { noHomes(day).crewDaySection(.leading, 20) }
        if let money = day.money { CrewDayMoneyCard(money: money, isOn: day.offer.confirmed).crewDaySection(.trailing, 21) }
        facts(day).crewDaySection(.trailing, 22)
        CrewDayDaySteps(day: day, model: model, open: open).crewDaySection(.trailing, 23)
    }

    private func header(_ day: CrewDayDetailDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayChip(text: day.card.state.label, tone: day.card.state.tone)
            Text(day.offer.title)
                .scaledFont(24, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            CrewDayWhen(text: "\(day.offer.dateText), \(day.offer.windowText)")
            if day.can.share {
                CrewDayIconButton(title: "Share or print", icon: .qrCode) { model.open(.share) }
                    .accessibilityIdentifier("crewDay.day.share")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Where the day stands, and opening or confirming it.
    private func state(_ day: CrewDayDetailDTO) -> some View {
        let state = day.card.state
        return VStack(spacing: Spacing.s3) {
            CrewDayStateCard(tone: state.tone, title: state.title, words: state.body) {
                if state.key == "forming", let needed = day.offer.minHomes, needed > 0 {
                    CrewDayProgress(committed: min(day.card.committed, needed), needed: needed)
                }
            }
            if model.sheet == nil { CrewDayProblemNote(text: model.problem) }
            if day.can.open {
                CrewDayPanel(title: "What homes will see") {
                    CrewDayOfferPreview(offer: .init(day))
                }
                PrimaryButton(
                    title: day.status == "awaiting_crew" ? "Approve and open" : "Open for booking",
                    isLoading: model.busy == "open"
                ) {
                    await model.run("open", CrewDayCrewEndpoints.open(day: day.id)) { _ in "Your Crew Day is open. Share the link." }
                }
                .accessibilityIdentifier("crewDay.day.open")
            }
            if day.can.confirmEarly {
                PrimaryButton(title: "Confirm with \(CrewDayCount.homes(day.card.committed))") { model.open(.confirm) }
                    .accessibilityIdentifier("crewDay.day.confirm")
            }
            if let rain = day.rain {
                CrewDayPanel(title: "Answers to the new dates", identifier: "crewDay.day.rain") {
                    FittingColumns(minimum: 90, most: 3, spacing: Spacing.s2) {
                        CrewDayChip(text: "\(rain.accepted) accepted", tone: "good")
                        CrewDayChip(text: "\(rain.waiting) waiting", tone: "warn")
                        CrewDayChip(text: "\(rain.declined) declined")
                    }
                    CrewDayWords(text: "Homes answer by \(rain.deadlineText). No answer releases that spot, free.", isQuiet: true)
                }
            }
        }
    }

    private func noHomes(_ day: CrewDayDetailDTO) -> some View {
        CrewDayPanel(identifier: "crewDay.day.noHomes") {
            CrewDayHeading(text: "No homes yet")
            CrewDayWords(
                text: "Share the link or hang printed cards on the street."
                    + (day.invitationsOpened > 0 ? " The invitation was opened \(CrewDayCount.times(day.invitationsOpened))." : ""),
                isQuiet: true
            )
            PrimaryButton(title: "Share or print") { model.open(.share) }
        }
    }

    /// Only a day that waits for enough homes says how many; a guaranteed one goes ahead even before it opens.
    private func goesAhead(_ offer: CrewDayOfferDTO) -> String {
        guard !offer.confirmed, let needed = offer.minHomes, needed > 0 else { return "Yes" }
        return "With \(CrewDayCount.homes(needed)), by \(offer.decideByText ?? "")"
    }

    private func facts(_ day: CrewDayDetailDTO) -> some View {
        CrewDayPanel(title: "This day") { CrewDayRows(rows: factRows(day)) }
    }

    private func factRows(_ day: CrewDayDetailDTO) -> [CrewDayRows.Row] {
        var rows: [CrewDayRows.Row] = [.init(label: "Spots", value: "\(day.card.committed) of \(day.capacity) filled")]
        // A day that was called off goes nowhere.
        if day.status != "cancelled" { rows.append(.init(label: "Goes ahead", value: goesAhead(day.offer))) }
        rows.append(.init(label: "Booking closes", value: day.offer.bookingClosesText))
        rows.append(.init(label: "Found by", value: day.discoverable ? "Link and people nearby" : "Link only"))
        rows.append(.init(label: "Invitation opened", value: CrewDayCount.times(day.invitationsOpened)))
        return rows
    }
}

enum CrewDayCount {
    static func homes(_ count: Int) -> String {
        "\(count) \(count == 1 ? "home" : "homes")"
    }

    static func times(_ count: Int) -> String {
        "\(count) \(count == 1 ? "time" : "times")"
    }
}
