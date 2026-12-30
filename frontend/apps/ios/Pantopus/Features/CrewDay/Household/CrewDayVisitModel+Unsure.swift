//
//  CrewDayVisitModel+Unsure.swift
//  Pantopus
//
//  A tap that takes money and whose answer got lost. Nobody knows yet whether it went through, so nothing pays again until the
//  server says that it still waits: not after a while, not after a failed read, and not after the app was closed.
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

    /// Whether anything on it takes money or a card: none of that before this tap's end is known.
    static func asks(_ visit: CrewDayVisitDTO) -> Bool {
        visit.payBeside("pay") != nil || visit.problem?.can?.answer == true
            || visit.actions.contains { ["fix_card", "looks_good", "approve_extra"].contains($0.key) }
    }

    // MARK: On this device

    private static let file = CrewDayNoteFile()

    private static var all: [String: CrewDayUnsure] {
        file.read().flatMap { try? JSONDecoder().decode([String: CrewDayUnsure].self, from: $0) } ?? [:]
    }

    /// False where this device couldn't keep it.
    @discardableResult
    private static func write(_ all: [String: CrewDayUnsure]) -> Bool {
        guard !all.isEmpty else {
            file.remove()
            return true
        }
        guard let data = try? JSONEncoder().encode(all) else { return false }
        return file.write(data)
    }

    @MainActor private static var me: String {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return ""
    }

    @MainActor
    static func kept(for visit: String) -> CrewDayUnsure? {
        all[visit].flatMap { $0.account == me ? $0 : nil }
    }

    /// Signing out leaves none, and another account none of the one before.
    static func keepOnly(_ stays: (String) -> Bool) {
        let (now, left) = (all, all.filter { stays($0.value.account) })
        if left.count != now.count { write(left) }
    }

    /// True only when it is on this device: the write went through, and what is read back is this very tap.
    @MainActor
    func keep(for visit: String) -> Bool {
        guard !account.isEmpty, account == Self.me else { return false }
        var now = Self.all
        now[visit] = self
        return Self.write(now) && Self.kept(for: visit)?.id == id
    }

    static func forget(_ visit: String) {
        var now = all
        if now.removeValue(forKey: visit) != nil { write(now) }
    }
}

/// The tap never left this device.
struct CrewDayNotStarted: Error {
    static let words = "This couldn't start, because your phone couldn't save it first. Nothing was sent."
}

/// A request with the number of its tap beside what it says.
private struct CrewDayTry: Encodable {
    let body: (any Encodable & Sendable)?
    let number: UUID

    private enum CodingKeys: String, CodingKey {
        case number = "try_id"
    }

    func encode(to encoder: any Encoder) throws {
        try body?.encode(to: encoder)
        var fields = encoder.container(keyedBy: CodingKeys.self)
        try fields.encode(number.uuidString.lowercased(), forKey: .number)
    }
}

extension Endpoint {
    /// Leaves only while the note of this very tap is on the device, for the person who is signed in. Asked last, right before
    /// it goes: whoever signed out meanwhile took the note along.
    func leaves(with note: CrewDayUnsure, of visit: String) -> Endpoint {
        let said: (any Encodable & Sendable)? = note.isNumbered ? CrewDayTry(body: body, number: note.id) : body
        return Endpoint(method: method, path: path, query: query, body: said, headers: headers, timeout: timeout) {
            guard CrewDayUnsure.kept(for: visit)?.id == note.id else { throw CrewDayNotStarted() }
        }
    }
}

extension CrewDayVisitModel {
    /// A tap whose end nobody knows, while the visit asks for money or a card. Nothing pays meanwhile.
    var unsure: CrewDayUnsure? {
        guard let pending, let visit, CrewDayUnsure.asks(visit) else { return nil }
        return pending
    }

    /// A tap that takes money, written down first. Nothing goes out where that can't be done.
    func noted(_ key: String, _ endpoint: Endpoint, isApproval: Bool = false) throws -> Endpoint {
        turn += 1
        let mark = CrewDayUnsure(key: key, visit: visit, isApproval: isApproval)
        guard mark.keep(for: id) else { throw CrewDayNotStarted() }
        noted = mark
        return endpoint.leaves(with: mark, of: id)
    }

    /// The bank wants the household itself to approve it. Its page opens only with a note of its own on the device, in place of
    /// the first tap's, which is over with that.
    func bank(_ key: String) -> CrewDayCardFlow.Bank {
        { open in
            let check = try self.noted(key, CrewDayEndpoints.cardCheck(visit: self.id), isApproval: true)
            await open()
            return try await self.told(APIClient.shared.request(check))
        }
    }

    /// Nothing is left to wait for: the note goes, here and on the device.
    func answered() {
        (noted, pending, pendingWords) = (nil, nil, nil)
        CrewDayUnsure.forget(id)
    }

    /// The answer with the visit in it. Its end is certain. The note goes only where the server allows another tap. Else it stays on the
    /// device until the visit
    /// is paid or the server allows one: it is asked again whenever the visit is read (`settleEnded`).
    func ended(_ attempt: CrewDayTryDTO?) {
        // Nothing went out: an older note stays as it was.
        guard let noted else { return }
        guard noted.isNumbered, attempt?.again == false else { return answered() }
        isOver(noted, attempt)
    }

    /// What the server says of a tap that was answered. Where its note still stands, the panel says it.
    func words(of attempt: CrewDayTryDTO?) -> String? {
        unsure == nil ? attempt?.text : nil
    }

    /// A clear no to it. No visit comes with one, so the note stays even where another tap is allowed: until the page is read.
    func refused(_ error: any Error) {
        guard let noted else { return }
        let attempt = CrewDayTryDTO.from(error)
        isOver(noted, attempt, waitsForPage: !noted.isNumbered || attempt?.again != false)
    }

