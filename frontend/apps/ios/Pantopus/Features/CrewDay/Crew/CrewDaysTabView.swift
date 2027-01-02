//
//  CrewDaysTabView.swift
//  Pantopus
//
//  Business Mode, Orders, Crew Days: what needs the crew first, then its days.
//

import SwiftUI

@Observable
@MainActor
final class CrewDaysTabModel {
    let businessId: String
    let season = CrewDaySeasonEntry()
    private(set) var phase = CrewDayPhase<CrewDayListDTO>.loading
    private(set) var isDeclining = false
    /// The offer being taken back.
    private(set) var withdrawing: String?
    /// This server has the page that helps to fill the coming days.
    private(set) var canGrow = false
    private var askedToGrow = false
    /// Set where this business may run several routes at once, so it has a page for its teams: their names by id.
    private(set) var teamNames: [String: String]?
    private var askedForTeams = false
    var showsCalendars = false
    private var readNumber = 0
    /// A step was refused. The next read says what may still be here, and without an answer nothing stays.
    private var isDoubted = false
    var problem: String?
    var toast: ToastMessage?

    init(businessId: String) {
        self.businessId = businessId
    }

    func load() async {
        readNumber += 1
        let number = readNumber
        do {
            let list: CrewDayListDTO = try await CrewDayReports.shared.current {
                try await APIClient.shared.request(CrewDayCrewEndpoints.list(businessId: businessId))
            }
            // An older answer never brings back what a newer one took away.
            guard number == readNumber else { return }
            isDoubted = false
            phase = .loaded(list)
            if let stops = list.myStops { CrewDayReports.shared.heard(stops, of: businessId, asked: CrewDayReports.shared.asked) }
            await season.look(businessId, available: true)
        } catch {
            guard number == readNumber, isDoubted || !(error is CancellationError) else { return }
            phase = .after(error, showing: isDoubted ? .loading : phase)
            await season.look(businessId, available: false)
        }
    }

    /// A pull reads the list, and asks for the teams again if their answer never came.
    func refresh() async {
        await load()
        await lookForTeams()
        await lookForCalendars()
    }

    /// Asked once: an older server doesn't know the page, and then there is no button for it.
    func lookForGrowing() async {
        guard !askedToGrow, let list = phase.value, !list.active.isEmpty else { return }
        askedToGrow = true
        let now: CrewDayGrowDTO? = try? await APIClient.shared.request(CrewDayCrewEndpoints.grow(businessId: businessId))
        canGrow = now != nil
    }

    /// Asked once: most businesses have one crew, and then there is no way in. Where there is one, the names are read again
    /// each time the list is, since a team may have been made or renamed meanwhile.
    func lookForTeams() async {
        guard phase.value?.canEdit == true, !askedForTeams || teamNames != nil else { return }
        askedForTeams = true
        do {
            let page: CrewDayTeamsDTO = try await APIClient.shared.request(CrewDayTeamEndpoints.teams(businessId: businessId))
            teamNames = page.on ? Dictionary(page.teams.map { ($0.id, $0.name) }) { first, _ in first } : nil
        } catch {
            // Refused (an older server): no teams here. No answer: what was read before stands, and it is asked again.
            if (error as? APIError)?.isPlainNo == true { teamNames = nil } else { askedForTeams = teamNames != nil }
        }
    }

    func withdraw(_ offer: CrewDayProposalDTO) async {
        guard withdrawing == nil else { return }
        withdrawing = offer.id
        defer { withdrawing = nil }
        do {
            _ = try await APIClient.shared.request(CrewDayCrewEndpoints.withdraw(offer: offer.id), as: CrewDayProposalAnswer.self)
            toast = ToastMessage(text: "Taken back.", kind: .success)
        } catch {
            if CrewDayErrors.deniesAccess(error) { isDoubted = true }
            toast = ToastMessage(text: CrewDayErrors.message(error), kind: .error)
        }
        await load()
    }

    func decline(_ street: CrewDayListDTO.Street, note: String) async -> Bool {
        isDeclining = true
        problem = nil
        defer { isDeclining = false }
        do {
            _ = try await APIClient.shared.request(CrewDayCrewEndpoints.decline(
                requestId: street.id, businessId: businessId, note: note
            ))
            toast = ToastMessage(text: street.anyCrew ? "It's off your list." : "We told them.", kind: .success)
            await load()
            return true
        } catch {
            problem = CrewDayErrors.message(error)
            if CrewDayErrors.deniesAccess(error) { isDoubted = true }
            let isLost = CrewDayErrors.leavesOpen(error)
            if isDoubted || isLost { await load() }
            // It arrived, and only its answer was lost: the street is off the list.
            guard isLost, let list = phase.value, !list.requests.contains(where: { $0.id == street.id }) else { return false }
            problem = nil
            return true
        }
    }
}

