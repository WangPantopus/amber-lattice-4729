//
//  HomeFastVerifyDTOs.swift
//  Pantopus
//
//  Faster home verification (FASTVERIFY): which ways to verify this person
//  can use at a Home, read from `GET /api/homes/:id/verify-options`. The
//  server answers 404 `FAST_CHECK_OFF` while `home_fast_verify` is off, and
//  the app then keeps today's verify sheet. Every field past the SPEC's base
//  shape is read leniently, so an older or newer server never breaks Place.
//

import Foundation

/// The person's standing at a Home and the ways they may verify there.
public struct HomeVerifyOptions: Decodable, Sendable, Hashable {
    /// `none`, `added` (an instant claim), `fast` (a fast check stands) or `proven` (mail, document, landlord).
    public enum Level: String, Sendable, Hashable {
        /// No claim and no proof here (`none`).
        case notAdded = "none"
        case added, fast, proven
    }

    public let homeId: String
    public let level: Level
    public let fast: HomeFastCheck?
    public let options: [HomeVerifyOption]
    /// Add Home in two steps (`home_short_add`).
    public let shortAddHome: Bool
    /// The card's QR picture and "This wasn't me" (`home_postcard_scan`).
    public let postcardScan: Bool
    /// How the person is Verified here, as the apps say it: `phone`, `location`, `bill`, `mail`, `document` or
    /// `landlord`; nil until Verified.
    public let verifiedBy: String?
    /// When that check or proof was made (ISO date).
    public let verifiedAt: String?
    /// A fast check stands, and residency letters and home Mail still need the mailed code.
    public let needsMail: Bool

    // MARK: VERIFY2 (`home_verify_v2`): read only while `isV2`

    /// 2 only while the server draws the newer screens for this person; nil from every other answer.
    public let version: Int?
    /// The check the sheet's main button opens; nil when none is available (or this app doesn't know it).
    public let primary: HomeVerifyOption.Kind?
    /// The kinds that have passed and still stand.
    public let evidence: [HomeVerifyEvidence]
    /// A location mark waiting for its second reading, at night.
    public let nightCheck: HomeNightCheck?
    /// The county recorded a sale after this person was verified.
    public let saleQuestion: HomeSaleQuestion?
    /// Where the person stands as the owner; nil unless they say they own the home.
    public let owner: HomeOwnerProgress?

    /// The apps' only test for the newer screens. Any other answer keeps the screens as they were.
    public var isV2: Bool {
        version == 2
    }

    private enum CodingKeys: String, CodingKey {
        case homeId = "home_id"
        case level, fast, options, version, primary, evidence, owner
        case nightCheck = "night_check"
        case saleQuestion = "sale_question"
        case shortAddHome = "short_add_home"
        case postcardScan = "postcard_scan"
        case verifiedBy = "verified_by"
        case verifiedAt = "verified_at"
        case needsMail = "needs_mail"
    }

