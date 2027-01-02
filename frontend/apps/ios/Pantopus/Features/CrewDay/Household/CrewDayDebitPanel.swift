//
//  CrewDayDebitPanel.swift
//  Pantopus
//

import SwiftUI

extension CrewDayVisitView {
    func state(_ visit: CrewDayVisitDTO) -> some View {
        let showsBank = visit.needsBankWords
        // The server's title is still the one from before the approval.
        let isApproved = visit.paymentApproved == true && visit.payBeside("pay") != nil
        return CrewDayStateCard(
            tone: showsBank ? "info" : visit.state.tone,
            title: showsBank ? "Bank payment" : isApproved ? "Your bank gave its approval" : visit.state.title,
            words: showsBank ? visit.bankWords ?? "" : visit.state.body,
            deadline: visit.waitsForBank ? nil : visit.state.deadlineLine
        ) {
            if let standing = visit.day.standing, !standing.label.isEmpty {
                CrewDayQuietLine(icon: .users, text: "\(standing.label). \(standing.text)")
            }
            if let hold = visit.stop?.holdText { CrewDayWords(text: hold, isQuiet: true) }
        }
    }
}

/// The account itself is entered only in Stripe's sheet. A saved choice can still be withdrawn after setup closes.
struct CrewDayDebitPanel: View {
    let model: CrewDayVisitModel
    let visit: CrewDayVisitDTO
    let bank: CrewDayDebitDTO
    @State private var review: Review?
    @State private var visible = false
    /// Stripe's own sheet is open. The account may be chosen in the bank's app, so being away then doesn't end the review.
    @State private var isChoosing = false
    @Environment(\.scenePhase) private var scenePhase

    private struct Review: Identifiable {
        let id = UUID()
        let visit: CrewDayVisitDTO
        let away: Int
        let setup: CrewDayDebitSetup?
    }

    private var offersSetup: Bool {
        // Match the PaymentSheet dependency check. A build without Financial Connections can still read and withdraw.
        #if canImport(StripeFinancialConnections)
        bank.state == "can_choose" && bank.canChange == false && visit.problem?.status != "open"
            && NSClassFromString("StripeFinancialConnections.FinancialConnectionsSDKImplementation") != nil
        #else
        false
        #endif
    }

    private var offersWithdrawal: Bool {
        CrewDayDebitWithdrawal(visit) != nil
    }

    var body: some View {
        CrewDayPanel(title: "Bank account", identifier: "crewDay.bank") {
            if let account = bank.account, !account.isEmpty { CrewDayWords(text: account) }
            if !visit.needsBankWords, let words = visit.bankWords { CrewDayWords(text: words) }
            if model.bankIsOld {
                PrimaryButton(title: "Check again", isLoading: model.busy != nil) { await model.load() }
            } else if mayDecide {
                PrimaryButton(title: offersSetup ? "Pay from a bank account" : "Use my card instead") {
                    await prepare()
                }
                .disabled(!model.isFree)
                .accessibilityIdentifier("crewDay.bank.review")
            }
        }
        .onAppear { visible = true }
        .onDisappear {
            visible = false
            review = nil
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background, !isChoosing { review = nil }
        }
        .onChange(of: model.visit) { _, current in
            if let review, !matches(review.visit) || !matches(current) { close() }
        }
        .onChange(of: model.bankIsOld) { _, stale in if stale { close() } }
        .onChange(of: AuthManager.shared.requestSessionGeneration) { _, _ in review = nil }
        .sheet(item: $review) { choice in
            CrewDaySheet(
                title: choice.setup == nil ? "Use your card instead?" : "Bank account permission",
                isBusy: !model.isFree,
                onClose: close
            ) {
                if let setup = choice.setup {
                    CrewDayWords(text: setup.text)
                        .accessibilityIdentifier("crewDay.bank.permission")
                } else if let withdrawal = CrewDayDebitWithdrawal(choice.visit),
                          let terms = choice.visit.agreement, let words = choice.visit.bank?.text {
                    CrewDayWords(text: words)
                        .accessibilityIdentifier("crewDay.bank.withdrawal")
                    CrewDayLabelled(label: "Card", text: terms.cardText)
                    CrewDayLabelled(label: "Amount", text: CrewDayMoney.text(withdrawal.totalCents))
                }
            } dock: {
                PrimaryButton(title: choice.setup == nil ? "Use my card instead" : "I agree", isLoading: !model.isFree) {
                    await confirm(choice)
                }
                .accessibilityIdentifier("crewDay.bank.confirm")
            }
        }
    }

    private func close() {
        review = nil
    }

    private var isHere: Bool {
        model.identity.isCurrent && visible && !Task.isCancelled
    }

    private var mayDecide: Bool {
        guard isHere, visit.isGuest == false, !model.bankIsOld, !bank.text.isEmpty, visit.id == model.id, model.sheet == nil,
              model.unsure == nil, let terms = visit.agreement,
              !terms.cardText.isEmpty, terms.totalCents > 0, ["booked", "on_the_way", "done"].contains(visit.status)
        else { return false }
        // A withdrawal is still offered when a chosen account has not been submitted and new debits are unavailable.
        return offersWithdrawal || (visit.state.key != "bank_pays" && offersSetup)
    }

