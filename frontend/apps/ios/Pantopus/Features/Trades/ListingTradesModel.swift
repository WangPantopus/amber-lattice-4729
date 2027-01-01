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
        case decline, takeBack, callOff, putBack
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
    /// Asked for once, answered or not: until then nothing says that the reader has no trade.
    private(set) var isRead = false
    enum Response { case accept, decline }
    private(set) var busyId: String?
    private(set) var responding: Response?
    var question: TradeQuestion?
    var sheet: TradeSheetKind?
    /// The trade being reviewed.
    var review: TransactionReviewSheetTarget?
    /// The one opened as a page of its own, by id.
    var looking: TradeLook?
    /// Said on that page, which covers the one behind it.
    var pageToast: ToastMessage?
    /// The trade whose page is in sight, pushed or beside a list.
    @ObservationIgnored private var pageInSight: String?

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
        if let read = await TradeRequests.list(listingId: listingId, api: api) { trades = read }
        isRead = true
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

    /// The one the item's page shows: an agreed one, the one this item was sold with, an offer waiting for my answer, my
    /// own, then the newest that says something, or an earlier one that still waits for my review.
    var cardTrade: ListingTradeDTO? {
        if let accepted { return accepted }
        if let sold = tradeThatSold { return sold }
        if let theirs = trades.first(where: { $0.status == "proposed" && !$0.isMine && $0.targetListing.id == listingId }) {
            return theirs
        }
        if let mine = trades.first(where: { $0.status == "proposed" && $0.isMine }) { return mine }
        if let last = trades.first, saysSomething(last) { return last }
        return trades.first { $0.allows("review") }
    }

    /// The finished trade this item was marked sold in.
    private var tradeThatSold: ListingTradeDTO? {
        trades.first { trade in
            trade.status == "completed"
                && TradeWords.everything(trade).first { $0.id == listingId }?.isSoldByTrade == true
        }
    }

    private func saysSomething(_ trade: ListingTradeDTO) -> Bool {
        if trade.status == "completed" { return true }
        if trade.status == "cancelled", trade.ended == "called_off" { return true }
        return trade.isMine && (trade.status == "declined" || (trade.status == "cancelled" && trade.ended == "no_answer"))
    }

    // MARK: - Answers

    func accept(_ trade: ListingTradeDTO) async {
        await run(trade, response: .accept) { await TradeRequests.respond(trade, action: "accept", api: self.api) }
    }

    func ask(_ kind: TradeQuestion.Kind, _ trade: ListingTradeDTO, at place: String) {
        question = TradeQuestion(kind: kind, trade: trade, place: place)
    }

    func confirm(_ question: TradeQuestion) async {
        let trade = question.trade
        switch question.kind {
        case .decline:
            await run(trade, response: .decline) { await TradeRequests.respond(trade, action: "decline", api: self.api) }
        case .takeBack:
            await run(trade) { await TradeRequests.cancel(trade, api: self.api) }
        case .callOff:
            let mine = TradeWords.mine(trade)
            let back = TradeWords.capital(TradeWords.listed(mine.map(TradeWords.the)))
            await run(trade, said: "Called off. \(back) \(TradeWords.isAre(mine.count)) on sale again.") {
                await TradeRequests.cancel(trade, api: self.api)
            }
        case .putBack:
            await run(trade, said: "It\u{2019}s on sale again.") {
                await TradeRequests.putBack(listingId: self.listingId, api: self.api)
            }
        }
    }

    private func say(_ words: String, isError: Bool) {
        if pageInSight == nil {
            onSaid?(words, isError)
        } else {
            pageToast = ToastMessage(text: words, kind: isError ? .error : .success)
        }
    }

    func pageAppears(_ id: String) {
        pageToast = nil
        pageInSight = id
    }

    /// Where another trade is opened beside the list, its page appears before this one goes. `isBeside`: a list closes the
    /// page of a trade that left it (the other one took the offer back), so why the answer failed is said on the list.
    func pageGoes(_ id: String, isBeside: Bool) {
        guard pageInSight == id else { return }
        pageInSight = nil
        guard isBeside, let toast = pageToast else { return }
        pageToast = nil
        onSaid?(toast.text, toast.kind == .error)
    }

    /// `yes`, `not_yet` or `take_back`, of the swap. A yes that can't be taken is said, with what is left to do.
    func swapped(_ trade: ListingTradeDTO, _ answer: String) async {
        guard busyId == nil else { return }
        busyId = trade.id
        let refusal = await TradeRequests.swapped(trade, answer: answer, api: api)
        sheet = nil
        if let refusal {
            if refusal.forGood {
                sheet = .cannotFinish(trade.id, words: refusal.words)
            } else {
                say(refusal.words, isError: true)
            }
        }
        await read()
        await onChanged?()
        busyId = nil
    }

    func writeReview(_ trade: ListingTradeDTO) {
        guard let person = trade.otherPerson?.personId else { return }
        review = TransactionReviewSheetTarget(
            id: trade.id,
            context: .listingTrade,
            reviewedId: person,
            reviewedName: trade.otherPerson?.displayName,
            transactionTitle: trade.targetListing.title ?? "your trade",
            listingId: trade.targetListing.id,
            tradeId: trade.id
        )
    }

    private func run(
        _ trade: ListingTradeDTO,
        response: Response? = nil,
        said: String? = nil,
        _ call: () async -> String?
    ) async {
        guard busyId == nil else { return }
        busyId = trade.id
        responding = response
        defer {
            responding = nil
            busyId = nil
        }
        let refusal = await call()
        if let refusal {
            say(refusal, isError: true)
        } else if let said {
            say(said, isError: false)
        }
        await read()
        await onChanged?()
    }
}

/// What is asked over the item's page while finishing.
enum TradeSheetKind: Identifiable, Hashable {
    case bothHave(String)
    case cannotFinish(String, words: String)

    var id: String {
        switch self {
        case let .bothHave(trade): "both.\(trade)"
        case let .cannotFinish(trade, _): "cannot.\(trade)"
        }
    }
}

/// A trade opened as a page of its own.
struct TradeLook: Hashable, Identifiable {
    let id: String
}