    public init(
        homeId: String,
        level: Level,
        fast: HomeFastCheck? = nil,
        options: [HomeVerifyOption] = [],
        shortAddHome: Bool = false,
        postcardScan: Bool = false,
        verifiedBy: String? = nil,
        verifiedAt: String? = nil,
        needsMail: Bool = false,
        version: Int? = nil,
        primary: HomeVerifyOption.Kind? = nil,
        evidence: [HomeVerifyEvidence] = [],
        nightCheck: HomeNightCheck? = nil,
        saleQuestion: HomeSaleQuestion? = nil,
        owner: HomeOwnerProgress? = nil
    ) {
        self.homeId = homeId
        self.level = level
        self.fast = fast
        self.options = options
        self.shortAddHome = shortAddHome
        self.postcardScan = postcardScan
        self.verifiedBy = verifiedBy
        self.verifiedAt = verifiedAt
        self.needsMail = needsMail
        self.version = version
        self.primary = primary
        self.evidence = evidence
        self.nightCheck = nightCheck
        self.saleQuestion = saleQuestion
        self.owner = owner
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        homeId = try c.decode(String.self, forKey: .homeId)
        level = (try? c.decodeIfPresent(String.self, forKey: .level)).flatMap(Level.init(rawValue:)) ?? .notAdded
        fast = try? c.decodeIfPresent(HomeFastCheck.self, forKey: .fast)
        options = (try? c.decodeIfPresent([HomeVerifyOption].self, forKey: .options)) ?? []
        shortAddHome = (try? c.decodeIfPresent(Bool.self, forKey: .shortAddHome)) ?? false
        postcardScan = (try? c.decodeIfPresent(Bool.self, forKey: .postcardScan)) ?? false
        verifiedBy = try? c.decodeIfPresent(String.self, forKey: .verifiedBy)
        verifiedAt = try? c.decodeIfPresent(String.self, forKey: .verifiedAt)
        // An answer without it: a fast check stands exactly when residency letters still need the mailed code.
        needsMail = (try? c.decodeIfPresent(Bool.self, forKey: .needsMail)) ?? (level == .fast)
        // Each of these alone may be missing or unreadable, and the rest of the answer still counts.
        version = try? c.decodeIfPresent(Int.self, forKey: .version)
        primary = (try? c.decodeIfPresent(String.self, forKey: .primary)).flatMap(HomeVerifyOption.Kind.init(rawValue:))
        evidence = (try? c.decodeIfPresent([HomeVerifyEvidence].self, forKey: .evidence)) ?? []
        nightCheck = try? c.decodeIfPresent(HomeNightCheck.self, forKey: .nightCheck)
        saleQuestion = try? c.decodeIfPresent(HomeSaleQuestion.self, forKey: .saleQuestion)
        owner = try? c.decodeIfPresent(HomeOwnerProgress.self, forKey: .owner)
    }

    /// The option with this id, when the server listed it.
    public func option(_ id: HomeVerifyOption.Kind) -> HomeVerifyOption? {
        options.first { $0.id == id.rawValue }
    }

    /// True when the server offers this way now.
    public func offers(_ id: HomeVerifyOption.Kind) -> Bool {
        option(id)?.available == true
    }

    public var canRequestNeededMail: Bool {
        needsMail && offers(.mail)
    }

    /// Verified at this Home, by a fast check or by proof.
    public var isVerified: Bool {
        level == .fast || level == .proven
    }
}

/// One way to verify, as the server lists it.
public struct HomeVerifyOption: Decodable, Sendable, Hashable {
    public enum Kind: String, Sendable, CaseIterable {
        case phone, id, location, document, mail, landlord
    }

    public let id: String
    public let available: Bool
    /// `OFF`, `NEEDS_CLAIM`, `ONE_HOME`, `LIMIT`, `APP_ONLY`, `IN_REVIEW` or `UNAVAILABLE`; nil when available.
    public let reason: String?
    /// The document row only: true = the photo is read at once ("Bill check"), false = today's review-only upload.
    public let fast: Bool?

    private enum CodingKeys: String, CodingKey {
        case id, available, reason, fast
    }

    public init(id: String, available: Bool, reason: String? = nil, fast: Bool? = nil) {
        self.id = id
        self.available = available
        self.reason = reason
        self.fast = fast
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        available = (try? c.decodeIfPresent(Bool.self, forKey: .available)) ?? false
        reason = try? c.decodeIfPresent(String.self, forKey: .reason)
        fast = try? c.decodeIfPresent(Bool.self, forKey: .fast)
    }
}

/// A kind of check that has passed and still stands (`phone`, `id`, `location` or `document`).
public struct HomeVerifyEvidence: Decodable, Sendable, Hashable {
    public let kind: String
    public let at: String?
}

/// "We'll check once more on another night": due by `dueAt`, counted between these hours in the home's time zone.
public struct HomeNightCheck: Codable, Sendable, Hashable {
    public let dueAt: String?
    public let fromHour: Int
    public let toHour: Int
    public let timeZone: String?

    private enum CodingKeys: String, CodingKey {
        case dueAt = "due_at"
        case fromHour = "from_hour"
        case toHour = "to_hour"
        case timeZone = "time_zone"
    }

    public init(dueAt: String?, fromHour: Int = 21, toHour: Int = 6, timeZone: String?) {
        self.dueAt = dueAt
        self.fromHour = fromHour
        self.toHour = toHour
        self.timeZone = timeZone
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        dueAt = try? c.decodeIfPresent(String.self, forKey: .dueAt)
        fromHour = (try? c.decodeIfPresent(Int.self, forKey: .fromHour)) ?? 21
        toHour = (try? c.decodeIfPresent(Int.self, forKey: .toHour)) ?? 6
        timeZone = try? c.decodeIfPresent(String.self, forKey: .timeZone)
    }
}