struct CrewDaysTabView: View {
    @State private var model: CrewDaysTabModel
    @State private var declining: CrewDayListDTO.Street?
    /// A report written where the route can't be read.
    @State private var writing: CrewDayWork?
    /// Stop, where the route can't be read.
    @State private var isStopping = false
    private let open: CrewDayOpen

    init(businessId: String, open: @escaping CrewDayOpen) {
        _model = State(initialValue: CrewDaysTabModel(businessId: businessId))
        self.open = open
    }

    var body: some View {
        Group {
            if let list = model.phase.value {
                CrewDayColumns(onRefresh: model.refresh) { sections(list) }
            } else {
                CrewDayUnreadPage(phase: model.phase, gone: "Crew Days aren't available here") {
                    writing = $0
                } onStop: {
                    isStopping = true
                } retry: { await model.load() }
            }
        }
        .readsAgain(every: .seconds(45)) {
            await model.load()
            await model.lookForGrowing()
            await model.lookForTeams()
            await model.lookForCalendars()
        }
        .onReceive(NotificationCenter.default.publisher(for: .crewDaysChanged)) { _ in Task { await model.load() } }
        .crewDayToast($model.toast)
        .onChange(of: model.phase.isRefused) { _, refused in if refused { declining = nil } }
        .sheet(item: $declining) { street in
            CrewDayDeclineStreetSheet(street: street, model: model) { declining = nil }
        }
        .sheet(item: $writing) { work in
            CrewDayFinishSheet(work: work) { writing = nil }
        }
        .crewDayStopping($isStopping)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.crewList")
    }

    /// Everything is there but payouts: enough to offer to a shared street, where both sides read that booking isn't open yet.
    private var isOnlyUnpaid: Bool {
        guard let list = model.phase.value, list.canEdit else { return false }
        return list.readiness.missing == ["set_up_payouts"] && list.readiness.documentsVerified == true
    }

    private func new(_ start: CrewDayStart) {
        open(.crewDay(.newDay(businessId: model.businessId, start: start)))
    }

    // MARK: The sections

    @ViewBuilder
    private func sections(_ list: CrewDayListDTO) -> some View {
        let isEmpty = list.needsYou.isEmpty && list.active.isEmpty && list.drafts.isEmpty && list.past.isEmpty
        let canMake = list.canEdit && list.readiness.ready
        if CrewDayKeptReports.any() { CrewDayKeptReports().crewDaySection(.leading, -1) }
        if let closed = list.paidRoutes?.closedText {
            CrewDayStateCard(tone: "info", title: "New paid bookings are closed", words: closed)
                .accessibilityIdentifier("crewDay.paidRoutes")
                .crewDaySection(.leading, 1)
        }
        if !list.readiness.ready, list.canEdit { notReady(list.readiness).crewDaySection(.leading, 1) }
        // What the crew has comes first, then homes looking for one, then making another day.
        needsYou(list, canMake: canMake)
        streets(list, canMake: canMake)
        if canMake, !isEmpty { gap.crewDaySection(.leading, 4) }
        if !list.active.isEmpty {
            // Above the days: a long list would hide it.
            if model.canGrow {
                CrewDayIconButton(title: "Grow my Crew Day", icon: .trendingUp) { open(.crewDay(.grow(businessId: model.businessId))) }
                    .accessibilityIdentifier("crewDay.grow.enter")
                    .crewDaySection(.leading, 4)
            }
            days("Open", list.active).crewDaySection(.leading, 4)
        }
        if !list.drafts.isEmpty { days("Drafts", list.drafts).crewDaySection(.leading, 4) }
        if model.teamNames != nil {
            CrewDayIconButton(title: "Teams", icon: .users) { open(.crewDay(.teams(businessId: model.businessId))) }
                .accessibilityIdentifier("crewDay.teams.enter")
                .crewDaySection(.trailing, 6)
        }
        if model.showsCalendars {
            CrewDayIconButton(title: "Calendars", icon: .calendar) { open(.crewDay(.calendars(businessId: model.businessId))) }
                .accessibilityIdentifier("crewDay.calendars.enter")
                .crewDaySection(.trailing, 6)
        }
        if model.season.allowed {
            CrewDayIconButton(title: "Season plan", icon: .fileText) { open(.crewDay(.season(businessId: model.businessId))) }
                .accessibilityIdentifier("crewDay.season.enter")
                .crewDaySection(.trailing, 6)
        }
        // A first day has its own two cards instead of the buttons.
        if list.canEdit { making(list, canMake: canMake && !isEmpty).crewDaySection(.trailing, 6) }
        over(list)
        if isEmpty, canMake { firstTime }
    }

