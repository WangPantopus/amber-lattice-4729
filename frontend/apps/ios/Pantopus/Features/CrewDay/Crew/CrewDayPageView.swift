//
//  CrewDayPageView.swift
//  Pantopus
//
//  One Crew Day for its crew: the next stop, the route, what needs an answer, the money, and what they can do about the
//  day. A home opens beside it where both fit, and over it on a phone.
//

import SwiftUI

struct CrewDayPageView: View {
    static let top = "crewDay.day.top"

    @State private var model: CrewDayPageModel
    private let onBack: @MainActor () -> Void
    private let open: CrewDayOpen

    init(
        businessId: String,
        dayId: String,
        homeId: String?,
        opens: CrewDayDayOpening? = nil,
        onBack: @escaping @MainActor () -> Void,
        open: @escaping CrewDayOpen
    ) {
        _model = State(initialValue: CrewDayPageModel(businessId: businessId, dayId: dayId, opens: opens, homeId: homeId))
        self.onBack = onBack
        self.open = open
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: works ? "My route" : "Crew Day", onBack: onBack, action: edit, scalesType: true)
            if let day = model.day {
                ListBesideDetail(
                    opened: $model.opened,
                    hasRows: hasHomes(day),
                    isNew: !hasHomes(day),
                    onItemChanged: reload,
                    list: { beside in
                        ScrollViewReader { proxy in
                            CrewDayColumns(onRefresh: model.load) { sections(day, beside: beside) }
                                // What a stop became stands at the top, wherever the page was; so do homes that need another day.
                                .onChange(of: model.late) { _, now in
                                    if now != nil { withAnimation { proxy.scrollTo(Self.top, anchor: UnitPoint(x: 0.5, y: 0.05)) } }
                                }
                                .onChange(of: unsent) { was, now in
                                    if now > was { withAnimation { proxy.scrollTo(Self.top, anchor: UnitPoint(x: 0.5, y: 0.05)) } }
                                }
                        }
                    },
                    detail: { home in
                        CrewDayHomeView(homeId: home.homeId, opens: home.opens, hidesMoney: works) { model.opened = nil }
                    },
                    placeholder: {
                        BesideListNote(icon: .home, title: "Homes", line: "Pick a home to see it here.", counts: [
                            .init(label: "Spots taken", value: day.card.committed),
                            .init(label: "Waiting for you", value: day.card.needsReply)
                        ])
                    }
                )
            } else {
                CrewDayUnreadPage(dayId: model.dayId, phase: model.phase, gone: "This Crew Day isn't available") {
                    guard model.canReadKeptWork else { return }
                    model.writing = CrewDayWriting(work: $0)
                } onStop: {
                    if model.canReadKeptWork { model.isStopping = true }
                } retry: { await model.load() }
            }
        }
        .onAppear { model.workStart.show() }
        .onDisappear { model.workStart.leave() }
        .onChange(of: model.opened) { _, _ in model.workStart.moved() }
        .readsAgain(every: .seconds(30)) { if model.sheet == nil { await model.load() } else { await model.check() } }
        .onReceive(NotificationCenter.default.publisher(for: .crewDaysChanged)) { _ in Task { await model.load() } }
        .onReceive(NotificationCenter.default.publisher(for: CrewDayAccessLoss.notification)) { note in
            if let refusal = note.object as? CrewDayAccessLoss { model.closeIfAffected(refusal) }
        }
        .onChange(of: AuthManager.shared.requestSessionGeneration) { _, _ in model.clearPage() }
        .onChange(of: CrewDayReports.shared.account) { _, _ in model.clearPage() }
        .crewDayToast($model.toast)
        .calendarReview(model.calendarReview, enabled: model.sheet == nil)
        .sheet(item: $model.sheet) { sheet in
            if let day = model.day {
                CrewDayPageSheet(sheet: sheet, day: day, model: model, open: open)
                    .calendarReview(model.calendarReview)
                    .environment(\.mainButtonKind, .business)
            }
        }
        .sheet(item: $model.problemHome) { home in
            CrewDayProblemSheet(home: home, dayId: model.dayId, onClose: { model.problemHome = nil }, onPick: { picked in
                model.problemHome = nil
                openHome(home, beside: model.opened != nil || WideLayout.isBigScreen, opens: picked)
            })
        }
        // Straight from the route, which knows all a report needs: the stop's own page can't be read without signal.
        .sheet(item: $model.writing) { writing in
            CrewDayFinishSheet(
                work: writing.work,
                isLate: writing.home?.isAfterItsDay(in: model.day?.offer.timezone) == true,
                onUnfinished: unfinished(writing.home)
            ) {
                model.writing = nil
            }
        }
        .crewDayStopping($model.isStopping, dayId: model.dayId)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.day")
        .opensCrewDayAsk()
    }

    /// Whoever isn't on the route any more has nothing to pick, and reads no counts of its homes.
    private func hasHomes(_ day: CrewDayDetailDTO) -> Bool {
        day.hasRouteAccess && day.groups.contains { !$0.homes.isEmpty }
    }

    /// The reader works the route and doesn't run the day.
    private var works: Bool {
        model.day.map { !$0.canEdit } ?? false
    }

    private var edit: ContentDetailTopBarAction? {
        guard let day = model.day, day.canEdit, !day.editableFields.isEmpty else { return nil }
        return ContentDetailTopBarAction(icon: .pencil, accessibilityLabel: "Edit this day") {
            Task { @MainActor in open(.crewDay(.editDay(businessId: model.businessId, dayId: model.dayId))) }
        }
    }

    /// Something is left at the stop: its conversation, instead of a report.
    private func unfinished(_ home: CrewDayHomeDTO?) -> (@MainActor () -> Void)? {
        guard let home else { return nil }
        return {
            model.writing = nil
            openHome(home, beside: model.opened != nil || WideLayout.isBigScreen, opens: .messages)
        }
    }

    /// Stops of this day that the server doesn't have yet.
    private var unsent: Int {
        let stops = CrewDayReports.shared.stops
        return stops.mine.filter { $0.dayId == model.dayId && stops.canSend($0) }.count
    }

    private func reload() {
        Task { @MainActor in await model.load() }
    }

    private func openHome(_ home: CrewDayHomeDTO, beside: Bool, opens: CrewDayHomeOpening? = nil) {
        guard let day = model.day, day.hasRouteAccess else { return }
        let homes = day.groups.flatMap(\.homes) + day.routes.flatMap { $0.stops + $0.offRoute }
        guard homes.contains(home) else { return }
        model.workStart.moved()
        if opens == .report {
            let asked = model.day?.offer.included ?? []
            model.writing = CrewDayWriting(
                work: .init(home, dayId: model.dayId, asked: asked),
                home: home
            )
        } else if beside {
            let turn = (model.opened?.turn ?? 0) + (opens == nil ? 0 : 1)
            model.opened = .init(homeId: home.id, opens: opens, turn: turn)
        } else {
            open(.crewDay(.crewHome(homeId: home.id, opens: opens, hidesMoney: works)))
        }
    }

    // MARK: The sections

    @ViewBuilder
    private func sections(_ day: CrewDayDetailDTO, beside: Bool) -> some View {
        if works {
            CrewDayRouteSections(day: day, model: model, chosen: model.opened?.homeId) { openHome($0, beside: beside, opens: $1) }
        } else {
            runs(day, beside: beside)
        }
    }

    /// The day for those who run it.
    @ViewBuilder
    private func runs(_ day: CrewDayDetailDTO, beside: Bool) -> some View {
        header(day).id(Self.top).crewDaySection(.leading, 0)
        let homes = day.routes.flatMap(\.stops)
        if CrewDayKeptReports.any(dayId: day.id, homes: homes) {
            CrewDayKeptReports(dayId: day.id, homes: homes).crewDaySection(.leading, 0)
        }
        if !model.needAnotherDay.isEmpty {
            CrewDayLateHomes(words: model.late?.text, homes: model.needAnotherDay) { openHome($0, beside: beside, opens: $1) }
                .crewDaySection(
                    .leading,
                    0
                )
        }
        ForEach(model.stopped) { home in
            CrewDayStoppedStop(home: home, model: model) { openHome(home, beside: beside, opens: $0) }.crewDaySection(.leading, 0)
        }
        if model.sheet == nil, let words = model.problemElsewhere { CrewDayProblemNote(text: words).crewDaySection(.leading, 1) }
        if let next = model.nextStop {
            CrewDayNextStop(home: next, model: model) { openHome(next, beside: beside, opens: $0) }
                .id("\(next.id) \(next.state.label)")
                .crewDaySection(.leading, 1)
        }
        state(day).crewDaySection(.leading, 2)
        if model.isOnDay, let route = model.route, route.total + route.offRoute.count > 0 {
            CrewDayRouteSection(day: day, route: route, model: model, chosen: model.opened?.homeId) { openHome($0, beside: beside) }
                .crewDaySection(.leading, 3)
        }
        ForEach(Array(model.groups.enumerated()), id: \.element.id) { index, group in
            CrewDayGroupSection(group: group, date: day.offer.serviceDate, chosen: model.opened?.homeId) { openHome($0, beside: beside) }
                .crewDaySection(.leading, 4 + index)
        }
        if isWaitingForHomes(day), day.takesHomes { noHomes(day).crewDaySection(.leading, 20) }
        if let time = model.route?.timeLeft {
            CrewDayRouteTime(
                time: time,
                dateText: day.routes.count > 1 ? model.route?.dateText : nil,
                takesHomes: day.takesHomes,
                showsCards: day.canEdit
            )
                .crewDaySection(.trailing, 20)
        }
        if let money = day.money, !isOff(day) || money.hasMoved { CrewDayMoneyCard(money: money, isOn: day.offer.confirmed || isOff(day)) {
            open(.crewDay(.statement(businessId: model.businessId, dayId: day.id)))
        }
        .crewDaySection(.trailing, 21)
        }
        if !day.credits.isEmpty {
            CrewDayPanel(title: "Credits for homes") {
                ForEach(Array(day.credits.enumerated()), id: \.offset) { _, credit in
                    CrewDayCreditNotice(credit: credit, showsBonus: day.money != nil)
                }
            }
            .crewDaySection(.trailing, 21)
        }
        facts(day).crewDaySection(.trailing, 22)
        if let team = day.team { CrewDayDayTeam(team: team).crewDaySection(.trailing, 22) }
        if let walkUps = day.walkUps, !isOff(day), walkUps.canChange || (day.canEdit && walkUps.why != nil) {
            CrewDayWalkUps(day: day, walkUps: walkUps, model: model).crewDaySection(.trailing, 22)
        }
        if ["open", "in_progress"].contains(day.status) {
            CrewDayAskLine(
                dayId: day.id,
                question: day.money == nil ? "What is this day waiting for?" : "What's missing, and is it worth it?"
            )
            .crewDaySection(.trailing, 22)
        }
        CrewDayDaySteps(day: day, model: model, open: open).crewDaySection(.trailing, 23)
    }

    /// Nothing is planned on it any more.
    private func isOff(_ day: CrewDayDetailDTO) -> Bool {
        day.status == "cancelled" || day.card.state.key == "called_off"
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
            if day.can.share, !isWaitingForHomes(day), day.takesHomes {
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
                CrewDayProgress(day.card, minHomes: day.offer.minHomes)
            }
            if model.sheet == nil, model.problemAt == nil,
               model.problemKey != CrewDayWalkUps.key { CrewDayProblemNote(text: model.problem) }
            if let closed = closedLine(day) { CrewDayQuietLine(icon: .info, text: closed) }
            if day.can.open {
                CrewDayPanel(title: "What homes will see") {
                    CrewDayOfferPreview(offer: .init(day))
                }
                if CrewDayOfferPreview.Offer(day).feePct != nil {
                    CrewDayPanel(title: "Only you see this") { CrewDayKeeps(offer: .init(day)) }
                }
                CrewDayOpening(day: day, model: model)
            }
            if let homes = day.confirmHomes, model.canAskToConfirm {
                let title = "Confirm with \(CrewDayCount.homes(homes))"
                PrimaryButton(title: day.confirmWith?.button ?? title) { model.open(.confirm) }
                    .accessibilityIdentifier("crewDay.day.confirm")
                if let fixing = day.confirmWith?.fixingText, !state.body.contains(fixing) { CrewDayWords(text: fixing, isQuiet: true) }
            }
            // Homes that moved again by themselves count for none of the three.
            if let rain = day.rain, rain.accepted + rain.waiting + rain.declined > 0 {
                CrewDayPanel(title: "Answers to the new dates", identifier: "crewDay.day.rain") {
                    FittingColumns(minimum: 90, most: 3, spacing: Spacing.s2) {
                        CrewDayChip(text: "\(rain.accepted) accepted", tone: "good")
                        CrewDayChip(text: "\(rain.waiting) waiting", tone: "warn")
                        CrewDayChip(text: "\(rain.declined) declined")
                    }
                    CrewDayWords(text: "Homes answer by \(rain.deadlineText). No answer releases that spot, free.", isQuiet: true)
                    if let go = day.couldGo, !go.text.isEmpty { CrewDayQuietLine(icon: .calendar, text: go.text) }
                }
            } else if let go = day.couldGo, !go.text.isEmpty {
                CrewDayPanel(title: "Homes that need another day", identifier: "crewDay.day.couldGo") { CrewDayWords(text: go.text) }
            }
        }
    }

    /// Why the day takes no new homes, unless the card above it or what was just refused says so already.
    private func closedLine(_ day: CrewDayDetailDTO) -> String? {
        guard day.canEdit, model.problem == nil, let closed = day.paidRoutes?.closedText else { return nil }
        let state = day.card.state
        return !state.title.isEmpty && closed.hasPrefix(state.title) || state.body.contains(closed) ? nil : closed
    }

    /// Open and still without a home: sharing it is the page's main button then.
    private func isWaitingForHomes(_ day: CrewDayDetailDTO) -> Bool {
        day.status == "open" && !day.groups.contains { !$0.homes.isEmpty }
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
}

