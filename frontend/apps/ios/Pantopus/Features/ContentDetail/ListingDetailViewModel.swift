//
//  ListingDetailViewModel.swift
//  Pantopus
//
//  Fetches `GET /api/listings/:id`, projects into `ContentDetailContent`
//  for the shared `ContentDetailShell`, and exposes `messageSeller` /
//  `makeOffer` actions for the sticky dock.
//

import Foundation
import Observation

@Observable
@MainActor
public final class ListingDetailViewModel {
    public private(set) var state: ContentDetailState = .loading
    public private(set) var rawListing: ListingDTO?
    /// Whether the viewer has saved this listing (`userHasSaved`); drives
    /// the cover's bookmark chip.
    public private(set) var isSaved = false
    private var isSaveInFlight = false

    let listingId: String
    private let api: APIClient
    private let currentUserId: @MainActor () -> String?
    private let checkout: CheckoutCoordinator
    /// The viewer's own accepted offer: the item is held for them.
    public private(set) var acceptedOffer: ListingOfferDTO?
    /// The viewer's last offer once it is over, bought or not (`deal_items`).
    public private(set) var endedOffer: ListingOfferDTO?
    /// The viewer's own open (pending or countered) offer; the dock then
    /// shows it in place of "Make offer".
    public private(set) var myOffer: ListingOfferDTO?
    /// An accepted trade's two buttons.
    private(set) var tradeDock: ListingTradeDock?
    private var tradesWaiting = 0
    /// How this item changes hands with a card held, for its buyer or its seller (`deal_reserve`).
    private(set) var handover: ListingOfferDTO?
    /// The seller's own: every offer on it, for how many wait and for the one they accepted (`deal_items`).
    private(set) var received: [ListingOfferDTO] = []
    /// What the viewer discusses about this item, and whether that can begin (`deal_items`).
    private(set) var talks: ItemTalkList?
    private var checkoutReadFailed = false
    /// The seller is asked before it goes back on sale, and it is on its way.
    var asksToPutBack = false
    private(set) var isPuttingBack = false
    @ObservationIgnored private var reads = 0
    private var isCheckingOut = false

    init(
        listingId: String,
        api: APIClient = .shared,
        currentUserId: @escaping @MainActor () -> String? = ListingDetailViewModel.currentSignedInUserId,
        checkout: CheckoutCoordinator = CheckoutCoordinator()
    ) {
        self.listingId = listingId
        self.api = api
        self.currentUserId = currentUserId
        self.checkout = checkout
    }

    /// True when the loaded listing is owned by the currently signed-in
    /// user. Drives the dock's "Make offer" → "View offers" swap on the
    /// seller's own listing.
    public var isOwnedByMe: Bool {
        guard let ownerId = rawListing?.userId, !ownerId.isEmpty,
              let me = currentUserId(), !me.isEmpty
        else { return false }
        return ownerId == me
    }

    @MainActor
    private static func currentSignedInUserId() -> String? {
        if case let .signedIn(user) = AuthManager.shared.state {
            return user.id
        }
        return nil
    }

    public func load() async {
        state = .loading
        await read()
    }

    /// After a step of one's own, or back from a page over it: what is there stays until the answer comes.
    /// False when it brought no answer of its own.
    @discardableResult
    func refresh() async -> Bool {
        await read(silently: rawListing != nil)
    }

    @discardableResult
    private func read(silently: Bool = false) async -> Bool {
        reads += 1
        let read = reads
        do {
            let detail: ListingDetailResponse = try await api.request(ListingsEndpoints.detail(id: listingId))
            // A read that started later says more.
            guard read == reads else { return false }
            rawListing = detail.listing
            isSaved = detail.listing.userHasSaved ?? false
            checkoutReadFailed = false
            // Once it is sold, what was bought here is still told where offers have their terms.
            if !isOwnedByMe, !isSold || DealItemsFlags.shared.isOn, let viewerId = currentUserId() {
                do {
                    let response: ListingOffersResponse = try await api.request(ListingOffersEndpoints.list(listingId: listingId))
                    guard read == reads else { return false }
                    // Their own offers stay until this answer is there: a sheet that is open over the page goes by them.
                    forgetOffers()
                    acceptedOffer = response.offers.first {
                        $0.status == "accepted" && ($0.buyerId ?? $0.buyer?.id) == viewerId
                    }
                    // The server allows one open offer per buyer; a new one is refused while it stands.
                    myOffer = response.offers.first {
                        ["pending", "countered"].contains($0.status ?? "") && ($0.buyerId ?? $0.buyer?.id) == viewerId
                    }
                    if acceptedOffer == nil, myOffer == nil {
                        endedOffer = response.offers
                            .filter { ($0.buyerId ?? $0.buyer?.id) == viewerId }
                            .max { ($0.createdAt ?? "") < ($1.createdAt ?? "") }
                    }
                    // Only the server says that there is one, whatever this app knows of the switch so far.
                    handover = HandoverModel.underWay(in: response.offers)
                    if let handover { Task { await KeptHandoverCodes.bring(handover, listingId: listingId, api: api) } }
                    if let acceptedOffer {
                        checkout.reconcileListingConfirmation(userId: viewerId, listingId: listingId, offer: acceptedOffer)
                    }
                } catch {
                    if !silently { forgetOffers() }
                    checkoutReadFailed = !isSold
                }
            } else {
                forgetOffers()
            }
            rebuild()
            await readOwnHandover(read)
            await readTalks(read)
            return true
        } catch {
            guard !silently, read == reads else { return false }
            let message = (error as? APIError)?.errorDescription ?? "Couldn't load listing."
            state = .error(message: message)
            return false
        }
    }

