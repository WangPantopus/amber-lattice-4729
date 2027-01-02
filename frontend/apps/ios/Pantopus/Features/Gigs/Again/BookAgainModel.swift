//
//  BookAgainModel.swift
//  Pantopus
//
//  The form that asks a helper a person already had for one new visit, in private. It starts from the finished task and holds
//  what the person changed until it was sent.
//

import Foundation
import Observation

@Observable
@MainActor
final class BookAgainModel {
    enum Stage: Equatable {
        case reading, ready, gone
        case unread(String)
    }

    let gigId: String
    private(set) var stage = Stage.reading
    private(set) var page: BookAgainPage?
    private(set) var refusal: String?
    private(set) var isSending = false
    var title = ""
    var words = ""
    /// Nobody guesses a day: it is chosen here.
    var start: Date?
    var minutes = 60
    var note = ""
    @ObservationIgnored private var sent: VisitAskBody?
    @ObservationIgnored private let session = AuthManager.shared.requestSessionGeneration
    @ObservationIgnored private let api: APIClient

    init(gigId: String, api: APIClient = .shared) {
        self.gigId = gigId
        self.api = api
    }

    /// Another account signed in, or this one signed out: nothing read for the one before is shown or sent.
    private var isCurrent: Bool {
        session == AuthManager.shared.requestSessionGeneration
    }

    var name: String {
        page?.helper?.name ?? "your helper"
    }

    var zone: TimeZone {
        VisitWords.zone(page?.timeZone)
    }

    var isTouched: Bool {
        guard let from = page?.startFrom else { return false }
        return start != nil || !note.isEmpty || title != from.title || words != (from.description ?? "")
    }

    /// What is still missing, said under the button.
    var missing: String? {
        if Self.trimmed(title).count < 5 { return "Say what the work is, in 5 letters or more." }
        if page?.startFrom.description != nil || !words.isEmpty, Self.trimmed(words).count < 10 {
            return "Describe the work in a few more words."
        }
        guard let start else { return "Choose a day and time." }
        return start <= Date() ? "Choose a time that is still ahead." : nil
    }

    func range(now: Date = Date()) -> ClosedRange<Date> {
        let last = now.addingTimeInterval(Double(page?.rules.furthestDays ?? 180) * 86400)
        return min(now, start ?? now)...max(last, start ?? last)
    }

    /// Tomorrow at 9, by the clock where the visit is, for who opens the row.
    func proposeStart() {
        guard start == nil else { return }
        let calendar = DealTimes.calendar(zone)
        let tomorrow = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: Date())) ?? Date()
        start = calendar.date(bySettingHour: 9, minute: 0, second: 0, of: tomorrow) ?? tomorrow
    }

    func read() async {
        if page == nil { stage = .reading }
        do {
            let read: BookAgainPage = try await api.request(VisitRequestEndpoints.page(gigId: gigId))
            guard isCurrent else { return retire() }
            if page == nil {
                title = read.startFrom.title
                words = read.startFrom.description ?? ""
                let rules = read.rules
                minutes = min(max(read.startFrom.minutes ?? 60, rules.shortestMinutes), rules.longestMinutes)
            }
            page = read
            stage = .ready
        } catch {
            guard isCurrent else { return retire() }
            // Closed meanwhile; words that were typed stay through a failed read.
            if case APIError.notFound = error {
                stage = .gone
            } else if page == nil {
                stage = .unread(DealWords.reading(error))
            }
        }
    }

    /// The request as it stands once it was sent, or the one that waited already; nil where it wasn't.
    func send() async -> String? {
        guard !isSending, missing == nil, let start, isCurrent else { return nil }
        isSending = true
        refusal = nil
        defer { isSending = false }
        let text = Self.trimmed(words)
        let extra = Self.trimmed(note)
        var body = VisitAskBody(
            requestId: "",
            start: DealTimes.iso(start),
            minutes: minutes,
            price: 0,
            title: Self.trimmed(title),
            description: text.isEmpty ? nil : text,
            note: extra.isEmpty ? nil : extra
        )
        // The same form again after a lost answer is the same request; a changed one is another.
        body.requestId = sent?.requestId ?? ""
        if body != sent { body.requestId = UUID().uuidString.lowercased() }
        sent = body
        do {
            let reply = try await GigAdultAsk.send(
                VisitRequestEndpoints.ask(gigId: gigId, body: body), api: api, as: VisitRequestReply.self
            )
            guard isCurrent else {
                retire()
                return nil
            }
            return reply.request.id
        } catch {
            guard isCurrent else {
                retire()
                return nil
            }
            if DealWords.code(of: error) == "ALREADY_ASKED", let waiting = Self.waiting(error) { return waiting }
            refusal = VisitWords.refusal(error)
            if case APIError.notFound = error { stage = .gone }
            if DealWords.code(of: error) == "UNAVAILABLE" { await read() }
            return nil
        }
    }

    private func retire() {
        page = nil
        title = ""
        words = ""
        note = ""
        start = nil
        stage = .gone
    }

    private static func waiting(_ error: any Error) -> String? {
        guard case let APIError.clientError(_, body) = error, let data = body?.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return json["request_id"] as? String
    }

    private static func trimmed(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
