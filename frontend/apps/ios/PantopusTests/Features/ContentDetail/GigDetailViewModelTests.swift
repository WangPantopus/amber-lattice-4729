//
//  GigDetailViewModelTests.swift
//  PantopusTests
//
//  Work item C — the gig-detail bookmark toggle. Covers the
//  `viewer_has_saved` seed on load, the optimistic flip (save + unsave
//  endpoints), the revert-on-failure path, and the in-flight debounce.
//

import XCTest
@testable import Pantopus

// swiftlint:disable line_length multiline_literal_brackets

// swiftlint:disable file_length type_body_length

@MainActor
final class GigDetailViewModelTests: XCTestCase {
    override func setUp() {
        super.setUp()
        SequencedURLProtocol.reset()
    }

    private func makeAPI() -> APIClient {
        APIClient(
            environment: .current,
            session: SequencedURLProtocol.makeSession(),
            retryPolicy: .none
        )
    }

    /// Viewer is NOT the owner so `load()` issues exactly two requests:
    /// detail + questions (no owner-only bids fetch).
    private func makeVM() -> GigDetailViewModel {
        // Use the fixture's session for worker refreshes, even on a signed-in simulator.
        let identity: () -> GigStopViewModel.Identity? = {
            .init(actor: "viewer-1", session: "viewer-session", origin: "synthetic-origin")
        }
        return GigDetailViewModel(gigId: "g1", api: makeAPI(), currentUserId: "viewer-1", tipIdentity: identity)
    }

    private static func gigEnvelope(saved: Bool) -> String {
        """
        {"gig":{
          "id":"g1","title":"Hang 3 shelves","description":"IKEA Lack shelves.",
          "price":60,"category":"handyman","status":"open",
          "user_id":"owner-1","viewer_has_saved":\(saved)
        }}
        """
    }

    private static let questionsJSON = #"{"questions":[]}"#

    private func loadVM(saved: Bool) async -> GigDetailViewModel {
        SequencedURLProtocol.sequence = [
            .status(200, body: Self.gigEnvelope(saved: saved)),
            .status(200, body: Self.questionsJSON)
        ]
        let vm = makeVM()
        await vm.load()
        return vm
    }

    // MARK: - Seed

    func testLoadSeedsSavedStateFromPayload() async {
        let vm = await loadVM(saved: true)
        XCTAssertTrue(vm.isSaved)
    }

