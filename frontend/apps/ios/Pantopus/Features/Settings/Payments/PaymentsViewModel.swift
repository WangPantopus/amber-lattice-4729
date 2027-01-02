//
//  PaymentsViewModel.swift
//  Pantopus
//
//  Projects the A14.6 Payments screen into render state. Phase 3 (3A)
//  wires the Payment-methods card to the real backend (`/api/payments`):
//  list saved methods, add a card via Stripe PaymentSheet, set-default
//  and remove (optimistic). The balance hero / Payouts (Stripe Connect) /
//  Activity sections render an honest "not set up yet" scaffold in the
//  live frame — they're wired in 3C. The fixture seam (`init(seed:)`)
//  drives previews + snapshot tests against the full design.
//

// swiftlint:disable file_length type_body_length

import Foundation
import Observation

/// Which sample frame to load. Selecting a seed puts the view-model in
/// fixture mode — `load()` projects the static fixture and the network /
/// PaymentSheet collaborators are never touched. Live mode (the default
/// `init()`) fetches from the backend.
public enum PaymentsSeed: Sendable, Hashable {
    case populated
    case empty
}

@Observable
@MainActor
public final class PaymentsViewModel {
    public private(set) var state: PaymentsState = .loading
    /// Transient, user-facing error from a row action (set-default /
    /// remove / add-card). The view surfaces it as an alert.
    public private(set) var actionError: String?
    /// Card queued for removal — drives the destructive confirmation. The
    /// DELETE only fires once the user confirms, so the action menu's
    /// "Remove Card" item sets this instead of calling `removeMethod(_:)`.
    public private(set) var pendingRemoval: PaymentMethod?
    public private(set) var isAddingMethod = false
    public private(set) var isChangingMethod = false
    public var addMethodLabel: String {
        if isAddingMethod { return "Adding card…" }
        return pendingSetupIntentId == nil ? "Add payment method" : "Retry saving card"
    }

    /// Persisted before presentation; never stores a client secret.
    private var pendingSetupIntentId: String?
    private var pendingAccountScope: String?
    private var needsPreparation = true
    private var methodsGeneration = 0
    private let pendingSaveStore: (any PendingCardSaveStoring)?
    private let userIdProvider: () -> String?

    private let api: APIClient
    private let sheetPresenter: any PaymentSheetPresenting
    /// Non-`nil` → fixture mode (previews / snapshots / projection tests).
    private let seed: PaymentsSeed?

    /// Live (production) — real backend + Stripe PaymentSheet.
    public convenience init() {
        self.init(
            api: .shared,
            sheetPresenter: StripePaymentSheetPresenter(),
            pendingSaveStore: PendingCardSaveStore()
        ) {
            if case let .signedIn(user) = AuthManager.shared.state { return user.id }
            return nil
        }
    }

    /// Live with injected collaborators — used by the live-path unit tests.
    init(
        api: APIClient,
        sheetPresenter: any PaymentSheetPresenting,
        pendingSaveStore: (any PendingCardSaveStoring)? = nil,
        userIdProvider: @escaping () -> String? = { nil }
    ) {
        self.api = api
        self.sheetPresenter = sheetPresenter
        self.pendingSaveStore = pendingSaveStore
        self.userIdProvider = userIdProvider
        seed = nil
        restorePendingSave()
    }

    /// Fixture-driven — previews, snapshot tests, projection tests.
    public init(seed: PaymentsSeed) {
        api = .shared
        sheetPresenter = StripePaymentSheetPresenter()
        pendingSaveStore = nil
        userIdProvider = { nil }
        self.seed = seed
    }

    // MARK: - Load

    public func load() async {
        await load(showLoading: true)
    }

    /// `showLoading == false` keeps the current frame on screen while re-reading,
    /// so a pull-to-refresh does not tear the list down under the user's finger.
    /// Mirrors `WalletViewModel.fetchLive(showLoading:)`.
    private func load(showLoading: Bool) async {
        guard !isAddingMethod, !isChangingMethod else { return }
        restorePendingSave()
        if let seed {
            state = .loaded(Self.fixture(for: seed))
            return
        }
        if showLoading { state = .loading }
        let generation = methodsGeneration
        let scope = currentSaveScope
        do {
            let methods = try await fetchMethods()
            // History + lifetime totals are supplementary — a failure there
            // shouldn't sink the whole screen, so each degrades on its own
            // (the "couldn't load" activity row / an em-dash tile) while the
            // methods card still renders.
            let content = await Self.liveFrame(
                methods: methods,
                activity: fetchActivity(),
                earnings: fetchEarnings(),
                connectAccount: fetchConnectAccount()
            )
            guard generation == methodsGeneration, accountStillMatches(scope) else { return }
            state = .loaded(content)
        } catch {
            guard generation == methodsGeneration, accountStillMatches(scope) else { return }
            state = .error(message: Self.message(for: error))
        }
    }

