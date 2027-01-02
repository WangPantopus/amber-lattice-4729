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
        // The crew's price changes the status too, and the home's new details would be lost without a word.
        case "details": request(before) != request(now) || (before.status != "price_pending" && now.status == "price_pending")
        case "photos": request(before) != request(now)
        case "dates": before.proposal != nil && now.proposal == nil
        case "ask_date": isAsked("date", by: "household", before.asks, now.asks)
        case "yes": became(["answered", "moving"], before.asks, now.asks)
        case "no": became(["refused"], before.asks, now.asks)
        case "end": became(["taken_back"], before.asks, now.asks)
        case "gate_ready", "decline_extra": isGone(key, before.actions, now.actions)
        default: report(key, before.problem, now.problem)
        }
    }

    /// A crew's step at one home.
    static func home(_ key: String, _ before: CrewDayHomePageDTO, _ now: CrewDayHomePageDTO) -> Bool {
        let (old, new) = (before.home, now.home)
        if let asked = question(key, before, now) { return asked }
        if isGone(key, old.actions, new.actions) { return true }
        return switch key {
        case "quote": old.priceCents != new.priceCents
        case "damage":
            old.existingDamage?.note != new.existingDamage?.note
                || old.existingDamage?.photos.count != new.existingDamage?.photos.count
        case "stop_report": old.stop?.report == nil && new.stop?.report != nil
        case "extra", "extra_note", "withdraw_extra":
            old.extra?.id != new.extra?.id || old.extraWaiting?.id != new.extraWaiting?.id
                || old.extraNote?.description != new.extraNote?.description
        default: answer(key, old.problem, new.problem)
        }
    }

    /// The crew's questions, answers and new dates; nil for any other step. Their buttons go away as well when the home answers,
    /// moves or leaves, so only the crew's own question or dates count.
    private static func question(_ key: String, _ before: CrewDayHomePageDTO, _ now: CrewDayHomePageDTO) -> Bool? {
        let (old, new) = (before.home, now.home)
        return switch key {
        case "ask_photo": isAsked("photo", by: "crew", before.asks, now.asks)
        case "ask_address": isAsked("address", by: "crew", before.asks, now.asks)
        case "agree_date": became(["offered", "answered", "moving"], before.asks, now.asks)
        case "keep_date": became(["refused"], before.asks, now.asks)
        case "ask_end": became(["taken_back"], before.asks, now.asks)
        // Every offer of dates has its own number, also one with the same dates.
        case "new_time": new.newDates?.dates.isEmpty == false && old.newDates?.id != new.newDates?.id
        default: nil
        }
    }

    /// A crew's step about its whole day. Nothing on the page says that a message to all its homes went out.
    static func day(_ key: String, _ before: CrewDayDetailDTO, _ now: CrewDayDetailDTO) -> Bool {
        switch key {
        case "open": before.status != now.status
        // A worker who starts the day changes its status too.
        case "cancel": before.status != now.status && now.status == "cancelled"
        case "move": before.can.move && !now.can.move
        // The day goes ahead: whether by this press or a colleague's, there is nothing left to press.
        case "confirm": !before.offer.confirmed && now.offer.confirmed
        case "team": before.assignedUserIds != now.assignedUserIds
        default: false
        }
    }

    /// A household's step on its request.
    static func request(_ key: String, _ before: CrewDayRequestDTO, _ now: CrewDayRequestDTO) -> Bool {
        switch key {
        case "change": before.months != now.months || before.fit != now.fit
        case "neighbors": before.neighbors != now.neighbors
        case "still_right": before.can?.stillRight == true && now.can?.stillRight == false
        case "renew": before.can?.renew == true && now.can?.renew == false
        case "ask_others": before.can?.askOthers == true && now.can?.askOthers == false
        default: offer(key, before.offers, now.offers)
        }
    }

    /// Only the offer that was pressed: another crew's new one says nothing about it. The key is its id, alone for "choose".
    private static func offer(_ key: String, _ before: [CrewDayProposalDTO], _ now: [CrewDayProposalDTO]) -> Bool {
        let parts = key.split(separator: " ").map(String.init)
        let chosen = before.first { $0.can?.changeMind == true }?.id
        guard let id = key == "mind" ? chosen : parts.last,
              let old = before.first(where: { $0.id == id }), let new = now.first(where: { $0.id == id }) else { return false }
        return switch parts.count > 1 ? parts[0] : key {
        case "works": (old.works == nil) != (new.works == nil) || old.works?.isFirst != new.works?.isFirst
        case "recommend": old.recommendedByMe != new.recommendedByMe
        case "again": !old.askedAgain && new.askedAgain
        case "mind": new.status == "pending"
        default: old.status != "chosen" && new.status == "chosen" && new.can?.changeMind == true
        }
    }

    static func isGone(_ key: String, _ before: [CrewDayActionDTO], _ now: [CrewDayActionDTO]) -> Bool {
        before.contains { $0.key == key } && !now.contains { $0.key == key }
    }

    // MARK: What is compared. A photo's address is another one with every read, its path isn't.

    private static func report(_ key: String, _ before: CrewDayProblemDTO?, _ now: CrewDayProblemDTO?) -> Bool {
        switch key {
        case "report": words(before) != words(now)
        case "appeal": isAppealed(before, now)
        // The report stays open, and its help can't be asked for twice.
        case "case_help": before?.can?.help == true && now?.status == "open" && now?.can?.help == false
        case "case_accept": isSameOffer(before, now) && now?.offer?.status == "accepted" && offer(before) != offer(now)
        case "case_decline": isSameOffer(before, now) && now?.offer?.status == "declined" && offer(before) != offer(now)
        // A new offer of the crew doesn't take the report back.
        case "case_withdraw": before?.status == "open" && now?.status != "open"
        default: false
        }
    }

    /// What the crew says to a report. An explanation shows nowhere but in its history.
    private static func answer(_ key: String, _ before: CrewDayProblemDTO?, _ now: CrewDayProblemDTO?) -> Bool {
        switch key {
        case "case_finish", "case_lower_price": now?.offer != nil && before?.offer?.id != now?.offer?.id
        case "case_appeal": isAppealed(before, now)
        case "case_returned": before?.returning?.status != "reported" && now?.returning?.status == "reported"
        default: false
        }
    }

    /// Its button also goes once the other side appealed first, or the time for it is over. Only the server knows whose appeal it was.
    private static func isAppealed(_ before: CrewDayProblemDTO?, _ now: CrewDayProblemDTO?) -> Bool {
        guard before?.can?.appeal == true, let now, now.can?.appeal != true else { return false }
        return now.myAppeal == true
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

    private static func isSameOffer(_ before: CrewDayProblemDTO?, _ now: CrewDayProblemDTO?) -> Bool {
        before?.offer != nil && before?.offer?.id == now?.offer?.id
    }

    /// A new question of the reader's own side, whatever became of older ones.
    private static func isAsked(_ kind: String, by side: String, _ before: [CrewDayAskDTO], _ now: [CrewDayAskDTO]) -> Bool {
        let known = Set(before.map(\.id))
        return now.contains { $0.kind == kind && $0.by == side && !known.contains($0.id) }
    }

    /// A question that stood there already has one of these ends now.
    private static func became(_ ends: Set<String>, _ before: [CrewDayAskDTO], _ now: [CrewDayAskDTO]) -> Bool {
        before.contains { old in !ends.contains(old.state) && now.contains { $0.id == old.id && ends.contains($0.state) } }
    }
}

