import Foundation

enum GigStopAction: String, Codable {
    case cancel, close
    case reopenBidding = "reopen_bidding"
    case workerRelease = "worker_release"

    var label: String {
        switch self {
        case .cancel: "Cancel task"
        case .close: "Close task"
        case .reopenBidding: "Reopen bidding"
        case .workerRelease: "Leave assignment"
        }
    }

    /// What it comes to on an ordinary task.
    var resultingStatus: String {
        self == .reopenBidding || self == .workerRelease ? "open" : "cancelled"
    }

    /// A visit that two people agreed on in private has nobody else to go to: without its helper it is cancelled, never open.
    func canEnd(as status: String) -> Bool {
        status == resultingStatus || status == "cancelled"
    }
}

enum GigStopReason: String, Codable, CaseIterable {
    case changedPlans = "changed_plans"
    case foundSomeoneElse = "found_someone_else"
    case tooExpensive = "too_expensive"
    case emergency, other
    case scheduleConflict = "schedule_conflict"
    case unableToComplete = "unable_to_complete"
    case safetyConcern = "safety_concern"
    /// The assigned helper, before starting: they asked for a new price and the poster kept the agreed one.
    case biggerThanDescribed = "bigger_than_described"

    var label: String {
        switch self {
        case .changedPlans: "Plans changed"
        case .foundSomeoneElse: "Found someone else"
        case .tooExpensive: "Too expensive"
        case .emergency: "Emergency"
        case .other: "Other"
        case .scheduleConflict: "Schedule conflict"
        case .unableToComplete: "Unable to complete"
        case .safetyConcern: "Safety concern"
        case .biggerThanDescribed: "Bigger than described"
        }
    }

    /// The reasons offered for an action. Only a helper leaving a price the poster set can call it bigger than described.
    static func choices(for action: GigStopAction, hasPostersPrice: Bool) -> [GigStopReason] {
        allCases.filter { $0 != .biggerThanDescribed || (action == .workerRelease && hasPostersPrice) }
    }
}

enum GigStopFinancialAction: String, Codable {
    /// `fee`: the owner's late cancel charges only the policy fee from the hold.
    case none, release, refund, review, fee
    var completedStatus: String {
        switch self {
        case .none: "none"
        case .release: "released"
        case .refund: "refunded"
        case .review: "needs_review"
        case .fee: "fee_charged"
        }
    }
}

struct GigStopTerms: Codable, Equatable {
    let gigId: String
    let ownerId: String
    let workerId: String?
    let paymentId: String?
    let amountCents: Int
    let currency: String
    let gigStatus: String
    let acceptedAt: String?
    let acceptedBidId: String?
    let policy: String
    let policyFeeCents: Int

    func isValid(gig: String) -> Bool {
        gigId == gig && UUID(uuidString: gig) != nil && UUID(uuidString: ownerId) != nil
            && [workerId, paymentId, acceptedBidId].allSatisfy { $0 == nil || UUID(uuidString: $0 ?? "") != nil }
            && amountCents >= 0 && policyFeeCents >= 0 && currency == "usd"
            && !gigStatus.isEmpty && !policy.isEmpty
            && (acceptedAt == nil || GigAssignedAuthorizationProgress.date(acceptedAt ?? "") != nil)
    }

    enum CodingKeys: String, CodingKey {
        case gigId, ownerId, workerId, paymentId, amountCents, currency, gigStatus, acceptedAt, acceptedBidId, policy, policyFeeCents
    }

    /// Null fields are part of the server's exact displayed-term snapshot.
    func encode(to encoder: any Encoder) throws {
        var fields = encoder.container(keyedBy: CodingKeys.self)
        try fields.encode(gigId, forKey: .gigId)
        try fields.encode(ownerId, forKey: .ownerId)
        try fields.encode(workerId, forKey: .workerId)
        try fields.encode(paymentId, forKey: .paymentId)
        try fields.encode(amountCents, forKey: .amountCents)
        try fields.encode(currency, forKey: .currency)
        try fields.encode(gigStatus, forKey: .gigStatus)
        try fields.encode(acceptedAt, forKey: .acceptedAt)
        try fields.encode(acceptedBidId, forKey: .acceptedBidId)
        try fields.encode(policy, forKey: .policy)
        try fields.encode(policyFeeCents, forKey: .policyFeeCents)
    }
}

