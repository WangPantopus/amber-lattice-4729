//
//  CrewDayStopCards.swift
//  Pantopus
//
//  Work that stopped, where its worker can't miss it: a stop still on this phone, one the server didn't take, what became of
//  one that arrived, and the stopped home itself. Only the server's own words say who was told.
//

import SwiftUI

/// The stops still on this phone, or just read by the server, of a list, a day or one home.
struct CrewDayKeptStops: View {
    var dayId: String?
    var homeId: String?
    /// The homes of the page around it, where it has them: their addresses while it shows those, and which of them say
    /// themselves that they are stopped.
    var homes: [CrewDayHomeDTO] = []

    private static var stops: CrewDayStops {
        CrewDayReports.shared.stops
    }

    private static func isMeant(_ day: String, _ home: String, _ dayId: String?, _ homeId: String?) -> Bool {
        (dayId ?? day) == day && (homeId ?? home) == home
    }

    static func any(dayId: String? = nil, homeId: String? = nil, homes: [CrewDayHomeDTO] = []) -> Bool {
        stops.mine.contains { isMeant($0.dayId, $0.homeId, dayId, homeId) } || !heard(dayId, homeId, homes).isEmpty
    }

    private static func heard(_ dayId: String?, _ homeId: String?, _ homes: [CrewDayHomeDTO]) -> [CrewDayHeardStop] {
        let stopped = Set(homes.filter { $0.stop != nil }.map(\.id))
        return stops.heard.filter { isMeant($0.dayId, $0.homeId, dayId, homeId) && !stopped.contains($0.homeId) }
    }

    private func name(_ homeId: String, _ label: String) -> String {
        homes.first { $0.id == homeId }?.shownName ?? label
    }

    var body: some View {
        ForEach(Self.stops.mine.filter { Self.isMeant($0.dayId, $0.homeId, dayId, homeId) }) { stop in
            let name = name(stop.homeId, stop.label)
            let issue = Self.stops.issue(for: stop)
            if let issue {
                CrewDayStopSaveWarning(stop: stop, issue: issue)
                if issue == .received || issue == .takingBack {
                    if stop.reason == .hurt { CrewDayCall911(isMain: true) }
                    CrewDayCallManager(dayId: stop.dayId, kept: stop.manager, saysWhenNone: true)
                }
            }
            if !stop.isWaiting {
                CrewDayRefusedStop(stop: stop, name: name)
            } else if issue != .received, issue != .takingBack {
                CrewDayUnsentStop(stop: stop, name: name)
            }
        }
        ForEach(Self.heard(dayId, homeId, homes)) { heard in
            CrewDayStateCard(
                tone: "info",
                title: "Pantopus has your stop",
                words: "\(name(heard.homeId, heard.label)): \(heard.text)"
            ) {
                CrewDayIconButton(title: "OK", icon: .check) { Self.stops.read(heard) }
                    .accessibilityIdentifier("crewDay.stopArrived.ok")
            }
            .accessibilityIdentifier("crewDay.stopArrived")
        }
    }
}

/// This warning belongs to the kept Stop, so it survives closing a sheet and reopening that home or its day.
struct CrewDayStopSaveWarning: View {
    let stop: CrewDayKeptStop
    let issue: CrewDayStops.SaveIssue

    private var title: String {
        switch issue {
        case .keeping: "Couldn't save everything"
        case .takingBack: "Couldn't save the take-back"
        case .acknowledging: "Couldn't save the change"
        case .received: "Stop received. Couldn't save the change."
        }
    }

    var body: some View {
        let session = AuthManager.shared.requestSessionGeneration
        let words = issue == .received
            ? "Keep the app open. An older report may send if you restart. Call your manager and retry saving."
            : "Keep the app open. Restarting may lose your changes or send an older report. Call your manager and retry saving."
        CrewDayStateCard(tone: "error", title: title, words: "\(stop.label). \(words)") {
            CrewDayIconButton(title: "Retry saving", icon: .smartphone) {
                CrewDayReports.shared.stops.retrySaving(stop, issue: issue, session: session)
            }
            .accessibilityIdentifier("crewDay.stop.retrySaving")
        }
        .accessibilityIdentifier("crewDay.stop.saveWarning")
    }
}

/// The server hasn't confirmed it: call first. It goes by itself, and until then it can be added to or taken back.
private struct CrewDayUnsentStop: View {
    let stop: CrewDayKeptStop
    let name: String
    private let stops = CrewDayReports.shared.stops
    @State private var adds = false
    @State private var asksToTakeBack = false

    var body: some View {
        let session = AuthManager.shared.requestSessionGeneration
        let isSending = stops.sending == stop.homeId
        CrewDayStateCard(tone: "error", title: "Not sent yet. Call your manager.", words: nil) {
            CrewDayCall911(isMain: stop.reason == .hurt)
            CrewDayCallManager(dayId: stop.dayId, kept: stop.manager, saysWhenNone: true)
            CrewDayWords(text: "Nobody is known to have been told. It goes by itself once there is signal, while Pantopus is open.")
            CrewDayQuietLine(
                icon: .clock,
                text: "\(name): \(stop.reason.title.lowercasedFirst), \(StorefrontTime.clock(stop.pressedAt))"
            )
            CrewDayIconButton(title: "Try sending now", icon: .send, isBusy: isSending) { stops.sendWaiting(now: true) }
                .accessibilityIdentifier("crewDay.unsentStop.try")
            if CrewDayReports.shared.report(of: stop.homeId)?.stage == .draft {
                CrewDayWords(text: "Taking this back leaves your report as a draft. Review it before sending.", isQuiet: true)
            }
            CrewDayBeside(alignment: .center) {
                CrewDayQuietButton(title: "Add to it") { adds = true }
                    .accessibilityIdentifier("crewDay.unsentStop.add")
                CrewDayQuietButton(title: "Take it back") { asksToTakeBack = true }
                    .confirmationDialog("Take this back?", isPresented: $asksToTakeBack, titleVisibility: .visible) {
                        Button("Take it back", role: .destructive) { stops.takeBack(stop, session: session) }
                        Button("Keep it", role: .cancel) {}
                    } message: {
                        Text("Then this phone doesn't send it any more. If it already got through, Pantopus has it all the same.")
                    }
                    .accessibilityIdentifier("crewDay.unsentStop.takeBack")
            }
            .disabled(isSending)
        }
        .sheet(isPresented: $adds) { CrewDayStopNoteSheet(stop: stop) { adds = false } }
        .accessibilityIdentifier("crewDay.unsentStop")
    }
}