extension CrewDayPageView {
    /// Only a day that waits for enough homes says how many; a guaranteed one goes ahead even before it opens.
    private func goesAhead(_ offer: CrewDayOfferDTO) -> String {
        guard !offer.confirmed, let needed = offer.minHomes, needed > 0 else { return "Yes" }
        return "With \(CrewDayCount.homes(needed)), by \(offer.decideByText ?? "")"
    }
}

extension CrewDayPageView {
    private func facts(_ day: CrewDayDetailDTO) -> some View {
        CrewDayPanel(title: "This day") {
            CrewDayRows(rows: factRows(day))
            if let mix = day.form.mix?.text { CrewDayWords(text: mix, isQuiet: true) }
            if day.canEdit { CrewDaySavingsWaiting(prices: day.offer.priceOptions) }
            if day.canEdit, !day.can.open, let tax = day.form.taxText { CrewDayWords(text: tax, isQuiet: true) }
            if let note = day.addressNoteText { CrewDayQuietLine(icon: .info, text: note) }
        }
        .task(id: day.assignedUserIds) {
            if day.canEdit, !day.assignedUserIds.isEmpty { await model.readTeam(quietly: true) }
        }
    }

    private func factRows(_ day: CrewDayDetailDTO) -> [CrewDayRows.Row] {
        let spots = "\(day.card.committed) of \(day.capacity) filled"
        var rows = [CrewDayRows.Row(label: "Spots", value: spots, under: day.form.places?.text)]
        // Not of a day that was called off, nor of one that isn't sure yet.
        if day.status != "cancelled", !["called_off", "unsure"].contains(day.card.state.key) { rows.append(.init(
            label: "Goes ahead",
            value: goesAhead(day.offer)
        )) }
        if let standing = day.publicStanding, !standing.label.isEmpty {
            // The same sentence isn't said again where the page has it already.
            let isSaid = standing.text.isEmpty || day.card.state.body.contains(standing.text) || standing.text == closedLine(day)
            rows.append(.init(label: "Homes read", value: standing.label, under: isSaid ? nil : standing.text))
        }
        rows.append(.init(label: "Booking closes", value: day.offer.bookingClosesText))
        if let rain = day.offer.rainDate {
            rows.append(.init(label: "Rain date", value: "\(rain.dateText), \(rain.windowText)", under: day.rainCheck?.text))
        }
        if day.canEdit, day.status != "cancelled", let names = model.workers(of: day) {
            rows.append(.init(label: "Works the route", value: names))
        }
        rows.append(.init(label: "Found by", value: day.discoverable ? "Link and people nearby" : "Link only"))
        rows.append(.init(label: "Invitation opened", value: CrewDayCount.times(day.invitationsOpened)))
        return rows
    }
}

