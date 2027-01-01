//
//  CrewDayProblemSheet.swift
//  Pantopus
//
//  "Problem", and "Stop work" once it has begun. Danger comes first and never waits for the app: 911 is a tap away before
//  anything is asked or sent. Stopping takes a reason and nothing else; the rest leads to what else can be done.
//

import SwiftUI

extension CrewDayStopReason {
    var title: String {
        switch self {
        case .hurt: "Someone is hurt or in danger"
        case .unsafe: "It isn't safe"
        case .weBroke: "We broke something"
        case .wrongHome: "Wrong home"
        case .time: "We ran out of time"
        case .weather: "The weather stopped us"
        case .other: "Something else"
        }
    }

    var line: String? {
        self == .unsafe ? "Storm, loose boards, hornets" : nil
    }

    var icon: PantopusIcon {
        switch self {
        case .hurt: .heartPulse
        case .unsafe: .alertTriangle
        case .weBroke: .hammer
        case .wrongHome: .mapPin
        case .time: .clock
        case .weather: .cloudRain
        case .other: .moreHorizontal
        }
    }
}

struct CrewDayProblemSheet: View {
    /// The home of the page this lies on; nil where no page can be read.
    private let home: CrewDayHomeDTO?
    /// Where Stop can be pressed.
    private let places: [CrewDayStopPlace]
    private let onClose: @MainActor () -> Void
    private let onPick: @MainActor (CrewDayHomeOpening) -> Void
    private let reports = CrewDayReports.shared
    @State private var reader = CrewDayReports.shared.asked
    private let dayId: String?
    @State private var place: CrewDayStopPlace?
    @State private var reason: CrewDayStopReason?
    @State private var note = ""
    @State private var isSent = false
    @State private var problem: String?

    init(
        home: CrewDayHomeDTO,
        dayId: String,
        onClose: @escaping @MainActor () -> Void,
        onPick: @escaping @MainActor (CrewDayHomeOpening) -> Void
    ) {
        self.home = home
        // An older server takes no stop, and then nothing here speaks of one.
        places = home.offers("stop") ? [CrewDayStopPlace(home, dayId: dayId)] : []
        self.dayId = dayId
        self.onClose = onClose
        self.onPick = onPick
        _place = State(initialValue: places.first)
    }

    /// Without a page: today's homes as this phone keeps them. Only with one of them is there nothing to choose.
    init(places: [CrewDayStopPlace], onClose: @escaping @MainActor () -> Void) {
        home = nil
        self.places = places
        // Several days today, each with its own manager: the number comes once a home is chosen.
        dayId = Set(places.map(\.dayId)).count == 1 ? places.first?.dayId : nil
        self.onClose = onClose
        onPick = { _ in }
        _place = State(initialValue: places.count == 1 ? places.first : nil)
    }

    private struct Way: Identifiable {
        /// The server's action it stands for; messages need none.
        let key: String
        let opening: CrewDayHomeOpening
        var title = ""
        var line: String?
        let icon: PantopusIcon

        var id: String {
            key
        }
    }

    private static let known = [
        Way(key: "cant_get_in", opening: .cantGetIn, line: "We ask the household. Only they see it.", icon: .lock),
        Way(key: "new_time", opening: .newTime, line: "They pick it, or cancel free.", icon: .calendar),
        Way(key: "extra", opening: .extra, line: "Wait for their yes before you start it.", icon: .plus),
        Way(key: "extra_note", opening: .extra, line: "Your manager sends the price.", icon: .plus)
    ]

    /// What the server offers for this home now, in its own words. Once work has begun they stand on the page, and this is
    /// only for stopping.
    private var ways: [Way] {
        guard let home, place?.isStarted != true else { return [] }
        return Self.known.compactMap { way in
            guard let action = home.actions.first(where: { $0.key == way.key }) else { return nil }
            var way = way
            way.title = action.label
            return way
        } + [Way(key: "messages", opening: .messages, title: "Message this home", icon: .messageCircle)]
    }

    private var unsaved: CrewDayKeptStop? {
        guard isSent, let place, let stop = reports.stops.stop(of: place.homeId),
              reports.stops.issue(for: stop) != nil else { return nil }
        return stop
    }

    private var reasons: [CrewDayStopReason] {
        place?.reasons ?? []
    }

