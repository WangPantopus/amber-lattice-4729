//
//  ListingTradesModel.swift
//  Pantopus
//
//  The trades about one item, and what a person can do with one. A button is drawn only when the server says so
//  (`can`), and after any answer they are read again: a refusal means that something changed.
//

import Foundation
import Observation

/// What is asked before an answer that can't be undone.
struct TradeQuestion: Equatable {
    enum Kind: String {
        case decline, takeBack, callOff
    }

    let kind: Kind
    let trade: ListingTradeDTO
    /// Which of the buttons asked: the question opens there.
    let place: String

    var id: String {
        "\(place).\(kind.rawValue).\(trade.id)"
    }
}

@Observable
@MainActor
final class ListingTradesModel {
    let listingId: String
    /// Newest first, as the server sends them.
    private(set) var trades: [ListingTradeDTO] = []
    private(set) var busyId: String?
    var question: TradeQuestion?
    /// The one opened as a page of its own, by id.
    var looking: TradeLook?

    /// Said once after an answer: the words, and whether it went wrong.
    @ObservationIgnored var onSaid: (@MainActor (String, Bool) -> Void)?
    /// The item's own page is read again.
    @ObservationIgnored var onChanged: (@MainActor () async -> Void)?

    @ObservationIgnored private let api: APIClient

    init(listingId: String, api: APIClient = .shared) {
        self.listingId = listingId
        self.api = api
    }

    /// Kept as they were where they can't be read.
    func read() async {
        guard let read = await TradeRequests.list(listingId: listingId, api: api) else { return }
        trades = read
    }

    func trade(_ id: String) -> ListingTradeDTO? {
        trades.first { $0.id == id }
    }

    /// The trades offered for this item of mine that still wait or stand: the accepted one first, then the newest.
    var rows: [ListingTradeDTO] {
        trades
            .filter { !$0.isMine && $0.targetListing.id == listingId && ($0.status == "proposed" || $0.status == "accepted") }
            .sorted { ($0.status == "accepted" ? 0 : 1) < ($1.status == "accepted" ? 0 : 1) }
    }

    var accepted: ListingTradeDTO? {
        trades.first { $0.status == "accepted" }
    }

    /// The one the item's page shows: the standing one first.
    var cardTrade: ListingTradeDTO? {
        if let accepted { return accepted }
        if let mine = trades.first(where: { $0.status == "proposed" && $0.isMine }) { return mine }
        if let theirs = trades.first(where: { $0.status == "proposed" && !$0.isMine && $0.targetListing.id == listingId }) {
            return theirs
        }
        guard let last = trades.first else { return nil }
        let mineToHear = last.isMine && (last.status == "declined" || (last.status == "cancelled" && last.ended == "no_answer"))
        return mineToHear || (last.status == "cancelled" && last.ended == "called_off") ? last : nil
    }

    // MARK: - Answers

    func accept(_ trade: ListingTradeDTO) async {
        await run(trade) { await TradeRequests.respond(trade, action: "accept", api: self.api) }
    }

    func ask(_ kind: TradeQuestion.Kind, _ trade: ListingTradeDTO, at place: String) {
        question = TradeQuestion(kind: kind, trade: trade, place: place)
    }

    func confirm(_ question: TradeQuestion) async {
        let trade = question.trade
        switch question.kind {
        case .decline:
            await run(trade) { await TradeRequests.respond(trade, action: "decline", api: self.api) }
        case .takeBack:
            await run(trade) { await TradeRequests.cancel(trade, api: self.api) }
        case .callOff:
            await run(trade, said: "Called off. It\u{2019}s on sale again.") {
                await TradeRequests.cancel(trade, api: self.api)
            }
        }
    }

    private func run(_ trade: ListingTradeDTO, said: String? = nil, _ call: () async -> String?) async {
        guard busyId == nil else { return }
        busyId = trade.id
        let refusal = await call()
        if let refusal {
            onSaid?(refusal, true)
        } else if let said {
            onSaid?(said, false)
        }
        await read()
        await onChanged?()
        busyId = nil
    }
}

/// A trade opened as a page of its own.
struct TradeLook: Hashable, Identifiable {
    let id: String
}
