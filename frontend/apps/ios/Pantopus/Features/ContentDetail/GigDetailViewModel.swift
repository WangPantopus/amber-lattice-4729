//
//  GigDetailViewModel.swift
//  Pantopus
//
//  Fetches `GET /api/gigs/:id` (+ `/:gigId/bids` when the viewer owns
//  the gig) and projects the result into a `ContentDetailContent` for
//  the `ContentDetailShell`. The sticky-dock primary CTA places a bid
//  via `POST /api/gigs/:gigId/bids`.
//

// swiftlint:disable file_length type_body_length

import Foundation
import Observation

@Observable
@MainActor
public final class GigDetailViewModel {
    public private(set) var state: ContentDetailState = .loading

    /// Set to true when the viewer is the gig owner — `bidsResult`
    /// is then fetched and rendered.
    public private(set) var viewerIsOwner: Bool = false

    /// Cached raw gig used by the place-bid + message flows.
    public private(set) var rawGig: GigDTO?

    /// Bookmark state for the top-bar toggle. Seeded from
    /// `viewer_has_saved` on load and flipped optimistically by
    /// `toggleSave()`.
    public private(set) var isSaved: Bool = false

    /// True while a save/unsave request is in flight — debounces taps.
    public private(set) var isSaveInFlight: Bool = false

    /// True when the signed-in viewer is the gig's assigned worker and the
    /// task is `in_progress` — the only state in which the worker can mark
    /// delivery (mirrors the backend `mark-completed` precondition and
    /// MyBids' "Mark complete" gate). Drives the dock's "Mark as done"
    /// affordance + which sheet the host presents.
    public private(set) var canMarkDelivered: Bool = false

    /// Block 3D — true when the signed-in viewer is the poster of a completed,
    /// owner-confirmed gig with an assigned worker (the `/tip` preconditions).
    /// Drives the "Send a tip" dock CTA.
    public private(set) var canTip: Bool = false

    // MARK: - Phase 5 — lifecycle state

    /// True when the signed-in viewer is the gig's assigned worker.
    public private(set) var viewerIsWorker: Bool = false

    /// Raw bids for the owner's interactive bids panel (status open).
    public private(set) var ownerBids: [GigBidDTO] = []
    public private(set) var ownerBidsReadError: String?
    public private(set) var ownerBidsRefreshing = false

    /// Ranking metadata keyed by bid id, populated only when the owner's
    /// bids came from the v2 scored-offers endpoint
    /// (`GET /api/v2/gigs/:gigId/offers`). Empty on the `/bids` fallback.
    public private(set) var offerRankings: [String: GigOfferRanking] = [:]

    /// True while the "Share live status" action is in flight — debounces
    /// the overflow item.
    public private(set) var isSharingLiveStatus = false

    // MARK: - Viewer's own bid (bidder side)

    /// The signed-in viewer's own bid on this gig, from
    /// `GET /api/gigs/:id/my-bid`. `nil` for the poster, for signed-out
    /// viewers, and for anyone who has not bid.
    public private(set) var viewerBid: BidDTO?
    /// A helper's own discussion of the terms, and whether one can begin (`GigDetailViewModel+Scope`).
    var talkList: GigTalkList?

    /// True while an update / withdraw / counter-response is in flight —
    /// debounces the "Your bid" panel buttons.
    public private(set) var viewerBidActionInFlight = false

    /// The viewer already named another price on this task: one suggestion each.
    private var viewerHasSuggested = false
    /// Pantopus reserved them for this task's poster, who hasn't paid yet.
    private(set) var viewerReservation: GigReservedForYou?
    /// The bid that was reserved while this page was open, and isn't any more.
    private(set) var endedReservation: String?
    /// `read_key` of the task as it stood when the bid's form was opened.
    @ObservationIgnored private(set) var keptReadKey: String?
    /// The same in the server's words, for a day, also for whoever opens the page only then.
    private(set) var endedWords: GigEndedReservation?

    /// `paymentHeld` from the viewer's own Need now accept, for a refresh that
    /// didn't arrive.
    private(set) var paymentHeldOnAccept: Bool?

    /// False once the screen has closed: a price the poster agreed to then waits
    /// in the list instead of opening the payment sheet over another screen.
    private var isOnScreen = true

    /// Bid id with an owner action (accept / counter / reject) in flight.
    public private(set) var bidActionInFlight: String?

    /// Instant-accept gate: `engagement_mode == "instant_accept"`, gig
    /// open, signed-in viewer who isn't the poster (gigsV2.js:64).
    public private(set) var canInstantAccept: Bool = false

    /// Lifecycle phase for the active-task strip (assigned → confirmed).
    public private(set) var activePhase: GigActivePhase?

    /// No-show affordance for either party (owner reports the worker,
    /// worker reports an unresponsive owner), gated by
    /// `GET /:gigId/no-show-check`.
    public private(set) var noShowEligible: Bool = false

    /// What a no-show report leads to in this case, in the server's words.
    private(set) var noShowConsequences: [String] = []

    /// What the helper reads about the money for the task: what they get, and whether it is held.
    private(set) var helperPayment: GigPaymentDTO?

    /// Why the chat didn't open, when the server or the network said.
    private(set) var chatFailureMessage: String?

    // MARK: - Urgent live fulfillment (RN `ActiveTaskPanel`)

    /// Latest `GET /:gigId/active-status` payload for an urgent /
    /// starts-asap task. `nil` hides the live stepper entirely (the
    /// backend 400s the route on non-urgent gigs).
    public private(set) var fulfillment: GigActiveStatusResponse?

    /// True while an `on_the_way` / `arrived` / `in_progress` advance is
    /// in flight — disables the stepper CTA.
    public private(set) var fulfillmentActionInFlight: Bool = false

    // MARK: - Phase 5b — lifecycle completers

    /// Owner's payment summary (`GET /:gigId/payment`) — `nil` hides the
    /// Payment card (no linked payment, 404, or any fetch failure).
    public private(set) var payment: GigPaymentDTO?

    /// Status chip metadata riding the payment envelope.
    public private(set) var paymentStateInfo: GigPaymentStateInfo?
    private var mayManagePayment = false

    var canOpenAssignedAuthorization: Bool {
        guard mayManagePayment, bidAcceptance.isCurrentAccount, let gig = rawGig,
              let payment, let worker = gig.acceptedBy,
              payment.id == gig.paymentId, let price = gig.price, price.isFinite,
              let amount = payment.amountTotal, abs(price * 100 - amount) < 0.001,
              // Before the start, or whenever the server says that the amount can be held again.
              payment.holdAgain != nil || (gig.status == "assigned"
                  && ["authorization_failed", "authorize_pending", "ready_to_authorize", "canceled"].contains(payment.paymentStatus ?? "")),
              GigAssignedAuthorizationTerms(payment: payment, gigId: gigId, payeeId: worker) != nil else { return false }
        return true
    }

    func makeAssignedAuthorizationViewModel() -> GigAssignedAuthorizationViewModel? {
        guard canOpenAssignedAuthorization, let actor = currentUserId, let payment,
              let worker = rawGig?.acceptedBy,
              let terms = GigAssignedAuthorizationTerms(payment: payment, gigId: gigId, payeeId: worker) else { return nil }
        let purpose: GigAssignedAuthorizationViewModel.Purpose = switch payment.holdAgain {
        case "renew": .renew
        case "again": .again(done: rawGig?.status == "completed")
        default: .first
        }
        return GigAssignedAuthorizationViewModel(gigId: gigId, actor: actor, terms: terms, api: api, checkout: checkout, purpose: purpose)
    }

    var canOpenRefunds: Bool {
        // A charged cancellation or no-show fee is not self-refundable in the app.
        guard viewerIsOwner, bidAcceptance.isCurrentAccount, let payment, payment.gigFee == nil,
              payment.gigId == gigId, payment.payerId == currentUserId,
              payment.currency?.lowercased() == "usd", let id = payment.id, UUID(uuidString: id) != nil,
              let amount = payment.amountTotal, let cents = Int(exactly: amount), cents >= 50 else { return false }
        return true
    }

    func makeRefundViewModel() -> GigRefundViewModel? {
        guard canOpenRefunds, let payment, let id = payment.id,
              let amount = payment.amountTotal, let cents = Int(exactly: amount) else { return nil }
        return GigRefundViewModel(paymentId: id, total: cents, api: api)
    }

    /// The server checks current action authority and terms before any command.
    /// A fresh sheet can recover an earlier request without repeating its mutation.
    func makeStopViewModel(action: GigStopAction) -> GigStopViewModel? {
        stopRecovery.makeModel(action: action)
    }

    func refreshAfterRefund() async {
        guard bidAcceptance.isCurrentAccount else { return }
        await refreshSilently()
    }

    /// A confirmed or canceled tip changes the payment card's Tip line, so
    /// refetch once it is terminal, as Android does on its tip receipt.
    private func refreshAfterTerminalTip() async {
        guard tipIsCurrent, tipProgress?.terminal == true, bidAcceptance.isCurrentAccount else { return }
        await refreshSilently()
    }

    /// Change orders on an assigned / in-progress gig (newest first).
    public private(set) var changeOrders: [GigChangeOrderDTO] = []

    /// The change orders have been read, so none listed means none were made.
    private(set) var changeOrdersAreKnown = false

    /// Change-order id with an approve / reject / withdraw in flight.
    public private(set) var changeOrderActionInFlight: String?

    /// Set when `GET /api/reviews/my-pending` says this gig still wants a
    /// review from the viewer. Drives the "Leave a review" CTA.
    public private(set) var pendingReview: PendingReviewDTO?

    /// Flips after a successful review POST (or a 409 "already reviewed")
    /// so the CTA renders as "Reviewed ✓".
    public private(set) var reviewSubmitted: Bool = false

    /// Realtime room subscription tasks (`gig:<eventType>` refetch loop).
    private var realtimeTasks: [Task<Void, Never>] = []
    private let roomEvents: @MainActor (String) -> AsyncStream<GigRoomEvent>
    private let emitRoom: @MainActor (_ event: String, _ gigId: String) -> Void
    private let roomConnection: @MainActor () -> AsyncStream<SocketClient.ConnectionState>

    /// Transient tip-flow status, surfaced by the view as a toast.
    public enum TipStatus: Sendable, Equatable {
        case idle
        case sending
        case succeeded
        case canceled
        case failed(message: String)
    }

    public private(set) var tipStatus: TipStatus = .idle
    private(set) var tipBusy = false
    private(set) var tipMessage = "100% goes to your helper. Charged to your card via Stripe."
    private var tipOriginal: TipOriginal?
    private var tipPreview: TipPreview?
    private var tipProgress: TipResponse?
    private var tipConflict: TipResponse?
    private var tipServerSession: String?
    private var tipMayResume = false
    private let tipStore: any SecureStore
    private let makeTipRequestId: () -> String
    private let tipIdentity: () -> GigStopViewModel.Identity?
    private let tipOpeningIdentity: GigStopViewModel.Identity?
    private static var activeTips = Set<String>()
    private var completionUploads: [DeliveryProofPhoto: String] = [:]
    private var completionAttempt: UUID?
    private var startAttempt: (id: UUID, gig: GigDTO)?

    var tipIsCurrent: Bool {
        writeIdentityIsCurrent
    }

    private var writeIdentityIsCurrent: Bool {
        tipOpeningIdentity != nil && tipOpeningIdentity?.actor == currentUserId && tipIdentity() == tipOpeningIdentity
    }

    var tipOriginalAmount: Int? {
        tipIsCurrent ? tipOriginal?.amountCents : nil
    }

    var hasTipOriginal: Bool {
        tipIsCurrent && tipOriginal != nil && tipProgress?.terminal != true
    }

    var mayChooseTip: Bool {
        tipIsCurrent && !tipBusy && tipOriginal == nil && tipPreview?.eligible == true && tipServerSession != nil
    }

    var mayContinueTip: Bool {
        tipIsCurrent && !tipBusy && hasTipOriginal && tipServerSession != nil
    }

    var mayCancelTip: Bool {
        hasTipOriginal && tipProgress?.canCancel != false
    }

    var tipActionTitle: String {
        if tipConflict != nil { return "View pending tip" }
        if tipMayResume || tipProgress?.checkout != nil { return "Continue original tip" }
        return "Check tip status"
    }

    /// The state the shell renders. While a tip original is kept and not settled, the tip dock
    /// reads "Check tip status", as on Android and web, and Start waits for a new price the helper
    /// asked for; everything else is `state` unchanged.
    public var displayState: ContentDetailState {
        let state = Self.launchScoped(state, gig: rawGig, viewerUserId: currentUserId)
        guard case let .loaded(plain) = state else { return state }
        let content = plain.topped(by: standing)
        if viewerIsWorker, newPriceIsOpen {
            return .loaded(content.replacing(dock: ContentDetailDock(
                secondary: content.dock.secondary,
                primary: ContentDetailDockButton(label: "Start task", icon: .lock, enabled: false)
            )))
        }
        if let waitingButton {
            return .loaded(content.replacing(dock: ContentDetailDock(secondary: content.dock.secondary, primary: waitingButton)))
        }
        if let dock = reservedDock(content.dock) ?? talkDock(content.dock) { return .loaded(content.replacing(dock: dock)) }
        guard hasTipOriginal, content.dock.primary == Self.tipDock.primary else { return .loaded(content) }
        return .loaded(content.replacing(dock: ContentDetailDock(
            secondary: content.dock.secondary,
            primary: ContentDetailDockButton(label: "Check tip status", icon: .handCoins)
        )))
    }

    private var tipScope: String {
        "gig-tip-original-v1|\(tipOpeningIdentity?.origin ?? "")|\(currentUserId ?? "")|\(gigId)"
    }

    // MARK: - Structured Q&A

