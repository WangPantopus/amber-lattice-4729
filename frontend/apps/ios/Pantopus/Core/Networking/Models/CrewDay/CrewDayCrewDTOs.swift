//  CrewDayCrewDTOs.swift · Pantopus
//  The crew's days, homes, routes and money from backend/services/crewDay/reads.js.
//  A home's address and access note come only while the server opens them.

import Foundation

/// `GET /business/:id`: a crew's days, what needs it, and whether it can open one.
struct CrewDayListDTO: Decodable, Hashable {
    struct Street: Decodable, Hashable, Identifiable {
        @Kept var id: String
        @Kept var service: String
        @Kept var serviceLabel: String
        @Kept var streetLabel: String
        @Kept var city: String
        @Kept var state: String
        @Kept var months: [String]
        @KeptPart var note: String?
        @KeptPart var center: CrewDayPoint?
        /// It asked for any local crew, not this one by name.
        @Kept var anyCrew: Bool
        /// How far it is, and how many homes close by want the same.
        @KeptPart var detail: String?
        /// What its homes said about themselves, all together: "Two stories, no gutter guards".
        @KeptPart var fitText: String?
        /// Who hears, and what they said: read while the crew sets up a day for it.
        @KeptPart var setupNote: String?
        /// This crew's own offer to it, wherever that stands.
        @KeptPart var myOffer: CrewDayProposalDTO?
        /// Its homes share all offers, each says what works for it, and an offer stands for days.
        @KeptPart var pool: Pool?
        /// A home asks whether the crew is still free: a new offer says yes.
        @Kept var askedAgain: Bool
        @Kept var canOffer: Bool
        /// The first dates an offer sent now can name.
        @KeptPart var offerFrom: OfferFrom?

        struct OfferFrom: Decodable, Hashable {
            @Kept var conditional: String
            @Kept var guaranteed: String
        }

        private enum CodingKeys: String, CodingKey {
            case offerFrom = "offer_from"
            case id, service, city, state, months, note, center, detail, pool
            case anyCrew = "any_crew"
            case fitText = "fit_text"
            case setupNote = "setup_note"
            case myOffer = "my_offer"
            case askedAgain = "asked_again"
            case canOffer = "can_offer"
            case serviceLabel = "service_label"
            case streetLabel = "street_label"
        }
    }

    struct UsualPrice: Decodable, Hashable, Identifiable {
        @Kept var id: String
        @Kept var name: String
        @Kept var priceCents: Int

        private enum CodingKeys: String, CodingKey {
            case id, name
            case priceCents = "price_cents"
        }
    }

    struct Service: Decodable, Hashable, Identifiable {
        @Kept var key: String
        @Kept var label: String
        /// The name in the crew's own list, which also says that no such day can open yet. Homes read `label`.
        @KeptPart var formLabel: String?
        /// Why no day of this kind can open now.
        @KeptPart var closedText: String?
        @Kept var included: [String]

        var id: String {
            key
        }

        private enum CodingKeys: String, CodingKey {
            case key, label, included
            case formLabel = "form_label"
            case closedText = "closed_text"
        }
    }

    struct Limits: Decodable, Hashable {
        @Kept var capacity: Int
        @Kept var horizonDays: Int

        private enum CodingKeys: String, CodingKey {
            case capacity
            case horizonDays = "horizon_days"
        }
    }

    @Kept var canEdit: Bool
    let readiness: Readiness
    @Kept var feePct: Double
    @KeptList var needsYou: [CrewDayCardDTO]
    @KeptList var active: [CrewDayCardDTO]
    @KeptList var drafts: [CrewDayCardDTO]
    @KeptList var past: [CrewDayCardDTO]
    /// Nil from an older server, and where it couldn't be read: then what is kept stays.
    @KeptPart var myStops: CrewDayMyStopsDTO?
    @KeptList var requests: [Street]
    /// With no street waiting: how one gets here.
    @KeptPart var requestsNote: String?
    @KeptPart var paidRoutes: CrewDayPaidRoutesDTO?
    @KeptList var usualPrices: [UsualPrice]
    @KeptList var services: [Service]
    /// The crew's usual terms by kind of work; nil from a server that keeps none.
    @KeptPart var templates: [CrewDayTemplateDTO]?
    @KeptPart var pilot: CrewDayPilotDTO?
    @KeptPart var holdTexts: CrewDayHoldTexts?
    /// Who collects the sales tax, in the server's words; nil while that isn't known, and then nothing is said of it.
    @KeptPart var taxNote: String?
    let limits: Limits

