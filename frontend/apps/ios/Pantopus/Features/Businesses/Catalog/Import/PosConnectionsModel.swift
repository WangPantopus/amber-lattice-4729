//
//  PosConnectionsModel.swift
//  Pantopus
//
//  Keeping the catalog in step with the shop's till (Wave D): Square and Shopify are signed in to in the system's
//  sign-in browser, which comes back to the app with a ticket the person hands in; Stripe Products is read at once.
//  While a first sync runs its row is asked about every two seconds.
//

import Foundation
import Observation

/// `pantopus://pos-connected?business_id=&provider=&result=&ticket=|code=&message=`: back from the till's sign-in page.
/// The sign-in browser takes it; the deep-link router leaves it alone.
enum PosConnectReturn {
    static func matches(_ url: URL) -> Bool {
        url.scheme?.lowercased() == "pantopus" && url.host?.lowercased() == "pos-connected"
    }
}

@Observable
@MainActor
final class PosConnectionsModel {
    enum State: Equatable {
        case loading
        case loaded
        case failed(message: String)
        /// An older server, which connects no registers: Business Mode leaves the sub-tab out, as the website does.
        case notHere
    }

    /// Items somebody set to other places, which the shop is asked about before they move to the register's.
    struct PlaceMove: Hashable {
        let provider: PosConnectionDTO
        let placeId: String
        let count: Int
        let place: String
        let words: String
    }

    /// What a first read that failed says when the server gave no reason.
    static let unread = "Couldn't load your connections."
    private(set) var state: State = .loading
    private(set) var providers: [PosConnectionDTO] = []
    private(set) var busy: PosProvider?
    /// The last thing that happened, and whether it went wrong.
    private(set) var note: (text: String, isProblem: Bool)?
    /// The one that note is about.
    private(set) var noteAbout: PosProvider?
    /// Asked and not answered yet.
    var placeMove: PlaceMove?
    /// Something in the catalog may have changed.
    var changedCatalog: Bool {
        catalogChanges > 0
    }

    /// How often that happened: the catalog beside it (Business Mode's Items & stock) reads again each time.
    private(set) var catalogChanges = 0
    /// "Your shop's address", as typed for Shopify; empty again once it is connected.
    var shop = ""
    private let businessId: String
    private let api: APIClient
    private let browser = OAuthWebAuthenticationCoordinator()

    init(businessId: String, api: APIClient = .shared) {
        self.businessId = businessId
        self.api = api
    }

    func load() async {
        do {
            let answer: PosConnectionsResponse = try await StorefrontAPI.send(
                PosSyncEndpoints.connections(businessId: businessId),
                api: api
            )
            providers = answer.providers
            state = .loaded
        } catch let failure as StorefrontFailure {
            guard state != .loaded, !Task.isCancelled else { return }
            // Every refusal of this address has a code; only a server without the address leaves it out.
            if let refusal = failure.refusal, refusal.status == 404, refusal.code == nil {
                state = .notHere
            } else {
                state = .failed(message: failure.message(or: Self.unread))
            }
        } catch {}
    }

    // MARK: - Connecting

    func connect(_ provider: PosConnectionDTO, shop: String? = nil) async {
        await run(provider.provider) {
            let domain = shop?.trimmingCharacters(in: .whitespacesAndNewlines)
            let start: PosConnectResponse = try await self.send(
                PosSyncEndpoints.connect(businessId: self.businessId, provider: provider.provider, shopDomain: domain)
            )
            guard let address = start.authorizeURL.flatMap(URL.init(string:)) else {
                self.note = ("\(provider.label) is connected. \(start.syncedItems ?? 0) items are in step.", false)
                return
            }
            let back = try await self.browser.authenticate(at: address)
            try await self.finish(provider, from: back)
        }
    }

