//
//  CrewDayRequestDTOs.swift
//  Pantopus
//
//  A day a home asked for, the homes near it that want the same, and what crews offer
//  (`backend/services/crewDay/requests.js`, `interest.js`, `offers.js`). Nobody is told who asked, which house, or how many
//  exactly: the counts are the server's words.
//

import Foundation

/// A day this person asked for, or joined.
struct CrewDayRequestDTO: Decodable, Hashable, Identifiable {
    struct Opened: Decodable, Hashable {
        @Kept var code: String
    }

    /// What this reader may do with it now.
    struct Can: Decodable, Hashable {
        @Kept var askOthers: Bool
        @Kept var stillRight: Bool
        @Kept var renew: Bool
        @Kept var showNeighbors: Bool
        @Kept var withdraw: Bool
        @Kept var leave: Bool

        private enum CodingKeys: String, CodingKey {
            case renew, withdraw, leave
            case askOthers = "ask_others"
            case stillRight = "still_right"
            case showNeighbors = "show_neighbors"
        }
    }

    /// The last crew that was chosen and said no, or never answered.
    struct LastNo: Decodable, Hashable {
        @Kept var text: String
        @KeptPart var note: String?
    }

    /// What else a home can do while no offer fits it.
    struct Alternative: Decodable, Hashable {
        /// `day`, `months`, `neighbors` or `ask_others`.
        @Kept var key: String
        @Kept var title: String
        @Kept var text: String
        /// The open day's, where it is one.
        @KeptPart var code: String?
    }

    /// By when it hears again, in the server's words. No app works out such a time.
    struct NextWord: Decodable, Hashable {
        @Kept var text: String
    }

    /// This home's reservation, for the card on the page; its own page has the rest.
    struct Reservation: Decodable, Hashable {
        @Kept var id: String
        /// `open`, `assigned`, `visit` or `ended`.
        @Kept var status: String
        @Kept var title: String
        @KeptPart var text: String?
        @KeptPart var homeId: String?
        @KeptPart var bookingId: String?
        /// The offers it stands for, but those that are over.
        @Kept var offerIds: [String]

        private enum CodingKeys: String, CodingKey {
            case id, status, title, text
            case homeId = "home_id"
            case bookingId = "booking_id"
            case offerIds = "offer_ids"
        }

        /// Reserved, and no crew has said yes.
        var isWaiting: Bool {
            ["open", "assigned"].contains(status)
        }
    }

    /// A street that shares its offers: nobody chooses for the others, and it isn't over when one day opens.
    struct Pool: Decodable, Hashable {
        struct Days: Decodable, Hashable {
            @Kept var least: Int
            @Kept var usual: Int
        }

        @Kept var text: String
        /// To a crew: how long its offer there may stand.
        @KeptPart var days: Days?
    }

    @Kept var id: String
    @Kept var service: String
    @Kept var serviceLabel: String
    @Kept var streetLabel: String
    @Kept var status: String
    @Kept var statusText: String
    /// Nil wherever a request works as it always did.
    @KeptPart var pool: Pool?
    @KeptPart var reservation: Reservation?
    @KeptPart var lastNo: LastNo?
    /// The best first; empty when there is nothing, or an offer fits.
    @KeptList var alternatives: [Alternative]
    @KeptPart var nextWord: NextWord?
    @KeptPart var answerNote: String?
    @KeptPart var crew: CrewDayCrewDTO?
    /// The day that answers it, once it is open.
    @KeptPart var offer: Opened?
    @Kept var months: [String]
    @KeptPart var monthsText: String?
    @KeptPart var fit: CrewDayFit?
    @Kept var neighbors: Bool
    @KeptPart var homesText: String?
    @KeptPart var endsText: String?
    @KeptList var offers: [CrewDayProposalDTO]
    @KeptList var steps: [CrewDayStepDTO]
    @Kept var joined: Bool
    /// Nil from a server that has no page for a request.
    @KeptPart var can: Can?