    private enum CodingKeys: String, CodingKey {
        case readiness, active, drafts, past, requests, services, limits, templates, pilot
        case canEdit = "can_edit"
        case feePct = "fee_pct"
        case needsYou = "needs_you"
        case usualPrices = "usual_prices"
        case requestsNote = "requests_note"
        case paidRoutes = "paid_routes"
        case myStops = "my_stops"
        case holdTexts = "hold_texts"
        case taxNote = "tax_note"
    }
}

/// One home, as its crew reads it.
struct CrewDayHomeDTO: Decodable, Hashable, Identifiable {
    struct State: Decodable, Hashable {
        @Kept var group: String
        @Kept var label: String
        @Kept var tone: String
        @KeptPart var line: String?
    }

    @Kept var id: String
    @Kept var label: String
    @Kept var status: String
    let state: State
    @KeptList var actions: [CrewDayActionDTO]
    @KeptPart var package: CrewDayPackageDTO?
    @KeptList var proofNeeded: [CrewDayProofKey]
    @KeptList var proof: [CrewDayProofDTO]
    @KeptPart var proofNote: String?
    @KeptPart var details: String?
    @KeptPart var note: String?
    @KeptPart var priceCents: Int?
    @KeptPart var fee: CrewDayFeeDTO?
    @KeptPart var scope: String?
    @KeptPart var serviceDate: String?
    @Kept var visitText: String
    @Kept var unread: Bool
    @KeptPart var address: CrewDayAddressDTO?
    @KeptPart var accessNote: String?
    @Kept var hasAccessNote: Bool
    @KeptPart var problem: CrewDayProblemDTO?
    /// The dates it was offered last, while it waits for another day.
    @KeptPart var newDates: CrewDayDatesDTO?
    /// When its address, and how to get in, open for this reader; nil once open, or when they won't.
    @KeptPart var addressOpensText: String?
    @KeptPart var accessOpensText: String?
    /// False while the household keeps its house number from a crew that prices it.
    @KeptPart var addressShared: Bool?
    /// Whether this reader sees amounts; nil from a server that doesn't say.
    @KeptPart var seesMoney: Bool?
    @KeptPart var extra: CrewDayExtraDTO?
    /// The same proposal for a reader who sees no amounts.
    @KeptPart var extraWaiting: CrewDayExtraDTO?
    @KeptPart var extraLast: CrewDayExtraLastDTO?
    @KeptPart var extraNote: CrewDayExtraNoteDTO?
    /// By when the report is due, or that it is late; nil where there is no limit to name.
    @KeptPart var reportByText: String?
    @Kept var reportLate: Bool
    @KeptPart var startedText: String?
    /// Work that stopped before it was finished.
    @KeptPart var stop: CrewDayStopDTO?
    @KeptPart var existingDamage: CrewDayDamageDTO?
    /// "About 20 minutes short for the homes left today". It blocks nothing.
    @KeptPart var timeText: String?
    /// The crew's own minutes for this home, and "About 10:55 AM" until it is on its way there.
    @KeptPart var minutes: Int?
    @KeptPart var aboutText: String?
    /// "until 12 PM": how long the hours it agreed to last.
    @KeptPart var agreedUntilText: String?
    /// What the household pays after refunds: the most a lower price can be.
    @KeptPart var paysNowCents: Int?
    @KeptList var extras: [CrewDayTakenExtraDTO]
    @KeptList var asks: [CrewDayAskDTO]
    @KeptPart var onDay: CrewDayOnDayDTO?
    /// Nobody could get in, and the crew went on. Last on the route, until there is a way in.
    @Kept var skipped: Bool
    /// "Moved to Tue, Jan 12": it holds no place on this day; nil for a home that didn't move.
    @KeptPart var movedText: String?
    /// Only on the home's own page.
    @KeptPart var managerPhone: CrewDayPhoneDTO?

    /// What can be done here. A late report is the one thing left to do, however quietly the server lists it.
    var steps: [CrewDayActionDTO] {
        guard reportLate else { return actions }
        return actions.map { action in
            guard action.key == "done" else { return action }
            var main = action
            main.style = "primary"
            return main
        }
    }