    private func forgetOffers() {
        (acceptedOffer, myOffer, endedOffer) = (nil, nil, nil)
    }

    /// The seller's own listing: how it changes hands, and for two days what became of it.
    private func readOwnHandover(_ read: Int) async {
        guard isOwnedByMe else { return received = [] }
        guard DealItemsFlags.shared.isOn else { return (handover, received) = (nil, []) }
        let list = ListingOffersEndpoints.list(listingId: listingId)
        guard let response: ListingOffersResponse = try? await api.request(list), read == reads else { return }
        (handover, received) = (HandoverModel.underWay(in: response.offers), response.offers)
        rebuild()
    }

    /// Without an answer the page is as it was: nothing can begin, and nothing says so.
    private func readTalks(_ read: Int) async {
        guard DealItemsFlags.shared.isOn, !isOwnedByMe, currentUserId() != nil, rawListing?.item != nil else {
            talks = nil
            return
        }
        let fresh: ItemTalkList? = try? await api.request(GigTalkEndpoints.list(on: .listing(listingId)))
        guard read == reads else { return }
        talks = fresh
        rebuild()
    }

    /// The buyer's offer → `POST /api/listings/:id/offers`, the route whose offers the seller sees
    /// under "View offers". Returns `nil` on success, or the reason it wasn't sent (e.g. an offer
    /// is already pending) for the sheet to show.
    public func makeOffer(amount: Double?, message: String?) async -> String? {
        do {
            let response: ListingOfferResponse = try await api.request(
                ListingOffersEndpoints.create(
                    listingId: listingId,
                    body: CreateListingOfferBody(amount: amount, message: message)
                )
            )
            // The dock shows the sent offer at once ("Your offer $X").
            myOffer = response.offer
            rebuild()
            return nil
        } catch {
            return (error as? LocalizedError)?.errorDescription ?? "Couldn't send your offer. Please try again."
        }
    }

    /// True when the loaded listing is sold; its dock then offers "Find
    /// similar" instead of an offer.
    public var isSold: Bool {
        rawListing.map(Self.isSold) ?? false
    }

    /// The listing's public web page, the link the cover's share chip
    /// sends (as the gig detail's share does).
    public var shareURL: URL {
        URL(string: "https://pantopus.com/listing/\(listingId)") ?? AppEnvironment.current.apiBaseURL
    }

    /// Saved or taken off in the list beside this page.
    func heard(_ change: SavedChange) {
        if change.kind == "item", change.id == listingId, !isSaveInFlight { isSaved = change.saved }
    }

    /// The cover's bookmark chip. `POST /api/listings/:id/save` asks for the
    /// state it wants and answers it: the chip flips at once and settles
    /// on that answer, or flips back and returns `false` so the view can
    /// say so.
    @discardableResult
    public func toggleSave() async -> Bool {
        guard !isSaveInFlight, rawListing != nil else { return true }
        isSaveInFlight = true
        defer { isSaveInFlight = false }
        let target = !isSaved
        isSaved = target
        do {
            let response: ListingSaveResponse = try await api.request(ListingsEndpoints.save(id: listingId, saved: target))
            isSaved = response.saved ?? target
            SavedChange.tell("item", listingId, saved: isSaved)
            return true
        } catch {
            isSaved = !target
            return false
        }
    }

    /// An amount as the buyer typed it: `25.50` or, in a comma-decimal locale, `25,50`.
    static func parseOfferAmount(_ text: String, locale: Locale = .current) -> Double? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "$", with: "")
        guard !trimmed.isEmpty else { return nil }
        let formatter = NumberFormatter()
        formatter.locale = locale
        formatter.numberStyle = .decimal
        if let number = formatter.number(from: trimmed) { return number.doubleValue }
        return Double(trimmed.replacingOccurrences(of: ",", with: "."))
    }
}

