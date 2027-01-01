//
//  WaitlistJoinViewModelTests.swift
//  PantopusTests
//
//  E13 invitee waitlist join · Stream I9 (public POST .../waitlist).
//

import XCTest
@testable import Pantopus

@MainActor
final class WaitlistJoinViewModelTests: XCTestCase {
    override func setUp() {
        super.setUp()
        LaunchFeatures.overrideForTesting = [.publicScheduling]
        SequencedURLProtocol.reset()
    }

    override func tearDown() {
        SequencedURLProtocol.reset()
        LaunchFeatures.overrideForTesting = nil
        super.tearDown()
    }

    private func makeVM() -> WaitlistJoinViewModel {
        WaitlistJoinViewModel(
            slug: "acme-studio",
            eventTypeSlug: "group-class",
            service: "Group class",
            business: "Studio",
            price: "$35",
            window: WaitlistWindow(date: Date().addingTimeInterval(172_800), zone: .gmt, minimumMinutes: 45),
            client: SchedulingClient(client: APIClient(session: SequencedURLProtocol.makeSession(), retryPolicy: .none)),
            auth: .previewSignedOut
        )
    }

    func testCanJoinRequiresEmailAndConsent() {
        let viewModel = makeVM()
        XCTAssertFalse(viewModel.canJoin)
        viewModel.email = "555-0100"
        viewModel.acceptsNotice = true
        XCTAssertFalse(viewModel.canJoin)
        viewModel.email = "user@example.com"
        XCTAssertFalse(viewModel.canJoin)
        viewModel.acceptsNotice = true
        XCTAssertTrue(viewModel.canJoin)
    }

    func testJoinSuccess() async {
        SequencedURLProtocol.sequence = [.status(201, body: #"{"waitlist":{"id":"w1","status":"waiting"}}"#)]
        let viewModel = makeVM()
        viewModel.name = "Rosa"
        viewModel.email = "user@example.com"
        viewModel.acceptsNotice = true
        await viewModel.join()
        XCTAssertTrue(viewModel.didJoin)
        XCTAssertNil(viewModel.errorMessage)
    }

    func testJoinErrorSurfacesMessage() async {
        SequencedURLProtocol.sequence = [.status(404, body: #"{"error":"NOT_FOUND","message":"No such page"}"#)]
        let viewModel = makeVM()
        viewModel.email = "user@example.com"
        viewModel.acceptsNotice = true
        await viewModel.join()
        XCTAssertFalse(viewModel.didJoin)
        XCTAssertNotNil(viewModel.errorMessage)
    }
}
