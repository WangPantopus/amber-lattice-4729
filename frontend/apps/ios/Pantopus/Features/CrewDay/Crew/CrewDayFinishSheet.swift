//
//  CrewDayFinishSheet.swift
//  Pantopus
//
//  "Report the work done": photos, what was done and a note. It works the same with and without signal: everything is
//  written down on this phone as it is made, and goes from there (`CrewDayReports`).
//

import SwiftUI

struct CrewDayFinishSheet: View {
    let page: CrewDayHomePageDTO
    let onClose: @MainActor () -> Void
    private let reports = CrewDayReports.shared
    @State private var report: CrewDayReport?
    @State private var tray: CrewDayPhotoTray
    @State private var isUnsafe = false
    @State private var pressed = false
    @State private var problem: String?
    /// It was finished before: closing the form after a change finishes it again.
    @State private var wasFinished: Bool

    init(page: CrewDayHomePageDTO, onClose: @escaping @MainActor () -> Void) {
        self.page = page
        self.onClose = onClose
        let started = CrewDayReports.shared.started(homeId: page.id, dayId: page.day.id, place: page.home.shownName)
        _report = State(initialValue: started)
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
        page.id
    }

    private var isOnline: Bool {
        NetworkMonitor.shared.isOnline
    }

    private var asked: [String] {
        page.included
    }

    var body: some View {
        CrewDaySheet(
            title: "Report the work done",
            line: page.home.shownName,
            closes: "Close",
            isBusy: tray.isBusy,
            detents: [.large],
            onClose: onClose
        ) {
            if !isOnline {
                CrewDayStateCard(
                    tone: "warn",
                    title: "No signal. You can still finish",
                    words: "Photos and notes stay on this device until you're online. Nobody is told before that."
                )
            }
            photos
            if !asked.isEmpty { ticks }
            CrewDayTextBox(
                label: asked.isEmpty ? "What you did here" : "Note for the home",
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
        .onAppear { reports.startChanging(homeId) }
        .onDisappear { settle() }
    }

    // MARK: Its parts

    private var photos: some View {
        CrewDayField(
            label: "Photos of the finished work",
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
            problem: pressed && !isAllDone ? "Tick what you did. If something's left, don't report it done yet." : nil,
            isGroup: true
        ) {
            VStack(spacing: Spacing.s2) {
                ForEach(asked, id: \.self) { work in
                    let isOn = report?.done.contains(work) == true
                    CrewDayChoice(title: work, isBox: true, isOn: isOn) {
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

    private var isAllDone: Bool {
        asked.allSatisfy { report?.done.contains($0) == true }
    }

    private var missing: String? {
        if tray.paths.isEmpty { return "Add at least one photo." }
        if !isAllDone { return "Tick what you did." }
        if report?.summary.isEmpty != false { return "Write what you did." }
        return nil
    }

    private func change(_ make: (inout CrewDayReport) -> Void) {
        guard var changed = report else { return }
        make(&changed)
        // One the server refused is being put right: it is a draft until it is sent again.
        changed.stage = .draft
        problem = reports.keep(changed) ? nil : "This device has no room left to keep the report. Free some space, then try again."
        report = changed
    }

    private func take(_ names: [String]) {
        change { report in
            for gone in report.photos where !names.contains(gone.id) {
                reports.forget(gone.id, of: report)
            }
            report.photos = names.map { name in report.photos.first { $0.id == name } ?? .init(id: name, addedAt: Date()) }
        }
    }

    private func finish() {
        pressed = true
        guard missing == nil, let report else { return }
        if reports.finish(report) { onClose() } else { problem = "This device couldn't keep the report. Free some space, then try again." }
    }

    /// However it was closed. What was made stays; an empty one leaves nothing behind; one that was finished before and still
    /// has all it needs is finished again, since nobody would think of it as a draft.
    private func settle() {
        if let report, report.photos.isEmpty, report.done.isEmpty, report.note.isEmpty {
            reports.remove(report)
        } else if wasFinished, let report, report.stage == .draft, missing == nil {
            _ = reports.finish(report)
        }
        reports.stopChanging(homeId)
    }
}