    public private(set) var questions: [GigQuestionDTO] = []
    public private(set) var questionsLoading = false
    /// The last questions read failed; what's shown (if anything) is older.
    public private(set) var questionsLoadFailed = false
    public var newQuestionText = ""
    public var answeringQuestionId: String?
    public var answerDraftText = ""
    /// A question or an answer is typed and not sent.
    var holdsUnsentWords: Bool {
        [newQuestionText, answerDraftText].contains { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    public private(set) var questionSubmitting = false
    public private(set) var answerSubmitting = false
    /// Id of the question whose upvote / pin / delete round-trip is in
    /// flight — disables that row's action strip.
    public private(set) var questionActionInFlight: String?

    public var canAskQuestion: Bool {
        Self.currentSignedInUserId() != nil && !viewerIsOwner
            && ["open", "assigned", "in_progress"].contains(rawGig?.status ?? "")
    }

    /// Pinned answers render in their own block above the thread, exactly
    /// like RN's `QASection` (`pinnedQuestions`).
    public var pinnedQuestions: [GigQuestionDTO] {
        questions.filter { ($0.isPinned ?? false) && $0.isAnswered }
    }

    /// Everything the pinned block doesn't already show.
    public var unpinnedQuestions: [GigQuestionDTO] {
        questions.filter { !(($0.isPinned ?? false) && $0.isAnswered) }
    }

    /// The viewer asked this question, so they may delete it (the poster
    /// may delete any — `backend/routes/gigs.js:7638`).
    public func viewerAskedQuestion(_ question: GigQuestionDTO) -> Bool {
        guard let me = currentUserId, !me.isEmpty, let asker = question.asker?.id else { return false }
        return asker == me
    }

    /// Delete gate — asker or gig poster.
    public func canDeleteQuestion(_ question: GigQuestionDTO) -> Bool {
        viewerIsOwner || viewerAskedQuestion(question)
    }

    /// Pin gate — poster only, and only once the question is answered
    /// (an unanswered pin has nothing to surface).
    public func canPinQuestion(_ question: GigQuestionDTO) -> Bool {
        viewerIsOwner && question.isAnswered
    }

    /// Your own insights for this task: one you posted has its page; one you did is among the tasks you did.
    var insightsPath: String? {
        guard let me = currentUserId, !me.isEmpty, let gig = rawGig else { return nil }
        if gig.userId == me { return "task/\(gigId)" }
        return gig.acceptedBy == me ? "tasks?view=did" : nil
    }

    /// Upvote gate — any signed-in viewer.
    public var canUpvoteQuestion: Bool {
        currentUserId != nil
    }

    let gigId: String
    let api: APIClient
    private let uploader: MultipartUploader
    private let checkout: CheckoutCoordinator
    let stopRecovery: GigStopRecoveryEntry
    private let bidAcceptance: GigBidAcceptanceCoordinator
    private let currentUserId: String?
    /// Phase 6b — lock-screen Live Activity driver. The default real
    /// controller no-ops in tests / previews; tests inject a recorder.
    private let liveActivity: any GigLiveActivityControlling

    init(
        gigId: String,
        api: APIClient = .shared,
        uploader: MultipartUploader = .shared,
        checkout: CheckoutCoordinator = CheckoutCoordinator(),
        bidAcceptance: GigBidAcceptanceCoordinator? = nil,
        currentUserId: String? = GigDetailViewModel.currentSignedInUserId(),
        stopStore: any PendingGigStopStoring = PendingGigStopStore(),
        stopIdentity: (() -> GigStopViewModel.Identity?)? = nil,
        tipStore: any SecureStore = KeychainStore(service: "app.pantopus.ios.pending-gig-tip"),
        tipIdentity: (() -> GigStopViewModel.Identity?)? = nil,
        makeTipRequestId: @escaping () -> String = { UUID().uuidString.lowercased() },
        liveActivity: any GigLiveActivityControlling = GigLiveActivityController.shared,
        roomEvents: @escaping @MainActor (String) -> AsyncStream<GigRoomEvent> = { name in
            SocketClient.shared.events(named: name, as: GigRoomEvent.self)
        },
        emitRoom: @escaping @MainActor (String, String) -> Void = GigRoomPlace().say,
        roomConnection: @escaping @MainActor () -> AsyncStream<SocketClient.ConnectionState> = {
            SocketClient.shared.connectionStates()
        }
    ) {
        self.gigId = gigId
        self.api = api
        self.uploader = uploader
        self.checkout = checkout
        self.bidAcceptance = bidAcceptance ?? GigBidAcceptanceCoordinator(api: api, checkout: checkout)
        self.currentUserId = currentUserId
        self.tipStore = tipStore
        self.makeTipRequestId = makeTipRequestId
        let resolveTipIdentity = tipIdentity ?? { GigStopViewModel.currentIdentity(api: api) }
        self.tipIdentity = resolveTipIdentity
        tipOpeningIdentity = resolveTipIdentity()
        stopRecovery = GigStopRecoveryEntry(gig: gigId, actor: currentUserId, api: api, store: stopStore, identity: stopIdentity)
        self.liveActivity = liveActivity
        self.roomEvents = roomEvents
        self.emitRoom = emitRoom
        self.roomConnection = roomConnection
    }

    /// The signed-in user id, or `nil` when signed out. Mirrors
    /// `ListingDetailViewModel.currentSignedInUserId`.
    static func currentSignedInUserId() -> String? {
        if case let .signedIn(user) = AuthManager.shared.state {
            return user.id
        }
        return nil
    }

    private var readID = UUID()
    private var foregroundID = UUID()
    private var away = false
    private(set) var assignmentPending = false
    private(set) var proofSession = UUID().uuidString

    /// Keep the picker draft while the assignment is unknown, but hide the worker's
    /// private details and invalidate reads and upload callbacks from before the pause.
    func suspendAssignment() {
        guard !away, viewerIsWorker || rawGig == nil else { return }
        startAttempt = nil
        away = true
        foregroundID = UUID()
        ownerBidsRefreshing = false
        readID = UUID()
        assignmentPending = true
        state = .loading
        fulfillment = nil
        canMarkDelivered = false
    }

    func resumeAssignment() -> Bool {
        guard away else { return false }
        away = false
        return true
    }

    private func endAssignment() {
        retireDeliveryProof()
        proofSession = UUID().uuidString
        fulfillment = nil
        noShowEligible = false
        noShowConsequences = []
        canMarkDelivered = false
    }

    var assignmentIdentityChanged: Bool {
        (viewerIsWorker || assignmentPending) && tipOpeningIdentity != nil && !writeIdentityIsCurrent
    }

    func retireAssignment() {
        readID = UUID()
        ownerBidsRefreshing = false
        startAttempt = nil
        endAssignment()
        rawGig = nil
        viewerIsWorker = false
        assignmentPending = true
        state = .error(message: "Your account changed. Reopen the task to continue.")
    }

    private func checkAssignment(_ gig: GigDTO) throws {
        guard gig.id == gigId else { throw APIError.invalidResponse }
        if assignmentIdentityChanged { throw APIError.unauthorized }
        if viewerIsWorker, let previous = rawGig,
           !Self.matchesStartAssignment(gig, previous)
           || (assignmentPending && previous.acceptedAt == nil)
           || (previous.status == "assigned" && previous.scheduledStart != gig.scheduledStart)
           || (previous.status == "in_progress" && gig.status == "assigned")
           || (previous.startedAt != nil && gig.startedAt != previous.startedAt)
           || gig.words?.photoRequired != previous.words?.photoRequired
           || !["assigned", "in_progress", "completed"].contains(gig.status ?? "") {
            endAssignment()
            state = .loading
        }
        if let original = startAttempt?.gig,
           !Self.matchesStartAssignment(gig, original)
           || !["assigned", "in_progress"].contains(gig.status ?? "") {
            startAttempt = nil
        }
        assignmentPending = false
    }

    private func shouldShow(_ error: any Error, silently: Bool) -> Bool {
        if viewerIsWorker, let refusal = error as? APIError {
            switch refusal {
            case .forbidden, .notFound, .unauthorized:
                endAssignment()
                rawGig = nil
                viewerIsWorker = false
                assignmentPending = true
            default: break
            }
        }
        if case .loading = state { return true }
        return !silently || assignmentPending
    }

    public func load() async {
        stopRecovery.refresh()
        state = .loading
        await fetch(silently: false)
    }

    /// Realtime / post-mutation refetch — keeps the current frame on
    /// screen (no skeleton) and swallows errors.
    public func refreshSilently(whileCurrent: () -> Bool = { true }) async {
        guard whileCurrent() else { return }
        stopRecovery.refresh()
        await fetch(silently: true, whileCurrent: whileCurrent)
    }

    public func retryOwnerBids() async {
        guard !ownerBidsRefreshing else { return }
        await refreshSilently()
    }

    private func finishRead(_ request: UUID) {
        if readID == request { ownerBidsRefreshing = false }
    }

    private func fetch(silently: Bool, whileCurrent permitted: () -> Bool = { true }) async {
        guard permitted(), !away else { return }
        let request = UUID()
        readID = request
        func whileCurrent() -> Bool {
            readID == request && permitted()
        }
        ownerBidsRefreshing = true
        defer { finishRead(request) }
        do {
            let detail: GigDetailResponse = try await api.request(GigsEndpoints.detail(id: gigId))
            guard whileCurrent() else { return }
            try checkAssignment(detail.gig)
            // Replacing an assignment retires its pending Start. Finish with a
            // fresh read independent of that action, even when it can no longer report success.
            guard permitted() else {
                await load()
                return
            }
            rawGig = detail.gig
            isSaved = detail.gig.savedByUser ?? false
            viewerIsOwner = currentUserId != nil && detail.gig.userId == currentUserId
            viewerIsWorker = currentUserId != nil && detail.gig.acceptedBy == currentUserId
            canMarkDelivered = Self.viewerCanMarkDelivered(gig: detail.gig, currentUserId: currentUserId)
            canTip = Self.viewerCanTip(gig: detail.gig, viewerIsOwner: viewerIsOwner) || (tipIsCurrent && (try? readStoredTip()) != nil)
            if !canTip {
                let historical = await hasHistoricalTipEntry(gig: detail.gig)
                guard whileCurrent() else { return }
                canTip = historical
            }
            canInstantAccept = Self.viewerCanInstantAccept(
                gig: detail.gig,
                viewerIsOwner: viewerIsOwner,
                signedIn: currentUserId != nil
            )
            activePhase = Self.activePhase(for: detail.gig)
            syncWorkerReminderCooldown(from: detail.gig)
            var bids: [GigBidDTO] = []
            if viewerIsOwner {
                bids = await fetchOwnerBids(gig: detail.gig)
            } else {
                offerRankings = [:]
                ownerBidsReadError = nil
            }
            guard whileCurrent() else { return }
            ownerBids = viewerIsOwner ? bids : []
            // Phase 6b — reconcile the lock-screen Live Activity on every
            // fetch (load, post-mutation refresh, gig:* room events): start
            // once assigned, update on phase changes, end on terminal states.
            liveActivity.sync(
                gig: detail.gig,
                isParticipant: viewerIsOwner || viewerIsWorker,
                workerName: bids.first { $0.userId == detail.gig.acceptedBy }?.bidder?.resolvedDisplayName
            )
            state = .loaded(projection(gig: detail.gig, bids: bids))
            await loadQuestions(whileCurrent: whileCurrent)
            guard whileCurrent() else { return }
            // Bidder side — does the viewer already have a bid here? A
            // best-effort follow-up like the lifecycle extras below; it
            // re-projects so the dock flips "Place bid" → "Update bid" and
            // the "Your bid" panel appears, and back once the poster passed.
            await loadViewerBid(whileCurrent: whileCurrent)
            await loadTalks(whileCurrent: whileCurrent)
            guard whileCurrent() else { return }
            if !viewerIsOwner {
                state = .loaded(projection(gig: detail.gig, bids: bids))
            }
            await loadLifecycleExtras(gig: detail.gig, whileCurrent: whileCurrent)
        } catch {
            guard whileCurrent(), shouldShow(error, silently: silently) else { return }
            let message = (error as? APIError)?.errorDescription ?? "Couldn't load gig."
            state = .error(message: message)
        }
    }

    /// The page for this gig as the viewer stands to it now.
    private func projection(gig: GigDTO, bids: [GigBidDTO]) -> ContentDetailContent {
        Self.project(
            gig: gig,
            bids: bids,
            canMarkDelivered: canMarkDelivered,
            canTip: canTip,
            viewerUserId: currentUserId,
            canInstantAccept: canInstantAccept,
            suppressBidsModule: Self.ownerPanelHandlesBids(gig: gig, viewerIsOwner: viewerIsOwner),
            viewerCanUpdateBid: viewerCanEditBid,
            ownerBidsUnavailable: viewerIsOwner && ownerBidsReadError != nil,
            // `pending_payment`: the poster picked it and is on the payment step.
            viewerOffer: viewerHasActiveBid || viewerBid?.status == "pending_payment" ? viewerBid : nil,
            viewerHasSuggested: viewerHasSuggested
        )
    }

    // MARK: - Owner bids (v2 scored offers, with a `/bids` fallback)

    /// Engagement modes whose owner surface RN drives from the **v2
    /// scored-offers** endpoint rather than the plain bids list
    /// (`gig-v2/[id].tsx:105`).
    static let scoredOfferModes: Set<String> = ["curated_offers", "quotes"]

    /// True when this gig's owner surface should ask for ranked offers. On a set price the plain list
    /// comes in the same order and also carries each helper's distance.
    static func usesScoredOffers(gig: GigDTO) -> Bool {
        gig.priceStyle != .setPrice && scoredOfferModes.contains((gig.engagementMode ?? "").lowercased())
    }

    /// Owner bid list. For `curated_offers` / `quotes` gigs this first
    /// tries `GET /api/v2/gigs/:gigId/offers` (ranked + trust capsules,
    /// `offersV2.js:47`) and keeps the server's ordering; on **any**
    /// failure — 403, 404, decode — it falls back to
    /// `GET /api/gigs/:gigId/bids`, exactly like RN.
    private func fetchOwnerBids(gig: GigDTO) async -> [GigBidDTO] {
        if Self.usesScoredOffers(gig: gig),
           let scored: GigScoredOffersResponse = try? await api.request(
               GigsV2Endpoints.scoredOffers(gigId: gigId)
           ) {
            // A ranking compares the whole list. Older servers can recommend someone even with missing counts.
            let bids = scored.offers.map(\.asBid)
            let countsKnown = bids.allSatisfy { $0.helperHistory.gigsCompleted != nil }
            offerRankings = Dictionary(
                uniqueKeysWithValues: scored.offers.map { offer in
                    (
                        offer.id,
                        GigOfferRanking(
                            matchScore: countsKnown ? offer.matchScore : nil,
                            matchRank: countsKnown ? offer.matchRank : nil,
                            isRecommended: countsKnown && offer.isRecommended == true,
                            averageRating: offer.trustCapsule?.averageRating,
                            reviewCount: offer.trustCapsule?.reviewCount,
                            gigsCompleted: offer.bidder?.gigsCompleted,
                            paidTaskCount: offer.bidder?.paidTaskCount,
                            bidderIsNew: offer.bidderIsNew
                        )
                    )
                }
            )
            ownerBidsReadError = nil
            return bids
        }
        guard let bidsResponse: GigBidsResponse = try? await api.request(GigsEndpoints.bids(gigId: gigId)) else {
            offerRankings = [:]
            ownerBidsReadError = gig.priceStyle == .setPrice
                ? "Couldn't load offers. Please try again."
                : "Couldn't load bids. Please try again."
            return ownerBids
        }
        offerRankings = [:]
        ownerBidsReadError = nil
        return bidsResponse.bids
    }

    // MARK: - Share live status

    /// Poster or assigned helper on a live task can mint a public status
    /// link (`gigsV2.js:244` gates on `user_id` / `accepted_by`; RN only
    /// renders the affordance while the task is assigned / in progress —
    /// `components/gig-detail-v2/ETATracker.tsx:57`).
    public var canShareLiveStatus: Bool {
        guard viewerIsOwner || viewerIsWorker, let gig = rawGig else { return false }
        return ["assigned", "in_progress"].contains((gig.status ?? "").lowercased())
    }

    /// Result of minting a live-status link. The view copies `url` to the
    /// pasteboard and toasts, mirroring RN's clipboard-only share.
    public enum ShareLiveStatusOutcome: Sendable, Equatable {
        case succeeded(url: String)
        case failed(message: String)
    }

    /// `POST /api/gigs/:gigId/share-status` — mint (or re-mint) the
    /// 24-hour public status link for this task.
    public func shareLiveStatus() async -> ShareLiveStatusOutcome {
        guard canShareLiveStatus else {
            return .failed(message: "This task doesn't have a live status to share.")
        }
        guard !isSharingLiveStatus else { return .failed(message: "Still working on the last link…") }
        isSharingLiveStatus = true
        defer { isSharingLiveStatus = false }
        do {
            let response: GigShareStatusResponse = try await api.request(
                GigsV2Endpoints.shareStatus(gigId: gigId)
            )
            return .succeeded(url: response.shareUrl)
        } catch {
            let message = (error as? APIError)?.errorDescription ?? "Couldn't create a status link."
            return .failed(message: message)
        }
    }

    // MARK: - Viewer's own bid

    /// Load the signed-in viewer's own bid on this gig.
    ///
    /// `GET /api/gigs/:id/my-bid` (gigs.js:7882) is the source of truth for
    /// *existence*, but its column list omits the counter fields, so a
    /// `countered` bid is enriched from `GET /api/gigs/my-bids`
    /// (gigs.js:1452) — which carries `counter_amount` / `counter_status`.
    /// A *failed* my-bid call also falls back to `/my-bids` (mirrors RN
    /// `BidPanel.fetchMyBid`, BidPanel.tsx:110); a successful `bid: null`
    /// is authoritative, so the common "hasn't bid" case stays one request.
    private func loadViewerBid(whileCurrent: () -> Bool = { true }) async {
        guard whileCurrent() else { return }
        guard currentUserId != nil, !viewerIsOwner else {
            viewerBid = nil
            viewerHasSuggested = false
            (viewerReservation, endedWords) = (nil, nil)
            return
        }
        var bid: BidDTO?
        var suggested = false
        var (reservation, ended): (GigReservedForYou?, GigEndedReservation?)
        var resolved = false
        do {
            let response: GigMyBidResponse = try await api.request(GigViewerBidEndpoints.myBid(gigId: gigId))
            bid = response.bid
            (reservation, ended) = (response.reservation, response.endedReservation)
            suggested = response.priceSuggested ?? (bid?.isSuggestedPrice == true)
            resolved = true
        } catch {
            resolved = false
        }
        guard whileCurrent() else { return }
        let needsCounterFields = (bid?.status ?? "").lowercased() == "countered"
        if !resolved || needsCounterFields {
            if let mine: MyBidsResponse = try? await api.request(OffersEndpoints.myBids(limit: Self.myBidsLookupLimit)),
               let match = mine.bids.first(where: { $0.gigId == gigId }) {
                // The list doesn't say what the bid covers or what a counter also asks for: the first answer does.
                bid = match.withScope(of: bid)
                suggested = suggested || match.isSuggestedPrice
            }
        }
        guard whileCurrent() else { return }
        viewerBid = bid
        viewerHasSuggested = suggested
        // Unread, what was said of it stays until the next answer.
        guard resolved else { return }
        if viewerReservation != nil, reservation == nil { endedReservation = bid?.id }
        (viewerReservation, endedWords) = (reservation, ended)
    }

    /// Page size for the `/my-bids` enrichment fallback. Mirrors RN's
    /// `getMyBids({ limit: 200 })` (BidPanel.tsx:111).
    static let myBidsLookupLimit = 200

    /// True when the viewer has a bid still live on this gig (`pending`,
    /// `countered`, or `accepted`). Withdrawn / rejected / expired bids
    /// leave the screen on its normal "Place bid" path.
    public var viewerHasActiveBid: Bool {
        guard let status = viewerBid?.status?.lowercased() else { return false }
        return ViewerBidStatus.active.contains(status)
    }

    /// True when the viewer's bid can still be edited or withdrawn: gig
    /// still `open` and the bid `pending` / `countered` — exactly the
    /// backend's own preconditions (gigs.js:4166, gigs.js:5440).
    public var viewerCanEditBid: Bool {
        guard let gig = rawGig, (gig.status ?? "").lowercased() == "open" else { return false }
        guard let status = viewerBid?.status?.lowercased() else { return false }
        return ViewerBidStatus.mutable.contains(status)
    }

    /// True when the poster sent a counter-offer the viewer has not
    /// answered yet — surfaces Accept / Decline instead of Update /
    /// Withdraw.
    public var viewerHasPendingCounter: Bool {
        (viewerBid?.status ?? "").lowercased() == "countered"
            && viewerBid?.counterStatus == "pending"
            && viewerBid?.counterAmount != nil
    }

    /// The "Your bid" panel renders whenever a non-owner viewer has a live
    /// bid on this gig. Suppressed once they became the assigned worker —
    /// the active-task panel owns that surface (mirrors RN's `!isWorker`
    /// guard, BidPanel.tsx:540).
    public var showViewerBidPanel: Bool {
        !viewerIsOwner && !viewerIsWorker && (viewerHasActiveBid || viewerIsBeingPaidFor)
    }

    /// Conditional follow-up fetches: either party's no-show eligibility
    /// on an active task, the owner's payment summary once assigned+,
    /// the change-order list, and the viewer's pending-review row once
    /// the gig completes. All best-effort — failures just hide
    /// affordances.
    private func loadLifecycleExtras(gig: GigDTO, whileCurrent: () -> Bool = { true }) async {
        guard whileCurrent() else { return }
        let status = (gig.status ?? "").lowercased()
        // The backend gates `/report-no-show` for both parties: poster →
        // worker no-show, worker → unresponsive poster (gigs.js:7722).
        if viewerIsOwner || viewerIsWorker, ["assigned", "in_progress"].contains(status) {
            let check: NoShowCheckResponse? = try? await api.request(GigsEndpoints.noShowCheck(gigId: gigId))
            guard whileCurrent() else { return }
            noShowEligible = check?.canReport ?? false
            noShowConsequences = check?.consequences ?? []
        } else {
            noShowEligible = false
        }
        await loadPayment(gig: gig, status: status, whileCurrent: whileCurrent)
        guard whileCurrent() else { return }
        await loadChangeOrders(status: status, whileCurrent: whileCurrent)
        guard whileCurrent() else { return }
        await loadFulfillment(gig: gig, status: status, whileCurrent: whileCurrent)
        guard whileCurrent() else { return }
        if status == "completed", viewerIsOwner || viewerIsWorker, !reviewSubmitted {
            if let response: MyPendingReviewsResponse = try? await api.request(ReviewsEndpoints.myPending()) {
                guard whileCurrent() else { return }
                pendingReview = response.pending.first { $0.gigId == gigId }
                // The gig is completed but no longer pending → the viewer
                // already reviewed it.
                if pendingReview == nil { reviewSubmitted = true }
            }
        }
    }

    /// Live fulfillment status for an urgent / starts-asap task, both
    /// roles, while the task is assigned or in progress. The backend
    /// 400s the route on non-urgent gigs and 403s non-participants, so a
    /// failure just hides the stepper. Mirrors RN's
    /// `ActiveTaskPanel` mount fetch (`ActiveTaskPanel.tsx:114`).
    private func loadFulfillment(gig: GigDTO, status: String, whileCurrent: () -> Bool = { true }) async {
        guard whileCurrent() else { return }
        guard Self.gigUsesLiveFulfillment(gig: gig),
              viewerIsOwner || viewerIsWorker,
              ["assigned", "in_progress"].contains(status) else {
            fulfillment = nil
            return
        }
        let response: GigActiveStatusResponse? = try? await api.request(GigOwnerActionsEndpoints.activeStatus(gigId: gigId))
        guard whileCurrent() else { return }
        fulfillment = response
    }

    /// The backend's own gate on `/status` + `/active-status`:
    /// `is_urgent || starts_asap` (`gigs.js:8703`).
    static func gigUsesLiveFulfillment(gig: GigDTO) -> Bool {
        gig.isUrgent == true || gig.startsAsap == true
    }

    /// Owner's Payment card data — fetched once a bid was accepted /
    /// the gig is assigned+ (gigs.js:8440). Silent-hide on 404/failure.
    private func loadPayment(gig: GigDTO, status: String, whileCurrent: () -> Bool = { true }) async {
        guard whileCurrent() else { return }
        let assignedPlus = ["assigned", "in_progress", "completed"].contains(status)
            || !(gig.acceptedBy ?? "").isEmpty
        mayManagePayment = false
        await loadHelperPayment(gig: gig, status: status, whileCurrent: whileCurrent)
        guard whileCurrent() else { return }
        // The endpoint verifies current poster/business-manager access. A
        // worker's redacted response never grants authorization controls.
        guard currentUserId != nil, !viewerIsWorker, assignedPlus, bidAcceptance.isCurrentAccount else {
            payment = nil
            paymentStateInfo = nil
            return
        }
        let response: GigPaymentResponse? = try? await api.request(GigsEndpoints.payment(gigId: gigId))
        guard whileCurrent() else { return }
        guard bidAcceptance.isCurrentAccount else { payment = nil
            paymentStateInfo = nil
            return
        }
        payment = response?.payment
        paymentStateInfo = response?.stateInfo
        mayManagePayment = payment?.gigId == gigId && payment?.payerId == gig.userId
            && payment?.payeeId != currentUserId && payment != nil
    }

    /// The helper reads the same receipt without its payment controls: what they get, and whether the money is held.
    private func loadHelperPayment(gig: GigDTO, status: String, whileCurrent: () -> Bool) async {
        guard viewerIsWorker, gig.paymentId != nil, ["assigned", "in_progress", "completed"].contains(status) else {
            helperPayment = nil
            return
        }
        let response: GigPaymentResponse? = try? await api.request(GigsEndpoints.payment(gigId: gigId))
        guard whileCurrent() else { return }
        helperPayment = response?.payment.flatMap { $0.gigId == gigId && $0.gigFee == nil ? $0 : nil }
    }

    /// Change orders — both roles, while the gig is assigned /
    /// in_progress (the create route's precondition, gigs.js:6691).
    private func loadChangeOrders(status: String, whileCurrent: () -> Bool = { true }) async {
        guard whileCurrent() else { return }
        guard viewerIsOwner || viewerIsWorker, ["assigned", "in_progress"].contains(status) else {
            changeOrders = []
            changeOrdersAreKnown = false
            return
        }
        let response: GigChangeOrdersResponse? = try? await api.request(GigsEndpoints.changeOrders(gigId: gigId))
        guard whileCurrent() else { return }
        // A new time has its own card.
        changeOrders = (response?.changeOrders ?? []).filter { $0.type != "new_time" }
        changeOrdersAreKnown = response != nil
    }

    /// Saved or taken off in the list beside this page.
    func heard(_ change: SavedChange) {
        if change.kind == "task", change.id == gigId, !isSaveInFlight { isSaved = change.saved }
    }

    /// Bookmark toggle (work item C). Optimistic: flip `isSaved`
    /// immediately, then `POST /api/gigs/:id/save` (or `DELETE` to
    /// unsave). On failure the flip reverts and the method returns
    /// `false` so the view can toast. Taps are debounced while a
    /// request is in flight.
    @discardableResult
    public func toggleSave() async -> Bool {
        guard !isSaveInFlight, let gig = rawGig else { return true }
        isSaveInFlight = true
        defer { isSaveInFlight = false }
        let target = !isSaved
        isSaved = target
        do {
            let endpoint = target
                ? GigsEndpoints.save(id: gig.id)
                : GigsEndpoints.unsave(id: gig.id)
            _ = try await api.request(endpoint, as: EmptyResponse.self)
            SavedChange.tell("task", gigId, saved: target)
            return true
        } catch {
            isSaved = !target
            return false
        }
    }

    /// The worker self-completion gate: signed-in viewer is the assigned
    /// worker (`accepted_by`) and the task is `in_progress`.
    static func viewerCanMarkDelivered(gig: GigDTO, currentUserId: String?) -> Bool {
        guard let me = currentUserId, !me.isEmpty,
              let worker = gig.acceptedBy, worker == me else { return false }
        return (gig.status ?? "").lowercased() == "in_progress"
    }

    /// The tip gate (Block 3D): the poster, on a completed + owner-confirmed gig
    /// with an assigned worker. Mirrors the `/tip` route's preconditions.
    static func viewerCanTip(gig: GigDTO, viewerIsOwner: Bool) -> Bool {
        guard viewerIsOwner else { return false }
        guard let worker = gig.acceptedBy, !worker.isEmpty else { return false }
        guard (gig.status ?? "").lowercased() == "completed" else { return false }
        return (gig.ownerConfirmedAt ?? "").isEmpty == false
    }

    /// Current terms gate a new tip, but cannot hide an already-existing payment
    /// from its original payer on a fresh install. This reads local eligibility only.
    private func hasHistoricalTipEntry(gig: GigDTO) async -> Bool {
        guard tipIsCurrent, currentUserId == gig.userId, gig.status?.lowercased() == "completed" else { return false }
        guard let preview = try? await readTipPreview(), tipIsCurrent,
              rawGig?.userId == currentUserId, rawGig?.status?.lowercased() == "completed" else { return false }
        return preview.activeRequestId != nil || preview.legacyPaymentId != nil
    }

    /// The instant-accept gate: `engagement_mode == "instant_accept"`,
    /// gig still `open`, signed-in viewer ≠ owner (gigsV2.js:64).
    static func viewerCanInstantAccept(gig: GigDTO, viewerIsOwner: Bool, signedIn: Bool) -> Bool {
        guard signedIn, !viewerIsOwner else { return false }
        guard gig.engagementMode == "instant_accept" else { return false }
        return (gig.status ?? "").lowercased() == "open"
    }

    /// Lifecycle phase for the active-task strip. `nil` outside the
    /// assigned → confirmed window (open / cancelled gigs).
    static func activePhase(for gig: GigDTO) -> GigActivePhase? {
        switch (gig.status ?? "").lowercased() {
        case "assigned": .assigned
        case "in_progress": .inProgress
        case "completed":
            (gig.ownerConfirmedAt ?? "").isEmpty ? .markedDone : .confirmed
        default: nil
        }
    }

    /// True when the owner's interactive bids panel replaces the
    /// read-only `.bids` module (open gigs only — awarded states keep
    /// the winner/dimmed module).
    static func ownerPanelHandlesBids(gig: GigDTO, viewerIsOwner: Bool) -> Bool {
        viewerIsOwner && (gig.status ?? "").lowercased() == "open"
    }

    /// "I'm on it" gate — assigned worker, before ack and before start
    /// (`/worker-ack` preconditions, gigs.js:5840).
    public var showWorkerAck: Bool {
        guard viewerIsWorker, let gig = rawGig else { return false }
        return (gig.status ?? "").lowercased() == "assigned"
            && (gig.workerAckStatus ?? "").isEmpty
            && (gig.startedAt ?? "").isEmpty
    }

    /// "Running late" gate — assigned worker, before start, not already
    /// flagged late. Unlike `showWorkerAck` it stays available after an
    /// "I'm on it" (the backend lets the worker re-ack, gigs.js:5838).
    public var canReportRunningLate: Bool {
        guard viewerIsWorker, let gig = rawGig else { return false }
        return (gig.status ?? "").lowercased() == "assigned"
            && (gig.startedAt ?? "").isEmpty
            && gig.workerAckStatus != "running_late"
    }

    /// "Running ~X min late" badge copy for the phase strip — shown to
    /// both roles while the late ack stands on an active task.
    public var runningLateLabel: String? {
        guard let gig = rawGig, gig.workerAckStatus == "running_late" else { return nil }
        guard ["assigned", "in_progress"].contains((gig.status ?? "").lowercased()) else { return nil }
        if let eta = gig.workerAckEtaMinutes, eta > 0 {
            return "Running ~\(eta) min late"
        }
        return "Running late"
    }

    // MARK: - "Remind worker" (RN `handleRemindWorker`)

    /// Server-side cooldown between two reminders
    /// (`GIG_START_REMINDER_COOLDOWN_MS`, gigs.js:48).
    static let workerReminderCooldown: TimeInterval = 15 * 60

    /// End of the local cooldown window. Seeded from the gig's
    /// `last_worker_reminder_at` and refreshed from the POST's `sent_at`
    /// (or a 429's `next_allowed_at`).
    public private(set) var workerReminderCooldownEnds: Date?

    /// "Remind worker" gate — poster, gig still `assigned`, a worker is
    /// attached, and work hasn't started. Mirrors the route's
    /// preconditions (`backend/routes/gigs.js:5753-5766`).
    public var canRemindWorker: Bool {
        guard viewerIsOwner, let gig = rawGig else { return false }
        guard (gig.status ?? "").lowercased() == "assigned" else { return false }
        guard !(gig.acceptedBy ?? "").isEmpty else { return false }
        return (gig.startedAt ?? "").isEmpty
    }

    /// `"Sent · retry in 12m"` while the cooldown stands, else `nil`.
    /// Mirrors RN's `formatCooldownRemaining`.
    public var workerReminderCooldownLabel: String? {
        guard let ends = workerReminderCooldownEnds else { return nil }
        return Self.cooldownRemaining(until: ends, now: Date()).map { "Sent · retry in \($0)" }
    }

    /// `"12m"` / `"1h 5m"` / `"2h"` — `nil` once the window has passed.
    static func cooldownRemaining(until end: Date, now: Date) -> String? {
        let seconds = end.timeIntervalSince(now)
        guard seconds > 0 else { return nil }
        let totalMinutes = Int((seconds / 60).rounded(.up))
        if totalMinutes < 60 { return "\(totalMinutes)m" }
        let hours = totalMinutes / 60
        let minutes = totalMinutes % 60
        return minutes > 0 ? "\(hours)h \(minutes)m" : "\(hours)h"
    }

    /// Re-seed the cooldown from a freshly-loaded gig row.
    func syncWorkerReminderCooldown(from gig: GigDTO) {
        guard let sent = Self.parseTimestamp(gig.lastWorkerReminderAt) else {
            workerReminderCooldownEnds = nil
            return
        }
        let ends = sent.addingTimeInterval(Self.workerReminderCooldown)
        workerReminderCooldownEnds = ends > Date() ? ends : nil
    }

    /// Poster nudges the assigned worker — `POST .../remind-worker`
    /// (gigs.js:5734). A 429 carries `next_allowed_at`, which we adopt so
    /// the button reports the real server window instead of guessing.
    /// Returns the success/error string for the toast.
    /// Outcome of a "Remind worker" nudge. Not `Result<String, String>` —
    /// `String` does not conform to `Error`, so the failure payload needs its
    /// own case. Both cases carry the copy the toast shows verbatim.
    enum RemindWorkerOutcome {
        case success(String)
        case failure(String)
    }

    @discardableResult
    func remindWorker() async -> RemindWorkerOutcome {
        guard canRemindWorker else {
            return .failure("You can only remind the worker before work starts.")
        }
        if let ends = workerReminderCooldownEnds,
           let remaining = Self.cooldownRemaining(until: ends, now: Date()) {
            return .failure("A reminder was already sent. Try again in \(remaining).")
        }
        do {
            let response: GigStartReminderResponse = try await api.request(
                GigExtrasEndpoints.remindWorker(gigId: gigId)
            )
            if let sent = Self.parseTimestamp(response.sentAt) {
                workerReminderCooldownEnds = sent.addingTimeInterval(Self.workerReminderCooldown)
            } else {
                workerReminderCooldownEnds = Date().addingTimeInterval(Self.workerReminderCooldown)
            }
            await refreshSilently()
            return .success(response.message ?? "Reminder sent to the worker.")
        } catch {
            if let next = Self.nextAllowedAt(from: error) {
                workerReminderCooldownEnds = next
            }
            return .failure((error as? APIError)?.errorDescription ?? "Couldn't send the reminder.")
        }
    }

    /// Pull `next_allowed_at` out of the rate-limit body a 429 carries.
    static func nextAllowedAt(from error: any Error) -> Date? {
        guard case let .clientError(_, message)? = error as? APIError,
              let raw = message,
              let data = raw.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let iso = json["next_allowed_at"] as? String else { return nil }
        return parseTimestamp(iso)
    }

    static func parseTimestamp(_ iso: String?) -> Date? {
        guard let iso, !iso.isEmpty else { return nil }
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return withFraction.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    }

    /// Payment card gate — owner only (the worker's payout view lives in
    /// the wallet); data presence implies the assigned+ fetch succeeded.
    public var showPaymentCard: Bool {
        (viewerIsOwner || mayManagePayment) && payment != nil && bidAcceptance.isCurrentAccount
    }

    /// Changes card gate — either party on an assigned / in-progress
    /// gig (mirrors the create route's precondition).
    public var showChangesSection: Bool {
        guard viewerIsOwner || viewerIsWorker, let gig = rawGig else { return false }
        return ["assigned", "in_progress"].contains((gig.status ?? "").lowercased())
    }

    /// Why a price change can't be proposed or approved among the task's changes. The server takes only
    /// the helper's one ask for a new price, which has its own card (`newPriceStage`), so nothing is said
    /// here on a price the poster set; elsewhere the sentence says whether the task has a live payment
    /// hold (a payment that isn't canceled or fully refunded).
    public var priceChangeUnavailableReason: String {
        if hasPostersPrice { return "" }
        let held = rawGig.map { gig in
            gig.paymentId != nil && !["canceled", "refunded_full"].contains((gig.paymentStatus ?? "").lowercased())
        } ?? false
        return held ? "Price changes aren't available once a task has a payment hold."
            : "Price changes aren't available for this task."
    }

    /// True when the signed-in viewer proposed this change order —
    /// drives Withdraw (proposer) vs Approve / Reject (counterparty).
    public func isOwnChangeOrder(_ order: GigChangeOrderDTO) -> Bool {
        guard let me = currentUserId, !me.isEmpty else { return false }
        return order.requestedBy == me
    }

    func keepReadKey() {
        keptReadKey = rawGig?.readKey
    }

    /// "Start task" gate — the **assigned worker** transitions
    /// assigned → in_progress (`/start`, gigs.js:5503).
    /// Waits while a new price the worker asked for is open (409 `NEW_PRICE_WAITING`).
    public var canStartTask: Bool {
        guard viewerIsWorker, let gig = rawGig, !newPriceIsOpen else { return false }
        // Booked by Pantopus, days ahead: not before half an hour ahead of the agreed time.
        return (gig.status ?? "").lowercased() == "assigned" && booking?.waitsToStart != true
    }

    /// "Confirm completion" gate — the poster, once the worker marked
    /// done (status `completed`, not yet owner-confirmed).
    public var canConfirmCompletion: Bool {
        guard viewerIsOwner, let gig = rawGig else { return false }
        return (gig.status ?? "").lowercased() == "completed"
            && (gig.ownerConfirmedAt ?? "").isEmpty
    }

    /// True while the owner's confirm-completion request runs; the panel button shows it.
    public var confirmingCompletion: Bool {
        viewerIsOwner && completionAttempt != nil
    }

    /// The check shown before `confirmCompletion()`: the worker's name and, while the task's
    /// payment is still an authorization hold, the amount that confirming charges.
    public func completionConfirmation() -> GigCompletionConfirmation? {
        guard let gig = rawGig else { return nil }
        let worker = ownerBids.first { $0.userId == gig.acceptedBy }?.bidder?.resolvedDisplayName
        let held = gig.paymentId != nil && payment?.paymentStatus == "authorized" ? payment?.amountTotal : nil
        return GigCompletionConfirmation(workerName: worker ?? "the worker", amountCents: held)
    }

    /// "Cancel task" overflow gate — the poster on a live gig.
    ///
    /// The shared task-action sheet verifies current policy and retains any
    /// pending operation before cancellation can complete.
    public var canCancelTask: Bool {
        guard viewerIsOwner, let gig = rawGig else { return false }
        return ["assigned", "in_progress"].contains((gig.status ?? "").lowercased())
    }

    /// Closing an open task uses the same recoverable stop command. Server
    /// admission requires no assignment, payment or unresolved checkout.
    public var canCloseTask: Bool {
        guard viewerIsOwner, let gig = rawGig else { return false }
        return (gig.status ?? "").lowercased() == "open"
    }

    /// "Replace worker" gate — the poster swaps the assigned worker out
    /// before work starts. Mirrors `/reopen-bidding`'s preconditions
    /// exactly (`backend/routes/gigs.js:4900-4914`): owner-only,
    /// `assigned`, `started_at` still null. Unlike Cancel task this costs
    /// no cancellation fee — it releases the hold and reopens bidding.
    static func ownerCanReplaceWorker(gig: GigDTO, currentUserId: String?) -> Bool {
        guard let me = currentUserId, !me.isEmpty, gig.userId == me else { return false }
        guard (gig.status ?? "").lowercased() == "assigned" else { return false }
        return (gig.startedAt ?? "").isEmpty
    }

    /// "Can't make it" gate — the assigned worker releases themselves
    /// before work starts. Mirrors `/worker-release`'s preconditions
    /// (`backend/routes/gigs.js:5972-5984`): caller is `accepted_by`,
    /// `assigned`, `started_at` still null.
    static func workerCanRelease(gig: GigDTO, currentUserId: String?) -> Bool {
        guard let me = currentUserId, !me.isEmpty, gig.acceptedBy == me else { return false }
        guard (gig.status ?? "").lowercased() == "assigned" else { return false }
        return (gig.startedAt ?? "").isEmpty
    }

    /// "Replace worker" overflow gate for the current viewer.
    public var canReplaceWorker: Bool {
        guard let gig = rawGig, gig.words?.privateVisit != true else { return false }
        return Self.ownerCanReplaceWorker(gig: gig, currentUserId: currentUserId)
    }

    /// "Can't make it" lifecycle gate for the current viewer.
    public var canReleaseAssignment: Bool {
        guard let gig = rawGig else { return false }
        return Self.workerCanRelease(gig: gig, currentUserId: currentUserId)
    }

    /// Universal-link share URL — `DeepLinkRouter` resolves
    /// `https://pantopus.com/gigs/<id>` back to this detail. It has to be the
    /// domain the app actually claims, or the shared link opens the browser.
    public var shareURL: URL {
        URL(string: "https://pantopus.com/gigs/\(gigId)") ?? AppEnvironment.current.apiBaseURL
    }

    /// The interactive owner bids panel renders below the modules while
    /// the owned gig is open.
    public var showOwnerBidsPanel: Bool {
        guard let gig = rawGig else { return false }
        return Self.ownerPanelHandlesBids(gig: gig, viewerIsOwner: viewerIsOwner)
    }

    /// Active-task panel — assigned → confirmed window, participant only.
    public var showActivePanel: Bool {
        activePhase != nil && (viewerIsOwner || viewerIsWorker)
    }

    // MARK: - Urgent live fulfillment gates (RN `ActiveTaskPanel`)

    /// Live stepper — an urgent / starts-asap task the viewer takes part
    /// in, once `active-status` has answered.
    public var showFulfillmentPanel: Bool {
        fulfillment != nil && (viewerIsOwner || viewerIsWorker)
    }

    /// Current rung, or `nil` before the helper has said anything.
    public var fulfillmentStatus: GigFulfillmentStatus? {
        fulfillment?.status
    }

    /// "ETA: ~N min" strip — RN only shows it while the helper is en
    /// route (`ActiveTaskPanel.tsx:197`).
    public var fulfillmentEtaLabel: String? {
        guard fulfillmentStatus == .onTheWay, let minutes = fulfillment?.helperEtaMinutes else { return nil }
        return "ETA: ~\(minutes) min"
    }

    /// The next rung this viewer may set, with its CTA label. Worker:
    /// nothing → `on_the_way` → `arrived`. Poster: `arrived` →
    /// `in_progress` ("Confirm arrival"). Mirrors RN's status buttons
    /// (`ActiveTaskPanel.tsx:280-326`).
    public var nextFulfillmentAction: (status: GigFulfillmentStatus, label: String)? {
        guard showFulfillmentPanel else { return nil }
        let current = fulfillmentStatus
        if viewerIsWorker {
            switch current {
            case .none: return (.onTheWay, "I'm on the way")
            case .onTheWay: return (.arrived, "I've arrived")
            default: return nil
            }
        }
        if viewerIsOwner, current == .arrived || current == .pickedUp {
            return (.inProgress, "Confirm arrival")
        }
        return nil
    }

    /// Review section — completed gig, viewer is a participant, and we
    /// either know a review is pending or one was just submitted.
    public var showReviewSection: Bool {
        guard (rawGig?.status ?? "").lowercased() == "completed" else { return false }
        guard viewerIsOwner || viewerIsWorker else { return false }
        return pendingReview != nil || reviewSubmitted
    }

    /// Wave 4 (Step 6b): true when the work is confirmed and the viewer was the assigned worker.
    public var isCompletedWorker: Bool {
        (rawGig?.status ?? "").lowercased() == "completed" && rawGig?.ownerConfirmedAt != nil && viewerIsWorker
    }

    /// Wave 4 (Step 6b): true when the work is confirmed and the viewer posted the gig.
    public var isCompletedOwner: Bool {
        (rawGig?.status ?? "").lowercased() == "completed" && rawGig?.ownerConfirmedAt != nil && viewerIsOwner
    }

    /// A private draft belongs to the same person and signed-in session that opened this task.
    var repeatVisitSource: GigDTO? {
        guard LaunchFeatures.openGigs, isCompletedOwner, !viewerIsWorker, bidAcceptance.isCurrentAccount,
              let gig = rawGig, gig.id == gigId, let currentUserId, !currentUserId.isEmpty, gig.userId == currentUserId,
              let receipt = gig.repeatReceipt, receipt.creator.type == "local", receipt.creator.id == currentUserId,
              receipt.acceptedBy?.type != "business", receipt.blocked == nil else { return nil }
        return gig
    }

    /// Reopen the existing picker by reading this actor's protected original first.
    /// A missing server row retains the same UUID; only explicit continuation sends.
    func prepareTip() async {
        guard beginTipWork() else { return }
        defer { finishTipWork() }
        tipPreview = nil
        tipProgress = nil
        tipConflict = nil
        tipMayResume = false
        do {
            tipOriginal = try readStoredTip()
            if let original = tipOriginal {
                do {
                    let result: TipResponse = try await api.request(PaymentsEndpoints.tipOriginal(requestId: original.requestId))
                    try acceptTip(result, original: original)
                    return
                } catch APIError.notFound {
                    let next = try await readTipPreview()
                    tipMayResume = !original.isLegacy && next.eligible && next.terms == original.terms
                    if let other = next.activeRequestId, other != original.requestId {
                        tipConflict = try await readOtherTip(other)
                    }
                    tipMessage = "The original tip is not confirmed. Keep its amount and request when continuing."
                    return
                }
            }
            let next = try await readTipPreview()
            if let active = next.activeRequestId ?? next.legacyPaymentId {
                let result = try await readOtherTip(active)
                guard next.legacyPaymentId == nil || result.request.isLegacy else { throw APIError.invalidResponse }
                try retainTip(result.request, replacing: nil)
                tipOriginal = result.request
                try acceptTip(result, original: result.request)
            } else if !next.eligible {
                // Reopening helps only when the task changed; say a lasting reason plainly.
                tipMessage = switch next.unavailableReason {
                case "TIP_LIMIT": "You've reached the 3-tip limit for this task."
                case "CONNECT_REQUIRED": "A tip isn't possible yet. Your helper gets what you agreed on, as usual."
                default: "This task is not currently available for a tip. Reopen its details before continuing."
                }
            }
        } catch { failTip("Tip details could not be verified. Reopen the original before continuing.") }
    }

    /// On open, reads back a retained tip original (Android does the same) so the dock can say
    /// "Check tip status" before the tip sheet opens. Nothing is read when no original is kept.
    func prepareRetainedTip() async {
        guard canTip, tipIsCurrent, (try? readStoredTip()) != nil else { return }
        await prepareTip()
    }

    public func sendTip(amountCents: Int) async {
        if tipServerSession == nil { await prepareTip() }
        guard tipIsCurrent, !tipBusy else { return }
        if tipConflict != nil { await adoptOtherTip()
            await refreshAfterTerminalTip()
            return
        }
        guard tipProgress?.terminal != true else { return }
        if let original = tipOriginal, original.amountCents != amountCents {
            failTip("A previous tip is still pending. Continue its original amount before choosing another.")
            return
        }
        guard tipOriginal != nil || mayChooseTip, (50...99_999_999).contains(amountCents) else { return }
        await performTip(mode: tipOriginal != nil && !tipMayResume ? "check" : "resume", amount: amountCents)
        await refreshAfterTerminalTip()
    }

    func cancelOriginalTip() async {
        guard mayCancelTip, let original = tipOriginal else { return }
        await performTip(mode: "cancel", amount: original.amountCents)
        await refreshAfterTerminalTip()
    }

    private func performTip(mode: String, amount: Int) async {
        guard beginTipWork() else { return }
        defer { finishTipWork() }
        tipStatus = .sending
        do {
            if tipOriginal == nil {
                guard mode == "resume", let terms = tipPreview?.terms, tipPreview?.eligible == true,
                      let actor = currentUserId, let worker = terms.payeeId, rawGig?.acceptedBy == worker,
                      rawGig?.ownerConfirmedAt.flatMap(GigAssignedAuthorizationProgress.date) == terms.ownerConfirmedAt
                      .flatMap(GigAssignedAuthorizationProgress.date) else { throw APIError.invalidResponse }
                let id = makeTipRequestId()
                let original = TipOriginal(
                    requestId: id,
                    paymentId: id,
                    gigId: gigId,
                    payerId: actor,
                    payeeId: worker,
                    amountCents: amount,
                    currency: "usd",
                    terms: terms,
                    paymentMethodId: nil
                )
                try retainTip(original, replacing: nil)
                tipOriginal = original
            }
            guard let original = tipOriginal else { throw APIError.invalidResponse }
            let result = try await tipCommand(mode, original: original)
            guard !result.terminal, mode != "cancel", let selected = result.checkout else {
                if !result.terminal { failTip(tipMessage) }
                return
            }
            try await confirmOriginalTip(original, selected: selected)
        } catch {
            if tipIsCurrent, case let APIError.clientError(status, message) = error, status == 409,
               APIError.code(in: message) == "TIP_ACTIVE" {
                do {
                    let next = try await readTipPreview()
                    if let other = next.activeRequestId, other != tipOriginal?.requestId { tipConflict = try await readOtherTip(other) }
                } catch { /* Keep the saved original if conflict recovery cannot be verified. */ }
            }
            if mode == "resume", tipIsCurrent, tipOriginal?.isLegacy != true { tipMayResume = true }
            failTip("The tip result is unconfirmed. Reopen and check the same original request.")
        }
    }

    private func confirmOriginalTip(_ original: TipOriginal, selected: TipCheckout) async throws {
        // Reuse the existing SDK. Read the current session and exact intent immediately before presenting it.
        let checked = try await tipCommand("check", original: original)
        guard !checked.terminal else { return }
        guard let checkoutDetails = checked.checkout, checkoutDetails.sameIntent(as: selected) else { throw APIError.invalidResponse }
        try requireCurrentTip()
        let outcome = await checkout.present(checkoutDetails.sheetParams)
        try requireCurrentTip()
        // SDK completion, error and dismissal are observations, never payment receipts.
        let final = try await tipCommand("check", original: original)
        if !final.terminal {
            switch outcome {
            case .canceled: failTip("This tip has not been confirmed. Continue or cancel the same original tip.")
            case .paid: failTip("Payment is still being checked. Keep and check this original tip.")
            case .declined, .failed: failTip("The tip result is unconfirmed. Check the same original before trying again.")
            }
        }
    }

    private func tipCommand(_ mode: String, original: TipOriginal) async throws -> TipResponse {
        try requireCurrentTip()
        guard !original.isLegacy || mode != "resume" else { throw APIError.invalidResponse }
        guard let session = tipServerSession, try readStoredTip() == original else { throw APIError.invalidResponse }
        let result: TipResponse = try await api.request(PaymentsEndpoints.tip(body: TipRequest(
            original: original,
            session: session,
            mode: mode
        )))
        try acceptTip(result, original: original)
        return result
    }

    private func readTipPreview() async throws -> TipPreview {
        try requireCurrentTip()
        let value: TipPreview = try await api.request(PaymentsEndpoints.tipPreview(gigId: gigId))
        try requireCurrentTip()
        guard let actor = currentUserId,
              value.matches(gig: gigId, actor: actor, session: tipServerSession) else { throw APIError.invalidResponse }
        tipServerSession = value.sessionScope
        tipPreview = value
        return value
    }

    private func readOtherTip(_ requestId: String) async throws -> TipResponse {
        try requireCurrentTip()
        let value: TipResponse = try await api.request(PaymentsEndpoints.tipOriginal(requestId: requestId))
        try requireCurrentTip()
        guard let actor = currentUserId,
              value.matches(gig: gigId, actor: actor, requestId: requestId, session: tipServerSession)
        else { throw APIError.invalidResponse }
        return value
    }

    private func adoptOtherTip() async {
        guard let conflict = tipConflict, let original = tipOriginal, beginTipWork() else { return }
        defer { finishTipWork() }
        do {
            let next = try await readOtherTip(conflict.request.requestId)
            guard next.request == conflict.request else { throw APIError.invalidResponse }
            try retainTip(next.request, replacing: original)
            tipOriginal = next.request
            tipConflict = nil
            try acceptTip(next, original: next.request)
        } catch { failTip("The pending tip could not be verified. Keep the saved original.") }
    }

    private func acceptTip(_ result: TipResponse, original: TipOriginal) throws {
        try requireCurrentTip()
        guard let actor = currentUserId, result.matches(
            gig: gigId,
            actor: actor,
            requestId: original.requestId,
            session: tipServerSession,
            original: original
        ),
            try readStoredTip() == original else { throw APIError.invalidResponse }
        if result.terminal { try tipStore.delete(tipScope) }
        tipServerSession = result.sessionScope
        tipProgress = result
        tipMayResume = result.canRetry && result.paymentIntentId == nil
        if result.status == "succeeded" {
            if result.changedAfterCapture {
                failTip("This tip has a payment record. Check history for its refund or dispute status.")
            } else { tipStatus = .succeeded }
        } else if result.status == "canceled" {
            tipStatus = .canceled
            tipMessage = "The original tip is canceled with no charge."
        } else {
            tipStatus = .idle
            tipMessage = original.isLegacy ? "Check or cancel this earlier tip before sending another. Its amount and worker stay the same."
                : result.status == "needs_review" ? "This original tip needs review. Check payment history before continuing."
                : "This tip is not confirmed as paid. Continue or check the same original before sending another."
        }
    }

    private func readStoredTip() throws -> TipOriginal? {
        guard let data = try tipStore.readData(tipScope) else { return nil }
        let value = try JSONDecoder().decode(TipOriginal.self, from: data)
        guard let actor = currentUserId, value.matches(gig: gigId, actor: actor) else { throw APIError.invalidResponse }
        return value
    }

    private func retainTip(_ original: TipOriginal, replacing expected: TipOriginal?) throws {
        try requireCurrentTip()
        guard let actor = currentUserId, original.matches(gig: gigId, actor: actor),
              try readStoredTip() == expected else { throw APIError.invalidResponse }
        // MainActor serializes the compare/write, including multiple open task views.
        try tipStore.setData(JSONEncoder().encode(original), for: tipScope)
    }

    private func beginTipWork() -> Bool {
        guard tipIsCurrent, !tipBusy, Self.activeTips.insert(tipScope).inserted else { return false }
        tipBusy = true
        tipMessage = "100% goes to your helper. Charged to your card via Stripe."
        return true
    }

    private func finishTipWork() {
        Self.activeTips.remove(tipScope)
        tipBusy = false
    }

    private func requireCurrentTip() throws {
        guard tipIsCurrent, !Task.isCancelled else { throw APIError.invalidResponse }
    }

    private func failTip(_ message: String) {
        guard tipIsCurrent else { return }
        tipMessage = message
        tipStatus = .failed(message: message)
    }

    /// Clear the tip toast once the view has shown it.
    public func clearTipStatus() {
        tipStatus = .idle
    }

    /// Upload each proof photo via `POST /api/files/upload`, then mark the
    /// task completed with the resulting URLs + the optional note. Returns
    /// `true` so the Delivery Proof sheet can flip to its SUBMITTED
    /// confirmation; refreshes the task (status → completed) on success.
    @discardableResult
    public func submitDeliveryProof(photos: [DeliveryProofPhoto], note: String?) async -> Bool {
        deliveryProofFailureMessage = nil
        guard writeIdentityIsCurrent, api.apiBaseURL == uploader.apiBaseURL else {
            retireDeliveryProof()
            return false
        }
        guard !assignmentPending, let gig = rawGig, gig.acceptedBy == currentUserId, !photos.isEmpty || gig.words?.photoRequired != true,
              completionAttempt == nil, ["in_progress", "completed"].contains(gig.status?.lowercased() ?? "")
        else { return false }
        if gig.status?.lowercased() == "completed", photos.contains(where: { completionUploads[$0] == nil }) { return false }
        let attempt = UUID()
        completionAttempt = attempt
        let session = proofSession
        let foreground = foregroundID
        let selected = Set(photos)
        completionUploads = completionUploads.filter { selected.contains($0.key) }
        func current() -> Bool {
            completionAttempt == attempt && writeIdentityIsCurrent && !Task.isCancelled
                && !assignmentPending && proofSession == session && foregroundID == foreground
                && rawGig?.id == gig.id && rawGig?.acceptedBy == currentUserId && rawGig?.acceptedAt == gig.acceptedAt
                && api.apiBaseURL == uploader.apiBaseURL
        }
        defer {
            if completionAttempt == attempt {
                completionAttempt = nil
                if !writeIdentityIsCurrent { completionUploads.removeAll() }
            }
        }
        do {
            var urls: [String] = []
            for photo in photos {
                guard current() else { return false }
                if let saved = completionUploads[photo] {
                    urls.append(saved)
                    continue
                }
                let response = try await uploader.uploadFile(
                    MultipartFile(
                        fieldName: "file",
                        filename: photo.filename,
                        mimeType: photo.mimeType,
                        data: photo.data
                    ),
                    formFields: ["file_type": "gig_completion", "visibility": "private", "gig_id": gig.id]
                )
                guard current(), !response.file.url.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
                completionUploads[photo] = response.file.url
                urls.append(response.file.url)
            }
            guard current() else { return false }
            let response = try await api.request(
                GigsEndpoints.markCompleted(gigId: gig.id, note: note, photos: urls),
                as: GigWorkerCompletionResponse.self
            )
            let expectedNote = note.flatMap { $0.isEmpty ? nil : String(decoding: $0.utf16.prefix(2000), as: UTF16.self) }
            guard current(), let receipt = response.gig,
                  receipt.id == gig.id, receipt.status == "completed", receipt.acceptedBy == currentUserId,
                  Self.parseTimestamp(receipt.workerCompletedAt) != nil,
                  receipt.completionNote == expectedNote,
                  (receipt.completionPhotos ?? []) == urls
            else { return false }
            completionUploads.removeAll()
            await load()
            return current()
        } catch {
            recordProofFailure(error, ifCurrent: current())
            return false
        }
    }

    private func recordProofFailure(_ error: any Error, ifCurrent current: Bool) {
        if current { deliveryProofFailureMessage = (error as? any LocalizedError)?.errorDescription }
    }

    /// Why the last delivery proof send failed, when the server or network said; the sheet shows it.
    public private(set) var deliveryProofFailureMessage: String?

    /// Retire this sheet's callbacks and transient uploaded references on departure.
    public func retireDeliveryProof() {
        completionAttempt = nil
        completionUploads.removeAll()
    }

    /// Place a bid with the caller-supplied amount + message + proposed
    /// time. Returns `true` on success so the host can dismiss its
    /// bid-entry sheet.
    @discardableResult
    public func placeBid(
        amount: Double,
        message: String?,
        proposedTime: String? = nil,
        failure: EditBidFailure? = nil
    ) async -> Bool {
        guard rawGig?.status?.lowercased() == "open", !viewerIsOwner, !viewerHasActiveBid, !viewerIsBeingPaidFor else { return false }
        do {
            let _: PlaceBidResponse = try await GigAdultAsk.send(
                GigsEndpoints.placeBid(
                    gigId: gigId,
                    body: PlaceBidBody(
                        bidAmount: amount,
                        message: message,
                        proposedTime: proposedTime,
                        readKey: keptReadKey
                    )
                ),
                api: api
            )
            await load()
            return true
        } catch {
            failure?.record(error)
            return false
        }
    }

    // MARK: - Viewer bid mutations (bidder side)

    /// Update the viewer's existing bid — `PUT /api/gigs/:gigId/bids/:bidId`
    /// (gigs.js:4143). Returns `true` so the bid sheet can dismiss.
    @discardableResult
    public func updateViewerBid(
        amount: Double,
        message: String?,
        proposedTime: String? = nil,
        failure: EditBidFailure? = nil
    ) async -> Bool {
        guard viewerCanEditBid, let bidId = viewerBid?.id, !viewerBidActionInFlight else { return false }
        viewerBidActionInFlight = true
        defer { viewerBidActionInFlight = false }
        do {
            let _: PlaceBidResponse = try await api.request(
                GigsEndpoints.updateBid(
                    gigId: gigId,
                    bidId: bidId,
                    body: PlaceBidBody(bidAmount: amount, message: message, proposedTime: proposedTime, readKey: keptReadKey)
                )
            )
            await load()
            return true
        } catch {
            failure?.record(error)
            return false
        }
    }

    /// Withdraw the viewer's bid — `DELETE /api/gigs/:gigId/bids/:bidId`
    /// (gigs.js:5417). The backend soft-deletes to `withdrawn`, which drops
    /// the panel and restores the "Place bid" dock on refresh. Returns an
    /// error string for the toast, or `nil` on success.
    @discardableResult
    public func withdrawViewerBid(reason: WithdrawBidReason? = nil) async -> String? {
        guard let bidId = viewerBid?.id else { return nil }
        guard !viewerBidActionInFlight else { return nil }
        viewerBidActionInFlight = true
        defer { viewerBidActionInFlight = false }
        do {
            _ = try await api.request(
                GigsEndpoints.withdrawBid(gigId: gigId, bidId: bidId, reason: reason),
                as: EmptyResponse.self
            )
            viewerBid = nil
            await load()
            return nil
        } catch {
            return (error as? APIError)?.errorDescription ?? "Couldn't withdraw your bid."
        }
    }

    /// Accept the poster's counter-offer —
    /// `POST .../bids/:bidId/counter/accept` (gigs.js:5191). The bid amount
    /// becomes the counter amount and the bid reverts to `pending`.
    /// A counter that also asks for more work is answered with that work named, as it was on the screen.
    @discardableResult
    public func acceptViewerCounter() async -> String? {
        let asked = viewerBid?.counterInclude ?? []
        let include = asked.isEmpty ? nil : asked.map(\.key)
        let readKey = rawGig?.readKey
        return await respondToViewerCounter(
            endpointFor: { GigsEndpoints.acceptCounter(gigId: self.gigId, bidId: $0, include: include, readKey: readKey) },
            failure: "Couldn't accept the counter-offer."
        )
    }

    /// Decline the poster's counter-offer —
    /// `POST .../bids/:bidId/counter/decline` (gigs.js:5267). The original
    /// bid stands.
    @discardableResult
    public func declineViewerCounter() async -> String? {
        await respondToViewerCounter(
            endpointFor: { GigsEndpoints.declineCounter(gigId: self.gigId, bidId: $0) },
            failure: "Couldn't decline the counter-offer."
        )
    }

    private func respondToViewerCounter(
        endpointFor: (String) -> Endpoint,
        failure: String
    ) async -> String? {
        guard let bidId = viewerBid?.id, viewerHasPendingCounter else { return nil }
        guard !viewerBidActionInFlight else { return nil }
        viewerBidActionInFlight = true
        defer { viewerBidActionInFlight = false }
        do {
            let _: PlaceBidResponse = try await api.request(endpointFor(bidId))
            await load()
            return nil
        } catch {
            return (error as? APIError)?.errorDescription ?? failure
        }
    }

    // MARK: - Structured Q&A

    func loadQuestions(whileCurrent: () -> Bool = { true }) async {
        guard whileCurrent() else { return }
        questionsLoading = true
        questionsLoadFailed = false
        defer { if whileCurrent() { questionsLoading = false } }
        do {
            let response: GigQuestionsResponse = try await api.request(GigsEndpoints.questions(gigId: gigId))
            guard whileCurrent() else { return }
            questions = response.questions
        } catch {
            guard whileCurrent() else { return }
            // Keep what's shown; a failed read isn't "No questions yet".
            questionsLoadFailed = true
        }
    }

    @discardableResult
    func submitQuestion() async -> String? {
        let trimmed = newQuestionText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= 5 else { return "Question must be at least 5 characters." }
        guard !questionSubmitting else { return nil }
        questionSubmitting = true
        defer { questionSubmitting = false }
        do {
            _ = try await api.request(
                GigsEndpoints.askQuestion(gigId: gigId, body: AskGigQuestionBody(question: trimmed))
            )
            newQuestionText = ""
            await loadQuestions()
            return nil
        } catch {
            return (error as? APIError)?.errorDescription ?? "Couldn't post question."
        }
    }

    @discardableResult
    func submitAnswer(questionId: String) async -> String? {
        let trimmed = answerDraftText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "Answer can't be empty." }
        guard !answerSubmitting else { return nil }
        answerSubmitting = true
        defer { answerSubmitting = false }
        do {
            _ = try await api.request(
                GigsEndpoints.answerQuestion(
                    gigId: gigId,
                    questionId: questionId,
                    body: AnswerGigQuestionBody(answer: trimmed)
                )
            )
            answeringQuestionId = nil
            answerDraftText = ""
            await loadQuestions()
            return nil
        } catch {
            return (error as? APIError)?.errorDescription ?? "Couldn't post answer."
        }
    }

    func beginAnswering(_ questionId: String) {
        answeringQuestionId = questionId
        answerDraftText = ""
    }

    func cancelAnswering() {
        answeringQuestionId = nil
        answerDraftText = ""
    }

    /// Toggle the viewer's upvote on a question
    /// (`POST .../questions/:id/upvote`, gigs.js:7535). The backend owns
    /// the count, so we refetch the thread rather than guessing locally.
    /// Returns an error string for the toast, or `nil` on success.
    @discardableResult
    func toggleQuestionUpvote(questionId: String) async -> String? {
        guard canUpvoteQuestion, questionActionInFlight == nil else { return nil }
        questionActionInFlight = questionId
        defer { questionActionInFlight = nil }
        do {
            _ = try await api.request(
                GigExtrasEndpoints.upvoteQuestion(gigId: gigId, questionId: questionId),
                as: GigQuestionUpvoteResponse.self
            )
            await loadQuestions()
            return nil
        } catch {
            return (error as? APIError)?.errorDescription ?? "Couldn't record your upvote."
        }
    }

    /// Poster pins / unpins an answered question
    /// (`POST .../questions/:id/pin`, gigs.js:7482).
    @discardableResult
    func toggleQuestionPin(questionId: String) async -> String? {
        guard questionActionInFlight == nil else { return nil }
        questionActionInFlight = questionId
        defer { questionActionInFlight = nil }
        do {
            _ = try await api.request(
                GigExtrasEndpoints.pinQuestion(gigId: gigId, questionId: questionId),
                as: GigQuestionMutationResponse.self
            )
            await loadQuestions()
            return nil
        } catch {
            return (error as? APIError)?.errorDescription ?? "Couldn't update the pin."
        }
    }

    /// Asker (or the poster) deletes a question
    /// (`DELETE .../questions/:id`, gigs.js:7600).
    @discardableResult
    func deleteQuestion(questionId: String) async -> String? {
        guard questionActionInFlight == nil else { return nil }
        questionActionInFlight = questionId
        defer { questionActionInFlight = nil }
        do {
            _ = try await api.request(
                GigExtrasEndpoints.deleteQuestion(gigId: gigId, questionId: questionId),
                as: GigQuestionDeleteResponse.self
            )
            if answeringQuestionId == questionId { cancelAnswering() }
            await loadQuestions()
            return nil
        } catch {
            return (error as? APIError)?.errorDescription ?? "Couldn't delete the question."
        }
    }

    /// Opens (or creates) the gig chat room and returns a conversation
    /// destination for the inbox stack. Mirrors web/RN `getGigChatRoom`.
    /// A business's owner and staff open its task's room as the business,
    /// headed by the worker (the task before anyone is assigned).
    public func resolveChatDestination() async -> InboxConversationDestination? {
        guard let gig = rawGig else { return nil }
        chatFailureMessage = nil
        do {
            let response: GigChatRoomResponse = try await api.request(GigsEndpoints.chatRoom(gigId: gigId))
            let asBusinessUserId = response.asBusinessUserId.flatMap { $0.isEmpty ? nil : $0 }
            // The poster writes to the helper they picked, everybody else to the poster.
            let helper = ownerBids.first { $0.userId == gig.acceptedBy }?.bidder?.resolvedDisplayName
            let other = viewerIsOwner ? helper : gig.creator?.resolvedDisplayName
            let name = (asBusinessUserId == nil ? other : response.workerName) ?? gig.title
            return InboxConversationDestination(
                mode: .room(id: response.roomId),
                displayName: name,
                initials: Self.initialsFromName(name),
                identityKind: nil,
                verified: asBusinessUserId == nil && !viewerIsOwner && gig.creator?.resolvedVerified == true,
                asBusinessUserId: asBusinessUserId,
                personUserId: asBusinessUserId == nil ? (viewerIsOwner ? gig.acceptedBy : gig.userId) : nil
            )
        } catch {
            // A blocked person, or no connection: the button says why nothing opens.
            chatFailureMessage = (error as? APIError)?.errorDescription ?? "Couldn't open the chat. Please try again."
            return nil
        }
    }
}

/// Lifecycle phase shown in the active-task strip:
/// Assigned → In progress → Marked done → Confirmed.
public enum GigActivePhase: Int, Sendable, Comparable, CaseIterable {
    case assigned = 0
    case inProgress = 1
    case markedDone = 2
    case confirmed = 3