    private func isOver(_ mark: CrewDayUnsure, _ attempt: CrewDayTryDTO?, waitsForPage: Bool = false) {
        var mark = mark
        (mark.isOver, mark.waitsForPage) = (true, waitsForPage)
        // Where that can't be written, the note stays as it was: open.
        _ = mark.keep(for: id)
        (noted, pending, pendingWords) = (nil, mark, attempt?.text)
    }

    /// Whether an answer leaves the end of the noted tap open. One that says nothing of its number does.
    func leavesOpen(_ attempt: CrewDayTryDTO?) -> Bool {
        guard let noted, noted.isNumbered else { return false }
        guard let attempt, attempt.isOf(noted.id) else { return true }
        return !attempt.known
    }

    func leavesOpen(_ error: any Error) -> Bool {
        guard let noted, !(error is CrewDayNotStarted) else { return false }
        if error is CrewDayOpenEnd { return true }
        return noted.isNumbered ? leavesOpen(CrewDayTryDTO.from(error)) : CrewDayErrors.leavesOpen(error)
    }

    /// The answer to a tap that takes money got lost, or says that nobody knows: the visit is read, and nothing here pays.
    func lost(_ key: String, _ error: (any Error)?, says text: String? = nil) async {
        let mark = noted ?? CrewDayUnsure(key: key, visit: visit)
        _ = mark.keep(for: id)
        noted = nil
        problem = nil
        pendingWords = text ?? (error as? CrewDayOpenEnd)?.text ?? error.flatMap(CrewDayTryDTO.from)?.text
        if pendingWords == nil, case .server(503, _) = error as? APIError, let error { pendingWords = CrewDayErrors.message(error) }
        pending = mark
        await readAgain()
        stepped += 1
    }

    /// The visit as the server just said it. Paid is paid. A tap without a number is over once the page doesn't ask for it any
    /// more; one with a number only when the server says so.
    func clearUnsure(_ visit: CrewDayVisitDTO) {
        guard let mark = pending else { return }
        if mark.waitsForPage || ["paid", "refunded"]
            .contains(visit.status) || (!mark.isNumbered && !mark.isOffered(by: visit)) { answered() }
    }

    /// A tap that has ended waits for the server to allow another one. Asked once for each read of the visit, without a word:
    /// nobody has to tap "Check again" for what ended long ago. Without an answer the note stays for the next read.
    func settleEnded(unless isBusy: () -> Bool = { false }) async {
        guard let mark = pending, mark.isOver, mark.isNumbered else { return }
        let asked = turn
        let endpoint = CrewDayEndpoints.settle(visit: id, number: mark.id)
        guard let answer: CrewDayVisitAnswer = try? await APIClient.shared.request(endpoint) else { return }
        // A step taken meanwhile knows better.
        guard asked == turn, pending == mark, !isBusy(), let attempt = answer.attempt, attempt.isOf(mark.id), attempt.known else { return }
        if attempt.again { answered() } else { pendingWords = attempt.text }
        show(answer.booking)
    }

    /// "Check again": what became of that very tap.
    func checkPayment() async {
        guard let mark = unsure, isFree else { return }
        await checking {
            let endpoint = mark.isNumbered ? CrewDayEndpoints.settle(visit: id, number: mark.id)
                : mark.isApproval ? CrewDayEndpoints.cardCheck(visit: id) : CrewDayEndpoints.read(visit: id)
            do {
                let answer: CrewDayVisitAnswer = try await APIClient.shared.request(endpoint)
                if mark.isApproval, answer.attempt?.outcome == "void", CrewDayUnsure.asks(answer.booking) {
                    // The app closed before it asked how the approval went. The bank may have it all the same.
                    show(answer.booking)
                    await checkApproval(mark.key)
                } else {
                    settled(mark, answer)
                }
            } catch {
                // An older server knows of no numbers: the visit's own page decides.
                if mark.isNumbered, CrewDayErrors.isGone(error) {
                    if await readAgain(), let visit, visit.tries == nil, !mark.isOffered(by: visit) { return answered() }
                    pendingWords = "We still don't know. \(mark.please) Check again in a few minutes."
                } else {
                    toast = ToastMessage(text: CrewDayErrors.message(error), kind: .error)
                }
            }
        }
    }

    private func checkApproval(_ key: String) async {
        do {
            let check = try noted(key, CrewDayEndpoints.cardCheck(visit: id), isApproval: true)
            let answer: CrewDayVisitAnswer = try await APIClient.shared.request(check)
            guard let mark = noted else { return }
            pending = mark
            settled(mark, answer)
            noted = nil
        } catch {
            if leavesOpen(error) { return await lost(key, error) }
            let went = noted != nil
            refused(error)
            if went { await readAgain() }
            if unsure == nil {
                problem = CrewDayErrors.message(error)
            } else {
                toast = ToastMessage(text: CrewDayErrors.message(error), kind: .error)
            }
        }
    }

    private func settled(_ mark: CrewDayUnsure, _ answer: CrewDayVisitAnswer) {
        let attempt = answer.attempt.flatMap { !mark.isNumbered || $0.isOf(mark.id) ? $0 : nil }
        if let attempt, attempt.known {
            if attempt.again { answered() } else { isOver(mark, attempt) }
        }
        show(answer.booking)
        if unsure == nil {
            // What became of it stands beside the button that is back.
            if attempt?.again == true { problem = attempt?.text }
            stepped += 1
        } else {
            // One that has ended says so itself (`CrewDayUnsure.words`).
            let unknown = attempt?.known == true ? nil : "We still don't know. \(mark.please) Check again in a few minutes."
            pendingWords = attempt?.text ?? unknown
        }
    }
}