    var body: some View {
        CrewDaySheet(
            title: reason?.title ?? (place?.isStarted == true ? "Stop work" : "What's the problem?"),
            line: line,
            closes: "Close",
            holdsWork: !note.isEmpty && !isSent,
            detents: [.large],
            hasDock: reason != nil,
            onClose: onClose
        ) {
            CrewDayEmergency(isNow: reason == .hurt)
            CrewDayCallManager(dayId: place?.dayId ?? dayId)
            if let reason { about(reason) } else if home == nil, place == nil { which } else { choices }
        } dock: {
            if let unsaved, let issue = reports.stops.issue(for: unsaved) {
                CrewDayStopSaveWarning(stop: unsaved, issue: issue)
            } else if let reason {
                CrewDayProblemNote(text: problem)
                if reason == .hurt {
                    CrewDayIconButton(title: "Tell Pantopus and my manager", icon: .send, isBusy: isSent) { stop(reason) }
                        .accessibilityIdentifier("crewDay.stop.send")
                } else {
                    DestructiveButton(title: "Stop and tell them", isLoading: isSent) { stop(reason) }
                        .accessibilityIdentifier("crewDay.stop.send")
                }
                CrewDayQuietButton(title: "Another reason") { self.reason = nil }.disabled(isSent)
            }
        }
        .environment(\.mainButtonKind, .business)
        .onChange(of: reports.asked) { _, _ in
            if let dayId, !reports.mayWork(on: dayId, since: reader) { return onClose() }
            if places.contains(where: { !reports.mayWork(on: $0.dayId, since: reader) }) { onClose() }
        }
        // With signal the page behind can say who was told, so this waits for it, a few seconds at most: without an answer
        // that page says that nobody is known to have been told.
        .onChange(of: isSent && unsaved == nil && reports.stops.sending != place?.homeId) { _, isOver in if isOver { onClose() } }
        .task(id: isSent && unsaved == nil) {
            guard isSent, unsaved == nil else { return }
            try? await Task.sleep(for: .seconds(4))
            if !Task.isCancelled, unsaved == nil { onClose() }
        }
    }

    /// Danger can still be called in above, before a home is chosen.
    private var which: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayHeading(text: "Which home?")
            CrewDayRowCard(items: places) { place in
                row(.home, place.name, place.line, "crewDay.stop.home") { self.place = place }
            }
        }
    }

    /// At a wrong home the address is the one they should be at, not the one they are at.
    private var line: String? {
        let name = home?.shownName ?? place?.name
        return reason == .wrongHome ? name.map { "This visit is at \($0)." } : name
    }

    @ViewBuilder private var choices: some View {
        if !reasons.isEmpty {
            CrewDayRowCard(items: reasons) { reason in
                row(reason.icon, reason.title, reason.line, "crewDay.stop.\(reason.rawValue)") {
                    problem = nil
                    self.reason = reason
                }
            }
            CrewDayWords(text: "Stopping pauses the payment for this home. You can always stop.", isQuiet: true)
        }
        if home == nil, places.count > 1 {
            CrewDayQuietButton(title: "Another home") { place = nil }.accessibilityIdentifier("crewDay.stop.anotherHome")
        }
        if !ways.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                if !reasons.isEmpty { CrewDayHeading(text: "Or something else") }
                CrewDayRowCard(items: ways) { way in
                    row(way.icon, way.title, way.line, "crewDay.problem.\(way.opening.rawValue)") { onPick(way.opening) }
                }
            }
        }
    }

    private func row(
        _ icon: PantopusIcon,
        _ title: String,
        _ line: String?,
        _ identifier: String,
        _ open: @escaping @MainActor () -> Void
    ) -> some View {
        Button(action: open) {
            HStack(spacing: Spacing.s3) {
                Icon(icon, size: 20, color: Theme.Color.business).frame(width: 24).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).scaledFont(16, weight: .semibold).foregroundStyle(Theme.Color.appText)
                    if let line { Text(line).scaledFont(13.5).foregroundStyle(Theme.Color.appTextSecondary) }
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                Icon(.chevronRight, size: 18, color: Theme.Color.appTextMuted).accessibilityHidden(true)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s2)
            // Large enough for a gloved finger, and seven of them on one screen.
            .frame(minHeight: 54)
            .contentShape(Rectangle())
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(identifier)
    }

    @ViewBuilder
    private func about(_ reason: CrewDayStopReason) -> some View {
        switch reason {
        case .hurt:
            CrewDayWords(text: "No forms now. Don't move anyone who is badly hurt.", isQuiet: true)
        case .wrongHome:
            CrewDayWords(text: "Leave things as they are and step back to the street.")
            CrewDayWords(
                text: place?.isStarted == true
                    ? "Don't finish it. Pantopus support looks at it first."
                    : "Once it is sent, your manager and Pantopus know. This household isn't told: its own visit is still to come.",
                isQuiet: true
            )
        default:
            CrewDayTextBox(
                label: "What happened? (optional)",
                text: $note,
                limit: 1000,
                lines: 3...8,
                identifier: "crewDay.stop.note"
            )
            CrewDayWords(text: "This pauses the payment for this home. It isn't a judgment about you.", isQuiet: true)
        }
    }

    private func stop(_ reason: CrewDayStopReason) {
        // Typed for another reason first, it isn't sent with one that asks for no words.
        let words = [.hurt, .wrongHome].contains(reason) ? "" : note
        guard let place, reports.mayWork(on: place.dayId, since: reader) else { return onClose() }
        guard reports.stop(place, reason: reason, note: words) else {
            problem = "Not sent. Call your manager. You're signed out on this device."
            return
        }
        isSent = true
    }
}