    /// Compare both the original page and a fresh private read. A changed choice needs a new review.
    private func matches(_ other: CrewDayVisitDTO?) -> Bool {
        other?.isGuest == false && other?.id == visit.id && other?.day.id == visit.day.id
            && other?.bank == bank && other?.status == visit.status
            && other?.state.key == visit.state.key && other?.agreement == visit.agreement
            && other?.problem == visit.problem && other?.visit == visit.visit
    }

    private func check(_ away: Int) throws {
        guard mayDecide, scenePhase == .active, CrewDayAway.count() == away, matches(model.visit),
              CrewDayUnsure.kept(for: model.id) == nil
        else { throw CrewDayNotStarted.overtaken }
    }

    private func refresh(_ away: Int) async throws -> CrewDayVisitDTO {
        try check(away)
        let answer: CrewDayVisitAnswer = try await APIClient.shared.request(
            CrewDayEndpoints.read(visit: model.id, fresh: true), expectedSessionGeneration: model.identity.session
        )
        try check(away)
        guard matches(answer.booking) else { throw CrewDayNotStarted.overtaken }
        return answer.booking
    }

    private func prepare() async {
        guard model.isFree, mayDecide, review == nil else { return }
        let away = CrewDayAway.count()
        await model.checking {
            model.problem = nil
            do {
                let current = try await refresh(away)
                var setup: CrewDayDebitSetup?
                if offersSetup {
                    let proposal: CrewDayDebitSetup = try await APIClient.shared.request(
                        CrewDayEndpoints.bankSetup(visit: model.id), expectedSessionGeneration: model.identity.session
                    )
                    try check(away)
                    guard proposal.isValid(for: visit) else { throw CrewDayNotStarted.overtaken }
                    setup = proposal
                }
                review = Review(visit: current, away: away, setup: setup)
            } catch {
                await recover(error)
            }
        }
    }

    private func confirm(_ choice: Review) async {
        guard model.isFree, review?.id == choice.id else { return }
        await model.checking {
            defer { review = nil }
            do {
                guard matches(choice.visit) else { throw CrewDayNotStarted.overtaken }
                let current = try await refresh(choice.away)
                guard review?.id == choice.id else { return }
                let endpoint: Endpoint
                if let setup = choice.setup {
                    guard offersSetup else { throw CrewDayNotStarted.overtaken }
                    isChoosing = true
                    defer { isChoosing = false }
                    let outcome = await StripePaymentSheetPresenter().presentAddCard(
                        setupIntentClientSecret: setup.clientSecret,
                        publishableKey: setup.publishableKey,
                        buttonLabel: "",
                        useApplePay: false,
                        bankAccount: true
                    )
                    switch outcome {
                    case .completed: break
                    case .canceled: return
                    case let .failed(message): throw CrewDayNotStarted(words: message)
                    }
                    _ = try await refresh(CrewDayAway.count())
                    endpoint = CrewDayEndpoints.bank(visit: model.id, permission: setup.permission)
                } else {
                    endpoint = try withdrawalEndpoint(choice, current: current)
                }
                guard review?.id == choice.id else { return }
                let answer: CrewDayVisitAnswer = try await APIClient.shared.request(
                    endpoint,
                    expectedSessionGeneration: model.identity.session
                )
                guard isHere, answer.booking.id == model.id else { throw CrewDayNotStarted.overtaken }
                model.took(answer.booking, done: nil)
                model.stepped += 1
            } catch {
                await recover(error)
            }
        }
    }

    private func withdrawalEndpoint(_ choice: Review, current: CrewDayVisitDTO) throws -> Endpoint {
        guard let withdrawal = CrewDayDebitWithdrawal(current), withdrawal == CrewDayDebitWithdrawal(choice.visit) else {
            throw CrewDayNotStarted.overtaken
        }
        return CrewDayEndpoints.bankOff(visit: current.id, withdrawal: withdrawal) {
            try check(choice.away)
            guard review?.id == choice.id, matches(choice.visit) else { throw CrewDayNotStarted.overtaken }
        }
    }

    private func recover(_ error: any Error) async {
        review = nil
        guard !model.denied(error), isHere else { return }
        model.problem = CrewDayErrors.message(error)
        model.bankIsOld = true
        await model.refreshBank()
    }
}

private extension CrewDayDebitSetup {
    func isValid(for visit: CrewDayVisitDTO) -> Bool {
        guard let agreement = visit.agreement else { return false }
        // The bank covers the original work. Extras can have their own holds.
        return !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !shown.isEmpty
            && setupIntentId.hasPrefix("seti_") && clientSecret.hasPrefix(setupIntentId + "_secret_")
            && publishableKey.hasPrefix("pk_") && !publishableKey.contains("REPLACE_ME")
            && totalCents > 0 && totalCents <= agreement.totalCents
            && totalCents == (agreement.holds.first?.amountCents ?? agreement.totalCents)
    }
}
