//
//  CrewDayVisitDTOs.swift
//  Pantopus
//
//  A household's own page of a Crew Day, its lists (Your Crew Days, Today), a crew's days on its page, and what it
//  sends (`backend/routes/crewDays.js`).
//

import Foundation

/// A household's own page: the agreement as it stands, what happens next, and its private conversation.
struct CrewDayVisitDTO: Decodable, Hashable, Identifiable {
    struct When: Decodable, Hashable {
        @KeptPart var date: String?
        @KeptPart var windowStart: String?
        @KeptPart var windowEnd: String?
        @Kept var text: String
        @Kept var startsAt: String
        @Kept var endsAt: String
        /// The visit isn't on for this time any more.
        @Kept var off: Bool

        private enum CodingKeys: String, CodingKey {
            case text, off, date
            case windowStart = "window_start"
            case windowEnd = "window_end"
            case startsAt = "starts_at"
            case endsAt = "ends_at"
        }
    }

    struct Request: Decodable, Hashable {
        @Kept var optionId: String
        @Kept var addOnIds: [String]
        @KeptPart var note: String?
        @KeptList var photos: [CrewDayPhotoDTO]

        private enum CodingKeys: String, CodingKey {
            case note, photos
            case optionId = "option_id"
            case addOnIds = "add_on_ids"
        }
    }

    struct Quote: Decodable, Hashable, CrewDayPriced {
        @Kept var no: Int
        let packageRevision: String?
        @KeptPart var knownTotalCents: Int?
        @KeptPart var knownTaxCents: Int?
        @KeptPart var beforeTaxCents: Int?
        @KeptPart var priceConvention: String?
        @KeptList var items: [CrewDayLineDTO]
        @KeptPart var scope: String?
        @Kept var consentText: String
        @Kept var cancelText: String
        @KeptPart var payText: String?
        @KeptPart var ifShortText: String?
        /// When the card is used, before anything is.
        @KeptList var cardSteps: [CrewDayStepDTO]
        @KeptList var whoSees: [CrewDayLineOfWordsDTO]
        @KeptPart var compare: CrewDayCompareDTO?
        /// The words beside "may I arrange this work"; nil from a server that doesn't ask.
        @KeptPart var permissionText: String?

        private enum CodingKeys: String, CodingKey {
            case no, items, scope, compare
            case packageRevision = "package_revision"
            case knownTotalCents = "total_cents"
            case knownTaxCents = "tax_cents"
            case beforeTaxCents = "price_before_tax_cents"
            case priceConvention = "price_convention"
            case consentText = "consent_text"
            case cancelText = "cancel_text"
            case payText = "pay_text"
            case ifShortText = "if_short_text"
            case cardSteps = "card_steps"
            case whoSees = "who_sees"
            case permissionText = "permission_text"
        }
    }

    struct Agreement: Decodable, Hashable, CrewDayPriced {
        @KeptPart var knownTotalCents: Int?
        @KeptPart var knownTaxCents: Int?
        @KeptPart var beforeTaxCents: Int?
        @KeptPart var priceConvention: String?
        @KeptList var items: [CrewDayLineDTO]
        @KeptPart var scope: String?
        @Kept var cardText: String
        @Kept var cardStatus: String
        /// What another card does the moment it is given, as a sentence.
        @KeptPart var cardChangeText: String?
        /// The first agreement's hold, then each extra's own.
        @KeptList var holds: [Hold]

        private enum CodingKeys: String, CodingKey {
            case items, scope, holds
            case knownTotalCents = "total_cents"
            case knownTaxCents = "tax_cents"
            case beforeTaxCents = "price_before_tax_cents"
            case priceConvention = "price_convention"
            case cardText = "card_text"
            case cardStatus = "card_status"
            case cardChangeText = "card_change_text"
        }
    }

    struct Hold: Decodable, Hashable {
        @Kept var label: String
        @Kept var amountCents: Int
        @Kept var stateText: String

        private enum CodingKeys: String, CodingKey {
            case label
            case amountCents = "amount_cents"
            case stateText = "state_text"
        }
    }

    struct Access: Decodable, Hashable {
        @KeptPart var note: String?
    }

    struct Work: Decodable, Hashable {
        @KeptPart var summary: String?
        @KeptList var photos: [CrewDayPhotoDTO]
        @KeptPart var receivedText: String?
        @KeptList var proof: [CrewDayProofDTO]
        let proofNote: String?

