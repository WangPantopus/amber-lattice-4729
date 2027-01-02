//
//  BusinessPaymentDetailViewModel.swift
//  Pantopus
//
//  One payment as the business sees it — the server's lines (subtotal, tax,
//  tip, Pantopus's fee, the card fee, yours), its payout, and the refund:
//  all of it or a part, until it is paid out. What can be refunded, the
//  most a part can be and why a refund is closed are the server's; the app
//  only reads the typed dollars into integer cents. One request id per
//  refund attempt, kept for its retries, so a retry is never a second refund.
//

import Foundation
import Observation

public enum BusinessRefundMode: String, CaseIterable, Identifiable, Sendable {
    case full
    case part

    public var id: String {
        rawValue
    }
}

public enum BusinessPaymentDetailState: Sendable, Equatable {
    case loading
    case loaded(BusinessPaymentDetailDTO)
    case error(message: String)
}

@Observable
@MainActor
public final class BusinessPaymentDetailViewModel {
    public private(set) var state: BusinessPaymentDetailState = .loading
    public var mode: BusinessRefundMode = .full
    /// Dollars as typed for a part refund.
    public var partText: String = ""
    public var note: String = ""
    public private(set) var isRefunding = false
    public private(set) var refundError: String?
    /// The refusal can only be settled by Pantopus support (after payout, a
    /// failed refund, a dispute).
    public private(set) var refundErrorNeedsSupport = false
    /// A refund was asked for here: the host reads its list again when the
    /// sheet closes, whatever the answer was.
    public private(set) var attemptedRefund = false
    /// Set once a refund went through; the view toasts it.
    public var refundDone: String?
    /// "This was already my customer": how they knew them and why, as picked and typed.
    public var feeWay: String?
    public var feeReason: String = ""
    public var isWritingFeeQuestion = false
    public private(set) var isAskingFee = false
    public private(set) var feeError: String?
    /// Set once the question is sent; the view toasts it.
    public var feeAsked: String?
    /// Whether this member may refund here (finance.manage + refunds switch).
    public private(set) var canRefund = false
    private let allowsRefund: Bool
    private let accountSession = AuthManager.shared.requestSessionGeneration
    private var generation = 0
    private var visible = false

    var currentAccount: Bool {
        api !== APIClient.shared || accountSession == AuthManager.shared.requestSessionGeneration
    }

    /// A suspended sheet keeps the amount, note and original attempt, never the payment or grant.
    func clearAccess() {
        generation += 1
        visible = false
        state = .loading
        canRefund = false
    }

    public let businessId: String
    public let paymentId: String
    private let api: APIClient
    private var pendingRefund: (draft: RefundDraft, id: String)?

    var hasPendingRefund: Bool {
        pendingRefund != nil
    }

    /// What one refund attempt is: the amount, the note, and what the screen
    /// showed as already refunded.
    private struct RefundDraft: Hashable {
        let amountCents: Int?
        let note: String?
        let expectedRefundedCents: Int
    }

    /// Closed reasons and refusal codes that only Pantopus support can settle.
    static let supportReasons: Set<String> = ["refund_window_closed", "refund_failed", "disputed"]

    public convenience init(businessId: String, paymentId: String, canRefund: Bool) {
        self.init(businessId: businessId, paymentId: paymentId, canRefund: canRefund, api: .shared)
    }

    init(businessId: String, paymentId: String, canRefund: Bool, api: APIClient) {
        self.businessId = businessId
        self.paymentId = paymentId
        allowsRefund = canRefund
        self.api = api
    }

    public func load() async {
        clearAccess()
        guard currentAccount else { return }
        visible = true
        let request = generation
        do {
            let access: BusinessMoneyAccessDTO = try await api.request(BusinessMoneyEndpoints.money(businessId: businessId))
            guard currentAccount, request == generation, !Task.isCancelled else { return }
            guard access.canView, access.paymentsReadable else {
                state = .error(message: "You don't have permission to see this payment.")
                return
            }
            let response: BusinessPaymentDetailResponse = try await api.request(
                BusinessMoneyEndpoints.payment(businessId: businessId, paymentId: paymentId)
            )
            guard currentAccount, request == generation, !Task.isCancelled else { return }
            canRefund = allowsRefund && access.canManage && access.switches.invoiceRefunds
            state = .loaded(response.payment)
            if !hasPendingRefund { settleMode(for: response.payment.refundable) }
        } catch {
            guard currentAccount, request == generation, !Task.isCancelled else { return }
            state = .error(message: MoneyErrorBody.message(for: error, fallback: "Couldn't load this payment."))
        }
    }

    public var payment: BusinessPaymentDetailDTO? {
        if case let .loaded(payment) = state { return payment }
        return nil
    }

    /// The typed part, read into integer cents (nil until it's an amount).
    public var partCents: Int? {
        BusinessMoneyFormat.cents(fromDollars: partText)
    }

    /// Whether the Refund button can be pressed: a part is more than nothing
    /// and at most the server's `max_partial_cents`. The server checks again.
    public var canSubmit: Bool {
        guard currentAccount, canRefund, !isRefunding, let refundable = payment?.refundable, refundable.canRefund else { return false }
        if hasPendingRefund { return true }
        switch mode {
        case .full: return refundable.fullAllowed
        case .part:
            guard let part = partCents else { return false }
            return refundable.canPartial && part > 0 && part <= refundable.maxPartialCents
        }
    }

