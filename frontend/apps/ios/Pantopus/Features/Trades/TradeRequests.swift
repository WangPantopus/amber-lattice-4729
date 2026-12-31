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

    static func propose(listingId: String, body: ProposeTradeBody, api: APIClient = .shared) async -> String? {
        await send(ListingTradesEndpoints.propose(listingId: listingId, body: body), api: api)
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
