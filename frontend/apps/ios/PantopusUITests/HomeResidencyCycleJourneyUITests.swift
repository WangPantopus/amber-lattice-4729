import XCTest

/// Separate fresh native cycle. Every command is issued through the installed UI;
/// fixture reads bind actual SQL outcomes and one controlled lost response.
@MainActor
extension HomeResidencyHistoryJourneyUITests {
    func testFreshCycleSubmission() async throws {
        try cyclePhase("submission")
        try await cycleCounts(submissions: 0, decisions: 0, removals: 0)
        let initial = try await fixture("state")
        try cycleEqual(cycleRows(initial, "claims").count, 0)
        try cycleEqual(cycleRows(initial, "memberships").count, 2)
        try await switchAccount(2)
        try cycleMyHomes()
        try cyclePress(app.buttons["Add a home"].firstMatch)
        try await cyclePrepareAddress()
        try press("wizardPrimaryCTA")
        try require(label("Request sent"))
        try await cycleCounts(submissions: 1, decisions: 0, removals: 0)
        try await cycleEqual(cycleClaim()["status"] as? String, "pending")
        keepScreen("Fresh native household request saved for the reviewed address")
        try press("wizardPrimaryCTA")
        try await cycleOpenResidency()
        try require(label("Waiting for household review"))
        XCTAssertFalse(app.buttons["Open Home"].exists)
    }

    func testFreshCycleRejectedOriginalRecovery() async throws {
        try cyclePhase("rejection")
        try await cycleCounts(submissions: 1, decisions: 0, removals: 0)
        let claim = try await cycleClaim()
        try await switchAccount(0)
        try await cycleOpenReview(claim, approve: false)
        try enter("Please check the household request details.", into: "homeResidencyReview.reason")
        try press("homeResidencyReview.keyboardDone")
        try cycleConfirmReview()
        _ = try await fixture("fault", body: ["action": "review_reject", "kind": "after", "remaining": 1])
        try press("homeResidencyReview.submit")
        try reveal(label("couldn’t confirm your decision went through"))
        try await cycleCounts(submissions: 1, decisions: 1, removals: 0)
        let original = try await receipts(actor: 0)
        keepScreen("Lost rejection reply retains the original decision")
        try await switchAccount(0)
        try cycleQueue()
        try press("homeClaimReview.residencyRecovery")
        try press("homeResidencyReview.retry")
        try reveal(label("You said no to "))
        try await cycleEqual(digest(original), digest(receipts(actor: 0)))
        try cycleAcknowledgeReview()
        try await cycleOwnDecision(actor: 0, approved: false)
        try await cycleCounts(submissions: 1, decisions: 1, removals: 0)
    }

    func testFreshCycleRejectedOriginalRecoveryContinuation() async throws {
        try cyclePhase("rejection-recovery")
        try await cycleCounts(submissions: 1, decisions: 1, removals: 0)
        let original = try await receipts(actor: 0)
        try await switchAccount(0)
        try cycleQueue()
        try press("homeClaimReview.residencyRecovery")
        try reveal(label("couldn’t confirm your decision went through"))
        keepScreen("Cold native return retains the original rejected decision awaiting confirmation")
        try press("homeResidencyReview.retry")
        try reveal(label("You said no to "))
        try await cycleEqual(digest(original), digest(receipts(actor: 0)))
        try cycleAcknowledgeReview()
        try await cycleOwnDecision(actor: 0, approved: false)
        try await cycleCounts(submissions: 1, decisions: 1, removals: 0)
    }

    func testFreshCycleResubmission() async throws {
        try cyclePhase("resubmission")
        try await cycleCounts(submissions: 1, decisions: 1, removals: 0)
        let claim = try await cycleClaim()
        let rejected = try await receipts(actor: 0)
        try await switchAccount(2)
        try cycleMyHomes()
        try await cycleOpenResidency()
        try require(label("Send your request again"))
        XCTAssertFalse(app.buttons["Open Home"].exists)
        try cyclePress(app.buttons["Check address and send again"].firstMatch)
        try await cyclePrepareAddress()
        try press("wizardPrimaryCTA")
        try require(label("Request sent"))
        let resubmitted = try await cycleClaim()
        cycleEqual(resubmitted["id"] as? String, claim["id"] as? String)
        cycleEqual(resubmitted["status"] as? String, "pending")
        try await cycleEqual(digest(rejected), digest(receipts(actor: 0)))
        try await cycleCounts(submissions: 2, decisions: 1, removals: 0)
        try press("wizardPrimaryCTA")
        try await cycleOpenResidency()
        try require(label("Waiting for household review"))
        keepScreen("Fresh native resubmission preserves the earlier rejection")
    }

    func testFreshCycleIndependentApproval() async throws {
        try cyclePhase("approval")
        try await cycleCounts(submissions: 2, decisions: 1, removals: 0)
        let claim = try await cycleClaim()
        let rejected = try await receipts(actor: 0)
        try await switchAccount(1)
        try await cycleOpenReview(claim, approve: true)
        try press("homeResidencyReview.role")
        try cyclePress(app.buttons["Member"].firstMatch)
        try cycleConfirmReview()
        try press("homeResidencyReview.submit")
        try reveal(label("You let "))
        try await cycleCounts(submissions: 2, decisions: 2, removals: 0)
        try await cycleEqual(digest(rejected), digest(receipts(actor: 0)))
        let membership = try await cycleMembership()
        cycleEqual(membership["role_base"] as? String, "member")
        cycleEqual(membership["is_active"] as? Bool, true)
        try cycleAcknowledgeReview()
        try await cycleOwnDecision(actor: 1, approved: true)
        keepScreen("Independent native approval remains readable after acknowledgement")
    }

