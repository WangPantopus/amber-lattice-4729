//
//  OrderHelpModel.swift
//  Pantopus
//
//  "Something was wrong" on an order (contract 14, section 7): what was wrong, the exact words before they go, then asking
//  for the money back or only telling the shop. The sheet over the order is this model's `decision`; the order itself is
//  the page's, shown again after every answer. The same request twice is one request on the server, so after a lost answer
//  the order is read first and pressing again is safe.
//

import Observation
import UIKit

@Observable
@MainActor
final class OrderHelpModel {
    enum Step: Equatable {
        case why
        /// The words for one reason.
        case words(String)
        /// What was missing, item by item (`OrderMissingSheet`).
        case items(String)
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

    /// The answer to a reason's own question, "What should it have been?".
    var detail = "" {
        didSet { if detail != oldValue { problem = nil } }
    }

    /// How many of each item weren't there, by its line's id.
    var missing: [String: Int] = [:] {
        didSet { if missing != oldValue { problem = nil } }
    }

    var letter = "" {
        didSet { if letter != oldValue { problem = nil } }
    }

    /// The button on its way.
    private(set) var busy: String?
    private(set) var problem: String? {
        didSet { Self.tell(problem) }
    }

    /// Said on the card, where a button of its own was refused.
    private(set) var cardProblem: String? {
        didSet { Self.tell(cardProblem) }
    }

    /// What could be chosen, from the last order that said it: a read that couldn't tell doesn't close the sheet.
    private var held: OrderHelpDTO?
    /// How the letter opens.
    private var opening = ""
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

    /// It comes up over the button, so VoiceOver is told.
    private static func tell(_ problem: String?) {
        guard let problem else { return }
        UIAccessibility.post(notification: .announcement, argument: problem)
    }

    func help(of order: StorefrontOrderDTO) -> OrderHelpDTO? {
        order.help ?? held
    }

    /// Another order is on the page. Asked or answered meanwhile, on another phone perhaps: the choices close for good, and
    /// don't come back by themselves when it can be asked again.
    func shown(_ order: StorefrontOrderDTO) {
        guard let help = order.help else { return }
        if let held, held.state != help.state { cardProblem = nil }
        held = help
        guard !help.isChoosing else { return }
        switch step {
        case .why, .words, .items: go(to: nil)
        case .team, .done, nil: break
        }
    }

    func open(_ help: OrderHelpDTO) {
        guard !hasJustMoved else { return }
        held = help
        cardProblem = nil
        go(to: .why)
    }

    /// Never while something is on its way.
    func close() {
        guard busy == nil, step != nil else { return }
        go(to: nil)
    }

    /// `subject`: what it is about where that isn't the order as such, "Return of order P-324".
    func write(about order: StorefrontOrderDTO, from reason: String? = nil, subject: String? = nil) {
        guard !hasJustMoved else { return }
        if letter.isEmpty || letter == opening {
            opening = "\(subject ?? "About order \(order.orderNumber)") from \(order.business.name): "
            letter = opening
        }
        go(to: .team(from: reason))
    }