    /// Pull-to-refresh + the error frame's Retry. Keeps a loaded frame on screen
    /// while re-reading (the pull indicator is the progress signal); only an
    /// error frame falls back to the loading shell, exactly as Wallet does on
    /// both platforms.
    public func refresh() async {
        let showLoading: Bool = if case .error = state { true } else { false }
        await load(showLoading: showLoading)
    }

    // MARK: - Add a card (Stripe PaymentSheet, SetupIntent)

    public func tapAddMethod() async {
        guard seed == nil, !isAddingMethod, !isChangingMethod else { return }
        restorePendingSave()
        let scope = currentSaveScope
        guard pendingSaveStore == nil || scope != nil else {
            actionError = "Sign in again before adding a payment method."
            return
        }
        isAddingMethod = true
        methodsGeneration += 1
        actionError = nil
        defer { isAddingMethod = false }
        if pendingSetupIntentId != nil, !needsPreparation {
            await reconcileAddedCard(scope: scope)
            return
        }
        do {
            let requestedId = pendingSetupIntentId
            let params: AddCardSheetParams = try await api.request(PaymentsEndpoints.addCardSheet(setupIntentId: requestedId))
            guard accountStillMatches(scope) else { return }
            guard !params.setupIntentId.isEmpty, requestedId == nil || requestedId == params.setupIntentId else {
                actionError = "Couldn't resume this card setup. Please try again."
                return
            }
            pendingSetupIntentId = params.setupIntentId
            if let scope { try pendingSaveStore?.save(params.setupIntentId, scope: scope) }
            try await resumePreparedCard(params, scope: scope)
        } catch {
            guard accountStillMatches(scope) else { return }
            handleSaveFailure(error, scope: scope)
        }
    }

    private func resumePreparedCard(_ params: AddCardSheetParams, scope: String?) async throws {
        switch params.setupStatus {
        case "succeeded":
            needsPreparation = false
            await reconcileAddedCard(scope: scope)
            return
        case "processing":
            actionError = "Your card setup is still processing. Please retry shortly."
            return
        case "canceled":
            try clearPendingSave(scope: scope)
            actionError = "This card setup is no longer available. You can add a payment method again."
            return
        case "requires_payment_method", "requires_confirmation", "requires_action": break
        default:
            actionError = "Couldn't confirm the card setup status. Please retry."
            return
        }
        let outcome = await sheetPresenter.presentAddCard(
            setupIntentClientSecret: params.setupIntent,
            customer: params.customer,
            ephemeralKey: params.ephemeralKey,
            publishableKey: params.publishableKey
        )
        guard accountStillMatches(scope) else { return }
        switch outcome {
        case .completed:
            needsPreparation = false
            await reconcileAddedCard(scope: scope)
        case .canceled:
            break
        case let .failed(message):
            actionError = message
        }
    }

    private func reconcileAddedCard(scope: String?) async {
        guard let pendingSetupIntentId else { return }
        do {
            let receipt: ConfirmAddCardResponse = try await api.request(
                PaymentsEndpoints.confirmAddCard(setupIntentId: pendingSetupIntentId)
            )
            guard accountStillMatches(scope) else { return }
            guard receipt.confirmed, !receipt.paymentMethod.id.isEmpty else {
                actionError = "Your card hasn't been saved yet. Tap Retry saving card."
                return
            }
            let method = Self.uiMethod(from: receipt.paymentMethod)
            let current = if case let .loaded(loaded) = state { loaded } else { Self.liveFrame(methods: []) }
            state = .loaded(current.savingMethod(method))
            try clearPendingSave(scope: scope)
            // Keep the receipt on read failure; a successful fresh list wins
            // if another device removed the card or changed its default.
            do {
                let methods = try await fetchMethods()
                guard accountStillMatches(scope) else { return }
                if case let .loaded(loaded) = state {
                    state = .loaded(loaded.replacingMethods(methods))
                }
            } catch {
                guard accountStillMatches(scope) else { return }
                actionError = "Your card was saved. Couldn't refresh the other payment methods; pull down to retry."
            }
        } catch {
            guard accountStillMatches(scope) else { return }
            handleSaveFailure(error, scope: scope)
        }
    }

