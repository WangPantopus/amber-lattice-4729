//
//  CrewDayVisitModel+Unsure.swift
//  Pantopus
//
//  A tap that takes money and whose answer got lost. Nobody knows yet whether it went through, so nothing pays again until the
//  server says that it still waits: not after a while, not after a failed read, and not after the app was closed.
//

import Foundation

struct CrewDayUnsure: Codable, Equatable {
    private(set) var id = UUID()
    /// The tap: `pay`, `card`, `looks_good`, `case_accept` or `approve_extra`.
    let key: String
    let tappedAt: Date
    /// Whose tap it was: nobody else on this device reads of it.
    let account: String
    /// The bank was asked in between, so the payment company is asked as well.
    var asksBank = false

    static let paying: Set<String> = ["pay", "card", "looks_good", "case_accept", "approve_extra"]

    @MainActor
    init(key: String) {
        (self.key, tappedAt, account) = (key, Date(), Self.me)
    }

    /// That it still waits means something only in a read that began three minutes after the tap: the request may be on its
    /// way until then, and the server knows nothing of it.
    func isAnswered(byReadFrom began: Date?) -> Bool {
        began.map { $0.timeIntervalSince(tappedAt) >= 180 } ?? false
    }

    var words: String {
        key == "approve_extra"
            ? "We didn't hear back, so we can't say yet whether you approved the extra work. Please don't approve it again yet."
            : "We didn't hear back, so we can't say yet whether you paid. Please don't pay again yet."
    }

    /// Whether this visit still asks for the same tap.
    func isOffered(by visit: CrewDayVisitDTO) -> Bool {
        let keys = Set(visit.actions.map(\.key))
        return switch key {
        case "pay", "card": visit.payBeside("pay") != nil || (visit.status == "payment_failed" && keys.contains("fix_card"))
        case "case_accept": visit.problem?.can?.answer == true
        default: keys.contains(key)
        }
    }

    // MARK: On this device

    private static let file = PhoneOnlyFile(name: "crew-day-payments")

    private static var all: [String: CrewDayUnsure] {
        file.read().flatMap { try? JSONDecoder().decode([String: CrewDayUnsure].self, from: $0) } ?? [:]
    }

    /// False where this device couldn't keep it.
    @discardableResult
    private static func write(_ all: [String: CrewDayUnsure]) -> Bool {
        if all.isEmpty { return file.write(nil) }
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
    static let words = "We couldn't start this, so nothing was sent and nothing was paid. Please try again."
}

extension Endpoint {
    /// Leaves only while the note of this very tap is on the device, for the person who is signed in. Asked last, right before
    /// it goes: whoever signed out meanwhile took the note along.
    func leaves(with note: CrewDayUnsure, of visit: String) -> Endpoint {
        Endpoint(method: method, path: path, query: query, body: body, headers: headers, timeout: timeout) {
            guard CrewDayUnsure.kept(for: visit)?.id == note.id else { throw CrewDayNotStarted() }
        }
    }
}

extension CrewDayVisitModel {
    /// A tap that takes money, written down first. Nothing goes out where that can't be done.
    func noted(_ key: String, _ endpoint: Endpoint) throws -> Endpoint {
        let mark = CrewDayUnsure(key: key)
        guard mark.keep(for: id) else { throw CrewDayNotStarted() }
        noted = mark
        return endpoint.leaves(with: mark, of: id)
    }

    /// The bank wants the household itself to approve it: from here on only the payment company knows how it ended.
    func noteBank(_ answer: CrewDayVisitAnswer) {
        guard answer.approve != nil, noted != nil else { return }
        noted?.asksBank = true
        _ = noted?.keep(for: id)
    }

    /// Its answer came, whatever it was.
    func answered() {
        noted = nil
        CrewDayUnsure.forget(id)
    }

    /// The answer to a tap that takes money got lost: the visit is read, and until that is clear nothing here pays.
    func lost(_ key: String, _ error: (any Error)?, asksBank: Bool = false) async {
        var mark = noted ?? CrewDayUnsure(key: key)
        mark.asksBank = mark.asksBank || asksBank
        _ = mark.keep(for: id)
        problem = nil
        if case .server(503, _) = error as? APIError, let error { unsureWords = CrewDayErrors.message(error) } else { unsureWords = nil }
        unsure = mark
        await readAgain()
        stepped += 1
    }

    /// The visit as the server just said it: the mark goes once the tap isn't asked for any more, or still is in a read that
    /// began late enough.
    func clearUnsure(_ visit: CrewDayVisitDTO, readFrom began: Date?) {
        guard let mark = unsure, !mark.isOffered(by: visit) || mark.isAnswered(byReadFrom: began) else { return }
        (unsure, unsureWords) = (nil, nil)
        answered()
    }

    /// "Check my payment".
    func checkPayment() async {
        guard let mark = unsure, isFree else { return }
        await checking {
            let endpoint = mark.asksBank ? CrewDayEndpoints.cardCheck(visit: id) : CrewDayEndpoints.read(visit: id)
            let began = Date()
            do {
                let answer: CrewDayVisitAnswer = try await APIClient.shared.request(endpoint)
                show(answer.booking, readFrom: began)
                if unsure == nil {
                    stepped += 1
                } else {
                    unsureWords = "We still don't know. Please don't \(mark.key == "approve_extra" ? "approve it" : "pay") again yet. "
                        + "Check again in a few minutes."
                }
            } catch {
                toast = ToastMessage(text: CrewDayErrors.message(error), kind: .error)
            }
        }
    }
}
