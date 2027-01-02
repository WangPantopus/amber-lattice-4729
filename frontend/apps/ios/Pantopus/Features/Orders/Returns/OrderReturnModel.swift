//
//  OrderReturnModel.swift
//  Pantopus
//
//  Sending something back, from the buyer's order: what they choose, "I sent it" and "I'm keeping it". The order is the page's,
//  shown again after every answer. A lost answer isn't a no: the order is read again first, and the same request twice is one
//  request on the server. Only the server works out what comes back.
//

import Observation
import UIKit

@Observable
@MainActor
final class OrderReturnModel {
    enum Sheet: String, Identifiable {
        /// "Send something back".
        case ask
        /// "Your tracking number".
        case sent

        var id: String {
            rawValue
        }
    }

    /// The most the shop reads of the person's own words.
    static let mostWords = 200

    var sheet: Sheet?
    /// How many of each line go back, by its id.
    var chosen: [String: Int] = [:] {
        didSet { if chosen != oldValue { problem = nil } }
    }

    var reason: String? {
        didSet { if reason != oldValue { problem = nil } }
    }

    var words = "" {
        didSet { if words != oldValue { problem = nil } }
    }

    var way: String? {
        didSet { if way != oldValue { problem = nil } }
    }

    var carrier = "" {
        didSet { if carrier != oldValue { problem = nil } }
    }

    var number = "" {
        didSet { if number != oldValue { problem = nil } }
    }

    /// What is on its way.
    private(set) var busy: String?
    /// Said in the sheet.
    private(set) var problem: String? {
        didSet { Self.tell(problem) }
    }

    /// Said on the card, where a button of its own was refused.
    private(set) var cardProblem: String? {
        didSet { Self.tell(cardProblem) }
    }

    /// What the sheet was opened with: an order read again that can't be asked any more doesn't empty it.
    private var held: OrderReturnsDTO?
    /// What the tracking sheet opened with.
    private var before = ""
    @ObservationIgnored private var movedAt = Date.distantPast
    @ObservationIgnored private let api: APIClient
    @ObservationIgnored var onOrder: (StorefrontOrderDTO) -> Void = { _ in }
    @ObservationIgnored var onRead: () async -> StorefrontOrderDTO? = { nil }

    init(api: APIClient = .shared) {
        self.api = api
    }

    private static func tell(_ problem: String?) {
        guard let problem else { return }
        UIAccessibility.post(notification: .announcement, argument: problem)
    }

    /// What can be chosen: the order's own, or what the sheet was opened with.
    func choices(of order: StorefrontOrderDTO) -> OrderReturnsDTO? {
        order.returns?.choose != nil ? order.returns : held
    }

    /// The return whose number is being written.
    func parcel(of order: StorefrontOrderDTO) -> OrderReturnsDTO? {
        order.returns?.state == .accepted || order.returns?.state == .sent ? order.returns : held
    }

    /// A second tap meant for what stood there before does nothing.
    private var hasJustMoved: Bool {
        Date().timeIntervalSince(movedAt) < 0.5
    }

    private func show(_ next: Sheet?) {
        sheet = next
        problem = nil
        movedAt = Date()
    }

    func close() {
        guard busy == nil, sheet != nil else { return }
        show(nil)
    }

    // MARK: - Opening

    func openAsk(_ returns: OrderReturnsDTO) {
        guard !hasJustMoved, busy == nil, let choose = returns.choose else { return }
        held = returns
        cardProblem = nil
        // One thing, or one way, is picked already.
        chosen = choose.items.count == 1 ? [choose.items[0].id: 1] : [:]
        reason = nil
        words = ""
        way = choose.ways.count == 1 ? choose.ways[0].key : nil
        show(.ask)
    }

