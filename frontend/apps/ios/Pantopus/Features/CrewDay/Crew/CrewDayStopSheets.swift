//
//  CrewDayStopSheets.swift
//  Pantopus
//
//  After a stop, what was done until then, so that a manager can offer a price for that part.
//

import SwiftUI

/// "What was done?", from the lines the visit includes. It can be sent again until a price is offered.
struct CrewDayStopReportSheet: View {
    let page: CrewDayHomePageDTO
    let model: CrewDayHomeModel
    @State private var done: Set<String>
    @State private var note: String
    @State private var tray: CrewDayPhotoTray
    @State private var pressed = false
    private let before: CrewDayStopDTO.Report?

    init(page: CrewDayHomePageDTO, model: CrewDayHomeModel) {
        self.page = page
        self.model = model
        before = page.home.stop?.report
        _done = State(initialValue: Set(before?.done ?? []))
        _note = State(initialValue: before?.note ?? "")
        _tray = State(initialValue: CrewDayPhotoTray(place: .answer(homeId: page.id), most: 8, kept: before?.photos ?? []))
    }

    /// What the visit includes, then the extras the home took, each once.
    private var lines: [String] {
        let all = page.included + page.home.extras.filter { $0.state != "released" }.map(\.label)
        return all.enumerated().filter { index, line in !line.isEmpty && all.firstIndex(of: line) == index }.map(\.element)
    }

    private var words: String {
        note.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var isEmpty: Bool {
        done.isEmpty && words.isEmpty && tray.paths.isEmpty
    }

    private var isChanged: Bool {
        let sent: [String] = before?.photos.map(\.path) ?? []
        if tray.paths != sent || note != (before?.note ?? "") { return true }
        return done != Set(before?.done ?? [])
    }

    var body: some View {
        CrewDaySheet(
            title: "What was done?",
            line: "The price for the finished part goes by this. The household can read it too.",
            holdsWork: isChanged,
            isBusy: model.busy != nil || tray.isMoving,
            detents: [.large],
            onClose: model.close
        ) {
            CrewDayField(label: "Tick what is finished", hint: "Only what is completely finished.", isGroup: true) {
                VStack(spacing: Spacing.s2) {
                    ForEach(lines, id: \.self) { line in
                        CrewDayChoice(title: line, isBox: true, isOn: done.contains(line)) { done.formSymmetricDifference([line]) }
                    }
                }
            }
            CrewDayTextBox(
                label: "What is left, and how you left it (optional)",
                text: $note,
                placeholder: "Front done. Back not started.",
                lines: 3...8,
                identifier: "crewDay.stopReport.note"
            )
            CrewDayField(label: "Photos (optional)", hint: "Only from a safe place.", isGroup: true) { CrewDayPhotoPicker(tray: tray) }
        } dock: {
            CrewDayProblemNote(text: model.problem ?? (pressed && isEmpty ? "Tick what is finished, or say what is left." : nil))
            PrimaryButton(title: "Send what was done", isLoading: model.busy == "stop_report", isEnabled: !tray.isBusy) {
                pressed = true
                guard !isEmpty else { return }
                let body = CrewDayStopReportBody(
                    done: lines.filter(done.contains),
                    note: words.isEmpty ? nil : words,
                    photoPaths: tray.paths
                )
                await model.run("stop_report", CrewDayStopEndpoints.stopReport(home: page.id, body), done: "Sent to your manager.")
            }
            .accessibilityIdentifier("crewDay.stopReport.send")
        }
        .environment(\.mainButtonKind, .business)
    }
}

/// The stopped work and what was done, on the home's own page.
struct CrewDayStoppedReport: View {
    let report: CrewDayStopDTO.Report

    var body: some View {
        CrewDayPanel(title: "What was done", identifier: "crewDay.stopped.report") {
            CrewDayChecks(items: report.done)
            if let note = report.note, !note.isEmpty { CrewDayWords(text: note) }
            CrewDayPhotoGrid(photos: report.photos, label: "Photo of what was done")
            if let at = report.atText { CrewDayWords(text: "Sent \(at)", isQuiet: true) }
        }
    }
}
