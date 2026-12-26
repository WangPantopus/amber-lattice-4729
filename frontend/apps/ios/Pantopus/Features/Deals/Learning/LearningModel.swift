//
//  LearningModel.swift
//  Pantopus
//
//  What the learning pages do (`docs/product/deal-agent/10-learning-contract.md`): "What I can learn from", one remembered
//  preference, a suggestion's answer, and the answer to "Would you choose this again?". A toggle and an answer move only once
//  the server has them, and what may have got lost is looked up before anything is said.
//

import Observation
import SwiftUI

enum LearningWords {
    static let nothingChanged = "I couldn\u{2019}t confirm that. Nothing changed yet."
    static let checkMemory = "I couldn\u{2019}t confirm that. Check What Pantopus remembers."
    static let remembered = "Remembered. You can change or forget it any time."
    static let notAgain = "Okay. I won\u{2019}t ask again."
    static let justThisTime = "Just this time. Nothing was kept."
    static let mayAskAgain = "I may ask about it again."
    static let page = "What I can learn from"
    static let pageLine = "Choose what I may use to suggest a preference"
    static let seePreference = "See this preference"

    static func said(after answer: LearningSuggestion.Answer) -> String {
        switch answer {
        case .remember: remembered
        case .once: justThisTime
        case .no: notAgain
        }
    }

    /// The server's own words for a clear no; nil where it isn't known whether anything arrived.
    static func refusal(_ error: any Error) -> String? {
        DealWords.refused(error) == nil ? nil : DealWords.words(for: error)
    }
}

/// "What I can learn from" (drawing 65).
@Observable
@MainActor
final class LearningModel {
    enum Stage: Equatable {
        case reading, ready, unread(String), gone
    }

    private(set) var stage = Stage.reading
    private(set) var page: LearningPageResponse?
    /// The source, or the declined one, that is on its way.
    private(set) var busy: String?
    private(set) var problem: String?
    /// What turning one off changed: said once, until the next change.
    private(set) var held: [LearningPageResponse.Held] = []
    private(set) var touched: [LearningTouched] = []
    var toast: ToastMessage?
    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private var number = 0

    init(api: APIClient = .shared) {
        self.api = api
    }

    /// Of what was put aside just now, what nobody kept or forgot since.
    var stillHeld: [LearningPageResponse.Held] {
        held.filter { one in page?.preferences.contains { $0.memoryId == one.id && $0.state == "held" } == true }
    }

    /// True once the page is as the server has it now.
    @discardableResult
    func read() async -> Bool {
        number += 1
        let read = number
        if page == nil { stage = .reading }
        do {
            let fresh: LearningPageResponse = try await api.request(LearningEndpoints.page())
            guard read == number else { return false }
            page = fresh
            stage = .ready
            return true
        } catch APIError.notFound {
            guard read == number else { return false }
            await DealLearningFlags.shared.recheck()
            page = nil
            stage = .gone
        } catch {
            guard read == number, !Task.isCancelled else { return false }
            if page == nil { stage = .unread(DealWords.reading(error)) }
        }
        return false
    }

    func turn(_ source: LearningSource, on: Bool) async {
        await save(source.id, LearningEndpoints.turn(source: source.id, on: on)) { now in
            now.sources.first { $0.id == source.id }?.isOn == on
        }
    }

    func askAgain(about declined: LearningPageResponse.Declined) async {
        let went = await save(declined.id, LearningEndpoints.askAgain(about: declined.id)) { now in
            !now.declined.contains { $0.id == declined.id }
        }
        if went { toast = ToastMessage(text: LearningWords.mayAskAgain, kind: .neutral) }
    }

    /// `went`: whether the page as it is now says that it did, when only its answer got lost.
    @discardableResult
    private func save(_ what: String, _ endpoint: Endpoint, went: (LearningPageResponse) -> Bool) async -> Bool {
        guard busy == nil else { return false }
        guard NetworkMonitor.shared.isOnline else {
            problem = DealWords.offline
            return false
        }
        busy = what
        problem = nil
        defer { busy = nil }
        do {
            let next: LearningPageResponse = try await api.request(endpoint)
            number += 1
            page = next
            held = next.held ?? []
            touched = next.touched ?? []
            return true
        } catch {
            let isRead = await read()
            if let words = LearningWords.refusal(error) {
                problem = words
            } else if isRead, let page, went(page) {
                return true
            } else if stage != .gone {
                problem = isRead ? LearningWords.nothingChanged : DealWords.unsure
            }
            return false
        }
    }
}

