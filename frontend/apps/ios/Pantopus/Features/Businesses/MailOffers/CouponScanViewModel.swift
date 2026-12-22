//
//  CouponScanViewModel.swift
//  Pantopus
//
//  The staff coupon scanner (Wave E, Surface 3). A scanned QR or a typed code is looked up first
//  (`POST …/coupons/verify-qr`, nothing is written), shown for a last check with an optional receipt subtotal, then
//  used up once (`POST …/coupons/redeem`). The discount on a subtotal is the server's; so is every refusal's sentence.
//

import Foundation
import Observation

@Observable
@MainActor
final class CouponScanViewModel {
    enum Tone: Equatable {
        case warning
        case error
    }

    /// A coupon that can't be used, or a code that isn't one.
    struct Refusal: Equatable {
        let title: String
        var detail: String?
        let tone: Tone
    }

    enum Phase: Equatable {
        case entry
        /// Looked up and valid: the last check before it is used.
        case confirming(ScannedCouponDTO)
        case redeemed(CouponRedeemedDTO)
        case refused(Refusal)
    }

    private enum Source {
        case qr(String)
        case code(String)
    }

    private(set) var phase: Phase = .entry
    var codeText = ""
    var subtotalText = ""
    private(set) var isLooking = false
    private(set) var isPricing = false
    private(set) var isRedeeming = false
    /// In place of a discount: why this subtotal can't take the coupon (the server's sentence, on a refused redeem),
    /// that it isn't an amount, or that the discount couldn't be worked out.
    private(set) var subtotalNote: String?

    let businessId: String
    private let api: APIClient
    @ObservationIgnored private var source: Source?
    @ObservationIgnored private var pricingTask: Task<Void, Never>?

    init(businessId: String, api: APIClient = .shared) {
        self.businessId = businessId
        self.api = api
    }

