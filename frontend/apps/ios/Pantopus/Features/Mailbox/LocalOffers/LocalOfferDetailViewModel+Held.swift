//
//  LocalOfferDetailViewModel+Held.swift
//  Pantopus
//
//  A coupon that a checkout, or an order waiting for its answer, holds: it can't be ordered with or shown meanwhile.
//

import Foundation

extension LocalOfferDetailViewModel {
    /// A code shown before a checkout took the coupon is no use at the counter: it goes at once, the typed one too.
    func hideHeldCode() {
        showsQR = false
        qr = nil
        stopQRLoop()
    }

    func stopQRLoop() {
        qrLoop?.cancel()
        qrLoop = nil
    }

    /// "Cancel that checkout": the coupon is the home's again. An order already sent is cancelled from the order, and the
    /// answer says so.
    func cancelCheckout() async {
        guard !isCancellingCheckout else { return }
        isCancellingCheckout = true
        defer { isCancellingCheckout = false }
        do {
            _ = try await api.request(MailOffersEndpoints.release(deliveryId: deliveryId), as: OfferReleaseResponse.self)
        } catch {
            toast = ToastMessage(text: Self.sentence(for: error, fallback: "Couldn't cancel that checkout. Try again."), kind: .error)
        }
        await reread()
    }
}