/// "County records show this home was sold on {date}. Do you still live here?"
public struct HomeSaleQuestion: Decodable, Sendable, Hashable {
    /// `YYYY-MM-DD`.
    public let saleDate: String
    public let answerBy: String?
    /// `still_here` once the person said so and a check is still needed ("Confirm once more"); nil while it is asked.
    public let answer: String?

    private enum CodingKeys: String, CodingKey {
        case saleDate = "sale_date"
        case answerBy = "answer_by"
        case answer
    }
}

/// Where a person who says they own the home stands (`owner` on `verify-options` and on the claim's identity check).
public struct HomeOwnerProgress: Decodable, Sendable, Hashable {
    public enum State: String, Sendable, Hashable {
        case canStart = "can_start"
        case idNeeded = "id_needed"
        case idProcessing = "id_processing"
        case checkingTitle = "checking_title"
        case waiting
        case personReview = "person_review"
        case confirmed
    }

    public let claimId: String?
    /// Nil for a state this app doesn't know: the screens then stay as they were.
    public let state: State?
    public let idCheckAvailable: Bool
    /// `waiting` only: when the owner's tools open.
    public let opensAt: String?
    /// `matched`, `no_match` or `unavailable`; nil before the county record was read.
    public let title: String?
    /// A person can't decide yet without a document: "Add a document".
    public let needsDocument: Bool

    private enum CodingKeys: String, CodingKey {
        case claimId = "claim_id"
        case state
        case idCheckAvailable = "id_check_available"
        case opensAt = "opens_at"
        case title
        case needsDocument = "needs_document"
    }

    public init(
        claimId: String? = nil,
        state: State?,
        idCheckAvailable: Bool = false,
        opensAt: String? = nil,
        title: String? = nil,
        needsDocument: Bool = false
    ) {
        self.claimId = claimId
        self.state = state
        self.idCheckAvailable = idCheckAvailable
        self.opensAt = opensAt
        self.title = title
        self.needsDocument = needsDocument
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        claimId = try? c.decodeIfPresent(String.self, forKey: .claimId)
        state = (try? c.decodeIfPresent(String.self, forKey: .state)).flatMap(State.init(rawValue:))
        idCheckAvailable = (try? c.decodeIfPresent(Bool.self, forKey: .idCheckAvailable)) ?? false
        opensAt = try? c.decodeIfPresent(String.self, forKey: .opensAt)
        title = try? c.decodeIfPresent(String.self, forKey: .title)
        needsDocument = (try? c.decodeIfPresent(Bool.self, forKey: .needsDocument)) ?? false
    }

    /// Stripe or the county record is still being read: worth looking again in a few seconds.
    public var isChecking: Bool {
        state == .idProcessing || state == .checkingTitle
    }
}

/// A fast check that stands on the person's claimed home.
public struct HomeFastCheck: Decodable, Sendable, Hashable {
    /// `phone`, `location`, `document` or `id`.
    public let kind: String
    public let at: String?
    public let expiresAt: String?
    public let recheckDueAt: String?

    private enum CodingKeys: String, CodingKey {
        case kind, at
        case expiresAt = "expires_at"
        case recheckDueAt = "recheck_due_at"
    }

    public init(kind: String, at: String? = nil, expiresAt: String? = nil, recheckDueAt: String? = nil) {
        self.kind = kind
        self.at = at
        self.expiresAt = expiresAt
        self.recheckDueAt = recheckDueAt
    }
}

/// "This wasn't me" for a scanned card: the Home and the code printed on it.
public struct PostcardReportRequest: Encodable, Sendable {
    public let homeId: String
    public let code: String

    private enum CodingKeys: String, CodingKey {
        case homeId = "home_id"
        case code
    }
}

/// `{ recorded: true }`, the same answer for any input.
public struct PostcardReportResponse: Decodable, Sendable, Hashable {
    public let recorded: Bool?
}

// MARK: - Phone check (phase 3)