    func testFreshCycleCurrentAccessAndRemoval() async throws {
        try cyclePhase("removal")
        try await cycleCounts(submissions: 2, decisions: 2, removals: 0)
        try await switchAccount(2)
        try cycleMyHomes()
        try require(label("Household access"))
        XCTAssertFalse(label("Ownership verified").exists)
        XCTAssertFalse(label("Residency verified").exists)
        XCTAssertFalse(label("Owner role").exists)
        let inputs = try await fixture("capabilities")
        let name = try XCTUnwrap(inputs["home_name"] as? String)
        try cyclePress(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", name)).firstMatch)
        try require(element("homeDashboard"))
        keepScreen("Approved applicant enters the current Home through native UI")
        try await cycleRemoveReviewedMember()
    }

    func testFreshCycleRemovalContinuation() async throws {
        try cyclePhase("removal-only")
        try await cycleCounts(submissions: 2, decisions: 2, removals: 0)
        try await cycleRemoveReviewedMember()
    }

    private func cycleRemoveReviewedMember() async throws {
        try await switchAccount(0)
        try app.open(XCTUnwrap(URL(string: "pantopus://homes/" + home + "/members?tab=requests")))
        try require(element("membersList"))
        try press("tab.members")
        let actor = try cycleActor(2)
        let username = try XCTUnwrap(actor["username"] as? String)
        try cyclePress(app.buttons["More actions for " + username].firstMatch)
        try press("membersList_removeAction")
        cycleEqual(element("homeMemberRemovalTarget").label, username)
        try press("homeMemberRemovalSubmit")
        try press("homeMemberRemovalConfirm")
        try require(element("homeMemberRemovalAcknowledge"))
        try await cycleCounts(submissions: 2, decisions: 2, removals: 1)
        try press("homeMemberRemovalAcknowledge")
        try require(element("membersList"))
        try await cycleEqual(cycleMembership()["is_active"] as? Bool, false)
        keepScreen("Protected native removal retires the admitted membership")
    }

    func testFreshCycleDepartedApplicantAndOwnHistory() async throws {
        try cyclePhase("departure")
        try await cycleCounts(submissions: 2, decisions: 2, removals: 1)
        try await switchAccount(2)
        try cycleMyHomes()
        try await cycleOpenResidency()
        try require(label("You don't have household access"))
        XCTAssertFalse(app.buttons["Open Home"].exists)
        keepScreen("Cold applicant return shows removed access beside the recorded claim")
        for actor in [0, 1] {
            try await switchAccount(actor)
            try openHistory()
            try await cycleOwnDecision(actor: actor, approved: actor == 1)
        }
        try await cycleCounts(submissions: 2, decisions: 2, removals: 1)
        let final = try await fixture("state")
        let requests = try cycleRows(final, "events").filter { $0["event"] as? String == "request" }
        XCTAssertFalse(requests.contains { $0["method"] as? String == "DELETE" })
        try cycleEqual(cycleRows(final, "sender_commands").count, 0)
        try cycleEqual(cycleRows(final, "commands").count, 0)
        try cycleEqual(cycleRows(final, "ownership").count, 2)
        keepScreen("Each native reviewer retains only their own decision after removal")
    }

    func testFreshCycleDepartedApplicantHomeLink() async throws {
        try cyclePhase("departure-link")
        try await cycleCounts(submissions: 2, decisions: 2, removals: 1)
        try await switchAccount(2)
        let before = try await fixture("state")
        let boundary = try cycleRows(before, "events").count
        try app.open(XCTUnwrap(URL(string: "pantopus://homes/" + home + "/dashboard")))
        try require(label("Home access unavailable"))
        try require(element("homeDashboard_accessRetry"))
        XCTAssertFalse(element("homeDashboard_limitedTasks").exists)
        XCTAssertFalse(element("homeDashboard_verifyOwnership").exists)
        let after = try await fixture("state")
        let events = try Array(cycleRows(after, "events").dropFirst(boundary))
        XCTAssertTrue(events.contains {
            $0["event"] as? String == "response" && $0["actor"] as? Int == 2
                && $0["path"] as? String == "/api/homes/" + home + "/dashboard-access"
                && $0["status"] as? Int == 403
        })
        XCTAssertFalse(events.contains {
            $0["event"] as? String == "request" && $0["actor"] as? Int == 2
                && $0["path"] as? String == "/api/homes/" + home + "/dashboard"
        })
        try cycleEqual(digest(cycleRows(before, "review_receipts")), digest(cycleRows(after, "review_receipts")))
        try await cycleCounts(submissions: 2, decisions: 2, removals: 1)
        keepScreen("A saved Home link checks current authority and withholds the removed household dashboard")
    }
}
