//
//  BusinessClaimTypes.swift
//  Pantopus
//
//  Value types for the find-and-claim flow (boards K1–K6, fast business
//  onboarding, December 2026): the steps, the ways to prove a business is
//  yours, and the page filled in from what the sources say.
//

import Foundation

/// Where the claim flow is.
enum ClaimStep: String, Equatable {
    /// K1 Find your business.
    case find
    /// K2 Is this you?
    case isThisYou
    /// K3 Prove it (with K5's refusals in place).
    case prove
    /// K6 Other ways to prove.
    case otherWays
    /// K4 Proved, then Confirm or fix.
    case confirm

    /// The step count in the top bar: find, prove, confirm.
    var stepNumber: Int {
        switch self {
        case .find, .isThisYou: 1
        case .prove, .otherWays: 2
        case .confirm: 3
        }
    }

    static let totalSteps = 3
}

/// Starting a new business, or proving one the person already runs on Pantopus.
enum ClaimMode: Equatable {
    case create
    /// The claim banner on an unverified business's dashboard.
    case claimExisting(businessId: String)
}

/// The ways to prove a business is yours, fastest first (`available_proofs`).
enum ClaimProof: String, CaseIterable, Identifiable {
    case registryPhone = "registry_phone"
    case domainEmail = "domain_email"
    case dnsTxt = "dns_txt"
    case catalogPhone = "catalog_phone"
    case mailCode = "mail_code"
    case document

    var id: String {
        rawValue
    }

    var isPhone: Bool {
        self == .registryPhone || self == .catalogPhone
    }

    var route: ClaimProofRoute? {
        switch self {
        case .registryPhone, .catalogPhone: .phone
        case .domainEmail: .domain
        case .dnsTxt: .dns
        case .mailCode: .mail
        case .document: nil
        }
    }

    var icon: PantopusIcon {
        switch self {
        case .registryPhone, .catalogPhone: .smartphone
        case .domainEmail: .mail
        case .dnsTxt: .globe
        case .mailCode: .idCard
        case .document: .fileText
        }
    }

    /// The proofs a result offers, in the server's order; unknown keys are dropped and a document is always there.
    static func offered(by candidate: BusinessFindCandidate) -> [ClaimProof] {
        var proofs = candidate.availableProofs.compactMap(ClaimProof.init(rawValue:))
        if !proofs.contains(.document) { proofs.append(.document) }
        return proofs
    }
}

/// The way being proved and its code, as they were before another start, to go back to if that start is refused.
struct ClaimProofInHand {
    let proof: ClaimProof?
    let start: ClaimStartResponse?
    let startedAt: Date?
    let triesLeft: Int?
}

/// Things the wizard's host does.
enum ClaimOutboundEvent: Equatable {
    case dismiss
    /// "Mine isn't here. Enter it myself": today's wizard.
    case enterManually
    case openBusiness(businessId: String)
    /// The existing document upload (Legal & verification).
    case openDocumentUpload(businessId: String)
    case openURL(URL)
}

/// Where a prefilled value came from, shown under it.
struct ClaimSourceTag: Equatable {
    let label: String
    let checkedOn: String?
    /// "Suggested from your website": an AI draft the owner reviews.
    let isSuggestion: Bool

    init(label: String, checkedOn: String?, isSuggestion: Bool = false) {
        self.label = label
        self.checkedOn = checkedOn
        self.isSuggestion = isSuggestion
    }

    init?(_ field: BusinessPrefillField?) {
        guard let field, let label = field.sourceLabel else { return nil }
        self.init(label: label, checkedOn: field.checkedOn, isSuggestion: field.isSuggestion)
    }

    /// "Washington L&I · checked today, Dec 2", "Suggested from your website — review before saving".
    var line: String {
        if isSuggestion { return "\(label) — review before saving" }
        guard let checked = ClaimDates.checkedPhrase(checkedOn) else { return label }
        return "\(label) · \(checked)"
    }
}

/// A category chip on the Confirm or fix step.
struct ClaimCategoryChip: Equatable, Identifiable {
    let name: String
    var isOn: Bool

    var id: String {
        name.lowercased()
    }
}

/// A starter service read from the website, priced in dollars as typed.
struct ClaimStarterItem: Equatable, Identifiable {
    let id: String
    var name: String
    var price: String
    let kind: String
    var isIncluded: Bool
    let description: String?
}

