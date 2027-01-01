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
    enum Phase: Equatable {
        case entry
        /// Looked up and valid: the last check before it is used.
        case confirming(ScannedCouponDTO)
        case redeemed(CouponRedeemedDTO)
        /// Why it can't be used, in the server's words.
        case refused(CouponRefusalDTO)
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
    /// What comes off the amount on screen, or why nothing does.
    private(set) var priced: ScannedCouponDTO.Discount?

    let businessId: String
    private let api: APIClient
    @ObservationIgnored private var source: Source?
    /// The good coupon being used: "Change the amount" goes back to it.
    @ObservationIgnored private var lookedUp: ScannedCouponDTO?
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
        source = found
        defer { isLooking = false }
        do {
            let reply: CouponVerifyResponse = try await send(
                MailCampaignsEndpoints.verifyCoupon(businessId: businessId, body: body(found, subtotal: nil))
            )
            subtotalText = ""
            subtotalNote = nil
            priced = nil
            show(reply.coupon)
        } catch {
            let refused = await refusal(for: error, fallback: "Couldn't check this coupon. Please try again.")
            phase = .refused(refused)
        }
    }

    private func show(_ coupon: ScannedCouponDTO) {
        if coupon.state == "valid" {
            lookedUp = coupon
            phase = .confirming(coupon)
        } else {
            // An older server names no refusal: its own word for the state.
            phase = .refused(coupon.refusal ?? CouponRefusalDTO(
                kind: coupon.state, title: coupon.stateText, body: "It can\u{2019}t be used here.", button: "Scan another"
            ))
        }
    }

    // MARK: - What was spent

    /// One of the business's usual amounts tapped in place of typing; a second tap on it clears it.
    func pickAmount(_ cents: Int) {
        subtotalText = subtotalCents == cents ? "" : String(format: "%d.%02d", cents / 100, cents % 100)
    }

    func isPicked(_ cents: Int) -> Bool {
        subtotalCents == cents
    }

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
        guard subtotal != nil else {
            // Nothing typed: what the last amount worked out no longer applies, and there is nothing to ask.
            isPricing = false
            priced = nil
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
        guard case .confirming = phase, !isRedeeming else { return }
        if let coupon {
            if coupon.state == "valid" { priced = coupon.discount } else { show(coupon) }
        } else {
            // The discount on screen was for another subtotal; redeeming asks again.
            priced = nil
            subtotalNote = "Couldn\u{2019}t work out the discount just now. Using it asks again."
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
            let refused = await refusal(for: error, fallback: "Couldn't use this coupon. Please try again.")
            phase = .refused(refused)
        }
    }

    /// A refusal's button. Too small a purchase goes back to the amount, a coupon in a checkout is looked up again, and
    /// any other goes back to a new scan.
    func goOn(from refusal: CouponRefusalDTO) async {
        switch refusal.kind {
        case "min_purchase":
            guard let coupon = lookedUp else { return reset() }
            subtotalText = ""
            priced = nil
            phase = .confirming(coupon)
        case "in_checkout":
            guard let source else { return reset() }
            await verify(source)
        default: reset()
        }
    }

    /// "Scan another": back to the camera and the code field.
    func reset() {
        pricingTask?.cancel()
        source = nil
        lookedUp = nil
        codeText = ""
        subtotalText = ""
        subtotalNote = nil
        priced = nil
        isPricing = false
        phase = .entry
    }

    // MARK: - Refusals

    private static let unreadableSubtotal = "Enter an amount in dollars, like 24.50."

    private func refusal(for error: any Error, fallback: String) async -> CouponRefusalDTO {
        if let refusal = CouponErrorBody.from(error)?.refusal { return refusal }
        let failure = MailOffersFailure(error, fallback: fallback)
        if failure.isNotFound {
            // Not a coupon answer: the switch may have gone off for this account.
            await MailCampaignFlags.shared.recheck()
            return CouponRefusalDTO(
                kind: "off",
                title: "Coupon scanning isn\u{2019}t available right now",
                body: "Try again in a little while.",
                button: "Scan another"
            )
        }
        // No answer (no connection, say): the same code is tried again, as one held by a checkout is.
        return CouponRefusalDTO(
            kind: "in_checkout",
            title: "Couldn\u{2019}t check this coupon",
            body: failure.message,
            button: "Try again"
        )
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