private struct CrewDayStopNoteSheet: View {
    let stop: CrewDayKeptStop
    let onClose: @MainActor () -> Void
    @State private var note: String

    init(stop: CrewDayKeptStop, onClose: @escaping @MainActor () -> Void) {
        self.stop = stop
        self.onClose = onClose
        _note = State(initialValue: stop.note)
    }

    var body: some View {
        CrewDaySheet(
            title: "What happened?",
            line: "\(stop.label): \(stop.reason.title.lowercasedFirst)",
            holdsWork: note != stop.note,
            onClose: onClose
        ) {
            CrewDayTextBox(label: "Note", text: $note, limit: 1000, lines: 3...8, identifier: "crewDay.unsentStop.note.field")
            if stop.reason == .hurt { CrewDayWords(text: "Only Pantopus support reads this.", isQuiet: true) }
            // What is on its way can't be changed any more.
            PrimaryButton(title: "Save it", isLoading: CrewDayReports.shared.stops.sending == stop.homeId) {
                save()
                onClose()
            }
            .accessibilityIdentifier("crewDay.unsentStop.note.save")
        }
        .environment(\.mainButtonKind, .business)
    }

    /// It may have gone while this was written: then there is nothing left to add to.
    private func save() {
        let stops = CrewDayReports.shared.stops
        guard var now = stops.stop(of: stop.homeId), now == stop, stops.canSend(now), stops.sending != stop.homeId else { return }
        now.note = note
        stops.keep(now)
        stops.sendWaiting(now: true)
    }
}

/// The server's no is final. It is read once, then it goes from the phone.
private struct CrewDayRefusedStop: View {
    let stop: CrewDayKeptStop
    let name: String
    var body: some View {
        let session = AuthManager.shared.requestSessionGeneration
        CrewDayStateCard(tone: "error", title: "Not sent. Call your manager.", words: nil) {
            if stop.reason == .hurt { CrewDayCall911(isMain: true) }
            CrewDayCallManager(dayId: stop.dayId, kept: stop.manager, saysWhenNone: true)
            CrewDayWords(
                text: ["\(name): \(stop.reason.title.lowercasedFirst).", stop.said, "Nobody was told by this phone."]
                    .compactMap { $0 }.joined(separator: " ")
            )
            if CrewDayReports.shared.report(of: stop.homeId)?.stage == .draft {
                CrewDayWords(text: "Your report stays on this device. Open it to review and send it.", isQuiet: true)
            }
            CrewDayIconButton(title: "OK, I've read it", icon: .check) {
                CrewDayReports.shared.stops.acknowledge(stop, session: session)
            }
            .accessibilityIdentifier("crewDay.stopRefused.ok")
        }
        .accessibilityIdentifier("crewDay.stopRefused")
    }
}

/// On a home whose work stopped: why, who was told, whether anybody may go on, and what was done until then.
struct CrewDayStoppedWork<Buttons: View>: View {
    let stop: CrewDayStopDTO
    let dayId: String
    /// The home, where the page around it isn't about it alone.
    var place: String?
    @ViewBuilder let buttons: () -> Buttons

    var body: some View {
        CrewDayStateCard(
            tone: stop.waits ? "error" : "warn",
            title: [place, "Stopped: \(stop.reasonText)"].compactMap { $0 }.joined(separator: ". "),
            words: nil
        ) {
            // What to do comes before who was told: at a large text size those words would push it out of sight.
            if stop.waits {
                order("Wait for Pantopus. Nobody goes on here until then.", .alertTriangle)
            } else if stop.urgent {
                order("Pantopus says work may go on here.", .checkCircle)
            }
            if let told = stop.toldText { CrewDayWords(text: told) }
            if let times = stop.timesText ?? (stop.atText.isEmpty ? nil : "Stopped \(stop.atText)") {
                CrewDayQuietLine(icon: .clock, text: times)
            }
            // Sent isn't over: help may still have to be called.
            if stop.waits {
                if stop.reason == CrewDayStopReason.hurt.rawValue { CrewDayCall911() }
                CrewDayCallManager(dayId: dayId)
            }
            if let note = stop.note, !note.isEmpty { CrewDayWords(text: "\u{201C}\(note)\u{201D}") }
            if let hold = stop.holdText { CrewDayWords(text: hold, isQuiet: true) }
            buttons()
        }
        .accessibilityIdentifier("crewDay.stopped")
    }

    private func order(_ words: String, _ icon: PantopusIcon) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            Icon(icon, size: 16, color: Theme.Color.appText).accessibilityHidden(true)
            Text(words)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }
}

extension String {
    /// "we ran out of time", after a home's name.
    var lowercasedFirst: String {
        prefix(1).lowercased() + dropFirst()
    }
}