/// Rows of one card, a line between them.
private struct CrewDayRowCard<Item: Identifiable, Row: View>: View {
    let items: [Item]
    @ViewBuilder let row: (Item) -> Row

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ForEach(items) { item in
                if item.id != items.first?.id { Divider().overlay(Theme.Color.appBorder).padding(.leading, Spacing.s4) }
                row(item)
            }
        }
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }
}

extension View {
    /// Stop where a crew's page can't be read. It lies on the page around `CrewDayUnreadPage`, so it stays when that goes.
    func crewDayStopping(_ isPresented: Binding<Bool>, dayId: String? = nil, homeId: String? = nil) -> some View {
        sheet(isPresented: isPresented) {
            let places = CrewDayReports.shared.placesToStop(dayId: dayId).filter { homeId == nil || $0.homeId == homeId }
            CrewDayProblemSheet(places: places) { isPresented.wrappedValue = false }
        }
    }
}

/// 911 before any words: at a large text size those would push it out of sight.
struct CrewDayCall911: View {
    var isMain = false
    @Environment(\.openURL) private var openURL
    /// An iPad with no phone behind it can't call.
    @State private var cantCall = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if isMain {
                DestructiveButton(title: "Call 911") { call() }.accessibilityIdentifier("crewDay.problem.911")
            } else {
                CrewDayProblemButton(title: "Call 911", icon: .phone) { call() }.accessibilityIdentifier("crewDay.problem.911")
            }
            if cantCall { CrewDayWords(text: "This device can't call. Use a phone and dial 911.") }
        }
    }

    private func call() {
        if let url = URL(string: "tel:911") { openURL(url) { cantCall = !$0 } }
    }
}

/// The manager, after 911 and never instead of it. Without a number there is no button, and the words around it say "Call your
/// manager." as they do everywhere.
struct CrewDayCallManager: View {
    let dayId: String?
    /// The number that lies with an unsent stop: the route it was read with may be gone.
    var kept: CrewDayPhoneDTO?
    /// A stop's own card asks for the call, so where no number is left it says so, and nobody looks for one.
    var saysWhenNone = false
    @Environment(\.openURL) private var openURL

    var body: some View {
        if let phone = CrewDayReports.shared.manager(of: dayId) ?? kept, let url = URL(string: "tel:\(phone.number)") {
            CrewDayIconButton(title: "Call your manager, \(phone.text)", icon: .phone) { openURL(url) }
                .accessibilityIdentifier("crewDay.callManager")
        } else if saysWhenNone {
            CrewDayWords(text: "No number for them is kept here. Call them the way you usually do.")
        }
    }
}

struct CrewDayEmergency: View {
    /// Somebody said that a person is hurt.
    let isNow: Bool

    var body: some View {
        CrewDayStateCard(
            tone: "error",
            title: isNow ? "Call 911 now" : "If anyone is hurt or in danger, call 911 first",
            words: isNow ? "Then tell us." : nil
        ) { CrewDayCall911(isMain: isNow) }
    }
}
