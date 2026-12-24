//
//  YourWeekModel.swift
//  Pantopus
//
//  "Your week" from the server (`docs/product/autopilot-v2/12-your-week-contract.md`): read when the page opens, and the
//  whole page again after each tap. Nothing is added or sent without one. A tap ends every read that began before it, so
//  an older answer never takes back what was just added; and for half a second after the page moved, taps are let go: the
//  next question's buttons come under the same finger.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class YourWeekModel {
    /// Where on the page something was refused.
    enum Spot: Equatable {
        case house
        case added
        case question
    }

    struct Refusal: Equatable {
        let spot: Spot
        let words: String
        /// The question it was said to, which may be gone once the page has been read again.
        var about: WeekDTO.Question?
    }

    private(set) var week: WeekDTO?
    /// When the server gave it.
    private(set) var readAt: Date?
    private(set) var isReading = false
    /// Nothing to show, and it couldn't be read.
    private(set) var couldNotRead = false
    /// The switch went off for this person: the page closes.
    private(set) var isOff = false
    /// What is on its way: "add", "undo", or `question id|action kind`.
    private(set) var busy: String?
    private(set) var refusal: Refusal?
    /// "One couldn't be added. Try again.": said in the answer to the tap alone, and kept here until the next one.
    private(set) var partly: String?
    /// Who was just asked.
    private(set) var asked: String?
    /// A phone starts on the house; a question opened from its list shows before the jobs are added.
    private(set) var opened: String?
    /// What the person ticked or unticked, over how the server starts each job.
    private var changed: [String: Bool] = [:]
    /// Whom they chose to ask, by question.
    private var chosen: [String: String] = [:]
    /// The page's time passed while it was open.
    private var clock = Date()

    @ObservationIgnored private let homeId: String?
    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private var readNumber = 0
    @ObservationIgnored private var settledAt = Date.distantPast
    @ObservationIgnored private var closing: Task<Void, Never>?
    @ObservationIgnored private var isShown = false

    init(homeId: String?, api: APIClient = .shared) {
        self.homeId = homeId
        self.api = api
        guard let kept = Self.kept, kept.homeId == homeId else { return }
        week = kept.week
        readAt = kept.readAt
    }

    #if DEBUG
    /// A week for a preview or the gallery: nothing is read or sent for it.
    init(showing week: WeekDTO) {
        homeId = nil
        api = .shared
        self.week = week
        readAt = Date()
        isShown = true
    }
    #endif

    /// The last page of this session, for opening it again and offline. It is about a home and its people, so like
    /// Needs you it is never kept on the phone.
    private static var kept: Kept?

    private struct Kept {
        let homeId: String?
        let week: WeekDTO
        let readAt: Date
    }

    static func forgetKept() {
        kept = nil
    }
}

// MARK: - What shows

extension YourWeekModel {
    /// From `closes_at` on it isn't shown, also not the copy that is still here offline.
    var hasClosed: Bool {
        week?.closesAt.flatMap(IdeaTime.date).map { $0 <= clock } ?? false
    }

    /// Without what was left unticked when the others were added.
    var rows: [WeekDTO.Row] {
        (week?.house?.rows ?? []).filter { $0.state != "left_out" }
    }

    var openRows: [WeekDTO.Row] {
        rows.filter(\.isOpen)
    }

    /// "3 added for the house", while something is.
    var added: WeekDTO.Added? {
        week?.house?.added.flatMap { $0.line == nil ? nil : $0 }
    }

    /// Once some are added the list keeps only what can still be: the rest is said above it.
    var listedRows: [WeekDTO.Row] {
        added == nil ? rows : openRows
    }

    var ticked: Set<String> {
        Set(openRows.filter { changed[$0.id] ?? $0.ticked }.map(\.id))
    }

    var questions: [WeekDTO.Question] {
        week?.questions ?? []
    }

    /// The one that is asked now.
    var question: WeekDTO.Question? {
        questions.first { $0.id == opened } ?? questions.first
    }

    /// Where the page has one column, a phone lists what sends a message until the house is settled.
    var listsQuestions: Bool {
        !openRows.isEmpty && added == nil && opened == nil
    }

    /// The page's words where nothing is left to do.
    var end: WeekDTO.Words? {
        if let end = week?.end { return end }
        // Not while a job can still be added: "Nothing else needs you" wouldn't be true.
        let hadSomething = added != nil || !rows.isEmpty
        return question == nil && openRows.isEmpty && hadSomething ? YourWeekSentences.set : nil
    }

    /// Said to a question that is gone: above what is there now, with what it was about.
    var orphan: Refusal? {
        refusal.flatMap { $0.about != nil && $0.about?.id != question?.id ? $0 : nil }
    }

    func refused(_ spot: Spot) -> String? {
        orphan == nil && refusal?.spot == spot ? refusal?.words : nil
    }

    /// How old the page is, while that matters.
    var ageLine: String? {
        guard week != nil, let readAt, !NetworkMonitor.shared.isOnline else { return nil }
        return NeedsYouSentences.offline(from: readAt)
    }

