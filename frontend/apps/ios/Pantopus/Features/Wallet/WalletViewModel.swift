//
//  WalletViewModel.swift
//  Pantopus
//
//  A10.10 / P1-F — backs `WalletView`.
//
//  READ-PATH wiring (P1-F): the production initializer hydrates the balance
//  hero + Recent-activity feed from live data —
//    GET /api/wallet               (available balance)
//    GET /api/wallet/transactions  (activity feed)
//    GET /api/wallet/pending-release (escrow breakdown → pending total)
//  The withdraw / payout surface (payout method card, tax docs, Withdraw CTA)
//  is intentionally left on its P3.2 visual placeholder — `POST
//  /api/wallet/withdraw` and the Stripe Connect payout method land in Phase 3.
//
//  Previews / snapshots / unit tests still seed deterministic
//  `WalletContent` via `init(content:)` / `init(state:)`, which bypass the
//  network; `content.isOnHold` selects populated vs. hold. State machine
//  matches the doc's four-state rule: loading / populated / hold / error.
//

// swiftlint:disable file_length type_body_length

import Foundation
import Observation

@Observable
@MainActor
public final class WalletViewModel {
    public enum State: Equatable, Sendable {
        case loading
        case populated(WalletContent)
        case hold(WalletContent)
        case error(message: String)
    }

    /// Transient status for the Block 3C payout actions (withdraw / connect),
    /// surfaced by the view as a toast. Distinct from `state` (which stays on
    /// the loaded frame while an action runs).
    public enum Action: Equatable, Sendable {
        case idle
        case withdrawing
        case withdrawSucceeded(message: String)
        case withdrawFailed(message: String)
        /// Opening the Stripe-hosted onboarding / dashboard.
        case connecting
        case actionFailed(message: String)
    }

    public private(set) var state: State = .loading
    /// Drives the post-action toast (`wallet.*` result surfaces).
    public private(set) var action: Action = .idle

    private let api: APIClient
    private let connectPresenter: any ConnectWebPresenting
    private let calendar: Calendar
    private let now: @Sendable () -> Date
    /// Cached from the last live fetch — the withdraw amount (full available
    /// balance, in cents) + whether the connected account can receive payouts.
    private var availableCents: Int = 0
    private var payoutsEnabled: Bool = false
    /// The server's `Wallet.frozen` flag from the last read. A frozen wallet
    /// is rejected by `POST /api/wallet/withdraw` (403), so the client must
    /// not offer the action — RN's `canWithdraw` rule.
    private var walletFrozen: Bool = false
    /// The withdrawal in progress (idempotency key, amount), kept until a final outcome; see `withdraw`.
    private var pendingWithdrawal: WalletWithdrawalRecoveryDTO?
    private var recoveryChecked = false
    /// The balance is being read, with the last one on screen.
    private var isReading = false
    private var loadedWalletId: String?
    private var withdrawalRecoveryCount = 0
    static let withdrawalReviewMessage =
        "This withdrawal needs support review. Do not start a new withdrawal for this money."

    /// Inline validation error for the withdraw amount field. Distinct from
    /// `action` so a bad amount keeps the sheet open (RN re-alerts and leaves
    /// the form up) instead of dismissing it with a toast.
    public private(set) var withdrawError: String?
    /// Non-nil for the sample/preview path — `load()` resolves locally and
    /// never touches the network.
    private let sampleContent: WalletContent?
    /// When a caller seeds an explicit state (loading / error chrome),
    /// `load()` is a no-op so the seed sticks.
    private let seeded: Bool

    /// Production initializer — uses the shared API client. Public-safe: it
    /// takes no `APIClient` parameter (the client type + `.shared` are
    /// module-internal). `load()` fetches the read endpoints and maps them
    /// into `WalletContent`.
    public convenience init(
        calendar: Calendar = .current,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.init(api: .shared, calendar: calendar, now: now)
    }

