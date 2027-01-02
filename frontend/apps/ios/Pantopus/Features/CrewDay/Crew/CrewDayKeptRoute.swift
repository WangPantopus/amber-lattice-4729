//
//  CrewDayKeptRoute.swift
//  Pantopus
//
//  Today's stops as far as a report needs them, kept on this phone for whoever works them: the app may be closed and opened
//  again where there is no signal, and finished work can still be written down then, or work stopped. No address, no name and
//  no price is in here; it lies beside the reports, goes with the account, and counts for its own day only. One read the
//  evening before waits for its day. Once a day has ended, only "Home A" and the kind of work as a code stay in the file, for a
//  day more, so that a late report can be written: no words of the crew's and no number. Nothing here says whether work was done.
//

import SwiftUI

/// What a report is about: enough to write one without asking the server.
struct CrewDayWork: Codable, Hashable, Identifiable {
    let homeId: String
    let dayId: String
    /// As its worker knows it on this page: the address on a page that shows it, "Stop 2, Home B" where none may be kept.
    let place: String
    var details: String?
    /// The work that was agreed, to be ticked.
    let asked: [String]
    /// What Stop needs without the page: "Home B", whether work had begun, and whether the server took a stop when the route
    /// was read. Nil in a route kept by an older version.
    var label: String?
    var isStarted: Bool?
    var mayStop: Bool?
    /// False where the page offered no report when it was read.
    var mayReport: Bool?
    /// The server's own times for this home, which count wherever this phone and its clock's zone are. Nil from an older server.
    var onDay: OnDay?
    /// Skipped when the page was read: work done there after all is written down, and goes once there is a way in.
    var isSkipped: Bool?
    /// The kind of work by the server's key; the app has its own words for it.
    var codes: [String]?
    /// Its day has ended, and everything that isn't needed for a late report has gone from this phone.
    var isPast: Bool?
    /// Known only from the list of this worker's stops: nobody opened its day here. It goes when its day ends.
    var isComing: Bool?
    var proofNeeded: [CrewDayProofKey]?

    struct OnDay: Codable, Hashable {
        /// Midnight where the visit is, and the next one.
        let from: Date
        let until: Date
        /// Read before its day: nothing read that morning says which steps there are, so these do.
        let isAhead: Bool
        let report: Bool
        /// By key: before the work has begun, and once it has.
        let early: [String]
        let started: [String]

        init?(_ said: CrewDayOnDayDTO?) {
            guard let said, let from = StorefrontTime.date(said.from), let until = StorefrontTime.date(said.until) else { return nil }
            isAhead = Date() < from
            self.from = from
            self.until = until
            report = said.report
            early = said.stop.filter(\.beforeStart).map(\.key)
            started = said.stop.map(\.key)
        }

        /// Only until when a late report is taken: nothing can be stopped any more.
        var afterwards: OnDay {
            OnDay(from: from, until: until, isAhead: isAhead, report: report)
        }

        init(from: Date, until: Date, isAhead: Bool, report: Bool, reasons: [String] = []) {
            (self.from, self.until, self.isAhead, self.report) = (from, until, isAhead, report)
            (early, started) = (reasons, reasons)
        }

        var isNow: Bool {
            from <= Date() && Date() < until
        }

        /// The day after: finished work can still be reported, and nothing else is asked.
        var isLate: Bool {
            until <= Date() && !isOver
        }

        var isOver: Bool {
            Date() >= until.addingTimeInterval(24 * 60 * 60)
        }
    }

    var isLate: Bool {
        isPast == true || onDay?.isLate == true
    }

    /// On its day the server takes the report of a skipped home only after hearing of a way in. The day after it takes it as it is.
    var needsWayIn: Bool {
        isSkipped == true && onDay?.isNow == true
    }