        private enum CodingKeys: String, CodingKey {
            case summary, photos, proof
            case proofNote = "proof_note"
            case receivedText = "received_text"
        }
    }

    struct ProblemKind: Decodable, Hashable, Identifiable {
        @Kept var key: String
        @Kept var label: String

        var id: String {
            key
        }
    }

    struct Receipt: Decodable, Hashable {
        /// What it is for, where a visit has several.
        @Kept var label: String
        @Kept var amountCents: Int
        @Kept var invoiceId: String
        /// Nil while the receipt isn't in this account: its page wouldn't open here.
        @KeptPart var path: String?

        private enum CodingKeys: String, CodingKey {
            case path, label
            case amountCents = "amount_cents"
            case invoiceId = "invoice_id"
        }
    }

    struct Calendar: Decodable, Hashable {
        @Kept var title: String
        @Kept var location: String
        @Kept var notes: String
    }

    @Kept var id: String
    @Kept var status: String
    let day: CrewDayOfferDTO
    let state: CrewDayStateDTO
    @KeptPart var isGuest: Bool?
    @KeptPart var bank: CrewDayDebitDTO?
    @KeptList private var offeredActions: [CrewDayActionDTO]
    var actions: [CrewDayActionDTO] {
        waitsForBank ? offeredActions.filter { !["looks_good", "pay", "fix_card"].contains($0.key) } : offeredActions
    }

    /// As the server lists it, also beside a bank account.
    var offersLooksGood: Bool {
        offeredActions.contains { $0.key == "looks_good" }
    }

    let visit: When
    @KeptPart var address: CrewDayAddressDTO?
    @KeptPart var request: Request?
    let package: CrewDayPackageDTO?
    @KeptPart var credit: CrewDayCreditDTO?
    @KeptPart var quote: Quote?
    @KeptPart var agreement: Agreement?
    @KeptPart var extra: CrewDayExtraDTO?
    @KeptPart var extraLast: CrewDayExtraLastDTO?
    /// Whether the crew reads the house number while it works out a price, and whether that is still the household's to choose.
    @Kept var addressShared: Bool
    @Kept var canShareAddress: Bool
    @KeptPart var proposal: CrewDayDatesDTO?
    /// What is asked between them now, and how the last one ended.
    @KeptList var asks: [CrewDayAskDTO]
    /// Nil where another day can't be asked for now.
    @KeptPart var canAskDate: CrewDayCanAskDateDTO?
    @KeptList private var insteadAsSent: [CrewDayInsteadDTO]
    @KeptPart var access: Access?
    @KeptPart var work: Work?
    @KeptPart var problem: CrewDayProblemDTO?
    /// The crew stopped before it was finished, and why.
    @KeptPart var stop: CrewDayVisitStopDTO?
    @KeptPart var existingDamage: CrewDayDamageDTO?
    /// Nil while the hold that stands can be taken.
    @KeptPart var pay: CrewDayPayDTO?
    /// An earlier payment paid it, and the card given after that wasn't used. Nil also where nobody can say.
    @KeptPart var firstPayment: CrewDayFirstPaymentDTO?
    /// True only where it is certain that no payment of this visit is open. Anything else means: not known.
    @KeptPart var noPaymentOpen: Bool?
    /// True only where the bank itself says that this very payment still waits for the home's approval.
    @KeptPart var paymentNeedsApproval: Bool?
    /// True only where the bank itself says that this very payment has the home's approval and isn't taken yet.
    @KeptPart var paymentApproved: Bool?
    /// What a card may be asked now, for each way that is offered.
    @KeptPart var yes: CrewDayYesDTO?
    /// The taps that take a number, each by the last part of its address. Nil from a server that knows of none.
    @KeptPart var tries: [String]?
    @KeptList var problemKinds: [ProblemKind]
    @KeptPart var receipt: Receipt?
    @KeptList var receipts: [Receipt]
    @Kept var remindNextSeason: Bool
    let reminder: CrewDayReminderAnswer
    /// Whether the household wants to hear when this crew is back; nil where that can't be asked now.
    @KeptPart var hearAgain: CrewDayHearAgainDTO?
    @KeptList var thread: [CrewDayThreadItemDTO]
    @Kept var canMessage: Bool
    @KeptPart var calendar: Calendar?
    /// The same work without the street, while this home has no visit yet or none any more.
    @KeptPart var byItself: CrewDayByItselfDTO?
    /// Missing or null means an ordinary visit. An unreadable walk-up still cannot authorize a card change.
    private let walkUpPart: KeptPart<CrewDayWalkUpDTO>?
    var walkUp: CrewDayWalkUpDTO? {
        walkUpPart?.wrappedValue
    }

