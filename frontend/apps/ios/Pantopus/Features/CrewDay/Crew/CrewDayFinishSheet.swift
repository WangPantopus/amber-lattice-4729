//
//  CrewDayFinishSheet.swift
//  Pantopus
//
//  "Report the work done": photos, what was done and a note. It works the same with and without signal: everything is
//  written down on this phone as it is made, and goes from there (`CrewDayReports`).
//

import SwiftUI

struct CrewDayFinishSheet: View {
    let work: CrewDayWork
    /// Something is left: the household hears it from the worker, and nothing is reported done. Nil where no conversation
    /// can be opened.
    let onUnfinished: (@MainActor () -> Void)?
    let onClose: @MainActor () -> Void
    private let reports = CrewDayReports.shared
    @State private var reader = CrewDayReports.shared.asked
    @State private var report: CrewDayReport?
    @State private var tray: CrewDayPhotoTray
    @State private var isUnsafe = false
    @State private var pressed = false
    @State private var problem: String?
    /// It was finished before: closing the form after a change finishes it again.
    @State private var wasFinished: Bool
    @State private var review: UUID?
    @State private var isUnfinished = false
    /// The crew's words as they were just read with a signal, for a report that holds none of them any more. Only on the screen.
    private let read: [String]

    init(
        work: CrewDayWork,
        isLate: Bool = false,
        onUnfinished: (@MainActor () -> Void)? = nil,
        onClose: @escaping @MainActor () -> Void
    ) {
        self.work = work
        self.onUnfinished = onUnfinished
        self.onClose = onClose
        let started = CrewDayReports.shared.started(work, isLate: isLate)
        read = started?.isTrimmed == true ? work.ticks : []
        _report = State(initialValue: started)
        _review = State(initialValue: CrewDayReports.shared.stops.review(of: work.homeId))
        _wasFinished = State(initialValue: started.map { [.waiting, .needsYou].contains($0.stage) } ?? false)
        _tray = State(initialValue: Self.tray(of: started))
    }

    /// The pictures lie beside the report, not on the server yet.
    private static func tray(of report: CrewDayReport?) -> CrewDayPhotoTray {
        let reports = CrewDayReports.shared
        let kept: [CrewDayPhotoTray.Photo] = report.map { report in
            report.photos.map { .init(path: $0.id, preview: reports.photo($0, of: report)) }
        } ?? []
        return CrewDayPhotoTray(most: 8, kept: kept) { jpeg in
            guard let report, let photo = reports.add(jpeg, to: report) else { throw CrewDayPhotoTray.NoRoom() }
            return photo.id
        }
    }

    private var homeId: String {
        work.homeId
    }

    private var canFinish: Bool {
        reports.mayWork(on: work.dayId, since: reader) && !reports.stops.waits(homeId) && reports.stops.review(of: homeId) == review
    }

    private var isOnline: Bool {
        NetworkMonitor.shared.isOnline
    }

    private var isTrimmed: Bool {
        report?.isTrimmed == true
    }

    /// The lines by which it is ticked: in a report whose day has ended, "Agreed work 1".
    private var asked: [String] {
        isTrimmed ? report?.agreed ?? [] : work.ticks
    }

    /// How a line reads here.
    private func words(of line: String) -> String {
        guard isTrimmed, read.count == asked.count, let at = asked.firstIndex(of: line) else { return line }
        return read[at]
    }

