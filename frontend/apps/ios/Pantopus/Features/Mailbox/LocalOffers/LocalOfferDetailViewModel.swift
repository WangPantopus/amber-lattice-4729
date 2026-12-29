//
//  LocalOfferDetailViewModel.swift
//  Pantopus
//
//  One local offer, opened (Wave E, Surface 2). Opening it starts a read the
//  server times: `read/start`, a heartbeat once four seconds of real
//  foreground time have passed, and `read/close` with the foreground time
//  once eight have (or when the person leaves sooner). Only time with this
//  screen on top and the app active counts here, and the server clamps it to
//  its own clock; the app never decides that a read "counted".
//
//  Clip / Save to Vault, the in-store QR (asked for again before it runs out,
//  and re-read while it shows so the screen flips when staff redeem it), and
//  stopping a business are each one call; every state shown is the server's.
//

import Foundation
import Observation
import UIKit

public extension Notification.Name {
    /// Posted when the Local Offers shelf should be read again (an offer was opened, saved, stopped or settings changed).
    static let localOffersChanged = Notification.Name("localOffersChanged")
}

@Observable
@MainActor
final class LocalOfferDetailViewModel {
    enum State: Equatable {
        case loading
        case loaded(LocalOfferDTO)
        /// The offer was withdrawn, stopped, or the switch is off: nothing to show but a way back.
        case gone
        case error(message: String)
    }

    /// The timed read as the Earn ring shows it (tier E3 only; nothing of it is drawn anywhere else).
    enum ReadOutcome: Equatable {
        case reading
        /// The server verified the read and reserved the home's reward.
        case earned(cents: Int, underReview: Bool)
        /// Read, but nothing to pay (the home already had it, the budget ran out, too short).
        case none
    }

    var state: State = .loading
    /// Paid reads are on for this reader and this home hasn't had this campaign's read: the ring shows.
    private(set) var earnEligible = false
    private(set) var earnRewardCents = 0
    /// 0 to 1 of the foreground time a read needs.
    private(set) var readProgress: Double = 0
    private(set) var readOutcome: ReadOutcome = .reading
    var qr: OfferQRResponse?
    /// The QR on screen can still be scanned. False once it ran out before a new one came: it is never shown as live then.
    private(set) var qrIsLive = false
    private(set) var isLoadingQR = false
    var showsQR = false
    var open = LocalOfferOpenParts()
    private(set) var isClipping = false
    private(set) var isStopping = false
    var isCancellingCheckout = false
    /// The others at home are being told ("Share with household").
    var isSharing = false
    /// What the home just said about it ("Useful") is being saved.
    var isSaying = false
    /// Set once the business is stopped or the piece dismissed: the screen closes.
    var closed = false
    var toast: ToastMessage?
    /// The checkout to present ("Order with 25% off") when the order target is the business's counter.
    var checkout: CounterPayTarget?
    /// The business's booking flow to present, when the order target is a service booked and paid online.
    var booking: ServiceBookingStart?
    @ObservationIgnored var bookingCoupon: BookingCoupon.Kept? // rides along with that booking
    /// The business's storefront to present with the coupon already in its bag, when that is the order target (Wave D).
    var storefront: MomentsViewerProfile?

    let deliveryId: String
    /// The Home the offer came to, for "Household offer settings"; nil for a note to the person. Opened from the
    /// Vault, the offer itself says which Home.
    var homeId: String? {
        openedHomeId ?? offer?.homeId
    }

    private let openedHomeId: String?
    let api: APIClient

    // The read session; the nonce is kept in memory only.
    private var sessionId: String?
    private var sessionNonce: String?
    private var heartbeatAfterMs = 4000
    private var verifiedAfterMs = 8000
    private var activeMs: Double = 0
    private var heartbeatCounted = false
    private var nextHeartbeatAtMs: Double = 4000
    private var readClosed = false
    private var isForeground = false
    private var ticker: Task<Void, Never>?
    var qrLoop: Task<Void, Never>?
    /// Takes the code away when the offer itself ends.
    @ObservationIgnored var offerEnd: Task<Void, Never>?
    /// When the QR came, on a clock that runs while the phone sleeps.
    private var qrCameAt: ContinuousClock.Instant?
    /// Which showing of the code an answer is for: one that lands after it was hidden, or the page was put away, is left out.
    @ObservationIgnored var qrTurn = 0
    /// Reads of the offer can come back in another order than they were asked in: one asked before what is shown, or before a
    /// change of ours went through, says how it was, and is left out.
    @ObservationIgnored var asked = 0
    @ObservationIgnored var shown = 0
    /// Stops calling the code live when it runs out.
    private var qrEnd: Task<Void, Never>?

