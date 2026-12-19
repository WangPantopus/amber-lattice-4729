//
//  RewardsModel.swift
//  Pantopus
//
//  The person's punch cards (Phase C1), and whether this server keeps any: the side menu shows "Rewards" only then.
//

import Observation
import SwiftUI

/// Whether "Rewards" is in the side menu: the server has punch cards. Read each time the menu opens, kept between.
@Observable
@MainActor
final class RewardsOffer {
    static let shared = RewardsOffer()

    private(set) var isOn = false
    @ObservationIgnored private var account: String?
    private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    func refresh(account: String?) async {
        if account != self.account { isOn = false }
        self.account = account
        guard account != nil else { return }
        do {
            _ = try await StorefrontAPI.send(LoyaltyEndpoints.mine(), as: MyLoyaltyCardsResponse.self, api: api)
            if account == self.account { isOn = true }
        } catch let failure as StorefrontFailure {
            // Only an answer that there are none here hides it; no answer changes nothing.
            if failure.refusal?.status == 404, account == self.account { isOn = false }
        } catch {}
    }
}

private struct RewardsOfferUpdates: ViewModifier {
    let menuOpen: Bool
    let account: String?

    func body(content: Content) -> some View {
        content
            .task(id: account) { await RewardsOffer.shared.refresh(account: account) }
            .onChange(of: menuOpen) { _, open in
                if open { Task { await RewardsOffer.shared.refresh(account: account) } }
            }
    }
}

extension View {
    /// Keeps the side menu's "Rewards" row right: for each account that signs in, and each time the menu opens.
    func rewardsOffer(menuOpen: Bool, account: String?) -> some View {
        modifier(RewardsOfferUpdates(menuOpen: menuOpen, account: account))
    }
}

@Observable
@MainActor
final class RewardsModel {
    enum State: Equatable {
        case loading
        case loaded
        case failed(message: String)
    }

    private(set) var state: State = .loading
    private(set) var cards: [LoyaltyCardDTO] = []
    let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    func load() async {
        do {
            let answer: MyLoyaltyCardsResponse = try await StorefrontAPI.send(LoyaltyEndpoints.mine(), api: api)
            guard !Task.isCancelled else { return }
            cards = answer.cards
            state = .loaded
        } catch let failure as StorefrontFailure {
            guard !Task.isCancelled else { return }
            if failure.refusal?.status == 404 {
                cards = []
                state = .loaded
            } else if state != .loaded {
                state = .failed(message: failure.message(or: "Couldn't load your rewards."))
            }
        } catch {}
    }
}