/// Only nonsecret original command data is persisted. Session proof stays in memory.
struct GigStopRequest: Codable, Equatable {
    let requestId: String
    let gigId: String
    let actorId: String
    let action: GigStopAction
    let terms: GigStopTerms
    let reason: GigStopReason?
    let rollbackMode: String?
    let financialAction: GigStopFinancialAction
    let reasonNoteHash: String?
    /// The late fee isn't charged before somebody has looked at it. Kept with the request, so that a retry asks for the same.
    var askAboutFee: Bool?

    init(
        requestId: String,
        gigId: String,
        actorId: String,
        action: GigStopAction,
        terms: GigStopTerms,
        reason: GigStopReason?,
        rollbackMode: String?,
        financialAction: GigStopFinancialAction,
        reasonNoteHash: String? = nil,
        askAboutFee: Bool? = nil
    ) {
        self.requestId = requestId
        self.gigId = gigId
        self.actorId = actorId
        self.action = action
        self.terms = terms
        self.reason = reason
        self.rollbackMode = rollbackMode
        self.financialAction = financialAction
        self.reasonNoteHash = reasonNoteHash
        self.askAboutFee = askAboutFee
    }

    /// The server's copy of a request doesn't say whether it asked: that alone doesn't make it another one.
    static func == (one: Self, other: Self) -> Bool {
        one.requestId == other.requestId && one.gigId == other.gigId && one.actorId == other.actorId && one.action == other.action
            && one.terms == other.terms && one.reason == other.reason && one.rollbackMode == other.rollbackMode
            && one.financialAction == other.financialAction && one.reasonNoteHash == other.reasonNoteHash
    }

    func asking(as original: Self?) -> Self {
        var same = self
        same.askAboutFee = askAboutFee ?? original?.askAboutFee
        return same
    }

    func isValid(gig: String) -> Bool {
        UUID(uuidString: requestId) != nil && UUID(uuidString: actorId) != nil && gigId == gig
            && terms.isValid(gig: gig) && financialAction != .review
            &&
            (reasonNoteHash == nil ||
                (reason == .other && reasonNoteHash?.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil))
            && (rollbackMode == nil || (rollbackMode == "payment_setup_aborted" && action == .reopenBidding))
            && (financialAction != .fee || (action == .cancel && terms.policyFeeCents > 0))
    }
}

struct GigStopPreview: Decodable {
    let actorId: String
    let sessionScope: String
    let action: GigStopAction
    let terms: GigStopTerms
    let eligible: Bool
    let unavailableReason: String?
    let financialAction: GigStopFinancialAction
    let activeRequestId: String?
    /// What the other person reads, and what only Pantopus does. An older server lists neither.
    var reasons: [GigStopChoice]?
    var privateReasons: GigStopPrivateChoices?
    /// False where it can go out without one.
    var reasonNeeded: Bool?
    /// That it counts as late, read right before the tap.
    var lateLine: String?

    private enum CodingKeys: String, CodingKey {
        case reasonNeeded = "reason_needed"
        case lateLine = "late_line"
        case actorId, sessionScope, action, terms, eligible, unavailableReason, financialAction, activeRequestId, reasons
        case privateReasons = "private_reasons"
    }

    func isValid(gig: String, action: GigStopAction) -> Bool {
        self.action == action && terms.isValid(gig: gig)
            && (activeRequestId == nil || UUID(uuidString: activeRequestId ?? "") != nil)
            && (!eligible || (financialAction != .review && (financialAction == .fee) == (terms.policyFeeCents > 0)))
    }
}

struct GigStopReceipt: Decodable {
    let requestId: String
    let gigId: String
    let paymentId: String?
    let ownerId: String
    let workerId: String?
    let amountCents: Int
    let currency: String
    let action: GigStopAction
    let gigStatus: String
    let financialStatus: String
    /// Fee requests only: the charged fee and the released rest of the hold.
    var feeStatus: String?
    var feeCents: Int?
    var releasedCents: Int?