    var body: some View {
        CrewDaySheet(
            title: "Report the work done",
            line: report?.isTrimmed == true && read.isEmpty ? report?.place : work.place,
            closes: "Close",
            isBusy: tray.isBusy,
            detents: [.large],
            onClose: onClose
        ) {
            // Before anybody takes a photo, not as a refusal after the whole report. "You can still finish" would promise too much here.
            if reports.needsWayIn(homeId) {
                CrewDayStateCard(tone: "warn", title: CrewDaySkippedWords.title, words: CrewDaySkippedWords.words)
                    .accessibilityIdentifier("crewDay.finish.skipped")
            } else if !isOnline {
                CrewDayStateCard(
                    tone: "warn",
                    title: "No signal. You can still finish",
                    words: "Photos and notes stay on this device until you're online. Nobody is told before that."
                )
            }
            photos
            if let report, report.proofNeeded?.isEmpty == false || report.needsProofNote == true {
                CrewDayReportProof(report: report, change: change)
            }
            if !asked.isEmpty { ticks }
            ForEach(work.notes, id: \.self) { CrewDayWords(text: $0, isQuiet: true) }
            if let onUnfinished {
                CrewDayQuietButton(title: "We couldn't finish", icon: .messageCircle, fills: false) { leaveUnfinished(onUnfinished) }
                    .accessibilityHint("Closes this and opens your messages with the home")
                    .accessibilityIdentifier("crewDay.finish.unfinished")
            }
            CrewDayTextBox(
                label: !asked.isEmpty ? "Note for the home" : work.isLate || work
                    .isComing == true ? "Say what you did" : "What you did here",
                text: note,
                placeholder: "Back left downspout was packed. It drains now.",
                hint: "They see this with the photos.",
                problem: pressed && asked.isEmpty && report?.summary.isEmpty != false ? "Write what you did." : nil,
                lines: 3...8,
                identifier: "crewDay.step.text"
            )
        } dock: {
            CrewDayProblemNote(text: problem ?? (pressed ? missing : nil))
            PrimaryButton(title: isOnline ? "Send the report" : "Save on this device", isEnabled: !tray.isBusy) { finish() }
                .accessibilityIdentifier("crewDay.step.send")
        }
        .environment(\.mainButtonKind, .business)
        // Written down as it is made: closing the app, or losing it, loses nothing.
        .onChange(of: tray.paths) { _, paths in take(paths) }
        .onChange(of: reports.report(of: homeId)?.isTrimmed) { _, isTrimmed in
            if isTrimmed == true, let kept = reports.report(of: homeId) { report = kept }
        }
        .onChange(of: canFinish, initial: true) { _, canFinish in if !canFinish { onClose() } }
        .onAppear { reports.startChanging(homeId, dayId: work.dayId) }
        .onDisappear { settle() }
    }

    // MARK: Its parts