    /// Designated live initializer. `api` + `connectPresenter` are injectable
    /// for tests; internal because `APIClient` is internal.
    init(
        api: APIClient,
        connectPresenter: any ConnectWebPresenting = ConnectWebPresenter(),
        calendar: Calendar = .current,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.api = api
        self.connectPresenter = connectPresenter
        self.calendar = calendar
        self.now = now
        sampleContent = nil
        seeded = false
    }

    /// Sample/preview path — resolve straight from deterministic content.
    public init(content: WalletContent) {
        api = .shared
        connectPresenter = ConnectWebPresenter()
        calendar = .current
        now = { Date() }
        sampleContent = content
        seeded = false
    }

    /// Seed an explicit state — used by previews and tests to exercise the
    /// loading + error chrome without a network layer.
    public init(state: State, content: WalletContent = WalletSampleData.populated) {
        api = .shared
        connectPresenter = ConnectWebPresenter()
        calendar = .current
        now = { Date() }
        sampleContent = content
        self.state = state
        seeded = true
    }

    public func load() async {
        guard !seeded else { return }
        if let sampleContent {
            state = sampleContent.isOnHold ? .hold(sampleContent) : .populated(sampleContent)
            return
        }
        // Back from a screen it opened, the balance stays while it is read again.
        await fetchLive(showLoading: !isLoaded, keepsFrame: true)
    }

    /// A balance is on screen.
    private var isLoaded: Bool {
        switch state {
        case .populated, .hold: true
        case .loading, .error: false
        }
    }

    /// Pull-to-refresh + the error frame's Retry. Keeps a loaded frame on
    /// screen while re-reading (the pull indicator is the progress signal);
    /// only an error frame falls back to the loading shell. Mirrors RN's
    /// `RefreshControl` on the wallet route (`app/wallet.tsx:50`).
    public func refresh() async {
        guard !seeded else { return }
        if let sampleContent {
            state = sampleContent.isOnHold ? .hold(sampleContent) : .populated(sampleContent)
            return
        }
        let showLoading: Bool = if case .error = state { true } else { false }
        await fetchLive(showLoading: showLoading, keepsFrame: true)
    }

    // MARK: - Live fetch

    /// `showLoading == false` keeps the current frame visible while a post-action
    /// refresh runs (e.g. after a withdraw) so the screen doesn't flash the
    /// loading shell. With `keepsFrame`, a read that fails leaves the balance on
    /// screen and says so in a toast; after money moved it doesn't, so an old
    /// balance is never shown as the new one.
    private func fetchLive(showLoading: Bool = true, keepsFrame: Bool = false) async {
        recoveryChecked = false
        isReading = true
        defer { isReading = false }
        if showLoading { state = .loading }
        do {
            let balance: WalletBalanceResponse = try await api.request(WalletEndpoints.balance())
            if let loadedWalletId, loadedWalletId != balance.wallet.id { pendingWithdrawal = nil }
            loadedWalletId = balance.wallet.id
            let history: WalletTransactionsResponse = try await api.request(WalletEndpoints.transactions())
            let recovery: WalletTransactionsResponse = try await api.request(
                WalletEndpoints.transactions(unsettledWithdrawal: true)
            )
            guard let count = recovery.total, count >= 0, recovery.transactions.isEmpty,
                  (count > 0) == (recovery.withdrawalRecovery != nil)
            else {
                state = .error(message: "Couldn't check previous withdrawals. Try again.")
                return
            }
            // Keep an unknown request whose debit may not be visible yet.
            pendingWithdrawal = recovery.withdrawalRecovery ?? pendingWithdrawal
            withdrawalRecoveryCount = max(count, pendingWithdrawal == nil ? 0 : 1)
            // Pending-release is a money figure like the balance: a failed read
            // takes the same error + Try again instead of "Nothing in escrow".
            let pending: WalletPendingReleaseResponse = try await api.request(
                WalletEndpoints.pendingRelease()
            )
            // Connect payout status gates the Withdraw CTA. A 404 (no account
            // yet) or any error degrades to "not enabled" → "Set up payouts".
            let connect: ConnectAccountStatusResponse? = try? await api.request(
                ConnectEndpoints.accountStatus()
            )
            let enabled = connect?.account.payoutsEnabled ?? false
            availableCents = balance.wallet.balance
            payoutsEnabled = enabled
            walletFrozen = balance.wallet.frozen
            recoveryChecked = true
            let content = Self.makeContent(
                balance: balance,
                transactions: history.transactions,
                pending: pending,
                payoutsEnabled: enabled,
                connectAccount: connect?.account,
                calendar: calendar,
                now: now(),
                withdrawalRecovery: pendingWithdrawal,
                withdrawalRecoveryCount: withdrawalRecoveryCount
            )
            state = .populated(content)
        } catch {
            readFailed(error, keepsFrame: keepsFrame)
        }
    }