/// The mobile number in E.164 and, when someone else's name is on the account, that name.
public struct PhoneCheckStartRequest: Encodable, Sendable {
    public let phone: String
    public let accountFirstName: String?
    public let accountLastName: String?

    private enum CodingKeys: String, CodingKey {
        case phone
        case accountFirstName = "account_first_name"
        case accountLastName = "account_last_name"
    }
}

public struct PhoneCheckStartResponse: Decodable, Sendable, Hashable {
    public let sent: Bool?
    public let resendAfterS: Int?

    private enum CodingKeys: String, CodingKey {
        case sent
        case resendAfterS = "resend_after_s"
    }
}

/// The code, with the same number (and the same other name, when one was given) as the start.
public struct PhoneCheckVerifyRequest: Encodable, Sendable {
    public let phone: String
    public let code: String
    public let accountFirstName: String?
    public let accountLastName: String?

    private enum CodingKeys: String, CodingKey {
        case phone, code
        case accountFirstName = "account_first_name"
        case accountLastName = "account_last_name"
    }
}

/// `verified`, `no_match` (the records don't show this address for the number) or `wrong_code`.
public struct PhoneCheckVerifyResponse: Decodable, Sendable, Hashable {
    public let result: String
    public let level: String?
    public let triesLeft: Int?

    private enum CodingKeys: String, CodingKey {
        case result, level
        case triesLeft = "tries_left"
    }
}

// MARK: - At home now (phase 5)

public struct LocationChallengeResponse: Decodable, Sendable, Hashable {
    public let challenge: String
    public let expiresAt: String?

    private enum CodingKeys: String, CodingKey {
        case challenge
        case expiresAt = "expires_at"
    }
}

/// One reading, its challenge and the device proof (App Attest on iPhone; none from a simulator).
struct LocationCheckRequest: Encodable {
    let challenge: String
    let latitude: Double
    let longitude: Double
    let accuracyM: Double
    let mocked: Bool
    let platform: String
    let proof: AppAttestProofDTO?

    private enum CodingKeys: String, CodingKey {
        case challenge, latitude, longitude, mocked, platform, proof
        case accuracyM = "accuracy_m"
    }
}

/// `verified` (first match), `confirmed` (a match on a later day), `no_match`, `too_rough` or `not_counted`.
public struct LocationCheckResponse: Decodable, Sendable, Hashable {
    public let result: String
    public let level: String?
    public let recheckDueAt: String?

    private enum CodingKeys: String, CodingKey {
        case result, level
        case recheckDueAt = "recheck_due_at"
    }
}

// MARK: - ID check for residents (VERIFY2)

/// Where the ID check was started: Stripe sends an iPhone back to the page that says to return to the app.
struct IDCheckStartRequest: Encodable {
    let platform: String
}

/// Stripe's page to open.
struct IDCheckStartResponse: Decodable, Hashable {
    let verificationUrl: String?

    private enum CodingKeys: String, CodingKey {
        case verificationUrl = "verification_url"
    }
}

/// `none`, `started`, `processing`, `try_again`, `verified` or `no_match`.
struct IDCheckStatusResponse: Decodable, Hashable {
    let state: String
    let level: String?
}

// MARK: - The people at the home and a recorded sale (VERIFY2)

/// `waiting`, `objected` or `closed`, with when the owner's tools open. It never says who confirmed or who objected.
struct OwnerNoticeResponse: Decodable, Hashable {
    let state: String
    let opensAt: String?

    private enum CodingKeys: String, CodingKey {
        case state
        case opensAt = "opens_at"
    }
}

/// `not_the_owner`, `dont_know` or `other`, with a note of up to 500 characters.
struct OwnerObjectionRequest: Encodable {
    let reason: String
    let note: String?
}

struct OwnerObjectionResponse: Decodable, Hashable {
    let received: Bool?
}

/// `still_here` or `moved_out`.
struct SaleAnswerRequest: Encodable {
    let answer: String
}

struct SaleAnswerResponse: Decodable, Hashable {
    let level: String?
    /// Still here, at a fast mark: one more check keeps it.
    let needsCheck: Bool?
    /// Moved out: the app opens the existing leave-this-home step.
    let leave: Bool?

    private enum CodingKeys: String, CodingKey {
        case level, leave
        case needsCheck = "needs_check"
    }
}