    var hasWalkUp: Bool {
        walkUpPart != nil
    }

    @KeptPart var paidRoutes: CrewDayPaidRoutesDTO?
    /// Once reserved: what happened and what comes.
    @KeptList var steps: [CrewDayStepDTO]
    @KeptList var whoSees: [CrewDayLineOfWordsDTO]

    private enum CodingKeys: String, CodingKey {
        case isGuest = "is_guest"
        case offeredActions = "actions"
        case id, status, day, state, bank, visit, address, request, quote, agreement, extra, proposal, access, work, problem, receipt
        case thread, calendar, receipts, steps, stop, pay, yes, tries, asks, reminder, package, credit
        case existingDamage = "existing_damage"
        case whoSees = "who_sees"
        case extraLast = "extra_last"
        case firstPayment = "first_payment"
        case noPaymentOpen = "no_payment_open"
        case paymentNeedsApproval = "payment_needs_approval"
        case paymentApproved = "payment_approved"
        case paidRoutes = "paid_routes"
        case addressShared = "address_shared"
        case canShareAddress = "can_share_address"
        case canAskDate = "can_ask_date"
        case insteadAsSent = "instead"
        case problemKinds = "problem_kinds"
        case remindNextSeason = "remind_next_season"
        case hearAgain = "hear_again"
        case walkUpPart = "walk_up"
        case byItself = "by_itself"
        case canMessage = "can_message"
    }

    /// Other open days of this crew that it may take in place of its own, each with its own yes.
    var instead: [CrewDayInsteadDTO] {
        insteadAsSent.filter(\.isAsShown)
    }
}

/// The page after a step; `approve` when the bank wants the household itself to approve the hold or the payment.
struct CrewDayVisitAnswer: Decodable {
    let booking: CrewDayVisitDTO
    @KeptPart var approve: CrewDayApproveDTO?
    /// What became of the tap, where it had a number.
    @KeptPart var attempt: CrewDayTryDTO?

    private enum CodingKeys: String, CodingKey {
        case booking, approve
        case attempt = "try"
    }
}

struct CrewDayApproveDTO: Decodable, Hashable {
    @Kept var clientSecret: String
    /// The card the household saved, the one to approve.
    @Kept var paymentMethodId: String
    @KeptPart var publishableKey: String?

    private enum CodingKeys: String, CodingKey {
        case clientSecret = "client_secret"
        case paymentMethodId = "payment_method_id"
        case publishableKey = "publishable_key"
    }
}

struct CrewDayCardSetupDTO: Decodable, Hashable {
    struct Offer: Decodable, Hashable {
        let use: String
        let wallets: [String]
        let text: String?
    }

    /// Which wallets may be in the form. Without it the form is what it always was. One that can't be read offers none.
    private let payWithPart: KeptPart<Offer>?
    let setupIntentId: String
    let clientSecret: String
    @KeptPart var customerId: String?
    @KeptPart var ephemeralKey: String?
    @KeptPart var publishableKey: String?

    var payWith: Offer? {
        payWithPart?.wrappedValue
    }

    var allowsApplePay: Bool {
        guard payWithPart != nil else { return true }
        return payWith?.use == "now" && payWith?.wallets.contains("apple_pay") == true
    }

    private enum CodingKeys: String, CodingKey {
        case setupIntentId = "setup_intent_id"
        case clientSecret = "client_secret"
        case payWithPart = "pay_with"
        case customerId = "customer_id"
        case ephemeralKey = "ephemeral_key"
        case publishableKey = "publishable_key"
    }
}

/// A visit in a list: Your Crew Days and Today.
struct CrewDayVisitCardDTO: Decodable, Hashable, Identifiable {
    @Kept var id: String
    @Kept var title: String
    @KeptPart var crewName: String?
    @Kept var visitText: String
    let state: CrewDayStateDTO
    @Kept var unread: Bool

    private enum CodingKeys: String, CodingKey {
        case id, title, state, unread
        case crewName = "crew_name"
        case visitText = "visit_text"
    }
}

/// `GET /visits/:id/home-save`: what would go into the home's shared record, and who reads that.
struct CrewDayHomeSaveDTO: Decodable, Hashable {
    struct Entry: Decodable, Hashable {
        @Kept var title: String
        @Kept var dateText: String
        @Kept var scope: String
        @KeptPart var crew: String?

