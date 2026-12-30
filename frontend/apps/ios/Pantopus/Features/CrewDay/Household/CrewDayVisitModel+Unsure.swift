//
//  CrewDayVisitModel+Unsure.swift
//  Pantopus
//
//  A tap that takes money and whose answer got lost. Nobody knows yet whether it went through, so nothing pays again until the
//  server says that it still waits: not after a while, not after a failed read, and not after the app was closed.
//

import Foundation

struct CrewDayUnsure: Codable, Equatable {
    /// The tap: `pay`, `card`, `looks_good`, `case_accept` or `approve_extra`.
    let key: String
    /// Before this the server may still be at it: that it waits means nothing yet.
    let until: Date
    /// The bank was asked in between, so the payment company is asked as well.
    var asksBank = false

    static let paying: Set<String> = ["pay", "card", "looks_good", "case_accept", "approve_extra"]

    init(key: String) {
        (self.key, until) = (key, Date(timeIntervalSinceNow: 180))
    }

    var words: String {
        key == "approve_extra"
            ? "We didn't hear back, so we can't say yet whether you approved the extra work. Please don't approve it again yet."
            : "We didn't hear back, so we can't say yet whether you paid. Please don't pay again yet."
    }

    /// Whether this visit still asks for the same tap.
    @MainActor
    func isOffered(by visit: CrewDayVisitDTO) -> Bool {
        let keys = Set(visit.actions.map(\.key))
        return switch key {
        case "pay", "card": visit.payBeside("pay") != nil || (visit.status == "payment_failed" && keys.contains("fix_card"))
        case "case_accept": visit.problem?.can?.answer == true
        default: keys.contains(key)
        }
    }

    // MARK: On this device

    private static let place = "crewDay.unsure"

    private static var all: [String: CrewDayUnsure] {
        get {
            UserDefaults.standard.data(forKey: place).flatMap { try? JSONDecoder().decode([String: CrewDayUnsure].self, from: $0) } ?? [:]
        }
        set {
            if newValue.isEmpty { return UserDefaults.standard.removeObject(forKey: place) }
            if let data = try? JSONEncoder().encode(newValue) { UserDefaults.standard.set(data, forKey: place) }
        }
    }

    static func kept(for visit: String) -> CrewDayUnsure? {
        all[visit]
    }

    /// Written before the tap goes out, for an app that is closed meanwhile. Nil once the answer is known.
    static func keep(_ mark: CrewDayUnsure?, for visit: String) {
        guard mark != nil || all[visit] != nil else { return }
        all[visit] = mark
    }
}

extension CrewDayVisitModel {
    /// The answer to a tap that takes money got lost: the visit is read, and until that is clear nothing here pays.
    func lost(_ key: String, _ error: (any Error)?, asksBank: Bool = false) async {
        var mark = CrewDayUnsure.kept(for: id) ?? CrewDayUnsure(key: key)
        mark.asksBank = asksBank
        CrewDayUnsure.keep(mark, for: id)
        problem = nil
        if case .server(503, _) = error as? APIError, let error { unsureWords = CrewDayErrors.message(error) } else { unsureWords = nil }
        unsure = mark
        await readAgain()
        stepped += 1
    }

    /// The visit as the server just said it: the mark goes once the tap isn't asked for any more, or still is after its time.
    func clearUnsure(_ visit: CrewDayVisitDTO) {
        guard let mark = unsure, !mark.isOffered(by: visit) || mark.until <= .now else { return }
        (unsure, unsureWords) = (nil, nil)
        CrewDayUnsure.keep(nil, for: id)
    }

    /// "Check my payment".
    func checkPayment() async {
        guard let mark = unsure, isFree else { return }
        await checking {
            let endpoint = mark.asksBank ? CrewDayEndpoints.cardCheck(visit: id) : CrewDayEndpoints.read(visit: id)
            do {
                let answer: CrewDayVisitAnswer = try await APIClient.shared.request(endpoint)
                show(answer.booking)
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
