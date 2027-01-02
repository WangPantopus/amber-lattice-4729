//
//  CrewDayRequestView.swift
//  Pantopus
//
//  A day somebody on the street asked for. The home that asked and the homes that joined read where it stands and compare
//  offers; a neighbor reads that somebody wants this work, and may join. Joining and choosing book nothing.
//

import SwiftUI

struct CrewDayRequestView: View {
    @State private var model: CrewDayRequestModel
    @State private var asksToEnd = false
    @State private var isChanging = false
    /// The ended reservation whose note was closed: it stays closed.
    @AppStorage("crewDay.closedReservation") private var closedReservation = ""
    private let onBack: @MainActor () -> Void
    private let open: CrewDayOpen

    init(requestId: String, onBack: @escaping @MainActor () -> Void, open: @escaping CrewDayOpen) {
        _model = State(initialValue: CrewDayRequestModel(id: requestId))
        self.onBack = onBack
        self.open = open
    }

    private var title: String {
        switch model.phase.value?.role {
        case "nearby": "Interested nearby"
        case "joined": "A day you joined"
        default: "Your request"
        }
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: title, onBack: onBack, action: nil, scalesType: true)
            switch model.phase.value?.page {
            case let .mine(request):
                CrewDayColumns(onRefresh: model.load) { sections(request) }
            case let .nearby(request):
                CrewDayNearbyInterest(request: request, model: model)
            case nil:
                CrewDayPhaseNote(phase: model.phase, gone: "This request isn't open any more") { await model.load() }
            }
        }
        .readsAgain(every: .seconds(45)) { await model.load() }
        .crewDayToast($model.toast)
        .onChange(of: model.isOver) { _, isOver in if isOver { onBack() } }
        .sheet(isPresented: $isChanging) {
            if let request = model.request { CrewDayRequestChangeSheet(request: request, model: model) { isChanging = false } }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.requestPage")
    }

    // MARK: The home that asked, or one that joined

    @ViewBuilder
    private func sections(_ request: CrewDayRequestDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text([request.serviceLabel, request.monthsText].compactMap { $0 }.joined(separator: ", "))
                .scaledFont(24, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            // Where a day opened this home may have reserved already.
            CrewDayWords(
                text: request.openDays.isEmpty && !stands(request) ? "\(request.streetLabel). Interested, not booked." : request
                    .streetLabel,
                isQuiet: true
            )
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .crewDaySection(.leading, 0)
        if let reservation = request.reservation { reserved(reservation, request.id) }
        // While it stands the reservation says it all; the street's own words ask for a yes to a day.
        if !stands(request) { state(request).crewDaySection(.leading, 1) }
        if let no = request.lastNo, !no.text.isEmpty {
            CrewDayPanel(identifier: "crewDay.request.lastNo") {
                CrewDayWords(text: no.text)
                if let note = no.note, !note.isEmpty { CrewDayWords(text: "\u{201C}\(note)\u{201D}", isQuiet: true) }
            }
            .crewDaySection(.leading, 1)
        }
        next(request).crewDaySection(.leading, 2)
        if !request.otherWays.isEmpty {
            CrewDayOtherWays(request: request, model: model, open: open).crewDaySection(.leading, 2)
        }
        if let word = request.nextWord, !word.text.isEmpty {
            CrewDayQuietLine(icon: .clock, text: word.text)
                .frame(maxWidth: .infinity, alignment: .leading)
                .crewDaySection(.leading, 2)
        }
        if !request.steps.isEmpty, !isWaiting(request) {
            CrewDayPanel(title: "What happened", identifier: "crewDay.steps") { CrewDayStepList(steps: request.steps) }
                .crewDaySection(.trailing, 3)
        }
        if request.homesText != nil || request.can?.showNeighbors == true { nearby(request).crewDaySection(.trailing, 4) }
        end(request).crewDaySection(.trailing, 5)
    }

    private func state(_ request: CrewDayRequestDTO) -> some View {
        let isGood = request.offer != nil || !live(request).isEmpty || !request.openDays.isEmpty
        let said = pooled(request) ?? (request.statusText, request.answerNote ?? "")
        return CrewDayStateCard(
            tone: isGood ? "good" : request.status == "no_crew" ? "neutral" : "info",
            title: said.title,
            words: said.words,
            deadline: request.endsText
        )
    }

    /// Where the street shares its offers: this home's visit first, then a day that opened, then what it can say.
    private func pooled(_ request: CrewDayRequestDTO) -> (title: String, words: String)? {
        guard request.pool != nil else { return nil }
        let days = request.openDays
        if let visit = days.first(where: { $0.openDay?.bookingId != nil }) {
            return ("You've reserved", "\(visit.crew?.name ?? "The crew"), \(visit.dateText). Your visit has its own page.")
        }
        if let day = days.first {
            return (
                days.count == 1 ? "\(day.crew?.name ?? "A crew") opened \(day.dateText)" : "\(days.count) days are open",
                "Check the work and the total, and reserve if you like."
            )
        }
        guard request.offers.contains(where: { $0.can?.works == true }) else { return nil }
        return (request.statusText, "Say which days work for you, as many as you like.")
    }

    private func isWaiting(_ request: CrewDayRequestDTO) -> Bool {
        request.reservation?.isWaiting == true
    }

    /// Reserved, with a visit by now or without.
    private func stands(_ request: CrewDayRequestDTO) -> Bool {
        (request.reservation?.status ?? "ended") != "ended"
    }

    @ViewBuilder
    private func reserved(_ reservation: CrewDayRequestDTO.Reservation, _ requestId: String) -> some View {
        if reservation.status != "ended" {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if let last = model.mine?.lastText, !last.isEmpty { CrewDayQuietLine(icon: .info, text: last) }
                CrewDayStateCard(tone: reservation.bookingId == nil ? "info" : "good", title: reservation.title, words: reservation.text) {
                    if let visit = reservation.bookingId {
                        PrimaryButton(title: "Open my visit") { open(.crewDay(.visit(id: visit))) }
                            .accessibilityIdentifier("crewDay.request.visit")
                    } else {
                        GhostButton(title: "See your reservation") { open(.crewDay(.reservation(requestId: requestId))) }
                            .accessibilityIdentifier("crewDay.request.reservation")
                    }
                }
            }
            .crewDaySection(.leading, 1)
        } else if reservation.id != closedReservation {
            CrewDayPanel(identifier: "crewDay.request.reservationEnded") {
                HStack(alignment: .top, spacing: Spacing.s3) {
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        Text(reservation.title)
                            .scaledFont(15, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                        if let text = reservation.text, !text.isEmpty { CrewDayWords(text: text, isQuiet: true) }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Button { closedReservation = reservation.id } label: {
                        Icon(.x, size: 16, color: Theme.Color.appTextSecondary).hitArea().pointerHighlight()
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Close")
                    .accessibilityIdentifier("crewDay.request.reservationEnded.close")
                }
            }
            .crewDaySection(.leading, 1)
        }
    }

    private func live(_ request: CrewDayRequestDTO) -> [CrewDayProposalDTO] {
        request.offers.filter { ["pending", "chosen"].contains($0.status) }
    }

    /// What helps now, the most useful first.
    @ViewBuilder
    private func next(_ request: CrewDayRequestDTO) -> some View {
        let live = live(request)
        VStack(spacing: Spacing.s3) {
            CrewDayProblemNote(text: model.problem)
            if let visit = request.offer?.bookingId {
                // Reserved on the day that opened: the page leads to the visit, not to a price.
                PrimaryButton(title: "Open my visit") { open(.crewDay(.visit(id: visit))) }
                    .accessibilityIdentifier("crewDay.request.visit")
            } else if let day = request.offer {
                PrimaryButton(title: "Check my price") { open(.crewDay(.invitation(code: day.code, via: .request))) }
                    .accessibilityIdentifier("crewDay.request.price")
            } else if isWaiting(request) {
                if !model.offers(of: request).isEmpty {
                    GhostButton(title: "Other offers on your street") { open(.crewDay(.offers(requestId: request.id))) }
                        .accessibilityIdentifier("crewDay.request.offers")
                }
            } else if let visit = request.reservedVisit {
                // The reservation's own card leads there already.
                if request.reservation?.bookingId != visit {
                    PrimaryButton(title: "Open my visit") { open(.crewDay(.visit(id: visit))) }
                        .accessibilityIdentifier("crewDay.request.visit")
                }
                GhostButton(title: "See the days on your street") { open(.crewDay(.offers(requestId: request.id))) }
                    .accessibilityIdentifier("crewDay.request.offers")
            } else if !request.offers.isEmpty {
                PrimaryButton(title: request.openDaysTitle ?? offersTitle(live.count)) {
                    open(.crewDay(.offers(requestId: request.id)))
                }
                .accessibilityIdentifier("crewDay.request.offers")
            }
            if request.can?.stillRight == true {
                PrimaryButton(title: "It's still right", isLoading: model.busy == "still_right") {
                    await model.change("still_right", .init(stillRight: true), done: "Thanks. Crews hear about it now.")
                }
                .accessibilityIdentifier("crewDay.request.stillRight")
            }
            if request.can?.renew == true {
                PrimaryButton(title: "Keep it open", isLoading: model.busy == "renew") {
                    await model.change("renew", .init(renew: true), done: "Kept open.")
                }
                .accessibilityIdentifier("crewDay.request.renew")
            }
            if request.can?.askOthers == true, !request.offersWay(.askOthers) {
                PrimaryButton(title: "Ask other local crews too", isLoading: model.busy == "ask_others") {
                    await model.change("ask_others", .init(askOthers: true))
                }
                .accessibilityIdentifier("crewDay.request.askOthers")
            }
            if request.status == "requested", !request.joined {
                CrewDayIconButton(title: "Change what I need", icon: .pencil) { isChanging = true }
                    .accessibilityIdentifier("crewDay.request.change")
            }
            if request.status == "no_crew" {
                GhostButton(title: "Ask again") { open(.crewDay(.ask(businessId: nil, crewName: nil))) }
            }
        }
    }

    private func offersTitle(_ live: Int) -> String {
        switch live {
        case 0: "See the ended offers"
        case 1: "See the offer"
        default: "Compare \(live) offers"
        }
    }

    private func nearby(_ request: CrewDayRequestDTO) -> some View {
        CrewDayPanel(title: "Nearby", identifier: "crewDay.request.nearby") {
            if let homes = request.homesText {
                CrewDayWords(text: "\(homes) near \(request.streetLabel) are interested. Each decides alone.")
            }
            if request.can?.showNeighbors == true {
                CrewDayChoice(
                    title: "Let neighbors see that a home nearby is interested",
                    detail: "Never your name, address or number.",
                    isBox: true,
                    isOn: request.neighbors
                ) { Task { await model.change("neighbors", .init(neighbors: !request.neighbors)) } }
                    .disabled(model.busy != nil)
                    .accessibilityIdentifier("crewDay.request.neighbors")
            }
        }
    }

    @ViewBuilder
    private func end(_ request: CrewDayRequestDTO) -> some View {
        let leaves = request.can?.leave == true
        let waits = request.status == "requested"
        if isWaiting(request), leaves || request.can?.withdraw == true {
            CrewDayWords(
                text: "To \(leaves ? "leave this" : "take back your request"), leave your reservation first.",
                isQuiet: true
            )
        } else if leaves || request.can?.withdraw == true || (request.status == "no_crew" && !request.joined) {
            CrewDayQuietButton(
                title: leaves ? "Leave this" : waits ? "Withdraw my request" : "Remove it from my list",
                isBusy: model.busy == "end"
            ) { asksToEnd = true }
                .accessibilityIdentifier("crewDay.request.end")
                .confirmationDialog(
                    leaves ? "Leave this request?" : waits ? "Withdraw your request?" : "Remove it from your list?",
                    isPresented: $asksToEnd,
                    titleVisibility: .visible
                ) {
                    Button(leaves ? "Leave" : waits ? "Withdraw" : "Remove", role: .destructive) {
                        Task {
                            await model.end(
                                "end",
                                leaves
                                    ? CrewDayEndpoints.leave(request: request.id, homeId: nil)
                                    : CrewDayEndpoints.withdraw(requestId: request.id)
                            )
                        }
                    }
                } message: {
                    if leaves {
                        Text("You won't hear about this day any more. Nothing was booked.")
                    } else if waits {
                        Text("If neighbors joined, it goes on for them without your note. You can ask again any time.")
                    } else {
                        Text("You can ask for a day again any time.")
                    }
                }
        }
    }
}

/// "Count me in": what a neighbor reads, never who asked or which house.
private struct CrewDayNearbyInterest: View {
    let request: CrewDayNearbyRequestDTO
    let model: CrewDayRequestModel
    /// Homes of theirs that don't join.
    @State private var left: Set<String> = []
    /// What each home says about itself: two of theirs needn't be alike.
    @State private var fits: [String: CrewDayFit] = [:]
    @Environment(\.dynamicTypeSize) private var typeSize

    /// Joining stays one tap: none of the questions above it has to be answered. At the accessibility text sizes it ends the
    /// page, which it would half cover.
    private var docks: Bool {
        request.myHomes.contains { !$0.joined } && !typeSize.isAccessibilitySize
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            CrewDayColumns(onRefresh: model.load) { sections }
            if docks {
                CrewDayDock {
                    CrewDayProblemNote(text: model.problem)
                    join
                }
            }
        }
        .hidesTabBar(docks)
    }

    /// Together: once one is in, the server shows this page as theirs, without the others.
    @ViewBuilder private var join: some View {
        if request.myHomes.count > 1 {
            PrimaryButton(title: "Count me in", isLoading: model.busy == "join", isEnabled: !joining.isEmpty) {
                await model.join(joining, fit: fit)
            }
            .accessibilityIdentifier("crewDay.interest.join")
        } else if let home = asked.first {
            PrimaryButton(title: "Count me in", isLoading: model.busy == home.id) { await toggle(home) }
                .accessibilityIdentifier("crewDay.interest.join")
        }
    }

    @ViewBuilder private var sections: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            CrewDayStreetPicture(street: request.areaText)
            Text(request.title)
                .scaledFont(24, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            CrewDayWords(text: request.joinedText ?? request.line)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .crewDaySection(.leading, 0)
        if request.myHomes.count > 1 {
            CrewDayPanel(identifier: "crewDay.interest.homes") {
                CrewDayWords(text: "Which of your homes?", isQuiet: true)
                ForEach(request.myHomes) { home in
                    let isOn = !left.contains(home.id)
                    CrewDayChoice(title: home.line, isBox: true, isOn: isOn) {
                        if isOn { left.insert(home.id) } else { left.remove(home.id) }
                    }
                    .disabled(model.busy != nil)
                    .accessibilityIdentifier("crewDay.interest.home")
                }
            }
            .crewDaySection(.leading, 1)
        }
        ForEach(asked) { home in
            CrewDayPanel(title: request.myHomes.count > 1 ? home.line : "About your home", identifier: "crewDay.interest.fit") {
                CrewDayFitQuestions(service: request.service, fit: Binding(get: { fit(home.id) }, set: { fits[home.id] = $0 }))
            }
            .disabled(model.busy != nil)
            .crewDaySection(.leading, 2)
        }
        CrewDayPanel(identifier: "crewDay.interest") {
            if !docks { CrewDayProblemNote(text: model.problem) }
            if request.myHomes.count == 1, let home = request.myHomes.first, home.joined {
                CrewDayQuietButton(title: "Leave this", isBusy: model.busy == home.id) { Task { await toggle(home) } }
                    .accessibilityIdentifier("crewDay.interest.leave")
            }
            if !docks { join }
            if !request.joined {
                CrewDayQuietButton(title: "Not interested", isBusy: model.busy == "dismiss") {
                    Task { await model.end("dismiss", CrewDayEndpoints.notInterested(request: request.id)) }
                }
                .disabled(model.busy != nil)
                .accessibilityIdentifier("crewDay.interest.dismiss")
            }
        }
        .crewDaySection(.leading, 3)
        VStack(alignment: .leading, spacing: Spacing.s3) {
            CrewDayQuietLine(icon: .eyeOff, text: "You never see which homes, and they never see yours.")
            CrewDayQuietLine(icon: .info, text: "Interest isn't a reservation. No card, no fee.")
            CrewDayQuietLine(icon: .mapPin, text: "Crews see the street, never your address.")
        }
        .crewDaySection(.trailing, 4)
    }

    /// The homes that would join now; one that is in has said its part.
    private var asked: [CrewDayNearbyRequestDTO.Home] {
        request.myHomes.filter { !$0.joined && !left.contains($0.id) }
    }

    private func fit(_ home: String) -> CrewDayFit {
        fits[home] ?? CrewDayFit()
    }

    private var joining: [String] {
        asked.map(\.id)
    }

    private func toggle(_ home: CrewDayNearbyRequestDTO.Home) async {
        if home.joined {
            await model.leave(homeId: home.id)
        } else {
            let step = CrewDayEndpoints.join(request: request.id, homeId: home.id, fit: fit(home.id))
            await model.run(home.id, step, done: "You're in. Nothing is booked.")
        }
    }
}