    private func readFailed(_ error: any Error, keepsFrame: Bool) {
        let message = (error as? APIError)?.errorDescription ?? "Couldn't load your wallet."
        guard keepsFrame, isLoaded else {
            state = .error(message: message)
            return
        }
        // Left before the answer came, or an action has something to say: nothing to add.
        guard !Task.isCancelled, action == .idle else { return }
        action = .actionFailed(message: message)
    }

    // MARK: - Payout actions (Block 3C)

    /// Withdraw to the seller's bank. `amountText` is the raw decimal-pad
    /// string from the sheet — RN validates it against the available balance
    /// and posts *that* amount (`components/payments/WalletTab.tsx:65`).
    /// Passing `nil` keeps the original "whole balance" behaviour for callers
    /// that have no field (and for the projection tests).
    public func withdraw(amountText: String? = nil) async {
        guard sampleContent == nil, !seeded else { return }
        guard action != .withdrawing else { return }
        withdrawError = nil
        guard recoveryChecked else {
            sayUnchecked()
            return
        }
        guard pendingWithdrawal?.canRetry != false else {
            action = .withdrawFailed(message: Self.withdrawalReviewMessage)
            return
        }
        // A withdrawal in progress can be retried even when its held debit leaves less than $1.00 available.
        guard payoutsEnabled, !walletFrozen, availableCents >= 100 || pendingWithdrawal != nil else {
            action = .withdrawFailed(message: Self.withdrawGateMessage(
                payoutsEnabled: payoutsEnabled,
                frozen: walletFrozen
            ))
            return
        }
        let amountCents: Int
        if let pending = pendingWithdrawal, let amountText {
            guard case let .success(cents) = Self.parseWithdrawAmount(amountText, availableCents: pending.amountCents),
                  cents == pending.amountCents
            else {
                withdrawError = "\(Self.centsToCurrency(pending.amountCents)) has not been confirmed. Retry the same amount."
                return
            }
            amountCents = cents
        } else if let amountText {
            switch Self.parseWithdrawAmount(amountText, availableCents: availableCents) {
            case let .success(cents):
                amountCents = cents
            case let .failure(message):
                withdrawError = message
                return
            }
        } else {
            amountCents = pendingWithdrawal?.amountCents ?? availableCents
        }
        // One withdrawal, one idempotency key: a retry after a failed or lost reply resends the same key,
        // so the server settles on the first attempt and can't pay out twice. Replaced after a final
        // outcome (paid out, or refused); an unknown outcome cannot be replaced by another amount.
        let key = pendingWithdrawal?.idempotencyKey ?? UUID().uuidString
        pendingWithdrawal = WalletWithdrawalRecoveryDTO(
            amountCents: amountCents, idempotencyKey: key, createdAt: nil, retryable: true
        )
        action = .withdrawing
        do {
            let response: WalletWithdrawResponse = try await api.request(
                WalletEndpoints.withdraw(
                    body: WalletWithdrawRequest(amount: amountCents, idempotencyKey: key)
                )
            )
            pendingWithdrawal = nil
            action = .withdrawSucceeded(message: response.message ?? "Withdrawal initiated.")
            // Re-read balance + activity (server is the source of truth).
            await fetchLive(showLoading: false)
        } catch {
            let unsettled = Self.leavesWithdrawalUnsettled(error)
            if !unsettled { pendingWithdrawal = nil }
            action = .withdrawFailed(
                message: Self.withdrawalPendingMessage(error)
                    ?? (error as? APIError)?.errorDescription
                    ?? "Couldn't process the withdrawal."
            )
            // The server may have acted (no reply, a timeout, a 5xx, a held debit): re-read the balance and activity.
            await fetchLive(showLoading: false)
        }
    }