    func openSent(_ returns: OrderReturnsDTO) {
        guard !hasJustMoved, busy == nil else { return }
        held = returns
        cardProblem = nil
        carrier = returns.sent?.carrier ?? returns.carriers.first?.key ?? ""
        number = returns.sent?.number ?? ""
        before = carrier + number
        show(.sent)
    }

    // MARK: - What is chosen

    var holdsChoice: Bool {
        reason != nil || !words.isEmpty
    }

    var holdsNumber: Bool {
        carrier + number != before
    }

    func canAsk(_ choose: OrderReturnsDTO.Choose) -> Bool {
        let said = words.trimmingCharacters(in: .whitespacesAndNewlines)
        return !items(of: choose).isEmpty && reason != nil && way != nil && (reason != "other" || !said.isEmpty)
    }

    func items(of choose: OrderReturnsDTO.Choose) -> [ReturnAskBody.Item] {
        choose.items.compactMap { item in
            chosen[item.id].flatMap { $0 > 0 ? ReturnAskBody.Item(id: item.id, quantity: min($0, item.most)) : nil }
        }
    }

    // MARK: - Sending

    func ask(_ choose: OrderReturnsDTO.Choose, about order: StorefrontOrderDTO) {
        guard busy == nil, !hasJustMoved, canAsk(choose), let reason, let way else { return }
        let said = words.trimmingCharacters(in: .whitespacesAndNewlines)
        let body = ReturnAskBody(items: items(of: choose), reason: reason, words: said.isEmpty ? nil : said, way: way)
        busy = "ask"
        problem = nil
        Task {
            let refused = await run(StorefrontEndpoints.askReturn(orderId: order.id, body: body)) { $0.returns?.state == .asked }
            busy = nil
            movedAt = Date()
            if let refused { problem = refused } else { show(nil) }
        }
    }

    func sendNumber(about order: StorefrontOrderDTO) {
        guard busy == nil, !hasJustMoved else { return }
        let typed = number.trimmingCharacters(in: .whitespacesAndNewlines)
        // A carrier without a number says nothing.
        let body = ReturnSentBody(carrier: typed.isEmpty ? nil : carrier, number: typed.isEmpty ? nil : typed)
        busy = "sent"
        problem = nil
        Task {
            let refused = await run(StorefrontEndpoints.returnSent(orderId: order.id, body: body)) { now in
                guard now.returns?.state == .sent else { return false }
                return Self.plain(now.returns?.sent?.number) == Self.plain(body.number)
            }
            busy = nil
            movedAt = Date()
            if let refused { problem = refused } else { show(nil) }
        }
    }

    /// "I'm keeping it", on the card.
    func keep(_ order: StorefrontOrderDTO) {
        guard busy == nil, !hasJustMoved else { return }
        busy = "keep"
        cardProblem = nil
        Task {
            let refused = await run(StorefrontEndpoints.keepReturn(orderId: order.id)) { now in
                ![.asked, .accepted, .sent].contains(now.returns?.state)
            }
            busy = nil
            movedAt = Date()
            cardProblem = refused
        }
    }

    /// As the server keeps a number: letters and digits.
    private static func plain(_ number: String?) -> String {
        (number ?? "").uppercased().filter { $0.isLetter || $0.isNumber }
    }

    /// One request; nil once it went. A refusal's own sentence, with the order read again as it is now.
    private func run(_ endpoint: Endpoint, isThere: (StorefrontOrderDTO) -> Bool) async -> String? {
        do {
            let answer: StorefrontOrderResponse = try await StorefrontAPI.send(endpoint, api: api)
            onOrder(answer.order)
            return nil
        } catch {
            let failure = error as? StorefrontFailure
            // Waiting out a limit changes nothing about the order.
            let now = failure?.refusal?.status == 429 ? nil : await onRead()
            if failure?.isPlainNo != true, let now, isThere(now) { return nil }
            if let message = failure?.refusal?.message { return message }
            return now == nil ? OrderHelpWords.unsure : OrderHelpWords.didNotSend
        }
    }
}
