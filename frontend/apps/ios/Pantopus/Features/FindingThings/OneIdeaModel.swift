//
//  OneIdeaModel.swift
//  Pantopus
//
//  One idea at a time from the server (`docs/product/autopilot-v2/11-finding-things-contract.md`), for every screen that
//  shows one. It asks when the person taps; only the card on Around you asks when it comes into sight. Where they are is
//  asked for only on a tap, rounded before it is sent, and held here until the answer is closed: this model is the only
//  thing that has it, and it writes it nowhere.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class OneIdeaModel {
    /// Why the last request got no answer, in the app's own words; every other reason is the server's.
    enum Trouble: Equatable {
        case offline
        case tooMany
        case failed
    }

    /// The most ideas a request may name as shown.
    private static let mostShown = 20

    /// What is asked for; nil while nothing is.
    private(set) var want: IdeaWant?
    /// What shows: an idea, or why there is none.
    private(set) var answer: IdeaAnswerDTO?
    /// The page's title from the last answer; it stays when an idea passes.
    private(set) var heading: String?
    /// When it came: "This is from 12:15 PM."
    private(set) var readAt: Date?
    /// "Where are you?" or "Which Springfield?", over whatever shows.
    private(set) var question: IdeaAnswerDTO?
    private(set) var trouble: Trouble?
    /// What showed isn't true any more, and was taken away.
    private(set) var hasPassed = false
    private(set) var isLooking = false
    /// Looking for more than a second: "Looking nearby…" with Stop.
    private(set) var isSlow = false
    private(set) var isLocating = false
    /// Suggesting an order went off for this person: its line goes too.
    private(set) var isOff = false
    /// The phone didn't say where it is.
    private(set) var couldNotLocate = false
    /// The field for a town or ZIP code shows in the question.
    var asksForTown = false
    var town = ""
    /// Opens Ask Pantopus with these words in its box, not sent; from the screen that holds the model.
    @ObservationIgnored var onAsk: ((String?) -> Void)?
    /// Opens Ask Pantopus at once, with these words above its empty box, where there is nothing to suggest.
    @ObservationIgnored var onAskAtOnce: ((IdeaAnswerDTO.Message?) -> Void)?
    /// A card among other things, where only an idea is shown: with no other one, the one that shows stays.
    private let isCard: Bool
    private let api: APIClient
    private let locate: @MainActor () async -> UserCoordinate?
    @ObservationIgnored private var place: IdeaPlace?
    /// The place of the request on its way, or of the last one, for "Try again".
    @ObservationIgnored private var asked: (shown: [String], place: IdeaPlace?) = ([], nil)
    @ObservationIgnored private var shown: [String] = []
    /// What an order is asked for with: every request after the first says so again.
    @ObservationIgnored private var order: IdeaOrderAskDTO?
    /// In Ask Pantopus the first answer came with the reply, and its card stays whatever comes after.
    private let isInChat: Bool
    @ObservationIgnored private var asking: Task<Void, Never>?
    @ObservationIgnored private var passes: Task<Void, Never>?
    @ObservationIgnored private var number = 0
    /// A second tap just after an idea came was meant for the one before it.
    @ObservationIgnored private var settledAt = Date.distantPast

    init(
        isCard: Bool = false,
        first: IdeaAnswerDTO? = nil,
        api: APIClient = .shared,
        locate: @escaping @MainActor () async -> UserCoordinate? = { await DeviceLocationProvider.shared.requestCurrent(timeoutSeconds: 8) }
    ) {
        self.isCard = isCard
        self.api = api
        self.locate = locate
        isInChat = first != nil
        guard let first else { return }
        want = first.want.flatMap(IdeaWant.init(rawValue:))
        order = first.asked
        if first.isQuestion { question = first } else { put(first) }
    }

    /// The idea that shows, while it is true.
    var idea: IdeaDTO? {
        answer?.idea
    }

    /// The choice's own words, for the page until the server says its heading.
    var title: String {
        FindingChoice.all().first { $0.id == want?.rawValue }?.title ?? ""
    }

    /// The choice that was tapped, until there is something to show: its row says that it is working.
    var working: String? {
        isLooking && !hasPage && question == nil ? want?.rawValue : nil
    }

    /// There is something to show a page for.
    var hasPage: Bool {
        answer != nil || hasPassed || (trouble != nil && question == nil)
    }

    var canAskAnother: Bool {
        answer?.another == true && shown.count < Self.mostShown
    }

    /// What shows came less than half a second ago: a tap may have been meant for what was there.
    var hasJustCome: Bool {
        Date() < settledAt
    }

    var canRetry: Bool {
        IdeaPause.isOver
    }

    // MARK: Asking

    /// One of the four choices, or the card's own look around.
    func ask(_ want: IdeaWant) {
        ask(want, near: nil)
    }

    /// "Order something to pick up", looked for by `orders` from the same place as the answer here.
    func orderInstead(in orders: OneIdeaModel) {
        orders.ask(.order, near: place)
    }

    private func ask(_ want: IdeaWant, near place: IdeaPlace?) {
        self.want = want
        heading = nil
        order = nil
        self.place = place
        shown = []
        if !isCard { answer = nil }
        question = nil
        hasPassed = false
        forgetQuestion()
        send(shown: [], place: place)
    }

    /// The card on Around you came into sight: asked again once the last answer, or the last try, is half an hour old.
    func appear() {
        guard isCard, !isLooking, canRetry, readAt.map({ Date().timeIntervalSince($0) >= 30 * 60 }) ?? true else { return }
        ask(.around)
    }

    /// The same question with one more idea left out.
    func another() {
        guard !isLooking, !hasJustCome else { return }
        send(shown: shown, place: place)
    }

    func tryAgain() {
        guard !isLooking, canRetry else { return }
        send(shown: asked.shown, place: asked.place)
    }

    /// A button from "Which Springfield?".
    func pick(_ town: IdeaAnswerDTO.Town) {
        send(shown: [], place: .picked(town.id))
    }

    /// The person types where they are: a look-up of the phone's location still on its way ends, or its answer would close
    /// the question over their words.
    func typesTown() {
        if isLocating || isLooking { stop() }
        asksForTown = true
    }

    func useTown() {
        let words = town.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty else { return }
        send(shown: [], place: .typed(String(words.prefix(80))))
    }

    /// Only on a tap: the phone asks the person the first time, and the answer is used for this one idea.
    func useLocation() {
        guard !isLocating else { return }
        stop()
        number += 1
        let mine = number
        isLocating = true
        couldNotLocate = false
        trouble = nil
        asking = Task { [weak self, locate] in
            let fix = await locate()
            guard let self, mine == number else { return }
            isLocating = false
            if let fix {
                send(shown: [], place: .rounded(latitude: fix.latitude, longitude: fix.longitude))
            } else {
                couldNotLocate = true
                // Plans need a real location: a town wouldn't help there.
                asksForTown = want != .friends
            }
        }
    }

    /// Back from Settings, where the location was turned on: it can be asked for again.
    func locationWasAllowed() {
        guard couldNotLocate else { return }
        couldNotLocate = false
        asksForTown = false
    }

    /// "Change", behind the place's name: asked over the answer, which stays.
    func askWhere() {
        stop()
        forgetQuestion()
        question = .where(want ?? .eat, heading: heading)
    }

    /// Leaves the question; what showed stays, and its buttons come where the question's were.
    func closeQuestion() {
        stop()
        question = nil
        forgetQuestion()
        settle()
    }

    /// Ends the request, or the reading of the location; what showed stays.
    func stop() {
        // Another button comes where "Stop" was.
        if isLooking { settle() }
        number += 1
        asking?.cancel()
        asking = nil
        isLooking = false
        isSlow = false
        isLocating = false
    }

    /// The answer was closed: everything goes, the place first.
    func close() {
        stop()
        passes?.cancel()
        place = nil
        asked = ([], nil)
        shown = []
        order = nil
        readAt = nil
        want = nil
        answer = nil
        heading = nil
        question = nil
        hasPassed = false
        forgetQuestion()
    }

    private func forgetQuestion() {
        trouble = nil
        couldNotLocate = false
        asksForTown = false
        town = ""
    }

    private func send(shown: [String], place: IdeaPlace?) {
        guard let want else { return }
        asking?.cancel()
        number += 1
        let mine = number
        asked = (shown, place)
        isLocating = false
        isSlow = false
        guard NetworkMonitor.shared.isOnline else {
            isLooking = false
            trouble = .offline
            return
        }
        guard canRetry else {
            isLooking = false
            trouble = .tooMany
            return
        }
        isLooking = true
        asking = Task { [weak self, api, order] in
            let slow = Task { [weak self] in
                try? await Task.sleep(for: .seconds(1))
                guard let self, !Task.isCancelled, mine == number else { return }
                isSlow = true
            }
            defer { slow.cancel() }
            guard await FindingThingsFlags.shared.isSureOn() else {
                if let self, mine == number { close() }
                return
            }
            let request = IdeaRequest(want: want, place: place, shown: shown, opens: Self.opens, asked: order)
            do {
                let fresh: IdeaAnswerDTO = try await api.request(IdeasEndpoints.idea(request))
                guard let self, mine == number else { return }
                finish()
                take(fresh, shown: shown, place: place)
            } catch {
                guard let self, mine == number, !Task.isCancelled else { return }
                finish()
                fail(error)
            }
        }
    }

    private func finish() {
        isLooking = false
        isSlow = false
        asking = nil
    }

    private func take(_ fresh: IdeaAnswerDTO, shown: [String], place: IdeaPlace?) {
        trouble = nil
        if isCard {
            readAt = Date()
            guard fresh.state == "idea", fresh.idea != nil else {
                // No other one: the one that shows stays, without its button for more. Else no card at all.
                answer = shown.isEmpty ? nil : answer?.withoutAnother
                return
            }
        }
        if fresh.state == "ask", fresh.atOnce == true, let onAskAtOnce {
            close()
            onAskAtOnce(fresh.message)
            return
        }
        if fresh.isQuestion {
            question = fresh
            // The towns stand alone: that the phone can't say is behind them, and what was typed waits in the field.
            if fresh.state == "which" {
                let typed = town
                forgetQuestion()
                town = typed
            }
            return
        }
        self.place = place
        self.shown = shown
        question = nil
        forgetQuestion()
        show(fresh)
    }
}

