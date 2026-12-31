//
//  TradeRequests.swift
//  Pantopus
//
//  The trade requests, each answering with the server's words when it refused.
//

import Foundation

@MainActor
enum TradeRequests {
    /// Nil where they couldn't be read.
    static func list(listingId: String, api: APIClient = .shared) async -> [ListingTradeDTO]? {
        let response: ListingTradesResponse? = try? await api.request(ListingTradesEndpoints.list(listingId: listingId))
        return response.map { $0.trades ?? [] }
    }

    static func respond(_ trade: ListingTradeDTO, action: String, api: APIClient = .shared) async -> String? {
        await send(ListingTradesEndpoints.respond(tradeId: trade.id, action: action), api: api)
    }

    /// Takes an offer back, or calls a trade off.
    static func cancel(_ trade: ListingTradeDTO, api: APIClient = .shared) async -> String? {
        await send(ListingTradesEndpoints.cancel(tradeId: trade.id), api: api)
    }

    /// My own item of a trade that ended by itself: nothing was swapped, so it goes on sale again.
    static func putBack(listingId: String, api: APIClient = .shared) async -> String? {
        await send(ListingsEndpoints.putBackOnSale(id: listingId), api: api)
    }

    static func propose(listingId: String, body: ProposeTradeBody, api: APIClient = .shared) async -> String? {
        await send(ListingTradesEndpoints.propose(listingId: listingId, body: body), api: api)
    }

    /// Why a yes to "did you swap" was refused. `forGood`: it can't be finished, only called off.
    struct SwapRefusal {
        let words: String
        let forGood: Bool
    }

    static func swapped(_ trade: ListingTradeDTO, answer: String, api: APIClient = .shared) async -> SwapRefusal? {
        do {
            _ = try await api.request(
                ListingTradesEndpoints.swapped(tradeId: trade.id, answer: answer), as: EmptyResponse.self
            )
            return nil
        } catch let error as APIError {
            let words = error.errorDescription ?? "That didn\u{2019}t go through. Try again."
            switch error {
            case .forbidden:
                return SwapRefusal(words: "\(words) You can still call the trade off.", forGood: answer == "yes")
            case let .clientError(409, body):
                // Told by its code: the sentence beside it is the server's to word.
                guard answer == "yes", APIError.code(in: body) == "TRADE_OVER" else {
                    return SwapRefusal(words: words, forGood: false)
                }
                // Something in it is no longer kept: said as drawn, under "This trade can't be finished".
                let kept = "Something in it isn\u{2019}t kept for you two any more. You can call the trade off."
                return SwapRefusal(words: kept, forGood: true)
            default:
                return SwapRefusal(words: words, forGood: false)
            }
        } catch {
            return SwapRefusal(words: "That didn\u{2019}t go through. Try again.", forGood: false)
        }
    }

    private static func send(_ endpoint: Endpoint, api: APIClient) async -> String? {
        do {
            _ = try await api.request(endpoint, as: EmptyResponse.self)
            return nil
        } catch {
            return (error as? APIError)?.errorDescription ?? "That didn\u{2019}t go through. Try again."
        }
    }
}