    init(deliveryId: String, homeId: String?, api: APIClient = .shared) {
        self.deliveryId = deliveryId
        openedHomeId = homeId
        self.api = api
    }

    var offer: LocalOfferDTO? {
        if case let .loaded(offer) = state { return offer }
        return nil
    }

    // MARK: - Opening

    func load() async {
        guard sessionId == nil else {
            await reread()
            return
        }
        if offer == nil { state = .loading }
        do {
            let start: OfferReadStartResponse = try await api.request(
                MailOffersEndpoints.readStart(deliveryId: deliveryId, deviceId: UIDevice.current.identifierForVendor?.uuidString)
            )
            sessionId = start.sessionId
            sessionNonce = start.sessionNonce
            heartbeatAfterMs = start.heartbeatAfterMs
            verifiedAfterMs = start.verifiedAfterMs
            nextHeartbeatAtMs = Double(start.heartbeatAfterMs)
            earnEligible = start.earnEligible && start.earnRewardCents > 0
            earnRewardCents = start.earnRewardCents
            state = .loaded(start.offer)
            // Opening it marks it opened: the shelf's pill follows.
            NotificationCenter.default.post(name: .localOffersChanged, object: nil)
            startTicker()
        } catch {
            await openWithoutRead(after: error)
        }
    }

    /// An offer that can't be read any more (expired, or already used) still shows what it was.
    private func openWithoutRead(after error: any Error) async {
        if case .notFound = error as? APIError {
            state = .gone
            return
        }
        do {
            let response: LocalOfferResponse = try await api.request(MailOffersEndpoints.offer(deliveryId: deliveryId))
            readClosed = true
            state = .loaded(response.offer)
        } catch let second {
            if case .notFound = second as? APIError {
                state = .gone
            } else {
                state = .error(message: (error as? APIError)?.errorDescription ?? "Couldn't load this offer.")
            }
        }
    }

    // MARK: - The timed read

    /// The screen is on top and the app is active (or not): only then does reading time count.
    func setForeground(_ foreground: Bool) {
        let changes = foreground != isForeground
        isForeground = foreground
        guard changes, showsQR else { return }
        if foreground {
            Task { if await loadQR() { startQRLoop() } }
        } else {
            // Put away, nobody shows it to anyone: it goes, and a new one is asked for when the page comes back.
            stopQRLoop()
            qrTurn += 1
            qr = nil
        }
    }