    /// Whether an earlier withdrawal is unsettled isn't known: the balance is still being read (the sheet stays up for
    /// another try), or that read failed.
    private func sayUnchecked() {
        if isReading {
            withdrawError = "Still checking your balance. Try again in a moment."
        } else {
            action = .withdrawFailed(message: "Couldn't check previous withdrawals. Refresh your wallet and try again.")
        }
    }

    /// The server's sentence for a withdrawal it's still settling (503 `withdrawal_pending`): the
    /// debit is held and the next request with the same key settles it, so it isn't a failure.
    static func withdrawalPendingMessage(_ error: Error) -> String? {
        guard case let .server(status, body)? = error as? APIError, status == 503,
              let data = body.data(using: .utf8),
              let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              json["code"] as? String == "withdrawal_pending",
              let message = json["error"] as? String, !message.isEmpty
        else { return nil }
        return message
    }

    /// No reply, a timeout, rate limiting or a server error: the first attempt's outcome is unknown,
    /// so a retry keeps its key.
    static func leavesWithdrawalUnsettled(_ error: Error) -> Bool {
        guard let apiError = error as? APIError else { return true }
        switch apiError {
        case .server, .transport, .retriesExhausted, .decoding, .invalidResponse: return true
        case let .clientError(status, _): return status == 408 || status == 429
        default: return false
        }
    }

    /// Money waits in the wallet or a paid task is ahead, and there is no bank account yet.
    var waitsForBankAccount: Bool {
        switch state {
        case let .populated(content), let .hold(content): content.payoutSetup != nil
        case .loading, .error: false
        }
    }

    /// "Add bank account" / "Re-verify" — ensure a connected account exists, then
    /// open the Stripe-hosted Account Link. On return, re-read status so the
    /// gate flips to Withdraw if payouts are now enabled.
    ///
    /// `asksForAll`: Stripe's whole setup, for whoever also sells or sends requests for money. Without it, what somebody earns
    /// with tasks alone: a phone code and a bank account.
    public func setupPayouts(asksForAll: Bool = true) async {
        guard sampleContent == nil, !seeded else { return }
        action = .connecting
        guard asksForAll else {
            do {
                _ = try await PayoutSetupFlow.run(api: api, presenter: connectPresenter)
                action = .idle
                await fetchLive(showLoading: false)
            } catch {
                action = .actionFailed(
                    message: (error as? APIError)?.errorDescription ?? "Stripe can’t be reached right now. Try again in a moment."
                )
            }
            return
        }
        // Ensure the account exists; a 400 "already exists" is fine — proceed.
        _ = try? await api.request(ConnectEndpoints.createAccount(), as: ConnectCreateAccountResponse.self)
        do {
            let link: ConnectOnboardingResponse = try await api.request(ConnectEndpoints.onboarding())
            guard let url = URL(string: link.onboardingUrl) else {
                action = .actionFailed(message: "Couldn't open payout setup. Please try again.")
                return
            }
            await connectPresenter.present(url: url)
            action = .idle
            await fetchLive(showLoading: false)
        } catch {
            action = .actionFailed(
                message: (error as? APIError)?.errorDescription ?? "Couldn't start payout setup."
            )
        }
    }

    /// Open the Stripe Express dashboard for an onboarded seller (manage bank,
    /// view payouts). Nothing to refresh on return.
    public func openDashboard() async {
        guard sampleContent == nil, !seeded else { return }
        do {
            let link: ConnectDashboardResponse = try await api.request(ConnectEndpoints.dashboard())
            guard let url = URL(string: link.dashboardUrl) else { return }
            await connectPresenter.present(url: url)
        } catch {
            action = .actionFailed(
                message: (error as? APIError)?.errorDescription ?? "Couldn't open your payout dashboard."
            )
        }
    }

