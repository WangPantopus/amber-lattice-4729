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
    /// Whether this member may refund here (finance.manage + refunds switch).
    public let canRefund: Bool

    public let businessId: String
    public let paymentId: String
    private let api: APIClient
    private var pendingRefund: (draft: RefundDraft, id: String)?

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
        self.canRefund = canRefund
        self.api = api
    }

    public func load() async {
        if case .loaded = state {} else { state = .loading }
        do {
            let response: BusinessPaymentDetailResponse = try await api.request(
                BusinessMoneyEndpoints.payment(businessId: businessId, paymentId: paymentId)
            )
            state = .loaded(response.payment)
            settleMode(for: response.payment.refundable)
        } catch {
            if case .loaded = state { return }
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
        guard canRefund, !isRefunding, let refundable = payment?.refundable, refundable.canRefund else { return false }
        switch mode {
        case .full: return refundable.fullAllowed
        case .part:
            guard let part = partCents else { return false }
            return refundable.canPartial && part > 0 && part <= refundable.maxPartialCents
        }
    }

    /// The button's words, with the server's figures.
    public var refundButtonTitle: String {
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
        let trimmedNote = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let draft = RefundDraft(
            amountCents: mode == .full ? nil : partCents,
            note: trimmedNote.isEmpty ? nil : trimmedNote,
            expectedRefundedCents: shown.summary.refundedCents
        )
        if pendingRefund?.draft != draft { pendingRefund = (draft, UUID().uuidString) }
        guard let requestId = pendingRefund?.id else { return false }
        isRefunding = true
        attemptedRefund = true
        defer { isRefunding = false }
        do {
            let response: BusinessRefundResponse = try await api.request(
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
            state = .loaded(response.payment)
            partText = ""
            note = ""
            settleMode(for: response.payment.refundable)
            refundDone = "Refund sent. The customer's bank can take a few days."
            return true
        } catch {
            refundError = MoneyErrorBody.message(for: error, fallback: "Couldn't refund this payment.")
            refundErrorNeedsSupport = Self.supportReasons.contains(MoneyErrorBody.from(error)?.code ?? "")
            // A lost reply or one still going through is the same refund on retry; a 4xx refusal is final for
            // this attempt, and the next tap is a new one.
            if !Self.isRetryable(error) { pendingRefund = nil }
            // A refusal can mean the payment moved on (refunded elsewhere — REFUND_STATE_CHANGED —, paid out,
            // disputed): re-read it, keeping the server's message.
            if case .clientError = error as? APIError { await load() }
            return false
        }
    }

    /// 5xx (`refund_pending` included), a lost reply or a timeout: the same refund on retry.
    static func isRetryable(_ error: any Error) -> Bool {
        switch error as? APIError {
        case .transport, .server, .retriesExhausted: true
        case .clientError: MoneyErrorBody.from(error)?.code == "refund_pending"
        default: false
        }
    }

    /// Full when the server allows it, else Part.
    private func settleMode(for refundable: BusinessRefundableDTO?) {
        guard let refundable else { return }
        if mode == .full, !refundable.fullAllowed, refundable.canPartial { mode = .part }
        if mode == .part, !refundable.canPartial, refundable.fullAllowed { mode = .full }
    }
}