    public var label: String {
        switch self {
        case .assigned: "Assigned"
        case .inProgress: "In progress"
        case .markedDone: "Marked done"
        case .confirmed: "Confirmed"
        }
    }

    public static func < (lhs: GigActivePhase, rhs: GigActivePhase) -> Bool {
        lhs.rawValue < rhs.rawValue
    }
}

// MARK: - Phase 5 — lifecycle actions

public extension GigDetailViewModel {
    /// Outcome of the owner accepting a bid (PaymentSheet path for paid
    /// gigs). Mirrors the Mailbox A17.6 accept flow.
    enum BidAcceptOutcome: Sendable, Equatable {
        case accepted
        case canceled
        case failed(message: String)
    }

    /// Poster accepts a bid: `POST .../bids/:bidId/accept`; paid gigs
    /// return PaymentSheet params → present → `finalize-accept` (or
    /// `abort-accept` on explicit cancellation). Unknown outcomes retain recovery.
    func acceptBid(bidId: String) async -> BidAcceptOutcome {
        guard bidActionInFlight == nil else { return .failed(message: "A payment action is already in progress.") }
        bidActionInFlight = bidId
        defer { bidActionInFlight = nil }
        let result = await bidAcceptance.accept(gigId: gigId, bidId: bidId, expected: expectedBid(bidId))
        if bidAcceptance.isCurrentAccount { await refreshSilently() }
        guard bidAcceptance.isCurrentAccount else { return .failed(message: "Sign in to check this payment.") }
        switch result {
        case .accepted: return .accepted
        case .canceled: return .canceled
        case let .failed(message): return .failed(message: message)
        }
    }