    /// Clear the action toast once the view has shown it.
    public func clearAction() {
        action = .idle
    }

    /// Drop the inline amount error once the user edits the field.
    public func clearWithdrawError() {
        withdrawError = nil
    }

    // MARK: - Withdraw amount validation (pure — unit-test surface)

    /// Outcome of parsing the withdraw field. Not `Result<Int, String>` —
    /// `String` does not conform to `Error`, so the failure payload needs its
    /// own case, matching `GigDetailViewModel.RemindWorkerOutcome`. The failure
    /// string is the inline copy the field shows verbatim.
    enum WithdrawAmount: Equatable {
        case success(Int)
        case failure(String)
    }

    /// Parse the decimal-pad string into integer cents, mirroring RN's three
    /// guards: a positive number, at or under the available balance, and the
    /// server's $1.00 floor (`backend/services/walletService.js:92`).
    static func parseWithdrawAmount(
        _ raw: String,
        availableCents: Int
    ) -> WithdrawAmount {
        // Read as text into whole cents, by the rule every money screen uses:
        // "1,234.50" is thousands, "12,50" (a comma-decimal keypad) is $12.50,
        // and a third decimal is not an amount. Deleting every comma and
        // reading a float turned "12,50" into $1,250.00.
        guard let cents = BusinessMoneyFormat.cents(fromDollars: raw) else {
            return .failure("Please enter a valid amount to withdraw.")
        }
        guard cents >= 100 else {
            return .failure("The minimum withdrawal is $1.00.")
        }
        guard cents <= availableCents else {
            return .failure("Your available balance is \(centsToCurrency(availableCents)).")
        }
        return .success(cents)
    }

    /// Why the withdraw gate refused, in RN's order: frozen wallets are a
    /// support matter, a missing payout account is self-serve, and an empty
    /// balance is simply nothing to move.
    static func withdrawGateMessage(payoutsEnabled: Bool, frozen: Bool) -> String {
        if frozen {
            return "Your wallet is frozen. Please contact support."
        }
        if !payoutsEnabled {
            return "Add your bank account before withdrawing."
        }
        return "No funds to withdraw."
    }

    // MARK: - Mapping (pure — unit-test surface)

    /// Project the read-path DTOs into a `WalletContent`. `payoutMethod` and
    /// `taxDocs` stay nil — Stripe never hands the platform bank details for
    /// an Express account, and the screen hides those sections rather than
    /// showing fixture bank details / YTD earnings. `payoutAccount` *is*
    /// populated from the real Connect status, which is what makes the
    /// "Open Stripe Dashboard" action reachable. `holdState` is the A10.10
    /// hold frame, shown while something is still owed (`owed_cents`).
    public static func makeContent(
        balance: WalletBalanceResponse,
        transactions: [WalletTransactionDTO],
        pending: WalletPendingReleaseResponse?,
        payoutsEnabled: Bool = true,
        connectAccount: ConnectAccountDTO? = nil,
        calendar: Calendar = .current,
        now: Date = Date(),
        withdrawalRecovery: WalletWithdrawalRecoveryDTO? = nil,
        withdrawalRecoveryCount: Int = 0
    ) -> WalletContent {
        let pendingCents = pending?.totalPendingCents ?? 0
        let pendingCount = (pending?.inReviewCount ?? 0) + (pending?.releasingSoonCount ?? 0)
        let activity = transactions.map { activityItem(from: $0, calendar: calendar, now: now) }
        var content = WalletContent(
            available: centsToPlain(balance.wallet.balance),
            pending: centsToCurrency(pendingCents),
            pendingMeta: pendingMeta(count: pendingCount, cents: pendingCents),
            pendingBreakdown: pendingBreakdown(from: pending),
            monthValue: centsToCurrency(monthIncomeCents(transactions, calendar: calendar, now: now)),
            monthMeta: monthMeta(count: monthIncomeCount(transactions, calendar: calendar, now: now)),
            activity: activity,
            payoutMethod: nil,
            payoutAccount: payoutAccount(from: connectAccount),
            taxDocs: nil,
            holdState: holdState(owedCents: balance.wallet.owedCents ?? 0),
            payoutsEnabled: payoutsEnabled,
            lifetimeEarned: balance.wallet.lifetimeReceived.map(centsToCurrency),
            lifetimeWithdrawn: balance.wallet.lifetimeWithdrawals.map(centsToCurrency),
            frozen: balance.wallet.frozen,
            hasBalance: balance.wallet.balance > 0,
            withdrawalRecovery: withdrawalRecovery,
            withdrawalRecoveryCount: withdrawalRecoveryCount
        )
        content.payoutSetup = balance.payoutSetup
        return content
    }