    /// Its work is stopped, and nobody has put a price on what was done yet.
    var isStopped: Bool {
        stop != nil && ["booked", "on_the_way"].contains(status)
    }

    var opensText: String? {
        addressOpensText ?? accessOpensText
    }

    /// Its address while the server opens it. One without a street is none: nobody is sent to a town.
    var openAddress: CrewDayAddressDTO? {
        address.flatMap { $0.line.trimmingCharacters(in: .whitespaces).isEmpty ? nil : $0 }
    }

    /// Its address while it is open, else "Home A".
    var shownName: String {
        openAddress?.line ?? label
    }

    private enum CodingKeys: String, CodingKey {
        case id, label, status, state, actions, details, note, scope, unread, address, problem, extra, stop, extras, fee, minutes, skipped
        case asks
        case newDates = "proposal"
        case aboutText = "about_text"
        case movedText = "moved_text"
        case addressShared = "address_shared"
        case seesMoney = "sees_money"
        case extraWaiting = "extra_waiting"
        case extraLast = "extra_last"
        case extraNote = "extra_note"
        case reportByText = "report_by_text"
        case reportLate = "report_late"
        case package, proof
        case proofNeeded = "proof_needed"
        case proofNote = "proof_note"
        case startedText = "started_text"
        case existingDamage = "existing_damage"
        case timeText = "time_text"
        case agreedUntilText = "agreed_until_text"
        case paysNowCents = "pays_now_cents"
        case onDay = "on_day"
        case managerPhone = "manager_phone"
        case priceCents = "price_cents"
        case serviceDate = "service_date"
        case visitText = "visit_text"
        case accessNote = "access_note"
        case hasAccessNote = "has_access_note"
        case addressOpensText = "address_opens_text"
        case accessOpensText = "access_opens_text"
    }
}

/// `GET /homes/:id`: one home with its private conversation.
struct CrewDayHomePageDTO: Decodable, Hashable, Identifiable {
    struct Day: Decodable, Hashable {
        @Kept var id: String
        @Kept var title: String
        @Kept var windowStart: String
        @Kept var windowEnd: String
        /// The street's own, for when its day ends.
        @KeptPart var timezone: String?

        private enum CodingKeys: String, CodingKey {
            case id, title, timezone
            case windowStart = "window_start"
            case windowEnd = "window_end"
        }
    }

    let home: CrewDayHomeDTO
    let day: Day
    @KeptList var thread: [CrewDayThreadItemDTO]
    @KeptList var requestPhotos: [CrewDayPhotoDTO]
    @KeptList var photos: [CrewDayPhotoDTO]
    @KeptPart var photoOut: CrewDayPhotoOutDTO?
    @KeptPart var summary: String?
    @KeptList var problemPhotos: [CrewDayPhotoDTO]
    @KeptPart var netCents: Int?
    @Kept var included: [String]
    @Kept var canMessage: Bool

    var id: String {
        home.id
    }

    var asks: [CrewDayAskDTO] {
        home.asks
    }

    private enum CodingKeys: String, CodingKey {
        case day, thread, photos, summary, included
        case requestPhotos = "request_photos"
        case problemPhotos = "problem_photos"
        case photoOut = "photo_out"
        case netCents = "net_cents"
        case canMessage = "can_message"
    }

    init(from decoder: any Decoder) throws {
        home = try CrewDayHomeDTO(from: decoder)
        let container = try decoder.container(keyedBy: CodingKeys.self)
        day = try container.decode(Day.self, forKey: .day)
        _thread = try container.decode(KeptList<CrewDayThreadItemDTO>.self, forKey: .thread)
        _requestPhotos = try container.decode(KeptList<CrewDayPhotoDTO>.self, forKey: .requestPhotos)
        _photos = try container.decode(KeptList<CrewDayPhotoDTO>.self, forKey: .photos)
        _photoOut = try container.decode(KeptPart<CrewDayPhotoOutDTO>.self, forKey: .photoOut)
        _summary = try container.decode(KeptPart<String>.self, forKey: .summary)
        _problemPhotos = try container.decode(KeptList<CrewDayPhotoDTO>.self, forKey: .problemPhotos)
        _netCents = try container.decode(KeptPart<Int>.self, forKey: .netCents)
        _included = try container.decode(Kept<[String]>.self, forKey: .included)
        _canMessage = try container.decode(Kept<Bool>.self, forKey: .canMessage)
    }
}