    private var currentSaveScope: String? {
        userIdProvider().map { "\(api.apiBaseURL.absoluteString)|\($0)" }
    }

    private func restorePendingSave() {
        let scope = currentSaveScope
        if pendingAccountScope != scope {
            pendingSetupIntentId = nil
            pendingAccountScope = scope
            needsPreparation = true
        }
        if pendingSetupIntentId == nil, let scope, let stored = pendingSaveStore?.load(scope: scope) {
            pendingSetupIntentId = stored
            needsPreparation = true
        }
    }

    private func accountStillMatches(_ scope: String?) -> Bool {
        guard scope == currentSaveScope else {
            restorePendingSave()
            state = .loading
            actionError = nil
            return false
        }
        return true
    }

    private func clearPendingSave(scope: String?) throws {
        if let scope { try pendingSaveStore?.clear(scope: scope) }
        pendingSetupIntentId = nil
        needsPreparation = true
    }

    private func handleSaveFailure(_ error: any Error, scope: String?) {
        if case APIError.notFound = error {
            do {
                try clearPendingSave(scope: scope)
                actionError = "This card setup is no longer available. You can add a payment method again."
            } catch {
                actionError = "Couldn't clear the unavailable card setup. Please retry."
            }
        } else {
            if case APIError.clientError(status: 409, message: _) = error { needsPreparation = true }
            actionError = pendingSetupIntentId == nil
                ? Self.message(for: error)
                : "Saving your card hasn't been confirmed. Tap Retry saving card."
        }
    }

    // MARK: - Set default / remove (optimistic, then reconcile)

    public func setDefault(_ id: String) async {
        guard seed == nil, !isAddingMethod, !isChangingMethod, case let .loaded(loaded) = state else { return }
        isChangingMethod = true
        methodsGeneration += 1
        let generation = methodsGeneration
        let scope = currentSaveScope
        defer { isChangingMethod = false }
        let previous = loaded
        state = .loaded(loaded.markingDefault(id))
        do {
            try await api.request(PaymentsEndpoints.setDefaultMethod(id: id))
            guard generation == methodsGeneration, accountStillMatches(scope) else { return }
            await reloadMethods(generation: generation, scope: scope)
        } catch {
            guard generation == methodsGeneration, accountStillMatches(scope) else { return }
            state = .loaded(previous)
            actionError = "Couldn't update your default payment method. Please try again."
        }
    }

    /// Queue `method` for the destructive confirmation. Nothing is sent to
    /// the backend until `removeMethod(_:)` runs from its confirm action.
    public func requestRemoval(_ method: PaymentMethod) {
        pendingRemoval = method
    }

    public func cancelRemoval() {
        pendingRemoval = nil
    }

    /// Confirm action of the removal confirmation — the only caller that
    /// issues `DELETE /api/payments/methods/{id}`.
    public func removeMethod(_ id: String) async {
        pendingRemoval = nil
        guard seed == nil, !isAddingMethod, !isChangingMethod, case let .loaded(loaded) = state else { return }
        isChangingMethod = true
        methodsGeneration += 1
        let generation = methodsGeneration
        let scope = currentSaveScope
        defer { isChangingMethod = false }
        let previous = loaded
        state = .loaded(loaded.removingMethod(id))
        do {
            try await api.request(PaymentsEndpoints.removeMethod(id: id))
            guard generation == methodsGeneration, accountStillMatches(scope) else { return }
            await reloadMethods(generation: generation, scope: scope)
        } catch {
            guard generation == methodsGeneration, accountStillMatches(scope) else { return }
            state = .loaded(previous)
            actionError = "Couldn't remove that payment method. Please try again."
        }
    }

    public func clearActionError() {
        actionError = nil
    }

    /// Non-wallet rows can still be observed here; payout rows route through
    /// `PaymentsView` into the Wallet surface where Connect is live.
    public func tapRow(_: String) async {}
    public func tapCloseAccount() async {}

    // MARK: - Backend