    /// Enough homes say yes, and this crew can open its day: that waits for the crew like a home that wants an answer.
    private func isReady(_ offer: CrewDayProposalDTO?) -> Bool {
        offer?.canOpen == true && offer?.isEnough == true
    }

    /// What this crew still needs before it may offer. A server that doesn't say decides by itself.
    private func missing(_ list: CrewDayListDTO) -> String? {
        if list.readiness.canOffer ?? (list.readiness.documentsVerified != false) { return nil }
        return list.readiness.offerText ?? "You can send an offer once Pantopus has checked your documents."
    }

    @ViewBuilder
    private func needsYou(_ list: CrewDayListDTO, canMake: Bool) -> some View {
        let ready = list.requests.filter { isReady($0.myOffer) }
        if !ready.isEmpty || !list.needsYou.isEmpty {
            group("Needs you") {
                ForEach(ready) { street($0, canMake: canMake, missing: missing(list)) }
                ForEach(list.needsYou) { day in
                    CrewDayDayRow(day: day) { open(.crewDay(.crewDay(businessId: model.businessId, dayId: day.id))) }
                }
            }
            .crewDaySection(.leading, 3)
        }
    }

    @ViewBuilder
    private func streets(_ list: CrewDayListDTO, canMake: Bool) -> some View {
        let waiting = list.requests.filter { !isReady($0.myOffer) }
        if !waiting.isEmpty {
            group("Streets that want a crew") { ForEach(waiting) { street($0, canMake: canMake, missing: missing(list)) } }
                .crewDaySection(.trailing, 5)
        } else if list.requests.isEmpty, let note = list.requestsNote, !note.isEmpty {
            CrewDayPanel(identifier: "crewDay.streets.none") { CrewDayWords(text: note, isQuiet: true) }.crewDaySection(.trailing, 5)
        }
    }

    @ViewBuilder
    private func over(_ list: CrewDayListDTO) -> some View {
        if !list.past.isEmpty { days("Past", list.past).crewDaySection(.trailing, 7) }
        // A finished day stands among the open ones until its money is settled.
        if !list.past.isEmpty || (list.needsYou + list.active).contains(where: { $0.state.key == "wrapping_up" }) {
            CrewDayIconButton(title: "Results", icon: .barChart3) { open(.crewDay(.results(businessId: model.businessId))) }
                .accessibilityIdentifier("crewDay.results.open")
                .crewDaySection(.trailing, 7)
        }
    }

