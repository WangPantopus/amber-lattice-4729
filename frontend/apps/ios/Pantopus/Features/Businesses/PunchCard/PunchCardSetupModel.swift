//
//  PunchCardSetupModel.swift
//  Pantopus
//
//  A business's punch card, made and changed by its team (Phase C1): what a customer does to fill it and what they get.
//  The server keeps the rules; what is typed is only checked for being a number here.
//

import Foundation
import Observation

@Observable
@MainActor
final class PunchCardSetupModel {
    enum State: Equatable {
        case loading
        case loaded
        case failed(message: String)
    }

    let businessId: String
    private(set) var state: State = .loading
    private(set) var stats: LoyaltyStatsDTO?
    /// The team has made one already.
    private(set) var exists = false
    private(set) var canEdit = false
    private(set) var isSaving = false
    private(set) var error: String?
    var toast: ToastMessage?
    /// How often it was saved since it was opened: the row beside it reads how the card stands again.
    private(set) var saves = 0

    // What is on the form.
    var isOn = true
    var kind = LoyaltyKind.stamps
    var title = "Punch card"
    var orders = 9
    var spendText = "100"
    var minOrderText = "5"
    var rewardKind = LoyaltyRewardKind.fixedCents
    var rewardText = "5"
    var percent = 10
    /// The most a percent takes off; empty for no limit.
    var capText = ""
    var expires = false
    var expiresDays = 90

    /// What the form held when it was last read or saved.
    private var saved: [String] = []
    private let api: APIClient

    init(businessId: String, api: APIClient = .shared) {
        self.businessId = businessId
        self.api = api
    }

    func load() async {
        do {
            async let access = try? api.request(BusinessTeamEndpoints.access(businessId: businessId), as: BusinessTeamAccessDTO.self)
            let answer: LoyaltyOverviewDTO = try await StorefrontAPI.send(LoyaltyEndpoints.program(businessId: businessId), api: api)
            let may = await access
            guard !Task.isCancelled else { return }
            if let may {
                canEdit = may.isOwner == true || may.permissions.contains("catalog.manage")
            } else if state != .loaded {
                // Not knowing isn't "may not": the owner would be shut out of their own card with nothing to tap.
                state = .failed(message: "Couldn't load your punch card. Please try again.")
                return
            }
            // Read again each time its tab comes back: on a big screen, where that is one tap away, what is being typed stays.
            if WideLayout.isBigScreen, isDirty { stats = answer.stats } else { take(answer) }
            state = .loaded
        } catch let failure as StorefrontFailure {
            guard !Task.isCancelled, state != .loaded else { return }
            state = .failed(message: BusinessOrdersViewModel.words(for: failure, or: "Couldn't load your punch card."))
        } catch {}
    }

    /// Something on the form isn't saved.
    var isDirty: Bool {
        state == .loaded && canEdit && onForm != saved
    }

    private var onForm: [String] {
        [
            "\(isOn)", kind.rawValue, title, "\(orders)", spendText, minOrderText,
            rewardKind.rawValue, rewardText, "\(percent)", capText, "\(expires)", "\(expiresDays)"
        ]
    }

    private func take(_ answer: LoyaltyOverviewDTO) {
        defer { saved = onForm }
        stats = answer.stats
        guard let program = answer.program else { return }
        exists = true
        isOn = program.isActive
        kind = program.kind
        title = program.title
        switch program.kind {
        case .stamps: orders = program.target
        case .spend: spendText = CatalogPrice.dollarsText(program.target)
        }
        minOrderText = CatalogPrice.dollarsText(program.minOrderCents)
        rewardKind = program.rewardKind
        switch program.rewardKind {
        case .fixedCents: rewardText = CatalogPrice.dollarsText(program.rewardValue)
        case .percentOff: percent = program.rewardValue
        }
        capText = program.rewardMaxCents.map(CatalogPrice.dollarsText) ?? ""
        expires = program.rewardExpiresDays != nil
        expiresDays = program.rewardExpiresDays ?? expiresDays
    }

    /// The card as a customer will see it, from what is on the form.
    var preview: LoyaltySummaryDTO {
        let target = kind == .stamps ? orders : CatalogPrice.cents(spendText) ?? 0
        var reward = rewardKind == .fixedCents ? "\(dollars(rewardText)) off" : percent == 100 ? "A free order" : "\(percent)% off"
        if rewardKind == .percentOff, CatalogPrice.cents(capText) != nil { reward += " (up to \(dollars(capText)))" }
        return LoyaltySummaryDTO(
            title: title.isEmpty ? "Punch card" : title,
            kind: kind,
            target: target,
            rewardText: reward,
            targetText: kind == .stamps ? "\(orders) orders" : "\(dollars(spendText)) spent",
            minOrderText: dollars(minOrderText)
        )
    }

    private func dollars(_ typed: String) -> String {
        BusinessMoneyFormat.money(CatalogPrice.cents(typed) ?? 0)
    }

    // MARK: - Saving

    func save() async {
        guard canEdit, !isSaving, let body = body() else { return }
        isSaving = true
        error = nil
        defer { isSaving = false }
        do {
            let answer: LoyaltyOverviewDTO = try await StorefrontAPI.send(
                LoyaltyEndpoints.save(businessId: businessId, body: body), api: api
            )
            take(answer)
            saves += 1
            toast = ToastMessage(text: isOn ? "Your punch card is on." : "Saved. Your punch card is off.", kind: .success)
        } catch let failure as StorefrontFailure {
            error = BusinessOrdersViewModel.words(for: failure, or: "Couldn't save your punch card. Try again.")
        } catch {}
    }

    /// Nil when something typed isn't what the card can be; `error` says what.
    private func body() -> LoyaltyProgramBody? {
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name.count <= 80 else { return refuse("Give the card a name of up to 80 letters.") }
        var target = orders
        if kind == .spend {
            guard let cents = CatalogPrice.cents(spendText), (1000...1_000_000).contains(cents) else {
                return refuse("The amount to spend can be $10 to $10,000.")
            }
            target = cents
        }
        guard let least = CatalogPrice.cents(minOrderText), (100...50000).contains(least) else {
            return refuse("The smallest order that counts can be $1 to $500.")
        }
        var reward = percent
        var most: Int?
        if rewardKind == .fixedCents {
            guard let cents = CatalogPrice.cents(rewardText), (100...50000).contains(cents) else {
                return refuse("The reward can be $1 to $500 off.")
            }
            reward = cents
        } else if !capText.trimmingCharacters(in: .whitespaces).isEmpty {
            guard let cents = CatalogPrice.cents(capText), (100...50000).contains(cents) else {
                return refuse("The most a reward takes off can be $1 to $500.")
            }
            most = cents
        }
        return LoyaltyProgramBody(
            isActive: isOn,
            kind: kind,
            title: name,
            target: target,
            minOrderCents: least,
            rewardKind: rewardKind,
            rewardValue: reward,
            rewardMaxCents: most,
            rewardExpiresDays: expires ? expiresDays : nil
        )
    }

    private func refuse(_ words: String) -> LoyaltyProgramBody? {
        error = words
        return nil
    }
}