// MARK: - What shows, and until when

extension OneIdeaModel {
    private func show(_ fresh: IdeaAnswerDTO) {
        put(fresh)
        watchTime()
    }

    private func put(_ fresh: IdeaAnswerDTO) {
        answer = fresh
        heading = fresh.heading ?? heading
        readAt = Date()
        hasPassed = false
        settle()
        if let id = fresh.idea?.id, !shown.contains(id) { shown.append(id) }
    }

    /// The second of two quick taps was meant for what stood there before.
    private func settle() {
        settledAt = Date().addingTimeInterval(0.5)
    }

    /// Takes the answer away when it stops being true. A card in a conversation starts it when it comes into view.
    /// Asked again when the app comes back: a timer stands still while a phone sleeps.
    func watchTime() {
        passes?.cancel()
        guard let until = answer?.passesAt else { return }
        guard until > Date() else {
            answer = nil
            hasPassed = true
            return
        }
        passes = Task { [weak self] in
            try? await Task.sleep(for: .seconds(max(0, until.timeIntervalSinceNow)))
            guard let self, !Task.isCancelled else { return }
            answer = nil
            hasPassed = true
        }
    }
}

extension OneIdeaModel {
    private func fail(_ error: any Error) {
        switch error {
        case APIError.notFound where want == .order:
            // Suggesting an order went off for this person, and only that: what was there before it stays.
            if isInChat {
                trouble = .failed
            } else {
                close()
                isOff = true
            }
        case APIError.notFound:
            // The switch went off for this person: the screens from before it.
            FindingThingsFlags.shared.wentOff()
        case APIError.clientError(429, _):
            IdeaPause.start()
            trouble = .tooMany
        case APIError.transport where !NetworkMonitor.shared.isOnline:
            trouble = .offline
        default:
            trouble = .failed
        }
        // A card asks by itself: after a failure it waits its time too.
        if isCard, trouble != .offline { readAt = Date() }
    }