    func cancelBidAcceptance(bidId: String) async -> BidAcceptOutcome {
        guard bidActionInFlight == nil else { return .failed(message: "A payment action is already in progress.") }
        bidActionInFlight = bidId
        defer { bidActionInFlight = nil }
        let result = await bidAcceptance.cancel(gigId: gigId, bidId: bidId)
        if bidAcceptance.isCurrentAccount { await refreshSilently() }
        guard bidAcceptance.isCurrentAccount else { return .failed(message: "Sign in to check this payment.") }
        switch result {
        case .accepted: return .accepted
        case .canceled: return .canceled
        case let .failed(message): return .failed(message: message)
        }
    }

    /// Poster counters a pending bid. Returns an error string for the
    /// sheet, or `nil` on success (row flips to "Countered $X" locally).
    @discardableResult
    func counterBid(bidId: String, amount: Double, message: String?) async -> String? {
        guard amount > 0 else { return "Enter a counter amount." }
        guard bidActionInFlight == nil else { return nil }
        bidActionInFlight = bidId
        defer { bidActionInFlight = nil }
        do {
            let _: PlaceBidResponse = try await api.request(
                GigsEndpoints.counterBid(gigId: gigId, bidId: bidId, body: CounterBidBody(amount: amount, message: message))
            )
            if let index = ownerBids.firstIndex(where: { $0.id == bidId }) {
                ownerBids[index] = Self.bidCopy(of: ownerBids[index], status: "countered", counterAmount: amount)
            }
            return nil
        } catch {
            return (error as? APIError)?.errorDescription ?? "Couldn't send counter-offer."
        }
    }

