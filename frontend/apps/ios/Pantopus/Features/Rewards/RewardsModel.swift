//
//  RewardsModel.swift
//  Pantopus
//
//  The person's punch cards (Phase C1) and gift cards, and whether this server keeps either: the side menu shows
//  "Rewards" only then.
//

import Observation
import SwiftUI

/// Whether "Rewards" is in the side menu: the server has punch cards or gift cards. Read each time the menu opens,
/// kept between.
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
        async let punchRead = has(LoyaltyEndpoints.mine(), as: MyLoyaltyCardsResponse.self)
        async let giftRead = has(GiftCardEndpoints.mine(), as: MyGiftCardsResponse.self)
        let (punch, gift) = await (punchRead, giftRead)
        guard account == self.account else { return }
        if punch == true || gift == true {
            isOn = true
        } else if punch == false, gift == false {
            // Only an answer that there are none of either here hides it; no answer changes nothing.
            isOn = false
        }
    }

    /// True when the server keeps them, false when it answers that there are none here, nil with no answer.
    private func has<Answer: Decodable>(_ endpoint: Endpoint, as _: Answer.Type) async -> Bool? {
        do {
            _ = try await StorefrontAPI.send(endpoint, as: Answer.self, api: api)
            return true
        } catch let failure as StorefrontFailure {
            return failure.refusal?.status == 404 ? false : nil
        } catch {
            return nil
        }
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
    /// Nil while gift cards are off for this person: nothing about them is drawn.
    private(set) var giftCards: [GiftCardDTO]?
    /// Punch cards are off for this person: nothing about them is drawn either.
    private(set) var cardsOff = false
    /// The gift cards couldn't be read, and none were before: the screen says so.
    private(set) var giftCardsFailed = false
    /// Where the gift cards work and what comes back on them, in the server's words.
    private(set) var giftCardsAbout: String?
    private(set) var reminder: GiftCardReminderDTO?
    /// What the switch was just set to, until the server has answered.
    private(set) var reminderAsked: Bool?
    /// Goes up as a change of the reminder begins and as it ends: a read that began before either says nothing about it.
    private var reminderTurn = 0
    private(set) var isAdding = false
    private(set) var codeProblem: String?
    var toast: ToastMessage?
    private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    /// Neither a punch card nor a gift card yet.
    var hasNothing: Bool {
        cards.isEmpty && (giftCards ?? []).isEmpty && !giftCardsFailed
    }

    func load() async {
        let turn = reminderTurn
        async let cardsRead = readCards()
        async let giftsRead = readGiftCards()
        let (foundCards, foundGifts) = await (cardsRead, giftsRead)
        guard !Task.isCancelled else { return }
        apply(foundGifts, asOf: turn)
        apply(foundCards)
    }

    private enum CardsRead {
        case found([LoyaltyCardDTO])
        /// Not found: punch cards are off for this person.
        case off
        case failed(String)
    }

    private enum GiftCardsRead {
        case found(MyGiftCardsResponse)
        /// Not found: gift cards are off for this person.
        case off
        case failed
    }

    private func apply(_ found: GiftCardsRead, asOf turn: Int) {
        switch found {
        case let .found(answer):
            giftCards = answer.giftCards
            giftCardsAbout = answer.aboutText
            if turn == reminderTurn { reminder = answer.lowBalance }
            giftCardsFailed = false
        case .off:
            giftCards = nil
            giftCardsFailed = false
        case .failed:
            // What was read before stays.
            giftCardsFailed = giftCards == nil
        }
    }

    private func apply(_ found: CardsRead) {
        switch found {
        case let .found(list):
            cards = list
            cardsOff = false
            state = .loaded
        case .off:
            cards = []
            cardsOff = true
            if giftCardsFailed, state != .loaded {
                state = .failed(message: "Couldn't load your rewards.")
            } else {
                state = .loaded
            }
        case let .failed(message):
            if state != .loaded { state = .failed(message: message) }
        }
    }

    private func readCards() async -> CardsRead {
        do {
            let answer: MyLoyaltyCardsResponse = try await StorefrontAPI.send(LoyaltyEndpoints.mine(), api: api)
            return .found(answer.cards)
        } catch let failure as StorefrontFailure {
            if failure.refusal?.status == 404 { return .off }
            return .failed(failure.message(or: "Couldn't load your rewards."))
        } catch {
            return .failed("Couldn't load your rewards.")
        }
    }

    private func readGiftCards() async -> GiftCardsRead {
        do {
            let answer: MyGiftCardsResponse = try await StorefrontAPI.send(GiftCardEndpoints.mine(), api: api)
            return .found(answer)
        } catch let failure as StorefrontFailure {
            return failure.refusal?.status == 404 ? .off : .failed
        } catch {
            return .failed
        }
    }

    /// Turns the reminder on or off; it stays as it was when the server doesn't say yes.
    func setReminder(_ on: Bool) async {
        guard reminderAsked == nil, reminder?.on != on else { return }
        reminderAsked = on
        reminderTurn += 1
        do {
            let answer: GiftCardReminderResponse = try await StorefrontAPI.send(GiftCardEndpoints.lowBalance(on: on), api: api)
            reminder = answer.lowBalance
            settleReminder()
        } catch {
            let words = "Couldn't save that. Please try again."
            toast = ToastMessage(text: (error as? StorefrontFailure)?.message(or: words) ?? words, kind: .error)
            settleReminder()
            // It may have been saved all the same: the server says how it stands.
            let turn = reminderTurn
            await apply(readGiftCards(), asOf: turn)
        }
    }

    private func settleReminder() {
        reminderAsked = nil
        reminderTurn += 1
    }

    /// A code from an email goes on this account. False when it was refused.
    func add(code: String) async -> Bool {
        guard !isAdding else { return false }
        isAdding = true
        codeProblem = nil
        defer { isAdding = false }
        switch await GiftCardClaim.add(code, api: api) {
        case let .added(card):
            toast = ToastMessage(text: "\(card.balanceText) to use at \(card.business.name).", kind: .success)
            giftCards = [card] + (giftCards ?? []).filter { $0.id != card.id }
            giftCardsFailed = false
            return true
        case let .refused(words):
            codeProblem = words
            return false
        }
    }
}