    /// The crew's first action: visits around the jobs it has.
    private var gap: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            PrimaryButton(title: CrewDayGap.title) { new(.remaining) }.accessibilityIdentifier("crewDay.fill")
            CrewDayWords(text: CrewDayGap.line, isQuiet: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func making(_ list: CrewDayListDTO, canMake: Bool) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if canMake {
                CrewDayIconButton(title: "Create a Crew Day", icon: .plus) { new(.blank) }.accessibilityIdentifier("crewDay.create")
            }
            CrewDayWords(
                text: "Serve several homes on one trip. For a customer new to you, Pantopus keeps \(list.feePct.formatted())% of the "
                    + "price before tax, card processing included. One who paid you before has another rate.",
                isQuiet: true
            )
        }
    }

    private func group(_ title: String, @ViewBuilder _ rows: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayHeading(text: title)
            rows()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func days(_ title: String, _ days: [CrewDayCardDTO]) -> some View {
        group(title) {
            ForEach(days) { day in
                CrewDayDayRow(day: day) { open(.crewDay(.crewDay(businessId: model.businessId, dayId: day.id))) }
            }
        }
    }

    private func notReady(_ readiness: CrewDayListDTO.Readiness) -> some View {
        CrewDayStateCard(
            tone: "warn",
            title: "Before you open a Crew Day",
            words: "Homes reserve with a card, so your page and payouts have to be ready first."
        ) {
            if readiness.missing.contains("publish_page") {
                CrewDayIconButton(title: "Publish your page", icon: .globe) { open(.publishPage(businessId: model.businessId)) }
            }
            if readiness.missing.contains("set_up_payouts") {
                CrewDayIconButton(title: "Set up payouts", icon: .landmark) { open(.payouts(businessId: model.businessId)) }
            }
        }
    }

    /// `missing`: what this crew needs before it may offer.
    private func street(_ street: CrewDayListDTO.Street, canMake: Bool, missing: String?) -> some View {
        CrewDayPanel(identifier: "crewDay.street") {
            VStack(alignment: .leading, spacing: 2) {
                Text("\(street.serviceLabel) on \(street.streetLabel), \(street.city)")
                    .scaledFont(15.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                CrewDayWords(text: "\(Self.months(street.months)). \(street.detail ?? "")", isQuiet: true)
                if let fit = street.fitText, !fit.isEmpty { CrewDayWords(text: fit, isQuiet: true) }
            }
            if let note = street.note, !note.isEmpty { CrewDayWords(text: "\u{201C}\(note)\u{201D}") }
            if let offer = street.myOffer { mine(offer, askedAgain: street.askedAgain) }
            let offers = canMake && street.canOffer && missing == nil
            // A shared street takes offers of a crew that can't be paid yet, too.
            if offers || (street.pool != nil && street.canOffer && isOnlyUnpaid) {
                PrimaryButton(title: street.myOffer == nil ? "Make an offer" : "Send a new offer") { new(.offer(requestId: street.id)) }
                    .accessibilityIdentifier("crewDay.street.offer")
            }
            if offers {
                GhostButton(title: "Open a day right away") { new(.request(id: street.id)) }.accessibilityIdentifier("crewDay.street.setUp")
            } else if canMake, street.myOffer == nil {
                if street.canOffer, let missing { CrewDayQuietLine(icon: .info, text: missing) }
                PrimaryButton(title: "Set up a day") { new(.request(id: street.id)) }.accessibilityIdentifier("crewDay.street.setUp")
            }
            // While an offer waits it is taken back or answered on its own card.
            if !["pending", "chosen"].contains(street.myOffer?.status ?? "") {
                CrewDayQuietButton(title: street.anyCrew ? "Not for us" : "Can't make it") {
                    model.problem = nil
                    declining = street
                }
                .accessibilityIdentifier("crewDay.street.decline")
            }
        }
    }

    /// This crew's offer to the street, and what it can still do about it.
    private func mine(_ offer: CrewDayProposalDTO, askedAgain: Bool) -> some View {
        // Enough homes said yes: that is the news, no longer that the offer was sent.
        let enough = isReady(offer) ? offer.worksText : nil
        // Homes that reserved and wait for this crew's yes come before everything else.
        let group = askedAgain ? nil : offer.group
        return CrewDayStateCard(
            tone: group != nil ? (group?.state == "short" ? "warn" : "info") : isReady(offer) ? "good" : offer.status == "chosen" && !offer
                .waitsForPantopus ? "warn" : [
                    "pending",
                    "chosen"
                ]
                .contains(offer.status) ? "info" : "neutral",
            title: askedAgain ? "They ask if you're still free" : group?.title ?? enough ?? offer.title ?? "Your offer",
            words: askedAgain ? "Your offer ended. A new one says yes." : group?.text ?? offer.text ?? "",
            deadline: group.flatMap { $0.short?.untilText ?? $0.answerByText }
        ) {
            let team = offer.teamId.flatMap { model.teamNames?[$0] }
            CrewDayWords(text: [offer.dateText, offer.windowText, team].compactMap(\.self).joined(separator: ", "), isQuiet: true)
            // On a street that shares its offers how many fit would be taken for how many said yes.
            if !offer.isPooled, let fits = offer.fitsText, !fits.isEmpty { CrewDayQuietLine(icon: .users, text: fits) }
            if offer.isPooled, offer.status == "pending" {
                if enough == nil { CrewDayQuietLine(icon: .thumbsUp, text: offer.worksText ?? CrewDayPooledWords.fewYet) }
                // Why it can't be opened; where it can, the button says enough.
                if !offer.canOpen, let text = offer.openText, !text.isEmpty { CrewDayQuietLine(icon: .info, text: text) }
                if let yes = offer.yesAhead, yes.given != nil { CrewDayQuietLine(icon: .clock, text: yes.text) }
            }
            if let reserved = offer.reserved.text, !reserved.isEmpty { CrewDayQuietLine(icon: .users, text: reserved) }
            let check: @MainActor () -> Void = { open(.crewDay(.calendarCheck(businessId: model.businessId, offerId: offer.id))) }
            if group != nil || offer.can?.confirm == true || isReady(offer) {
                PrimaryButton(title: offer.canOpen && group == nil ? "Open this day" : "Check your calendar") { check() }
                    .accessibilityIdentifier("crewDay.street.check")
            } else if offer.canOpen || (offer.waitsForPantopus && offer.can?.decline == true) {
                // Fewer than it needs said yes so far. Or its yes comes later, but its calendar and a no are there already.
                GhostButton(title: offer.canOpen ? "Open this day" : "Check your calendar") { check() }
                    .accessibilityIdentifier("crewDay.street.check")
            } else if offer.isPooled, offer.status == "pending", let yes = offer.yesAhead {
                // Nothing else leads to the offer's page yet, where the number is said and the yes can be taken back.
                GhostButton(title: yes.given == nil ? "Say yes now" : "See your offer") { check() }
                    .accessibilityIdentifier("crewDay.street.yesAhead")
            }
            if offer.can?.withdraw == true {
                CrewDayTakeBackButton(asksFirst: offer.isPooled, isBusy: model.withdrawing == offer.id) {
                    Task { await model.withdraw(offer) }
                }
                .accessibilityIdentifier("crewDay.street.withdraw")
            }
        }
    }

    /// "January, March"; "Any time".
    static func months(_ list: [String]) -> String {
        list.map { month in
            guard month != "any", let date = CrewDayClock.date("\(month)-15") else { return "Any time" }
            return date.formatted(.dateTime.month(.wide))
        }
        .joined(separator: ", ")
    }

    @ViewBuilder private var firstTime: some View {
        CrewDayPanel {
            Icon(.clock, size: 24, color: Theme.Color.business).accessibilityHidden(true)
            CrewDayHeading(text: CrewDayGap.title)
            CrewDayWords(text: "\(CrewDayGap.line) Your other customers stay private.", isQuiet: true)
            PrimaryButton(title: CrewDayGap.title) { new(.remaining) }.accessibilityIdentifier("crewDay.fill")
        }
        .crewDaySection(.leading, 8)
        CrewDayPanel {
            Icon(.calendarPlus, size: 24, color: Theme.Color.business).accessibilityHidden(true)
            CrewDayHeading(text: "Create a Crew Day")
            CrewDayWords(text: "Pick a street and a date, set your prices, then share one link or a card with a QR code.", isQuiet: true)
            GhostButton(title: "Create a Crew Day") { new(.blank) }.accessibilityIdentifier("crewDay.create")
        }
        .crewDaySection(.trailing, 9)
    }
}

private struct CrewDayDeclineStreetSheet: View {
    let street: CrewDayListDTO.Street
    let model: CrewDaysTabModel
    let onClose: @MainActor () -> Void
    @State private var note = ""

    var body: some View {
        CrewDaySheet(
            title: street.anyCrew ? "Pass on this street?" : "Tell them you can't make it",
            holdsWork: !note.isEmpty,
            isBusy: model.isDeclining,
            onClose: onClose
        ) {
            if street.anyCrew {
                CrewDayWords(text: "It leaves your list for good. Other crews can still take it, and nobody is told you passed.")
            } else {
                CrewDayTextBox(
                    label: "A short note (optional)",
                    text: $note,
                    placeholder: "We're full until April.",
                    limit: 300,
                    lines: 2...5,
                    identifier: "crewDay.street.note"
                )
            }
            CrewDayProblemNote(text: model.problem)
            PrimaryButton(title: street.anyCrew ? "Pass" : "Send", isLoading: model.isDeclining) {
                if await model.decline(street, note: note.trimmingCharacters(in: .whitespacesAndNewlines)) { onClose() }
            }
            .accessibilityIdentifier("crewDay.street.send")
        }
    }
}

/// "3 of 5 homes committed", drawn. Only for the crew: homes and neighbors read a status, never a number that moves.
struct CrewDayProgress: View {
    let committed: Int
    let needed: Int

    /// What the server's title counts; an older server leaves the counting to the app. Nil once the day is decided.
    init?(_ day: CrewDayCardDTO, minHomes: Int?) {
        guard day.state.key == "forming", let needed = day.state.progress?.of ?? minHomes, needed > 0 else { return nil }
        (committed, self.needed) = (min(day.state.progress?.done ?? day.committed, needed), needed)
    }

    var body: some View {
        HStack(spacing: 6) {
            ForEach(0..<max(needed, 0), id: \.self) { index in
                Capsule()
                    .fill(index < committed ? Theme.Color.success : Theme.Color.appBorderStrong)
                    .frame(height: 8)
            }
        }
        .accessibilityElement()
        .accessibilityLabel("\(min(committed, needed)) of \(needed) homes committed")
    }
}