    /// Poster rejects a bid — the row dims in place.
    @discardableResult
    func rejectBid(bidId: String) async -> String? {
        guard bidActionInFlight == nil else { return nil }
        bidActionInFlight = bidId
        defer { bidActionInFlight = nil }
        do {
            _ = try await api.request(GigsEndpoints.rejectBid(gigId: gigId, bidId: bidId), as: EmptyResponse.self)
            if let index = ownerBids.firstIndex(where: { $0.id == bidId }) {
                ownerBids[index] = Self.bidCopy(of: ownerBids[index], status: "rejected")
            }
            return nil
        } catch {
            return (error as? APIError)?.errorDescription ?? "Couldn't reject this bid."
        }
    }

    /// Advance the urgent-task fulfillment status
    /// (`POST /api/gigs/:gigId/status`). Role gating is enforced
    /// server-side; the panel only ever offers the caller's own next
    /// rung. Returns `nil` on success.
    @discardableResult
    func advanceFulfillment(to status: GigFulfillmentStatus) async -> String? {
        let changed = "Reopen the task to check its current status."
        guard !fulfillmentActionInFlight, !assignmentPending, !assignmentIdentityChanged,
              let original = rawGig, viewerIsWorker || viewerIsOwner else { return changed }
        let foreground = foregroundID
        let session = proofSession
        let read = readID
        func current() -> Bool {
            foregroundID == foreground && proofSession == session
                && !assignmentPending && !assignmentIdentityChanged && !Task.isCancelled
                && rawGig.map { Self.matchesStartAssignment($0, original) } == true
        }
        fulfillmentActionInFlight = true
        defer { fulfillmentActionInFlight = false }
        do {
            let response: GigFulfillmentStatusResponse = try await api.request(
                GigOwnerActionsEndpoints.updateFulfillmentStatus(
                    gigId: gigId,
                    body: GigFulfillmentStatusBody(status: status)
                )
            )
            guard current() else { return changed }
            guard response.fulfillmentStatus == status.rawValue else { return changed }
            // A newer detail read owns the display. The request still succeeded.
            guard readID == read else { return nil }
            fulfillment = GigActiveStatusResponse(
                gigId: gigId,
                gigStatus: rawGig?.status,
                fulfillmentStatus: status.rawValue,
                fulfillmentStatusUpdatedAt: fulfillment?.fulfillmentStatusUpdatedAt,
                helperEtaMinutes: fulfillment?.helperEtaMinutes,
                helperLocation: fulfillment?.helperLocation
            )
            return nil
        } catch {
            guard current() else { return changed }
            return (error as? APIError)?.errorDescription ?? "Failed to update status"
        }
    }

