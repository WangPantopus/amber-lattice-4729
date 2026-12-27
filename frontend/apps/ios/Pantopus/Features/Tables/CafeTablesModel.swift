//
//  CafeTablesModel.swift
//  Pantopus
//
//  A café's table requests, in Business Mode (contract 15, section 6.4). Two people of the team can answer at once: the
//  first counts, and the second reads how it stands. A lost answer isn't a no: the list is read again first.
//

import Observation
import UIKit

@Observable
@MainActor
final class CafeTablesModel {
    let businessId: String
    /// Nil until read.
    private(set) var requests: [CafeTableDTO]?
    /// Not on the team, or not allowed to answer.
    private(set) var isClosed = false
    private(set) var couldNotRead = false
    private(set) var readAt: Date?
    /// What was just answered may leave the list ("We can't"): its page can still say what happened.
    private var answered: CafeTableDTO?
    private(set) var busy: String?
    /// Which request `busy` and `problem` are about: another one may be opened meanwhile.
    private var about: String?
    private(set) var problem: String? {
        didSet {
            if let problem { UIAccessibility.post(notification: .announcement, argument: problem) }
        }
    }

    @ObservationIgnored private var movedAt = Date.distantPast
    @ObservationIgnored private var reads = 0
    @ObservationIgnored private let api: APIClient

    init(businessId: String, api: APIClient = .shared) {
        self.businessId = businessId
        self.api = api
    }

    func request(_ id: String) -> CafeTableDTO? {
        requests?.first { $0.id == id } ?? (answered?.id == id ? answered : nil)
    }

    func busy(for id: String) -> String? {
        about == id ? busy : nil
    }

    func problem(for id: String) -> String? {
        about == id ? problem : nil
    }

    /// A second tap meant for what stood there before does nothing.
    var hasJustMoved: Bool {
        Date().timeIntervalSince(movedAt) < 0.5
    }

    func moved() {
        movedAt = Date()
        problem = nil
    }

    /// Nobody may be touching the screen on a café's counter: it looks again once a minute.
    func follow() async {
        while !Task.isCancelled {
            await load()
            try? await Task.sleep(for: .seconds(60))
        }
    }

    func load() async {
        reads += 1
        let mine = reads
        do {
            let answer: CafeTablesResponse = try await StorefrontAPI.send(TableRequestEndpoints.cafe(businessId: businessId), api: api)
            guard mine == reads, busy == nil else { return }
            take(answer.requests)
        } catch {
            guard mine == reads, !Task.isCancelled, !(error is CancellationError) else { return }
            let status = (error as? StorefrontFailure)?.refusal?.status
            isClosed = status == 403 || status == 404
            couldNotRead = !isClosed
        }
    }

    private func take(_ fresh: [CafeTableDTO]) {
        requests = fresh
        readAt = Date()
        isClosed = false
        couldNotRead = false
    }

    /// True when the café's answer went through.
    @discardableResult
    func answer(_ request: CafeTableDTO, _ kind: TableActionDTO.Kind, _ body: CafeTableAnswerBody) async -> Bool {
        guard busy == nil else { return false }
        let went = await send(request, kind, body)
        // It answered everybody who waits, not this one alone.
        if went, kind == .stop { await load() }
        return went
    }

    private func send(_ request: CafeTableDTO, _ kind: TableActionDTO.Kind, _ body: CafeTableAnswerBody) async -> Bool {
        busy = kind.rawValue
        about = request.id
        problem = nil
        reads += 1
        defer {
            busy = nil
            movedAt = Date()
        }
        let endpoint = TableRequestEndpoints.answer(businessId: businessId, requestId: request.id, body)
        do {
            let answer: CafeTableResponse = try await StorefrontAPI.send(endpoint, api: api)
            put(answer.request, for: request, saying: answer.note)
            tellOthers()
            return true
        } catch {
            let failure = error as? StorefrontFailure
            let refusal = failure?.isPlainNo == true ? failure?.refusal : nil
            let list = TableRequestEndpoints.cafe(businessId: businessId)
            guard let now: CafeTablesResponse = try? await StorefrontAPI.send(list, api: api) else {
                problem = refusal?.message ?? TableWords.unsure
                return false
            }
            take(now.requests)
            tellOthers()
            let state = now.requests.first { $0.id == request.id }?.state
            if refusal == nil, state == Self.leadsTo(body.answer, from: request) {
                if state == nil { answered = request.saidNo(nil) }
                return true
            }
            // Gone meanwhile, by somebody else's answer: what this page showed isn't so any more.
            problem = refusal?.message ?? TableWords.didNotSend
            return false
        }
    }

    /// The state an answer leads to; nil: it leaves the café's list. An offer nobody said yes to is taken back as a no.
    private static func leadsTo(_ answer: CafeTableAnswerBody.Answer, from request: CafeTableDTO) -> String? {
        switch answer {
        case .hold: TableRequestDTO.State.held.rawValue
        case .otherTime: TableRequestDTO.State.otherTime.rawValue
        case .takeBack:
            request.state == TableRequestDTO.State.otherTime.rawValue ? nil : TableRequestDTO.State.fellThrough.rawValue
        case .no, .stop: nil
        }
    }

    private func put(_ now: CafeTableDTO?, for request: CafeTableDTO, saying note: String?) {
        // Only what leaves the list with this answer: one still on it is always as the list says.
        answered = now == nil ? request.saidNo(note) : nil
        requests = requests?.compactMap { $0.id == request.id ? now : $0 }
    }

    /// Business Home and Needs you count them too.
    private func tellOthers() {
        NotificationCenter.default.post(name: .moneyCardsChanged, object: nil)
    }
}

/// The café's clock, and what fits in it.
struct CafeHold {
    let request: CafeTableDTO

    var calendar: Calendar {
        var calendar = Calendar.current
        if let zone = TimeZone(identifier: request.timeZone) { calendar.timeZone = zone }
        return calendar
    }

    var asked: Date {
        StorefrontTime.date(request.at) ?? Date()
    }

    /// The end the server proposes; for an earlier time than they asked for, the hold ends with the table itself.
    func proposed(for table: Date) -> Date? {
        request.holdUntil.flatMap(StorefrontTime.date).map { min($0, table) }
    }

    /// At least an hour from now, and not after the table itself.
    func fits(_ end: Date, table: Date) -> Bool {
        end >= Date().addingTimeInterval(59 * 60) && end <= table
    }

    func words(_ date: Date) -> String {
        let day = PlanFormat.dayPhrase(date, calendar: calendar)
        return "\(day.prefix(1).uppercased())\(day.dropFirst()) at \(PlanFormat.time(date, calendar: calendar))"
    }

    static func string(_ date: Date) -> String {
        ISO8601DateFormatter().string(from: date)
    }
}
