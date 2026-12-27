import Foundation
import Observation

struct PersonalHomeResidencyRequest: Decodable, Identifiable, Equatable {
    let id: String
    let homeId: String?
    let submittedAddress: String?
    let claimedRole: String?
    let status: String
    let reviewedAt: String?
    let createdAt: String?
    let updatedAt: String?
    /// Whom a pending request waits for: "household"; "proof", when nobody there can answer it and the person shows that
    /// they live there; "review", while Pantopus reads the document they sent. Older servers omit it.
    var waitsFor: String?

    private enum CodingKeys: String, CodingKey {
        case id, status
        case waitsFor = "waits_for"
        case homeId = "home_id"
        case submittedAddress = "submitted_address"
        case claimedRole = "claimed_role"
        case reviewedAt = "reviewed_at"
        case createdAt = "created_at"
        case updatedAt = "updated_at"
    }

    var isValid: Bool {
        UUID(uuidString: id) != nil && (homeId == nil || homeId.flatMap(UUID.init(uuidString:)) != nil)
            && ["pending", "verified", "rejected"].contains(status)
            && [reviewedAt, createdAt, updatedAt].allSatisfy(Self.validDate)
    }

    var label: String {
        if let address = submittedAddress?.trimmingCharacters(in: .whitespacesAndNewlines), !address.isEmpty { return address }
        return "Residency request · \(id.suffix(8))"
    }

    var reviewLabel: String {
        switch status {
        case "verified": "Approved"
        case "rejected": "Request not approved"
        default:
            switch waitsFor {
            case "proof": "Show that you live there"
            case "review": "We're reading your document"
            default: "Waiting for an answer"
            }
        }
    }

    private static func validDate(_ value: String?) -> Bool {
        guard let value else { return true }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if formatter.date(from: value) != nil { return true }
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: value) != nil
    }
}

struct PersonalHomeResidencyPage: Decodable {
    let requests: [PersonalHomeResidencyRequest]
    let nextCursor: String?
    private enum CodingKeys: String, CodingKey { case requests, nextCursor = "next_cursor" }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        requests = try values.decode([PersonalHomeResidencyRequest].self, forKey: .requests)
        guard values.contains(.nextCursor) else { throw APIError.invalidResponse }
        nextCursor = try values.decodeIfPresent(String.self, forKey: .nextCursor)
    }

    func follows(_ cursor: String?) -> Bool {
        let ids = requests.map { $0.id.lowercased() }
        return requests.count <= 50 && requests.allSatisfy(\.isValid)
            && Set(ids).count == ids.count && ids == ids.sorted()
            && (cursor.map { cursor in ids.allSatisfy { $0 > cursor.lowercased() } } ?? true)
            && (nextCursor.map { UUID(uuidString: $0) != nil && ids.last == $0.lowercased() } ?? true)
    }
}

struct PersonalHomeResidencyProgress: Decodable, Equatable {
    enum NextStep: String, Decodable {
        case home
        case householdReview = "household_review"
        case addressVerification = "address_verification"
        case resubmit
        case accessReview = "access_review"
        case ownershipVerification = "ownership_verification"
        case unavailable
    }

    /// Probation (home claims PR 4), for a request nobody in the household answered in 7 days: 'active' until someone
    /// there says yes or the address is verified by mail, 'ended' after a no (proof by mail is the way back),
    /// 'review' while Pantopus reviews that proof (someone who had proved the address before the no starts there), and 'declined' when
    /// Pantopus kept the household's no (new proof
    /// by mail opens another review; an approval restores the membership instead). It has its own field because
    /// `next_step` stays what older apps know. Older servers omit it, and a value this app doesn't know falls back to
    /// `next_step`.
    enum Probation: String {
        case active, ended, review, declined

        var title: String {
            switch self {
            case .active: "You're on probation"
            case .ended: "The household said no"
            case .review: "Pantopus is reviewing your proof"
            case .declined: "Pantopus kept the household's answer"
            }
        }