    /// The hold frame while something is still owed for a payment refunded or
    /// disputed after it reached the wallet: the next earnings pay it first,
    /// and withdrawals wait until it's paid. `nil` when nothing is owed.
    static func holdState(owedCents: Int) -> WalletHoldState? {
        guard owedCents > 0 else { return nil }
        let owed = centsToCurrency(owedCents)
        return WalletHoldState(
            bannerHeadline: "Withdrawals paused",
            bannerBody: "\(owed) is still owed for a payment that was refunded or disputed after it reached "
                + "your wallet. Your next earnings pay it first.",
            heroBannerHeadline: "\(owed) still owed",
            heroBannerBody: "Paid from your next earnings.",
            withdrawFootnote: "Withdrawals open again once what's owed is paid."
        )
    }

    /// Map the live Connect status onto the "Payout account" card. Mirrors
    /// RN `PayoutsTab`: onboarded = `charges_enabled && payouts_enabled`;
    /// an account id without both flags is still verifying. No account at
    /// all → nil, and the bottom bar's "Set up payouts" remains the entry
    /// point. The onboarded frame carries RN's CARD PAYMENTS / PAYOUTS
    /// capability tiles (`PayoutsTab.tsx:177-190`) instead of collapsing the
    /// account to one boolean.
    public static func payoutAccount(from account: ConnectAccountDTO?) -> WalletPayoutAccount? {
        guard let account else { return nil }
        if account.payoutsOnly, account.payoutsEnabled {
            return WalletPayoutAccount(
                headline: "Your bank account is added",
                bodyText: "What you earn with tasks is paid out to it. "
                    + "To sell things or send requests for money, Stripe asks a few more questions.",
                actionLabel: "Manage",
                warn: false,
                moreLabel: "Answer them"
            )
        }
        let onboarded = account.chargesEnabled && account.payoutsEnabled
        if onboarded {
            return WalletPayoutAccount(
                headline: "Stripe account connected",
                bodyText: "Payouts enabled · Card payments enabled",
                actionLabel: "Open Stripe Dashboard",
                warn: false,
                capabilities: [
                    WalletPayoutCapability(
                        key: "cardPayments",
                        label: "Card payments",
                        enabled: account.chargesEnabled
                    ),
                    WalletPayoutCapability(
                        key: "payouts",
                        label: "Payouts",
                        enabled: account.payoutsEnabled
                    )
                ]
            )
        }
        guard let id = account.stripeAccountId, !id.isEmpty else { return nil }
        return WalletPayoutAccount(
            headline: "Stripe is checking your details",
            bodyText: "This usually takes 1–2 business days.",
            actionLabel: "Go on",
            warn: true
        )
    }

    /// Map one `WalletTransaction` row into an activity row.
    public static func activityItem(
        from tx: WalletTransactionDTO,
        calendar: Calendar = .current,
        now: Date = Date()
    ) -> WalletActivityItem {
        let date = parseDate(tx.createdAt)
        let direction = direction(for: tx)
        return WalletActivityItem(
            id: tx.id,
            day: dayLabel(date, calendar: calendar, now: now),
            dateLabel: timeLabel(date, calendar: calendar),
            description: tx.description ?? typeLabel(for: tx.type),
            counterparty: counterpartyLabel(for: tx.type, description: tx.description),
            category: category(for: tx.type),
            direction: direction,
            status: status(for: tx, direction: direction),
            amount: centsToPlain(tx.amount),
            isFee: tx.type == "cancellation_fee"
        )
    }