extension ListingDetailViewModel {
    public var hasCheckoutAction: Bool {
        !isSold && !isOwnedByMe && (acceptedOffer != nil || checkoutReadFailed || isAwaitingConfirmation)
    }

    /// The dock asks "Do you have it?".
    var asksToConfirm: Bool {
        hasCheckoutAction && !isCheckingOut && !isAwaitingConfirmation && !checkoutReadFailed && acceptedOffer?.checkout?.confirm != nil
            // The handover's own page asks it, with what to look at first. Only a server without that page leaves it to the question.
            && acceptedOffer?.reservation == nil
    }

    /// With a card held it changes hands on a page of its own, unless the seller corrected something.
    var opensHandover: Bool {
        guard let handover, let acceptedOffer else { return false }
        return handover.id == acceptedOffer.id && acceptedOffer.view?.outdated == nil && !isCheckingOut
    }

    /// The offer under their own page: open, or accepted. One without terms keeps today's sheet.
    var ownOffer: ListingOfferDTO? {
        guard DealItemsFlags.shared.isOn, let offer = acceptedOffer ?? myOffer, offer.view != nil else { return nil }
        return offer
    }

    /// There is something to pay now, by card.
    var canPay: Bool {
        guard hasCheckoutAction, !isCheckingOut, !isAwaitingConfirmation, !checkoutReadFailed, let offer = acceptedOffer,
              offer.view?.outdated == nil, let summary = offer.checkout else { return false }
        return summary.canContinue && ["ready", "retry", "pending"].contains(summary.state)
    }

    /// While their yes is on its way, the dock says so and can't be tapped again.
    func whileConfirming<Went>(_ step: () async -> Went) async -> Went {
        isCheckingOut = true
        rebuild()
        let went = await step()
        isCheckingOut = false
        rebuild()
        return went
    }

    private var isAwaitingConfirmation: Bool {
        checkout.isListingConfirmationPending(userId: currentUserId(), listingId: listingId)
    }

    private var checkoutButton: ContentDetailDockButton? {
        if isCheckingOut { return .init(label: "Checking payment…", icon: .clock, enabled: false) }
        if isAwaitingConfirmation { return .init(label: "Check payment status", icon: .clock) }
        if checkoutReadFailed { return .init(label: "Check payment", icon: .clock) }
        guard let offer = acceptedOffer else { return nil }
        if opensHandover { return .init(label: "Go to the handover", icon: nil) }
        guard let summary = offer.checkout else { return .init(label: "Check payment", icon: .clock) }
        // Their card is held, and only their own yes charges it.
        if let confirm = summary.confirm, offer.reservation == nil { return .init(label: confirm.yes, icon: nil) }
        // The seller corrected something: they look at it before they pay.
        if offer.view?.outdated != nil { return .init(label: "Look at your offer", icon: nil) }
        if summary.canContinue, ["ready", "retry", "pending"].contains(summary.state) {
            let label = offer.reservation?.pay?.button ?? (summary.state == "retry" ? "Retry checkout" : "Continue checkout")
            return .init(label: label, icon: nil)
        }
        let label: String
        switch summary.state {
        case "authorized": label = "Payment authorized"
        case "processing": label = "Payment processing"
        case "paid": label = "Payment received"
        case "refund_pending": label = "Refund processing"
        case "partially_refunded": label = "Partially refunded"
        case "refunded": label = "Payment refunded"
        case "disputed": label = "Payment disputed"
        case "not_payable": label = "Pickup pending"
        default: return .init(label: "Check payment", icon: .clock)
        }
        return .init(label: label, icon: .clock, enabled: false)
    }

    private func rebuild() {
        guard let listing = rawListing else { return }
        state = .loaded(Self.project(
            listing,
            viewerUserId: currentUserId(),
            checkoutButton: checkoutButton,
            myOffer: myOffer,
            deal: tradedLook,
            isPuttingBack: isPuttingBack,
            tradeDock: tradeDock?.dock
        ))
    }

    /// The trade offers count with the offers of money.
    private var tradedLook: ListingDealLook {
        var look = dealLook
        if tradesWaiting > 0 { look.waiting = (look.waiting ?? 0) + tradesWaiting }
        return look
    }

    /// What the trades read beside the listing change about its page (`ListingTradesModel`).
    func tradesRead(_ accepted: ListingTradeDock?, waiting: Int) {
        guard accepted != tradeDock || waiting != tradesWaiting else { return }
        tradeDock = accepted
        tradesWaiting = waiting
        rebuild()
    }