    /// The button's words, with the server's figures.
    public var refundButtonTitle: String {
        if let attempt = pendingRefund {
            if let amount = attempt.draft.amountCents { return "Retry \(BusinessMoneyFormat.money(amount)) refund" }
            return "Retry full refund"
        }
        guard let refundable = payment?.refundable else { return "Refund" }
        switch mode {
        case .full: return "Refund \(BusinessMoneyFormat.money(refundable.leftCents))"
        case .part: return partCents.map { "Refund \(BusinessMoneyFormat.money($0))" } ?? "Refund"
        }
    }

    /// `POST …/refund`. True when it went through.
    @discardableResult
    public func refund() async -> Bool {
        guard canSubmit, let shown = payment else { return false }
        refundError = nil
        refundErrorNeedsSupport = false
        // A refreshed balance can already include a refund whose reply was lost.
        // Retry the exact request the server recorded, including its original balance.
        if pendingRefund == nil {
            let trimmedNote = note.trimmingCharacters(in: .whitespacesAndNewlines)
            let draft = RefundDraft(
                amountCents: mode == .full ? nil : partCents,
                note: trimmedNote.isEmpty ? nil : trimmedNote,
                expectedRefundedCents: shown.summary.refundedCents
            )
            pendingRefund = (draft, UUID().uuidString)
        }
        guard let (draft, requestId) = pendingRefund else { return false }
        isRefunding = true
        attemptedRefund = true
        defer { isRefunding = false }
        do {
            let _: BusinessRefundResponse = try await api.request(
                BusinessMoneyEndpoints.refund(
                    businessId: businessId,
                    paymentId: paymentId,
                    body: BusinessRefundRequest(
                        amountCents: draft.amountCents,
                        reason: "requested_by_customer",
                        note: draft.note,
                        expectedRefundedCents: draft.expectedRefundedCents,
                        clientRequestId: requestId
                    )
                )
            )
            pendingRefund = nil
            guard currentAccount else { return false }
            partText = ""
            note = ""
            if visible { await load() }
            guard currentAccount else { return false }
            refundDone = "Refund sent. The customer's bank can take a few days."
            return true
        } catch {
            guard currentAccount else { return false }
            refundError = MoneyErrorBody.message(for: error, fallback: "Couldn't refund this payment.")
            refundErrorNeedsSupport = Self.supportReasons.contains(MoneyErrorBody.from(error)?.code ?? "")
            // A lost reply or one still going through is the same refund on retry; a 4xx refusal is final for
            // this attempt, and the next tap is a new one.
            if !Self.isRetryable(error) { pendingRefund = nil }
            // A refusal can mean the payment moved on (refunded elsewhere — REFUND_STATE_CHANGED —, paid out,
            // disputed): re-read it, keeping the server's message.
            if visible { await load() }
            return false
        }
    }

    /// A way is picked and the reason has the five characters the server asks for.
    public var canAskFee: Bool {
        currentAccount && !isAskingFee && feeWay != nil && payment?.feeQuestion?.canAsk == true
            && feeReason.trimmingCharacters(in: .whitespacesAndNewlines).count >= 5
    }

    /// `POST …/fee-question`. A lost reply can be sent again: the server reads the first question back.
    public func askAboutFee() async {
        guard canAskFee, let way = feeWay else { return }
        feeError = nil
        isAskingFee = true
        defer { isAskingFee = false }
        do {
            let _: BusinessPaymentDetailResponse = try await api.request(
                BusinessMoneyEndpoints.askAboutFee(
                    businessId: businessId,
                    paymentId: paymentId,
                    body: BusinessFeeQuestionRequest(
                        reason: String(feeReason.trimmingCharacters(in: .whitespacesAndNewlines).prefix(500)),
                        way: way
                    )
                )
            )
            guard currentAccount else { return }
            feeReason = ""
            feeWay = nil
            isWritingFeeQuestion = false
            if visible { await load() }
            guard currentAccount else { return }
            feeAsked = "Sent. Pantopus support looks at it."
        } catch {
            guard currentAccount else { return }
            feeError = MoneyErrorBody.message(for: error, fallback: "Couldn't send this. Please try again.")
            // Something changed meanwhile: the payment as it is now, under the server's words.
            if visible { await load() }
        }
    }

    /// 5xx (`refund_pending` included), a lost reply or a timeout: the same refund on retry.
    static func isRetryable(_ error: any Error) -> Bool {
        switch error as? APIError {
        case let .clientError(status, _):
            status == 408 || status == 429 || MoneyErrorBody.from(error)?.code == "refund_pending"
        case .invalidURL, .notFound: false
        default: true
        }
    }

    /// Full when the server allows it, else Part.
    private func settleMode(for refundable: BusinessRefundableDTO?) {
        guard let refundable else { return }
        if mode == .full, !refundable.fullAllowed, refundable.canPartial { mode = .part }
        if mode == .part, !refundable.canPartial, refundable.fullAllowed { mode = .full }
    }
}