    /// The reasons Stop may be pressed for now where no page can be read; none where it may not.
    @MainActor
    func reasons(on date: String) -> [CrewDayStopReason] {
        if let onDay {
            guard onDay.isNow, onDay.isAhead || mayStop == true else { return [] }
            let keys = isStarted == true ? onDay.started : onDay.early
            return CrewDayStopReason.allCases.filter { keys.contains($0.rawValue) }
        }
        guard mayStop == true, CrewDayKeptRoute.dates.contains(date) else { return [] }
        return CrewDayStopReason.allCases.filter { $0.isEarly || isStarted == true }
    }

    /// Also a little after its day: a report finished late in the evening may still be written after midnight.
    @MainActor
    func canReport(on date: String) -> Bool {
        if let onDay {
            return onDay.report && (onDay.isLate || (onDay.isNow && (onDay.isAhead || mayReport != false || isSkipped == true)))
        }
        return mayReport != false && CrewDayKeptRoute.dates.contains(date)
    }

    /// What there is to tick: the work as it was agreed, and after its day the app's own words, or nothing.
    @MainActor var ticks: [String] {
        guard isLate || isComing == true else { return asked }
        let known = CrewDayAskModel.services.filter { $0.key != "other" && codes?.contains($0.key) == true }
        return known.map(\.label)
    }

    /// The same home once its day has ended. Without the server's own times the phone's calendar has to say so.
    @MainActor
    func kept(on date: String) -> CrewDayWork {
        guard isLate || (onDay == nil && date < CrewDayKeptRoute.dates[0]) else { return self }
        let name = label ?? "This stop"
        // Without those times, whether a report was offered at all is still needed.
        let mayReport = onDay == nil ? mayReport : nil
        return CrewDayWork(
            homeId: homeId,
            dayId: dayId,
            place: name,
            asked: [],
            label: name,
            mayReport: mayReport,
            onDay: onDay?.afterwards,
            codes: codes,
            isPast: true,
            proofNeeded: proofNeeded
        )
    }

    var id: String {
        homeId
    }
}

struct CrewDayKeptRoute: Codable, Hashable {
    let account: String
    /// Whose crew: a list of stops speaks for one crew only.
    var businessId: String?
    let dayId: String
    let date: String
    let stops: [CrewDayWork]
    /// Whom to call where there is no signal: the business's own number, while the server gives it to this reader.
    var manager: CrewDayPhoneDTO?

    /// Today, and yesterday: a report finished late in the evening may still be written after midnight.
    @MainActor static var dates: [String] {
        [0, -1].map { CrewDayClock.day(CrewDayClock.fromToday($0)) }
    }

    /// The stops that can still be worked on, date by date: today's, yesterday's while something of it is still to report, and
    /// those to come that the server lets a phone act on once their day is there. None once the route went to somebody else.
    @MainActor
    static func all(of day: CrewDayDetailDTO, businessId: String, account: String) -> [CrewDayKeptRoute] {
        guard day.onRoute != false else { return [] }
        let kept = day.routes.compactMap { CrewDayKeptRoute(day, $0, businessId: businessId, account: account) }
        let today = dates[0]
        return kept.contains { $0.date == today } ? kept.filter { $0.date >= today } : kept
    }

    /// What may lie on this phone now, whichever of it was read when.
    @MainActor
    static func kept(_ routes: [CrewDayKeptRoute]) -> [CrewDayKeptRoute] {
        let kept = routes.filter { !$0.stops.isEmpty && !$0.isOver }.map { route in
            // One whose day nobody opened here is gone with the end of that day.
            let stops = route.stops.filter { $0.isComing != true || !$0.isLate }.map { $0.kept(on: route.date) }
            return route.with(stops, manager: stops.allSatisfy { $0.isPast == true } ? nil : route.manager)
        }
        return kept.filter { !$0.stops.isEmpty }.sorted { ($0.dayId, $0.date) < ($1.dayId, $1.date) }
    }