/// When, and what kind of home: what the home that asked can still change.
private struct CrewDayRequestChangeSheet: View {
    let request: CrewDayRequestDTO
    let model: CrewDayRequestModel
    let onClose: @MainActor () -> Void
    private let askedMonths: Set<String>
    @State private var months: Set<String>
    @State private var fit: CrewDayFit

    init(request: CrewDayRequestDTO, model: CrewDayRequestModel, onClose: @escaping @MainActor () -> Void) {
        self.request = request
        self.model = model
        self.onClose = onClose
        // A month that has passed has no pill any more, and isn't asked for again.
        let asked = Set(request.months).intersection(CrewDayAskModel.months.map(\.id))
        askedMonths = asked
        _months = State(initialValue: asked)
        _fit = State(initialValue: request.fit ?? CrewDayFit())
    }

    private var isChanged: Bool {
        months != askedMonths || fit != (request.fit ?? CrewDayFit())
    }

    var body: some View {
        CrewDaySheet(
            title: "Change what I need",
            holdsWork: isChanged,
            isBusy: model.busy != nil,
            detents: [.large],
            onClose: onClose
        ) {
            CrewDayMonths(months: $months)
            CrewDayFitQuestions(service: request.service, fit: $fit)
        } dock: {
            CrewDayProblemNote(text: model.problem)
            PrimaryButton(title: "Save", isLoading: model.busy == "change", isEnabled: isChanged) {
                let change = CrewDayRequestChange(
                    months: months == askedMonths ? nil : months.isEmpty ? ["any"] : months.sorted(),
                    fit: fit
                )
                if await model.run("change", CrewDayEndpoints.change(request: request.id, change), done: "Saved.") { onClose() }
            }
            .accessibilityIdentifier("crewDay.request.change.save")
        }
    }
}