    /// Something stands after the line it opens with.
    var hasLetter: Bool {
        let written = letter.trimmingCharacters(in: .whitespacesAndNewlines)
        return written.count >= 5 && written != opening.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

// MARK: - Sending

extension OrderHelpModel {
    func tapped(_ tap: DecisionTap, on order: StorefrontOrderDTO) {
        guard busy == nil, !hasJustMoved else { return }
        switch tap {
        case let .answer(key):
            guard help(of: order)?.reasons.first(where: { $0.key == key })?.choosesItems == true else { return go(to: .words(key)) }
            // One sheet after the other: the second doesn't open while the first still closes.
            go(to: nil)
            Task {
                try? await Task.sleep(for: .milliseconds(450))
                if step == nil { go(to: .items(key)) }
            }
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

    /// The words a reason sends: the server's, the answer to its question, or the person's own.
    func words(for reason: OrderHelpDTO.Reason) -> String {
        let said = detail.trimmingCharacters(in: .whitespacesAndNewlines)
        if reason.question != nil, !said.isEmpty { return said }
        return (reason.words ?? own).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// The reason chosen asks something of its own, "What should it have been?".
    func asksForDetail(on order: StorefrontOrderDTO?) -> Bool {
        guard case let .words(key) = step, let order else { return false }
        return help(of: order)?.reasons.first { $0.key == key }?.question != nil
    }

    /// Exactly what the shop reads.
    func shown(_ reason: OrderHelpDTO.Reason) -> String? {
        let said = detail.trimmingCharacters(in: .whitespacesAndNewlines)
        guard reason.question != nil, !said.isEmpty else { return reason.words }
        return [reason.words, reason.answerStarts, said].compactMap(\.self).joined(separator: " ")
    }

    private func send(_ order: StorefrontOrderDTO, ask: Bool) {
        guard case let .words(key) = step,
              let reason = help(of: order)?.reasons.first(where: { $0.key == key }) else { return }
        let words = words(for: reason)
        guard !words.isEmpty else { return }
        send(OrderHelpBody(reason: key, words: words, ask: ask), about: order)
    }

    /// What was missing, chosen from what was brought; their own words may stay out.
    func sendMissing(_ order: StorefrontOrderDTO, ask: Bool) {
        guard case let .items(key) = step, busy == nil, !hasJustMoved else { return }
        let items = order.items
            .compactMap { line in missing[line.id].flatMap { $0 > 0 ? OrderHelpBody.Item(id: line.id, quantity: $0) : nil } }
        guard !items.isEmpty else { return }
        let said = own.trimmingCharacters(in: .whitespacesAndNewlines)
        send(OrderHelpBody(reason: key, words: said.isEmpty ? nil : said, items: items, ask: ask), about: order)
    }

    /// From the order's own card.
    func reportMissing(_ help: OrderHelpDTO) {
        guard !hasJustMoved, let reason = help.reasons.first(where: \.choosesItems) else { return }
        held = help
        cardProblem = nil
        go(to: .items(reason.key))
    }

    private func send(_ body: OrderHelpBody, about order: StorefrontOrderDTO) {
        let ask = body.ask
        busy = ask ? "ask" : "tell"
        problem = nil
        Task {
            let endpoint = OrderHelpEndpoints.send(orderId: order.id, body: body)
            let answer = await run(endpoint) { after in ask ? after.help?.isChoosing == false : after.help?.toldLine != nil }
            busy = nil
            switch answer {
            case .went where ask:
                // The page itself says how it stands now.
                own = ""
                detail = ""
                missing = [:]
                go(to: nil)
            case let .went(now):
                if case .items = step {
                    // Its own sheet closes before the one that says it went.
                    go(to: nil)
                    missing = [:]
                    try? await Task.sleep(for: .milliseconds(450))
                    guard step == nil else { return }
                }
                go(to: .done(title: now.help?.toldLine ?? "\(order.business.name) has your note", line: "Nothing else was asked."))
            case let .refused(why):
                if let chosen = body.items, await goesOnInWords(order, chosen, body) { return }
                problem = why
                movedAt = Date()
            }
        }
    }

    /// The day is over in which it could be chosen: what they chose goes on in words, for them to send.
    private func goesOnInWords(_ order: StorefrontOrderDTO, _ chosen: [OrderHelpBody.Item], _ body: OrderHelpBody) async -> Bool {
        guard let now = await onRead(), let help = now.help, help.isChoosing,
              let reason = help.reasons.first(where: { $0.key == body.reason }), !reason.choosesItems else { return false }
        let items = chosen.map { item in "\(item.quantity) \u{00D7} \(order.items.first { $0.id == item.id }?.name ?? "")" }
        let all = [items.joined(separator: ", ") + ".", body.words].compactMap(\.self).joined(separator: " ")
        go(to: nil)
        try? await Task.sleep(for: .milliseconds(450))
        guard step == nil else { return true }
        detail = String(all.prefix(Self.mostWords))
        go(to: .words(body.reason))
        return true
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
            // Another one is there already: this one, with other words or items, wasn't taken. The very same is answered as the first was.
            if let now, isThere(now), failure?.refusal?.code != "ALREADY_ASKED" { return .went(now) }
            if let refusal = failure?.refusal { return .refused(refusal.message ?? OrderHelpWords.didNotSend) }
            return .refused(now == nil ? OrderHelpWords.unsure : OrderHelpWords.didNotSend)
        }
    }

    private func sendLetter() {
        let message = letter.trimmingCharacters(in: .whitespacesAndNewlines)
        guard hasLetter else { return }
        busy = "letter"
        problem = nil
        Task {
            do {
                _ = try await api.request(OrderHelpEndpoints.writeToPantopus(message))
                busy = nil
                letter = ""
                go(to: .done(title: "Sent to Pantopus", line: "The answer comes by email."))
            } catch {
                busy = nil
                problem = Self.whyNoLetter(error)
                movedAt = Date()
            }
        }
    }
}

private extension OrderHelpModel {
    /// The server says when it couldn't send it. Without an answer nothing can tell whether it arrived, and that is said.
    static func whyNoLetter(_ error: any Error) -> String {
        switch error {
        case let APIError.clientError(_, body): APIError.friendlyClientMessage(body) ?? OrderHelpWords.didNotSend
        case let APIError.server(_, body): APIError.friendlyClientMessage(body) ?? OrderHelpWords.letterUnsure
        case APIError.forbidden, APIError.notFound, APIError.unauthorized: OrderHelpWords.didNotSend
        default: OrderHelpWords.letterUnsure
        }
    }
}

/// The few sentences the app holds (contract 14, section 13), the same on every platform.
enum OrderHelpWords {
    static let open = "Something was wrong"
    static let question = "Was something wrong?"
    static let ownWords = "What was wrong?"
    static let write = "Write to Pantopus"
    static let didNotSend = "That didn\u{2019}t send. Try again."
    static let unsure = "We couldn\u{2019}t tell if that went through. Pressing again won\u{2019}t send it twice."
    static let letterUnsure = "We couldn\u{2019}t tell if that was sent. If you send it again, the team may get it twice."
    static let offline = "You\u{2019}re offline. Nothing is sent, now or later, until you press the button again."
}
