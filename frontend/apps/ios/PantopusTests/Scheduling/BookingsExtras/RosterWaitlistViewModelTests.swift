//
//  RosterWaitlistViewModelTests.swift
//  PantopusTests
//
//  E8 Group Roster + E13 Waitlist management · Stream I9.
//

import XCTest
@testable import Pantopus

@MainActor
final class RosterWaitlistViewModelTests: XCTestCase {
    override func setUp() {
        super.setUp()
        SequencedURLProtocol.reset()
    }

    override func tearDown() {
        SequencedURLProtocol.reset()
        super.tearDown()
    }

    private func makeClient() -> SchedulingClient {
        SchedulingClient(client: APIClient(session: SequencedURLProtocol.makeSession(), retryPolicy: .none))
    }

    // MARK: E8 Roster

    private let bookingDetailJSON = #"""
    {"booking":{"id":"b1","status":"confirmed","event_type_id":"et1","start_at":"2030-06-18T21:00:00Z"},"attendees":[]}
    """#
    /// Each person in a class has a booking of their own.
    private let classBookingsJSON = #"""
    {"bookings":[{"id":"b1","status":"confirmed","event_type_id":"et1","invitee_name":"Theo"},
                 {"id":"b2","status":"pending","event_type_id":"et1","invitee_name":"Wes"},
                 {"id":"b3","status":"cancelled","event_type_id":"et1","invitee_name":"Ada"}]}
    """#
    private let eventType16JSON = #"{"eventType":{"id":"et1","name":"Group class","slug":"gc","durations":[60],"seat_cap":16}}"#
    private let waitlistOneJSON = #"""
    {"waitlist":[{"id":"w1","event_type_id":"et1","invitee_name":"Rosa","status":"waiting","created_at":"2026-06-11T10:00:00Z"}]}
    """#

    func testRosterLoadComposesSeatsAndWaitlist() async {
        SequencedURLProtocol.sequence = [
            .status(200, body: bookingDetailJSON),
            .status(200, body: eventType16JSON),
            .status(200, body: waitlistOneJSON),
            .status(200, body: classBookingsJSON)
        ]
        let viewModel = GroupRosterViewModel(owner: .business(id: "biz"), bookingId: "b1", push: { _ in }, client: makeClient())
        await viewModel.load()
        XCTAssertEqual(viewModel.phase, .ready)
        XCTAssertEqual(viewModel.filled, 2)
        XCTAssertEqual(viewModel.confirmedCount, 1)
        XCTAssertEqual(viewModel.pendingCount, 1)
        XCTAssertEqual(viewModel.seatTotal, 16)
        XCTAssertEqual(viewModel.waitingCount, 1)
        XCTAssertFalse(viewModel.isFull)
        XCTAssertEqual(viewModel.nudgeRecipients[.all], ["b1", "b2"])
        XCTAssertTrue(viewModel.noShowTargets.isEmpty) // it has not started
    }

    func testRosterEmptyState() async {
        SequencedURLProtocol.sequence = [
            .status(200, body: bookingDetailJSON),
            .status(200, body: eventType16JSON),
            .status(200, body: #"{"waitlist":[]}"#),
            .status(200, body: #"{"bookings":[]}"#)
        ]
        let viewModel = GroupRosterViewModel(owner: .personal, bookingId: "b1", push: { _ in }, client: makeClient())
        await viewModel.load()
        XCTAssertEqual(viewModel.phase, .empty)
    }

    // MARK: E13 Waitlist management

    func testWaitlistLoadBuildsEntries() async {
        SequencedURLProtocol.sequence = [
            .status(200, body: #"{"eventType":{"id":"et1","name":"Class","slug":"c","durations":[60],"seat_cap":12}}"#),
            .status(
                200,
                body: #"{"waitlist":[{"id":"w1","status":"waiting"},{"id":"w2","status":"waiting"},{"id":"w3","status":"waiting"}]}"#
            )
        ]
        let viewModel = WaitlistManagementViewModel(owner: .personal, eventTypeId: "et1", push: { _ in }, client: makeClient())
        await viewModel.load()
        XCTAssertEqual(viewModel.phase, .ready)
        XCTAssertEqual(viewModel.seatTotal, 12)
        XCTAssertEqual(viewModel.waitingCount, 3)
    }

    func testWaitlistPromoteRefreshes() async throws {
        let waiting = #"""
        {"waitlist":[{"id":"w1","event_type_id":"et1","invitee_user_id":"u1","status":"waiting"},{"id":"w2","status":"waiting"}]}
        """#
        SequencedURLProtocol.sequence = [
            // initial load
            .status(200, body: #"{"eventType":{"id":"et1","name":"Class","slug":"c","durations":[60],"seat_cap":12}}"#),
            .status(200, body: waiting),
            // Review the exact offering before the host sends the notice.
            .status(200, body: #"""
            {"opening":{"event_type_id":"et1","start_at":"2099-06-18T21:00:00.000Z","end_at":"2099-06-18T22:00:00.000Z",
            "service_name":"Class","price_cents":17500,"currency":"USD","timezone":"America/Los_Angeles"}}
            """#),
            .status(200, body: waiting),
            // promote
            .status(200, body: #"{"ok":true}"#),
            // refresh
            .status(200, body: #"{"eventType":{"id":"et1","name":"Class","slug":"c","durations":[60],"seat_cap":12}}"#),
            .status(200, body: #"{"waitlist":[{"id":"w2","status":"waiting"}]}"#)
        ]
        let viewModel = WaitlistManagementViewModel(owner: .personal, eventTypeId: "et1", push: { _ in }, client: makeClient())
        await viewModel.load()
        XCTAssertEqual(viewModel.waitingCount, 2)
        try viewModel.reviewOpening(for: XCTUnwrap(viewModel.entries.first))
        let notice = try XCTUnwrap(viewModel.notice)
        await notice.check()
        XCTAssertNotNil(notice.review)
        await notice.send()
        XCTAssertTrue(notice.sent)
        XCTAssertEqual(viewModel.waitingCount, 1)
    }

    func testWaitlistEmptyState() async {
        SequencedURLProtocol.sequence = [
            .status(200, body: #"{"eventType":{"id":"et1","name":"Class","slug":"c","durations":[60],"seat_cap":12}}"#),
            .status(200, body: #"{"waitlist":[]}"#)
        ]
        let viewModel = WaitlistManagementViewModel(owner: .personal, eventTypeId: "et1", push: { _ in }, client: makeClient())
        await viewModel.load()
        XCTAssertEqual(viewModel.phase, .empty)
    }
}