    func matches(_ request: GigStopRequest) -> Bool {
        requestId == request.requestId && gigId == request.gigId && paymentId == request.terms.paymentId
            && ownerId == request.terms.ownerId && workerId == request.terms.workerId
            && amountCents == request.terms.amountCents && currency == "usd" && action == request.action
            && request.action.canEnd(as: gigStatus) && financialStatus == Self.completedStatus(self, request)
    }

    /// A fee request completes with the charged fee, or released with nothing
    /// charged when the hold was no longer capturable.
    static func completedStatus(_ receipt: GigStopReceipt, _ request: GigStopRequest) -> String {
        guard request.financialAction == .fee else { return request.financialAction.completedStatus }
        let fee = request.terms.policyFeeCents
        if receipt.financialStatus == "fee_charged", receipt.feeStatus == "charged", receipt.feeCents == fee,
           receipt.releasedCents == request.terms.amountCents - fee { return "fee_charged" }
        if receipt.financialStatus == "released", receipt.feeStatus == "not_charged", receipt.feeCents == 0 { return "released" }
        // Canceled, and nothing is charged before somebody has looked.
        if receipt.financialStatus == "fee_review", receipt.feeStatus == "open" { return "fee_review" }
        return "needs_review"
    }
}

struct GigStopProgress: Decodable {
    let actorId: String
    let sessionScope: String
    let requestId: String
    let action: GigStopAction
    let status: String
    let financialStatus: String
    let canRetry: Bool
    let request: GigStopRequest
    let receipt: GigStopReceipt?
    /// They asked for somebody to look at the late fee.
    var feeReview: GigStopFeeReview?

    func isValid(gig: String, actor: String, requestId: String, expected: GigStopRequest?) -> Bool {
        guard request.isValid(gig: gig), self.requestId == requestId, request.requestId == requestId,
              action == request.action, expected == nil || expected == request,
              ["pending", "needs_review", "completed"].contains(status),
              [
                  "none", "release_pending", "released", "refund_pending", "refunded", "fee_pending", "fee_charged", "fee_review",
                  "needs_review"
              ].contains(financialStatus),
              !canRetry || request.actorId == actor else { return false }
        if status != "completed" { return receipt == nil }
        guard let receipt else { return false }
        return !canRetry && receipt.matches(request) && financialStatus == GigStopReceipt.completedStatus(receipt, request)
    }

    var message: String {
        if status == "needs_review" { return "This task action needs review. Check its status or contact support before continuing." }
        if status != "completed" {
            switch financialStatus {
            case "refund_pending": return "The refund is pending. The task action is not complete yet."
            case "release_pending": return "The payment hold release is pending. The task action is not complete yet."
            default: return "The task action is pending. Check its status before continuing."
            }
        }
        let result = receipt?.gigStatus == "open" ? "The task is open for offers again." : "The task is cancelled."
        if let feeReview { return result + " " + feeReview.line }
        switch financialStatus {
        case "released": return result + " The payment hold release is confirmed."
        case "refunded": return result + " The refund is confirmed; your bank may take additional time to show it."
        case "fee_charged":
            guard let fee = receipt?.feeCents, let released = receipt?.releasedCents else { return result }
            return result + String(format: " Cancellation fee $%.2f charged · $%.2f released.", Double(fee) / 100, Double(released) / 100)
        default: return result
        }
    }
}

struct GigStopCommand: Encodable {
    let requestId: String
    let action: GigStopAction
    let expectedActorId: String
    let expectedSessionScope: String
    let expectedTerms: GigStopTerms
    let reason: GigStopReason?
    let rollbackMode: String?
    let reasonNoteHash: String?
    /// Left out unless they asked: a server that doesn't know it refuses nothing then.
    let askAboutFee: Bool?

    init(request: GigStopRequest, session: String) {
        requestId = request.requestId
        action = request.action
        expectedActorId = request.actorId
        expectedSessionScope = session
        expectedTerms = request.terms
        reason = request.reason
        rollbackMode = request.rollbackMode
        reasonNoteHash = request.reasonNoteHash
        askAboutFee = request.askAboutFee
    }
}