    // MARK: - Field mappers

    /// Outbound for withdrawals, sent tips/payments, and fees; inbound for
    /// everything else (deposits, gig/tip income, refunds, adjustments).
    /// Prefer the row's own `direction` — it is `NOT NULL` on the table and
    /// constrained to `credit | debit`, so it is right even for types this
    /// client has never seen. The `type` heuristic below defaults to `.in`,
    /// which would render an unrecognised debit (a refund the user owes, a new
    /// fee type) as money coming in.
    static func direction(for transaction: WalletTransactionDTO) -> ActivityDirection {
        switch transaction.direction?.lowercased() {
        case "debit": .out
        case "credit": .in
        default: direction(for: transaction.type)
        }
    }

    static func direction(for type: String) -> ActivityDirection {
        switch type {
        case "withdrawal", "gig_payment", "tip_sent", "transfer_out", "cancellation_fee":
            .out
        default:
            .in
        }
    }

    /// Map the transaction type onto one of the six designed activity tiles.
    /// (The feed has no service-category metadata, so types are bucketed:
    /// bank movements → `.bank`, fees/refunds → `.fee`, earnings → `.handyman`.)
    static func category(for type: String) -> WalletActivityCategory {
        switch type {
        case "withdrawal", "deposit", "transfer_in", "transfer_out":
            .bank
        case "cancellation_fee", "refund", "adjustment":
            .fee
        default:
            .handyman
        }
    }

    static func status(for tx: WalletTransactionDTO, direction: ActivityDirection) -> ActivityStatus {
        if tx.type == "withdrawal" {
            if tx.status == "reversed" { return .reversed }
            let unsettledStatus = tx.status == "completed" || tx.status == "pending"
            if unsettledStatus, tx.stripeTransferId?.isEmpty != false { return .pending(clearsLabel: nil) }
        }
        return switch tx.status {
        case "pending":
            .pending(clearsLabel: "soon")
        default:
            direction == .out ? .complete : .available
        }
    }

    /// An invoice payment is booked as `gig_income` with an "Invoice …" description.
    private static func isInvoiceIncome(_ type: String, _ description: String?) -> Bool {
        type == "gig_income" && description?.hasPrefix("Invoice") == true
    }

    static func counterpartyLabel(for type: String, description: String? = nil) -> String {
        switch type {
        case "withdrawal", "deposit", "transfer_in", "transfer_out": "Bank"
        case "gig_income", "gig_payment": isInvoiceIncome(type, description) ? "Invoice" : "Gig"
        case "tip_income", "tip_sent": "Tip"
        case "refund": "Refund"
        case "cancellation_fee": "Pantopus"
        default: "Adjustment"
        }
    }

    static func typeLabel(for type: String) -> String {
        switch type {
        case "withdrawal": "Withdrawal"
        case "deposit": "Deposit"
        case "gig_income", "gig_payment": "Gig payment"
        case "tip_income": "Tip received"
        case "tip_sent": "Tip sent"
        case "refund": "Refund"
        case "cancellation_fee": "Cancellation fee"
        default: "Adjustment"
        }
    }

    // MARK: - Aggregates

    private static func monthIncomeCents(
        _ transactions: [WalletTransactionDTO],
        calendar: Calendar,
        now: Date
    ) -> Int {
        monthIncomeRows(transactions, calendar: calendar, now: now).reduce(0) { $0 + $1.amount }
    }

    private static func monthIncomeCount(
        _ transactions: [WalletTransactionDTO],
        calendar: Calendar,
        now: Date
    ) -> Int {
        monthIncomeRows(transactions, calendar: calendar, now: now).count
    }