    /// Whether anything can be added or sent now.
    var canSend: Bool {
        busy == nil && NetworkMonitor.shared.isOnline
    }

    private var hasJustMoved: Bool {
        Date() < settledAt
    }

    /// For what leads away from the page: a second tap meant for what stood there before opens nothing.
    func unlessJustMoved(_ act: () -> Void) {
        if !hasJustMoved { act() }
    }

    // MARK: Whom to ask

    func person(for question: WeekDTO.Question) -> WeekDTO.Question.Person? {
        guard question.asksHome else { return nil }
        return question.people.first { $0.userId == chosen[question.id] } ?? question.people.first
    }

    func choose(_ person: WeekDTO.Question.Person, for question: WeekDTO.Question) {
        guard busy == nil, !hasJustMoved else { return }
        chosen[question.id] = person.userId
    }

    /// "Ask Sam to take the bins?" for whoever is chosen: the server writes it for the first person.
    func said(_ words: String, in question: WeekDTO.Question) -> String {
        guard let first = question.people.first?.name, let name = person(for: question)?.name, name != first,
              let place = words.range(
                  of: "(?<!\\S)\(NSRegularExpression.escapedPattern(for: first))(?![^\\s:?,.])",
                  options: .regularExpression
              ) else { return words }
        return words.replacingCharacters(in: place, with: name)
    }
}

// MARK: - Reading

extension YourWeekModel {
    func load() async {
        guard !isShown, busy == nil else { return }
        await read()
    }

    /// Back from "Taken care of", where the request stands and everything is resumed: what led there has done its work.
    func cameBack() async {
        asked = nil
        refusal = nil
        await load()
    }

    @discardableResult
    private func read() async -> Bool {
        clock = Date()
        readNumber += 1
        let mine = readNumber
        isReading = true
        defer { if mine == readNumber { isReading = false } }
        guard await YourWeekFlags.shared.isSureOn() else {
            if mine == readNumber { isOff = true }
            return false
        }
        do {
            let fresh: WeekDTO = try await api.request(WeekEndpoints.week(homeId: homeId))
            guard mine == readNumber else { return false }
            // Asked again: the request was taken back, here or on another device.
            if fresh.questions.contains(where: \.asksHome) { asked = nil }
            take(fresh)
            return true
        } catch APIError.notFound {
            if mine == readNumber { goOff() }
        } catch {
            if mine == readNumber, !Task.isCancelled { couldNotRead = week == nil }
        }
        return false
    }

    private func take(_ fresh: WeekDTO) {
        let before = place
        week = fresh
        readAt = Date()
        couldNotRead = false
        clock = Date()
        Self.kept = Kept(homeId: homeId, week: fresh, readAt: Date())
        if place != before { settle() }
        watchClosing()
    }

    /// What stands where on the page: a tap meant for what was there before is let go once this changes.
    /// The whole question, not its name alone: a friend more in it, or a person fewer to ask, changes what a tap says yes to.
    private var place: Place {
        Place(state: week?.state, added: added?.id, question: question, jobs: openRows.map(\.id), asked: asked)
    }

    private struct Place: Equatable {
        let state: String?
        let added: String?
        let question: WeekDTO.Question?
        let jobs: [String]
        let asked: String?
    }

    private func settle() {
        settledAt = Date().addingTimeInterval(0.5)
    }

    private func goOff() {
        YourWeekFlags.shared.wentOff()
        Self.forgetKept()
        isOff = true
    }

    /// The page closes at its time while it is open. Asked again when the app comes back: a timer stands still while a
    /// phone sleeps.
    func watchClosing() {
        closing?.cancel()
        clock = Date()
        guard !isShown, let closes = week?.closesAt.flatMap(IdeaTime.date), closes > clock else { return }
        closing = Task { [weak self] in
            try? await Task.sleep(for: .seconds(closes.timeIntervalSinceNow + 0.1))
            guard let self, !Task.isCancelled else { return }
            clock = Date()
            Task { [weak self] in await self?.load() }
        }
    }
}

// MARK: - Tapping

extension YourWeekModel {
    func toggle(_ row: WeekDTO.Row) {
        guard row.isOpen, busy == nil, !hasJustMoved else { return }
        changed[row.id] = !ticked.contains(row.id)
    }

    /// Opens one of the questions from the list a phone shows.
    func open(_ question: WeekDTO.Question) {
        guard !hasJustMoved else { return }
        opened = question.id
        settle()
    }

    /// The ticked jobs become the household's tasks.
    func add() {
        let rows = openRows.map(\.id).filter(ticked.contains)
        guard let id = week?.id, !rows.isEmpty else { return }
        send("add", at: .house) { [api] in try await api.request(WeekEndpoints.add(weekId: id, rowIds: rows)) }
    }

    func undo() {
        guard let id = week?.id, let addedId = added?.id else { return }
        send("undo", at: .added) { [api] in try await api.request(WeekEndpoints.undo(weekId: id, addedId: addedId)) }
    }

    func isBusy(_ action: WeekDTO.Question.Action, in question: WeekDTO.Question) -> Bool {
        busy == Self.key(action, question)
    }

