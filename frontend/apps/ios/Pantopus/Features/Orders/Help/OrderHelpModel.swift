//
//  OrderHelpModel.swift
//  Pantopus
//
//  "Something was wrong" on an order (contract 14, section 7): what was wrong, the exact words before they go, then asking
//  for the money back or only telling the shop. The sheet over the order is this model's `decision`; the order itself is
//  the page's, shown again after every answer. The same request twice is one request on the server, so after a lost answer
//  the order is read first and pressing again is safe.
//

import Foundation
import Observation

@Observable
@MainActor
final class OrderHelpModel {
    enum Step: Equatable {
        case why
        /// The words for one reason.
        case words(String)
        /// A letter to the Pantopus team, from the page or from one reason.
        case team(from: String?)
        /// What just went out.
        case done(title: String, line: String?)
    }

    /// The most the shop reads, and the most the team does.
    static let mostWords = 200
    static let mostLetter = 4000

    private(set) var step: Step?
    /// The person's own words for "Something else", kept while they look at another choice.
    var own = "" {
        didSet { if own != oldValue { problem = nil } }
    }

    var letter = "" {
        didSet { if letter != oldValue { problem = nil } }
    }

    /// The button on its way.
    private(set) var busy: String?
    private(set) var problem: String?
    /// Said on the card, where a button of its own was refused.
    private(set) var cardProblem: String?
    @ObservationIgnored private var movedAt = Date.distantPast
    @ObservationIgnored private let api: APIClient
    /// Shows an order the server just sent.
    @ObservationIgnored var onOrder: (StorefrontOrderDTO) -> Void = { _ in }
    /// Reads the order again; nil when it couldn't.
    @ObservationIgnored var onRead: () async -> StorefrontOrderDTO? = { nil }

    init(api: APIClient = .shared) {
        self.api = api
    }

    /// A second tap meant for what stood there before does nothing.
    private var hasJustMoved: Bool {
        Date().timeIntervalSince(movedAt) < 0.5
    }

    private func go(to next: Step?) {
        step = next
        problem = nil
        movedAt = Date()
    }

    func open() {
        guard !hasJustMoved else { return }
        cardProblem = nil
        go(to: .why)
    }

    /// Never while something is on its way.
    func close() {
        guard busy == nil, step != nil else { return }
        go(to: nil)
    }

    func write(about order: StorefrontOrderDTO, from reason: String? = nil) {
        guard !hasJustMoved else { return }
        if letter.isEmpty { letter = "About order \(order.orderNumber) from \(order.business.name): " }
        go(to: .team(from: reason))
    }
}

// MARK: - Sending

extension OrderHelpModel {
    func tapped(_ tap: DecisionTap, on order: StorefrontOrderDTO) {
        guard busy == nil, !hasJustMoved else { return }
        switch tap {
        case let .answer(reason): go(to: .words(reason))
        case .act("ask", _): send(order, ask: true)
        case .act("tell", _): send(order, ask: false)
        case .act("letter", _): sendLetter()
        case .act("team", _): if case let .words(reason) = step { write(about: order, from: reason) }
        case .act("back", _): back()
        case .act, .offer: close()
        }
    }

    private func back() {
        switch step {
        case .words: go(to: .why)
        case let .team(reason): go(to: reason.map(Step.words))
        default: go(to: nil)
        }
    }

    /// The words a reason sends: the server's, or the person's own.
    func words(for reason: OrderHelpDTO.Reason) -> String {
        (reason.words ?? own).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func send(_ order: StorefrontOrderDTO, ask: Bool) {
        guard case let .words(key) = step, let help = order.help, let reason = help.reasons.first(where: { $0.key == key }) else { return }
        let words = words(for: reason)
        guard !words.isEmpty else { return }
        busy = ask ? "ask" : "tell"
        problem = nil
        Task {
            let endpoint = OrderHelpEndpoints.send(orderId: order.id, body: OrderHelpBody(reason: key, words: words, ask: ask))
            let answer = await run(endpoint) { after in ask ? after.help?.isChoosing == false : after.help?.toldLine != nil }
            busy = nil
            switch answer {
            case .went where ask:
                // The page itself says how it stands now.
                own = ""
                go(to: nil)
            case let .went(now):
                go(to: .done(title: now.help?.toldLine ?? "\(order.business.name) has your note", line: "Nothing else was asked."))
            case let .refused(why):
                problem = why
                movedAt = Date()
            }
        }
    }

    /// "Take it back", on the card.
    func takeBack(_ order: StorefrontOrderDTO) {
        guard busy == nil, !hasJustMoved else { return }
        busy = "back"
        cardProblem = nil
        Task {
            let answer = await run(OrderHelpEndpoints.takeBack(orderId: order.id)) { $0.help?.state != .asked }
            busy = nil
            movedAt = Date()
            if case let .refused(why) = answer { cardProblem = why }
        }
    }

    private enum Outcome {
        case went(StorefrontOrderDTO)
        case refused(String)
    }

    /// One request. A lost answer isn't a no: the order as it is now says whether it went through (`isThere`).
    private func run(_ endpoint: Endpoint, isThere: (StorefrontOrderDTO) -> Bool) async -> Outcome {
        do {
            let answer: StorefrontOrderResponse = try await StorefrontAPI.send(endpoint, api: api)
            onOrder(answer.order)
            return .went(answer.order)
        } catch {
            let failure = error as? StorefrontFailure
            // Waiting out a limit changes nothing about the order.
            let isLimit = failure?.refusal?.status == 429
            let now = isLimit ? nil : await onRead()
            if let now, isThere(now) { return .went(now) }
            if let refusal = failure?.refusal { return .refused(refusal.message ?? OrderHelpWords.didNotSend) }
            return .refused(now == nil ? OrderHelpWords.unsure : OrderHelpWords.didNotSend)
        }
    }

    private func sendLetter() {
        let message = letter.trimmingCharacters(in: .whitespacesAndNewlines)
        guard message.count >= 5 else { return }
        busy = "letter"
        problem = nil
        Task {
            do {
                let _: EmptyResponse = try await StorefrontAPI.send(OrderHelpEndpoints.writeToPantopus(message), api: api)
                busy = nil
                letter = ""
                go(to: .done(title: "Sent to Pantopus", line: "The answer comes by email."))
            } catch {
                busy = nil
                let failure = error as? StorefrontFailure
                // Nothing here can tell whether a letter arrived, so it is said as it is.
                problem = failure?.refusal.map { $0.message ?? OrderHelpWords.didNotSend } ?? OrderHelpWords.letterUnsure
                movedAt = Date()
            }
        }
    }
}

/// The few sentences the app holds (contract 14, section 13), the same on every platform.
enum OrderHelpWords {
    static let open = "Something was wrong"
    static let question = "Was something wrong?"
    static let ownWords = "What was wrong?"
    static let askForRefund = "Ask for a refund"
    static let justTell = "Just let them know"
    static let write = "Write to Pantopus"
    static let didNotSend = "That didn\u{2019}t send. Try again."
    static let unsure = "We couldn\u{2019}t tell if that went through. Pressing again won\u{2019}t send it twice."
    static let letterUnsure = "We couldn\u{2019}t tell if that was sent. If you send it again, the team may get it twice."
    static let offline = "You\u{2019}re offline. Nothing is sent, now or later, until you press the button again."
}