    /// When the next of these has to change: at the end of its day, and a day after it.
    static func nextChange(of routes: [CrewDayKeptRoute]) -> Date? {
        let ends = routes.flatMap(\.stops).compactMap { $0.onDay?.until }
        return (ends + ends.map { $0.addingTimeInterval(24 * 60 * 60) }).filter { $0 > Date() }.min()
    }

    /// Too old to be of any use: a day after its own has ended there.
    @MainActor var isOver: Bool {
        stops.allSatisfy { $0.onDay?.isOver ?? (date < (Self.dates.last ?? date)) }
    }

    @MainActor
    private init?(_ day: CrewDayDetailDTO, _ route: CrewDayDetailDTO.Route, businessId: String, account: String) {
        let open = route.stops.enumerated().filter { _, home in
            Self.canReport(home) || home.offers("stop") || home.onDay != nil
        }
        guard !open.isEmpty else { return nil }
        self.account = account
        self.businessId = businessId
        dayId = day.id
        date = route.date
        manager = day.managerPhone
        stops = open.map { index, home in
            CrewDayWork(
                homeId: home.id,
                dayId: day.id,
                place: "Stop \(index + 1), \(home.label)",
                details: home.details,
                asked: CrewDayWork.lines(day.offer.included, with: home),
                label: home.label,
                isStarted: home.isStarted,
                mayStop: home.offers("stop"),
                mayReport: Self.canReport(home),
                onDay: CrewDayWork.OnDay(home.onDay),
                isSkipped: home.skipped,
                codes: [day.offer.service],
                proofNeeded: home.proofNeeded
            )
        }
    }

    /// What was just read of one home, also without its day: the signal may go right after "Skip", or after "There's a way in now".
    func after(_ homes: [CrewDayHomeDTO]) -> CrewDayKeptRoute {
        let stops = stops.map { stop in
            guard let home = homes.first(where: { $0.id == stop.homeId }) else { return stop }
            // Its own page was opened: it is one of theirs like any other now, by the page's name for it.
            var stop = stop.isComing == true ? stop.opened(as: home) : stop
            stop.isStarted = home.isStarted
            stop.mayStop = home.offers("stop")
            stop.mayReport = Self.canReport(home)
            stop.isSkipped = home.skipped
            stop.onDay = CrewDayWork.OnDay(home.onDay)
            stop.proofNeeded = home.proofNeeded
            return stop
        }
        return with(stops, manager: manager)
    }

    func without(_ homeId: String) -> CrewDayKeptRoute {
        let left = stops.filter { $0.homeId != homeId }
        return with(left, manager: manager)
    }

    func with(_ stops: [CrewDayWork], manager: CrewDayPhoneDTO?) -> CrewDayKeptRoute {
        CrewDayKeptRoute(account: account, businessId: businessId, dayId: dayId, date: date, stops: stops, manager: manager)
    }

    init(account: String, businessId: String?, dayId: String, date: String, stops: [CrewDayWork], manager: CrewDayPhoneDTO?) {
        self.account = account
        self.businessId = businessId
        self.dayId = dayId
        self.date = date
        self.stops = stops
        self.manager = manager
    }

    private static func canReport(_ home: CrewDayHomeDTO) -> Bool {
        home.actions.contains { ["on_the_way", "start", "done"].contains($0.key) }
    }
}

/// Work done at a home that was skipped, on its day: the server first wants to hear of a way in. The same words on Android.
enum CrewDaySkippedWords {
    static let title = "You marked this home as skipped"

    @MainActor static var words: String {
        NetworkMonitor.shared.isOnline
            ? "Say that there is a way in first. Then your report can go."
            : "When you have a signal again, say that there is a way in first. Then your report can go."
    }
}

/// A report being written, and its home where the page has it: only then can a conversation be opened instead.
struct CrewDayWriting: Hashable, Identifiable {
    let work: CrewDayWork
    var home: CrewDayHomeDTO?

    var id: String {
        work.id
    }
}