    private enum CodingKeys: String, CodingKey {
        case id, service, status, crew, offer, months, fit, neighbors, offers, steps, joined, can, alternatives, pool, reservation
        case nextWord = "next_word"
        case serviceLabel = "service_label"
        case streetLabel = "street_label"
        case statusText = "status_text"
        case answerNote = "answer_note"
        case monthsText = "months_text"
        case homesText = "homes_text"
        case endsText = "ends_text"
        case lastNo = "last_no"
    }
}

/// What a crew offers a street: a day, its hours, prices and terms. Choosing it opens nothing.
struct CrewDayProposalDTO: Decodable, Hashable, Identifiable {
    struct Price: Decodable, Hashable, Identifiable {
        @Kept var id: String
        @Kept var label: String
        @Kept var needsLook: Bool
        @KeptPart var priceCents: Int?

        private enum CodingKeys: String, CodingKey {
            case id, label
            case needsLook = "needs_look"
            case priceCents = "price_cents"
        }
    }

    struct Rain: Decodable, Hashable {
        @Kept var dateText: String
        @Kept var windowText: String

        private enum CodingKeys: String, CodingKey {
            case dateText = "date_text"
            case windowText = "window_text"
        }
    }

    /// This home's own yes to an offer. It books nothing.
    struct Works: Decodable, Hashable {
        @Kept var isFirst: Bool
        /// `listed`, or `asked` where this crew prices homes like it in private.
        @Kept var priceState: String
        @KeptPart var priceCents: Int?
        @KeptPart var optionLabel: String?
        @Kept var text: String

        private enum CodingKeys: String, CodingKey {
            case text
            case isFirst = "first"
            case priceState = "price_state"
            case priceCents = "price_cents"
            case optionLabel = "option_label"
        }
    }

    /// The crew opened its day: now each home can confirm for itself.
    struct OpenDay: Decodable, Hashable {
        @Kept var code: String
        @Kept var title: String
        /// This home has reserved there already.
        @KeptPart var bookingId: String?

        private enum CodingKeys: String, CodingKey {
            case code, title
            case bookingId = "booking_id"
        }
    }

    /// A home's: works, reserve, choose, recommend, change_mind, ask_again. A crew's: withdraw, confirm, decline.
    struct Can: Decodable, Hashable {
        @Kept var works: Bool
        @Kept var reserve: Bool
        @Kept var choose: Bool
        @Kept var recommend: Bool
        @Kept var changeMind: Bool
        @Kept var askAgain: Bool
        @Kept var withdraw: Bool
        @Kept var confirm: Bool
        @Kept var decline: Bool

        private enum CodingKeys: String, CodingKey {
            case works, reserve, choose, recommend, withdraw, confirm, decline
            case changeMind = "change_mind"
            case askAgain = "ask_again"
        }
    }

    @Kept var id: String
    @Kept var status: String
    @KeptPart var crew: CrewDayCrewDTO?
    @Kept var dateText: String
    @Kept var windowText: String
    @Kept var needsText: String
    @Kept var taxIncluded: Bool
    /// The crew's own word that this work isn't taxed; nil from a server that doesn't say, and then nobody knows here.
    @KeptPart var notTaxed: Bool?
    @KeptList var priceOptions: [Price]
    @KeptList var addOns: [Price]
    @Kept var included: [String]
    @Kept var excluded: [String]
    @Kept var outsideOnly: Bool
    @KeptPart var prepNote: String?
    @KeptPart var note: String?
    @KeptPart var rainDate: Rain?
    @KeptPart var expiresText: String?
    @KeptPart var confirmByText: String?
    /// Chosen, but Pantopus still looks for somebody on duty that day: the crew's time to answer hasn't begun.
    @Kept var waitsForPantopus: Bool
    /// "5+ homes fit this offer", for the crew that made it.
    @KeptPart var fitsText: String?
    @Kept var fitsMyHome: Bool
    @KeptPart var recommendedText: String?
    @Kept var recommendedByMe: Bool
    /// From when a home that joined may choose; nil once it may, or won't.
    @KeptPart var chooseText: String?
    @Kept var askedAgain: Bool
    @KeptPart var can: Can?
    @KeptPart var works: Works?
    /// Whether this crew can be booked at all yet, and what is said where it can't.
    @KeptPart var bookingOpen: Bool?
    @KeptPart var bookingText: String?
    @KeptPart var openDay: OpenDay?
    /// To its own crew, in a street that shares its offers: "5+ homes say this works", and whether it can open its day now.
    @Kept var isPooled: Bool
    @KeptPart var worksText: String?
    /// Enough homes said so for its own minimum.
    @Kept var isEnough: Bool
    /// "2+ homes have reserved", and the group that is with this crew now.
    var reserved: CrewDayReservedDTO
    @KeptPart var group: CrewDayGroupDTO?
    @Kept var canOpen: Bool
    @KeptPart var openText: String?
    /// To its own crew: where it stands, and the day it became.
    @KeptPart var title: String?
    @KeptPart var text: String?
    @KeptPart var crewDayId: String?