    private static func key(_ action: WeekDTO.Question.Action, _ question: WeekDTO.Question) -> String {
        "\(question.id)|\(action.kind)"
    }

    /// One of a question's two answers. `open` is the page's own: it leads elsewhere.
    func answer(_ question: WeekDTO.Question, _ action: WeekDTO.Question.Action) {
        guard let id = week?.id else { return }
        let key = Self.key(action, question)
        switch action.known {
        case .ask:
            guard let person = person(for: question) else { return }
            send(key, at: .question, about: question, asks: person.name) { [api] in
                try await api.request(WeekEndpoints.ask(weekId: id, questionId: question.id, userId: person.userId))
            }
        case .mine:
            send(key, at: .question, about: question) { [api] in
                try await api.request(WeekEndpoints.mine(weekId: id, questionId: question.id))
            }
        case .acceptRequests, .declineRequests:
            let accepts = action.known == .acceptRequests
            guard let planId = action.planId, let requests = action.requestIds else { return }
            send(key, at: .question, about: question) { [api] in
                try await Self.answerPlan(planId, requests: requests, accepts: accepts, api: api)
                return nil
            }
        case .open, .none:
            break
        }
    }

    /// One tap answers everyone it names, one request each.
    private static func answerPlan(_ planId: String, requests: [String], accepts: Bool, api: APIClient) async throws {
        var through = 0
        defer { if through > 0 { PlansStoreReads.changed() } }
        for request in requests {
            let endpoint = accepts
                ? PlansEndpoints.accept(planId: planId, requestId: request)
                : PlansEndpoints.decline(planId: planId, requestId: request)
            do {
                try await api.request(endpoint)
                through += 1
            } catch {
                throw through == 0 ? error : PartlyAnswered(through: through, of: requests.count)
            }
        }
    }

    private struct PartlyAnswered: Error {
        let through: Int
        let of: Int
    }

    /// Runs a tap: one at a time, only online, and never right after the page moved. An answer is the whole page; without
    /// one the page is read again. `asks`: who is asked, said once it went out.
    private func send(
        _ name: String,
        at spot: Spot,
        about: WeekDTO.Question? = nil,
        asks: String? = nil,
        _ act: @escaping @MainActor () async throws -> WeekDTO?
    ) {
        guard !isShown, canSend, !hasJustMoved else { return }
        busy = name
        refusal = nil
        partly = nil
        asked = nil
        // A read on its way is from before this tap.
        readNumber += 1
        isReading = false
        Task {
            do {
                if let page = try await act() {
                    readNumber += 1
                    asked = asks
                    partly = page.house?.added?.problem
                    take(page)
                } else {
                    // Answered: it goes also when the page can't be read again now.
                    week?.questions.removeAll { $0.id == about?.id }
                    await read()
                }
                say(asks)
            } catch APIError.notFound where about?.planOnly != true {
                goOff()
            } catch {
                refusal = Refusal(spot: spot, words: Self.words(for: error), about: about)
                // It changed since, or part of it went through: the page as it is now.
                if spot == .question || Self.isRefusal(error), await read(), let about, !Self.isRefusal(error) {
                    await lookWhetherItArrived(about, asks: asks)
                }
                if let words = refusal?.words { UIAccessibility.post(notification: .announcement, argument: words) }
            }
            busy = nil
            settle()
        }
    }

    /// The answer to a tap was lost on its way, and the question is gone: it went through, so nothing failed. That someone
    /// was asked is said only when "Taken care of" has it.
    private func lookWhetherItArrived(_ question: WeekDTO.Question, asks name: String?) async {
        guard !questions.contains(where: { $0.id == question.id }) else { return }
        guard let name else {
            refusal = nil
            return
        }
        let care: AITakenCareOfResponse? = try? await api.request(AIEndpoints.takenCareOf())
        guard care?.comingUp.contains(where: { $0.kind == "home_ask" }) == true else { return }
        refusal = nil
        asked = name
        say(name)
    }

    /// What the tap did, for someone who doesn't see the page move.
    private func say(_ name: String?) {
        let words = name.map(YourWeekSentences.asked) ?? added?.line ?? end?.title ?? question?.title
        UIAccessibility.post(notification: .announcement, argument: words)
    }

    /// The server said no, in its own words; waiting out a limit changes nothing on the page.
    private static func isRefusal(_ error: any Error) -> Bool {
        switch error {
        case APIError.forbidden: true
        case let APIError.clientError(status, _): status != 429
        default: false
        }
    }

    private static func words(for error: any Error) -> String {
        switch error {
        case let partly as PartlyAnswered: YourWeekSentences.partly(partly.through, of: partly.of)
        case let APIError.forbidden(message): message ?? YourWeekSentences.failed
        case let APIError.clientError(_, body): APIError.friendlyClientMessage(body) ?? YourWeekSentences.failed
        default: YourWeekSentences.failed
        }
    }
}

private extension WeekDTO.Question {
    /// Its answers go to the plan, whose "not found" says nothing about the week.
    var planOnly: Bool {
        !asksHome
    }
}