        var explanation: String {
            switch self {
            case .active:
                "Nobody in the household answered your request in 7 days, so you're on probation. "
                    + "Household records stay private until someone there says yes or you verify your address by mail."
            case .ended:
                "Someone in the household said you don't live here, so your access ended. If you do live here, "
                    + "verify your address by mail. Pantopus will review your proof, and your access stays off until then."
            case .review:
                "Someone in the household said you don't live here, and you verified this address by mail. "
                    + "Pantopus is reviewing it, and your access stays off until then."
            case .declined:
                "Pantopus reviewed your proof of this address and kept the household's no. If you have new proof, "
                    + "you can verify by mail again and Pantopus will take another look."
            }
        }
    }

    let homeId: String
    let request: PersonalHomeResidencyRequest?
    let currentAccess: String
    let nextStep: NextStep
    let rawProbation: String?
    var mailAvailable: Bool?

    private enum CodingKeys: String, CodingKey {
        case request
        case homeId = "home_id"
        case currentAccess = "current_access"
        case nextStep = "next_step"
        case rawProbation = "probation"
        case mailAvailable = "mail_available"
    }

    var probation: Probation? {
        rawProbation.flatMap(Probation.init(rawValue:))
    }

    func matches(_ home: String) -> Bool {
        homeId == home && UUID(uuidString: homeId) != nil && ["shared", "private_setup", "none"].contains(currentAccess)
            && (nextStep == .home) == (currentAccess == "shared")
            && (request == nil || (request?.isValid == true && request?.homeId == homeId))
    }

    var needsResidencyRequest: Bool {
        nextStep == .addressVerification && request == nil
    }

    /// Nobody there can answer this request: a bill or lease goes to Pantopus instead.
    var needsDocument: Bool {
        nextStep == .addressVerification && probation == nil && request?.waitsFor == "proof"
    }

    var documentInReview: Bool {
        nextStep == .addressVerification && probation == nil && request?.waitsFor == "review"
    }

    /// Someone in the household said they don't live here, and their access is off.
    var wasTurnedDown: Bool {
        guard let probation else { return false }
        return probation != .active
    }

    /// The household declined the request before any proof, so there's nothing left to wait for.
    var sendsRequestAgain: Bool {
        nextStep == .resubmit && probation == nil
    }

    /// Proof by mail goes to Pantopus instead of asking the household again.
    var canProveAfterDecline: Bool {
        sendsRequestAgain && mailAvailable == true
    }

    var title: String {
        if let probation { return probation.title }
        if documentInReview { return "We're reading your document" }
        if needsDocument { return "Show that you live here" }
        return switch nextStep {
        case .home: "You're part of this household"
        case .householdReview: "Waiting for household review"
        case .addressVerification: needsResidencyRequest ? "Confirm your address" : "Your address isn't verified yet"
        case .resubmit: "Send your request again"
        case .accessReview: "You don't have household access"
        case .ownershipVerification: "Continue ownership verification"
        case .unavailable: "This Home can't be verified right now"
        }
    }

    var explanation: String {
        if let probation {
            if probation != .review, mailAvailable != true {
                return "Household access is limited. Mail verification is currently unavailable. Contact support if you need help."
            }
            return probation.explanation
        }
        if documentInReview {
            return "A person at Pantopus checks it, and we'll let you know. You don't need to send it again."
        }
        if needsDocument {
            return mailAvailable == true
                ? "A bill or lease with your name and this address works, and a person at Pantopus reviews it. "
                + "Or we mail you a card, and you enter the code printed on it."
                : "A bill or lease works. It needs your name and this address, and a person at Pantopus reviews it."
        }
        if nextStep == .addressVerification, !needsResidencyRequest, mailAvailable != true {
            return "Your request is saved. Mail verification is currently unavailable."
        }
        return switch nextStep {
        case .home: "Open the Home to see your household. What you can see and change depends on your role."
        case .householdReview:
            "Someone in the household will review your request. You don't need to upload any documents. "
                + "Check back here for their answer."
        case .addressVerification:
            needsResidencyRequest
                ? "Check this Home’s address, apartment and how you live here, then send your request. "
                + "We don't mail anything until you ask for a postcard."
                : "Your request is saved. To finish, verify your address by mail: request a postcard, "
                + "then enter the code printed on it."
        case .resubmit:
            canProveAfterDecline
                ? "If you live here, verify your address by mail and Pantopus will review it. "
                + "Or check the street, apartment and how you live here, then send your request again."
                : "Check the street, apartment and how you live here, then send your request again."
        case .accessReview: "To come back, add this Home again or ask someone in the household to invite you."
        case .ownershipVerification: "Continue your ownership claim to see which steps are left."
        case .unavailable: "This Home isn't accepting changes right now. Your request is still saved."
        }
    }
}