    private enum CodingKeys: String, CodingKey {
        case id, status, crew, included, excluded, note, can, title, text, works, group
        case bookingOpen = "booking_open"
        case reserved = "reserved_text"
        case bookingText = "booking_text"
        case openDay = "open_day"
        case isPooled = "pooled"
        case worksText = "works_text"
        case canOpen = "can_open"
        case isEnough = "enough"
        case openText = "open_text"
        case dateText = "date_text"
        case windowText = "window_text"
        case needsText = "needs_text"
        case taxIncluded = "tax_included"
        case notTaxed = "not_taxed"
        case priceOptions = "price_options"
        case addOns = "add_ons"
        case outsideOnly = "outside_only"
        case prepNote = "prep_note"
        case rainDate = "rain_date"
        case expiresText = "expires_text"
        case confirmByText = "confirm_by_text"
        case waitsForPantopus = "waits_for_pantopus"
        case fitsText = "fits_text"
        case fitsMyHome = "fits_my_home"
        case recommendedText = "recommended_text"
        case recommendedByMe = "recommended_by_me"
        case chooseText = "choose_text"
        case askedAgain = "asked_again"
        case crewDayId = "crew_day_id"
    }
}

/// Whether homes can reserve this offer at all, and how many did. One alone gives no number, so the text may be null: that
/// it is in the answer already says that homes may be on the day the moment it opens.
struct CrewDayReservedDTO: Decodable, Hashable {
    var isPossible = false
    var text: String?

    init(isPossible: Bool = false, text: String? = nil) {
        (self.isPossible, self.text) = (isPossible, text)
    }

    init(from decoder: any Decoder) throws {
        (isPossible, text) = try (true, decoder.singleValueContainer().decode(String?.self))
    }
}

extension KeyedDecodingContainer {
    func decode(_: CrewDayReservedDTO.Type, forKey key: Key) throws -> CrewDayReservedDTO {
        contains(key) ? CrewDayReservedDTO(isPossible: true, text: try? decodeIfPresent(String.self, forKey: key)) : CrewDayReservedDTO()
    }
}

/// The homes that reserved and are with a crew for its yes. No name and no address before the day is open.
struct CrewDayGroupDTO: Decodable, Hashable {
    struct Work: Decodable, Hashable {
        @Kept var label: String
        @Kept var homes: Int
    }

    struct Short: Decodable, Hashable {
        @KeptPart var untilText: String?

        private enum CodingKeys: String, CodingKey {
            case untilText = "until_text"
        }
    }

    struct Can: Decodable, Hashable {
        @Kept var accept: Bool
        /// Come although too few are left.
        @Kept var guarantee: Bool
        @Kept var decline: Bool
    }

    /// `checking`, or `short` once a home left and nobody took its place.
    @Kept var state: String
    @Kept var title: String
    @KeptPart var text: String?
    @KeptPart var changedText: String?
    @Kept var stops: Int
    /// Which group it is: a yes names the one that was read.
    @KeptPart var version: String?
    @KeptPart var minutesText: String?
    @KeptList var work: [Work]
    @Kept var totalCents: Int
    @KeptPart var netText: String?
    @KeptPart var answerByText: String?
    @KeptPart var short: Short?
    @KeptPart var can: Can?