/// A value another source gives for a field, offered beside the one in the box ("Use … (Business listing)").
struct ClaimFieldOption: Equatable, Identifiable {
    let value: String
    let tag: ClaimSourceTag

    var id: String {
        "\(tag.label)|\(value)"
    }
}

/// The text fields of Confirm or fix that a source can fill, by the preview's field keys.
enum ClaimTextField: String, CaseIterable {
    case name
    case phone = "public_phone"
    case email = "public_email"
    case website
    case description
}

/// One opening on one day, as "08:00"–"17:00". A day can have two (lunch and dinner); a day with none is closed.
struct ClaimHoursRange: Equatable, Identifiable {
    var id = UUID()
    let dayOfWeek: Int
    var openTime: String
    var closeTime: String
}

/// The page as the Confirm or fix step edits it.
struct ClaimPageDraft: Equatable {
    var name = ""
    var nameSource: ClaimSourceTag?
    var categories: [ClaimCategoryChip] = []
    var businessType: BusinessEntityType = .forProfit
    var phone = ""
    var phoneSource: ClaimSourceTag?
    var email = ""
    var emailSource: ClaimSourceTag?
    var website = ""
    var websiteSource: ClaimSourceTag?
    var description = ""
    var descriptionSource: ClaimSourceTag?
    /// Every source's value for a field, best first, the ones that differ from the box offered beside it.
    var options: [ClaimTextField: [ClaimFieldOption]] = [:]
    /// Lines the owner hid in the business file (claim mode): they stay empty unless the owner fills them again.
    var hiddenFields: Set<ClaimTextField> = []
    /// Customers come to the address (true), or the business goes to them (false: a service area, no street).
    var servesAtAddress = true
    var street = ""
    var city = ""
    var state = ""
    var zip = ""
    var locationSource: ClaimSourceTag?
    /// The record is at a home: the street is never shown, and service area is the start.
    var homeLike = false
    /// The week's openings, earliest first; every day closed until a source or the owner opens it, so nothing
    /// unasked is saved as the page's hours.
    var hours: [ClaimHoursRange] = []
    var hoursSource: ClaimSourceTag?
    var hoursFound = false
    /// The business has a location for hours to hang on (hours belong to a location, on the server too).
    var hasLocation = false
    var items: [ClaimStarterItem] = []
    var official: [BusinessTrustLine] = []

    var selectedCategories: [String] {
        categories.filter(\.isOn).map(\.name)
    }

    var locality: String {
        [city, state].map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.joined(separator: ", ")
    }

    /// Hours belong to a location: the page has one, or the owner gives a street.
    var hoursCanSave: Bool {
        hasLocation || (servesAtAddress && street.trimmingCharacters(in: .whitespaces).count >= 3)
    }

    func text(_ field: ClaimTextField) -> String {
        switch field {
        case .name: name
        case .phone: phone
        case .email: email
        case .website: website
        case .description: description
        }
    }

    /// Puts a source's value in the box, with that source under it.
    mutating func use(_ option: ClaimFieldOption, for field: ClaimTextField) {
        switch field {
        case .name: (name, nameSource) = (option.value, option.tag)
        case .phone: (phone, phoneSource) = (option.value, option.tag)
        case .email: (email, emailSource) = (option.value, option.tag)
        case .website: (website, websiteSource) = (option.value, option.tag)
        case .description: (description, descriptionSource) = (option.value, option.tag)
        }
    }

    /// The sources' values that differ from what the box holds, at most two.
    func otherOptions(_ field: ClaimTextField) -> [ClaimFieldOption] {
        let current = ClaimNames.comparable(text(field))
        return Array((options[field] ?? []).filter { ClaimNames.comparable($0.value) != current }.prefix(2))
    }
}

