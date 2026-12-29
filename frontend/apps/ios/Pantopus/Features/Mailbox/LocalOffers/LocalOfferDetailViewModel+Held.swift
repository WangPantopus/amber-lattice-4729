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
        qrTurn += 1
        stopQRLoop()
    }

    /// The server said no to this coupon, or to this person (used, held, ended or taken back since, or signed out), rather than
    /// nothing at all.
    static func isRefusal(_ error: any Error) -> Bool {
        switch error as? APIError {
        case .unauthorized, .forbidden, .notFound, .clientError(status: 409, message: _), .clientError(status: 410, message: _): true
        default: false
        }
    }

    /// Their no: no code stays, no answer that was asked for before it brings the offer back, and one that isn't theirs, or isn't there
    /// any more, leaves the screen.
    private func refused(_ error: any Error) {
        guard Self.isRefusal(error) else { return }
        hideHeldCode()
        changed()
        switch error as? APIError {
        case .forbidden, .notFound: state = .gone
        default: break
        }
    }

    /// The code to show, never one of a coupon that is held.
    var shownQR: OfferQRResponse? {
        offer?.redemption?.isHeld == true ? nil : qr
    }

    /// The coupon as it is this moment, clipped when nobody had, for a checkout to start with. Nil when none may: someone at home
    /// may just have started one, or used it, and the page then says so.
    func couponToOrderWith() async -> LocalOfferRedemptionDTO? {
        if offer?.redemption == nil {
            let clipped = await clip(saveToVault: false)
            return clipped?.isReady == true && offer?.isRedeemed != true ? clipped : nil
        }
        do {
            // Something newer shown already leaves this answer no ground to order on.
            guard let now = try await readNow(), let redemption = now.redemption, redemption.isReady, !now.isRedeemed else { return nil }
            return redemption
        } catch {
            refused(error)
            toast = ToastMessage(text: Self.sentence(for: error, fallback: "Couldn't check this coupon. Try again."), kind: .error)
            return nil
        }
    }

    /// Clips the coupon for the home; `saveToVault` also files it in the Vault's "Local Offers" folder.
    @discardableResult
    func clip(saveToVault: Bool, announce: String? = nil) async -> LocalOfferRedemptionDTO? {
        guard !isClipping else { return offer?.redemption }
        isClipping = true
        defer { isClipping = false }
        asked += 1
        let turn = asked
        do {
            let clipped: OfferClipResponse = try await api.request(
                MailOffersEndpoints.clip(deliveryId: deliveryId, saveToVault: saveToVault)
            )
            // The offer was read again meanwhile, or refused to them: only what it is now counts, and this answer brings nothing back.
            guard turn >= shown else {
                NotificationCenter.default.post(name: .localOffersChanged, object: nil)
                return await reread(announce: true) ? offer?.redemption : nil
            }
            changed()
            state = .loaded(clipped.offer)
            if clipped.redemption.isHeld { hideHeldCode() }
            if saveToVault {
                if clipped.vaultMailId ?? clipped.offer.vaultMailId != nil {
                    toast = ToastMessage(text: announce ?? "Saved to your Vault, in Local Offers.", kind: .success)
                    NotificationCenter.default.post(name: .mailboxMailChanged, object: nil)
                } else {
                    toast = ToastMessage(text: "Clipped, but it couldn't be filed in the Vault. Try again.", kind: .error)
                }
            }
            NotificationCenter.default.post(name: .localOffersChanged, object: nil)
            return clipped.redemption
        } catch {
            if Self.isRefusal(error) { hideHeldCode() }
            toast = ToastMessage(text: Self.sentence(for: error, fallback: "Couldn't save this coupon."), kind: .error)
            await reread()
            return nil
        }
    }

    func stopQRLoop() {
        qrLoop?.cancel()
        qrLoop = nil
        offerEnd?.cancel()
        offerEnd = nil
    }

    /// "Cancel that checkout": the coupon is the home's again. An order already sent is cancelled from the order, and the
    /// answer says so. `version`: the hold that was on screen at the tap; a newer checkout is never cancelled for it.
    func cancelCheckout(version: String) async {
        guard !isCancellingCheckout else { return }
        isCancellingCheckout = true
        defer { isCancellingCheckout = false }
        do {
            let call = MailOffersEndpoints.release(deliveryId: deliveryId, version: version)
            _ = try await api.request(call, as: OfferReleaseResponse.self)
            changed()
        } catch {
            toast = ToastMessage(text: Self.sentence(for: error, fallback: "Couldn't cancel that checkout. Try again."), kind: .error)
        }
        await reread(announce: true)
    }

    /// The booking flow closed, swiped away too: the coupon stops riding along, and the offer is read again (a paid booking
    /// used it up): a code from before goes first, as it may be no use any more. A hold that is found then may be another checkout's, so it
    /// is only shown, with the way to cancel it.
    func bookingClosed() {
        bookingCoupon = nil
        hideHeldCode()
        Task { await reread(announce: true) }
    }

    /// The offer as it is now (after a checkout, a scan at the counter, coming back to the app).
    /// `announce`: they are waiting for it, so a read that fails is said.
    /// True when the offer on screen is that answer.
    @discardableResult
    func reread(announce: Bool = false) async -> Bool {
        do {
            return try await readNow() != nil
        } catch {
            refused(error)
            if case .gone = state { return false }
            guard announce, toast == nil, !Task.isCancelled else { return false }
            toast = ToastMessage(text: "Couldn't read this coupon again. Check your connection.", kind: .error)
            return false
        }
    }

    /// The offer as it is now, shown; nil when something newer is shown already.
    func readNow() async throws -> LocalOfferDTO? {
        asked += 1
        let turn = asked
        let now: LocalOfferResponse = try await api.request(MailOffersEndpoints.offer(deliveryId: deliveryId))
        guard turn >= shown else { return nil }
        shown = turn
        show(now.offer)
        return now.offer
    }

    /// A change of ours went through: whatever was asked before now is from before it.
    func changed() {
        asked += 1
        shown = asked
    }

    private func show(_ fresh: LocalOfferDTO) {
        let before = offer
        state = .loaded(fresh)
        if fresh.redemption?.isHeld == true || fresh.isExpired { hideHeldCode() }
        if fresh.isRedeemed, before?.isRedeemed == false {
            hideHeldCode()
            NotificationCenter.default.post(name: .localOffersChanged, object: nil)
        }
    }

    func showNotice(_ words: String) {
        toast = ToastMessage(text: words, kind: .neutral)
    }
}