    private enum CodingKeys: String, CodingKey {
        case state, title, text, stops, version, work, short, can
        case changedText = "changed_text"
        case minutesText = "minutes_text"
        case totalCents = "total_cents"
        case netText = "net_text"
        case answerByText = "answer_by_text"
    }
}

/// The crew's yes to an offer. With a group it names what it just read, so nobody says yes to one that changed meanwhile.
struct CrewDayOfferYesBody: Encodable {
    let discoverable: Bool
    var stops: Int?
    var totalCents: Int?
    var version: String?
    var guarantee: Bool?

    private enum CodingKeys: String, CodingKey {
        case discoverable, stops, version, guarantee
        case totalCents = "total_cents"
    }
}

/// What this home says to an offer. `isFirst` nil leaves its first choice as it is.
struct CrewDayWorksBody: Encodable {
    let isOn: Bool
    var isFirst: Bool?

    private enum CodingKeys: String, CodingKey {
        case isOn = "on"
        case isFirst = "first"
    }
}

/// What homes near this person's own want, where the home that asked lets neighbors see it.
struct CrewDayNearbyRequestDTO: Decodable, Hashable, Identifiable {
    struct Home: Decodable, Hashable, Identifiable {
        @Kept var id: String
        @Kept var line: String
        @Kept var joined: Bool
    }

    @Kept var id: String
    @Kept var service: String
    @Kept var serviceLabel: String
    @Kept var areaText: String
    @Kept var title: String
    @Kept var line: String
    @Kept var joined: Bool
    @KeptPart var joinedText: String?
    @KeptList var myHomes: [Home]

    private enum CodingKeys: String, CodingKey {
        case id, service, title, line, joined
        case serviceLabel = "service_label"
        case areaText = "area_text"
        case joinedText = "joined_text"
        case myHomes = "my_homes"
    }
}

/// `GET /requests/:id`: the same address for the home that asked, one that joined, and a neighbor.
struct CrewDayRequestPageDTO: Decodable, Hashable {
    enum Page: Hashable {
        case mine(CrewDayRequestDTO)
        case nearby(CrewDayNearbyRequestDTO)
    }

    /// `starter`, `joined` or `nearby`.
    let role: String
    let page: Page
    let paidRoutes: CrewDayPaidRoutesDTO?

    private enum CodingKeys: String, CodingKey {
        case role, request
        case paidRoutes = "paid_routes"
    }

    init(from decoder: any Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        role = try box.decode(String.self, forKey: .role)
        paidRoutes = try? box.decode(CrewDayPaidRoutesDTO.self, forKey: .paidRoutes)
        page = try role == "nearby"
            ? .nearby(box.decode(CrewDayNearbyRequestDTO.self, forKey: .request))
            : .mine(box.decode(CrewDayRequestDTO.self, forKey: .request))
    }
}

// MARK: - What a household sends

struct CrewDayAskBody: Encodable {
    let service: String
    let businessId: String?
    let homeId: String
    let months: [String]
    let note: String?
    /// Homes nearby may see that somebody wants this, never who. Off unless they say so.
    let neighbors: Bool
    let fit: CrewDayFit

    private enum CodingKeys: String, CodingKey {
        case service, months, note, neighbors, fit
        case businessId = "business_id"
        case homeId = "home_id"
    }
}

/// "Count me in", for one home, with what it says about itself.
struct CrewDayInterestBody: Encodable, Hashable {
    let homeId: String
    let fit: CrewDayFit

    private enum CodingKeys: String, CodingKey {
        case fit
        case homeId = "home_id"
    }
}

/// One change to a request that waits; only what is named changes.
struct CrewDayRequestChange: Encodable, Hashable {
    var neighbors: Bool?
    var months: [String]?
    var fit: CrewDayFit?
    var stillRight: Bool?
    var renew: Bool?
    var askOthers: Bool?

    private enum CodingKeys: String, CodingKey {
        case neighbors, months, fit, renew
        case stillRight = "still_right"
        case askOthers = "ask_others"
    }
}