/// `GET /:id/crew`: one day for its crew.
struct CrewDayDetailDTO: Decodable, Hashable, Identifiable {
    struct Group: Decodable, Hashable, Identifiable {
        @Kept var key: String
        @Kept var label: String
        @KeptList var homes: [CrewDayHomeDTO]

        var id: String {
            key
        }
    }

    struct Route: Decodable, Hashable, Identifiable {
        @Kept var date: String
        @Kept var dateText: String
        @KeptList var stops: [CrewDayHomeDTO]
        /// The homes that aren't on it yet, never why. An older server has them in `off_route` alone, a newer one in both.
        @KeptPart private var notOnRoute: [CrewDayHomeDTO]?
        @KeptList private var listedOff: [CrewDayHomeDTO]
        @Kept var done: Int
        @Kept var total: Int
        /// None on a day that doesn't say how long a home takes.
        @KeptPart var time: CrewDayRouteTimeDTO?

        var id: String {
            date
        }

        var offRoute: [CrewDayHomeDTO] {
            notOnRoute ?? listedOff
        }

        private enum CodingKeys: String, CodingKey {
            case date, stops, done, total, time
            case dateText = "date_text"
            case notOnRoute = "not_on_route"
            case listedOff = "off_route"
        }
    }

    struct Rain: Decodable, Hashable {
        @Kept var accepted: Int
        @Kept var waiting: Int
        @Kept var declined: Int
        @Kept var deadlineText: String

        private enum CodingKeys: String, CodingKey {
            case accepted, waiting, declined
            case deadlineText = "deadline_text"
        }
    }

    /// Whether the rain date is still free, read now. It is never held.
    struct RainCheck: Decodable, Hashable {
        @Kept var free: Bool
        @Kept var text: String
    }

    /// What the crew may do about the day now.
    struct Can: Decodable, Hashable {
        @Kept var confirmEarly: Bool
        @Kept var open: Bool
        @Kept var move: Bool
        @Kept var messageAll: Bool
        @Kept var cancel: Bool
        @Kept var `repeat`: Bool
        @Kept var share: Bool

        private enum CodingKeys: String, CodingKey {
            case open, move, cancel, `repeat`, share
            case confirmEarly = "confirm_early"
            case messageAll = "message_all"
        }
    }

    let offer: CrewDayOfferDTO
    let card: CrewDayCardDTO
    let form: Form
    let hasTripConditions: Bool
    @Kept var status: String
    @Kept var businessUserId: String
    @Kept var capacity: Int
    @Kept var discoverable: Bool
    @Kept var canEdit: Bool
    /// The reader works this route; nil from a server that doesn't say.
    @KeptPart var onRoute: Bool?
    /// What homes read of this day now; none until it is open.
    @KeptPart var publicStanding: CrewDayStandingDTO?
    @KeptPart var managerPhone: CrewDayPhoneDTO?
    @Kept var editableFields: [String]
    @Kept var assignedUserIds: [String]
    @KeptPart var team: CrewDayDayTeamDTO?
    @KeptPart var money: CrewDayMoneyDTO?
    @KeptPart var confirmWith: CrewDayConfirmWithDTO? // Nil also from a server without counts.
    let usesLegacyCount: Bool
    @KeptList var groups: [Group]
    @KeptList var routes: [Route]
    @KeptPart var runningLate: CrewDayRunningLateDTO?
    @KeptPart var walkUps: CrewDayWalkUpsDTO?
    @KeptPart var rain: Rain?
    @KeptPart var rainCheck: RainCheck?
    @KeptPart var couldGo: CrewDayCouldGoDTO?
    @KeptPart var paidRoutes: CrewDayPaidRoutesDTO?
    @KeptPart var pilot: CrewDayPilotDTO?
    let can: Can
    @KeptPart var cancelText: String? // The question before calling the day off.
    @Kept var pastCustomers: Int
    @KeptList var credits: [CrewDayCreditDTO]
    @Kept var invitationsOpened: Int
    /// That Pantopus keeps a note of who opened a home's address; nil from a server that keeps none.
    @KeptPart var addressNoteText: String?
    /// The server knows a press that reaches every home by its number. Without it the same press again reaches them twice.
    @KeptPart var onceNumbers: Bool?

