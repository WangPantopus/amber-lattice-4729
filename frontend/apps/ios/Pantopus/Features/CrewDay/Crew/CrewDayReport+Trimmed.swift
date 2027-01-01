//
//  CrewDayReport+Trimmed.swift
//  Pantopus
//
//  A report that was begun is its worker's own: photos, note and ticks stay until it is sent or removed. What was copied into it
//  from the crew goes with the end of its day, and at once when the home isn't theirs any more: the words of the agreed work and
//  the address. Android does the same.
//

import Foundation

extension CrewDayHomeDTO {
    /// Read after its day, by the street's clock. The server calls a report late only where work never began, and says no end of
    /// the day any more.
    func isAfterItsDay(in zone: String?) -> Bool {
        guard onDay == nil, let serviceDate, !serviceDate.isEmpty else { return reportLate }
        return reportLate || serviceDate < CrewDayClock.day(Date(), in: zone)
    }
}

extension CrewDayReport {
    /// Without the server's own end of the day, the end of the day it was begun on.
    var hasEnded: Bool {
        if let dayEnds { return Date() >= dayEnds }
        return !Calendar.current.isDate(begunAt ?? finishedAt ?? changedAt, inSameDayAs: Date())
    }

    private static let number = "Agreed work "

    static func isNumber(_ line: String) -> Bool {
        line.wholeMatch(of: /Agreed work [0-9]+/) != nil
    }

    /// Each line by its place, so a tick stays where it was made. Lines in the app's own words were copied from nobody.
    @MainActor
    func trimmed() -> CrewDayReport {
        guard isTrimmed != true else { return self }
        let own = Set(CrewDayAskModel.services.map(\.label))
        let lines = (agreed ?? done).enumerated().map { index, line in
            (line: line, kept: own.contains(line) || Self.isNumber(line) ? line : "\(Self.number)\(index + 1)")
        }
        var report = self
        report.agreed = lines.map(\.kept)
        report.done = lines.filter { done.contains($0.line) }.map(\.kept)
        if ![Self.closedPlace, Self.namelessPlace].contains(place) { report.place = label ?? Self.namelessPlace }
        report.isTrimmed = true
        return report
    }

    /// Whether what the server has of this home isn't this report. It answers the same to one sent twice.
    func isAnother(than home: CrewDayHomePageDTO) -> Bool {
        let theirs = Set(home.photos.map(\.path)), ours = Set(photos.compactMap(\.path))
        if !theirs.isEmpty, theirs != ours { return true }
        guard let words = home.summary else { return false }
        // Sent before its day ended, and only the answer was lost: then the crew's words stand there, and the note tells.
        let note = note.trimmingCharacters(in: .whitespacesAndNewlines)
        return isTrimmed == true ? !words.hasSuffix(note) : words != summary
    }
}