/// One press that reaches every home, with its number. While its answer is missing, the same press again sends the same number,
/// and no home gets it twice.
struct CrewDayPress {
    let number = UUID().uuidString.lowercased()
    /// The words, or the minutes and the date: anything else is another press.
    let said: String
    var at = Date()
    /// What the page said then of the time of each home that waited.
    var waiting: [String: CrewDayToldTime] = [:]

    /// After a while without an answer the same words, or minutes, are meant anew. The homes' times stand on the page by then.
    func isOver(_ key: String) -> Bool {
        Date().timeIntervalSince(at) > (key == "late" ? 15 : 30) * 60
    }

    /// Every home that waited then reads another time now, or waits no more, and one at least still waits: they were all told.
    func isSeen(on day: CrewDayDetailDTO) -> Bool {
        guard !waiting.isEmpty else { return false }
        let date = said.split(separator: " ").last.map(String.init)
        // A home whose card failed meanwhile left the route and not the day: the server would still tell it.
        let off = Self.open(day.routes.first { $0.date == date }?.offRoute ?? [])
        guard !off.contains(where: { waiting[$0.id] != nil }) else { return false }
        let now = Self.waiting(on: day, at: date)
        return waiting.contains { now[$0.key] != nil } && waiting.allSatisfy { now[$0.key]?.isLater(than: $0.value) ?? true }
    }

    static func waiting(on day: CrewDayDetailDTO?, at date: String?) -> [String: CrewDayToldTime] {
        let stops = day?.routes.first { $0.date == date }?.stops ?? []
        return open(stops).reduce(into: [:]) { $0[$1.id] = CrewDayToldTime($1) }
    }

    /// Those the crew still has to come to, with no work begun.
    private static func open(_ homes: [CrewDayHomeDTO]) -> [CrewDayHomeDTO] {
        homes.filter { ["booked", "on_the_way"].contains($0.status) && $0.startedText == nil && $0.stop == nil }
    }
}

/// What a home's line says of when the crew comes, as far as "Running late" changes it. Not its whole state: that its gate is
/// ready, that it wrote, or that its card needs something says nothing of a delay.
struct CrewDayToldTime: Hashable {
    private let hours: String
    /// "Told 10:15 to 10:45 AM", once the crew is on its way there.
    private let arrival: String?
    /// The crew's last question about another time that day, and whether the home can still answer it.
    private let question: String?
    private let isAsked: Bool
    private let isOutOfReach: Bool

    init(_ home: CrewDayHomeDTO) {
        let asked = home.asks.first { $0.kind == "date" && $0.by == "crew" }
        hours = home.visitText
        arrival = home.status == "on_the_way" ? home.state.line.flatMap { $0.hasPrefix("Told ") ? $0 : nil } : nil
        question = asked?.id
        isAsked = asked?.state == "offered"
        isOutOfReach = home.state.label == "Can't be reached today"
    }

    /// Where a question was open before, other hours may be the home's own yes to it, and no word of a new delay.
    func isLater(than before: CrewDayToldTime) -> Bool {
        if let question, question != before.question { return true }
        if isOutOfReach, !before.isOutOfReach { return true }
        guard !before.isAsked else { return false }
        if hours != before.hours { return true }
        guard let arrival, let was = before.arrival else { return false }
        return arrival != was
    }
}

extension CrewDayPageModel {
    func number(of key: String, saying said: String) -> String {
        if let press = unanswered[key], press.said == said, !press.isOver(key) {
            unanswered[key]?.at = Date()
            return press.number
        }
        var press = CrewDayPress(said: said)
        if key == "late" { press.waiting = CrewDayPress.waiting(on: day, at: said.split(separator: " ").last.map(String.init)) }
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
        guard let before, busy == nil, problemKey == key, let day,
              CrewDayArrived.day(key, before, day) else { return }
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