    var id: String {
        offer.id
    }

    private enum CodingKeys: String, CodingKey {
        case status, capacity, discoverable, team, money, groups, routes, rain, can, pilot, worth
        case worthText = "worth_text"
        case businessUserId = "business_user_id"
        case canEdit = "can_edit"
        case onRoute = "on_route"
        case publicStanding = "public_standing"
        case runningLate = "running_late"
        case walkUps = "walk_ups"
        case managerPhone = "manager_phone"
        case editableFields = "editable_fields"
        case cancelText = "cancel_text"
        case confirmWith = "confirm_with"
        case assignedUserIds = "assigned_user_ids"
        case pastCustomers = "past_customers"
        case rainCheck = "rain_check"
        case couldGo = "could_go"
        case paidRoutes = "paid_routes"
        case credits
        case invitationsOpened = "invitations_opened"
        case addressNoteText = "address_note_text"
        case onceNumbers = "once_numbers"
    }

    init(from decoder: any Decoder) throws {
        offer = try CrewDayOfferDTO(from: decoder)
        card = try CrewDayCardDTO(from: decoder)
        form = try Form(from: decoder)
        let container = try decoder.container(keyedBy: CodingKeys.self)
        hasTripConditions = container.contains(.worth) || container.contains(.worthText)
        _status = try container.decode(Kept<String>.self, forKey: .status)
        _businessUserId = try container.decode(Kept<String>.self, forKey: .businessUserId)
        _capacity = try container.decode(Kept<Int>.self, forKey: .capacity)
        _discoverable = try container.decode(Kept<Bool>.self, forKey: .discoverable)
        _canEdit = try container.decode(Kept<Bool>.self, forKey: .canEdit)
        _onRoute = try container.decode(KeptPart<Bool>.self, forKey: .onRoute)
        _publicStanding = try container.decode(KeptPart<CrewDayStandingDTO>.self, forKey: .publicStanding)
        _managerPhone = try container.decode(KeptPart<CrewDayPhoneDTO>.self, forKey: .managerPhone)
        _editableFields = try container.decode(Kept<[String]>.self, forKey: .editableFields)
        _assignedUserIds = try container.decode(Kept<[String]>.self, forKey: .assignedUserIds)
        _team = try container.decode(KeptPart<CrewDayDayTeamDTO>.self, forKey: .team)
        _money = try container.decode(KeptPart<CrewDayMoneyDTO>.self, forKey: .money)
        usesLegacyCount = !container.contains(.confirmWith)
        _confirmWith = try container.decode(KeptPart<CrewDayConfirmWithDTO>.self, forKey: .confirmWith)
        _groups = try container.decode(KeptList<Group>.self, forKey: .groups)
        _routes = try container.decode(KeptList<Route>.self, forKey: .routes)
        _runningLate = try container.decode(KeptPart<CrewDayRunningLateDTO>.self, forKey: .runningLate)
        _walkUps = try container.decode(KeptPart<CrewDayWalkUpsDTO>.self, forKey: .walkUps)
        _rain = try container.decode(KeptPart<Rain>.self, forKey: .rain)
        _rainCheck = try container.decode(KeptPart<RainCheck>.self, forKey: .rainCheck)
        _couldGo = try container.decode(KeptPart<CrewDayCouldGoDTO>.self, forKey: .couldGo)
        _paidRoutes = try container.decode(KeptPart<CrewDayPaidRoutesDTO>.self, forKey: .paidRoutes)
        _pilot = try container.decode(KeptPart<CrewDayPilotDTO>.self, forKey: .pilot)
        can = try container.decode(Can.self, forKey: .can)
        _cancelText = try container.decode(KeptPart<String>.self, forKey: .cancelText)
        _pastCustomers = try container.decode(Kept<Int>.self, forKey: .pastCustomers)
        _credits = try container.decode(KeptList<CrewDayCreditDTO>.self, forKey: .credits)
        _invitationsOpened = try container.decode(Kept<Int>.self, forKey: .invitationsOpened)
        _addressNoteText = try container.decode(KeptPart<String>.self, forKey: .addressNoteText)
        _onceNumbers = try container.decode(KeptPart<Bool>.self, forKey: .onceNumbers)
    }
}