    private func fetchMethods() async throws -> [PaymentMethod] {
        let response: PaymentMethodsResponse = try await api.request(PaymentsEndpoints.methods())
        return response.paymentMethods.map(Self.uiMethod(from:))
    }

    /// `GET /api/payments/history` → the Activity card. A transport failure
    /// keeps the screen usable and says so rather than claiming the user has
    /// no transactions.
    private func fetchActivity() async -> PaymentsActivity {
        do {
            let response: PaymentHistoryResponse = try await api.request(PaymentHistoryEndpoints.history())
            return Self.activity(from: response.transactions)
        } catch {
            return .empty(
                title: "Couldn't load transactions",
                body: "Pull down to refresh and try again."
            )
        }
    }

    /// `GET /api/payments/earnings` + `GET /api/payments/spending` → the
    /// "Earnings & Spending" card. Mirrors RN `PayoutsTab`'s
    /// `Promise.allSettled`: each figure degrades to RN's em-dash on its own,
    /// and when *neither* could be read the card is hidden rather than
    /// claiming the user earned and spent nothing.
    private func fetchEarnings() async -> PaymentsEarnings? {
        let earned: PaymentsEarningsResponse? = try? await api.request(EarningsEndpoints.earnings())
        let spent: SpendingSummaryResponse? = try? await api.request(EarningsEndpoints.spending())
        return Self.earnings(earned: earned?.earnings, spent: spent?.spending)
    }

    /// `GET /api/payments/connect/account` — drives the Payouts card. A 404
    /// (the seller has never connected) or any transport error degrades to
    /// `nil`, which renders the honest not-connected scaffold.
    private func fetchConnectAccount() async -> ConnectAccountStatusResponse? {
        try? await api.request(ConnectEndpoints.accountStatus())
    }

    /// Pure projection — the unit-test surface for the card.
    static func earnings(earned: EarningsSummary?, spent: SpendingSummary?) -> PaymentsEarnings? {
        guard earned != nil || spent != nil else { return nil }
        return PaymentsEarnings(
            totalEarned: earned.map { centsToCurrency($0.totalEarned) } ?? "—",
            totalSpent: spent.map { centsToCurrency($0.totalSpent) } ?? "—",
            caption: "Total earned includes funds still in review or on hold. "
                + "Your wallet balance shows what's withdrawable now."
        )
    }

    private func reloadMethods(generation: Int, scope: String?) async {
        do {
            let methods = try await fetchMethods()
            guard generation == methodsGeneration, accountStillMatches(scope) else { return }
            if case let .loaded(current) = state {
                state = .loaded(current.replacingMethods(methods))
            } else {
                state = .loaded(Self.liveFrame(methods: methods))
            }
        } catch {
            guard generation == methodsGeneration, accountStillMatches(scope) else { return }
            // Keep the optimistic state; surface a soft error.
            actionError = Self.message(for: error)
        }
    }

    private static func message(for error: any Error) -> String {
        (error as? APIError)?.errorDescription ?? "Couldn't load your payment methods. Please try again."
    }

    // MARK: - Projection

    private static func fixture(for seed: PaymentsSeed) -> PaymentsLoaded {
        switch seed {
        case .populated: PaymentsSampleData.populated
        case .empty: PaymentsSampleData.empty
        }
    }

    /// Live frame: real saved methods + a payout entry point + the real
    /// transaction history. The balance hero stays nil because Wallet owns
    /// the earnings-in surface.
    static func liveFrame(
        methods: [PaymentMethod],
        activity: PaymentsActivity = .empty(
            title: "No transactions yet",
            body: "Hires and sales will appear here."
        ),
        earnings: PaymentsEarnings? = nil,
        connectAccount: ConnectAccountStatusResponse? = nil
    ) -> PaymentsLoaded {
        PaymentsLoaded(
            balance: nil,
            methods: methods,
            payouts: payouts(from: connectAccount?.account, setup: connectAccount?.payoutSetup),
            activity: activity,
            canCloseAccount: false,
            footerCaption: "Payments are processed securely by Stripe.",
            earnings: earnings
        )
    }

    // MARK: - Transaction history projection

    /// Project `GET /api/payments/history` rows onto the Activity card. An
    /// empty feed keeps the genuine empty state.
    static func activity(from entries: [PaymentHistoryEntryDTO]) -> PaymentsActivity {
        guard !entries.isEmpty else {
            return .empty(title: "No transactions yet", body: "Hires and sales will appear here.")
        }
        return .transactions(entries.map(transaction(from:)))
    }

