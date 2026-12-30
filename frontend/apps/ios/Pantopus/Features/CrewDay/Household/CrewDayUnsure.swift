//
//  CrewDayUnsure.swift
//  Pantopus
//
//  The note of one tap that takes money: written down before the tap goes out, and there until the server says how it ended.
//

import Foundation

struct CrewDayUnsure: Codable, Equatable {
    /// The tap's own number. It goes with the request, and only what became of this number ends "not known".
    private(set) var id = UUID()
    /// What it is about: `pay`, `card`, `hold`, `looks_good`, `case_accept` or `approve_extra`.
    let key: String
    /// The approval on the bank's own page is a tap of its own: that moves money too.
    let isApproval: Bool
    /// Whose tap it was: nobody else on this device reads of it.
    let account: String
    /// The server took its number. Else the visit's own page decides what became of it.
    var isNumbered: Bool
    /// How it ended is certain, but something of the visit is still being asked: no other tap until the server allows one.
    var isOver = false
    /// Another tap is allowed, but the refusal that said so carried no visit: the page still shows the old terms. The note goes
    /// with the next visit that comes.
    var waitsForPage = false

    /// By the last part of the address each one goes to.
    static let taps = [
        "pay": "pay", "card": "card", "hold": "card", "looks_good": "looks-good", "case_accept": "problem-answer",
        "approve_extra": "extra-answer"
    ]

    @MainActor
    init(key: String, visit: CrewDayVisitDTO?, isApproval: Bool = false) {
        (self.key, self.isApproval, account) = (key, isApproval, Self.me)
        let tap = isApproval ? "card-check" : Self.taps[key]
        isNumbered = tap.map { visit?.tries?.contains($0) == true } ?? false
    }

    var title: String {
        switch key {
        case "approve_extra": "Check before you approve it again"
        case "hold": "Check before you try again"
        default: "Check before you pay again"
        }
    }

    var words: String {
        if waitsForPage { return "This page is from before your last tap. Check again to see how it stands now." }
        if isOver { return "Something about this visit is still being checked. \(please)" }
        return switch key {
        case "approve_extra":
            "We didn't hear back, so we can't say yet whether you approved the extra work. \(please)"
        case "hold":
            "We didn't hear back, so we can't say yet whether your new card was taken. \(please)"
        default:
            "We didn't hear back, so we can't say yet whether you paid. \(please)"
        }
    }

    var please: String {
        switch key {
        case "approve_extra": "Please don't approve it again yet."
        case "hold": "Please don't try again yet."
        default: "Please don't pay again yet."
        }
    }

    /// Whether this visit still asks for the same tap.
    func isOffered(by visit: CrewDayVisitDTO) -> Bool {
        let keys = Set(visit.actions.map(\.key))
        return switch key {
        case "pay", "card": visit.payBeside("pay") != nil || (visit.status == "payment_failed" && keys.contains("fix_card"))
        case "hold": keys.contains("fix_card")
        case "case_accept": visit.problem?.can?.answer == true
        default: keys.contains(key)
        }
    }

    /// The app closed before it asked how the bank's approval went, and the visit still asks for the payment: it is asked once
    /// more, with a new number.
    func asksBankAgain(_ attempt: CrewDayTryDTO?, _ visit: CrewDayVisitDTO) -> Bool {
        isApproval && attempt?.outcome == "void" && Self.asks(visit)
    }

    /// Whether anything on it takes money or a card: none of that before this tap's end is known.
    static func asks(_ visit: CrewDayVisitDTO) -> Bool {
        visit.payBeside("pay") != nil || visit.problem?.can?.answer == true
            || visit.actions.contains { ["fix_card", "looks_good", "approve_extra"].contains($0.key) }
    }

    // MARK: On this device

    private static let file = CrewDayNoteFile()
    /// Read, compared and written in one step, whoever else is at it.
    private static let step = NSLock()

    /// Nil where there is a file that can't be read now. One that says nothing any more counts as none.
    private static var all: [String: CrewDayUnsure]? {
        guard let data = file.read() else { return file.isThere ? nil : [:] }
        return (try? JSONDecoder().decode([String: CrewDayUnsure].self, from: data)) ?? [:]
    }

    /// False where the change isn't wanted for what stands there now, or this device couldn't keep it.
    @discardableResult
    private static func change(_ edit: (inout [String: CrewDayUnsure]) -> Bool) -> Bool {
        step.withLock {
            guard let before = all else { return false }
            var now = before
            guard edit(&now) else { return false }
            if now == before { return true }
            if now.isEmpty { return file.remove() }
            guard let data = try? JSONEncoder().encode(now) else { return false }
            return file.write(data)
        }
    }

    @MainActor private static var me: String {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return ""
    }

    /// The person who tapped is the one who is signed in.
    @MainActor var isMine: Bool {
        !account.isEmpty && account == Self.me
    }

    @MainActor
    static func kept(for visit: String) -> CrewDayUnsure? {
        all?[visit].flatMap { $0.isMine ? $0 : nil }
    }

    /// Certain that no note of this tap is on the device any more: another page of the visit had its end, with the visit.
    func isGone(from visit: String) -> Bool {
        Self.all.map { !isSame($0[visit]) } ?? false
    }

    /// Signing out leaves none, and another account none of the one before.
    static func keepOnly(_ stays: (String) -> Bool) {
        change { notes in
            notes = notes.filter { stays($0.value.account) }
            return true
        }
    }

    /// Puts a new tap down. True only when it is on this device: the write went through, and what is read back is this very tap.
    /// Never over another tap of the same person, but the one it follows.
    @MainActor
    func keep(for visit: String, after older: UUID? = nil) -> Bool {
        guard isMine else { return false }
        let isWritten = Self.change { notes in
            if let there = notes[visit], there.account == account, there.id != older { return false }
            notes[visit] = self
            return true
        }
        return isWritten && Self.kept(for: visit)?.id == id
    }

    /// What became of it, on its own note alone. A late answer never touches the note of another tap or another person.
    func update(for visit: String) {
        Self.change { notes in
            guard isSame(notes[visit]) else { return false }
            notes[visit] = self
            return true
        }
    }

    func forget(for visit: String) {
        Self.change { notes in
            guard isSame(notes[visit]) else { return false }
            notes[visit] = nil
            return true
        }
    }

    private func isSame(_ other: CrewDayUnsure?) -> Bool {
        other?.id == id && other?.account == account
    }
}