    /// Poster withdraws the pending counter-offer they sent — the bid
    /// reverts to its original amount and goes back to `pending`, so the
    /// row flips from "Countered $X" back to Accept / Counter / Reject.
    /// Mirrors RN `OffersPanel.handleWithdrawCounter`
    /// (`OffersPanel.tsx:177`). Route `backend/routes/gigs.js:5342`.
    @discardableResult
    func withdrawCounter(bidId: String) async -> String? {
        guard bidActionInFlight == nil else { return nil }
        bidActionInFlight = bidId
        defer { bidActionInFlight = nil }
        do {
            _ = try await api.request(
                GigOwnerActionsEndpoints.withdrawCounter(gigId: gigId, bidId: bidId),
                as: PlaceBidResponse.self
            )
            if let index = ownerBids.firstIndex(where: { $0.id == bidId }) {
                ownerBids[index] = Self.bidCopy(of: ownerBids[index], status: "pending", clearCounter: true)
            }
            return nil
        } catch {
            return (error as? APIError)?.errorDescription ?? "Failed to withdraw counter"
        }
    }

    /// Helper instantly claims an `instant_accept` (Need now) task. The
    /// backend assigns atomically and holds the price on the poster's saved
    /// card; `needNowNote` then says whether it is held.
    @discardableResult
    func instantAccept() async -> String? {
        guard canInstantAccept else { return "This task can't be instantly accepted." }
        do {
            let reply: GigInstantAcceptResponse = try await GigAdultAsk.send(GigsEndpoints.instantAccept(gigId: gigId), api: api)
            paymentHeldOnAccept = reply.paymentHeld
            await refreshSilently()
            return nil
        } catch {
            return (error as? APIError)?.errorDescription ?? "Couldn't accept this task."
        }
    }

    struct WorkerAckTarget: Identifiable, Equatable {
        public let id: String
        let assignment: WorkerAckBody.Assignment
    }

    /// Capture what the worker saw, including when they first opened the delay sheet.
    var workerAckTarget: WorkerAckTarget? {
        guard !assignmentPending, writeIdentityIsCurrent, canReportRunningLate || showWorkerAck,
              let gig = rawGig, gig.id == gigId, gig.acceptedBy == currentUserId else { return nil }
        return WorkerAckTarget(id: proofSession, assignment: .init(gig))
    }

    /// Both "I'm on it" and "Running late" can race a new assignment or another device's update.
    @discardableResult
    func sendWorkerAck(_ target: WorkerAckTarget, etaMinutes: Int? = nil, note: String? = nil) async -> String? {
        let changed = "Reopen the task to check your update."
        guard target == workerAckTarget, etaMinutes == nil ? showWorkerAck : canReportRunningLate,
              !Task.isCancelled, let original = rawGig else { return changed }
        let foreground = foregroundID
        func current() -> Bool {
            foregroundID == foreground && proofSession == target.id
                && !assignmentPending && writeIdentityIsCurrent && !Task.isCancelled
                && rawGig.map { Self.matchesStartAssignment($0, original) } == true
        }
        let status = etaMinutes == nil ? "starting_now" : "running_late"
        let body = WorkerAckBody(status: status, etaMinutes: etaMinutes, note: note, expectedAssignment: target.assignment)
        do {
            let request = GigsEndpoints.workerAck(gigId: gigId, body: body) { [weak self] in
                guard self?.foregroundID == foreground, self?.workerAckTarget == target, !Task.isCancelled else {
                    throw CancellationError()
                }
            }
            let response: WorkerAckResponse = try await api.request(request)
            guard current(), response.success == true, response.workerAckStatus == status else { return changed }
            await refreshSilently(whileCurrent: current)
            guard current(), rawGig?.workerAckStatus == status,
                  etaMinutes == nil || rawGig?.workerAckEtaMinutes == etaMinutes else { return changed }
            return nil
        } catch {
            guard current() else { return changed }
            if case APIError.clientError(status: 409, message: _) = error {
                // The displayed assignment is stale. Hide its actions until another read succeeds.
                endAssignment()
                assignmentPending = true
                await load()
                return changed
            }
            if shouldShow(error, silently: true) {
                state = .error(message: changed)
                return changed
            }
            return (error as? APIError)?.errorDescription ?? "Couldn't send the update."
        }
    }

    // MARK: - Set prices (docs/product/gigs-set-prices)

    /// "I'll do it for $40", or the one other price a helper may suggest,
    /// with the reason. The server's refusal is kept in `failure`.
    func makeOffer(suggesting amount: Double? = nil, reason: String? = nil, failure: EditBidFailure) async -> Bool {
        guard priceStyle == .setPrice, rawGig?.status?.lowercased() == "open", let price = rawGig?.price,
              !viewerIsOwner, !viewerHasActiveBid, !viewerIsBeingPaidFor, !viewerBidActionInFlight else { return false }
        viewerBidActionInFlight = true
        defer { viewerBidActionInFlight = false }
        let body = PlaceBidBody(
            bidAmount: amount ?? price,
            message: reason,
            atPostedPrice: amount == nil ? true : nil,
            readKey: rawGig?.readKey
        )
        do {
            let _: PlaceBidResponse = try await GigAdultAsk.send(GigsEndpoints.placeBid(gigId: gigId, body: body), api: api)
            await refreshSilently()
            return true
        } catch {
            failure.record(error)
            // A 409 is about a price or a task that has changed: show it as it is now.
            if case APIError.clientError(status: 409, message: _) = error { await refreshSilently() }
            return false
        }
    }

    /// The poster agrees to the new price the helper asked for: the first
    /// amount is released (202 while the bank lets go: ask again), then the
    /// helper's offer is accepted at the new price, with its payment step.
    /// Nil when the task has moved on and there is nothing left to accept.
    func agreeToNewPrice(orderId: String, askAgainAfter pause: Duration = .seconds(2)) async -> BidAcceptOutcome? {
        guard changeOrderActionInFlight == nil else { return nil }
        changeOrderActionInFlight = orderId
        defer { changeOrderActionInFlight = nil }
        let endpoint = GigsEndpoints.approveChangeOrder(gigId: gigId, orderId: orderId)
        do {
            var reply: GigChangeOrderMutationResponse = try await api.request(endpoint)
            for _ in 0..<10 where reply.code == "HOLD_RELEASING" {
                try await Task.sleep(for: pause)
                reply = try await api.request(endpoint)
            }
            await refreshSilently()
            if reply.code == "HOLD_RELEASING" {
                return .failed(message: reply.message ?? "The first amount is being released. Try again in a moment.")
            }
            guard let bidId = reply.next?.bidId, isOnScreen else { return nil }
            return await acceptBid(bidId: bidId)
        } catch {
            await refreshSilently()
            return .failed(message: (error as? APIError)?.errorDescription ?? "Couldn't agree to the new price.")
        }
    }

    // MARK: - Phase 5b — change orders

    /// Either party proposes a change (gigs.js:6691). Returns an error
    /// string for the sheet, or `nil` on success (row prepends locally —
    /// the list is newest-first).
    @discardableResult
    func proposeChangeOrder(
        type: GigChangeOrderType,
        description: String,
        amountChange: Double?,
        timeChangeMinutes: Int?
    ) async -> String? {
        let trimmed = description.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= 5 else { return "Describe the change in at least 5 characters." }
        guard changeOrderActionInFlight == nil else { return nil }
        changeOrderActionInFlight = "new"
        defer { changeOrderActionInFlight = nil }
        do {
            let response: GigChangeOrderMutationResponse = try await api.request(
                GigsEndpoints.createChangeOrder(
                    gigId: gigId,
                    body: CreateChangeOrderBody(
                        type: type,
                        description: trimmed,
                        amountChange: amountChange,
                        timeChangeMinutes: timeChangeMinutes
                    )
                )
            )
            if let order = response.changeOrder {
                changeOrders.insert(order, at: 0)
            }
            return nil
        } catch {
            return (error as? APIError)?.errorDescription ?? "Couldn't send the change request."
        }
    }

    /// Counterparty approves — price deltas apply server-side, so the
    /// gig refreshes silently after the row flips.
    @discardableResult
    func approveChangeOrder(orderId: String) async -> String? {
        await mutateChangeOrder(
            orderId: orderId,
            endpoint: GigsEndpoints.approveChangeOrder(gigId: gigId, orderId: orderId),
            status: "approved",
            refreshGig: true,
            failure: "Couldn't approve the change."
        )
    }

    /// Counterparty declines the pending change.
    @discardableResult
    func rejectChangeOrder(orderId: String) async -> String? {
        await mutateChangeOrder(
            orderId: orderId,
            endpoint: GigsEndpoints.rejectChangeOrder(gigId: gigId, orderId: orderId),
            status: "rejected",
            refreshGig: false,
            failure: "Couldn't reject the change."
        )
    }

    /// Proposer withdraws their own pending change.
    @discardableResult
    func withdrawChangeOrder(orderId: String) async -> String? {
        await mutateChangeOrder(
            orderId: orderId,
            endpoint: GigsEndpoints.withdrawChangeOrder(gigId: gigId, orderId: orderId),
            status: "withdrawn",
            refreshGig: false,
            failure: "Couldn't withdraw the change."
        )
    }

    /// Shared approve / reject / withdraw plumbing: POST, flip the local
    /// row to `status` (the mutation responses drop the requester join),
    /// optionally refresh the gig (approve may change the price).
    private func mutateChangeOrder(
        orderId: String,
        endpoint: Endpoint,
        status: String,
        refreshGig: Bool,
        failure: String
    ) async -> String? {
        guard changeOrderActionInFlight == nil else { return nil }
        changeOrderActionInFlight = orderId
        defer { changeOrderActionInFlight = nil }
        do {
            _ = try await api.request(endpoint, as: GigChangeOrderMutationResponse.self)
            if let index = changeOrders.firstIndex(where: { $0.id == orderId }) {
                changeOrders[index] = Self.changeOrderCopy(of: changeOrders[index], status: status)
            }
            if refreshGig { await refreshSilently() }
            return nil
        } catch {
            // Answered, taken back or closed meanwhile: show it as it is now.
            await refreshSilently()
            return (error as? APIError)?.errorDescription ?? failure
        }
    }

    /// Copy a change order with a new status for the optimistic row flip.
    internal static func changeOrderCopy(of order: GigChangeOrderDTO, status: String) -> GigChangeOrderDTO {
        GigChangeOrderDTO(
            id: order.id,
            gigId: order.gigId,
            requestedBy: order.requestedBy,
            type: order.type,
            description: order.description,
            amountChange: order.amountChange,
            timeChangeMinutes: order.timeChangeMinutes,
            status: status,
            reviewedBy: order.reviewedBy,
            reviewedAt: order.reviewedAt,
            rejectionReason: order.rejectionReason,
            createdAt: order.createdAt,
            requester: order.requester,
            reviewer: order.reviewer
        )
    }

    /// Worker starts only the loaded assignment; old callbacks cannot report success.
    @discardableResult
    func startTask() async -> ConfirmationResult {
        guard canStartTask, writeIdentityIsCurrent, startAttempt == nil, let original = rawGig else { return .ignored }
        let attempt = UUID()
        startAttempt = (attempt, original)
        func current() -> Bool {
            startAttempt?.id == attempt && writeIdentityIsCurrent && !Task.isCancelled
                && rawGig.map { Self.matchesStartAssignment($0, original) } == true
        }
        defer { if startAttempt?.id == attempt { startAttempt = nil } }
        do {
            let displayed = StartGigBody(
                expectedAcceptedAt: original.acceptedAt,
                expectedPrice: original.price,
                expectedPaymentId: original.paymentId
            )
            let response: GigDetailResponse = try await api.request(GigsEndpoints.startGig(gigId: gigId, expected: displayed))
            guard current() else { return .ignored }
            guard Self.matchesStartAssignment(response.gig, original), response.gig.status == "in_progress",
                  Self.parseTimestamp(response.gig.startedAt) != nil
            else { return .failed("Start receipt unavailable. Reopen the task to check its current state.") }
            await refreshSilently(whileCurrent: current)
            return current() ? .confirmed : .ignored
        } catch {
            guard current() else { return .ignored }
            return .failed((error as? APIError)?.errorDescription ?? "Couldn't start the task.")
        }
    }

    private static func matchesStartAssignment(_ value: GigDTO, _ original: GigDTO) -> Bool {
        value.id == original.id && value.userId == original.userId && value.acceptedBy == original.acceptedBy
            && value.acceptedAt == original.acceptedAt && value.paymentId == original.paymentId && value.price == original.price
    }

    enum ConfirmationResult: Equatable {
        case confirmed
        case ignored
        case failed(String)
    }

    /// Confirm the loaded work only while its original account and screen remain current.
    @discardableResult
    func confirmCompletion() async -> ConfirmationResult {
        guard canConfirmCompletion, writeIdentityIsCurrent, completionAttempt == nil,
              let review = rawGig?.completionReview, !review.isEmpty else { return .ignored }
        let attempt = UUID()
        completionAttempt = attempt
        func current() -> Bool {
            completionAttempt == attempt && writeIdentityIsCurrent && !Task.isCancelled
                && viewerIsOwner && rawGig?.id == gigId && rawGig?.completionReview == review
        }
        defer { if completionAttempt == attempt { completionAttempt = nil } }
        do {
            let response: GigDetailResponse = try await api.request(
                GigsEndpoints.completeGigAsPoster(gigId: gigId, expectedReview: review)
            )
            guard current() else { return .ignored }
            guard response.gig.id == gigId, response.gig.status == "completed",
                  response.gig.ownerConfirmedAt.flatMap(GigAssignedAuthorizationProgress.date) != nil
            else { return .failed("Confirmation receipt unavailable. Reopen the task to check its current state.") }
            await refreshSilently()
            return current() ? .confirmed : .ignored
        } catch {
            guard current() else { return .ignored }
            let message = (error as? APIError)?.errorDescription ?? "Couldn't confirm completion."
            // The bank may have ended the hold: the page then says how to hold the amount again.
            await refreshSilently()
            return .failed(message)
        }
    }

    /// Either party reports the other as a no-show (owner → worker,
    /// worker → unresponsive poster) — cancels the gig server-side.
    @discardableResult
    func reportNoShow(description: String?) async -> String? {
        do {
            _ = try await api.request(
                GigsEndpoints.reportNoShow(gigId: gigId, body: ReportNoShowBody(description: description)),
                as: EmptyResponse.self
            )
            await refreshSilently()
            return nil
        } catch {
            return (error as? APIError)?.errorDescription ?? "Couldn't report the no-show."
        }
    }

    /// Submit the post-completion review. A 409 means the viewer already
    /// reviewed this gig — treat it as success so the CTA settles into
    /// "Reviewed ✓".
    @discardableResult
    func submitReview(rating: Int, comment: String?) async -> String? {
        guard let revieweeId = pendingReview?.revieweeId ?? fallbackRevieweeId() else {
            return "Couldn't work out who to review."
        }
        do {
            _ = try await api.request(
                ReviewsEndpoints.create(body: CreateReviewBody(
                    gigId: gigId,
                    revieweeId: revieweeId,
                    rating: rating,
                    comment: comment
                )),
                as: EmptyResponse.self
            )
            reviewSubmitted = true
            pendingReview = nil
            return nil
        } catch {
            if case let .clientError(status, _)? = error as? APIError, status == 409 {
                reviewSubmitted = true
                pendingReview = nil
                return nil
            }
            return (error as? APIError)?.errorDescription ?? "Couldn't submit review."
        }
    }

    /// Owner reviews the worker; worker reviews the owner.
    private func fallbackRevieweeId() -> String? {
        guard let gig = rawGig else { return nil }
        return viewerIsOwner ? gig.acceptedBy : gig.userId
    }

    /// Report the gig for moderation. Both arms carry a toastable
    /// message; `success` picks the toast kind.
    func reportGig(reason: GigReportReason, details: String?) async -> (success: Bool, message: String) {
        do {
            let response: GigReportResponse = try await api.request(
                GigsEndpoints.reportGig(gigId: gigId, body: ReportGigBody(reason: reason, details: details))
            )
            return (true, response.message ?? "Reported. We'll take a look.")
        } catch {
            return (false, (error as? APIError)?.errorDescription ?? "Couldn't report this task.")
        }
    }

    // MARK: - Phase 6b — a new time

    /// The poster of a booked task, until the start; the server says when.
    var canSuggestNewTime: Bool {
        rawGig?.words?.newTime?.allows("suggest") == true
    }

    /// Where another suggestion begins: at the one that is open, else at the time they agreed on.
    var newTimeToBeginWith: Date? {
        DealTimes.date(rawGig?.words?.newTime?.start ?? rawGig?.words?.newTime?.oldStart)
    }