/// One remembered preference (drawings 72 and 73).
@Observable
@MainActor
final class PreferenceModel {
    enum Stage: Equatable {
        case reading, ready, unread(String), gone
        /// Just forgotten here.
        case forgotten
    }

    enum Act: Equatable {
        case edit, keep, forget
    }

    let memoryId: String
    private(set) var stage = Stage.reading
    private(set) var page: LearningPreferenceResponse?
    private(set) var busy: Act?
    private(set) var problem: String?
    private(set) var touched: [LearningTouched] = []
    /// What was forgotten here, by its name.
    private(set) var forgotten: String?
    /// Forgetting it was confirmed only by its being gone: what it touched isn't known.
    private(set) var isTouchedUnknown = false
    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private var number = 0

    init(memoryId: String, api: APIClient = .shared) {
        self.memoryId = memoryId
        self.api = api
    }

    func read() async {
        guard stage != .forgotten, busy == nil else { return }
        number += 1
        let read = number
        if page == nil { stage = .reading }
        do {
            let fresh: LearningPreferenceResponse = try await api.request(LearningEndpoints.preference(id: memoryId))
            guard read == number, stage != .forgotten else { return }
            page = fresh
            stage = .ready
        } catch APIError.notFound {
            guard read == number, stage != .forgotten else { return }
            page = nil
            stage = .gone
        } catch {
            guard read == number, !Task.isCancelled else { return }
            if page == nil { stage = .unread(DealWords.reading(error)) }
        }
    }

    /// True once it is saved.
    func change(to value: String) async -> Bool {
        await save(.edit, LearningEndpoints.change(preference: memoryId, value: value)) { now in
            !now.isHeld && now.edit?.choices.first { $0.chosen }?.value == value
        }
    }

    func keep() async -> Bool {
        await save(.keep, LearningEndpoints.keep(preference: memoryId)) { !$0.isHeld }
    }

    /// `went`: whether the page as it is now says that it did, when only its answer got lost.
    private func save(_ act: Act, _ endpoint: Endpoint, went: (LearningPreferenceResponse) -> Bool) async -> Bool {
        guard begins(act) else { return false }
        defer { busy = nil }
        do {
            let next: LearningPreferenceResponse = try await api.request(endpoint)
            number += 1
            page = next
            touched = next.touched ?? []
            return true
        } catch APIError.notFound {
            // Forgotten on another device.
            (page, stage) = (nil, .gone)
            return false
        } catch {
            if let words = LearningWords.refusal(error) {
                problem = words
                return false
            }
            number += 1
            guard let now: LearningPreferenceResponse = try? await api.request(LearningEndpoints.preference(id: memoryId)) else {
                problem = DealWords.unsure
                return false
            }
            page = now
            if went(now) { return true }
            problem = LearningWords.nothingChanged
            return false
        }
    }

    /// It never allowed anything, so forgetting it takes nothing back.
    func forget() async -> Bool {
        guard begins(.forget) else { return false }
        defer { busy = nil }
        do {
            let answer: LearningForgotResponse = try await api.request(LearningEndpoints.forget(memoryId: memoryId))
            touched = answer.touched ?? []
        } catch APIError.notFound {
            // Gone already: on another device, or by this tap, whose first answer got lost.
            (touched, isTouchedUnknown) = ([], true)
        } catch {
            problem = LearningWords.refusal(error) ?? LearningWords.checkMemory
            return false
        }
        number += 1
        forgotten = page?.title
        page = nil
        stage = .forgotten
        return true
    }

    private func begins(_ act: Act) -> Bool {
        guard busy == nil else { return false }
        guard NetworkMonitor.shared.isOnline else {
            problem = DealWords.offline
            return false
        }
        busy = act
        problem = nil
        return true
    }
}