    func testLoadDefaultsUnsavedWhenFlagAbsent() async {
        SequencedURLProtocol.sequence = [
            .status(200, body: #"{"gig":{"id":"g1","title":"t","user_id":"owner-1","status":"open"}}"#),
            .status(200, body: Self.questionsJSON)
        ]
        let vm = makeVM()
        await vm.load()
        XCTAssertFalse(vm.isSaved)
    }

    // MARK: - Optimistic toggle

    func testToggleSavePostsSaveAndSticks() async {
        let vm = await loadVM(saved: false)
        SequencedURLProtocol.sequence = [.status(200, body: #"{"success":true}"#)]
        let ok = await vm.toggleSave()
        XCTAssertTrue(ok)
        XCTAssertTrue(vm.isSaved)
        XCTAssertFalse(vm.isSaveInFlight)
        let last = SequencedURLProtocol.capturedRequests.last
        XCTAssertEqual(last?.httpMethod, "POST")
        XCTAssertEqual(last?.url?.path, "/api/gigs/g1/save")
    }

    func testToggleSaveOnSavedGigDeletes() async {
        let vm = await loadVM(saved: true)
        SequencedURLProtocol.sequence = [.status(200, body: #"{"success":true}"#)]
        let ok = await vm.toggleSave()
        XCTAssertTrue(ok)
        XCTAssertFalse(vm.isSaved)
        let last = SequencedURLProtocol.capturedRequests.last
        XCTAssertEqual(last?.httpMethod, "DELETE")
        XCTAssertEqual(last?.url?.path, "/api/gigs/g1/save")
    }

    func testToggleSaveFailureRevertsOptimisticFlip() async {
        let vm = await loadVM(saved: false)
        SequencedURLProtocol.sequence = [.status(500, body: "{}")]
        let ok = await vm.toggleSave()
        XCTAssertFalse(ok, "Failure reports false so the view can toast.")
        XCTAssertFalse(vm.isSaved, "The optimistic flip reverts on failure.")
        XCTAssertFalse(vm.isSaveInFlight)
    }

    func testToggleSaveBeforeLoadIsNoOp() async {
        let vm = makeVM()
        let ok = await vm.toggleSave()
        XCTAssertTrue(ok, "No gig yet — nothing to do, nothing to toast.")
        XCTAssertFalse(vm.isSaved)
        XCTAssertTrue(SequencedURLProtocol.capturedRequests.isEmpty)
    }

    // MARK: - Phase 5 — owner bids panel (reject / counter / accept)

    private static func gigJSON(_ fields: String) -> String {
        #"{"gig":{"id":"g1","title":"Hang 3 shelves",\#(fields)}}"#
    }

    private static let pendingBidJSON =
        #"{"bids":[{"id":"b1","user_id":"bidder-1","bid_amount":55,"status":"pending","#
            + #""message":"Can do today","created_at":"2026-06-01T00:00:00Z","#
            + #""bidder":{"id":"bidder-1","displayName":"Sam Doe","verified":true}}]}"#

    /// Route-keyed stubs so conditional lifecycle fetches can't shift a
    /// strict FIFO sequence.
    private func stubRoutes(_ routes: [String: [SequencedURLProtocol.Response]]) {
        SequencedURLProtocol.routeResponses = routes
    }

    private func makeOwnerVM(
        presenter: StubAcceptPresenter = StubAcceptPresenter(),
        emitRecorder: EmitRecorder = EmitRecorder(),
        identity: (() -> GigStopViewModel.Identity?)? = nil
    ) -> GigDetailViewModel {
        let api = makeAPI()
        return GigDetailViewModel(
            gigId: "g1",
            api: api,
            checkout: CheckoutCoordinator(api: api, presenter: presenter),
            bidAcceptance: GigBidAcceptanceCoordinator(
                api: api,
                checkout: CheckoutCoordinator(api: api, presenter: presenter)
            ) { "origin|owner|session" },
            currentUserId: "owner-1",
            tipIdentity: identity,
            roomEvents: { _ in AsyncStream { $0.finish() } },
            emitRoom: { event, gigId in emitRecorder.events.append("\(event):\(gigId)") }
        )
    }

    func testOwnerOpenGigLoadsBidsPanelAndSuppressesModule() async {
        stubRoutes([
            "/api/gigs/g1": [.status(200, body: Self.gigJSON(#""status":"open","user_id":"owner-1","is_v2":true"#))],
            "/api/gigs/g1/bids": [.status(200, body: Self.pendingBidJSON)],
            "/api/gigs/g1/questions": [.status(200, body: Self.questionsJSON)]
        ])
        let vm = makeOwnerVM()
        await vm.load()
        XCTAssertTrue(vm.showOwnerBidsPanel)
        XCTAssertEqual(vm.ownerBids.map(\.id), ["b1"])
        guard case let .loaded(content) = vm.state else { return XCTFail("Expected .loaded") }
        XCTAssertFalse(
            content.modules.contains { if case .bids = $0 { true } else { false } },
            "The interactive panel supersedes the read-only bids module on open owned gigs."
        )
    }

    func testRejectBidPostsAndDimsRow() async {
        stubRoutes([
            "/api/gigs/g1": [.status(200, body: Self.gigJSON(#""status":"open","user_id":"owner-1""#))],
            "/api/gigs/g1/bids": [.status(200, body: Self.pendingBidJSON)],
            "/api/gigs/g1/questions": [.status(200, body: Self.questionsJSON)],
            "/api/gigs/g1/bids/b1/reject": [.status(200, body: #"{"message":"Bid rejected successfully"}"#)]
        ])
        let vm = makeOwnerVM()
        await vm.load()
        let error = await vm.rejectBid(bidId: "b1")
        XCTAssertNil(error)
        XCTAssertEqual(vm.ownerBids.first?.status, "rejected")
        let request = SequencedURLProtocol.capturedRequests.last
        XCTAssertEqual(request?.httpMethod, "POST")
        XCTAssertEqual(request?.url?.path, "/api/gigs/g1/bids/b1/reject")
    }

    func testCounterBidPostsAndFlipsRowToCountered() async {
        stubRoutes([
            "/api/gigs/g1": [.status(200, body: Self.gigJSON(#""status":"open","user_id":"owner-1""#))],
            "/api/gigs/g1/bids": [.status(200, body: Self.pendingBidJSON)],
            "/api/gigs/g1/questions": [.status(200, body: Self.questionsJSON)],
            "/api/gigs/g1/bids/b1/counter": [.status(200, body: #"{"bid":{"id":"b1","status":"countered","counter_amount":48}}"#)]
        ])
        let vm = makeOwnerVM()
        await vm.load()
        let error = await vm.counterBid(bidId: "b1", amount: 48, message: "Meet me at $48?")
        XCTAssertNil(error)
        XCTAssertEqual(vm.ownerBids.first?.status, "countered")
        XCTAssertEqual(vm.ownerBids.first?.counterAmount, 48)
        XCTAssertEqual(SequencedURLProtocol.capturedRequests.last?.url?.path, "/api/gigs/g1/bids/b1/counter")
    }

    func testAcceptBidFreeGigSkipsPaymentSheet() async {
        stubRoutes([
            "/api/gigs/g1": [
                .status(200, body: Self.gigJSON(#""status":"open","user_id":"owner-1""#)),
                .status(200, body: Self.gigJSON(#""status":"assigned","user_id":"owner-1","accepted_by":"bidder-1""#))
            ],
            "/api/gigs/g1/bids": [
                .status(200, body: Self.pendingBidJSON),
                .status(200, body: Self.pendingBidJSON)
            ],
            "/api/gigs/g1/questions": [
                .status(200, body: Self.questionsJSON),
                .status(200, body: Self.questionsJSON)
            ],
            "/api/gigs/g1/bids/b1/accept": [.status(200, body: #"{"bid":{"id":"b1","status":"accepted"},"message":"ok"}"#)],
            "/api/gigs/g1/no-show-check": [.status(200, body: #"{"can_report":false,"reason":"Too early"}"#)]
        ])
        let presenter = StubAcceptPresenter()
        let vm = makeOwnerVM(presenter: presenter)
        await vm.load()
        let outcome = await vm.acceptBid(bidId: "b1")
        XCTAssertEqual(outcome, .accepted)
        XCTAssertEqual(presenter.presentPaymentCallCount, 0, "Free gigs never see PaymentSheet.")
        XCTAssertEqual(vm.activePhase, .assigned, "Silent refresh lands on the assigned state.")
    }

    func testAcceptBidPaidGigFinalizesAfterPaymentSheet() async {
        stubRoutes([
            "/api/gigs/g1": [
                .status(200, body: Self.gigJSON(#""status":"open","user_id":"owner-1","price":60"#)),
                .status(200, body: Self.gigJSON(#""status":"assigned","user_id":"owner-1","accepted_by":"bidder-1","price":60"#))
            ],
            "/api/gigs/g1/bids": [
                .status(200, body: Self.pendingBidJSON),
                .status(200, body: Self.pendingBidJSON)
            ],
            "/api/gigs/g1/questions": [
                .status(200, body: Self.questionsJSON),
                .status(200, body: Self.questionsJSON)
            ],
            "/api/gigs/g1/bids/b1/accept": [.status(
                200,
                body: #"{"bid":{"id":"b1","status":"pending_payment"},"amountCents":6000,"currency":"usd","requiresPaymentSetup":true,"clientSecret":"pi_x","customer":"cus","ephemeralKey":"ek","publishableKey":"pk"}"#
            )],
            "/api/gigs/g1/bids/b1/finalize-accept": [.status(200, body: #"{"bid":{"id":"b1","status":"accepted"}}"#)],
            "/api/gigs/g1/no-show-check": [.status(200, body: #"{"can_report":false}"#)]
        ])
        let presenter = StubAcceptPresenter()
        presenter.outcome = .completed
        let vm = makeOwnerVM(presenter: presenter)
        await vm.load()
        let outcome = await vm.acceptBid(bidId: "b1")
        XCTAssertEqual(outcome, .accepted)
        XCTAssertEqual(presenter.presentPaymentCallCount, 1)
        let paths = SequencedURLProtocol.capturedRequests.compactMap { $0.url?.path }
        XCTAssertTrue(paths.contains("/api/gigs/g1/bids/b1/finalize-accept"))
    }

    // MARK: - Phase 5 — instant accept

    func testInstantAcceptGateAndCall() async {
        stubRoutes([
            "/api/gigs/g1": [
                .status(200, body: Self.gigJSON(#""status":"open","user_id":"owner-1","engagement_mode":"instant_accept","is_v2":true"#)),
                .status(
                    200,
                    body: Self
                        .gigJSON(
                            #""status":"assigned","user_id":"owner-1","accepted_by":"viewer-1","engagement_mode":"instant_accept","is_v2":true"#
                        )
                )
            ],
            "/api/gigs/g1/questions": [
                .status(200, body: Self.questionsJSON),
                .status(200, body: Self.questionsJSON)
            ],
            "/api/gigs/g1/instant-accept": [.status(200, body: #"{"message":"Task accepted successfully","paymentRequired":false}"#)]
        ])
        let vm = makeVM()
        await vm.load()
        XCTAssertTrue(vm.canInstantAccept)
        guard case let .loaded(content) = vm.state else { return XCTFail("Expected .loaded") }
        XCTAssertEqual(content.dock.primary.label, "Accept this task")
        XCTAssertEqual(content.dock.primary.icon, .zap)
        let error = await vm.instantAccept()
        XCTAssertNil(error)
        XCTAssertTrue(SequencedURLProtocol.capturedRequests.contains { $0.url?.path == "/api/gigs/g1/instant-accept" })
        XCTAssertFalse(vm.canInstantAccept, "Assigned after refresh — gate closes.")
        XCTAssertEqual(vm.activePhase, .assigned)
    }

    func testInstantAcceptGateClosedForOwnerAndNonInstantModes() throws {
        let instant = try JSONDecoder().decode(
            GigDTO.self,
            from: Data(#"{"id":"g1","title":"t","status":"open","engagement_mode":"instant_accept"}"#.utf8)
        )
        XCTAssertTrue(GigDetailViewModel.viewerCanInstantAccept(gig: instant, viewerIsOwner: false, signedIn: true))
        XCTAssertFalse(GigDetailViewModel.viewerCanInstantAccept(gig: instant, viewerIsOwner: true, signedIn: true))
        XCTAssertFalse(GigDetailViewModel.viewerCanInstantAccept(gig: instant, viewerIsOwner: false, signedIn: false))
        let bidding = try JSONDecoder().decode(
            GigDTO.self,
            from: Data(#"{"id":"g1","title":"t","status":"open","engagement_mode":"bidding"}"#.utf8)
        )
        XCTAssertFalse(GigDetailViewModel.viewerCanInstantAccept(gig: bidding, viewerIsOwner: false, signedIn: true))
    }

    // MARK: - Phase 5 — active-task lifecycle

    /// Viewer "viewer-1" is the assigned worker.
    private func workerGig(_ status: String, extra: String = "") -> String {
        Self.gigJSON(#""status":"\#(status)","user_id":"owner-1","accepted_by":"viewer-1""# + extra)
    }

    func testWorkerAckPostsStartingNow() async {
        stubRoutes([
            "/api/gigs/g1": [
                .status(200, body: workerGig("assigned")),
                .status(200, body: workerGig("assigned", extra: #","worker_ack_status":"starting_now""#))
            ],
            "/api/gigs/g1/questions": [
                .status(200, body: Self.questionsJSON),
                .status(200, body: Self.questionsJSON)
            ],
            "/api/gigs/g1/worker-ack": [.status(200, body: #"{"success":true,"worker_ack_status":"starting_now"}"#)]
        ])
        let vm = makeVM()
        await vm.load()
        XCTAssertEqual(vm.activePhase, .assigned)
        XCTAssertTrue(vm.showWorkerAck)
        XCTAssertTrue(vm.canStartTask)
        guard let target = vm.workerAckTarget else { return XCTFail("Missing assignment") }
        let error = await vm.sendWorkerAck(target)
        XCTAssertNil(error)
        let ack = SequencedURLProtocol.capturedRequests.first { $0.url?.path == "/api/gigs/g1/worker-ack" }
        let body = String(data: ack?.httpBodyData() ?? Data(), encoding: .utf8) ?? ""
        XCTAssertTrue(body.contains(#""expected_assignment":{"#))
        XCTAssertTrue(body.contains(#""accepted_at":null"#))
        XCTAssertTrue(body.contains(#""worker_ack_updated_at":null"#))
        XCTAssertTrue(body.contains(#""worker_ack_status":null"#))
        XCTAssertFalse(vm.showWorkerAck, "Ack affordance hides once acknowledged.")
    }

    func testStartTaskTransitionsToInProgress() async {
        stubRoutes([
            "/api/gigs/g1": [
                .status(200, body: workerGig("assigned")),
                .status(200, body: workerGig("in_progress"))
            ],
            "/api/gigs/g1/questions": [
                .status(200, body: Self.questionsJSON),
                .status(200, body: Self.questionsJSON)
            ],
            "/api/gigs/g1/start": [.status(200, body: workerGig("in_progress", extra: #","started_at":"2026-09-15T12:05:00Z""#))]
        ])
        let tipIdentity: () -> GigStopViewModel.Identity? = {
            .init(actor: "viewer-1", session: "start-session", origin: "synthetic-origin")
        }
        let vm = GigDetailViewModel(gigId: "g1", api: makeAPI(), currentUserId: "viewer-1", tipIdentity: tipIdentity)
        await vm.load()
        let error = await vm.startTask()
        XCTAssertEqual(error, .confirmed)
        XCTAssertTrue(SequencedURLProtocol.capturedRequests.contains { $0.url?.path == "/api/gigs/g1/start" })
        XCTAssertEqual(vm.activePhase, .inProgress)
        XCTAssertFalse(vm.canStartTask)
        XCTAssertTrue(vm.canMarkDelivered, "In-progress worker gets the delivery affordance.")
    }

    // MARK: - Start Work receipt and callback lifetime

    private func startEnvelope(overrides: [String: Any] = [:]) throws -> String {
        var gig: [String: Any] = [
            "id": "g1", "title": "Existing task", "price": 0, "status": "assigned",
            "user_id": "owner-1", "accepted_by": "worker-1", "payment_id": NSNull(),
            "accepted_at": "2026-09-15T12:00:00Z"
        ]
        gig.merge(overrides) { _, newer in newer }
        return try XCTUnwrap(String(data: JSONSerialization.data(withJSONObject: ["gig": gig]), encoding: .utf8))
    }

    private func startedEnvelope(overrides: [String: Any] = [:]) throws -> String {
        var values: [String: Any] = ["status": "in_progress", "started_at": "2026-09-15T12:05:00Z"]
        values.merge(overrides) { _, newer in newer }
        return try startEnvelope(overrides: values)
    }

    private func startVM(
        replies: [SequencedURLProtocol.Response],
        refreshes: [SequencedURLProtocol.Response] = [],
        identity: @escaping () -> GigStopViewModel.Identity? = {
            .init(actor: "worker-1", session: "start-session", origin: "synthetic-origin")
        }
    ) async throws -> GigDetailViewModel {
        let routes: [String: [SequencedURLProtocol.Response]] = try [
            "/api/gigs/g1": [.status(200, body: startEnvelope())] + refreshes,
            "/api/gigs/g1/start": replies,
            "/api/gigs/g1/questions": Array(repeating: .status(200, body: Self.questionsJSON), count: 5),
            "/api/gigs/g1/payment": Array(repeating: .status(200, body: "{\"payment\":null}"), count: 5),
            "/api/gigs/g1/change-orders": Array(repeating: .status(200, body: "{\"change_orders\":[]}"), count: 5),
            "/api/gigs/g1/no-show-check": Array(repeating: .status(200, body: "{\"can_report\":false}"), count: 5)
        ]
        let vm = GigDetailViewModel(
            gigId: "g1",
            api: APIClient(session: SequencedURLProtocol.makeSession(routeResponses: routes), retryPolicy: .none),
            currentUserId: "worker-1",
            tipIdentity: identity,
            roomEvents: { _ in AsyncStream { $0.finish() } },
            emitRoom: { _, _ in }
        )
        await vm.load()
        XCTAssertTrue(vm.canStartTask)
        return vm
    }

    private func waitForStartRequest(count: Int = 1) async {
        for _ in 0..<100 {
            if proofRequests("/api/gigs/g1/start").count >= count { return }
            try? await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("Expected Start Work request")
    }

    private func releaseStartGate(_ gate: String) async {
        for _ in 0..<100 {
            if SequencedURLProtocol.release(gate) { return }
            try? await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("Expected held response")
    }

    private var detailReadCount: Int {
        SequencedURLProtocol.capturedRequests.filter { $0.url?.path == "/api/gigs/g1" }.count
    }

    func testStartRejectsMissingOrMismatchedSavedReceipt() async throws {
        let mismatches: [[String: Any]] = [
            ["id": "other"], ["user_id": "other"], ["accepted_by": "other"],
            ["accepted_at": "2026-09-15T12:01:00Z"], ["payment_id": "other"],
            ["price": 1], ["status": "assigned"], ["started_at": NSNull()], ["started_at": "invalid"]
        ]
        let bodies = try ["{}"] + mismatches.map { try startedEnvelope(overrides: $0) }
        for body in bodies {
            SequencedURLProtocol.reset()
            let vm = try await startVM(replies: [.status(200, body: body)], refreshes: [.status(503, body: "{}")])
            let result = await vm.startTask()
            guard case .failed = result else { XCTFail("Unverified receipts cannot trigger the caller's success toast")
                continue
            }
            XCTAssertEqual(detailReadCount, 1, "Do not refresh from an invalid receipt")
        }
    }

    func testStartDebouncesPendingRequest() async throws {
        let vm = try await startVM(
            replies: [.status(200, body: startedEnvelope(), gate: "start")],
            refreshes: [.status(200, body: startedEnvelope())]
        )
        let pending = Task { await vm.startTask() }
        await waitForStartRequest()
        let duplicate = await vm.startTask()
        XCTAssertEqual(duplicate, .ignored)
        XCTAssertEqual(proofRequests("/api/gigs/g1/start").count, 1)
        await releaseStartGate("start")
        _ = await pending.value
    }

    func testStartRetiresReplyAfterSessionReplacement() async throws {
        var identity: GigStopViewModel.Identity? = .init(actor: "worker-1", session: "start-session", origin: "synthetic-origin")
        let vm = try await startVM(
            replies: [.status(200, body: startedEnvelope(), gate: "start")],
            refreshes: [.status(200, body: startedEnvelope())]
        ) { identity }
        let pending = Task { await vm.startTask() }
        await waitForStartRequest()
        identity = .init(actor: "worker-1", session: "replacement", origin: "synthetic-origin")
        await releaseStartGate("start")
        let result = await pending.value
        XCTAssertEqual(result, .ignored)
        XCTAssertEqual(detailReadCount, 1)
        XCTAssertEqual(vm.rawGig?.status, "assigned")
    }

    func testStartRetiresReplyAfterDeparture() async throws {
        let vm = try await startVM(
            replies: [.status(200, body: startedEnvelope(), gate: "start")],
            refreshes: [.status(200, body: startedEnvelope())]
        )
        let pending = Task { await vm.startTask() }
        await waitForStartRequest()
        vm.stopRealtime()
        await releaseStartGate("start")
        let result = await pending.value
        XCTAssertEqual(result, .ignored)
        XCTAssertEqual(detailReadCount, 1)
        XCTAssertEqual(vm.rawGig?.status, "assigned")
    }

    func testStartRetiresReplyAfterSameWorkerReassignment() async throws {
        let replacement = try startEnvelope(overrides: ["accepted_at": "2026-09-15T12:01:00Z"])
        let vm = try await startVM(
            replies: [.status(200, body: startedEnvelope(), gate: "start")],
            refreshes: [.status(200, body: replacement), .status(200, body: startedEnvelope())]
        )
        let pending = Task { await vm.startTask() }
        await waitForStartRequest()
        await vm.refreshSilently()
        await releaseStartGate("start")
        let result = await pending.value
        XCTAssertEqual(result, .ignored)
        XCTAssertEqual(detailReadCount, 2)
        XCTAssertEqual(vm.rawGig?.acceptedAt, "2026-09-15T12:01:00Z")
    }

    func testStartSendsTheDisplayedAssignmentTerms() async throws {
        let vm = try await startVM(replies: [.status(200, body: startedEnvelope())], refreshes: [.status(200, body: startedEnvelope())])
        let result = await vm.startTask()
        XCTAssertEqual(result, .confirmed)
        let request = try XCTUnwrap(proofRequests("/api/gigs/g1/start").first)
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(request.httpBodyData())) as? [String: Any])
        XCTAssertEqual(Set(body.keys), ["expectedAcceptedAt", "expectedPrice", "expectedPaymentId"])
        XCTAssertEqual(body["expectedAcceptedAt"] as? String, "2026-09-15T12:00:00Z")
        XCTAssertEqual(body["expectedPrice"] as? Double, 0)
        XCTAssertTrue(body["expectedPaymentId"] is NSNull, "A displayed null payment is sent explicitly")
    }

    func testStartConflictSurfacesRefreshGuidanceWithoutRefreshing() async throws {
        let conflict = #"{"code":"ASSIGNMENT_CHANGED","error":"The task changed before work could start. Refresh its details."}"#
        let vm = try await startVM(replies: [.status(409, body: conflict)], refreshes: [.status(200, body: startedEnvelope())])
        let result = await vm.startTask()
        guard case let .failed(message) = result else { return XCTFail("A conflict is a reported failure") }
        XCTAssertTrue(message.contains("changed"), message)
        XCTAssertEqual(detailReadCount, 1)
        XCTAssertTrue(vm.canStartTask)
    }

    func testStartDoesNotApplyRefreshAfterSessionReplacement() async throws {
        var identity: GigStopViewModel.Identity? = .init(actor: "worker-1", session: "start-session", origin: "synthetic-origin")
        let vm = try await startVM(
            replies: [.status(200, body: startedEnvelope())],
            refreshes: [.status(200, body: startedEnvelope(), gate: "refresh")]
        ) { identity }
        let pending = Task { await vm.startTask() }
        for _ in 0..<100 where detailReadCount < 2 {
            try? await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertEqual(detailReadCount, 2)
        identity = .init(actor: "other", session: "replacement", origin: "synthetic-origin")
        await releaseStartGate("refresh")
        let result = await pending.value
        XCTAssertEqual(result, .ignored)
        XCTAssertEqual(vm.rawGig?.status, "assigned")
    }

    func testOwnerConfirmCompletionUnlocksTip() async {
        let markedDone = Self
            .gigJSON(#""status":"completed","user_id":"owner-1","accepted_by":"w1","completion_review":"original-loaded-review""#)
        let confirmed = Self.gigJSON(
            #""status":"completed","user_id":"owner-1","accepted_by":"w1","owner_confirmed_at":"2026-06-09T00:00:00Z","completion_review":"original-loaded-review""#
        )
        stubRoutes([
            "/api/gigs/g1": [.status(200, body: markedDone), .status(200, body: confirmed)],
            "/api/gigs/g1/bids": [.status(200, body: #"{"bids":[]}"#), .status(200, body: #"{"bids":[]}"#)],
            "/api/gigs/g1/questions": [
                .status(200, body: Self.questionsJSON),
                .status(200, body: Self.questionsJSON)
            ],
            "/api/reviews/my-pending": [
                .status(200, body: #"{"pending":[{"gig_id":"g1","reviewee_id":"w1","role":"owner","reviewee_name":"Worker"}]}"#),
                .status(200, body: #"{"pending":[{"gig_id":"g1","reviewee_id":"w1","role":"owner","reviewee_name":"Worker"}]}"#)
            ],
            "/api/gigs/g1/complete": [.status(200, body: confirmed)]
        ])
        let vm = makeOwnerVM {
            .init(actor: "owner-1", session: "owner-session", origin: "synthetic-origin")
        }
        await vm.load()
        XCTAssertEqual(vm.activePhase, .markedDone)
        XCTAssertTrue(vm.canConfirmCompletion)
        XCTAssertFalse(vm.canTip)
        let error = await vm.confirmCompletion()
        XCTAssertEqual(error, .confirmed)
        XCTAssertTrue(SequencedURLProtocol.capturedRequests.contains { $0.url?.path == "/api/gigs/g1/complete" })
        let command = SequencedURLProtocol.capturedRequests.first { $0.url?.path == "/api/gigs/g1/complete" }
        let body = String(data: command?.httpBodyData() ?? Data(), encoding: .utf8) ?? ""
        XCTAssertTrue(body.contains("original-loaded-review"))
        XCTAssertTrue(body.contains("expectedReview"))
        XCTAssertEqual(vm.activePhase, .confirmed)
        XCTAssertFalse(vm.canConfirmCompletion)
        XCTAssertTrue(vm.canTip, "Confirmed completion unlocks the Block 3D tip dock.")
    }

    private func ownerConfirmationVM(
        reply: SequencedURLProtocol.Response,
        identity: @escaping () -> GigStopViewModel.Identity? = {
            .init(actor: "owner-1", session: "owner-session", origin: "synthetic-origin")
        }
    ) async -> GigDetailViewModel {
        let body = Self.gigJSON(#""status":"completed","user_id":"owner-1","accepted_by":"w1","completion_review":"owner-review""#)
        stubRoutes([
            "/api/gigs/g1": Array(repeating: .status(200, body: body), count: 3),
            "/api/gigs/g1/bids": Array(repeating: .status(200, body: #"{"bids":[]}"#), count: 3),
            "/api/gigs/g1/questions": Array(repeating: .status(200, body: Self.questionsJSON), count: 3),
            "/api/gigs/g1/complete": [reply],
            "/api/gigs/g1/tip-preview": Array(repeating: .status(503, body: "{}"), count: 3)
        ])
        let vm = makeOwnerVM(identity: identity)
        await vm.load()
        return vm
    }

    func testOwnerMissingReceiptCannotReportSuccess() async {
        let vm = await ownerConfirmationVM(reply: .status(200, body: "{}"))
        let error = await vm.confirmCompletion()
        guard case .failed = error else { return XCTFail("Missing receipt cannot report success") }
        // The page is read once more: the bank may have ended the hold, and then it says how to hold the amount again.
        XCTAssertEqual(SequencedURLProtocol.capturedRequests.filter { $0.url?.path == "/api/gigs/g1" }.count, 2)
    }

    func testOwnerLateSessionReplyDoesNotRefresh() async {
        var identity: GigStopViewModel.Identity? = .init(actor: "owner-1", session: "owner-session", origin: "synthetic-origin")
        let vm = await ownerConfirmationVM(reply: .status(200, body: "{}", delay: 0.3)) { identity }
        let pending = Task { await vm.confirmCompletion() }
        for _ in 0..<100 {
            if !proofRequests("/api/gigs/g1/complete").isEmpty { break }
            try? await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertEqual(proofRequests("/api/gigs/g1/complete").count, 1)
        identity = .init(actor: "owner-1", session: "replacement-session", origin: "synthetic-origin")
        let result = await pending.value
        XCTAssertEqual(result, .ignored)
        XCTAssertEqual(SequencedURLProtocol.capturedRequests.filter { $0.url?.path == "/api/gigs/g1" }.count, 1)
    }

    func testOwnerDepartureRetiresPendingConfirmation() async {
        let vm = await ownerConfirmationVM(reply: .status(200, body: "{}", delay: 0.3))
        let pending = Task { await vm.confirmCompletion() }
        for _ in 0..<100 {
            if !proofRequests("/api/gigs/g1/complete").isEmpty { break }
            try? await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertEqual(proofRequests("/api/gigs/g1/complete").count, 1)
        vm.retireDeliveryProof()
        let result = await pending.value
        XCTAssertEqual(result, .ignored)
        XCTAssertEqual(SequencedURLProtocol.capturedRequests.filter { $0.url?.path == "/api/gigs/g1" }.count, 1)
    }

    func testOwnerDuplicatePendingTapSendsOneCommand() async {
        let vm = await ownerConfirmationVM(reply: .status(200, body: "{}", delay: 0.3))
        let pending = Task { await vm.confirmCompletion() }
        for _ in 0..<100 {
            if !proofRequests("/api/gigs/g1/complete").isEmpty { break }
            try? await Task.sleep(for: .milliseconds(10))
        }
        let duplicate = await vm.confirmCompletion()
        XCTAssertEqual(duplicate, .ignored)
        _ = await pending.value
        XCTAssertEqual(proofRequests("/api/gigs/g1/complete").count, 1)
    }

    func testNoShowCheckGatesOwnerAffordanceAndReportCancels() async {
        stubRoutes([
            "/api/gigs/g1": [
                .status(200, body: Self.gigJSON(#""status":"assigned","user_id":"owner-1","accepted_by":"w1""#)),
                .status(200, body: Self.gigJSON(#""status":"cancelled","user_id":"owner-1","accepted_by":"w1""#))
            ],
            "/api/gigs/g1/bids": [.status(200, body: #"{"bids":[]}"#), .status(200, body: #"{"bids":[]}"#)],
            "/api/gigs/g1/questions": [
                .status(200, body: Self.questionsJSON),
                .status(200, body: Self.questionsJSON)
            ],
            "/api/gigs/g1/no-show-check": [
                .status(200, body: #"{"can_report":true,"minutes_overdue":45,"reason":"Worker has not started after expected time"}"#)
            ],
            "/api/gigs/g1/report-no-show": [.status(200, body: #"{"fee":15,"message":"No-show reported successfully."}"#)]
        ])
        let vm = makeOwnerVM()
        await vm.load()
        XCTAssertTrue(vm.noShowEligible)
        let error = await vm.reportNoShow(description: "Never arrived")
        XCTAssertNil(error)
        XCTAssertTrue(SequencedURLProtocol.capturedRequests.contains { $0.url?.path == "/api/gigs/g1/report-no-show" })
        XCTAssertNil(vm.activePhase, "Cancelled after the report — active panel goes away.")
    }

    // MARK: - Phase 5 — reviews

    func testWorkerReviewEligibilityAndSubmit() async {
        stubRoutes([
            "/api/gigs/g1": [.status(200, body: workerGig("completed"))],
            "/api/gigs/g1/questions": [.status(200, body: Self.questionsJSON)],
            "/api/reviews/my-pending": [
                .status(200, body: #"{"pending":[{"gig_id":"g1","reviewee_id":"owner-1","role":"worker","reviewee_name":"Poster"}]}"#)
            ],
            "/api/reviews": [.status(200, body: #"{"message":"ok"}"#)]
        ])
        let vm = makeVM()
        await vm.load()
        XCTAssertTrue(vm.showReviewSection)
        XCTAssertEqual(vm.pendingReview?.revieweeId, "owner-1")
        XCTAssertFalse(vm.reviewSubmitted)
        let error = await vm.submitReview(rating: 5, comment: "Great neighbor")
        XCTAssertNil(error)
        XCTAssertTrue(vm.reviewSubmitted)
        XCTAssertNil(vm.pendingReview)
        let request = SequencedURLProtocol.capturedRequests.last
        XCTAssertEqual(request?.url?.path, "/api/reviews")
        XCTAssertEqual(request?.httpMethod, "POST")
    }

    func testSubmitReview409SettlesAsAlreadyReviewed() async {
        stubRoutes([
            "/api/gigs/g1": [.status(200, body: workerGig("completed"))],
            "/api/gigs/g1/questions": [.status(200, body: Self.questionsJSON)],
            "/api/reviews/my-pending": [
                .status(200, body: #"{"pending":[{"gig_id":"g1","reviewee_id":"owner-1","role":"worker"}]}"#)
            ],
            "/api/reviews": [.status(409, body: #"{"error":"You already reviewed this gig"}"#)]
        ])
        let vm = makeVM()
        await vm.load()
        let error = await vm.submitReview(rating: 4, comment: nil)
        XCTAssertNil(error, "409 means already reviewed — settle, don't error.")
        XCTAssertTrue(vm.reviewSubmitted)
    }

    func testMyPendingWithoutThisGigMarksReviewed() async {
        stubRoutes([
            "/api/gigs/g1": [.status(200, body: workerGig("completed"))],
            "/api/gigs/g1/questions": [.status(200, body: Self.questionsJSON)],
            "/api/reviews/my-pending": [.status(200, body: #"{"pending":[]}"#)]
        ])
        let vm = makeVM()
        await vm.load()
        XCTAssertTrue(vm.reviewSubmitted, "Completed + absent from my-pending → already reviewed.")
        XCTAssertTrue(vm.showReviewSection)
    }

    // MARK: - Phase 5 — report / cancel

    func testReportGigPostsReason() async {
        stubRoutes([
            "/api/gigs/g1": [.status(200, body: Self.gigJSON(#""status":"open","user_id":"owner-1""#))],
            "/api/gigs/g1/questions": [.status(200, body: Self.questionsJSON)],
            "/api/gigs/g1/report": [.status(200, body: #"{"message":"Gig reported successfully.","already_reported":false}"#)]
        ])
        let vm = makeVM()
        await vm.load()
        let result = await vm.reportGig(reason: .spam, details: "Looks fake")
        XCTAssertTrue(result.success)
        XCTAssertEqual(result.message, "Gig reported successfully.")
        XCTAssertEqual(SequencedURLProtocol.capturedRequests.last?.url?.path, "/api/gigs/g1/report")
    }

    func testTaskStopEntryCannotUseAnUnverifiedOpeningAccount() async {
        stubRoutes([
            "/api/gigs/g1": [.status(200, body: Self.gigJSON(#""status":"assigned","user_id":"owner-1","accepted_by":"w1""#))],
            "/api/gigs/g1/bids": [.status(200, body: #"{"bids":[]}"#)],
            "/api/gigs/g1/questions": [.status(200, body: Self.questionsJSON)],
            "/api/gigs/g1/no-show-check": [.status(200, body: #"{"can_report":false}"#)]
        ])
        let vm = makeOwnerVM()
        await vm.load()
        XCTAssertTrue(vm.canCancelTask)
        XCTAssertNil(vm.makeStopViewModel(action: .cancel))
        XCTAssertNil(vm.makeStopViewModel(action: .close))
        XCTAssertNil(vm.makeStopViewModel(action: .reopenBidding))
        XCTAssertNil(vm.makeStopViewModel(action: .workerRelease))
        XCTAssertFalse(SequencedURLProtocol.capturedRequests.contains { $0.httpMethod == "POST" || $0.httpMethod == "DELETE" })
    }

    // MARK: - Phase 5 — realtime room

    func testRealtimeJoinsRoomAndRefetchesOnEvent() async {
        stubRoutes([
            "/api/gigs/g1": [
                .status(200, body: Self.gigJSON(#""status":"open","user_id":"owner-1""#)),
                .status(200, body: Self.gigJSON(#""status":"assigned","user_id":"owner-1","accepted_by":"w9""#))
            ],
            "/api/gigs/g1/questions": [
                .status(200, body: Self.questionsJSON),
                .status(200, body: Self.questionsJSON)
            ]
        ])
        let recorder = EmitRecorder()
        var continuations: [String: AsyncStream<GigRoomEvent>.Continuation] = [:]
        let vm = GigDetailViewModel(
            gigId: "g1",
            api: makeAPI(),
            currentUserId: "viewer-1",
            roomEvents: { name in
                AsyncStream { continuation in continuations[name] = continuation }
            },
            emitRoom: { event, gigId in recorder.events.append("\(event):\(gigId)") }
        )
        await vm.load()
        vm.startRealtime()
        XCTAssertEqual(recorder.events, ["gig:join:g1"])
        continuations["gig:status-change"]?.yield(GigRoomEvent(gigId: "g1", eventType: "status-change"))
        // Wait for the listener task to refetch (status flips to assigned).
        for _ in 0..<100 where vm.activePhase == nil {
            try? await Task.sleep(nanoseconds: 20_000_000)
        }
        XCTAssertEqual(vm.activePhase, .assigned, "Room event triggers a silent refetch.")
        vm.stopRealtime()
        XCTAssertEqual(recorder.events.last, "gig:leave:g1")
    }

    // MARK: - Phase 5b — payment card

    private static let paymentJSON = #"""
    {"payment":{"id":"pay-1","payment_status":"captured_hold","payment_type":"gig_payment",
      "amount_total":10000,"amount_subtotal":10000,"amount_platform_fee":1500,
      "amount_to_payee":8500,"tip_amount":300,"refunded_amount":0},
     "stateInfo":{"label":"Payment Captured","color":"green","description":"Payment has been captured."}}
    """#

    func testOwnerPaymentLoadsOnAssignedGig() async {
        stubRoutes([
            "/api/gigs/g1": [.status(200, body: Self.gigJSON(#""status":"assigned","user_id":"owner-1","accepted_by":"w1""#))],
            "/api/gigs/g1/bids": [.status(200, body: #"{"bids":[]}"#)],
            "/api/gigs/g1/questions": [.status(200, body: Self.questionsJSON)],
            "/api/gigs/g1/no-show-check": [.status(200, body: #"{"can_report":false}"#)],
            "/api/gigs/g1/payment": [.status(200, body: Self.paymentJSON)],
            "/api/gigs/g1/change-orders": [.status(200, body: #"{"change_orders":[]}"#)]
        ])
        let vm = makeOwnerVM()
        await vm.load()
        XCTAssertTrue(vm.showPaymentCard)
        XCTAssertEqual(vm.payment?.amountSubtotal, 10000, "Amounts ride in cents.")
        XCTAssertEqual(vm.payment?.amountPlatformFee, 1500)
        XCTAssertEqual(vm.payment?.tipAmount, 300)
        XCTAssertEqual(vm.payment?.amountTotal, 10000)
        XCTAssertEqual(vm.paymentStateInfo?.label, "Payment Captured")
        XCTAssertEqual(vm.paymentStateInfo?.color, "green")
        XCTAssertTrue(SequencedURLProtocol.capturedRequests.contains { $0.url?.path == "/api/gigs/g1/payment" })
    }

    func testPaymentSilentlyHiddenOnFailureAndNullPayment() async {
        // 404 / failure → card hides without surfacing an error.
        stubRoutes([
            "/api/gigs/g1": [.status(200, body: Self.gigJSON(#""status":"assigned","user_id":"owner-1","accepted_by":"w1""#))],
            "/api/gigs/g1/bids": [.status(200, body: #"{"bids":[]}"#)],
            "/api/gigs/g1/questions": [.status(200, body: Self.questionsJSON)],
            "/api/gigs/g1/no-show-check": [.status(200, body: #"{"can_report":false}"#)],
            "/api/gigs/g1/payment": [.status(404, body: #"{"error":"Gig not found"}"#)],
            "/api/gigs/g1/change-orders": [.status(200, body: #"{"change_orders":[]}"#)]
        ])
        let vm = makeOwnerVM()
        await vm.load()
        XCTAssertNil(vm.payment)
        XCTAssertFalse(vm.showPaymentCard)
        guard case .loaded = vm.state else { return XCTFail("Payment failure never degrades the page.") }
    }

    func testPaymentNotFetchedForWorkerOrOpenGig() async {
        // Worker on an assigned gig — owner-only card, no fetch.
        stubRoutes([
            "/api/gigs/g1": [.status(200, body: workerGig("assigned"))],
            "/api/gigs/g1/questions": [.status(200, body: Self.questionsJSON)],
            "/api/gigs/g1/no-show-check": [.status(200, body: #"{"can_report":false}"#)],
            "/api/gigs/g1/change-orders": [.status(200, body: #"{"change_orders":[]}"#)]
        ])
        let vm = makeVM()
        await vm.load()
        XCTAssertFalse(vm.showPaymentCard)
        XCTAssertFalse(
            SequencedURLProtocol.capturedRequests.contains { $0.url?.path == "/api/gigs/g1/payment" },
            "The worker's payout view lives in the wallet — no owner payment fetch."
        )
    }

    // MARK: - Phase 5b — change orders

    private static let pendingChangeOrderJSON = #"""
    {"change_orders":[{"id":"co1","gig_id":"g1","requested_by":"owner-1","type":"price_increase",
      "description":"Extra shelf to hang","amount_change":15,"time_change_minutes":30,
      "status":"pending","created_at":"2026-06-10T00:00:00Z",
      "requester":{"id":"owner-1","username":"po","name":"Poster"}}]}
    """#

    func testChangeOrdersLoadForWorkerOnAssignedGig() async {
        stubRoutes([
            "/api/gigs/g1": [.status(200, body: workerGig("assigned"))],
            "/api/gigs/g1/questions": [.status(200, body: Self.questionsJSON)],
            "/api/gigs/g1/no-show-check": [.status(200, body: #"{"can_report":false}"#)],
            "/api/gigs/g1/change-orders": [.status(200, body: Self.pendingChangeOrderJSON)]
        ])
        let vm = makeVM()
        await vm.load()
        XCTAssertTrue(vm.showChangesSection)
        XCTAssertEqual(vm.changeOrders.map(\.id), ["co1"])
        XCTAssertEqual(vm.changeOrders.first?.amountChange, 15)
        XCTAssertEqual(vm.changeOrders.first?.timeChangeMinutes, 30)
        XCTAssertFalse(vm.isOwnChangeOrder(vm.changeOrders[0]), "Proposed by the owner → viewer is the counterparty.")
    }

    func testProposeChangeOrderPostsBodyAndPrepends() async {
        stubRoutes([
            "/api/gigs/g1": [.status(200, body: workerGig("in_progress"))],
            "/api/gigs/g1/questions": [.status(200, body: Self.questionsJSON)],
            "/api/gigs/g1/no-show-check": [.status(200, body: #"{"can_report":false}"#)],
            "/api/gigs/g1/change-orders": [
                .status(200, body: #"{"change_orders":[]}"#),
                .status(201, body: #"""
                {"change_order":{"id":"co2","gig_id":"g1","requested_by":"viewer-1","type":"price_increase",
                  "description":"Found water damage behind the wall","amount_change":25,"time_change_minutes":0,
                  "status":"pending","requester":{"id":"viewer-1","name":"Worker"}}}
                """#)
            ]
        ])
        let vm = makeVM()
        await vm.load()
        let error = await vm.proposeChangeOrder(
            type: .priceIncrease,
            description: "Found water damage behind the wall",
            amountChange: 25,
            timeChangeMinutes: nil
        )
        XCTAssertNil(error)
        XCTAssertEqual(vm.changeOrders.map(\.id), ["co2"], "Created order prepends (list is newest-first).")
        XCTAssertTrue(vm.isOwnChangeOrder(vm.changeOrders[0]))
        let request = SequencedURLProtocol.capturedRequests.last
        XCTAssertEqual(request?.httpMethod, "POST")
        XCTAssertEqual(request?.url?.path, "/api/gigs/g1/change-orders")
        let body = String(data: request?.httpBodyData() ?? Data(), encoding: .utf8) ?? ""
        XCTAssertTrue(body.contains(#""type":"price_increase""#))
        XCTAssertTrue(body.contains(#""amount_change":25"#))
        XCTAssertFalse(body.contains("time_change_minutes"), "Nil deltas stay out of the payload.")
    }

    func testProposeChangeOrderRequiresDescription() async {
        stubRoutes([
            "/api/gigs/g1": [.status(200, body: workerGig("assigned"))],
            "/api/gigs/g1/questions": [.status(200, body: Self.questionsJSON)],
            "/api/gigs/g1/no-show-check": [.status(200, body: #"{"can_report":false}"#)],
            "/api/gigs/g1/change-orders": [.status(200, body: #"{"change_orders":[]}"#)]
        ])
        let vm = makeVM()
        await vm.load()
        let error = await vm.proposeChangeOrder(type: .other, description: "abc", amountChange: nil, timeChangeMinutes: nil)
        XCTAssertEqual(error, "Describe the change in at least 5 characters.")
        XCTAssertFalse(
            SequencedURLProtocol.capturedRequests.contains { $0.httpMethod == "POST" && $0.url?.path == "/api/gigs/g1/change-orders" },
            "Validation failures never hit the network."
        )
    }

    func testApproveChangeOrderFlipsRowAndRefreshesGig() async {
        stubRoutes([
            "/api/gigs/g1": [
                .status(200, body: workerGig("assigned")),
                .status(200, body: workerGig("assigned", extra: #","price":75"#))
            ],
            "/api/gigs/g1/questions": [
                .status(200, body: Self.questionsJSON),
                .status(200, body: Self.questionsJSON)
            ],
            "/api/gigs/g1/no-show-check": [
                .status(200, body: #"{"can_report":false}"#),
                .status(200, body: #"{"can_report":false}"#)
            ],
            "/api/gigs/g1/change-orders": [
                .status(200, body: Self.pendingChangeOrderJSON),
                .status(200, body: Self.pendingChangeOrderJSON)
            ],
            "/api/gigs/g1/change-orders/co1/approve": [
                .status(200, body: #"{"change_order":{"id":"co1","status":"approved"}}"#)
            ]
        ])
        let vm = makeVM()
        await vm.load()
        let error = await vm.approveChangeOrder(orderId: "co1")
        XCTAssertNil(error)
        XCTAssertTrue(SequencedURLProtocol.capturedRequests.contains {
            $0.url?.path == "/api/gigs/g1/change-orders/co1/approve"
        })
        XCTAssertTrue(
            SequencedURLProtocol.capturedRequests.filter { $0.url?.path == "/api/gigs/g1" }.count >= 2,
            "Approving a price delta refreshes the gig."
        )
        XCTAssertEqual(vm.rawGig?.price, 75)
    }

    func testRejectAndWithdrawChangeOrderFlipRowsLocally() async {
        stubRoutes([
            "/api/gigs/g1": [.status(200, body: workerGig("assigned"))],
            "/api/gigs/g1/questions": [.status(200, body: Self.questionsJSON)],
            "/api/gigs/g1/no-show-check": [.status(200, body: #"{"can_report":false}"#)],
            "/api/gigs/g1/change-orders": [.status(200, body: Self.pendingChangeOrderJSON)],
            "/api/gigs/g1/change-orders/co1/reject": [
                .status(200, body: #"{"change_order":{"id":"co1","status":"rejected"}}"#)
            ]
        ])
        let vm = makeVM()
        await vm.load()
        let rejectError = await vm.rejectChangeOrder(orderId: "co1")
        XCTAssertNil(rejectError)
        XCTAssertEqual(vm.changeOrders.first?.status, "rejected")
        XCTAssertEqual(vm.changeOrders.first?.description, "Extra shelf to hang", "Local flip keeps the row content.")
        // Withdraw flips a proposer-owned copy the same way.
        let withdrawn = GigDetailViewModel.changeOrderCopy(of: vm.changeOrders[0], status: "withdrawn")
        XCTAssertEqual(withdrawn.status, "withdrawn")
        XCTAssertEqual(withdrawn.requestedBy, "owner-1")
    }

    func testChangeOrdersNotFetchedOutsideActiveWindow() async {
        stubRoutes([
            "/api/gigs/g1": [.status(200, body: Self.gigJSON(#""status":"open","user_id":"owner-1""#))],
            "/api/gigs/g1/bids": [.status(200, body: #"{"bids":[]}"#)],
            "/api/gigs/g1/questions": [.status(200, body: Self.questionsJSON)]
        ])
        let vm = makeOwnerVM()
        await vm.load()
        XCTAssertFalse(vm.showChangesSection)
        XCTAssertFalse(
            SequencedURLProtocol.capturedRequests.contains { $0.url?.path == "/api/gigs/g1/change-orders" },
            "Open gigs have no change-order surface (create is assigned/in_progress only)."
        )
    }

    // MARK: - Phase 5b — running late

    func testRunningLatePostsEtaAndSurfacesBadgeForBothRoles() async {
        let accepted = #","accepted_at":"2026-09-15T12:00:00.123456+00:00""#
        let previous = #","worker_ack_status":"starting_now","worker_ack_updated_at":"2026-09-15T12:01:10.654321+00:00""#
        stubRoutes([
            "/api/gigs/g1": [
                .status(200, body: workerGig("assigned", extra: accepted + previous)),
                .status(
                    200,
                    body: workerGig("assigned", extra: accepted + #","worker_ack_status":"running_late","worker_ack_eta_minutes":20"#)
                )
            ],
            "/api/gigs/g1/questions": [
                .status(200, body: Self.questionsJSON),
                .status(200, body: Self.questionsJSON)
            ],
            "/api/gigs/g1/no-show-check": [
                .status(200, body: #"{"can_report":false}"#),
                .status(200, body: #"{"can_report":false}"#)
            ],
            "/api/gigs/g1/change-orders": [
                .status(200, body: #"{"change_orders":[]}"#),
                .status(200, body: #"{"change_orders":[]}"#)
            ],
            "/api/gigs/g1/worker-ack": [
                .status(200, body: #"{"success":true,"worker_ack_status":"running_late"}"#)
            ]
        ])
        let vm = makeVM()
        await vm.load()
        XCTAssertTrue(vm.canReportRunningLate)
        XCTAssertNil(vm.runningLateLabel)
        guard let target = vm.workerAckTarget else { return XCTFail("Missing assignment") }
        let error = await vm.sendWorkerAck(target, etaMinutes: 20, note: "Stuck in traffic")
        XCTAssertNil(error)
        let ackRequest = SequencedURLProtocol.capturedRequests.first { $0.url?.path == "/api/gigs/g1/worker-ack" }
        XCTAssertEqual(ackRequest?.httpMethod, "POST")
        let body = String(data: ackRequest?.httpBodyData() ?? Data(), encoding: .utf8) ?? ""
        XCTAssertTrue(body.contains(#""status":"running_late""#))
        XCTAssertTrue(body.contains(#""accepted_at":"2026-09-15T12:00:00.123456+00:00""#))
        XCTAssertTrue(body.contains(#""worker_ack_status":"starting_now""#))
        XCTAssertTrue(body.contains(#""worker_ack_updated_at":"2026-09-15T12:01:10.654321+00:00""#))
        XCTAssertTrue(body.contains(#""eta_minutes":20"#))
        XCTAssertTrue(body.contains("Stuck in traffic"))
        XCTAssertEqual(vm.runningLateLabel, "Running ~20 min late")
        XCTAssertFalse(vm.canReportRunningLate, "Already flagged late — the action hides, the badge stays.")
    }

    func testRunningLateGateClosedForOwnerAndAfterStart() async {
        let assignedOwnerView = Self.gigJSON(#""status":"assigned","user_id":"owner-1","accepted_by":"w1""#)
        stubRoutes([
            "/api/gigs/g1": [.status(200, body: assignedOwnerView)],
            "/api/gigs/g1/bids": [.status(200, body: #"{"bids":[]}"#)],
            "/api/gigs/g1/questions": [.status(200, body: Self.questionsJSON)],
            "/api/gigs/g1/no-show-check": [.status(200, body: #"{"can_report":false}"#)],
            "/api/gigs/g1/payment": [.status(200, body: #"{"payment":null,"stateInfo":null}"#)],
            "/api/gigs/g1/change-orders": [.status(200, body: #"{"change_orders":[]}"#)]
        ])
        let owner = makeOwnerVM()
        await owner.load()
        XCTAssertFalse(owner.canReportRunningLate, "Owner never sees the worker's running-late action.")
        XCTAssertFalse(owner.showPaymentCard, "A null payment row keeps the card hidden.")

        SequencedURLProtocol.reset()
        stubRoutes([
            "/api/gigs/g1": [.status(200, body: workerGig("in_progress", extra: #","started_at":"2026-06-10T01:00:00Z""#))],
            "/api/gigs/g1/questions": [.status(200, body: Self.questionsJSON)],
            "/api/gigs/g1/no-show-check": [.status(200, body: #"{"can_report":false}"#)],
            "/api/gigs/g1/change-orders": [.status(200, body: #"{"change_orders":[]}"#)]
        ])
        let worker = makeVM()
        await worker.load()
        XCTAssertFalse(worker.canReportRunningLate, "Worker-ack is pre-start only (gigs.js:5838).")
    }

    // MARK: - Phase 6b — a new time

    func testNewTimeIsSuggestedAndTheOldOneStands() async {
        let suggest = #""status":"assigned","user_id":"owner-1","accepted_by":"w1","scheduled_start":"2026-06-20T15:00:00Z""#
            + #","new_time":{"id":null,"state":"none","mine":true,"can":["suggest"],"line":null}"#
        let asked = #""status":"assigned","user_id":"owner-1","accepted_by":"w1","scheduled_start":"2026-06-20T15:00:00Z""#
            + #","new_time":{"id":"n1","state":"asked","mine":true,"can":["suggest","withdraw"],"line":"You suggested another day."}"#
        stubRoutes([
            "/api/gigs/g1": [.status(200, body: Self.gigJSON(suggest)), .status(200, body: Self.gigJSON(asked))],
            "/api/gigs/g1/bids": [.status(200, body: #"{"bids":[]}"#), .status(200, body: #"{"bids":[]}"#)],
            "/api/gigs/g1/questions": [.status(200, body: Self.questionsJSON), .status(200, body: Self.questionsJSON)],
            "/api/gigs/g1/no-show-check": [
                .status(200, body: #"{"can_report":false}"#),
                .status(200, body: #"{"can_report":false}"#)
            ],
            "/api/gigs/g1/new-time": [.status(200, body: #"{"gig":{"id":"g1","title":"Hang 3 shelves","status":"assigned"}}"#)]
        ])
        let vm = makeOwnerVM()
        await vm.load()
        XCTAssertTrue(vm.canSuggestNewTime)
        let newStart = Date(timeIntervalSince1970: 1_787_230_800) // 2026-08-20T13:00:00Z
        let outcome = await vm.suggestNewTime(newStart, note: "Pushed a day, sorry!")
        XCTAssertEqual(outcome, .done(over: false))
        let request = SequencedURLProtocol.capturedRequests.first { $0.url?.path == "/api/gigs/g1/new-time" }
        XCTAssertEqual(request?.httpMethod, "POST")
        let body = String(data: request?.httpBodyData() ?? Data(), encoding: .utf8) ?? ""
        XCTAssertTrue(body.contains(#""start":"2026-08-20T13:00:00Z""#), "ISO-8601 UTC start: \(body)")
        XCTAssertTrue(body.contains("Pushed a day, sorry!"))
        XCTAssertEqual(vm.rawGig?.scheduledStart, "2026-06-20T15:00:00Z", "The time they agreed on stands.")
        XCTAssertEqual(vm.rawGig?.words?.newTime?.allows("withdraw"), true)
    }

    func testNewTimeIsOnlyOfferedWhereTheServerSaysSo() async {
        stubRoutes([
            "/api/gigs/g1": [.status(200, body: workerGig("assigned"))],
            "/api/gigs/g1/questions": [.status(200, body: Self.questionsJSON)],
            "/api/gigs/g1/no-show-check": [.status(200, body: #"{"can_report":false}"#)],
            "/api/gigs/g1/change-orders": [.status(200, body: #"{"change_orders":[]}"#)]
        ])
        let worker = makeVM()
        await worker.load()
        XCTAssertFalse(worker.canSuggestNewTime)
    }

    // MARK: - Phase 6b — live activity wiring

    func testLiveActivitySyncsOnEveryFetchWithParticipantFlag() async {
        stubRoutes([
            "/api/gigs/g1": [
                .status(200, body: workerGig("assigned")),
                .status(200, body: workerGig("in_progress"))
            ],
            "/api/gigs/g1/questions": [
                .status(200, body: Self.questionsJSON),
                .status(200, body: Self.questionsJSON)
            ],
            "/api/gigs/g1/no-show-check": [
                .status(200, body: #"{"can_report":false}"#),
                .status(200, body: #"{"can_report":false}"#)
            ],
            "/api/gigs/g1/change-orders": [
                .status(200, body: #"{"change_orders":[]}"#),
                .status(200, body: #"{"change_orders":[]}"#)
            ],
            "/api/gigs/g1/start": [.status(200, body: workerGig("in_progress", extra: #","started_at":"2026-09-15T12:05:00Z""#))]
        ])
        let recorder = LiveActivityRecorder()
        let vm = GigDetailViewModel(
            gigId: "g1",
            api: makeAPI(),
            currentUserId: "viewer-1",
            tipIdentity: { .init(actor: "viewer-1", session: "start-session", origin: "synthetic-origin") },
            liveActivity: recorder,
            roomEvents: { _ in AsyncStream { $0.finish() } },
            emitRoom: { _, _ in }
        )
        await vm.load()
        XCTAssertEqual(recorder.synced, ["assigned:participant"], "Load syncs the assigned phase.")
        _ = await vm.startTask()
        XCTAssertEqual(
            recorder.synced,
            ["assigned:participant", "in_progress:participant"],
            "The post-mutation silent refresh re-syncs the live activity."
        )
    }

    func testLiveActivitySyncMarksNonParticipants() async {
        stubRoutes([
            "/api/gigs/g1": [.status(200, body: Self.gigJSON(#""status":"assigned","user_id":"owner-1","accepted_by":"w1""#))],
            "/api/gigs/g1/questions": [.status(200, body: Self.questionsJSON)]
        ])
        let recorder = LiveActivityRecorder()
        let vm = GigDetailViewModel(
            gigId: "g1",
            api: makeAPI(),
            currentUserId: "viewer-1", // neither poster nor worker
            liveActivity: recorder,
            roomEvents: { _ in AsyncStream { $0.finish() } },
            emitRoom: { _, _ in }
        )
        await vm.load()
        XCTAssertEqual(recorder.synced, ["assigned:bystander"], "Non-participants sync with the flag down (controller ends/skips).")
    }

    // MARK: - Phase 5b — worker-side no-show

    func testWorkerNoShowEligibilityMirrorsOwnerGating() async {
        stubRoutes([
            "/api/gigs/g1": [
                .status(200, body: workerGig("assigned")),
                .status(200, body: Self.gigJSON(#""status":"cancelled","user_id":"owner-1","accepted_by":"viewer-1""#))
            ],
            "/api/gigs/g1/questions": [
                .status(200, body: Self.questionsJSON),
                .status(200, body: Self.questionsJSON)
            ],
            "/api/gigs/g1/no-show-check": [
                .status(200, body: #"{"can_report":true,"hours_since_accept":26,"reason":"Poster unresponsive for 24+ hours"}"#)
            ],
            "/api/gigs/g1/change-orders": [.status(200, body: #"{"change_orders":[]}"#)],
            "/api/gigs/g1/report-no-show": [.status(200, body: #"{"fee":15,"message":"No-show reported successfully."}"#)]
        ])
        let vm = makeVM()
        await vm.load()
        XCTAssertTrue(vm.noShowEligible, "The worker can report an unresponsive poster (gigs.js:7722).")
        let error = await vm.reportNoShow(description: "No response for two days")
        XCTAssertNil(error)
        XCTAssertTrue(SequencedURLProtocol.capturedRequests.contains { $0.url?.path == "/api/gigs/g1/report-no-show" })
        XCTAssertNil(vm.activePhase, "Cancelled after the report.")
    }

    // MARK: - Existing delivery-proof upload and retry

    private var proofPhoto: DeliveryProofPhoto {
        DeliveryProofPhoto(id: "photo-one", data: Data("synthetic proof".utf8), filename: "work.jpg", mimeType: "image/jpeg")
    }

    private func proofVM(
        uploads: [SequencedURLProtocol.Response],
        completions: [SequencedURLProtocol.Response],
        identity: @escaping () -> GigStopViewModel.Identity? = {
            .init(actor: "worker-1", session: "proof-session", origin: "synthetic-origin")
        },
        status: String = "in_progress"
    ) async -> GigDetailViewModel {
        let envelope = "{\"gig\":{\"id\":\"g1\",\"title\":\"Existing task\",\"price\":0,\"status\":\"\(status)\",\"user_id\":\"owner-1\",\"accepted_by\":\"worker-1\"}}"
        let routes: [String: [SequencedURLProtocol.Response]] = [
            "/api/gigs/g1": Array(repeating: .status(200, body: envelope), count: 3),
            "/api/gigs/g1/questions": Array(repeating: .status(200, body: Self.questionsJSON), count: 3),
            "/api/gigs/g1/payment": Array(repeating: .status(200, body: "{\"payment\":null}"), count: 3),
            "/api/files/upload": uploads,
            "/api/gigs/g1/mark-completed": completions
        ]
        let session = SequencedURLProtocol.makeSession(routeResponses: routes)
        let vm = GigDetailViewModel(
            gigId: "g1",
            api: APIClient(session: session, retryPolicy: .none),
            uploader: MultipartUploader(session: session),
            currentUserId: "worker-1",
            tipIdentity: identity
        )
        await vm.load()
        XCTAssertEqual(vm.rawGig?.status, status)
        XCTAssertEqual(vm.rawGig?.acceptedBy, "worker-1")
        return vm
    }

    private func uploadedProof(_ suffix: String = "one", delay: TimeInterval = 0) -> SequencedURLProtocol.Response {
        .status(
            201,
            body: "{\"message\":\"Uploaded\",\"file\":{\"id\":\"file-\(suffix)\",\"url\":\"https://proof.test/\(suffix).jpg\"}}",
            delay: delay
        )
    }

    private func proofRequests(_ path: String) -> [URLRequest] {
        SequencedURLProtocol.capturedRequests.filter { $0.httpMethod == "POST" && $0.url?.path == path }
    }

    private func savedProof(
        note: String? = nil,
        photos: [String] = ["https://proof.test/one.jpg"],
        overrides: [String: Any] = [:]
    ) throws -> SequencedURLProtocol.Response {
        var receipt: [String: Any] = [
            "id": "g1", "status": "completed", "accepted_by": "worker-1",
            "worker_completed_at": "2026-09-15T12:00:00Z",
            "completion_note": note.map { $0 as Any } ?? NSNull(), "completion_photos": photos
        ]
        receipt.merge(overrides) { _, newer in newer }
        let data = try JSONSerialization.data(withJSONObject: ["gig": receipt])
        return try .status(200, body: XCTUnwrap(String(data: data, encoding: .utf8)))
    }

    private func waitForProofUpload() async {
        for _ in 0..<100 {
            if !proofRequests("/api/files/upload").isEmpty { return }
            try? await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("Expected the existing upload request")
    }

    func testDeliveryProofRetryReusesOriginalUploadedURLs() async throws {
        let vm = try await proofVM(uploads: [uploadedProof()], completions: [.status(503, body: "{}"), savedProof(note: "Original note")])
        let first = await vm.submitDeliveryProof(photos: [proofPhoto], note: "Original note")
        let retry = await vm.submitDeliveryProof(photos: [proofPhoto], note: "Original note")
        XCTAssertFalse(first)
        XCTAssertTrue(retry)
        XCTAssertEqual(proofRequests("/api/files/upload").count, 1)
        let uploadBody = try XCTUnwrap(proofRequests("/api/files/upload").first?.httpBodyData())
        let uploadText = try XCTUnwrap(String(data: uploadBody, encoding: .utf8))
        XCTAssertTrue(uploadText.contains("name=\"gig_id\"\r\n\r\ng1\r\n"))
        XCTAssertEqual(proofRequests("/api/gigs/g1/mark-completed").count, 2)
        let bodies = try proofRequests("/api/gigs/g1/mark-completed").map { request -> NSDictionary in
            let data = try XCTUnwrap(request.httpBodyData())
            return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? NSDictionary)
        }
        XCTAssertEqual(bodies.count, 2)
        let firstBody = try XCTUnwrap(bodies.first)
        let lastBody = try XCTUnwrap(bodies.last)
        XCTAssertEqual(firstBody, lastBody)
        XCTAssertEqual(lastBody["photos"] as? [String], ["https://proof.test/one.jpg"])
    }

    func testEmptyCompletionReceiptCannotReportDeliverySubmitted() async {
        let vm = await proofVM(uploads: [uploadedProof()], completions: [.status(200, body: "{}")])
        let result = await vm.submitDeliveryProof(photos: [proofPhoto], note: "Original note")
        XCTAssertFalse(result)
    }

    func testMismatchedWorkerReceiptsKeepOriginalUploadsForRetry() async throws {
        let invalid: [[String: Any]] = [
            ["id": "other"], ["status": "in_progress"], ["accepted_by": "other"],
            ["worker_completed_at": NSNull()], ["worker_completed_at": "invalid"],
            ["completion_note": "Different note"], ["completion_photos": ["other"]]
        ]
        for fields in invalid {
            let vm = try await proofVM(uploads: [uploadedProof()], completions: [
                savedProof(note: "Original note", overrides: fields), savedProof(note: "Original note")
            ])
            let first = await vm.submitDeliveryProof(photos: [proofPhoto], note: "Original note")
            let retry = await vm.submitDeliveryProof(photos: [proofPhoto], note: "Original note")
            XCTAssertFalse(first)
            XCTAssertTrue(retry)
        }
        XCTAssertEqual(proofRequests("/api/files/upload").count, invalid.count)
        XCTAssertEqual(proofRequests("/api/gigs/g1/mark-completed").count, invalid.count * 2)
    }

    func testWorkerReceiptPreservesTheExistingServerNoteLimit() async throws {
        let note = String(repeating: "🙂", count: 1001)
        let vm = try await proofVM(uploads: [uploadedProof()], completions: [savedProof(note: String(repeating: "🙂", count: 1000))])
        let result = await vm.submitDeliveryProof(photos: [proofPhoto], note: note)
        XCTAssertTrue(result)
    }

    func testDeliveryProofPartialUploadRetryKeepsTheFirstFile() async throws {
        let vm = try await proofVM(
            uploads: [uploadedProof(), .status(503, body: "{}"), uploadedProof("two")],
            completions: [savedProof(photos: ["https://proof.test/one.jpg", "https://proof.test/two.jpg"])]
        )
        let second = DeliveryProofPhoto(id: "photo-two", data: Data("second proof".utf8), filename: "second.jpg", mimeType: "image/jpeg")
        let first = await vm.submitDeliveryProof(photos: [proofPhoto, second], note: nil)
        XCTAssertFalse(first)
        XCTAssertTrue(proofRequests("/api/gigs/g1/mark-completed").isEmpty)
        let retry = await vm.submitDeliveryProof(photos: [proofPhoto, second], note: nil)
        XCTAssertTrue(retry)
        XCTAssertEqual(proofRequests("/api/files/upload").count, 3)
        XCTAssertEqual(proofRequests("/api/gigs/g1/mark-completed").count, 1)
    }

    func testDeliveryProofLateUploadCannotSubmitAfterSessionChange() async {
        var session: GigStopViewModel.Identity? = .init(actor: "worker-1", session: "proof-session", origin: "synthetic-origin")
        let vm = await proofVM(uploads: [uploadedProof(delay: 0.2)], completions: []) { session }
        let task = Task { await vm.submitDeliveryProof(photos: [self.proofPhoto], note: nil) }
        await waitForProofUpload()
        session = .init(actor: "other", session: "replacement", origin: "synthetic-origin")
        let result = await task.value
        XCTAssertFalse(result)
        XCTAssertTrue(proofRequests("/api/gigs/g1/mark-completed").isEmpty)
    }

    func testDeliveryProofDepartureRetiresPendingUploadAndDuplicateSubmission() async {
        let vm = await proofVM(uploads: [uploadedProof(delay: 0.2)], completions: [])
        let task = Task { await vm.submitDeliveryProof(photos: [self.proofPhoto], note: nil) }
        await waitForProofUpload()
        let duplicate = await vm.submitDeliveryProof(photos: [proofPhoto], note: nil)
        XCTAssertFalse(duplicate)
        vm.retireDeliveryProof()
        let result = await task.value
        XCTAssertFalse(result)
        XCTAssertEqual(proofRequests("/api/files/upload").count, 1)
        XCTAssertTrue(proofRequests("/api/gigs/g1/mark-completed").isEmpty)
    }

    func testDeliveryProofChangedBytesWithSamePickerIDCannotReuseAnOldURL() async throws {
        let vm = try await proofVM(
            uploads: [uploadedProof(), uploadedProof("changed")],
            completions: [.status(503, body: "{}"), savedProof(photos: ["https://proof.test/changed.jpg"])]
        )
        let first = await vm.submitDeliveryProof(photos: [proofPhoto], note: nil)
        XCTAssertFalse(first)
        let changed = DeliveryProofPhoto(
            id: proofPhoto.id,
            data: Data("changed bytes".utf8),
            filename: proofPhoto.filename,
            mimeType: proofPhoto.mimeType
        )
        let retry = await vm.submitDeliveryProof(photos: [changed], note: nil)
        XCTAssertTrue(retry)
        XCTAssertEqual(proofRequests("/api/files/upload").count, 2)
    }

    func testDeliveryProofCompletedTaskDoesNotUploadReplacementFilesOnColdEntry() async {
        let vm = await proofVM(uploads: [], completions: [], status: "completed")
        let result = await vm.submitDeliveryProof(photos: [proofPhoto], note: nil)
        XCTAssertFalse(result)
        XCTAssertTrue(proofRequests("/api/files/upload").isEmpty)
    }

    func testDeliveryProofMissingUploadURLDoesNotSubmitAnEmptyReference() async {
        let vm = await proofVM(
            uploads: [.status(201, body: "{\"message\":\"Uploaded\",\"file\":{\"id\":\"f1\",\"url\":\"\"}}")],
            completions: []
        )
        let result = await vm.submitDeliveryProof(photos: [proofPhoto], note: nil)
        XCTAssertFalse(result)
        XCTAssertTrue(proofRequests("/api/gigs/g1/mark-completed").isEmpty)
    }
}

private extension URLRequest {
    /// `URLProtocol`-stubbed sessions strip `httpBody` and expose it as
    /// `httpBodyStream`; drain the stream so body assertions don't flake.
    func httpBodyData() -> Data? {
        if let direct = httpBody { return direct }
        guard let stream = httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        var data = Data()
        let bufferSize = 4096
        let buffer = UnsafeMutablePointer<UInt8>.allocate(capacity: bufferSize)
        defer { buffer.deallocate() }
        while stream.hasBytesAvailable {
            let read = stream.read(buffer, maxLength: bufferSize)
            if read <= 0 { break }
            data.append(buffer, count: read)
        }
        return data
    }
}

/// Captures `emitRoom` calls (`gig:join` / `gig:leave`).
@MainActor
final class EmitRecorder {
    var events: [String] = []
}

/// Phase 6b — records `sync` calls instead of touching ActivityKit so
/// the live-activity wiring stays assertable and deterministic.
@MainActor
final class LiveActivityRecorder: GigLiveActivityControlling {
    private(set) var synced: [String] = []

    func sync(gig: GigDTO, isParticipant: Bool, workerName _: String?) {
        synced.append("\(gig.status ?? "?"):\(isParticipant ? "participant" : "bystander")")
    }
}

/// Scripted PaymentSheet presenter for the owner accept-bid flow.
@MainActor
final class StubAcceptPresenter: PaymentSheetPresenting {
    var outcome: PaymentSheetOutcome = .completed
    private(set) var presentPaymentCallCount = 0

    func presentAddCard(
        setupIntentClientSecret _: String,
        customer _: String,
        ephemeralKey _: String,
        publishableKey _: String?
    ) async -> PaymentSheetOutcome {
        .completed
    }

    func presentPayment(
        clientSecret _: String,
        customer _: String,
        ephemeralKey _: String,
        isSetupIntent _: Bool,
        publishableKey _: String?
    ) async -> PaymentSheetOutcome {
        presentPaymentCallCount += 1
        return outcome
    }
}