/// Opening a day for booking. One that somebody else prepared can still be without a word about its tax: the crew says it here.
private struct CrewDayOpening: View {
    let day: CrewDayDetailDTO
    let model: CrewDayPageModel
    @State private var isNotTaxed = false
    @State private var pressed = false

    /// Only a server that asks for it sends the word at all.
    private var asks: Bool {
        day.form.notTaxed == false && day.form.taxRateBp == 0
    }

    var body: some View {
        VStack(spacing: Spacing.s3) {
            if asks {
                CrewDayChoice(
                    title: "This work isn't taxed",
                    detail: day.form.taxText,
                    isBox: true,
                    isMissing: pressed && !isNotTaxed,
                    isOn: isNotTaxed
                ) { isNotTaxed.toggle() }
                    .accessibilityIdentifier("crewDay.day.notTaxed")
                if pressed, !isNotTaxed {
                    CrewDayProblemNote(text: "Tick that this work isn't taxed, or edit the day to enter the sales tax inside your prices.")
                }
            } else if let tax = day.form.taxText {
                CrewDayWords(text: tax, isQuiet: true)
            }
            PrimaryButton(
                title: day.status == "awaiting_crew" ? "Approve and open" : "Open for booking",
                isLoading: model.busy == "open"
            ) {
                pressed = true
                guard !asks || isNotTaxed else { return }
                await model.run("open", CrewDayCrewEndpoints.open(day: day.id, notTaxed: asks)) { _ in
                    "Your Crew Day is open. Share the link."
                }
            }
            .accessibilityIdentifier("crewDay.day.open")
        }
        .environment(\.mainButtonKind, .business)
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