private extension LearningPageResponse {
    /// Whether an answer arrived. Another suggestion in its place proves nothing: only the newest one stands there.
    func has(_ answer: LearningSuggestion.Answer, to suggestion: LearningSuggestion) -> Bool {
        switch answer {
        case .remember: preferences.contains { $0.key == suggestion.id }
        case .no: declined.contains { $0.id == suggestion.id }
        // Nothing is kept of this one, so nothing can be wrong with it either.
        case .once: self.suggestion?.id != suggestion.id
        }
    }
}

/// An answer to a suggestion: Remember, Just this time or No thanks.
@Observable
@MainActor
final class SuggestionModel {
    enum Outcome {
        case saved, stale, failed
    }

    private(set) var busy: LearningSuggestion.Answer?
    private(set) var problem: String?
    /// The one that was answered here: it isn't shown again before the page is read.
    private(set) var answered: String?
    @ObservationIgnored private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    func answer(_ answer: LearningSuggestion.Answer, to suggestion: LearningSuggestion) async -> Outcome {
        guard busy == nil else { return .failed }
        guard NetworkMonitor.shared.isOnline else {
            problem = DealWords.offline
            return .failed
        }
        busy = answer
        problem = nil
        defer { busy = nil }
        do {
            try await api.request(LearningEndpoints.answer(suggestion, answer))
            answered = suggestion.seen
            return .saved
        } catch {
            if let words = LearningWords.refusal(error) {
                problem = words
                // It says something else by now: the new words come with the next reading.
                return DealWords.code(of: error) == "SUGGESTION_CHANGED" ? .stale : .failed
            }
            // Only the answer may have got lost: what is suggested now says whether it went.
            guard let now: LearningPageResponse = try? await api.request(LearningEndpoints.page()) else {
                problem = LearningWords.checkMemory
                return .failed
            }
            guard now.has(answer, to: suggestion) else {
                problem = now.suggestion?.id == suggestion.id ? LearningWords.nothingChanged : LearningWords.checkMemory
                return .failed
            }
            answered = suggestion.seen
            return .saved
        }
    }
}

/// "Would you choose this again?", with its reasons. Each tap is saved by itself.
@Observable
@MainActor
final class AgainModel {
    private(set) var question: LearningAgain
    private(set) var isBusy = false
    private(set) var problem: String?
    /// It can't be asked about any more.
    private(set) var isGone = false
    /// Taken back here: the server's next answer brings the question without one.
    private(set) var said: LearningAgain.Said?
    @ObservationIgnored private let api: APIClient

    init(_ question: LearningAgain, api: APIClient = .shared) {
        self.question = question
        said = question.answer
        self.api = api
    }

    /// What the page around it read since.
    func take(_ fresh: LearningAgain) {
        guard !isBusy else { return }
        question = fresh
        said = fresh.answer
        problem = nil
        isGone = false
    }

    func say(_ answer: LearningAgain.Answer, reasons: [String]) async {
        await send {
            let fresh: LearningAgain = try await self.api.request(
                LearningEndpoints.again(self.question, answer: answer, reasons: reasons)
            )
            self.question = fresh
            self.said = fresh.answer
        }
    }

    func toggle(_ reason: String) async {
        guard let said else { return }
        let isOn = said.reasons.contains(reason)
        await say(said.answer, reasons: isOn ? said.reasons.filter { $0 != reason } : said.reasons + [reason])
    }

    func takeBack() async {
        await send {
            try await self.api.request(LearningEndpoints.takeBack(self.question))
            self.said = nil
        }
    }

    private func send(_ work: @escaping @MainActor () async throws -> Void) async {
        guard !isBusy else { return }
        guard NetworkMonitor.shared.isOnline else {
            problem = DealWords.offline
            return
        }
        isBusy = true
        problem = nil
        defer { isBusy = false }
        do {
            try await work()
        } catch APIError.notFound {
            isGone = true
        } catch {
            problem = LearningWords.refusal(error) ?? DealWords.unsure
        }
    }
}