    private func finish(_ provider: PosConnectionDTO, from back: URL) async throws {
        let values = URLComponents(url: back, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let value = { (name: String) in values.first { $0.name == name }?.value }
        // Only this business's own answer is taken.
        guard PosConnectReturn.matches(back), value("business_id")?.lowercased() == businessId.lowercased() else {
            note = ("That didn't come back from \(provider.label). Nothing was connected. Try again.", true)
            return
        }
        guard value("result") == "connected", let ticket = value("ticket"), !ticket.isEmpty else {
            note = (value("message") ?? "\(provider.label) wasn't connected. Try again.", true)
            return
        }
        let _: PosConnectionResponse = try await send(
            PosSyncEndpoints.finishConnecting(businessId: businessId, provider: provider.provider, ticket: ticket)
        )
        note = ("\(provider.label) is connected. Your items are coming in.", false)
        if provider.needsShopDomain { shop = "" }
    }

    // MARK: - Once connected

    func sync(_ provider: PosConnectionDTO) async {
        await run(provider.provider) {
            let done: PosSyncResponse = try await self.send(
                PosSyncEndpoints.sync(businessId: self.businessId, provider: provider.provider)
            )
            let changes = done.changes
            self.note = (
                changes == 0 ? "Everything is already in step." : "In step: \(changes) \(changes == 1 ? "item" : "items") changed.",
                false
            )
        }
    }

    func set(_ body: PosSettingsBody, on provider: PosConnectionDTO) async {
        await run(provider.provider) {
            let _: PosConnectionResponse = try await self.send(
                PosSyncEndpoints.update(businessId: self.businessId, provider: provider.provider, body: body)
            )
        }
    }

    /// Which of the shop's places the register is at. `seen`: how many items set to other places the shop said may move.
    func choose(place placeId: String, for provider: PosConnectionDTO, seen: Int? = nil) async {
        await run(provider.provider) {
            var body = PosSettingsBody()
            body.placeId = placeId
            body.replacesPlaces = seen
            do {
                let _: PosConnectionResponse = try await self.send(
                    PosSyncEndpoints.update(businessId: self.businessId, provider: provider.provider, body: body)
                )
            } catch let failure as StorefrontFailure where failure.code == .posPlacesSet {
                guard let count = failure.refusal?.details?.count, count != seen else { throw failure }
                self.placeMove = PlaceMove(
                    provider: provider,
                    placeId: placeId,
                    count: count,
                    place: failure.refusal?.details?.place ?? "that place",
                    words: failure.message(or: "Some of its items are set to other places.")
                )
            }
        }
    }

    func disconnect(_ provider: PosConnectionDTO, keepsItems: Bool) async {
        await run(provider.provider) {
            let _: PosDisconnectedResponse = try await self.send(
                PosSyncEndpoints.disconnect(businessId: self.businessId, provider: provider.provider, keepsItems: keepsItems)
            )
            self.note = (
                keepsItems ? "\(provider.label) is disconnected. Its items are yours to edit here." :
                    "\(provider.label) and its items are gone.",
                false
            )
        }
    }

    private func send<Response: Decodable & Sendable>(_ endpoint: Endpoint) async throws -> Response {
        try await StorefrontAPI.send(endpoint, api: api)
    }

    private func run(_ provider: PosProvider, _ work: @escaping () async throws -> Void) async {
        guard busy == nil else { return }
        busy = provider
        note = nil
        noteAbout = provider
        do {
            try await work()
            catalogChanges += 1
        } catch OAuthWebAuthenticationError.cancelled {
            note = ("You closed the sign-in before it finished. Nothing changed.", false)
        } catch let failure as StorefrontFailure {
            note = (Self.words(failure), true)
        } catch {
            note = ("Couldn't open the sign-in. Try again.", true)
        }
        await load()
        busy = nil
        await watchSync(provider)
    }

    /// A sync that is running is asked about until it ends, for a minute at most.
    private func watchSync(_ provider: PosProvider) async {
        for _ in 0..<30 {
            guard providers.first(where: { $0.provider == provider })?.isSyncing == true, !Task.isCancelled else { return }
            try? await Task.sleep(for: .seconds(2))
            await load()
        }
    }

    private static func words(_ failure: StorefrontFailure) -> String {
        switch failure.code {
        case .posNotConfigured: failure.message(or: "That isn't available yet.")
        case .posUnavailable: failure.message(or: "It isn't answering right now. Try again in a few minutes.")
        case .posLocationRequired: "Pick which location to keep in step first."
        case .posNeedsReconnect: "Connect again: it stopped taking our sign-in."
        case .posSyncing: "It's syncing already."
        default: failure.message(or: "That didn't work. Try again.")
        }
    }
}