    /// One history row → one Activity row. Mirrors RN `HistoryTab`: payouts
    /// and debits read as money out, credits as money in, tips get the star.
    static func transaction(from entry: PaymentHistoryEntryDTO) -> PaymentsTransaction {
        let isPayout = entry.entryType == "payout"
        let isTip = entry.paymentType == "tip"
        let isOutgoing = isPayout
            || entry.direction?.lowercased() == "debit"
            || (entry.direction == nil && entry.isSender == true)
        let charged = isPayout || !neverCharged.contains(entry.status ?? "")
        let kind: PaymentsTransaction.Kind = if !charged {
            .notCharged
        } else if isTip {
            .tip
        } else if isPayout {
            .payout
        } else if isOutgoing {
            .sent
        } else {
            .received
        }
        return PaymentsTransaction(
            id: entry.id,
            kind: kind,
            title: title(for: entry, isPayout: isPayout),
            meta: meta(for: entry, isPayout: isPayout, isOutgoing: isOutgoing),
            amount: "\(charged ? (isOutgoing ? "-" : "+") : "")\(centsToCurrency(entry.amountCents))",
            isOutgoing: isOutgoing,
            refundNote: entry.refundNote
        )
    }

    private static func title(for entry: PaymentHistoryEntryDTO, isPayout: Bool) -> String {
        if isPayout {
            if let last4 = entry.destinationLast4, !last4.isEmpty {
                return "Payout to bank ••••\(last4)"
            }
            return entry.description ?? "Payout"
        }
        if let gigTitle = entry.gig?.title, !gigTitle.isEmpty { return gigTitle }
        if let description = entry.description, !description.isEmpty { return description }
        if let type = entry.paymentType, !type.isEmpty { return humanised(type) }
        return "Payment"
    }

    private static func meta(
        for entry: PaymentHistoryEntryDTO,
        isPayout: Bool,
        isOutgoing: Bool
    ) -> String {
        var parts: [String] = []
        if let date = shortDate(entry.createdAt) { parts.append(date) }
        if entry.refundNote != nil {
            parts.append(RefundNote.cameBack)
        } else if let words = (isPayout ? payoutWords : paymentWords)[entry.status ?? ""] {
            parts.append(words)
        }
        if !isPayout {
            let counterparty = isOutgoing ? entry.payee?.displayName : entry.payer?.displayName
            if let counterparty {
                parts.append(isOutgoing ? "to \(counterparty)" : "from \(counterparty)")
            }
        }
        return parts.joined(separator: " · ")
    }

    /// A payment that never took money: canceled, refused or not finished (the website's `NEVER_CHARGED`).
    private static let neverCharged: Set<String> = [
        "none", "setup_pending", "ready_to_authorize", "authorize_pending", "authorized", "authorization_failed",
        "capture_pending", "canceled", "failed"
    ]

    /// What became of a payment and of a payout, for the person whose money it is (the website's words).
    private static let paymentWords: [String: String] = [
        "setup_pending": "Not charged", "ready_to_authorize": "Not charged", "authorize_pending": "Not charged yet",
        "authorized": "On hold, not charged yet", "authorization_failed": "Not charged", "capture_pending": "Not charged yet",
        "canceled": "Not charged", "failed": "Not charged", "captured_hold": "Paid", "transfer_scheduled": "Paid",
        "transfer_pending": "Paid", "transferred": "Paid", "succeeded": "Paid", "refund_pending": "Refund on the way",
        "refunded_partial": "Partly refunded", "refunded_full": "Refunded", "disputed": "In dispute"
    ]
    private static let payoutWords: [String: String] = [
        "paid": "Paid out", "pending": "On the way", "in_transit": "On the way", "failed": "Didn't go through",
        "canceled": "Canceled"
    ]

    /// `gig_payment` → `Gig payment`.
    private static func humanised(_ raw: String) -> String {
        let spaced = raw.replacingOccurrences(of: "_", with: " ")
        return spaced.prefix(1).uppercased() + spaced.dropFirst()
    }

    private static let centsFormatter: NumberFormatter = {
        let formatter = NumberFormatter()
        formatter.numberStyle = .decimal
        formatter.usesGroupingSeparator = true
        formatter.minimumFractionDigits = 2
        formatter.maximumFractionDigits = 2
        formatter.locale = Locale(identifier: "en_US")
        return formatter
    }()