/// Dates as the boards write them. The server sends days ("2026-12-02"): each is that day on this phone, wherever it is.
enum ClaimDates {
    private static let iso: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .autoupdatingCurrent
        formatter.dateFormat = "yyyy-MM-dd HH"
        return formatter
    }()

    static func date(_ value: String?) -> Date? {
        guard let value, value.count >= 10 else { return nil }
        // Noon, so a change to or from summer time never moves the day.
        return iso.date(from: "\(value.prefix(10)) 12")
    }

    /// The day something was checked. The server goes by the clock of the business's state, where it can already be
    /// tomorrow for a phone further west: that day is today.
    static func checked(_ value: String?, now: Date = Date()) -> Date? {
        date(value).map { min($0, now) }
    }

    /// "checked today, Dec 2", "checked Nov 11, 2026".
    static func checkedPhrase(_ value: String?, now: Date = Date()) -> String? {
        guard let date = checked(value, now: now) else { return nil }
        let style = Date.FormatStyle(date: .abbreviated, time: .omitted)
        if Calendar.current.isDate(date, inSameDayAs: now) {
            return "checked today, \(date.formatted(.dateTime.month(.abbreviated).day().locale(Locale(identifier: "en_US"))))"
        }
        return "checked \(date.formatted(style.locale(Locale(identifier: "en_US"))))"
    }

    /// "December 4, 2026".
    static func long(_ value: String?) -> String? {
        guard let date = date(value) else { return nil }
        return date.formatted(.dateTime.month(.wide).day().year().locale(Locale(identifier: "en_US")))
    }

    /// "Dec 2": the day a moment (an owner's answer's `at`) fell on, on this phone's calendar.
    static func dayOf(_ moment: String?) -> String? {
        guard let moment else { return nil }
        let precise = ISO8601DateFormatter()
        precise.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let day = precise.date(from: moment) ?? ISO8601DateFormatter().date(from: moment) ?? date(moment) else {
            return nil
        }
        return day.formatted(.dateTime.month(.abbreviated).day().locale(Locale(identifier: "en_US")))
    }
}

extension BusinessFindCandidate {
    /// `record_id` for a state record, `catalog_id` for a listing or map place: the result's whole id, prefix
    /// included ("rec:<uuid>", "cat:<id>"), as the claim routes take it.
    var recordId: String? {
        candidateId.hasPrefix("rec:") ? candidateId : nil
    }

    var catalogId: String? {
        candidateId.hasPrefix("rec:") ? nil : candidateId
    }

    /// The record and the listing behind a result, its own or one the tie rule folded in (`also`): a record's
    /// website often comes from its tied listing, so domain, website and postcard proofs send both ids.
    var targetRecordId: String? {
        recordId ?? also.first { $0.candidateId.hasPrefix("rec:") }?.candidateId
    }

    var targetCatalogId: String? {
        catalogId ?? also.first { !$0.candidateId.hasPrefix("rec:") }?.candidateId
    }

    /// Made from the website its owner pasted, not found on a list.
    var isFromWebsite: Bool {
        candidateId.hasPrefix("web:")
    }

    var isPublicRecord: Bool {
        source == "public_record"
    }

    /// "Camas, WA".
    var locality: String {
        [city, state].compactMap { $0?.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.joined(separator: ", ")
    }

    /// The badge under a result: "State record · Washington L&I", "Business listing", "Map place".
    var badgeLabel: String {
        isPublicRecord ? "State record · \(sourceLabel)" : sourceLabel
    }

    var badgeIcon: PantopusIcon {
        switch source {
        case _ where isFromWebsite: .globe
        case "public_record": .shield
        case "map_place": .mapPin
        default: .list
        }
    }

    /// What the business does, in words: the listing's category, else the record's kind.
    var whatTheyDo: String? {
        if let category, !category.isEmpty { return category }
        switch kind {
        case "contractor_licence": return "Contractor"
        case "nonprofit": return "Nonprofit"
        case "health_credential": return "Health provider"
        case "carrier": return "Mover or carrier"
        case "childcare_licence": return "Childcare"
        case "liquor_licence": return "Food & drink"
        default: return nil
        }
    }

    /// The business type a new page starts with.
    var startingBusinessType: BusinessEntityType {
        switch kind {
        case "nonprofit": .nonprofit
        case "contractor_licence": .homeService
        default: .forProfit
        }
    }

    /// The record has no phone, so a code can't be texted.
    var hasNoPhoneOnRecord: Bool {
        isPublicRecord && (phoneDisplay ?? "").isEmpty
    }

    /// "Active since 2014", or the agency's own word.
    var statusLine: String? {
        let word = status.map { $0.prefix(1).uppercased() + $0.dropFirst().lowercased() }
        switch (word, since) {
        case let (word?, since?): return "\(word) since \(since)"
        case let (word?, nil): return word
        case let (nil, since?): return "Since \(since)"
        default: return nil
        }
    }
}
