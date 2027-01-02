//
//  CrewDayArrived.swift
//  Pantopus
//
//  A step whose answer got lost may have arrived all the same. The page is read at once, and these say whether the step shows on
//  it. Only what the reader writes there counts, never what the other side may have done meanwhile. Taps that take money aren't
//  asked here: those have their own note (`CrewDayUnsure`).
//

import Foundation

enum CrewDayArrived {
    /// A household's step on its visit.
    static func visit(_ key: String, _ before: CrewDayVisitDTO, _ now: CrewDayVisitDTO) -> Bool {
        switch key {
        case "leave": now.status == "cancelled"
        case "access": before.access?.note != now.access?.note
        case "share": before.addressShared != now.addressShared
        case "details": before.status != now.status || request(before) != request(now)
        case "photos": request(before) != request(now)
        case "dates": before.proposal != nil && now.proposal == nil
        case "ask_date", "yes", "no", "end": asks(before.asks) != asks(now.asks)
        case "gate_ready", "decline_extra": isGone(key, before.actions, now.actions)
        default: report(key, before.problem, now.problem)
        }
    }

    /// A crew's step at one home.
    static func home(_ key: String, _ before: CrewDayHomePageDTO, _ now: CrewDayHomePageDTO) -> Bool {
        let (old, new) = (before.home, now.home)
        if isGone(key, old.actions, new.actions) { return true }
        return switch key {
        case "quote": old.priceCents != new.priceCents
        case "new_time", "ask_photo", "ask_address", "agree_date", "keep_date", "ask_end":
            asks(before.asks) != asks(now.asks) || old.visitText != new.visitText
        case "damage":
            old.existingDamage?.note != new.existingDamage?.note
                || old.existingDamage?.photos.count != new.existingDamage?.photos.count
        case "stop_report": old.stop?.report == nil && new.stop?.report != nil
        case "extra", "extra_note", "withdraw_extra":
            old.extra?.id != new.extra?.id || old.extraWaiting?.id != new.extraWaiting?.id
                || old.extraNote?.description != new.extraNote?.description
        default: report(key, old.problem, new.problem)
        }
    }

    /// A crew's step about its whole day. Nothing on the page says that a message to all its homes went out.
    static func day(_ key: String, _ before: CrewDayDetailDTO, _ now: CrewDayDetailDTO) -> Bool {
        switch key {
        case "open", "cancel": before.status != now.status
        case "move": before.can.move && !now.can.move
        case "team": before.assignedUserIds != now.assignedUserIds
        default: false
        }
    }

    /// A household's step on its request.
    static func request(_ key: String, _ before: CrewDayRequestDTO, _ now: CrewDayRequestDTO) -> Bool {
        switch key {
        case "change": before.months != now.months || before.fit != now.fit
        case "neighbors": before.neighbors != now.neighbors
        default: before.status != now.status || offers(before) != offers(now)
        }
    }

    static func isGone(_ key: String, _ before: [CrewDayActionDTO], _ now: [CrewDayActionDTO]) -> Bool {
        before.contains { $0.key == key } && !now.contains { $0.key == key }
    }

    // MARK: What is compared. A photo's address is another one with every read, its path isn't.

    private static func report(_ key: String, _ before: CrewDayProblemDTO?, _ now: CrewDayProblemDTO?) -> Bool {
        switch key {
        case "report": words(before) != words(now)
        case "appeal": before?.can?.appeal == true && now?.can?.appeal != true
        case _ where key.hasPrefix("case_"): offer(before) != offer(now)
        default: false
        }
    }

    private static func request(_ visit: CrewDayVisitDTO) -> [String] {
        guard let request = visit.request else { return [] }
        return [request.optionId, request.note ?? ""] + request.addOnIds + request.photos.map(\.path)
    }

    private static func words(_ problem: CrewDayProblemDTO?) -> [String] {
        guard let problem else { return [] }
        return [problem.status, problem.note ?? ""] + problem.photos.map(\.path)
    }

    private static func offer(_ problem: CrewDayProblemDTO?) -> [String] {
        guard let problem else { return [] }
        return [problem.status, problem.offer?.id ?? "", problem.offer?.status ?? "", "\(problem.can?.appeal == true)"]
    }

    private static func asks(_ asks: [CrewDayAskDTO]) -> [String] {
        asks.map { "\($0.id) \($0.state)" }
    }

    private static func offers(_ request: CrewDayRequestDTO) -> [String] {
        request.offers.map { "\($0.id) \($0.status) \($0.works != nil) \($0.recommendedByMe)" }
    }
}

/// One press that reaches every home, with its number. While its answer is missing, the same press again sends the same number,
/// and no home gets it twice.
struct CrewDayPress {
    let number = UUID().uuidString.lowercased()
    /// The words, or the minutes and the date: anything else is another press.
    let said: String
}

extension CrewDayPageModel {
    func number(of key: String, saying said: String) -> String {
        if let press = unanswered[key], press.said == said { return press.number }
        let press = CrewDayPress(said: said)
        unanswered[key] = press
        return press.number
    }

    /// A clear no ends the press. No answer, a server that was too busy, and a page that changed meanwhile don't.
    func refused(_ key: String, _ error: any Error) {
        if CrewDayErrors.isBusy(error) || CrewDayErrors.code(error) == "CHANGED" { return }
        switch error as? APIError {
        case .clientError, .unauthorized, .forbidden, .notFound: unanswered[key] = nil
        default: break
        }
    }

    /// Read again after a lost answer. Where the step arrived, its sheet closes, and the page says the rest.
    func lookAfter(_ key: String, since before: CrewDayDetailDTO?) {
        guard let before, busy == nil, problemKey == key, let day, CrewDayArrived.day(key, before, day) else { return }
        problem = nil
        sheet = nil
        NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
    }
}

extension CrewDayVisitModel {
    /// After a step that wasn't confirmed: the visit is read again where the page may be wrong by now. True where the step
    /// arrived and only its answer was lost. Then its sheet closes, no fault is left behind, and the page says the rest.
    func lookAfter(_ key: String, _ error: any Error, pays: Bool, since before: CrewDayVisitDTO?) async -> Bool {
        let isLost = !pays && CrewDayErrors.leavesOpen(error)
        let isOld = Self.changed.contains(CrewDayErrors.code(error) ?? "") || (pays && pending != nil) || key == "leave"
        guard isLost || isOld else { return false }
        let asked = sheet
        let isRead = await readAgain()
        if isOld { termsAreOld = !isRead }
        if CrewDayErrors.code(error) == "BANK_SILENT", let text = problem {
            // It waits for the bank, and the page that was just read says so itself: no fault stays behind.
            problem = nil
            toast = ToastMessage(text: text, kind: .neutral)
        }
        guard isLost, isRead, let before, let visit, CrewDayArrived.visit(key, before, visit) else { return false }
        problem = nil
        if sheet == asked { sheet = nil }
        stepped += 1
        NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
        return true
    }

    /// What the sheet asked about is over, by this tap or another one. A canceled visit says so itself: no fault stays beside it.
    func settled(_ asked: Sheet, in visit: CrewDayVisitDTO) {
        sheet = nil
        guard asked == .leave || asked == .dropDates, visit.status == "cancelled", problem != nil else { return }
        problem = nil
        stepped += 1
        NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
    }
}
