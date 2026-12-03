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
    /// Set once a refund went through; the view toasts it.
    public var refundDone: String?
    /// Whether this member may refund here (finance.manage + refunds switch).
    public let canRefund: Bool

    public let businessId: String
    public let paymentId: String
    private let api: APIClient
    private var pendingRefund: (draft: RefundDraft, id: String)?

    private struct RefundDraft: Hashable {
        let amountCents: Int?
        let note: String?
    }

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

    /// Whether the Refund button can be pressed. The server checks the
    /// amount again and answers with its own limit when it is too much.
    public var canSubmit: Bool {
        guard canRefund, !isRefunding, let refundable = payment?.refundable, refundable.canRefund else { return false }
        switch mode {
        case .full: return refundable.fullAllowed
        case .part: return refundable.canPartial && (partCents ?? 0) > 0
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
        guard canSubmit else { return false }
        refundError = nil
        let trimmedNote = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let draft = RefundDraft(amountCents: mode == .full ? nil : partCents, note: trimmedNote.isEmpty ? nil : trimmedNote)
        if pendingRefund?.draft != draft { pendingRefund = (draft, UUID().uuidString) }
        guard let requestId = pendingRefund?.id else { return false }
        isRefunding = true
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
            // A lost reply or one still going through is the same refund on retry; any other answer is final for
            // this attempt, and the next tap is a new one.
            if !Self.isRetryable(error) { pendingRefund = nil }
            // A refusal can mean the payment moved on (paid out, disputed): re-read it.
            if case .clientError = error as? APIError { await load() }
            return false
        }
    }

    static func isRetryable(_ error: any Error) -> Bool {
        switch error as? APIError {
        case .transport, .server, .retriesExhausted: true
        case .clientError:
            ["refund_pending", "refund_in_progress"].contains(MoneyErrorBody.from(error)?.code ?? "")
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