    /// Integer cents → `"$1,284.50"`. Formatting only — the server's amount
    /// is never re-derived or rounded.
    static func centsToCurrency(_ cents: Int) -> String {
        let dollars = Double(abs(cents)) / 100.0
        let plain = centsFormatter.string(from: NSNumber(value: dollars)) ?? String(format: "%.2f", dollars)
        return "$\(plain)"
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

    private static let shortDateFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "MMM d"
        return formatter
    }()

    static func shortDate(_ raw: String?) -> String? {
        guard let raw, !raw.isEmpty else { return nil }
        guard let date = iso8601Fraction.date(from: raw) ?? iso8601Plain.date(from: raw) else { return nil }
        return shortDateFormatter.string(from: date)
    }

    /// Project the live Connect status onto the Payouts card. Mirrors RN
    /// `PayoutsTab` (`PayoutsTab.tsx:129-248`) three-way split — onboarded
    /// (`charges_enabled && payouts_enabled`) / account created but still
    /// verifying / never connected — instead of always rendering the
    /// not-connected scaffold. Stripe hands the platform no bank details for
    /// an Express account, so the connected frame points at the seller's own
    /// Stripe dashboard (reachable through the Wallet payout surface) rather
    /// than inventing a bank name.
    static func payouts(from account: ConnectAccountDTO?, setup: PayoutSetupDTO? = nil) -> PaymentsPayouts {
        guard let account, let id = account.stripeAccountId, !id.isEmpty else {
            return notConnectedPayouts
        }
        guard account.chargesEnabled, account.payoutsEnabled else {
            return unfinishedPayouts(isWithStripe: account.detailsSubmitted, setup: setup)
        }
        let connectedOn = connectedDate(account.createdAt).map { "Connected \($0)" }
        return PaymentsPayouts(
            stripe: PaymentsPayoutRow(
                id: "payouts.stripe",
                leadingBrand: .stripe,
                label: "Stripe Connect",
                subtext: connectedOn ?? "Card payments and payouts enabled",
                trailing: .chipChevron(label: "Connected", tone: .success)
            ),
            payoutMethod: PaymentsPayoutRow(
                id: "payouts.method",
                leadingBrand: .bank,
                label: "Payout method",
                subtext: "Managed in your Stripe dashboard",
                trailing: .chevron
            ),
            payoutSchedule: nil,
            taxInfo: PaymentsPayoutRow(
                id: "payouts.tax",
                label: "Tax info",
                subtext: "Collected by Stripe during setup",
                trailing: .chevron
            ),
            helper: "Stripe handles payouts. Funds usually reach your bank in 2–3 business days."
        )
    }

    /// Begun, and nobody can be paid yet. The server says how it stands (`setup`, the words of the wallet); without its words only
    /// whether Stripe has their details is known.
    private static func unfinishedPayouts(isWithStripe: Bool, setup: PayoutSetupDTO?) -> PaymentsPayouts {
        let title = setup?.title ?? (isWithStripe ? "Stripe is checking your details" : "Your bank account isn’t added yet")
        let button = setup == nil ? "Go on" : (setup?.action == "setup" ? setup?.button : nil)
        return PaymentsPayouts(
            stripe: PaymentsPayoutRow(
                id: "payouts.stripe",
                leadingBrand: .stripe,
                label: "Stripe Connect",
                subtext: title.hasSuffix(".") ? String(title.dropLast()) : title,
                trailing: button.map { .ctaChip(label: $0, tone: .primary) } ?? .chevron
            ),
            payoutMethod: PaymentsPayoutRow(
                id: "payouts.method",
                label: "Payout method",
                subtext: "Available once you can be paid",
                trailing: .gatedDash
            ),
            payoutSchedule: nil,
            taxInfo: PaymentsPayoutRow(
                id: "payouts.tax",
                label: "Tax info",
                subtext: "W-9 collected during setup",
                trailing: .gatedDash
            ),
            helper: setup?.line ?? (isWithStripe ? "This usually takes 1–2 business days."
                : "You began, but Stripe doesn’t have everything it needs to pay you.")
        )
    }