    var canLookUp: Bool {
        !isLooking && !codeText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// Nothing typed or under way would be lost by closing.
    var closesFreely: Bool {
        switch phase {
        case .entry, .confirming: !isRedeeming && codeText.isEmpty && subtotalText.isEmpty
        case .redeemed, .refused: true
        }
    }

    /// The camera reads only while a code is being asked for.
    var cameraPaused: Bool {
        phase != .entry || isLooking
    }

    private var subtotalCents: Int? {
        subtotalText.trimmingCharacters(in: .whitespaces).isEmpty ? nil : MailOffersFormat.cents(fromDollars: subtotalText)
    }

    /// Something is typed that isn't an amount: the coupon is never used up as if no subtotal had been given.
    private var subtotalIsUnreadable: Bool {
        subtotalCents == nil && !subtotalText.trimmingCharacters(in: .whitespaces).isEmpty
    }

    // MARK: - Looking a coupon up

    /// Keeps the typed code in capitals.
    func tidyCode() {
        let upper = codeText.uppercased()
        if upper != codeText { codeText = upper }
    }

    func lookUp() async {
        let code = codeText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !code.isEmpty else { return }
        await verify(.code(code))
    }

    func scanned(_ payload: String) async {
        guard phase == .entry, !isLooking else { return }
        await verify(.qr(payload))
    }

    private func verify(_ found: Source) async {
        guard !isLooking else { return }
        isLooking = true
        defer { isLooking = false }
        do {
            let reply: CouponVerifyResponse = try await send(
                MailCampaignsEndpoints.verifyCoupon(businessId: businessId, body: body(found, subtotal: nil))
            )
            source = found
            subtotalText = ""
            subtotalNote = nil
            show(reply.coupon)
        } catch {
            let refused = await refusal(for: error, fallback: "Couldn't check this coupon. Please try again.")
            phase = .refused(refused)
        }
    }

    private func show(_ coupon: ScannedCouponDTO) {
        switch coupon.state {
        case "valid":
            phase = .confirming(coupon)
        case "redeemed":
            phase = .refused(Self.alreadyRedeemed(at: coupon.redeemedAt))
        case "expired":
            phase = .refused(Refusal(title: "Expired", detail: "This coupon can no longer be used.", tone: .error))
        default:
            // In a checkout, online only, cancelled: the server's own words.
            phase = .refused(Refusal(title: coupon.stateText, detail: nil, tone: .warning))
        }
    }

    // MARK: - The receipt subtotal

    /// Asks the server what comes off this subtotal, shortly after the last keystroke.
    func subtotalChanged() {
        pricingTask?.cancel()
        subtotalNote = nil
        guard case .confirming = phase, let source else { return }
        let subtotal = subtotalCents
        if subtotalIsUnreadable {
            isPricing = false
            subtotalNote = Self.unreadableSubtotal
            return
        }
        isPricing = true
        pricingTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 400_000_000)
            guard !Task.isCancelled else { return }
            await self?.price(source, subtotal: subtotal)
        }
    }

    private func price(_ found: Source, subtotal: Int?) async {
        var coupon: ScannedCouponDTO?
        do {
            let reply: CouponVerifyResponse = try await send(
                MailCampaignsEndpoints.verifyCoupon(businessId: businessId, body: body(found, subtotal: subtotal))
            )
            coupon = reply.coupon
        } catch {
            coupon = nil
        }
        guard !Task.isCancelled else { return }
        isPricing = false
        guard case .confirming = phase else { return }
        if let coupon {
            show(coupon)
        } else {
            // The discount on screen was for another subtotal; redeeming asks again.
            subtotalNote = "Couldn\u{2019}t work out the discount just now. Redeeming asks again."
        }
    }

    // MARK: - Using it up

    func redeem() async {
        guard case .confirming = phase, let source, !isRedeeming else { return }
        guard !subtotalIsUnreadable else {
            subtotalNote = Self.unreadableSubtotal
            return
        }
        pricingTask?.cancel()
        isPricing = false
        isRedeeming = true
        defer { isRedeeming = false }
        do {
            let reply: CouponRedeemedDTO = try await send(
                MailCampaignsEndpoints.redeemCoupon(businessId: businessId, body: body(source, subtotal: subtotalCents))
            )
            phase = .redeemed(reply)
        } catch {
            let failure = MailOffersFailure(error, fallback: "Couldn't redeem this coupon. Please try again.")
            if failure.status == 422 {
                // The subtotal is under the minimum, or the coupon doesn't apply to it: the coupon is still good.
                subtotalNote = failure.message
                return
            }
            let refused = await refusal(for: error, fallback: "Couldn't redeem this coupon. Please try again.")
            phase = .refused(refused)
        }
    }

    /// "Scan another" and "Try again": back to the camera and the code field.
    func reset() {
        pricingTask?.cancel()
        source = nil
        codeText = ""
        subtotalText = ""
        subtotalNote = nil
        isPricing = false
        phase = .entry
    }

    // MARK: - Refusals

    private static let unreadableSubtotal = "Enter the subtotal in dollars, like 24.50."

    private static func alreadyRedeemed(at redeemedAt: String?) -> Refusal {
        Refusal(
            title: "Already redeemed",
            detail: MailOffersFormat.agoText(redeemedAt).map { "Used \($0)" },
            tone: .warning
        )
    }

    private func refusal(for error: any Error, fallback: String) async -> Refusal {
        let failure = MailOffersFailure(error, fallback: fallback)
        switch failure.code {
        case "ALREADY_REDEEMED":
            return Self.alreadyRedeemed(at: CouponErrorBody.from(error)?.redeemedAt)
        case "COUPON_EXPIRED":
            return Refusal(title: "Expired", detail: failure.message, tone: .error)
        case "QR_EXPIRED", "COUPON_IN_USE", "COUPON_NOT_VALID":
            return Refusal(title: failure.message, detail: nil, tone: .warning)
        case "COUPON_CODE_INVALID", "COUPON_NOT_FOUND":
            return Refusal(title: failure.message, detail: "Check the code, or ask the customer to show the coupon again.", tone: .error)
        default:
            break
        }
        if failure.isNotFound {
            // Not a coupon answer: the switch may have gone off for this account.
            await MailCampaignFlags.shared.recheck()
            return Refusal(title: "Coupon scanning isn\u{2019}t available right now", detail: nil, tone: .error)
        }
        return Refusal(title: "Couldn\u{2019}t check this coupon", detail: failure.message, tone: .error)
    }

    // MARK: - Transport

    private func body(_ found: Source, subtotal: Int?) -> CouponScanRequest {
        switch found {
        case let .qr(payload): CouponScanRequest(qrPayload: payload, receiptSubtotalCents: subtotal)
        case let .code(code): CouponScanRequest(code: code, receiptSubtotalCents: subtotal)
        }
    }

    /// A typed request that keeps a 404's body: "We couldn't find that coupon" is the server's sentence to show.
    private func send<Response: Decodable>(_ endpoint: Endpoint) async throws -> Response {
        let answer = try await api.requestDataResponse(endpoint, includingNotFound: true)
        if answer.response.statusCode == 404 {
            throw APIError.clientError(status: 404, message: String(data: answer.data, encoding: .utf8))
        }
        do {
            return try JSONDecoder().decode(Response.self, from: answer.data)
        } catch {
            throw APIError.decoding(underlying: error)
        }
    }
}