/// A crew's page that couldn't be read: the reports still on this phone, Stop, today's stops to report, then why and "Try
/// again". What these open lies on the page around this, never in here: this goes the moment the page can be read.
struct CrewDayUnreadPage<Value: Sendable & Equatable>: View {
    var dayId: String?
    let phase: CrewDayPhase<Value>
    let gone: String
    let onWrite: @MainActor (CrewDayWork) -> Void
    let onStop: @MainActor () -> Void
    let retry: @MainActor () async -> Void
    /// With a connection the kept stops are asked about before they are shown. Stopping never waits for it.
    @State private var isAsked = false

    private var stops: [CrewDayWork] {
        guard case .failed = phase, isAsked || !NetworkMonitor.shared.isOnline else { return [] }
        return CrewDayReports.shared.workToday.filter { dayId == nil || $0.dayId == dayId }
    }

    /// Also while the page is still being read: with poor signal that can take long, and Stop doesn't wait for it.
    private var mayStop: Bool {
        switch phase {
        case .loading, .failed: !CrewDayReports.shared.placesToStop(dayId: dayId).isEmpty
        case .loaded, .gone, .kept: false
        }
    }

    var body: some View {
        content.task {
            await CrewDayReports.shared.askAnew()
            isAsked = true
        }
    }

    @ViewBuilder private var content: some View {
        if CrewDayKeptReports.any(dayId: dayId) || !stops.isEmpty || mayStop {
            ScrollView {
                VStack(spacing: Spacing.s4) {
                    CrewDayKeptReports(dayId: dayId)
                    if mayStop { stopping }
                    if !stops.isEmpty { unreported }
                    note
                }
                .padding(Spacing.s4)
            }
        } else {
            CrewDayPhaseNote(phase: phase, gone: gone, retry: retry)
        }
    }

    /// Why the page isn't there, under what can still be done.
    @ViewBuilder private var note: some View {
        switch phase {
        case .loading, .loaded: Shimmer(height: 110, cornerRadius: Radii.xl).accessibilityLabel("Loading")
        case .gone: CrewDayStateCard(tone: "neutral", title: gone, words: "It may have closed, or it isn't yours to see.")
        case let .kept(message): CrewDayStateCard(tone: "neutral", title: "Not open to you", words: message)
        case let .failed(message):
            CrewDayStateCard(tone: "neutral", title: "Couldn't load this", words: message) {
                GhostButton(title: "Try again") { await retry() }.accessibilityIdentifier("crewDay.failed.retry")
            }
        }
    }

    private var stopping: some View {
        CrewDayPanel(title: "Something wrong?", identifier: "crewDay.unread.stop") {
            CrewDayWords(text: "You can stop work without a connection. Until it's sent, call your manager.")
            CrewDayProblemButton(title: "Stop work or report a problem", perform: onStop)
            // An unsent stop above that has a number shows it already.
            if !CrewDayReports.shared.waitingStopHasNumber(on: dayId) { CrewDayCallManager(dayId: dayId) }
        }
        .environment(\.mainButtonKind, .business)
    }

    private var unreported: some View {
        CrewDayPanel(title: stops.allSatisfy(\.isLate) ? "Finished work yesterday?" : "Finished a stop?", identifier: "crewDay.keptStops") {
            CrewDayWords(text: "Your route can't be shown without a connection. You can still write a report: it stays on this "
                + "device and is sent when you're online.")
            ForEach(stops) { work in
                CrewDayRowButton(icon: .checkCircle, identifier: "crewDay.keptStop", onOpen: { onWrite(work) }, content: {
                    Text(work.isLate ? "\(work.place), yesterday" : work.place).scaledFont(15.5, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    let isStarted = CrewDayReports.shared.report(of: work.homeId) != nil
                    if let words = isStarted ? "Report started. Open it to finish." : work.isLate ? "Send a late report" : work.line {
                        Text(words).scaledFont(13.5).foregroundStyle(Theme.Color.appTextSecondary)
                    }
                })
            }
        }
        .environment(\.mainButtonKind, .business)
    }
}