    private var photos: some View {
        CrewDayField(
            label: report?.proofNeeded?.isEmpty == false ? "Photos for your report" : "Photos of the finished work",
            hint: "The first one is shown large. Take them from the ground: never climb back up for one.",
            problem: pressed && tray.paths.isEmpty ? "Add at least one photo. Take it from the ground." : nil,
            isGroup: true
        ) {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                CrewDayPhotoPicker(tray: tray, tag: isOnline ? nil : "On this device")
                if isUnsafe {
                    CrewDayStateCard(
                        tone: "warn",
                        title: "Don't climb for a photo",
                        words: "Photograph what you can see from the ground: the bags, a downspout, the cleared side. If nothing is safe "
                            + "to take, close this and tell your manager. Nothing is charged until a report is in."
                    )
                } else {
                    CrewDayQuietButton(title: "It isn't safe to take a photo", fills: false) { isUnsafe = true }
                        .accessibilityIdentifier("crewDay.finish.unsafe")
                }
            }
        }
    }

    private var ticks: some View {
        CrewDayField(
            label: "What was done?",
            problem: pressed && !isAllDone ? tickHint : nil,
            isGroup: true
        ) {
            VStack(spacing: Spacing.s2) {
                ForEach(asked, id: \.self) { work in
                    let isOn = report?.done.contains(work) == true
                    CrewDayChoice(title: words(of: work), isBox: true, isOn: isOn) {
                        // In the order they were agreed, however they are ticked.
                        change { report in
                            report.done = asked.filter { $0 == work ? !isOn : report.done.contains($0) }
                        }
                    }
                    .accessibilityIdentifier("crewDay.finish.done")
                }
            }
        }
    }

    // MARK: Writing it down

    private var note: Binding<String> {
        Binding(get: { report?.note ?? "" }, set: { words in change { $0.note = words } })
    }

    private var tickHint: String {
        let rest = onUnfinished == nil ? "tell the home once you're online." : "use \"We couldn't finish\"."
        return "Tick what you did. If something's left, \(rest)"
    }

    private var isAllDone: Bool {
        asked.allSatisfy { report?.done.contains($0) == true }
    }

    private var missing: String? {
        if tray.paths.isEmpty { return "Add at least one photo." }
        if let report, report.asksWhy, report.why == nil { return "Mark what each photo shows or say why a photo is missing." }
        if !isAllDone { return "Tick what you did." }
        if report?.summary.isEmpty != false { return "Write what you did." }
        return nil
    }

    private func change(_ make: (inout CrewDayReport) -> Void) {
        guard canFinish, var changed = report else { return }
        make(&changed)
        // One the server refused is being put right: it is a draft until it is sent again.
        changed.stage = .draft
        problem = reports.keep(changed) ? nil : "This device has no room left to keep the report. Free some space, then try again."
        // As it was kept: its day may have ended while this was open.
        report = reports.report(of: homeId) ?? changed
    }

    private func take(_ names: [String]) {
        change { report in
            for gone in report.photos where !names.contains(gone.id) {
                reports.forget(gone.id, of: report)
            }
            report.photos = names.map { name in
                report.photos.first { $0.id == name }
                    ?? .init(id: name, addedAt: Date(), takenAt: tray.photos.first { $0.path == name }?.takenAt)
            }
        }
    }

    private func finish() {
        pressed = true
        guard canFinish, missing == nil, let report else { return }
        if reports.finish(report) { onClose() } else { problem = "This device couldn't keep the report. Free some space, then try again." }
    }

    /// Something is left after all: nothing of it goes as done.
    private func leaveUnfinished(_ then: @MainActor () -> Void) {
        isUnfinished = true
        if wasFinished { change { _ in } }
        then()
    }

    /// However it was closed. What was made stays; an empty one leaves nothing behind; one that was finished before and still
    /// has all it needs is finished again, since nobody would think of it as a draft.
    private func settle() {
        defer { reports.stopChanging(homeId) }
        guard canFinish else { return }
        if let report, report.photos.isEmpty, report.done.isEmpty, report.note.isEmpty, report.proofNote?.isEmpty != false {
            reports.remove(report)
        } else if wasFinished, !isUnfinished, let report, report.stage == .draft, missing == nil {
            _ = reports.finish(report)
        }
    }
}

/// Photo numbers follow the upload tray. Assigning one again moves it, so it cannot stand for two kinds of proof.
private struct CrewDayReportProof: View {
    let report: CrewDayReport
    let change: ((inout CrewDayReport) -> Void) -> Void

    var body: some View {
        if let needs = report.proofNeeded, !needs.isEmpty {
            CrewDayHeading(text: "What the photos show")
            CrewDayChecks(items: needs.map(\.label))
            ForEach(Array(report.photos.enumerated()), id: \.element.id) { index, photo in
                CrewDayField(label: "Photo \(index + 1)", isGroup: true) {
                    CrewDayPills(
                        choices: needs.map { (Optional($0.key), $0.label) } + [(nil, "Other")],
                        isOn: { photo.proofKey == $0 },
                        pick: { set($0, for: photo.id) }
                    )
                }
                .accessibilityIdentifier("crewDay.report.proof.\(index)")
            }
        }
        if report.asksWhy {
            CrewDayTextBox(
                label: "Why is there none?",
                text: Binding(get: { report.proofNote ?? "" }, set: { text in change { $0.proofNote = text } }),
                hint: report.missingProof.map(\.label).joined(separator: ", "),
                limit: 300,
                lines: 2...5,
                identifier: "crewDay.report.proofNote"
            )
        }
    }

    private func set(_ key: String?, for id: String) {
        change { next in
            guard let index = next.photos.firstIndex(where: { $0.id == id }) else { return }
            next.photos[index].proofKey = key
        }
    }
}