    // MARK: - Realtime (gig:<eventType> room)

    /// Room event suffixes `emitGigUpdate` fires (gigs.js / gigsV2.js):
    /// any of them just triggers a silent refetch.
    internal static let roomEventNames = [
        "gig:bid-update",
        "gig:status-change",
        "gig:worker-ack",
        "gig:completion-update",
        "gig:payment-update",
        // Question writes (ask, answer, pin, delete) emit this; the refetch
        // reloads the questions, as on Android.
        "gig:qa-update",
        "gig:rescheduled",
        // Urgent live fulfillment — `POST /:gigId/status` emits this into
        // the same room (`gigs.js:8770`); the refetch pulls the new rung
        // through `loadFulfillment`.
        "gig_status_update"
    ]

    /// Join the `gig:<id>` room and refetch on any room event for this
    /// gig. Call from the view's `.task`; paired with `stopRealtime()`.
    /// The server drops room membership with each connection (the socket
    /// closes when the app goes to the background, and on a network drop or
    /// a token rotation), so each reconnect joins again, as Android does, and
    /// refetches what the room said meanwhile.
    func startRealtime() {
        isOnScreen = true
        guard realtimeTasks.isEmpty else { return }
        emitRoom("gig:join", gigId)
        for name in Self.roomEventNames {
            let stream = roomEvents(name)
            realtimeTasks.append(Task { [weak self] in
                for await event in stream {
                    guard let self, !Task.isCancelled else { return }
                    guard event.gigId == nil || event.gigId == gigId else { continue }
                    await refreshSilently()
                }
            })
        }
        let connection = roomConnection()
        realtimeTasks.append(Task { [weak self] in
            // The first state is the socket's as the screen starts listening:
            // connected means the join above reached the server.
            var wasConnected: Bool?
            for await state in connection {
                guard let self, !Task.isCancelled else { return }
                let connected = state == .connected
                if connected, wasConnected == false {
                    emitRoom("gig:join", gigId)
                    await refreshSilently()
                }
                wasConnected = connected
            }
        })
    }

    /// Leave the room and tear down the listeners.
    func stopRealtime() {
        isOnScreen = false
        startAttempt = nil
        guard !realtimeTasks.isEmpty else { return }
        for task in realtimeTasks {
            task.cancel()
        }
        realtimeTasks = []
        emitRoom("gig:leave", gigId)
    }

    /// Copy a bid with a new status (+ optional counter amount) for the
    /// optimistic owner-panel updates. `clearCounter` nulls the counter
    /// columns the way `/counter/withdraw` does server-side.
    internal static func bidCopy(
        of bid: GigBidDTO,
        status: String,
        counterAmount: Double? = nil,
        clearCounter: Bool = false
    ) -> GigBidDTO {
        GigBidDTO(
            id: bid.id,
            userId: bid.userId,
            bidAmount: bid.bidAmount,
            amount: bid.amount,
            status: status,
            message: bid.message,
            createdAt: bid.createdAt,
            bidder: bid.bidder,
            counterAmount: clearCounter ? nil : (counterAmount ?? bid.counterAmount),
            counterStatus: clearCounter ? nil : (counterAmount != nil ? "pending" : bid.counterStatus),
            gigId: bid.gigId,
            expiresAt: bid.expiresAt,
            postedPrice: bid.postedPrice,
            isSuggestedPrice: bid.isSuggestedPrice,
            bidderVerifiedHome: bid.bidderVerifiedHome,
            bidderIsNew: bid.bidderIsNew,
            bidderDistanceMiles: bid.bidderDistanceMiles
        )
    }
}

// MARK: - Projection

extension GigDetailViewModel {
    /// Top-level projection. V2 ("Magic Task") is the default surface for
    /// open gigs; legacy V1 is kept only when `is_v2 == false` or when an
    /// awarded terminal state has no explicit V2 flag (sparse awarded UI).
    static func project(
        gig: GigDTO,
        bids: [GigBidDTO],
        canMarkDelivered: Bool = false,
        canTip: Bool = false,
        viewerUserId: String? = nil,
        canInstantAccept: Bool = false,
        suppressBidsModule: Bool = false,
        viewerCanUpdateBid: Bool = false,
        ownerBidsUnavailable: Bool = false,
        viewerOffer: BidDTO? = nil,
        viewerHasSuggested: Bool = false
    ) -> ContentDetailContent {
        let content = shouldProjectTaskV2(gig: gig)
            ? projectTaskV2(
                gig: gig,
                bids: bids,
                includeBidHistory: !ownerBidsUnavailable,
                canMarkDelivered: canMarkDelivered,
                canTip: canTip,
                viewerUserId: viewerUserId,
                canInstantAccept: canInstantAccept,
                suppressBidsModule: suppressBidsModule,
                viewerCanUpdateBid: viewerCanUpdateBid
            )
            : projectGigV1(
                gig: gig,
                bids: bids,
                includeBidHistory: !ownerBidsUnavailable,
                canTip: canTip,
                viewerUserId: viewerUserId,
                suppressBidsModule: suppressBidsModule,
                viewerCanUpdateBid: viewerCanUpdateBid
            )
        return ContentDetailContent(
            kind: content.kind,
            cover: content.cover,
            statusPill: currentStatus(
                gig,
                fallback: ownerBidsUnavailable && bids.isEmpty
                    ? ContentDetailPill(
                        label: gig.priceStyle == .setPrice ? "Open · Offers unavailable" : "Open · Bids unavailable",
                        icon: .circle,
                        tone: .warning
                    )
                    : content.statusPill
            ),
            hero: content.hero,
            statStrip: content.statStrip,
            counterparty: content.counterparty,
            modules: content.modules,
            trustCapsules: content.trustCapsules,
            dock: currentDock(
                gig,
                priceDock(gig, offer: viewerOffer, hasSuggested: viewerHasSuggested) ?? content.dock,
                viewer: viewerUserId,
                canTip: canTip,
                canDeliver: canMarkDelivered
            )
        )
    }

    /// The helper's dock on an open task whose price isn't bid on (docs/product/gigs-set-prices): a yes to the
    /// poster's price with a quiet way to suggest another, the one accept of Need now, or a quote. Nil keeps today's.
    private static func priceDock(_ gig: GigDTO, offer: BidDTO?, hasSuggested: Bool) -> ContentDetailDock? {
        guard let style = gig.priceStyle, gig.status?.lowercased() == "open" else { return nil }
        let message = ContentDetailDockButton(label: "Message", icon: .send)
        let price = GigOwnerBidsPanel.amountLabel(gig.price ?? 0)
        switch style {
        case .setPrice:
            if let offer {
                let mine = GigOwnerBidsPanel.amountLabel(offer.bidAmount ?? 0)
                let yes = offer.byLine == nil ? "You said yes to \(mine)" : "Yes to \(mine) sent"
                let said = offer.isSuggestedPrice ? "You suggested \(mine)" : yes
                return ContentDetailDock(
                    secondary: message,
                    primary: ContentDetailDockButton(label: said, icon: .check, enabled: false)
                )
            }
            return ContentDetailDock(
                secondary: message,
                primary: ContentDetailDockButton(label: "I'll do it for \(price)"),
                quiet: hasSuggested ? nil : ContentDetailDockButton(label: "Suggest a different price")
            )
        case .needNow:
            guard (gig.price ?? 0) > 0 else { return nil }
            return ContentDetailDock(
                secondary: message,
                primary: ContentDetailDockButton(label: "Accept for \(price)", icon: .zap)
            )
        case .quotes:
            guard offer == nil else { return nil }
            let label = getsBids(gig) ? "Send a bid" : "Send a quote"
            return ContentDetailDock(secondary: message, primary: ContentDetailDockButton(label: label))
        case .openBids:
            return nil
        }
    }

    /// Both detail layouts must render the current lifecycle, including unawarded
    /// cancellations and completions. Missing/unknown status never means open.
    private static func currentStatus(_ gig: GigDTO, fallback: ContentDetailPill?) -> ContentDetailPill {
        switch gig.status?.lowercased() {
        case "open": fallback ?? ContentDetailPill(label: "Open", icon: .circle, tone: .warning)
        case "assigned": ContentDetailPill(label: "Assigned", icon: .check, tone: .success)
        case "accepted", "awarded": ContentDetailPill(label: "Awarded", icon: .check, tone: .success)
        case "in_progress": ContentDetailPill(label: "In progress", icon: .circle, tone: .warning)
        case "completed": ContentDetailPill(label: "Completed", icon: .check, tone: .success)
        case "cancelled", "canceled": ContentDetailPill(label: "Cancelled", icon: .ban, tone: .neutral)
        default: ContentDetailPill(label: "Status unavailable", icon: .circle, tone: .neutral)
        }
    }

    private static func currentDock(
        _ gig: GigDTO, _ dock: ContentDetailDock, viewer: String?, canTip: Bool, canDeliver: Bool
    ) -> ContentDetailDock {
        let status = gig.status?.lowercased()
        let owner = viewer != nil && viewer == gig.userId
        let secondary = owner && (gig.acceptedBy ?? "").isEmpty ? nil : dock.secondary
        if status == "completed", canTip {
            return ContentDetailDock(secondary: secondary, primary: dock.primary)
        }
        if status == "in_progress", canDeliver {
            return ContentDetailDock(
                secondary: secondary,
                primary: ContentDetailDockButton(label: "Mark as done", icon: .checkCheck)
            )
        }
        // The assigned worker's next step, as in the Task progress panel. Booked by Pantopus, it waits for its day.
        if status == "assigned", let viewer, viewer == gig.acceptedBy, gig.automaticBooking?.waitsToStart != true {
            return ContentDetailDock(
                secondary: secondary,
                primary: ContentDetailDockButton(label: "Start task", icon: .play)
            )
        }
        if status == "open", !owner { return dock }
        return ContentDetailDock(
            secondary: secondary,
            primary: ContentDetailDockButton(
                label: lockedDockLabel(gig, status: status, owner: owner, viewer: viewer), icon: .lock, enabled: false
            )
        )
    }

    /// The locked dock names where the task stands for this viewer. Bidding is a launch cut, so
    /// "Bidding closed" described a step nobody takes; a helper who delivered waits on the poster,
    /// and a poster with work to review confirms it in the Task progress panel.
    private static func lockedDockLabel(_ gig: GigDTO, status: String?, owner: Bool, viewer: String?) -> String {
        switch status {
        case "open": return "Your task"
        case "cancelled", "canceled": return "Cancelled"
        case "assigned": return "Assigned"
        case "accepted", "awarded": return "Awarded"
        case "in_progress": return "In progress"
        case "completed":
            if gig.ownerConfirmedAt != nil { return "Completed" }
            if owner { return "Awaiting your confirmation" }
            if let viewer, viewer == gig.acceptedBy { return "Waiting for the poster" }
            return "Completed"
        default: return "Closed"
        }
    }

    /// Poster card for the "Posted By" section — avatar, name, @handle,
    /// and a chat affordance (hidden when the viewer is the poster).
    static func posterCounterparty(gig: GigDTO, viewerUserId: String?) -> ContentDetailCounterparty? {
        guard let posterId = gig.userId, !posterId.isEmpty else { return nil }
        let creator = gig.creator
        let name = creator?.resolvedDisplayName ?? "Someone nearby"
        let handle = creator?.resolvedHandle.map { "@\($0)" }
        let showsButton = viewerUserId.map { $0 != posterId } ?? true
        return ContentDetailCounterparty(
            displayName: name,
            initials: initialsFromName(name),
            avatarUrl: creator?.resolvedAvatarURL,
            identityKind: nil,
            verified: creator?.resolvedVerified ?? false,
            rating: nil,
            trailing: handle,
            showsMessageButton: showsButton,
            userId: posterId
        )
    }

    static func initialsFromName(_ name: String) -> String {
        name.split(separator: " ").prefix(2).compactMap { $0.first.map(String.init) }.joined().uppercased()
    }

    /// `is_v2 == false` → V1; `true` → V2; `null` → V2 unless awarded.
    private static func shouldProjectTaskV2(gig: GigDTO) -> Bool {
        if gig.isV2 == false { return false }
        if gig.isV2 == true { return true }
        return !isAwarded(gig)
    }

    /// Launch cut #4 (Open gigs): bid lists, the "Be the first to bid"
    /// callout and the bid count in the Open pill are hidden, and a viewer
    /// who isn't the poster gets no Place bid / Accept dock on an open task.
    /// The lifecycle of a task the viewer is part of is unchanged.
    static func launchScoped(_ state: ContentDetailState, gig: GigDTO?, viewerUserId: String?) -> ContentDetailState {
        guard !LaunchFeatures.openGigs, case let .loaded(content) = state else { return state }
        let open = gig?.status?.lowercased() == "open"
        let stranger = open && (viewerUserId == nil || viewerUserId != gig?.userId)
        return .loaded(ContentDetailContent(
            kind: content.kind,
            cover: content.cover,
            statusPill: open ? ContentDetailPill(label: "Open", icon: .circle, tone: .warning) : content.statusPill,
            hero: content.hero,
            statStrip: content.statStrip,
            counterparty: content.counterparty,
            modules: content.modules.filter { module in
                switch module {
                case .bids: false
                case let .callout(callout): callout.identifier != "be-first"
                default: true
                }
            },
            trustCapsules: content.trustCapsules,
            dock: stranger
                ? ContentDetailDock(primary: ContentDetailDockButton(label: "Not available", icon: .lock, enabled: false))
                : content.dock
        ))
    }

    /// The dock for the poster on a completed gig — primary becomes "Send a
    /// tip" (Block 3D), keeping "Message" as the secondary.
    static let tipDock = ContentDetailDock(
        secondary: ContentDetailDockButton(label: "Message", icon: .send),
        primary: ContentDetailDockButton(label: "Send a tip", icon: .handCoins)
    )

    /// The bidder's dock once they already have a live bid — "Place bid"
    /// would re-POST and 409, so the primary becomes "Update bid" and the
    /// "Your bid" panel below carries Withdraw / counter responses.
    static let updateBidDock = ContentDetailDock(
        secondary: ContentDetailDockButton(label: "Message", icon: .send),
        primary: ContentDetailDockButton(label: "Update bid", icon: .pencil)
    )

    /// V2 dock: tip (poster, completed) → mark-delivered (worker, in-progress)
    /// → instant-accept (open `instant_accept` gig, non-owner) →
    /// update-bid (viewer already bid) → place-bid.
    /// Factored out to keep `projectTaskV2` under the body-length limit.
    private static func taskV2Dock(
        canMarkDelivered: Bool,
        canTip: Bool,
        canInstantAccept: Bool = false,
        viewerCanUpdateBid: Bool = false
    ) -> ContentDetailDock {
        if canTip { return tipDock }
        if canMarkDelivered {
            return ContentDetailDock(
                secondary: ContentDetailDockButton(label: "Message", icon: .send),
                primary: ContentDetailDockButton(label: "Mark as done", icon: .checkCheck)
            )
        }
        if canInstantAccept {
            return ContentDetailDock(
                secondary: ContentDetailDockButton(label: "Message", icon: .send),
                primary: ContentDetailDockButton(label: "Accept this task", icon: .zap)
            )
        }
        if viewerCanUpdateBid { return updateBidDock }
        return ContentDetailDock(
            secondary: ContentDetailDockButton(label: "Message", icon: .send),
            primary: ContentDetailDockButton(label: "Place bid")
        )
    }

    // MARK: V2 (Task) — Magic Task surface