    /// What this app opens, by the contract's names. Plans only while they are on for the person.
    static var opens: [String] {
        (PlansFlags.shared.plans ? ["plan", "start_plan"] : []) + ["post", "task", "business", "assistant"]
    }
}

extension IdeaAnswerDTO {
    /// It asks where the person is.
    var isQuestion: Bool {
        state == "where" || state == "which"
    }

    /// When what it says stops being true.
    var passesAt: Date? {
        [idea, nearest].compactMap { $0?.hideAfter.flatMap(IdeaTime.date) }.min()
    }

    var withoutAnother: IdeaAnswerDTO {
        IdeaAnswerDTO(state: state, want: want, heading: heading, near: near, idea: idea, message: message, actions: actions, asked: asked)
    }

    /// The server's own question, for when the first answer didn't need to ask it.
    static func `where`(_ want: IdeaWant, heading: String?) -> IdeaAnswerDTO {
        var actions = [IdeaActionDTO(kind: .useLocation, label: "Use my location", style: "filled")]
        if want != .friends { actions.append(IdeaActionDTO(kind: .typePlace, label: IdeaSentences.typePlace, style: "plain")) }
        return IdeaAnswerDTO(state: "where", want: want.rawValue, heading: heading, message: IdeaSentences.where, actions: actions)
    }
}

/// The server asked for a pause: it is the person's, so no screen asks before it is over.
@MainActor
enum IdeaPause {
    private static var until: Date?

    static var isOver: Bool {
        until.map { $0 <= Date() } ?? true
    }

    static func start() {
        until = Date().addingTimeInterval(5 * 60)
    }

    static func reset() {
        until = nil
    }
}

enum IdeaTime {
    static func date(_ raw: String) -> Date? {
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return fractional.date(from: raw) ?? ISO8601DateFormatter().date(from: raw)
    }
}