        private enum CodingKeys: String, CodingKey {
            case title, scope, crew
            case dateText = "date_text"
        }
    }

    @Kept var canSave: Bool
    /// Why it can't be saved, and "age" where a date of birth in the profile would help.
    @KeptPart var why: String?
    @KeptPart var whyKey: String?
    @Kept var saved: Bool
    @KeptPart var entry: Entry?
    @KeptPart var priceCents: Int?
    @Kept var readersText: String
    /// Stands for those readers and that price: it goes back with the save. Nil from an older server.
    @KeptPart var shown: String?

    private enum CodingKeys: String, CodingKey {
        case saved, entry, shown, why
        case whyKey = "why_key"
        case canSave = "can_save"
        case priceCents = "price_cents"
        case readersText = "readers_text"
    }
}

/// `GET /mine`.
struct CrewDaysMineDTO: Decodable, Hashable {
    @KeptList var upcoming: [CrewDayVisitCardDTO]
    @KeptList var past: [CrewDayVisitCardDTO]
    @KeptList var requests: [CrewDayRequestDTO]
    /// Days a neighbor asked for that this home joined, and those it could join.
    @KeptList var joinedRequests: [CrewDayRequestDTO]
    @KeptList var nearbyRequests: [CrewDayNearbyRequestDTO]
    @KeptList var nearby: [CrewDayOfferDTO]

    private enum CodingKeys: String, CodingKey {
        case upcoming, past, requests, nearby
        case joinedRequests = "joined_requests"
        case nearbyRequests = "nearby_requests"
    }
}

/// `GET /today`.
struct CrewDaysTodayDTO: Decodable, Hashable {
    @KeptList var visits: [CrewDayVisitCardDTO]
    @KeptList var nearby: [CrewDayOfferDTO]
}

/// `GET /public/business/:id`: the open days a crew chose to be found by.
struct CrewDaysOfBusinessDTO: Decodable, Hashable {
    @KeptList var days: [CrewDayOfferDTO]
}

/// The id of what was made, or the path of a photo that went up.
struct CrewDayMadeDTO: Decodable {
    @Kept var id: String
    @Kept var path: String
}

// MARK: - What a household sends

/// Which home: one of the person's own, or an address picked from the list.
struct CrewDayAddressBody: Encodable, Hashable {
    let line: String
    let unit: String?
    let city: String?
    let state: String?
    let zip: String?
    let latitude: Double?
    let longitude: Double?
}

/// What a home asks for. A question is `message` alone.
struct CrewDayDetailsBody: Encodable, Hashable {
    var clientRequestId: String?
    var homeId: String?
    var address: CrewDayAddressBody?
    var optionId: String?
    var answers: CrewDayFit?
    var addOnIds: [String]?
    var note: String?
    var message: String?
    /// The crew reads the house number while it works out a price; left out, it doesn't.
    var shareAddress: Bool?
    /// How the household came here (`CrewDayVia`); left out where that isn't known.
    var via: String?

    private enum CodingKeys: String, CodingKey {
        case address, note, message, via, answers
        case shareAddress = "share_address"
        case clientRequestId = "client_request_id"
        case homeId = "home_id"
        case optionId = "option_id"
        case addOnIds = "add_on_ids"
    }
}

struct CrewDayPriceBody: Encodable, Hashable {
    let homeId: String?
    let latitude: Double?
    let longitude: Double?
    let addressLine: String?
    let optionId: String?
    let answers: CrewDayFit?
    let addOnIds: [String]

    private enum CodingKeys: String, CodingKey {
        case latitude, longitude, answers
        case homeId = "home_id"
        case addressLine = "address_line"
        case optionId = "option_id"
        case addOnIds = "add_on_ids"
    }
}

struct CrewDayReserveBody: Encodable {
    let quoteNo: Int
    let packageRevision: String?
    let totalCents: Int
    let consent: Bool
    let setupIntentId: String
    /// The household says it may arrange this work; left out where the server didn't ask.
    let mayArrange: Bool?

    private enum CodingKeys: String, CodingKey {
        case consent
        case mayArrange = "may_arrange"
        case quoteNo = "quote_no"
        case packageRevision = "package_revision"
        case totalCents = "total_cents"
        case setupIntentId = "setup_intent_id"
    }
}