    private func startTicker() {
        ticker?.cancel()
        ticker = Task { [weak self] in
            var last = Date()
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(200))
                guard let self, !Task.isCancelled else { return }
                let now = Date()
                let elapsed = now.timeIntervalSince(last) * 1000
                last = now
                // A long gap means the app slept: none of it was reading.
                if isForeground, elapsed < 1500 { await tick(elapsed) }
                if readClosed { return }
            }
        }
    }

    private func tick(_ elapsedMs: Double) async {
        activeMs += elapsedMs
        readProgress = min(1, activeMs / Double(max(verifiedAfterMs, 1)))
        if activeMs >= nextHeartbeatAtMs { await heartbeat() }
        // A little past the mark, so the server's own clock has passed it too.
        if heartbeatCounted, activeMs >= Double(verifiedAfterMs) + 400 { await closeRead() }
    }

    private func heartbeat() async {
        guard let sessionId, let sessionNonce else { return }
        nextHeartbeatAtMs = activeMs + 4000
        guard let beat: OfferReadHeartbeatResponse = try? await api.request(
            MailOffersEndpoints.readHeartbeat(deliveryId: deliveryId, sessionId: sessionId, nonce: sessionNonce)
        ) else {
            nextHeartbeatAtMs = activeMs + 1500
            return
        }
        if beat.counted {
            heartbeatCounted = true
        } else {
            nextHeartbeatAtMs = activeMs + Double(beat.retryAfterMs ?? 1000)
        }
    }

    /// Ends the read with the foreground time so far. Called once: at the mark, or when the person leaves sooner.
    func closeRead() async {
        guard !readClosed, let sessionId, let sessionNonce else { return }
        readClosed = true
        let endpoint = MailOffersEndpoints.readClose(
            deliveryId: deliveryId,
            sessionId: sessionId,
            nonce: sessionNonce,
            activeTimeMs: Int(activeMs.rounded())
        )
        // In a task of its own: this is usually called from the ticker, and stopping the ticker must not cancel
        // the call that ends the read.
        let api = api
        let result = await Task { try? await api.request(endpoint, as: OfferReadCloseResponse.self) }.value
        ticker?.cancel()
        if let earn = result?.earn, result?.verified == true, earn.amountCents > 0 {
            readOutcome = .earned(cents: earn.amountCents, underReview: earn.status == "under_review")
        } else {
            readOutcome = .none
        }
    }

    /// The screen went away: the read ends with what it had, and the QR stops refreshing.
    func leave() {
        isForeground = false
        hideHeldCode()
        Task { await closeRead() }
    }

    // MARK: - Clip and Save to Vault

    var isClipped: Bool {
        offer?.redemption != nil
    }

    var isInVault: Bool {
        offer?.vaultMailId != nil
    }

    /// Clips the coupon for the home; `saveToVault` also files it in the Vault's "Local Offers" folder.
    @discardableResult
    func clip(saveToVault: Bool, announce: String? = nil) async -> LocalOfferRedemptionDTO? {
        guard !isClipping else { return offer?.redemption }
        isClipping = true
        defer { isClipping = false }
        do {
            let clipped: OfferClipResponse = try await api.request(
                MailOffersEndpoints.clip(deliveryId: deliveryId, saveToVault: saveToVault)
            )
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
}

// MARK: - Order on Pantopus

extension LocalOfferDetailViewModel {
    /// "Order with 25% off": the coupon is clipped if it wasn't, then the order target the business chose opens with
    /// it attached: its counter payment, its booking flow, or (for a checkout the app doesn't have) its web page.
    func order() async {
        guard offer?.redemption?.isHeld != true else { return }
        tapped(.order)
        // The offer as it is now, its business's choice of where it is spent too. Nothing opens over a page they left meanwhile.
        guard let redemption = await couponToOrderWith() else { return }
        guard isForeground, !closed, let offer, !offer.isExpired else { return }
        let target = offer.creative.orderTarget
        if target?.available == false { return showNotice("\(offer.business.name) isn't taking orders on Pantopus right now.") }
        if let shop = target?.storefront {
            openStorefront(shop, offer: offer)
            return
        }
        if let service = target?.booking, target?.kind != "business_page" {
            openBooking(service, target: target, redemption: redemption, offer: offer)
            return
        }
        checkout = CounterPayTarget(
            businessId: offer.business.id,
            businessName: offer.business.name,
            username: target?.username ?? offer.business.username,
            coupon: CounterPayTarget.Coupon(
                deliveryId: deliveryId,
                redemptionId: redemption.id,
                label: offer.creative.discountLabel,
                minPurchaseCents: offer.creative.minPurchaseCents
            )
        )
    }

    /// The business's page as a shop: the coupon waits in the bag there, and the item it is for opens, or the bag when
    /// something is in it already.
    private func openStorefront(_ shop: LocalOfferOrderTargetDTO.Storefront, offer: LocalOfferDTO) {
        StorefrontBags.shared.attach(
            StorefrontBag.Coupon(deliveryId: deliveryId, code: nil, label: offer.creative.discountLabel ?? "Coupon"),
            businessId: shop.businessId,
            businessName: offer.business.name
        )
        StorefrontOpening.want(shop.itemId.map { .item($0) } ?? .bag, businessId: shop.businessId)
        storefront = MomentsViewerProfile(id: shop.businessId, isBusiness: true, source: .mailCoupon)
    }

    /// A service booked and paid online, in the app's own booking flow while paid booking is on; otherwise the
    /// business's web checkout opens.
    private func openBooking(
        _ service: LocalOfferOrderTargetDTO.Booking,
        target: LocalOfferOrderTargetDTO?,
        redemption: LocalOfferRedemptionDTO,
        offer: LocalOfferDTO
    ) {
        if LaunchFeatures.publicScheduling, SchedulingFeatureFlags.paidEnabled {
            bookingCoupon = BookingCoupon.shared.attachWhileKept(BookingCoupon.Attached(
                pageSlug: service.pageSlug,
                eventTypeSlug: service.eventTypeSlug,
                redemptionId: redemption.id,
                deliveryId: deliveryId,
                label: offer.creative.discountLabel ?? "Coupon"
            ))
            booking = .service(BusinessServiceBooking(
                pageSlug: service.pageSlug,
                eventTypeSlug: service.eventTypeSlug,
                payText: nil
            ))
        } else if let link = target?.url.flatMap(URL.init(string:)) {
            // The web checkout takes the coupon from its link, as the web app's own "Order" button hands it over.
            UIApplication.shared.open(link.appending(queryItems: [
                URLQueryItem(name: "coupon", value: redemption.id),
                URLQueryItem(name: "offer", value: deliveryId)
            ]))
        } else {
            toast = ToastMessage(text: "This can't be ordered in the app yet. Show the QR in store instead.", kind: .neutral)
        }
    }
}

// MARK: - The in-store QR

extension LocalOfferDetailViewModel {
    func toggleQR() async {
        if showsQR { return hideHeldCode() }
        guard offer?.redemption?.isHeld != true, await loadQR() else { return }
        showsQR = true
        startQRLoop()
    }

    private func loadQR() async -> Bool {
        isLoadingQR = true
        defer { isLoadingQR = false }
        do {
            try await fetchQR()
            // Asking for the QR clips the coupon when nobody had.
            if offer?.redemption == nil { await reread() }
            return qr != nil
        } catch {
            // A code from before must not come back with the next tap.
            hideHeldCode()
            toast = ToastMessage(text: Self.sentence(for: error, fallback: "Couldn't load the QR. Try again."), kind: .error)
            await reread()
            return false
        }
    }

    private func fetchQR() async throws {
        let turn = qrTurn
        let answer: OfferQRResponse = try await api.request(MailOffersEndpoints.qr(deliveryId: deliveryId))
        guard turn == qrTurn, isForeground, offer?.redemption?.isHeld != true else { return }
        qr = answer
        qrCameAt = .now
        // The server's code outlasts the time to ask for the next one by a minute. This phone's own clock may be wrong,
        // so what it says is left is kept between the two.
        let renewAfter = Double(answer.refreshAfterSeconds)
        let left = MailOffersFormat.date(answer.expiresAt)?.timeIntervalSinceNow ?? renewAfter
        let goodFor = min(max(left, renewAfter), renewAfter + 60)
        qrIsLive = true
        // On its own: the loop that asks for the next code may be waiting on a weak signal when this one runs out.
        qrEnd?.cancel()
        qrEnd = Task { [weak self] in
            try? await Task.sleep(for: .seconds(goodFor))
            guard !Task.isCancelled else { return }
            self?.qrIsLive = false
        }
    }

    /// Asks for the next code once this one is due, and again each time round until it comes. One that runs out
    /// meanwhile stops being shown as live (`qrEnd`); the typed code under it doesn't run out.
    private func renewQRIfDue() async {
        guard let qr, let qrCameAt else { return }
        let age = Double(qrCameAt.duration(to: .now).components.seconds)
        guard age >= Double(qr.refreshAfterSeconds) else { return }
        do {
            try await fetchQR()
        } catch {
            // Used, held by a checkout, ended or taken back since: its sentence, and no code. Any other failure is asked
            // again.
            guard Self.isRefusal(error) else { return }
            // Without stopping the loop, which this runs in: the read below still has to go out. It ends by itself.
            showsQR = false
            self.qr = nil
            qrTurn += 1
            toast = ToastMessage(text: Self.sentence(for: error, fallback: "This coupon can't be shown right now."), kind: .neutral)
            await reread()
        }
    }

    /// While the QR shows: a fresh one before it runs out, and the offer re-read so the screen flips to
    /// "Redeemed" when staff scan it.
    private func startQRLoop() {
        stopQRLoop()
        qrLoop = Task { [weak self] in
            while !Task.isCancelled {
                if self?.isForeground == true { await self?.renewQRIfDue() }
                try? await Task.sleep(for: .seconds(3))
                guard let self, !Task.isCancelled, showsQR else { return }
                guard isForeground else { continue }
                await reread()
                if offer?.isRedeemed == true { return }
            }
        }
        // Past the offer's own end no code is any use. On its own: with no signal the loop hears nothing of it.
        guard let ends = MailOffersFormat.date(offer?.expiresAt) else { return }
        offerEnd = Task { [weak self] in
            try? await Task.sleep(for: .seconds(max(0, ends.timeIntervalSinceNow)))
            guard !Task.isCancelled else { return }
            self?.hideHeldCode()
        }
    }

    // MARK: - Stop offers from this business

    /// One tap: no more offers from this business for the household, and its unopened pieces leave at once.
    func stopBusiness() async {
        guard !isStopping else { return }
        isStopping = true
        defer { isStopping = false }
        do {
            _ = try await api.request(
                MailOffersEndpoints.dismiss(deliveryId: deliveryId, stopBusiness: true),
                as: OfferDismissResponse.self
            )
            NotificationCenter.default.post(name: .localOffersChanged, object: nil)
            closed = true
        } catch {
            toast = ToastMessage(text: Self.sentence(for: error, fallback: "Couldn't stop these offers. Try again."), kind: .error)
        }
    }

    /// The server's sentence for a refusal, when it gave one a person can read.
    static func sentence(for error: any Error, fallback: String) -> String {
        if let text = CouponErrorBody.from(error)?.error, !text.isEmpty, !APIError.isMachineCode(text) {
            return text
        }
        return (error as? APIError)?.errorDescription ?? fallback
    }
}
