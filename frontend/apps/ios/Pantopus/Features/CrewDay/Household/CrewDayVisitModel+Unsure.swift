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
    /// The tap: `pay`, `card`, `hold`, `looks_good`, `case_accept` or `approve_extra`.
    let key: String
    /// Whose tap it was: nobody else on this device reads of it.
    let account: String
    /// The server took its number. Else the visit's own page decides what became of it.
    var isNumbered: Bool
    /// The bank was asked in between, so the payment company is asked as well.
    var asksBank = false

    /// By the last part of the address each one goes to.
    static let taps = [
        "pay": "pay", "card": "card", "hold": "card", "looks_good": "looks-good", "case_accept": "problem-answer",
        "approve_extra": "extra-answer"
    ]

    @MainActor
    init(key: String, visit: CrewDayVisitDTO?) {
        (self.key, account) = (key, Self.me)
        isNumbered = Self.taps[key].map { visit?.tries?.contains($0) == true } ?? false
    }

    var title: String {
        switch key {
        case "approve_extra": "Check before you approve it again"
        case "hold": "Check before you try again"
        default: "Check before you pay again"
        }
    }

    var words: String {
        switch key {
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
    func noted(_ key: String, _ endpoint: Endpoint) throws -> Endpoint {
        let mark = CrewDayUnsure(key: key, visit: visit)
        guard mark.keep(for: id) else { throw CrewDayNotStarted() }
        noted = mark
        return endpoint.leaves(with: mark, of: id)
    }

    /// The bank wants the household itself to approve it. The tap is over with that, and from here on only the payment company
    /// knows how it ended.
    func noteBank(_ answer: CrewDayVisitAnswer) {
        guard answer.approve != nil, noted != nil else { return }
        noted?.asksBank = true
        noted?.isNumbered = false
        _ = noted?.keep(for: id)
    }

    /// Its answer came, whatever it was.
    func answered() {
        noted = nil
        CrewDayUnsure.forget(id)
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
    func lost(_ key: String, _ error: (any Error)?, says text: String? = nil, asksBank: Bool = false) async {
        var mark = noted ?? CrewDayUnsure(key: key, visit: visit)
        mark.asksBank = mark.asksBank || asksBank
        _ = mark.keep(for: id)
        noted = nil
        problem = nil
        pendingWords = text ?? (error as? CrewDayOpenEnd)?.text ?? error.flatMap(CrewDayTryDTO.from)?.text
        if pendingWords == nil, case .server(503, _) = error as? APIError, let error { pendingWords = CrewDayErrors.message(error) }
        pending = mark
        await readAgain()
        stepped += 1
    }

    /// A refusal that is certain. Where something else of the visit is still being asked, nothing may be tapped all the same.
    func isOver(_ error: any Error) {
        let (mark, attempt) = (noted, CrewDayTryDTO.from(error))
        answered()
        if let mark, mark.isNumbered, attempt?.again == false { (pending, pendingWords) = (mark, attempt?.text) }
    }

    /// The visit as the server just said it. Paid is paid. A tap without a number is over once the page doesn't ask for it any
    /// more; one with a number only by its own end.
    func clearUnsure(_ visit: CrewDayVisitDTO) {
        guard let mark = pending else { return }
        guard ["paid", "refunded"].contains(visit.status) || (!mark.isNumbered && !mark.isOffered(by: visit)) else { return }
        (pending, pendingWords) = (nil, nil)
        answered()
    }

    /// "Check again": what became of that very tap.
    func checkPayment() async {
        guard let mark = unsure, isFree else { return }
        await checking {
            let endpoint = mark.isNumbered ? CrewDayEndpoints.settle(visit: id, number: mark.id)
                : mark.asksBank ? CrewDayEndpoints.cardCheck(visit: id) : CrewDayEndpoints.read(visit: id)
            do {
                let answer: CrewDayVisitAnswer = try await APIClient.shared.request(endpoint)
                settled(mark, answer)
            } catch {
                // An older server knows of no numbers: the visit's own page decides.
                if mark.isNumbered, CrewDayErrors.isGone(error) {
                    await readAgain()
                    pendingWords = "We still don't know. \(mark.please) Check again in a few minutes."
                } else {
                    toast = ToastMessage(text: CrewDayErrors.message(error), kind: .error)
                }
            }
        }
    }

    private func settled(_ mark: CrewDayUnsure, _ answer: CrewDayVisitAnswer) {
        let attempt = answer.attempt.flatMap { !mark.isNumbered || $0.isOf(mark.id) ? $0 : nil }
        if let attempt, attempt.known {
            answered()
            if attempt.again { (pending, pendingWords) = (nil, nil) }
        }
        show(answer.booking)
        if unsure == nil {
            // What became of it stands beside the button that is back.
            if attempt?.again == true { problem = attempt?.text }
            stepped += 1
        } else {
            pendingWords = attempt?.text ?? "We still don't know. \(mark.please) Check again in a few minutes."
        }
    }
}