extension PersonalHomeResidencyProgress {
    /// The person's own residency status, when the household said no to them; nil otherwise, or when it can't be read.
    /// Their Home access answer doesn't say so: it's "none", or still "pending approval" after a declined request.
    @MainActor
    static func turnedDown(homeId: String, api: APIClient) async -> PersonalHomeResidencyProgress? {
        let progress: PersonalHomeResidencyProgress? = try? await api.request(Endpoint(
            method: .get, path: "/api/homes/\(homeId)/my-residency", cachePolicy: .reloadIgnoringLocalCacheData
        ))
        guard let progress, progress.matches(homeId.lowercased()),
              progress.wasTurnedDown || progress.sendsRequestAgain else { return nil }
        return progress
    }
}

enum HomeResidencyNavigation { case home, document, mail, ownership, addHome }

@Observable
@MainActor
final class HomeResidencyProgressViewModel {
    let homeId: String
    private(set) var progress: PersonalHomeResidencyProgress?
    private(set) var isLoading = true
    private(set) var error: String?
    private var revision = 0
    private var visible = false
    private let api: APIClient
    private let scope: HomeClaimSessionScope

    init(homeId: String, api: APIClient = .shared, identity: (() -> String?)? = nil) {
        self.homeId = homeId.lowercased()
        self.api = api
        scope = HomeClaimSessionScope(api: api, identity: identity)
    }

    var isCurrent: Bool {
        scope.isCurrent
    }

    func suspend() {
        revision += 1
        visible = false
        progress = nil
        error = nil
        isLoading = true
    }

    func refresh() async {
        suspend()
        visible = true
        let generation = revision
        do {
            try scope.requireCurrent()
            guard UUID(uuidString: homeId) != nil else { throw APIError.invalidResponse }
            let result: PersonalHomeResidencyProgress = try await api.request(Endpoint(
                method: .get, path: "/api/homes/\(homeId)/my-residency", cachePolicy: .reloadIgnoringLocalCacheData
            ))
            guard visible, revision == generation, isCurrent, !Task.isCancelled else { return }
            guard result.matches(homeId) else { throw APIError.invalidResponse }
            progress = result
            isLoading = false
        } catch {
            guard visible, revision == generation else { return }
            progress = nil
            isLoading = false
            self.error = isCurrent ? "Your residency status could not be checked. Please retry."
                : "Your session changed. Reopen residency status to continue."
        }
    }

    func permits(_ destination: HomeResidencyNavigation) -> Bool {
        guard visible, isCurrent, !isLoading, let progress else { return false }
        switch destination {
        case .home: return progress.currentAccess == "shared" && progress.nextStep == .home
        case .document: return progress.needsDocument
        // Proof by mail ends probation, and it's the way back after a no (Pantopus reviews it then, again if needed).
        case .mail: return progress.mailAvailable == true && (progress.nextStep == .ownershipVerification
                || (progress.nextStep == .addressVerification && !progress.needsResidencyRequest)
                || progress.canProveAfterDecline
                || [.active, .ended, .declined].contains(progress.probation))
        case .ownership: return progress.nextStep == .ownershipVerification
        case .addHome: return progress.nextStep == .resubmit || progress.needsResidencyRequest
        }
    }
}