    private static let connectedDateFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "MMM d, yyyy"
        return formatter
    }()

    /// `StripeAccount.created_at` → "Mar 12, 2024". `nil` keeps the row on the
    /// capability line rather than showing a fabricated date.
    static func connectedDate(_ raw: String?) -> String? {
        guard let raw, !raw.isEmpty else { return nil }
        guard let date = iso8601Fraction.date(from: raw) ?? iso8601Plain.date(from: raw) else { return nil }
        return connectedDateFormatter.string(from: date)
    }

    private static let notConnectedPayouts = PaymentsPayouts(
        stripe: PaymentsPayoutRow(
            id: "payouts.stripe",
            leadingBrand: .stripe,
            label: "Stripe Connect",
            subtext: "Receive payments from others",
            trailing: .ctaChip(label: "Connect", tone: .primary)
        ),
        payoutMethod: PaymentsPayoutRow(
            id: "payouts.method",
            label: "Payout method",
            subtext: "Add after connecting Stripe",
            trailing: .gatedDash
        ),
        payoutSchedule: nil,
        taxInfo: PaymentsPayoutRow(
            id: "payouts.tax",
            label: "Tax info",
            subtext: "W-9 collected during setup",
            trailing: .gatedDash
        ),
        // Launch cuts #4 / #3: posting open tasks and selling are hidden.
        helper: LaunchFeatures.openGigs && LaunchFeatures.marketplace
            ? "Required before you can post paid tasks or sell on Marketplace."
            : "Required before you can get paid on Pantopus."
    )

    static func uiMethod(from dto: PaymentMethodDTO) -> PaymentMethod {
        let isBank = dto.paymentMethodType == "us_bank_account"
            || (dto.cardBrand == nil && dto.bankLast4 != nil)
        let last4 = isBank ? (dto.bankLast4 ?? "••••") : (dto.cardLast4 ?? "••••")
        let name = isBank ? (dto.bankName ?? "Bank account") : cardName(dto.cardBrand)
        let label = "\(name) •• \(last4)"

        let subtext: String? = if isBank {
            dto.bankAccountType.map { "\($0.capitalized) account" }
        } else if let month = dto.cardExpMonth, let year = dto.cardExpYear {
            String(format: "Expires %02d/%02d", month, year % 100)
        } else {
            nil
        }

        return PaymentMethod(
            id: dto.id,
            brand: isBank ? .bank : brand(from: dto.cardBrand),
            label: label,
            subtext: subtext,
            chip: dto.isDefault ? PaymentMethodChip(label: "Default", tone: .primary) : nil,
            last4: isBank ? dto.bankLast4 : dto.cardLast4
        )
    }

    private static func brand(from cardBrand: String?) -> PaymentMethodBrand {
        switch (cardBrand ?? "").lowercased() {
        case "visa": .visa
        case "mastercard": .mastercard
        case "amex", "american_express": .amex
        default: .card
        }
    }

    private static func cardName(_ cardBrand: String?) -> String {
        let raw = (cardBrand ?? "").trimmingCharacters(in: .whitespaces)
        return switch raw.lowercased() {
        case "visa": "Visa"
        case "mastercard": "Mastercard"
        case "amex", "american_express": "Amex"
        case "": "Card"
        default: raw.capitalized
        }
    }
}

// MARK: - PaymentsLoaded transforms

private extension PaymentsLoaded {
    func savingMethod(_ saved: PaymentMethod) -> PaymentsLoaded {
        var updated = methods.filter { $0.id != saved.id }
        updated.insert(saved, at: 0)
        let result = replacingMethods(updated)
        return saved.chip == nil ? result : result.markingDefault(saved.id)
    }

    func replacingMethods(_ methods: [PaymentMethod]) -> PaymentsLoaded {
        PaymentsLoaded(
            balance: balance,
            methods: methods,
            payouts: payouts,
            activity: activity,
            canCloseAccount: canCloseAccount,
            footerCaption: footerCaption,
            earnings: earnings
        )
    }

    func markingDefault(_ id: String) -> PaymentsLoaded {
        replacingMethods(methods.map { method in
            PaymentMethod(
                id: method.id,
                brand: method.brand,
                label: method.label,
                subtext: method.subtext,
                chip: method.id == id ? PaymentMethodChip(label: "Default", tone: .primary) : nil,
                last4: method.last4
            )
        })
    }

    func removingMethod(_ id: String) -> PaymentsLoaded {
        replacingMethods(methods.filter { $0.id != id })
    }
}
