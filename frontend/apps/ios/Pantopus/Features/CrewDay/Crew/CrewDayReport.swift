//
//  CrewDayReport.swift
//  Pantopus
//
//  The report of one finished stop, as its worker made it and as it is kept on this phone.
//

import Foundation

/// One stop's report as its worker made it.
struct CrewDayReport: Codable, Equatable, Identifiable {
    struct Photo: Codable, Equatable, Identifiable {
        /// The name of its file here.
        let id: String
        /// Where the server keeps it, once it went up.
        var path: String?
        let addedAt: Date
        /// When it was taken; nil where that isn't known, and then nobody is told a time.
        var takenAt: Date?
        /// A local photo keeps one role even when its upload is retried.
        var proofKey: String?
    }

    enum Stage: String, Codable {
        /// Still being filled in.
        case draft
        /// Finished: it goes as soon as it can.
        case waiting
        /// The server read it and said no; its words are in `said`.
        case needsYou
        /// The worker isn't on this route any more: nothing is sent, and the address is gone from here.
        case offRoute
    }

    let homeId: String
    let account: String
    let dayId: String
    /// The stop as the worker knows it, its address while that is open to them.
    var place: String
    var photos: [Photo] = []
    var proofNeeded: [CrewDayProofKey]?
    var proofNote: String?
    /// A report begun on an older app or from a minimal route can be missing the list.
    var needsProofNote: Bool?
    /// What was ticked of the work that was agreed.
    var done: [String] = []
    var note = ""
    var stage = Stage.draft
    var said: String?
    /// When the worker finished it, by this device's clock: only to say so here. The server's clock starts everything else.
    var finishedAt: Date?
    var changedAt = Date()
    /// "Home A", for when its day has ended.
    var label: String?
    /// What there was to tick when it was begun, in the crew's words, ticked or not.
    var agreed: [String]?
    /// The end of its day where the visit is; nil where the server didn't say.
    var dayEnds: Date?
    var begunAt: Date?
    /// The crew's words have gone from it; what the worker made is all there.
    var isTrimmed: Bool?

    /// When the last picture was taken, only where every one of them says so.
    var takenAt: Date? {
        photos.allSatisfy { $0.takenAt != nil } ? photos.compactMap(\.takenAt).max() : nil
    }

    static let closedPlace = "A stop on your old route"
    /// The home moved or closed, and its name on the day isn't known here.
    static let namelessPlace = "A home on your route"

    var id: String {
        homeId
    }

    /// The words the household reads: what was done, then the worker's own. The server takes 500 letters, and the
    /// worker's own come first where both don't fit.
    var summary: String {
        // The server leaves out the same signs; what it keeps is compared with these words.
        let plain = String(String.UnicodeScalarView(note.unicodeScalars.filter { $0.value > 31 || [9, 10].contains($0.value) }))
        let words = plain.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !done.isEmpty else { return Self.fitting(words) }
        // It only goes with every line ticked. A number would tell the household nothing.
        let said = done.contains(where: Self.isNumber) ? "The agreed work is done." : "Done: \(done.joined(separator: ". "))."
        let both = words.isEmpty ? said : "\(said) \(words)"
        return both.utf16.count <= 500 || words.isEmpty ? Self.fitting(both) : Self.fitting(words)
    }

    /// As the server counts them: an emoji is two letters or more there.
    private static func fitting(_ words: String) -> String {
        var words = words
        while words.utf16.count > 500 {
            words.removeLast()
        }
        return words.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

extension CrewDayReport {
    var body: CrewDayCrewEndpoints.Done {
        .init(
            photoPaths: photos.compactMap(\.path),
            summary: summary,
            capturedAt: takenAt?.formatted(.iso8601),
            proof: proof,
            proofNote: why
        )
    }

    var missingProof: [CrewDayProofKey] {
        (proofNeeded ?? []).filter { item in !photos.contains { $0.proofKey == item.key } }
    }

    var asksWhy: Bool {
        !missingProof.isEmpty || (needsProofNote == true && (proofNeeded ?? []).isEmpty)
    }

    var why: String? {
        guard asksWhy, let note = proofNote?.trimmingCharacters(in: .whitespacesAndNewlines), !note.isEmpty else { return nil }
        return note
    }

    /// The server receives only uploaded paths and the names it gave us.
    var proof: [String: [String]]? {
        guard let proofNeeded, !proofNeeded.isEmpty else { return nil }
        var groups: [String: [String]] = [:]
        for item in proofNeeded {
            groups[item.key] = photos.filter { $0.proofKey == item.key }.compactMap(\.path)
        }
        return groups
    }
}