    public enum CheckoutFeedback {
        case awaitingConfirmation
        case error(String)
    }

    public func continueCheckout() async -> CheckoutFeedback? {
        guard !isCheckingOut else { return nil }
        guard let offer = acceptedOffer, let summary = offer.checkout,
              summary.canContinue, ["ready", "retry", "pending"].contains(summary.state), !checkoutReadFailed,
              !isAwaitingConfirmation else {
            await load()
            if checkoutReadFailed || acceptedOffer?.checkout == nil || acceptedOffer?.checkout?.state == "unavailable" {
                return .error("Payment status is unavailable. Please try again.")
            }
            return isAwaitingConfirmation ? .awaitingConfirmation : nil
        }
        let checkoutUserId = currentUserId()
        isCheckingOut = true
        rebuild()
        defer {
            isCheckingOut = false
            if case .error = state {} else { rebuild() }
        }
        // A hold is no payment, and the button of its form says so.
        let paying = offer.reservation?.pay.map { CheckoutCoordinator(buttonLabel: $0.button) } ?? checkout
        let outcome = await paying.pay(CheckoutRequest(listingId: listingId, offerId: offer.id))
        switch outcome {
        case .paid:
            // The sheet result is not durable payment proof. Keep its submission
            // across screen re-entry until an authoritative status resolves it.
            if let checkoutUserId {
                checkout.markListingConfirmationPending(userId: checkoutUserId, listingId: listingId, offerId: offer.id)
            }
            await load()
            return isAwaitingConfirmation ? .awaitingConfirmation : nil
        case .canceled: return nil
        case let .declined(message), let .failed(message): return .error(message)
        }
    }
}

// MARK: - Back on sale

extension ListingDetailViewModel {
    /// The seller's own, and nobody can find it: their page has the way back.
    var isOffSale: Bool {
        isOwnedByMe && rawListing.map(Self.isOffSale) == true
    }

    /// After the seller's yes. Whatever the answer was, the page then shows what is true. Nil where there is nothing to say of it.
    func putBackOnSale() async -> ToastMessage? {
        guard isOffSale, !isPuttingBack else { return nil }
        isPuttingBack = true
        rebuild()
        var refused: APIError?
        do {
            try await api.request(ListingsEndpoints.putBackOnSale(id: listingId))
        } catch {
            refused = error as? APIError ?? .invalidResponse
        }
        let isRead = await refresh()
        isPuttingBack = false
        rebuild()
        // An answer that got lost, or the no to the second of two taps: the page says whether it went through.
        let isBack = refused == nil || isRead && rawListing?.status == "active"
        if isBack { return ToastMessage(text: "It\u{2019}s back on sale.", kind: .success) }
        // Sold meanwhile, for one: the page shows it.
        if isRead, !isOffSale { return nil }
        if let refused, refused.isPlainNo { return ToastMessage(text: refused.errorDescription ?? "", kind: .error) }
        if isRead { return ToastMessage(text: "It isn\u{2019}t back on sale yet. Try again.", kind: .error) }
        let unsure = "We couldn\u{2019}t confirm that it\u{2019}s back on sale. Check your connection and try again."
        return ToastMessage(text: unsure, kind: .error)
    }
}

// MARK: - The buyer's open offer

public extension ListingDetailViewModel {
    /// The buyer withdraws their open offer → `POST /api/listings/:id/offers/:offerId/withdraw`,
    /// as on web; the dock returns to "Make offer". Returns `nil` on success, or the reason for
    /// the sheet to show.
    func withdrawOffer() async -> String? {
        guard let offer = myOffer else { return nil }
        do {
            let _: ListingOfferResponse = try await api.request(
                ListingOffersEndpoints.withdraw(listingId: listingId, offerId: offer.id)
            )
            myOffer = nil
            rebuild()
            return nil
        } catch {
            return (error as? LocalizedError)?.errorDescription ?? "Couldn't withdraw your offer. Please try again."
        }
    }

    /// The buyer accepts the seller's counter → `POST /api/listings/:id/offers/:offerId/accept`,
    /// as web's "Accept". The listing is then held for them, so the detail reloads and the dock
    /// offers the accepted offer's checkout. Returns `nil` on success, or the reason for the
    /// sheet to show.
    func acceptCounter() async -> String? {
        guard let offer = myOffer, offer.status == "countered" else { return nil }
        do {
            let _: ListingOfferResponse = try await api.request(
                ListingOffersEndpoints.accept(listingId: listingId, offerId: offer.id)
            )
        } catch {
            return (error as? LocalizedError)?.errorDescription ?? "Couldn't accept the counter-offer. Please try again."
        }
        await load()
        return nil
    }
}