    /// Inbound rows whose `created_at` falls in the same calendar month as
    /// `now` — drives the "this month" summary.
    private static func monthIncomeRows(
        _ transactions: [WalletTransactionDTO],
        calendar: Calendar,
        now: Date
    ) -> [WalletTransactionDTO] {
        transactions.filter { tx in
            guard direction(for: tx) == .in, let date = parseDate(tx.createdAt) else { return false }
            return calendar.isDate(date, equalTo: now, toGranularity: .month)
        }
    }

    /// Split the escrow total into RN's two named lines
    /// (`WalletTab.tsx:161-173`), plus a third for income in dispute. Gated
    /// on `total_pending_cents > 0` or an open dispute — RN's condition, so
    /// an empty escrow hides the section instead of rendering `$0.00` rows.
    /// The server's own cents are formatted; nothing is re-derived
    /// client-side.
    static func pendingBreakdown(from pending: WalletPendingReleaseResponse?) -> WalletPendingBreakdown? {
        let disputeCount = pending?.inDisputeCount ?? 0
        guard let pending, pending.totalPendingCents > 0 || disputeCount > 0 else { return nil }
        return WalletPendingBreakdown(
            inReview: centsToCurrency(pending.inReviewCents),
            releasingSoon: centsToCurrency(pending.releasingSoonCents),
            inReviewCount: pending.inReviewCount,
            releasingSoonCount: pending.releasingSoonCount,
            inDispute: disputeCount > 0 ? centsToCurrency(pending.inDisputeCents ?? 0) : nil,
            inDisputeCount: disputeCount
        )
    }

    private static func pendingMeta(count: Int, cents: Int) -> String {
        guard cents > 0 else { return "Nothing in escrow" }
        let noun = count == 1 ? "payment" : "payments"
        return "\(count) \(noun) · clearing"
    }

    private static func monthMeta(count: Int) -> String {
        let noun = count == 1 ? "credit" : "credits"
        return "\(count) \(noun) this month"
    }

    // MARK: - Formatting

    private static let centsFormatter: NumberFormatter = {
        let formatter = NumberFormatter()
        formatter.numberStyle = .decimal
        formatter.minimumFractionDigits = 2
        formatter.maximumFractionDigits = 2
        formatter.locale = Locale(identifier: "en_US")
        return formatter
    }()

    /// Integer cents → grouped 2-dp string with no symbol, e.g. `"1,284.50"`.
    static func centsToPlain(_ cents: Int) -> String {
        let dollars = Double(cents) / 100.0
        return centsFormatter.string(from: NSNumber(value: dollars)) ?? String(format: "%.2f", dollars)
    }

    /// Integer cents → `"$1,284.50"`.
    static func centsToCurrency(_ cents: Int) -> String {
        "$\(centsToPlain(cents))"
    }

    private static let iso8601Fraction: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    private static let iso8601Plain: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter
    }()

    static func parseDate(_ raw: String?) -> Date? {
        guard let raw, !raw.isEmpty else { return nil }
        return iso8601Fraction.date(from: raw) ?? iso8601Plain.date(from: raw)
    }

    /// Day-group header: "Today" / "Yesterday" / "Nov 28".
    static func dayLabel(_ date: Date?, calendar: Calendar, now: Date) -> String {
        guard let date else { return "—" }
        let startToday = calendar.startOfDay(for: now)
        let startDate = calendar.startOfDay(for: date)
        let delta = calendar.dateComponents([.day], from: startDate, to: startToday).day ?? 0
        if delta == 0 { return "Today" }
        if delta == 1 { return "Yesterday" }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = calendar
        formatter.dateFormat = "MMM d"
        return formatter.string(from: date)
    }

    /// Time-of-day sub-label: "2:14 pm".
    static func timeLabel(_ date: Date?, calendar: Calendar = .current) -> String {
        guard let date else { return "" }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = calendar
        formatter.timeZone = calendar.timeZone
        formatter.dateFormat = "h:mm a"
        formatter.amSymbol = "am"
        formatter.pmSymbol = "pm"
        return formatter.string(from: date)
    }
}