    private static func projectTaskV2(
        gig: GigDTO,
        bids: [GigBidDTO],
        includeBidHistory: Bool,
        canMarkDelivered: Bool,
        canTip: Bool = false,
        viewerUserId: String? = nil,
        canInstantAccept: Bool = false,
        suppressBidsModule: Bool = false,
        viewerCanUpdateBid: Bool = false
    ) -> ContentDetailContent {
        let category = GigsCategory.from(backendKey: gig.category)
        let bidCount = gig.bidCount ?? bids.count
        let metaPieces: [String] = [
            distanceLabel(gig.distanceMiles),
            relativeAge(gig.createdAt).map { $0 == "now" ? "Just posted" : "posted \($0) ago" }
        ].compactMap { $0 }
        let openToOffers = GigOffers.isOpen(payType: gig.payType, acceptedBy: gig.acceptedBy)
        let priceLine = openToOffers ? GigOffers.label : gig.price.map { gigPriceLabel($0, payType: gig.payType) }
        let hero = ContentDetailHero(
            title: gig.title,
            categoryChip: ContentDetailCategoryChip(
                label: (gig.category?.trimmingCharacters(in: .whitespacesAndNewlines)).flatMap { $0.isEmpty ? nil : $0 } ?? category.label,
                category: category
            ),
            meta: metaPieces.isEmpty ? nil : metaPieces.joined(separator: " · "),
            priceLine: priceLine,
            // The poster's own price is the price, not a budget to bid against.
            priceCaption: gig.price != nil && !openToOffers && gig.priceStyle?.hasPostersPrice != true ? "budget" : nil
        )
        var modules = showsAwarded(gig, viewerUserId) ? [awardedModule(gig: gig, bids: bids, viewer: viewerUserId)] : []
        if let body = gig.description, !body.isEmpty {
            modules.append(.description(ContentDetailDescription(title: "What needs doing", icon: .clipboardList, body: body)))
        }
        modules.append(contentsOf: [includedModule(gig), factsModule(gig, viewerUserId: viewerUserId)].compactMap(\.self))
        modules.append(contentsOf: locationModules(gig))
        if let mapModule = locationMapModule(for: gig) {
            modules.append(mapModule)
        }
        if let window = windowModule(gig) {
            modules.append(window)
        } else if let scheduledStart = gig.scheduledStart, !scheduledStart.isEmpty {
            modules.append(.captionedText(ContentDetailCaptionedText(
                title: "When", icon: .calendar, label: formatScheduledStart(scheduledStart)
            )))
        } else if let deadline = gig.deadline, !deadline.isEmpty {
            modules.append(.captionedText(ContentDetailCaptionedText(
                title: "By", icon: .calendar, label: formatScheduledStart(deadline)
            )))
        }
        if let photos = photoStripModule(gig) {
            modules.append(photos)
        }
        // The interactive owner panel (scroll footer) supersedes the
        // read-only module on open gigs the viewer owns.
        if suppressBidsModule {
            // no-op — `gigDetail.bids` renders below the modules.
        } else if bidCount > 0, !bids.isEmpty {
            modules.append(.bids(ContentDetailBidsModule(
                title: offerCount(bidCount, gig),
                sub: bidRangeSub(bids),
                bids: bids.map { projectBid($0, acceptedBy: gig.acceptedBy, includeHistory: includeBidHistory) }
            )))
        } else if bidCount == 0, gig.status?.lowercased() == "open", viewerUserId == nil || viewerUserId != gig.userId,
                  gig.priceStyle?.hasPostersPrice != true {
            // Only an open task nobody has bid on yet; a non-owner can't list the
            // bids, so the count (not the empty list) decides.
            modules.append(.callout(ContentDetailCallout(
                identifier: "be-first",
                style: .empty,
                tone: .dashed,
                icon: .handCoins,
                iconTone: .primary,
                title: "Be the first to bid",
                subtitle: "Review the task and send an offer if you can help."
            )))
        }
        // The assigned worker viewing an in-progress task gets the
        // completion affordance (→ Delivery Proof sheet) instead of the
        // bidder dock; everyone else sees the standard "Place bid" path.
        let statusLabel = openLabel(bidCount, gig)
        let statusPill = canMarkDelivered
            ? ContentDetailPill(label: "In progress", icon: .circle, tone: .warning)
            : ContentDetailPill(label: statusLabel, icon: .circle, tone: .warning)
        let dock = taskV2Dock(
            canMarkDelivered: canMarkDelivered,
            canTip: canTip,
            canInstantAccept: canInstantAccept,
            viewerCanUpdateBid: viewerCanUpdateBid
        )
        return ContentDetailContent(
            kind: .gig,
            statusPill: statusPill,
            hero: hero,
            statStrip: statRows(gig),
            counterparty: posterCounterparty(gig: gig, viewerUserId: viewerUserId),
            modules: modules,
            trustCapsules: [],
            dock: dock
        )
    }

    /// "3 offers" on a price the poster set, "3 bids" elsewhere.
    private static func offerCount(_ count: Int, _ gig: GigDTO) -> String {
        let one = gig.priceStyle?.hasPostersPrice == true ? "offer" : "bid"
        return "\(count) \(count == 1 ? one : one + "s")"
    }

    /// The open pill. Nobody makes offers on a Need now task, so it counts none.
    private static func openLabel(_ count: Int, _ gig: GigDTO) -> String {
        if gig.priceStyle == .needNow { return "Open" }
        if count > 0 { return "Open · \(offerCount(count, gig))" }
        return gig.priceStyle == .setPrice ? "Open · No offers yet" : "Open · No bids yet"
    }

    /// A09.1 "Photos · N" strip when the gig carries uploaded attachments.
    /// Each tile renders the poster's real attachment; the deterministic
    /// gradient keyed off the URL is the loading / failure fallback.
    private static func photoStripModule(_ gig: GigDTO) -> ContentDetailModule? {
        guard let attachments = gig.attachments, !attachments.isEmpty else { return nil }
        return .photoStrip(ContentDetailPhotoStrip(
            title: "Photos",
            icon: .image,
            countLabel: "\(attachments.count)",
            tiles: attachments.map { url in
                ContentDetailPhotoTile(
                    id: url,
                    gradient: ListingGradient.from(id: url),
                    icon: .image,
                    imageURL: URL(string: url)
                )
            }
        ))
    }

    /// A09.1 bids subheader — "low $X · high $Y" once two or more live
    /// bids carry amounts; nil otherwise.
    private static func bidRangeSub(_ bids: [GigBidDTO]) -> String? {
        let amounts = bids.compactMap { $0.bidAmount ?? $0.amount }
        guard amounts.count >= 2, let low = amounts.min(), let high = amounts.max() else { return nil }
        return "low \(bidAmountLabel(low)) · high \(bidAmountLabel(high))"
    }

    private static func bidAmountLabel(_ amount: Double) -> String {
        amount.truncatingRemainder(dividingBy: 1) == 0 ? "$\(Int(amount))" : String(format: "$%.2f", amount)
    }

    /// Pickup → drop-off two-stop card when both ends are known, else the
    /// single-address "Where" row.
    private static func locationModules(_ gig: GigDTO) -> [ContentDetailModule] {
        if let pickup = gig.pickupAddress, !pickup.isEmpty,
           let dropoff = gig.dropoffAddress, !dropoff.isEmpty {
            let stops = [
                ContentDetailTwoStop.Stop(
                    letter: "A", tone: .primary, address: pickup, distance: distanceLabel(gig.distanceMiles)
                ),
                ContentDetailTwoStop.Stop(letter: "B", tone: .success, address: dropoff, distance: nil)
            ]
            let card = ContentDetailTwoStop(title: "Pickup → drop-off", icon: .mapPin, stops: stops)
            return [.twoStop(card)]
        }
        if let pickup = gig.pickupAddress, !pickup.isEmpty {
            let row = ContentDetailDetailRow(
                title: "Where",
                sectionIcon: .mapPin,
                rowIcon: .mapPin,
                label: pickup,
                trailing: distanceLabel(gig.distanceMiles),
                mapsAddress: pickup
            )
            return [.detailRow(row)]
        }
        if let address = unlockedAddress(gig) {
            let row = ContentDetailDetailRow(
                title: "Where",
                sectionIcon: .mapPin,
                rowIcon: .mapPin,
                label: address,
                trailing: nil,
                mapsAddress: [address, gig.exactState ?? ""].filter { !$0.isEmpty }.joined(separator: ", ")
            )
            return [.detailRow(row)]
        }
        return []
    }

    /// The task's address in words, for its poster and the helper they picked: the server sends it to nobody else.
    private static func unlockedAddress(_ gig: GigDTO) -> String? {
        guard gig.locationUnlocked == true,
              let street = gig.exactAddress?.trimmingCharacters(in: .whitespacesAndNewlines), !street.isEmpty
        else { return nil }
        let city = gig.exactCity?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return city.isEmpty || street.localizedCaseInsensitiveContains(city) ? street : "\(street), \(city)"
    }

    /// Privacy-aware mini map when coordinates are available.
    private static func locationMapModule(for gig: GigDTO) -> ContentDetailModule? {
        guard let coordinate = resolveMapCoordinate(gig) else { return nil }
        let approximate = !(gig.locationUnlocked ?? false)
        let footnote = approximate
            ? "Approximate area — the circle covers ~500m around the actual location. Tap to explore."
            : "Tap to pan and zoom the map."
        let category = GigsCategory.from(backendKey: gig.category)
        return .locationMap(ContentDetailLocationMap(
            latitude: coordinate.latitude,
            longitude: coordinate.longitude,
            isApproximate: approximate,
            footnote: footnote,
            category: category
        ))
    }

    private static func resolveMapCoordinate(_ gig: GigDTO) -> (latitude: Double, longitude: Double)? {
        if let lat = gig.latitude, let lng = gig.longitude { return (lat, lng) }
        if let lat = gig.location?.latitude, let lng = gig.location?.longitude { return (lat, lng) }
        if let lat = gig.approxLocation?.latitude, let lng = gig.approxLocation?.longitude {
            return (lat, lng)
        }
        return nil
    }

    // MARK: V1 (legacy Gig) — sparse + awarded terminal state

    private static func projectGigV1(
        gig: GigDTO,
        bids: [GigBidDTO],
        includeBidHistory: Bool,
        canTip: Bool = false,
        viewerUserId: String? = nil,
        suppressBidsModule: Bool = false,
        viewerCanUpdateBid: Bool = false
    ) -> ContentDetailContent {
        let awarded = isAwarded(gig)
        let bidCount = gig.bidCount ?? bids.count
        let metaPieces: [String] = [
            distanceLabel(gig.distanceMiles),
            gig.scheduledStart.flatMap { $0.isEmpty ? nil : formatScheduledStart($0) }
        ].compactMap { $0 }
        let openToOffers = GigOffers.isOpen(payType: gig.payType, acceptedBy: gig.acceptedBy)
        let priceLine = openToOffers ? GigOffers.label : gig.price.map { gigPriceLabel($0, payType: gig.payType) }
        let hero = ContentDetailHero(
            title: gig.title,
            categoryChip: nil,
            meta: metaPieces.isEmpty ? nil : metaPieces.joined(separator: " · "),
            priceLine: priceLine,
            priceCaption: gig.price == nil || openToOffers || gig.priceStyle?.hasPostersPrice == true
                ? nil : (awarded ? "winning bid" : "budget")
        )
        var modules: [ContentDetailModule] = []
        if awarded && gig.automaticBooking == nil || showsAwarded(gig, viewerUserId) {
            modules.append(awardedModule(gig: gig, bids: bids, viewer: viewerUserId))
        }
        if let body = gig.description, !body.isEmpty {
            modules.append(.description(ContentDetailDescription(title: "Description", icon: nil, body: body)))
        }
        modules.append(contentsOf: [includedModule(gig), factsModule(gig, viewerUserId: viewerUserId)].compactMap(\.self))
        modules.append(contentsOf: locationModules(gig))
        if let mapModule = locationMapModule(for: gig) {
            modules.append(mapModule)
        }
        if !bids.isEmpty, !suppressBidsModule {
            modules.append(.bids(ContentDetailBidsModule(
                title: offerCount(bidCount, gig),
                sub: awarded ? "closed" : nil,
                bids: bids.map { projectBid($0, acceptedBy: awarded ? gig.acceptedBy : nil, includeHistory: includeBidHistory) }
            )))
        }
        return ContentDetailContent(
            kind: .gig,
            statusPill: awarded
                ? ContentDetailPill(label: "Awarded", icon: .check, tone: .success)
                : ContentDetailPill(label: "Open", icon: .circle, tone: .warning),
            hero: hero,
            statStrip: [],
            counterparty: posterCounterparty(gig: gig, viewerUserId: viewerUserId),
            modules: modules,
            trustCapsules: [],
            dock: gigV1Dock(canTip: canTip, awarded: awarded, viewerCanUpdateBid: viewerCanUpdateBid)
        )
    }

    /// Somebody was picked, and the viewer is one of the two.
    private static func isForViewer(_ gig: GigDTO, _ viewer: String?) -> Bool {
        guard let viewer, let helper = gig.acceptedBy, !helper.isEmpty else { return false }
        return gig.status?.lowercased() != "cancelled" && [helper, gig.userId].contains(viewer)
    }

    /// A booking by Pantopus has a card of its own: nobody "picked" there.
    private static func showsAwarded(_ gig: GigDTO, _ viewer: String?) -> Bool {
        gig.automaticBooking == nil && isForViewer(gig, viewer)
    }

    private static func awardedModule(gig: GigDTO, bids: [GigBidDTO], viewer: String?) -> ContentDetailModule {
        let words = awardedWords(gig: gig, name: awardWinnerName(gig: gig, bids: bids), viewer: viewer)
        return .callout(ContentDetailCallout(
            identifier: "awarded",
            style: .banner,
            tone: .success,
            icon: .check,
            iconTone: .success,
            title: words.title,
            subtitle: words.line
        ))
    }

    /// The two who have the task read whose it is; everybody else, that it is taken.
    private static func awardedWords(gig: GigDTO, name: String?, viewer: String?) -> (title: String, line: String) {
        let ago = relativeAge(gig.acceptedAt).map { $0 == "now" ? "just now" : "\($0) ago" }
        let picked = ago.map { "Picked \($0)" } ?? ""
        if let viewer, viewer == gig.acceptedBy { return ("You’re the helper", picked) }
        // The name comes with the offers, a moment after the page.
        if let viewer, viewer == gig.userId { return ("You picked \(name ?? "a helper")", picked) }
        let closed = gig.priceStyle?.hasPostersPrice == true ? "no longer open" : "bidding now closed"
        return (name.map { "Awarded to \($0)" } ?? "Awarded", [ago, closed].compactMap { $0 }.joined(separator: " · "))
    }

    /// V1 dock: tip → bidding-closed (awarded) → update-bid (viewer already
    /// bid) → place-bid.
    private static func gigV1Dock(
        canTip: Bool,
        awarded: Bool,
        viewerCanUpdateBid: Bool
    ) -> ContentDetailDock {
        if canTip { return tipDock }
        if awarded {
            return ContentDetailDock(
                secondary: ContentDetailDockButton(label: "Message", icon: .send),
                primary: ContentDetailDockButton(label: "Bidding closed", icon: .lock, enabled: false)
            )
        }
        if viewerCanUpdateBid { return updateBidDock }
        return ContentDetailDock(
            secondary: ContentDetailDockButton(label: "Message", icon: .send),
            primary: ContentDetailDockButton(label: "Place bid")
        )
    }

    private static func isAwarded(_ gig: GigDTO) -> Bool {
        guard let accepted = gig.acceptedBy, !accepted.isEmpty else { return false }
        switch gig.status {
        case "accepted", "awarded", "completed", "in_progress": return true
        default: return false
        }
    }

    private static func awardWinnerName(gig: GigDTO, bids: [GigBidDTO]) -> String? {
        let winner = bids.first { $0.userId == gig.acceptedBy }
        return winner?.bidder?.resolvedDisplayName
    }

    private static func statRows(_ gig: GigDTO) -> [ContentDetailStat] {
        var out: [ContentDetailStat] = []
        if let scheduled = gig.scheduledStart, !scheduled.isEmpty {
            out.append(ContentDetailStat(top: formatScheduledDate(scheduled), bottom: "fixed date"))
        } else if let schedule = gig.scheduleType, !schedule.isEmpty {
            out.append(ContentDetailStat(top: schedule.replacingOccurrences(of: "_", with: " ").capitalized, bottom: "schedule"))
        }
        if let archetype = gig.taskArchetype, !archetype.isEmpty {
            out.append(ContentDetailStat(top: archetype.replacingOccurrences(of: "_", with: " ").capitalized, bottom: "type"))
        }
        // Launch cut #4 (Open gigs): the bidding format (instant / offers / quotes) isn't shown.
        if let engagement = gig.engagementMode, !engagement.isEmpty, LaunchFeatures.openGigs {
            let mode = switch gig.priceStyle {
            case .setPrice: "Set price"
            case .needNow: "Need now"
            case .quotes where getsBids(gig): "Bids"
            default: engagement.replacingOccurrences(of: "_", with: " ").capitalized
            }
            out.append(ContentDetailStat(top: mode, bottom: "mode"))
        }
        return Array(out.prefix(3))
    }

    private static func projectBid(_ bid: GigBidDTO, acceptedBy: String?, includeHistory: Bool) -> ContentDetailBidRow {
        let history = includeHistory ? bid.helperHistory : nil
        let reviews = history?.reviews
        let name = bid.bidder?.resolvedDisplayName ?? "Bidder"
        let initials = name.split(separator: " ").prefix(2).compactMap { $0.first.map(String.init) }.joined().uppercased()
        let amount = bid.bidAmount ?? bid.amount ?? 0
        let amountLabel = bidAmountLabel(amount)
        let awarded = acceptedBy?.isEmpty == false
        let won = awarded && bid.userId == acceptedBy
        let dimmed = awarded && !won
        return ContentDetailBidRow(
            id: bid.id,
            initials: initials.isEmpty ? "?" : initials,
            displayName: name,
            avatarColor: "primary",
            ratingLine: reviews?.average,
            amount: amountLabel,
            verified: bid.hasVerifiedHome,
            won: won,
            dimmed: dimmed,
            userId: bid.userId,
            paidTaskCount: history?.gigsCompleted,
            reviewCount: reviews?.count
        )
    }

    private static func gigPriceLabel(_ price: Double, payType: String?) -> String {
        let base = price.truncatingRemainder(dividingBy: 1) == 0 ? "$\(Int(price))" : String(format: "$%.2f", price)
        switch payType {
        case "hourly": return "\(base) / hr"
        case "per_session": return "\(base) / session"
        case "per_walk": return "\(base) / walk"
        case "per_visit": return "\(base) / visit"
        default: return base
        }
    }

    static func distanceLabel(_ miles: Double?) -> String? {
        guard let miles else { return nil }
        if miles < 0.1 { return "< 0.1 mi" }
        if miles < 10 { return String(format: "%.1f mi", miles) }
        return "\(Int(miles)) mi"
    }

    private static func relativeAge(_ timestamp: String?) -> String? {
        guard let timestamp else { return nil }
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let date = parser.date(from: timestamp) ?? ISO8601DateFormatter().date(from: timestamp)
        guard let date else { return nil }
        let interval = Date().timeIntervalSince(date)
        if interval < 60 { return "now" }
        if interval < 3600 { return "\(Int(interval / 60))m" }
        if interval < 86400 { return "\(Int(interval / 3600))h" }
        if interval < 604_800 { return "\(Int(interval / 86400))d" }
        return "\(Int(interval / 604_800))w"
    }

    private static func formatScheduledStart(_ iso: String) -> String {
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let date = parser.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
        guard let date else { return iso }
        let formatter = DateFormatter()
        formatter.dateFormat = "EEE MMM d · h:mm a"
        return formatter.string(from: date)
    }

    /// Date-only variant used for the V2 stat strip's first cell.
    private static func formatScheduledDate(_ iso: String) -> String {
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let date = parser.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
        guard let date else { return iso }
        let formatter = DateFormatter()
        formatter.dateFormat = "EEE MMM d"
        return formatter.string(from: date)
    }
}
